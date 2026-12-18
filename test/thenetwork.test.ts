import { createHash, createHmac } from "node:crypto"
import { expect, test } from "vitest"
import { bootSimulationMode, buildCorporationEnv, buildMockServicesEnv, createMockGmailClient, startMockServices } from "../emulators/thenetwork/index.ts"

// spec/index.md, "Story: Exchange messages"
test("The Network signs delivery at the advertised Cloud origin and reads the same receipt on retry", async () => {
  const startMs = Date.UTC(2026, 11, 17)
  const server = await startMockServices({ port: 0, startMs, seed: 42, authClock: { now: () => startMs } })
  try {
    const env = buildMockServicesEnv(server.url)
    expect(env.NETWORK_CLOUD_DELIVERY_ORIGIN).toBe(server.url)
    const path = "/api/internal/network/deliver"
    const id = "delivery-1"
    const body = JSON.stringify({ id, app: "ntwrk", kind: "reply", memberId: "m1", to: "+12125550171", text: "Hello" })
    const send = (route: string, payload = body) => {
      const ts = String(startMs / 1000)
      const digest = createHash("sha256").update(body).digest("hex")
      const signature = createHmac("sha256", env.SERVICE_TURN_SECRET!)
        .update(["POST", route, ts, id, digest].join("\n")).digest("hex")
      return fetch(env.NETWORK_CLOUD_DELIVERY_ORIGIN + route, {
        method: "POST", body: payload, redirect: "error",
        headers: { "content-type": "application/json", "x-ntwrk-svc-ts": ts, "x-ntwrk-svc-id": id, "x-ntwrk-svc-sig": signature },
      })
    }
    expect((await send(path, body + " ")).status).toBe(401)
    expect((await send(path + "/receipt")).status).toBe(422)
    const advance = await fetch(server.url + "/_mock/clock", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ advanceMs: 86400000 }),
    })
    expect(advance.ok).toBe(true)
    const first = await (await send(path)).json()
    expect(first).toMatchObject({ ok: true, replayed: false, providerMessageIds: [expect.any(String)] })
    for (const route of [path, path + "/receipt"]) {
      expect(await (await send(route)).json()).toEqual({ ...first, replayed: true })
    }
  } finally {
    await server.stop(true)
  }
})

// spec/index.md, "Story: Enter a simulation / Only this machine reaches a site, by a loopback name or a hostname the catalog lists"
test("The Network refuses external callbacks while local sign-in can return to the app", async () => {
  const server = await startMockServices({ port: 0 })
  try {
    expect(() => createMockGmailClient("https://localhost@outside.invalid")).toThrow(/loopback/)
    expect(await createMockGmailClient(server).state()).toBeDefined()
    const authorize = (target: string) => {
      const query = new URLSearchParams({ auto: "1", challenge: "local", state: "example", networkSite: target })
      return fetch(server.url + "/cloud/authorize?" + query, { redirect: "manual" })
    }
    for (const [domain, publicId] of [["love", "slop"], ["friendship", "friends"], ["career", "peon"]] as const) {
      const form = await fetch(server.url + "/cloud/authorize?app=" + domain + "&realm=canonical", { redirect: "error" })
      expect(await form.text()).toContain('name="app" value="' + publicId + '"')
    }
    const accepted = await authorize(server.url)
    expect(accepted.status).toBe(303)
    expect(accepted.headers.get("location")).toContain(server.url + "/api/auth/cloud/callback?code=")
    const refused = await authorize("https://localhost@outside.invalid")
    expect(refused.status).toBe(400)
    expect(refused.headers.has("location")).toBe(false)
    expect(await refused.json()).toEqual({ error: "invalid_redirect_uri" })
  } finally {
    await server.stop(true)
  }
})

// spec/index.md, "Story: Enter a simulation / Only this machine reaches a site, by a loopback name or a hostname the catalog lists"
test("The Network delivers local webhooks and refuses redirects and non-HTTP targets", async () => {
  const server = await startMockServices({ port: 0 })
  try {
    const webhook = (action: string, data: Record<string, unknown>) =>
      fetch(server.url + "/_mock/webhooks/" + action, {
        method: "POST", redirect: "error", headers: { "content-type": "application/json" },
        body: JSON.stringify({ service: "twilio", ...data }),
      })
    const sink = server.url + "/webhooks-sink/ops/heartbeat"
    const redirect = server.url + "/cloud/authorize"
    for (const url of [sink, redirect, "data:text/plain,ok"]) {
      expect((await webhook("register", { url })).status).toBe(201)
    }
    const response = await webhook("trigger", { type: "callback", payload: { decision: "deny", redirect_uri: sink } })
    expect(await response.json()).toMatchObject({
      results: [
        { url: sink, ok: true, status: 204 },
        { url: redirect, ok: false, status: 0 },
        { ok: false, status: 0, error: expect.stringContaining("loopback") },
      ],
    })
  } finally {
    await server.stop(true)
  }
})

