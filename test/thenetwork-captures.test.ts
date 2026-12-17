// spec/index.md, "Story: Enter a simulation"
import { readFileSync, readdirSync } from "node:fs"
import { afterAll, beforeAll, expect, test } from "vitest"
import { assertNoSecrets, validateCapturedExchange, verifyEmulatorParity } from "vibestack/emulate"
import { startMockServices, type MockServicesServer } from "../emulators/thenetwork/index.ts"

const root = new URL("../emulators/thenetwork/", import.meta.url)
const routes: Record<string, string[]> = JSON.parse(readFileSync(new URL("capture-routes.json", root), "utf8"))
const captures = new URL("captures/", root)
let server: MockServicesServer
beforeAll(async () => {
  server = await startMockServices({ seed: 42, startMs: Date.UTC(2026, 11, 1, 12) })
})
afterAll(async () => { await server?.stop(true) })

test("every saved provider capture has a replay route", () => {
  expect(readdirSync(captures).sort()).toEqual(Object.keys(routes).sort())
})

test.each(Object.entries(routes))("%s response shapes match the saved provider contract", async (service, endpoints) => {
  const folder = new URL(service + "/", captures)
  const files = readdirSync(folder).filter(name => name.endsWith(".json"))
  expect(files.length).toBeGreaterThan(0)
  expect(endpoints.length).toBeGreaterThan(0)
  for (const name of files) {
    const raw = JSON.parse(readFileSync(new URL(name, folder), "utf8"))
    assertNoSecrets(raw, service)
    const capture = validateCapturedExchange(raw, service)
    for (const endpoint of endpoints) {
      const [method, route] = endpoint.split(" ")
      expect(method).toBe(capture.request.method)
      expect(route).toMatch(/^\/(?!\/)/)
      const result = await verifyEmulatorParity({
        realCapture: capture, emulatorOrigin: server.url,
        path: route!.replace(":accountId", "test-account") + new URL(capture.request.url).search,
        headers: { authorization: "Bearer twin-local", "content-type": "application/json" },
        fetchImpl: async (input, init) => {
          const res = await fetch(input, { ...init, redirect: "manual" })
          if (res.status !== 303 || method !== "GET") return res
          const target = new URL(res.headers.get("location")!, res.url)
          expect(target.origin).toBe(server.url)
          return fetch(target, { ...init, redirect: "error" })
        },
      })
      expect(result.issues, endpoint).toEqual([])
    }
  }
}, 30_000)