// spec/index.md, "Story: Enter a simulation"
test("The Network agent can open every catalog site on the process that owns the API", async () => {
  const { startEmulatorProcess } = await import("../emulators/thenetwork/process.ts")
  const child = await startEmulatorProcess({ seed: 42 })
  try {
    expect(child.pid).not.toBe(process.pid)
    const origin = child.env.MOCK_SERVICES_URL!
    expect(origin).toBe(child.url)
    const catalog = await (await fetch(origin + "/_mock/catalog", { redirect: "error" })).json()
    expect(new Set(catalog.websites).size).toBe(25)
    expect(catalog.websites).toContain("/web/love/hinge/discover")
    for (const path of catalog.websites) {
      expect(new URL(path, origin).origin).toBe(origin)
      const page = await fetch(origin + path, { redirect: "error" })
      expect(page.status, path).toBe(200)
      expect(page.headers.get("content-type"), path).toContain("text/html")
      expect(await page.text(), path).toMatch(/<html\b/i)
    }
  } finally {
    await child.stop(true)
  }
  await expect(fetch(child.url + "/_mock/health")).rejects.toThrow()
}, 60_000)

// spec/index.md, "Story: Enter a simulation"
test("A browser cookie selects the same storage on both listeners, including after reset", async () => {
  const sim = await bootSimulationMode({ seed: 42, port: 0, installGlobalFetch: false })
  try {
    const headers = { cookie: "vibestack-ns=alpha" }
    const other = { "x-vibestack-namespace": "beta" }
    const main = sim.mock.url + "/s3"
    const file = "/example/document"
    for (const [init, body] of [[headers, "one"], [other, "two"]] as const) {
      const put = await fetch(sim.r2Endpoint + file, { method: "PUT", headers: init, body })
      expect(put.ok).toBe(true)
      expect(await (await fetch(main + file, { headers: init })).text()).toBe(body)
    }
    const privateFile = "/sim-photos/photo"
    expect((await fetch(sim.r2Endpoint + privateFile, { headers })).status).toBe(400)
    const reset = await fetch(sim.mock.url + "/__control/reset", { method: "POST", headers })
    expect(reset.ok).toBe(true)
    expect((await fetch(sim.r2Endpoint + file, { headers })).status).toBe(404)
    expect(await (await fetch(sim.r2Endpoint + file, { headers: other })).text()).toBe("two")
    expect((await fetch(main + privateFile, { headers })).status).toBe(400)
  } finally {
    await sim.stop(true)
  }
})

// spec/index.md, "Story: Exchange messages"
test("Channel routes enforce the same opt-out across current and legacy clients", async () => {
  const server = await startMockServices({ port: 0, seed: 42 })
  try {
    const env = buildMockServicesEnv(server.url)
    const legacy = buildCorporationEnv(server.url + "/")
    expect(env.CHANNELS_BASE_URL).toBe(server.url + "/mock/channels")
    expect(env.CORP_CHANNELS_BASE_URL).toBeUndefined()
    expect(legacy.CORP_CHANNELS_BASE_URL).toBe(server.url + "/mock/corp/channels")
    const to = "+12125550171"
    const send = (base: string) => fetch(base + "/sms/send", {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": "retry" },
      body: JSON.stringify({ to, text: "Test delivery" }),
    })
    const first = await send(legacy.CORP_CHANNELS_BASE_URL!)
    expect(first.status).toBe(201)
    const retry = await send(env.CHANNELS_BASE_URL!)
    expect(retry.headers.get("x-idempotent-replayed")).toBe("true")
    expect(await retry.json()).toEqual(await first.json())
    const change = async (base: string, action: string) =>
      (await fetch(base + "/opt-out", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to, action }),
      })).json()
    expect(await change(env.CHANNELS_BASE_URL!, "stop")).toMatchObject({ ok: true, optedOut: true })
    expect(await (await fetch(legacy.CORP_CHANNELS_BASE_URL + "/opt-outs")).json()).toMatchObject({ optOuts: [to] })
    expect(await change(legacy.CORP_CHANNELS_BASE_URL!, "start")).toMatchObject({ ok: true, optedOut: false })
    expect(await (await fetch(env.CHANNELS_BASE_URL + "/opt-outs")).json()).toMatchObject({ optOuts: [] })
  } finally {
    await server.stop(true)
  }
})
