// spec/index.md, "Story: Exchange messages"
import { createPublicKey, verify } from "node:crypto"
import { once } from "node:events"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { expect, test } from "vitest"
import { startProvider } from "../emulators/providers.ts"

type Json = Awaited<ReturnType<Response["json"]>>

async function hook(handle: (body: string, req: IncomingMessage, res: ServerResponse) => void) {
  const seen: { body: string, headers: IncomingMessage["headers"] }[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const body = Buffer.concat(chunks).toString("utf8")
    seen.push({ body, headers: req.headers })
    handle(body, req, res)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  const url = "http://127.0.0.1:" + (typeof address === "object" && address ? address.port : 0) + "/hook"
  return { url, seen, close: () => new Promise(resolve => server.close(resolve)) }
}

const reply = (res: ServerResponse, status: number, body?: unknown) => {
  res.writeHead(status, { "content-type": "application/json" })
  res.end(body === undefined ? "" : JSON.stringify(body))
}

function gateway(url: string) {
  const ws = new WebSocket(url)
  const inbox: Json[] = []
  const waiting: ((frame: Json) => void)[] = []
  ws.addEventListener("message", event => {
    const frame = JSON.parse(String(event.data)) as Json
    const wake = waiting.shift()
    if (wake) wake(frame)
    else inbox.push(frame)
  })
  const closed = new Promise<number>(resolve => ws.addEventListener("close", event => resolve(event.code)))
  const next = () => inbox.length ? Promise.resolve(inbox.shift() as Json) : new Promise<Json>(resolve => waiting.push(resolve))
  const until = async (t: string) => {
    for (;;) {
      const frame = await next()
      if (frame.t === t) return frame
    }
  }
  return { ws, next, until, closed, send: (frame: object) => ws.send(JSON.stringify(frame)) }
}

const DISCORD_TOKEN = "MTEwMDAwMDAwMDAwMDAwMDAwMQ.GsimDc.sim-discord-bot-token-000000000000000000"
const BOT = "1100000000000000001"
const GUILD = "1100000000000000100"
const GENERAL = "1100000000000000201"
const AVERY = "1100000000000000010"

test("a Discord bot reads its guild, exchanges messages, reacts, and answers interactions over the Gateway and a signed endpoint", async () => {
  const discord = await startProvider("discord")
  try {
    const { origin } = discord
    const call = async (path: string, init: { method?: string, body?: unknown, ns?: string, token?: string | null } = {}) => {
      const response = await fetch(origin + "/api/v10" + path, {
        method: init.method ?? (init.body === undefined ? "GET" : "POST"),
        headers: {
          "x-vibestack-namespace": init.ns ?? "guild",
          ...(init.token === null ? {} : { authorization: "Bot " + (init.token ?? DISCORD_TOKEN) }),
          ...(init.body === undefined ? {} : { "content-type": "application/json" })
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) })
      })
      return { status: response.status, headers: response.headers, body: (response.status === 204 ? undefined : await response.json()) as Json }
    }
    const control = async (path: string, body: object, ns = "guild") => (await fetch(origin + "/__control/" + path, {
      method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": ns }, body: JSON.stringify(body)
    })).json() as Promise<Json>

    expect(await call("/users/@me", { token: "MTEw.forged.token" })).toMatchObject({ status: 401, body: { message: "401: Unauthorized", code: 0 } })
    expect((await call("/users/@me", { token: null })).status).toBe(401)
    const me = await call("/users/@me")
    expect(me.body).toMatchObject({ id: BOT, bot: true, username: "sim-relay", discriminator: "0" })
    expect(me.headers.get("x-ratelimit-limit")).toBe("50")
    expect(Number(me.headers.get("x-ratelimit-remaining"))).toBe(49)
    expect(me.headers.get("x-ratelimit-bucket")).toMatch(/^[0-9a-f]{32}$/)
    expect((await call("/guilds/" + GUILD + "?with_counts=true")).body).toMatchObject({ id: GUILD, name: "Example Workshop", approximate_member_count: 3 })
    expect((await call("/guilds/1100000000000009999")).body).toEqual({ message: "Unknown Guild", code: 10004 })
    expect((await call("/guilds/" + GUILD + "/channels")).body.map((c: Json) => c.name)).toEqual(["general", "announcements", "Lounge", "Projects"])
    expect((await call("/guilds/" + GUILD + "/members/" + AVERY)).body.user.username).toBe("avery.example")
    expect((await call("/guilds/" + GUILD + "/members/1100000000000000012")).body.code).toBe(10007)
    expect((await call("/nope")).status).toBe(404)
    expect((await call("/users/@me", { method: "DELETE" })).status).toBe(405)

    const card = {
      content: "Build night is <@" + AVERY + "> hosting",
      embeds: [{ title: "Build night", description: "Bring a project", fields: [{ name: "When", value: "Friday" }] }],
      components: [{ type: 1, components: [{ type: 2, style: 1, label: "RSVP", custom_id: "rsvp" }, { type: 2, style: 5, label: "Map", url: "https://example.com/map" }] }],
      nonce: "card-1", enforce_nonce: true
    }
    const posted = await call("/channels/" + GENERAL + "/messages", { body: card })
    expect(posted.status).toBe(200)
    expect(posted.body).toMatchObject({ channel_id: GENERAL, author: { id: BOT }, type: 0, mentions: [{ id: AVERY }], embeds: [{ type: "rich", fields: [{ name: "When", value: "Friday", inline: false }] }], nonce: "card-1" })
    expect((await call("/channels/" + GENERAL + "/messages", { body: card })).body.id).toBe(posted.body.id)
    const listed = await call("/channels/" + GENERAL + "/messages?limit=2")
    expect(listed.body.map((m: Json) => m.id)).toEqual([posted.body.id, "1100000000000000500"])
    expect((await call("/channels/" + GENERAL + "/messages?limit=101")).body).toMatchObject({ code: 50035, errors: { limit: { _errors: [{ code: "NUMBER_TYPE_MAX" }] } } })
    expect((await call("/channels/" + GENERAL + "/messages?after=1100000000000000500")).body.map((m: Json) => m.id)).toEqual([posted.body.id])
    expect((await call("/channels/" + GENERAL + "/messages", { body: {} })).body).toEqual({ message: "Cannot send an empty message", code: 50006 })
    expect((await call("/channels/" + GENERAL + "/messages", { body: { content: "x".repeat(2001) } })).body).toMatchObject({ code: 50035, message: "Invalid Form Body", errors: { content: { _errors: [{ code: "BASE_TYPE_MAX_LENGTH" }] } } })
    expect((await call("/channels/" + GENERAL + "/messages", { body: { content: "x", components: [{ type: 2, style: 1, label: "Loose" }] } })).body.errors.components["0"]._errors[0].code).toBe("UNION_TYPE_CHOICES")
    expect((await call("/channels/" + GENERAL + "/messages", { body: { content: "x", message_reference: { message_id: "1100000000000009999" } } })).body.errors.message_reference._errors[0].code).toBe("MESSAGE_REFERENCE_UNKNOWN_MESSAGE")
    const answer = await call("/channels/" + GENERAL + "/messages", { body: { content: "Replying", message_reference: { message_id: "1100000000000000500" } } })
    expect(answer.body).toMatchObject({ type: 19, referenced_message: { id: "1100000000000000500", content: "Welcome to the Example Workshop!" } })
    expect((await call("/channels/1100000000000009999/messages", { body: { content: "hi" } })).body).toEqual({ message: "Unknown Channel", code: 10003 })
    expect((await call("/channels/1100000000000000204/messages", { body: { content: "hi" } })).body.code).toBe(50008)
    const edited = await call("/channels/" + GENERAL + "/messages/" + posted.body.id, { method: "PATCH", body: { content: "Build night moved to Saturday" } })
    expect(edited.body).toMatchObject({ content: "Build night moved to Saturday", embeds: [{ title: "Build night" }], edited_timestamp: expect.stringMatching(/\+00:00$/) })
    expect((await call("/channels/" + GENERAL + "/messages/1100000000000000500", { method: "PATCH", body: { content: "mine now" } })).body).toEqual({ message: "Cannot edit a message authored by another user", code: 50005 })
    expect((await call("/channels/" + GENERAL + "/messages/1100000000000009999")).body.code).toBe(10008)

    const reaction = "/channels/" + GENERAL + "/messages/" + posted.body.id + "/reactions/"
    expect((await call(reaction + encodeURIComponent("👍") + "/@me", { method: "PUT" })).status).toBe(204)
    expect((await call(reaction + encodeURIComponent("sim_wave:1100000000000000300") + "/@me", { method: "PUT" })).status).toBe(204)
    expect((await call(reaction + "notanemoji/@me", { method: "PUT" })).body).toEqual({ message: "Unknown Emoji", code: 10014 })
    expect((await call(reaction + encodeURIComponent("👍"))).body.map((u: Json) => u.id)).toEqual([BOT])
    expect((await call("/channels/" + GENERAL + "/messages/" + posted.body.id)).body.reactions).toEqual([
      expect.objectContaining({ emoji: { id: null, name: "👍" }, count: 1, me: true }),
      expect.objectContaining({ emoji: { id: "1100000000000000300", name: "sim_wave" }, count: 1 })
    ])
    expect((await call(reaction + encodeURIComponent("👍") + "/@me", { method: "DELETE" })).status).toBe(204)
    expect((await call("/channels/" + GENERAL + "/messages/" + posted.body.id)).body.reactions).toHaveLength(1)

    const dm = await call("/users/@me/channels", { body: { recipient_id: AVERY } })
    expect(dm.body).toMatchObject({ type: 1, recipients: [{ id: AVERY }] })
    expect((await call("/users/@me/channels", { body: { recipient_id: AVERY } })).body.id).toBe(dm.body.id)
    expect((await call("/users/@me/channels", { body: { recipient_id: "1100000000000009999" } })).body).toEqual({ message: "Invalid Recipient(s)", code: 50033 })
    expect((await call("/channels/" + dm.body.id + "/messages", { body: { content: "Hi Avery" } })).status).toBe(200)

    const isolated = await call("/channels/" + GENERAL + "/messages", { ns: "elsewhere" })
    expect(isolated.body.map((m: Json) => m.id)).toEqual(["1100000000000000500"])

    const info = await call("/gateway/bot")
    expect(info.body).toMatchObject({ url: origin.replace("http", "ws") + "/run/guild", shards: 1, session_start_limit: { max_concurrency: 1 } })
    const intruder = gateway(info.body.url + "?v=10&encoding=json")
    expect((await intruder.next()).op).toBe(10)
    intruder.send({ op: 2, d: { token: "forged", intents: 513, properties: { os: "linux", browser: "sim", device: "sim" } } })
    expect(await intruder.closed).toBe(4004)
    const early = gateway(info.body.url + "?v=10&encoding=json")
    await early.next()
    early.send({ op: 8, d: { guild_id: GUILD } })
    expect(await early.closed).toBe(4003)
    const bot = gateway(info.body.url + "?v=10&encoding=json")
    expect(await bot.next()).toMatchObject({ op: 10, d: { heartbeat_interval: 41250 } })
    bot.send({ op: 1, d: null })
    expect(await bot.next()).toEqual({ op: 11 })
    bot.send({ op: 2, d: { token: DISCORD_TOKEN, intents: 1 | 1 << 9 | 1 << 10 | 1 << 12, properties: { os: "linux", browser: "sim", device: "sim" } } })
    const ready = await bot.next()
    expect(ready).toMatchObject({ op: 0, t: "READY", s: 1, d: { v: 10, user: { id: BOT }, guilds: [{ id: GUILD, unavailable: true }], application: { id: BOT } } })
    expect(await bot.next()).toMatchObject({ t: "GUILD_CREATE", s: 2, d: { id: GUILD, member_count: 3, channels: expect.arrayContaining([expect.objectContaining({ name: "general" })]) } })
    bot.send({ op: 2, d: { token: DISCORD_TOKEN, intents: 1 } })
    expect(await bot.closed).toBe(4005)

    const session = gateway(info.body.url + "?v=10&encoding=json")
    await session.next()
    session.send({ op: 2, d: { token: DISCORD_TOKEN, intents: 1 << 9 | 1 << 10 | 1 << 12, properties: {} } })
    const { d: { session_id } } = await session.until("READY")
    const inbound = await control("message", { channel_id: GENERAL, author_id: "1100000000000000011", content: "Anyone around?" })
    expect(inbound.message).toMatchObject({ content: "Anyone around?", guild_id: GUILD, member: { user: { username: "jordan.sample" } } })
    expect((await session.until("MESSAGE_CREATE")).d).toMatchObject({ id: inbound.message.id, content: "", guild_id: GUILD, author: { id: "1100000000000000011" } })
    await control("message", { channel_id: GENERAL, author_id: AVERY, content: "<@" + BOT + "> ping" })
    expect((await session.until("MESSAGE_CREATE")).d.content).toBe("<@" + BOT + "> ping")
    await control("message", { dm: true, author_id: AVERY, content: "Private hello" })
    expect((await session.until("MESSAGE_CREATE")).d).toMatchObject({ content: "Private hello", channel_id: dm.body.id })
    expect((await control("message", { channel_id: GENERAL, author_id: "1100000000000000012", content: "Not a member" })).error).toBe("unknown_channel")
    await call(reaction + encodeURIComponent("🎉") + "/@me", { method: "PUT" })
    const added = await session.until("MESSAGE_REACTION_ADD")
    expect(added.d).toMatchObject({ user_id: BOT, message_id: posted.body.id, emoji: { name: "🎉" }, guild_id: GUILD })
    session.ws.close()
    await session.closed
    await call("/channels/" + GENERAL + "/messages", { body: { content: "While you were away" } })
    const resumed = gateway(info.body.url + "?v=10&encoding=json")
    await resumed.next()
    resumed.send({ op: 6, d: { token: DISCORD_TOKEN, session_id, seq: added.s } })
    expect((await resumed.next()).d.content).toBe("While you were away")
    expect((await resumed.next()).t).toBe("RESUMED")

    expect((await call("/applications/" + BOT + "/commands", { method: "PUT", body: [{ name: "Bad Name", description: "x" }] })).body.errors["0"].name._errors[0].code).toBe("APPLICATION_COMMAND_INVALID_NAME")
    expect((await call("/applications/" + BOT + "/commands", { method: "PUT", body: [{ name: "ping", description: "Check the bot" }] })).body).toMatchObject([{ name: "ping", application_id: BOT, type: 1 }])
    expect((await call("/applications/" + BOT + "/commands")).body).toHaveLength(1)
    expect((await control("interaction", { channel_id: GENERAL, data: { name: "missing" } })).error).toBe("unknown_command")
    const slash = await control("interaction", { channel_id: GENERAL, author_id: AVERY, data: { name: "ping" } })
    expect(slash.delivery).toMatchObject({ transport: "gateway", sessions: 1 })
    const created = await resumed.until("INTERACTION_CREATE")
    expect(created.d).toMatchObject({ type: 2, data: { name: "ping" }, member: { user: { id: AVERY } }, guild_id: GUILD, token: slash.interaction.token })
    const callback = (id: string, token: string, body: object, query = "") => fetch(origin + "/api/v10/interactions/" + id + "/" + token + "/callback" + query, {
      method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": "guild" }, body: JSON.stringify(body)
    })
    expect((await (await callback(slash.interaction.id, "wrong-token", { type: 4, data: { content: "pong" } })).json())).toEqual({ message: "Unknown interaction", code: 10062 })
    expect(((await (await callback(slash.interaction.id, slash.interaction.token, { type: 7, data: { content: "pong" } })).json()) as Json).code).toBe(50035)
    const first = await callback(slash.interaction.id, slash.interaction.token, { type: 4, data: { content: "pong" } }, "?with_response=true")
    expect(await first.json()).toMatchObject({ interaction: { id: slash.interaction.id, response_message_loading: false }, resource: { type: 4, message: { content: "pong", type: 20, interaction_metadata: { id: slash.interaction.id, user: { id: AVERY } } } } })
    expect(await (await callback(slash.interaction.id, slash.interaction.token, { type: 4, data: { content: "again" } })).json()).toEqual({ message: "Interaction has already been acknowledged.", code: 40060 })
    const webhook = (path: string, init: { method?: string, body?: object } = {}) => fetch(origin + "/api/v10/webhooks/" + BOT + "/" + slash.interaction.token + path, {
      method: init.method ?? (init.body ? "POST" : "GET"), headers: { "content-type": "application/json", "x-vibestack-namespace": "guild" }, ...(init.body ? { body: JSON.stringify(init.body) } : {})
    })
    expect(await (await webhook("/messages/@original")).json()).toMatchObject({ content: "pong" })
    const secret = await (await webhook("", { body: { content: "Only you can see this", flags: 64 } })).json() as Json
    expect(secret).toMatchObject({ flags: 64, content: "Only you can see this" })
    expect((await call("/channels/" + GENERAL + "/messages/" + secret.id)).body.code).toBe(10008)
    expect(await (await webhook("/messages/@original", { method: "PATCH", body: { content: "pong (edited)" } })).json()).toMatchObject({ content: "pong (edited)" })
    expect((await webhook("/messages/" + secret.id, { method: "DELETE" })).status).toBe(204)

    const deferred = await control("interaction", { channel_id: GENERAL, data: { name: "ping" } })
    expect((await callback(deferred.interaction.id, deferred.interaction.token, { type: 5 })).status).toBe(204)
    const followUp = await fetch(origin + "/api/v10/webhooks/" + BOT + "/" + deferred.interaction.token, {
      method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": "guild" }, body: JSON.stringify({ content: "Done thinking" })
    })
    const resolved = await followUp.json() as Json
    expect(resolved).toMatchObject({ content: "Done thinking", flags: 0 })
    expect((await call("/channels/" + GENERAL + "/messages?limit=1")).body[0].id).toBe(resolved.id)
    const button = await control("interaction", { type: 3, channel_id: GENERAL, message_id: posted.body.id, data: { custom_id: "rsvp", component_type: 2 } })
    expect(await (await callback(button.interaction.id, button.interaction.token, { type: 7, data: { content: "RSVP closed", components: [] } }, "?with_response=true")).json()).toMatchObject({ resource: { type: 7, message: { id: posted.body.id, content: "RSVP closed" } } })
    expect((await control("interaction", { type: 3, channel_id: GENERAL, message_id: posted.body.id, data: { custom_id: "rsvp" } })).error).toBe("unknown_component")
    const late = await control("interaction", { channel_id: GENERAL, data: { name: "ping" } })
    await control("clock", { advance_ms: 4000 })
    expect((await (await callback(late.interaction.id, late.interaction.token, { type: 4, data: { content: "late" } })).json()).code).toBe(10062)
    await control("clock", { advance_ms: 15 * 60_000 })
    expect(await (await webhook("", { body: { content: "too late" } })).json()).toEqual({ message: "Invalid Webhook Token", code: 50027 })

    const application = (await call("/applications/@me")).body
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(application.verify_key, "hex").toString("base64url") }, format: "jwk" })
    const endpoint = await hook((body, req, res) => {
      const valid = verify(null, Buffer.from(String(req.headers["x-signature-timestamp"]) + body), key, Buffer.from(String(req.headers["x-signature-ed25519"]), "hex"))
      if (!valid) return reply(res, 401, { error: "invalid request signature" })
      const interaction = JSON.parse(body) as Json
      reply(res, 200, interaction.type === 1 ? { type: 1 } : { type: 4, data: { content: "pong over HTTP" } })
    })
    const careless = await hook((_body, _req, res) => reply(res, 200, { type: 1 }))
    try {
      expect((await call("/applications/@me", { method: "PATCH", body: { interactions_endpoint_url: "https://example.com/interactions" } })).body.errors.interactions_endpoint_url._errors[0].code).toBe("APPLICATION_INTERACTIONS_ENDPOINT_URL_INVALID")
      expect((await call("/applications/@me", { method: "PATCH", body: { interactions_endpoint_url: careless.url } })).status).toBe(400)
      expect((await call("/applications/@me", { method: "PATCH", body: { interactions_endpoint_url: endpoint.url } })).body.interactions_endpoint_url).toBe(endpoint.url)
      expect(endpoint.seen.map(r => JSON.parse(r.body).type)).toEqual([1, 1])
      const signed = await control("interaction", { channel_id: GENERAL, data: { name: "ping" } })
      expect(signed.delivery).toEqual({ transport: "http", status: 200, responded: 4 })
      expect((await call("/channels/" + GENERAL + "/messages?limit=1")).body[0]).toMatchObject({ content: "pong over HTTP", interaction_metadata: { id: signed.interaction.id } })
    } finally {
      await endpoint.close()
      await careless.close()
    }

    const log = await (await fetch(origin + "/__control/requests", { headers: { "x-vibestack-namespace": "guild" } })).json() as Json
    expect(JSON.stringify(log)).not.toContain(slash.interaction.token)
    expect(JSON.stringify(log)).not.toContain(DISCORD_TOKEN)
    const state = await (await fetch(origin + "/__control/state", { headers: { "x-vibestack-namespace": "guild" } })).json() as Json
    expect(JSON.stringify(state)).not.toContain(slash.interaction.token)

    const paused = await control("clock", { freeze: true }, "burst")
    expect(paused).toMatchObject({ ok: true, frozen: true })
    for (const bad of [{ freeze: "false" }, { advance_ms: -1, freeze: false }, { advance_ms: 1e25 }, {}]) {
      expect(await control("clock", bad, "burst")).toMatchObject({ ok: false })
    }
    expect(await control("clock", { advance_ms: 0 }, "burst")).toEqual(paused)
    const burst = await Promise.all(Array.from({ length: 52 }, () => call("/users/@me", { ns: "burst" })))
    const limited = burst.find(r => r.status === 429)
    expect(limited?.body).toMatchObject({ message: "You are being rate limited.", global: false })
    expect(limited?.headers.get("x-ratelimit-remaining")).toBe("0")
    expect(burst.filter(r => r.status === 200)).toHaveLength(50)
    expect(burst.filter(r => r.status === 429)).toHaveLength(2)
    expect(limited?.body.retry_after).toBe(1)
    expect((await call("/users/@me", { ns: "outside" })).status).toBe(200)
    await control("clock", { advance_ms: 999 }, "burst")
    expect(await call("/users/@me", { ns: "burst" })).toMatchObject({ status: 429, body: { retry_after: 0.001 } })
    await control("clock", { advance_ms: 1 }, "burst")
    const next = await call("/users/@me", { ns: "burst" })
    expect(next.status).toBe(200)
    expect(next.headers.get("x-ratelimit-remaining")).toBe("49")
    const unfrozen = await control("clock", { freeze: false }, "burst")
    expect(unfrozen.frozen).toBe(false)
    expect(Date.parse(unfrozen.now) - Date.parse(paused.now)).toBe(1000)

    await fetch(origin + "/__control/reset", { method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": "guild" }, body: "{}" })
    expect(await resumed.closed).toBe(4000)
    expect((await call("/channels/" + GENERAL + "/messages")).body.map((m: Json) => m.id)).toEqual(["1100000000000000500"])
    expect((await call("/applications/" + BOT + "/commands")).body).toEqual([])
  } finally {
    await discord.stop()
  }
}, 60000)

const TELEGRAM_TOKEN = "7000000001:AAEsimTelegramBotToken-Example12345"
const CHAT = 5000000001
const GROUP = -1001000000001

test("a Telegram bot polls and receives webhooks, formats, edits and deletes messages, uploads files and answers callback queries", async () => {
  const telegram = await startProvider("telegram")
  try {
    const { origin } = telegram
    const call = async (method: string, params: object = {}, ns = "bot", token = TELEGRAM_TOKEN) => {
      const response = await fetch(origin + "/bot" + token + "/" + method, {
        method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": ns }, body: JSON.stringify(params)
      })
      return { status: response.status, ...await response.json() as Json } as Json
    }
    const control = async (path: string, body: object, ns = "bot") => (await fetch(origin + "/__control/" + path, {
      method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": ns }, body: JSON.stringify(body)
    })).json() as Promise<Json>

    expect(await call("getMe", {}, "bot", "7000000001:forged")).toEqual({ status: 401, ok: false, error_code: 401, description: "Unauthorized" })
    expect(await call("sendCarrierPigeon")).toEqual({ status: 404, ok: false, error_code: 404, description: "Not Found" })
    expect((await call("GETME")).result).toMatchObject({ id: 7000000001, is_bot: true, username: "sim_relay_bot", can_read_all_group_messages: false })
    const plain = await fetch(origin + "/bot" + TELEGRAM_TOKEN + "/getMe?x=1")
    expect(((await plain.json()) as Json).ok).toBe(true)

    expect(await call("sendMessage", { chat_id: CHAT, text: "" })).toMatchObject({ status: 400, description: "Bad Request: message text is empty" })
    expect(await call("sendMessage", { text: "hi" })).toMatchObject({ status: 400, description: "Bad Request: chat_id is empty" })
    expect(await call("sendMessage", { chat_id: 42, text: "hi" })).toMatchObject({ status: 400, description: "Bad Request: chat not found" })
    expect(await call("sendMessage", { chat_id: 5000000002, text: "hi" })).toMatchObject({ status: 403, description: "Forbidden: bot can't initiate conversation with a user" })
    expect(await call("sendMessage", { chat_id: CHAT, text: "x".repeat(4097) })).toMatchObject({ description: "Bad Request: message is too long" })
    const instant = await control("clock", { freeze: true, advance_ms: 2000 })
    const bold = await call("sendMessage", { chat_id: CHAT, text: "<b>Build</b> night &amp; <a href=\"https://example.com/rsvp\">RSVP</a>", parse_mode: "HTML" })
    expect(bold.result.date).toBe(Math.floor(Date.parse(instant.now) / 1000))
    expect(bold.result).toMatchObject({ message_id: 1, from: { id: 7000000001 }, chat: { id: CHAT, type: "private" }, text: "Build night & RSVP",
      entities: [{ type: "bold", offset: 0, length: 5 }, { type: "text_link", offset: 14, length: 4, url: "https://example.com/rsvp" }] })
    expect((await call("sendMessage", { chat_id: CHAT, text: "<blink>no</blink>", parse_mode: "HTML" })).description).toMatch(/^Bad Request: can't parse entities: Unsupported start tag "blink"/)
    expect((await call("sendMessage", { chat_id: CHAT, text: "Done. Thanks!", parse_mode: "MarkdownV2" })).description).toBe("Bad Request: can't parse entities: Character '.' is reserved and must be escaped with the preceding '\\'")
    expect((await call("sendMessage", { chat_id: CHAT, text: "*open bold", parse_mode: "MarkdownV2" })).description).toBe("Bad Request: can't parse entities: Can't find end of Bold entity at byte offset 0")
    expect((await call("sendMessage", { chat_id: CHAT, text: "*Done\\.* `code` ||secret||", parse_mode: "MarkdownV2" })).result).toMatchObject({
      text: "Done. code secret", entities: [{ type: "bold", offset: 0, length: 5 }, { type: "code", offset: 6, length: 4 }, { type: "spoiler", offset: 11, length: 6 }] })
    expect((await call("sendMessage", { chat_id: CHAT, text: "hi", reply_markup: { inline_keyboard: [[{ text: "x", callback_data: "y".repeat(65) }]] } })).description).toBe("Bad Request: BUTTON_DATA_INVALID")
    expect((await call("sendMessage", { chat_id: CHAT, text: "hi", reply_markup: { inline_keyboard: [[{ text: "plain" }]] } })).description).toMatch(/Text buttons are unallowed/)
    const keyboard = { inline_keyboard: [[{ text: "Going", callback_data: "rsvp:yes" }, { text: "Details", url: "https://example.com/details" }]] }
    const prompt = await call("sendMessage", { chat_id: CHAT, text: "Are you coming?", reply_markup: keyboard, reply_parameters: { message_id: bold.result.message_id } })
    expect(prompt.result).toMatchObject({ reply_markup: keyboard, reply_to_message: { message_id: 1 } })
    expect((await call("sendMessage", { chat_id: CHAT, text: "hi", reply_parameters: { message_id: 999 } })).description).toBe("Bad Request: message to be replied not found")

    const edited = await call("editMessageText", { chat_id: CHAT, message_id: prompt.result.message_id, text: "Still coming?", reply_markup: keyboard })
    expect(edited.result).toMatchObject({ text: "Still coming?", edit_date: expect.any(Number), reply_markup: keyboard })
    expect((await call("editMessageText", { chat_id: CHAT, message_id: prompt.result.message_id, text: "Still coming?", reply_markup: keyboard })).description).toMatch(/^Bad Request: message is not modified/)
    expect((await call("editMessageText", { chat_id: CHAT, message_id: 999, text: "x" })).description).toBe("Bad Request: message to edit not found")

    const png = Buffer.alloc(33)
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png)
    png.writeUInt32BE(13, 8)
    png.write("IHDR", 12, "latin1")
    png.writeUInt32BE(640, 16)
    png.writeUInt32BE(480, 20)
    const upload = async (method: string, field: string, file: Blob, name: string, extra: Record<string, string> = {}) => {
      const form = new FormData()
      form.set("chat_id", String(CHAT))
      for (const [k, v] of Object.entries(extra)) form.set(k, v)
      form.set(field, file, name)
      const response = await fetch(origin + "/bot" + TELEGRAM_TOKEN + "/" + method, { method: "POST", headers: { "x-vibestack-namespace": "bot" }, body: form })
      return response.json() as Promise<Json>
    }
    const photo = await upload("sendPhoto", "photo", new Blob([png], { type: "image/png" }), "plan.png", { caption: "<i>Plan</i>", parse_mode: "HTML" })
    expect(photo.result).toMatchObject({ caption: "Plan", caption_entities: [{ type: "italic", offset: 0, length: 4 }] })
    expect(photo.result.photo.map((p: Json) => [p.width, p.height])).toEqual([[90, 68], [320, 240], [640, 480]])
    expect((await upload("sendPhoto", "photo", new Blob(["not an image"]), "x.png")).description).toBe("Bad Request: IMAGE_PROCESS_FAILED")
    const reused = await call("sendPhoto", { chat_id: CHAT, photo: photo.result.photo.at(-1).file_id })
    expect(reused.result.photo[0].file_id).toBe(photo.result.photo.at(-1).file_id)
    expect((await call("sendPhoto", { chat_id: CHAT, photo: "garbage" })).description).toBe("Bad Request: wrong file identifier/HTTP URL specified")
    const doc = await upload("sendDocument", "document", new Blob(["agenda: glue, clamps"], { type: "text/plain" }), "agenda.txt")
    expect(doc.result.document).toMatchObject({ file_name: "agenda.txt", mime_type: "text/plain", file_size: 20 })
    expect((await call("sendDocument", { chat_id: CHAT })).description).toBe("Bad Request: there is no document in the request")
    const file = await call("getFile", { file_id: doc.result.document.file_id })
    expect(file.result.file_path).toMatch(/^documents\/file_\d+\.txt$/)
    expect(await (await fetch(origin + "/file/bot" + TELEGRAM_TOKEN + "/" + file.result.file_path, { headers: { "x-vibestack-namespace": "bot" } })).text()).toBe("agenda: glue, clamps")
    expect((await fetch(origin + "/file/bot7000000001:forged/" + file.result.file_path)).status).toBe(401)
    expect((await call("getFile", { file_id: "missing" })).description).toBe("Bad Request: invalid file_id")

    expect((await call("getUpdates", { timeout: 30 })).result).toEqual([])
    const start = await control("message", { text: "/start" })
    expect(start.update).toMatchObject({ update_id: 100000001, message: { text: "/start", from: { id: CHAT }, entities: [{ type: "bot_command", offset: 0, length: 6 }] } })
    const polled = await call("getUpdates", { timeout: 30 })
    expect(polled.result).toEqual([start.update])
    expect((await call("getUpdates", { offset: start.update.update_id + 1 })).result).toEqual([])
    const tap = await control("callback_query", { message_id: prompt.result.message_id, data: "rsvp:yes" })
    expect(tap.update.callback_query).toMatchObject({ data: "rsvp:yes", from: { id: CHAT }, message: { message_id: prompt.result.message_id } })
    expect((await control("callback_query", { message_id: prompt.result.message_id, data: "rsvp:maybe" })).ok).toBe(false)
    expect((await call("getUpdates", { offset: tap.update.update_id, allowed_updates: ["callback_query"] })).result).toHaveLength(1)
    expect((await call("answerCallbackQuery", { callback_query_id: tap.update.callback_query.id, text: "Saved" })).result).toBe(true)
    expect((await call("answerCallbackQuery", { callback_query_id: tap.update.callback_query.id })).description).toBe("Bad Request: query is too old and response timeout expired or query ID is invalid")
    await call("getUpdates", { offset: tap.update.update_id + 1, allowed_updates: [] })

    expect((await control("message", { chat_id: GROUP, from_id: 5000000002, text: "chatting among ourselves" })).update).toBeNull()
    expect((await control("message", { chat_id: GROUP, from_id: 5000000002, text: "hey @sim_relay_bot" })).update.message.chat).toMatchObject({ id: GROUP, type: "supergroup" })
    expect((await control("message", { chat_id: GROUP, from_id: 5000000002, text: "/status@sim_relay_bot" })).update).not.toBeNull()
    const theirs = await control("message", { chat_id: GROUP, from_id: 5000000002, text: "/later" })
    expect((await call("deleteMessage", { chat_id: GROUP, message_id: theirs.message.message_id })).description).toBe("Bad Request: message can't be deleted for everyone")
    expect((await call("deleteMessage", { chat_id: CHAT, message_id: start.message.message_id })).result).toBe(true)
    expect((await call("deleteMessage", { chat_id: CHAT, message_id: start.message.message_id })).description).toBe("Bad Request: message to delete not found")
    expect((await control("message", { from: { id: 5000000003, first_name: "Riley", username: "riley_example" }, text: "/start" })).update.message.chat).toMatchObject({ id: 5000000003, type: "private" })
    expect((await call("sendMessage", { chat_id: 5000000003, text: "Welcome Riley" })).ok).toBe(true)

    expect((await call("setWebhook", { url: "https://example.com/hook" })).description).toBe("Bad Request: bad webhook: Failed to resolve host: Name or service not known")
    expect((await call("setWebhook", { url: "http://example.com/hook" })).description).toBe("Bad Request: bad webhook: An HTTPS URL must be provided for webhook")
    let failing = false
    const receiver = await hook((body, _req, res) => {
      if (failing) return reply(res, 500, { error: "down" })
      const update = JSON.parse(body) as Json
      reply(res, 200, update.message ? { method: "sendMessage", chat_id: update.message.chat.id, text: "echo: " + update.message.text } : {})
    })
    try {
      expect((await call("setWebhook", { url: receiver.url, secret_token: "bad token!" })).description).toBe("Bad Request: secret token contains unallowed characters")
      expect(await call("setWebhook", { url: receiver.url, secret_token: "sim-telegram-webhook-secret", drop_pending_updates: true })).toEqual({ status: 200, ok: true, result: true, description: "Webhook was set" })
      expect((await call("setWebhook", { url: receiver.url, secret_token: "sim-telegram-webhook-secret" })).description).toBe("Webhook is already set")
      expect(await call("getUpdates")).toMatchObject({ status: 409, description: "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first" })
      const pushed = await control("message", { text: "hello webhook" })
      expect(pushed.deliveries).toEqual([{ update_id: pushed.update.update_id, status: 200 }, { method: "sendMessage", ok: true }])
      expect(receiver.seen.at(-1)?.headers["x-telegram-bot-api-secret-token"]).toBe("sim-telegram-webhook-secret")
      expect(JSON.parse(receiver.seen.at(-1)?.body ?? "{}")).toEqual(pushed.update)
      const state = (await (await fetch(origin + "/__control/state", { headers: { "x-vibestack-namespace": "bot" } })).json() as Json).state
      expect(Object.values(state.messages).some((m: Json) => m.text === "echo: hello webhook")).toBe(true)
      expect(JSON.stringify(state)).not.toContain("sim-telegram-webhook-secret")
      failing = true
      expect((await control("message", { text: "are you there?" })).deliveries).toMatchObject([{ status: 500 }])
      expect((await call("getWebhookInfo")).result).toMatchObject({ url: receiver.url, pending_update_count: 1, last_error_message: "Wrong response from the webhook: 500" })
      failing = false
      expect((await control("deliver", {})).webhook).toMatchObject({ pending_update_count: 0 })
      expect(await call("deleteWebhook")).toMatchObject({ result: true, description: "Webhook was deleted" })
      expect((await call("getWebhookInfo")).result).toEqual({ url: "", has_custom_certificate: false, pending_update_count: 0 })
    } finally {
      await receiver.close()
    }

    await control("clock", { advance_ms: 49 * 3600_000 })
    expect((await call("deleteMessage", { chat_id: CHAT, message_id: bold.result.message_id })).description).toBe("Bad Request: message can't be deleted for everyone")
    expect((await call("sendMessage", { chat_id: 5000000003, text: "hi" }, "other")).description).toBe("Bad Request: chat not found")
    const log = await (await fetch(origin + "/__control/requests", { headers: { "x-vibestack-namespace": "bot" } })).json() as Json
    expect(log.requests.length).toBeGreaterThan(0)
    expect(JSON.stringify(log)).not.toContain(TELEGRAM_TOKEN)
    await fetch(origin + "/__control/reset", { method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": "bot" }, body: "{}" })
    expect((await call("sendMessage", { chat_id: 5000000003, text: "hi" })).description).toBe("Bad Request: chat not found")
    expect((await call("sendMessage", { chat_id: CHAT, text: "fresh" })).result.message_id).toBe(1)
  } finally {
    await telegram.stop()
  }
}, 60000)

test("a Reddit script app signs in, reads listings, posts, comments and trades private messages", async () => {
  const reddit = await startProvider("reddit")
  try {
    const { origin } = reddit
    const agent = "node:sim-chat-tests:v1.0 (by /u/sim_reader)"
    const basic = (pair: string) => "Basic " + Buffer.from(pair).toString("base64")
    const request = async (path: string, init: { form?: Record<string, string>, bearer?: string, auth?: string, ns?: string, ua?: string | null } = {}) => {
      const response = await fetch(origin + path, {
        method: init.form ? "POST" : "GET",
        headers: {
          "x-vibestack-namespace": init.ns ?? "subs",
          ...(init.ua === null ? {} : { "user-agent": init.ua ?? agent }),
          ...(init.bearer ? { authorization: "bearer " + init.bearer } : init.auth ? { authorization: init.auth } : {}),
          ...(init.form ? { "content-type": "application/x-www-form-urlencoded" } : {})
        },
        ...(init.form ? { body: new URLSearchParams(init.form).toString() } : {})
      })
      return { status: response.status, headers: response.headers, body: (response.status === 204 ? undefined : await response.json()) as Json }
    }
    const grant = async (form: Record<string, string>, pair = "sim-reddit-script-id:sim-reddit-script-secret", ns = "subs") =>
      (await request("/api/v1/access_token", { form, auth: basic(pair), ns })).body

    expect((await request("/r/exampleworkshop/new.json", { ua: null })).body).toEqual({ message: "Too Many Requests", error: 429 })
    expect((await request("/r/exampleworkshop/new.json", { ua: "python-requests/2.32" })).status).toBe(429)
    expect((await request("/api/v1/access_token", { form: { grant_type: "client_credentials" } })).body).toEqual({ message: "Unauthorized", error: 401 })
    expect(await grant({ grant_type: "password", username: "sim_reader", password: "wrong" })).toEqual({ error: "invalid_grant" })
    expect(await grant({ grant_type: "authorization_code", code: "x" })).toEqual({ error: "unsupported_grant_type" })
    expect(await grant({ grant_type: "password", username: "sim_reader", password: "sim-reddit-password" }, "sim-reddit-installed-id:")).toEqual({ error: "unauthorized_client" })
    const clock = async (body: object) => (await fetch(origin + "/__control/clock", { method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": "subs" }, body: JSON.stringify(body) })).json() as Promise<Json>
    expect(await clock({ freeze: true })).toMatchObject({ ok: true, frozen: true })
    const user = await grant({ grant_type: "password", username: "sim_reader", password: "sim-reddit-password" })
    expect(user).toEqual({ access_token: expect.any(String), token_type: "bearer", expires_in: 86400, scope: "*" })
    const app = await grant({ grant_type: "client_credentials" })
    const installed = await grant({ grant_type: "https://oauth.reddit.com/grants/installed_client", device_id: "sim-device-0000000000001" }, "sim-reddit-installed-id:")
    expect(installed.token_type).toBe("bearer")
    const readOnly = await grant({ grant_type: "password", username: "sim_reader", password: "sim-reddit-password", scope: "read" })
    expect(readOnly.scope).toBe("read")

    const me = await request("/api/v1/me", { bearer: user.access_token })
    expect(me.body).toMatchObject({ name: "sim_reader", id: "1sim0r", inbox_count: 0, has_mail: false })
    expect(Number(me.headers.get("x-ratelimit-remaining"))).toBe(999)
    expect(me.headers.get("x-ratelimit-used")).toBe("1")
    expect((await request("/api/v1/me")).body).toEqual({ message: "Unauthorized", error: 401 })
    expect((await request("/api/v1/me", { bearer: app.access_token })).body).toEqual({ message: "Forbidden", error: 403 })
    const forged = await request("/api/v1/me", { bearer: "forged-token" })
    expect(forged.status).toBe(401)
    expect(forged.headers.get("www-authenticate")).toBe('Bearer realm="reddit", error="invalid_token"')
    const narrow = await request("/api/v1/me", { bearer: readOnly.access_token })
    expect(narrow.headers.get("www-authenticate")).toBe('Bearer realm="reddit", error="insufficient_scope"')
    expect((await request("/r/exampleworkshop/new", { bearer: readOnly.access_token })).status).toBe(200)

    const ids = (listing: Json) => listing.data.children.map((c: Json) => c.data.id)
    expect(ids((await request("/r/exampleworkshop/new.json")).body)).toEqual(["1hq0003", "1hq0002", "1hq0001"])
    expect(ids((await request("/r/ExampleWorkshop/hot.json", { bearer: installed.access_token })).body)).toEqual(["1hq0002", "1hq0003", "1hq0001"])
    expect(ids((await request("/r/exampleworkshop.json")).body)).toEqual(["1hq0002", "1hq0003", "1hq0001"])
    const page = (await request("/r/exampleworkshop/new.json?limit=2")).body
    expect(page).toMatchObject({ kind: "Listing", data: { after: "t3_1hq0002", before: null, dist: 2 } })
    expect((await request("/r/exampleworkshop/new.json?limit=2&after=t3_1hq0002")).body.data).toMatchObject({ after: null, before: "t3_1hq0001", dist: 1 })
    const escapedPost = (await request("/r/exampleworkshop/new.json?limit=1")).body.data.children[0].data
    expect(escapedPost.selftext_html).toMatch(/^&lt;!-- SC_OFF --&gt;&lt;div class="md"&gt;/)
    expect((await request("/r/exampleworkshop/new.json?limit=1&raw_json=1")).body.data.children[0].data.selftext_html).toMatch(/^<!-- SC_OFF --><div class="md">/)
    expect((await request("/r/privatelab/new.json")).body).toEqual({ reason: "private", message: "Forbidden", error: 403 })
    expect((await request("/r/nosuchplace/new.json")).body).toEqual({ message: "Not Found", error: 404 })
    expect((await request("/r/exampleworkshop/about.json")).body).toMatchObject({ kind: "t5", data: { display_name: "exampleworkshop", name: "t5_3wkshp", subreddit_type: "public" } })

    const submit = (form: Record<string, string>, bearer = user.access_token) => request("/api/submit", { form: { api_type: "json", ...form }, bearer })
    expect((await submit({ sr: "exampleworkshop", kind: "self", title: "" })).body).toEqual({ json: { errors: [["NO_TEXT", "we need something here", "title"]] } })
    expect((await submit({ sr: "nosuchplace", kind: "self", title: "Hi" })).body.json.errors[0][0]).toBe("SUBREDDIT_NOEXIST")
    expect((await submit({ sr: "privatelab", kind: "self", title: "Hi" })).body.json.errors[0][0]).toBe("SUBREDDIT_NOTALLOWED")
    expect((await submit({ sr: "exampleworkshop", kind: "link", title: "Planter" , url: "https://example.com/projects/cedar-planter" })).body.json.errors[0][0]).toBe("ALREADY_SUB")
    expect((await submit({ sr: "exampleworkshop", kind: "link", title: "Planter", url: "notaurl" })).body.json.errors[0][0]).toBe("BAD_URL")
    expect((await submit({ sr: "exampleworkshop", kind: "self", title: "Hi" }, app.access_token)).status).toBe(403)
    const posted = (await submit({ sr: "exampleworkshop", kind: "self", title: "Shop vac recommendations?", text: "Mine is 15 years old & tired." })).body.json
    expect(posted).toEqual({ errors: [], data: { url: expect.stringMatching(/\/r\/exampleworkshop\/comments\/\w+\/shop_vac_recommendations\/$/), drafts_count: 0, id: expect.any(String), name: "t3_" + posted.data.id } })
    const fresh = (await request("/r/exampleworkshop/new.json?raw_json=1", { bearer: user.access_token })).body.data.children[0].data
    expect(fresh).toMatchObject({ id: posted.data.id, author: "sim_reader", selftext: "Mine is 15 years old & tired.", likes: true, score: 1, num_comments: 0 })
    const linked = (await submit({ sr: "sandbox", kind: "link", title: "Clamp guide", url: "https://example.com/clamps" })).body.json
    expect((await request("/api/info?url=" + encodeURIComponent("https://example.com/clamps"))).body.data.children.map((c: Json) => c.data.name)).toEqual([linked.data.name])

    const comment = await request("/api/comment", { form: { api_type: "json", thing_id: posted.data.name, text: "Check the filter first." }, bearer: user.access_token })
    expect(comment.body.json.data.things[0]).toMatchObject({ kind: "t1", data: { body: "Check the filter first.", parent_id: posted.data.name, link_id: posted.data.name, is_submitter: true } })
    expect((await request("/api/comment", { form: { api_type: "json", thing_id: "t3_zzzzzz", text: "hi" }, bearer: user.access_token })).body.json.errors[0][0]).toBe("DELETED_LINK")
    expect((await request("/api/comment", { form: { api_type: "json", thing_id: posted.data.name, text: " " }, bearer: user.access_token })).body.json.errors[0][0]).toBe("NO_TEXT")
    const info = await request("/api/info?id=" + [posted.data.name, comment.body.json.data.things[0].data.name, "t5_3wkshp", "t3_missing"].join(","), { bearer: user.access_token })
    expect(info.body.data.children.map((c: Json) => c.kind)).toEqual(["t3", "t1", "t5"])
    expect(info.body.data.children[0].data.num_comments).toBe(1)

    expect((await request("/api/compose", { form: { api_type: "json", to: "nobody_here", subject: "Hi", text: "x" }, bearer: user.access_token })).body.json.errors[0][0]).toBe("USER_DOESNT_EXIST")
    expect((await request("/api/compose", { form: { api_type: "json", to: "avery_example", subject: "", text: "x" }, bearer: user.access_token })).body.json.errors[0][0]).toBe("NO_SUBJECT")
    expect((await request("/api/compose", { form: { api_type: "json", to: "avery_example", subject: "Swap meet", text: "Bringing clamps." }, bearer: user.access_token })).body).toEqual({ json: { errors: [] } })
    expect((await request("/message/sent", { bearer: user.access_token })).body.data.children[0].data).toMatchObject({ subject: "Swap meet", dest: "avery_example", author: "sim_reader" })
    expect((await request("/message/inbox", { bearer: app.access_token })).status).toBe(403)

    const mail = await (await fetch(origin + "/__control/message", { method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": "subs" },
      body: JSON.stringify({ author: "avery_example", subject: "Swap meet", text: "See you there" }) })).json() as Json
    expect(mail.thing).toMatchObject({ kind: "t4", data: { author: "avery_example", dest: "sim_reader" } })
    await fetch(origin + "/__control/comment", { method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": "subs" },
      body: JSON.stringify({ author: "jordan_sample", parent: posted.data.name, text: "Try a cyclone separator" }) })
    expect((await request("/api/v1/me", { bearer: user.access_token })).body).toMatchObject({ inbox_count: 2, has_mail: true })
    const inbox = (await request("/message/inbox.json", { bearer: user.access_token })).body.data.children
    expect(inbox.map((c: Json) => [c.kind, c.data.new, c.data.type ?? null])).toEqual([["t1", true, "post_reply"], ["t4", true, "unknown"]])
    const answer = await request("/api/comment", { form: { api_type: "json", thing_id: mail.thing.data.name, text: "Great" }, bearer: user.access_token })
    expect(answer.body.json.data.things[0]).toMatchObject({ kind: "t4", data: { subject: "re: Swap meet", dest: "avery_example", parent_id: mail.thing.data.name, first_message_name: mail.thing.data.name } })
    expect((await request("/api/read_message", { form: { id: inbox.map((c: Json) => c.data.name).join(",") }, bearer: user.access_token })).status).toBe(200)
    expect((await request("/message/unread", { bearer: user.access_token })).body.data.children).toEqual([])

    expect(ids((await request("/r/exampleworkshop/new.json", { ns: "elsewhere" })).body)).toEqual(["1hq0003", "1hq0002", "1hq0001"])
    expect((await request("/api/v1/me", { bearer: user.access_token, ns: "elsewhere" })).status).toBe(401)
    const state = await (await fetch(origin + "/__control/state", { headers: { "x-vibestack-namespace": "subs" } })).json() as Json
    expect(JSON.stringify(state)).not.toContain(user.access_token)
    expect((await request("/api/v1/revoke_token", { form: { token: readOnly.access_token, token_type_hint: "access_token" }, auth: basic("sim-reddit-script-id:sim-reddit-script-secret") })).status).toBe(204)
    expect((await request("/r/exampleworkshop/new", { bearer: readOnly.access_token })).status).toBe(401)
    await clock({ advance_ms: 24 * 3600_000 - 1 })
    expect((await request("/api/v1/me", { bearer: user.access_token })).status).toBe(200)
    await clock({ advance_ms: 1 })
    expect((await request("/api/v1/me", { bearer: user.access_token })).status).toBe(401)
    await clock({ advance_ms: 3600_000 })
    expect((await request("/api/v1/me", { bearer: user.access_token })).status).toBe(401)
    await fetch(origin + "/__control/reset", { method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": "subs" }, body: "{}" })
    expect(ids((await request("/r/exampleworkshop/new.json")).body)).toEqual(["1hq0003", "1hq0002", "1hq0001"])
  } finally {
    await reddit.stop()
  }
}, 60000)

test("a synthetic Signal bridge searches contacts, threads replies and replays only this run's events", async () => {
  const {origin,stop} = await startProvider("signal")
  const request = (path:string, body?:object, ns = "garden", extra:Record<string,string> = {}) =>
    fetch(origin+path,{method:body ? "POST" : "GET",redirect:"error",body:JSON.stringify(body),
      headers:{"x-vibestack-namespace":ns,"content-type":"application/json",...extra}})
  const json = async (path:string, body?:object, status = 200, ns = "garden") => {
    const response = await request(path,body,ns)
    expect(response.status,path).toBe(status)
    return response.json() as Promise<Json>
  }
  const events = async (ns:string, cursor?:string) => {
    const response = await request("/events",undefined,ns,cursor ? {"last-event-id":cursor} : {})
    expect(response.headers.get("content-type")).toContain("text/event-stream")
    if (!response.body) throw new Error("Event stream not available")
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let pending = ""
    return async () => {
      for (;;) {
        const end = pending.indexOf("\n\n")
        if (end === -1) {
          const {value,done} = await reader.read()
          if (done) return null
          pending += decoder.decode(value,{stream:true})
          continue
        }
        const block = pending.slice(0,end)
        pending = pending.slice(end+2)
        if (block.startsWith(":")) continue
        const [id,event,data] = block.split("\n")
        return {id:id.slice(4),event:event.slice(7),data:JSON.parse(data.slice(6)) as Json}
      }
    }
  }
  try {
    const start = await json("/status")
    expect(start).toEqual({simulated:true,self:"me",cursor:0,unread:2})
    expect((await json("/contacts")).contacts).toHaveLength(3)
    const {contacts:[contact]} = await json("/search?q=RIVER")
    expect(contact).toEqual(await json("/contacts/river"))
    expect((await json("/contacts/garden")).members).toContain(contact.id)
    const page = await json("/messages?limit=1")
    expect(page).toMatchObject({next:"m1",messages:[{id:"m1",read:false,from:"river"}]})
    expect(await json("/messages?limit=1&after="+String(page.next))).toMatchObject({next:null,messages:[{threadId:"garden"}]})
    const incoming = await json("/messages/m1")
    expect((await json("/search?q=greenhouse")).messages).toEqual([incoming])
    const plan = await request("/attachments/a1")
    expect(plan.headers.get("content-disposition")).toContain("planting-plan.txt")
    expect(await plan.text()).toContain("South bed: squash")
    const stream = await events("garden")
    const other = await events("elsewhere")
    const first = await json("/__control/message",{from:"jo",text:"Another run"},201,"elsewhere")
    expect(await other()).toEqual({id:"1",event:"message",data:first})
    const read = await json("/read",{messageId:incoming.id})
    expect(read.read).toBe(true)
    expect(await stream()).toEqual({id:"1",event:"read",data:read})
    expect(await json("/read",{messageId:incoming.id})).toEqual(read)
    const file = await json("/attachments",{name:"seeds.txt",text:"Peas 🌱"},201)
    expect(file).toEqual({id:"a2",name:"seeds.txt",bytes:9})
    expect(await (await request("/attachments/"+String(file.id))).text()).toBe("Peas 🌱")
    await json("/attachments/a2",undefined,404,"elsewhere")
    const draft = {to:contact.id,text:"I'll bring seeds.",replyTo:incoming.id,attachmentIds:[file.id],clientMessageId:"reply-1"}
    const sent = await json("/send",draft,201)
    expect(sent).toMatchObject({...draft,id:"m3",threadId:"river",from:"me",read:true})
    expect(await stream()).toEqual({id:"2",event:"message",data:sent})
    expect(await json("/send",draft)).toEqual(sent)
    expect(await json("/send",{...draft,text:"Conflicting retry"},409)).toMatchObject({error:"client_message_id_reused"})
    expect((await json("/messages?thread=river")).messages).toEqual([read,sent])
    const replay = await events("garden","1")
    expect(await replay()).toEqual({id:"2",event:"message",data:sent})
    const group = await json("/__control/message",{from:"jo",group:"garden",text:"What should we plant?"},201)
    expect(group).toMatchObject({id:"m4",threadId:"garden",from:"jo",read:false})
    expect(await replay()).toEqual({id:"3",event:"message",data:group})
    expect(await stream()).toEqual({id:"3",event:"message",data:group})
    const reply = await json("/send",{to:"garden",text:"Peas!",replyTo:group.id},201)
    expect(await replay()).toEqual({id:"4",event:"message",data:reply})
    expect(await stream()).toEqual({id:"4",event:"message",data:reply})
    expect((await json("/messages?thread=garden&after=m2")).messages).toEqual([group,reply])
    expect(await json("/status")).toMatchObject({cursor:4,unread:2})
    await json("/__control/reset",{})
    expect(await stream()).toBeNull()
    expect(await replay()).toBeNull()
    expect(await json("/status")).toEqual(start)
    expect(await json("/messages/m1")).toEqual(incoming)
    await json("/messages/m3",undefined,404)
    await json("/attachments/a2",undefined,404)
    const elsewhere = await json("/read",{messageId:first.id},200,"elsewhere")
    expect(await other()).toEqual({id:"2",event:"read",data:elsewhere})
    await json("/__control/reset",{all:true})
    expect(await other()).toBeNull()
    expect(await json("/status",undefined,200,"elsewhere")).toEqual(start)
  } finally { await stop() }
})

test("the Signal bridge rejects invalid recipients, foreign threads and external attachment references without changing state", async () => {
  const {origin,stop} = await startProvider("signal")
  const call = (path:string,body?:object,extra:Record<string,string>={}) =>
    fetch(origin+path,{method:body ? "POST" : "GET",redirect:"error",body:JSON.stringify(body),
      headers:{"content-type":"application/json","x-vibestack-namespace":"refusal",...extra}})
  try {
    const before = await (await call("/__control/state")).json()
    const invalid: [string, object | undefined, number][] = [
      ["/send",{text:"No recipient"},404],
      ["/send",{to:"unlisted",text:"No delivery"},404],
      ["/send",{to:"river",text:" "},400],
      ["/send",{to:"river",text:"x".repeat(4001)},400],
      ["/send",{to:"river",text:"Wrong thread",replyTo:"m2"},400],
      ["/send",{to:"river",text:"Invalid attachment",attachmentIds:["a1","a1"]},400],
      ["/send",{to:"river",text:"Unknown attachment",attachmentIds:["missing"]},400],
      ["/send",{to:"river",text:"Wrong type",attachmentIds:[1]},400],
      ["/send",{to:"river",text:"Unknown field",url:"https://outside.invalid"},400],
      ["/send",{to:"river",text:"Invalid retry",clientMessageId:" "},400],
      ["/read",{messageId:"m0"},404],
      ["/attachments",{name:"../private.txt",text:"Rejected"},400],
      ["/attachments",{name:"too-long.txt",text:"x".repeat(8193)},400],
      ["/attachments",{name:"file.txt",url:"https://outside.invalid"},400],
      ["/__control/message",{from:"sol",group:"garden",text:"Not a member"},403],
      ["/__control/message",{from:"unlisted",text:"Unknown sender"},404],
      ["/messages?thread=river&after=m2",undefined,400],
      ["/messages?thread=unlisted",undefined,404],
      ["/messages?limit=0",undefined,400],
      ["/messages?limit=101",undefined,400],
      ["/events?after=1",undefined,400],
      ["/events?after=-1",undefined,400],
      ["/search?q=%20",undefined,400]
    ]
    for (const [path,body,status] of invalid) {
      const response = await call(path,body)
      expect(response.status,path).toBe(status)
      expect(await response.json()).toMatchObject({ok:false,error:expect.any(String)})
    }
    const blocked = await call("/send",{to:"river",text:"External write"},{origin:"https://outside.invalid"})
    expect(blocked.status).toBe(403)
    await blocked.body?.cancel()
    expect(await (await call("/__control/state")).json()).toEqual(before)
    const audit = await (await call("/__control/requests")).text()
    expect(audit).not.toContain("Wrong thread")
    expect(audit).not.toContain("outside.invalid")
  } finally { await stop() }
})

test("the webhook sink accepts Slack blocks and JSON alerts, filters previews and reports every retry", {timeout:60000}, async () => {
  const {origin,stop} = await startProvider("webhook-sink")
  const receive = (path:string, body?:object, ns = "ops", extra:Record<string,string> = {}) =>
    fetch(origin+path,{method:body ? "POST" : "GET",redirect:"manual",body:JSON.stringify(body),
      headers:{"content-type":"application/json","x-vibestack-namespace":ns,...extra}})
  const json = async (path:string, body?:object, status = 200, ns = "ops") => {
    const res = await receive(path,body,ns)
    expect(res.status,path).toBe(status)
    expect(res.headers.get("location")).toBeNull()
    return await res.json() as Json
  }
  try {
    const slack = {
      text:"demo: backup complete",blocks:[
        {type:"section",text:{type:"plain_text",text:"test: archive ready"}},
        {type:"section",text:{type:"mrkdwn",text:"demo: secret private-value"}}
      ],attachments:[{text:"fixture: run one",image_url:"https://outside.invalid/hidden-media"}],
      credentials:{key:"do-not-record"},token:"do-not-record",webhook:"https://outside.invalid/hidden-url"
    }
    await json("/__control/response",{path:"/slack",status:429,error:"rate_limited",count:2,retryAfter:0})
    expect(await json("/alerts",{event:"unmarked event",message:"demo: database ready",secret:"do-not-record"})).toEqual({ok:true,id:1})
    const empty = await receive("/slack",{text:" "})
    expect(empty.status).toBe(400)
    expect(await empty.text()).toBe("invalid_payload")
    for (const status of [429,429,200]) {
      const response = await receive("/slack?token=hidden-query",slack,"ops",{
        authorization:"Bearer hidden-header",cookie:"session=hidden-cookie","x-api-key":"hidden-marker"
      })
      expect(response.status).toBe(status)
      expect(response.headers.get("content-type")).toContain("text/plain")
      expect(response.headers.get("retry-after")).toBe(status === 429 ? "0" : null)
      expect(await response.text()).toBe(status === 429 ? "rate_limited" : "ok")
    }
    const form = await fetch(origin+"/slack?run=ops",{method:"POST",redirect:"error",
      body:new URLSearchParams({payload:JSON.stringify({blocks:[{type:"header",text:{type:"plain_text",text:"demo: inform the team"}}]})})})
    expect(await form.text()).toBe("ok")
    expect(await json("/",{text:"no public preview",details:{message:"hidden-details"}})).toEqual({ok:true,id:6})
    const first = await json("/events?limit=2")
    expect(first).toMatchObject({cursor:2,more:true,dropped:0,events:[
      {id:1,path:"/alerts",status:200,accepted:true,previews:["demo: database ready"]},
      {id:2,path:"/slack",status:429,accepted:false,blocks:2,attachments:1,previews:["demo: backup complete","test: archive ready","fixture: run one"]}
    ]})
    const rest = await json("/events?after=2")
    expect(rest.events.map((r:Json) => [r.id,r.status,r.accepted])).toEqual([[3,429,false],[4,200,true],[5,200,true],[6,200,true]])
    expect(rest.events[2].previews).toEqual(["demo: inform the team"])
    expect(rest.events[3].previews).toEqual([])
    expect(await json("/__control/response")).toEqual({ok:true,armed:[]})
    const snapshot = await json("/__control/state")
    expect(snapshot.state.events).toEqual([...first.events,...rest.events])
    const log = await json("/__control/requests")
    for (const entry of log.requests) {
      expect(entry).toMatchObject({headers:{},query:{},namespace:"ops"})
      expect(entry).not.toHaveProperty("body")
    }
    expect(JSON.stringify({snapshot,log})).not.toMatch(/hidden-|do-not-record|private-value|unmarked event|no public preview|outside\.invalid/)
    expect((await json("/events",undefined,200,"other")).events).toEqual([])
    await json("/__control/reset",{})
    expect((await json("/__control/requests")).requests).toEqual([])
    expect(await json("/events")).toEqual({events:[],cursor:0,more:false,dropped:0})
  } finally { await stop() }
})

test("the webhook sink refuses redirects across control aliases, caps readback and keeps resets in one namespace", {timeout:60000}, async () => {
  const {origin,stop} = await startProvider("webhook-sink")
  const post = (path:string,body:object,ns = "a",extra:Record<string,string>={}) => fetch(origin+path,{
    method:"POST",redirect:"manual",headers:{"x-vibestack-namespace":ns,"content-type":"application/json",...extra},body:JSON.stringify(body)
  })
  const read = async (path:string,ns = "a",expected = 200) => {
    const response = await fetch(origin+path,{headers:{"x-vibestack-namespace":ns},redirect:"error"})
    expect(response.status,path).toBe(expected)
    if (expected === 403) { await response.body?.cancel(); return null }
    return await response.json() as Json
  }
  try {
    for (const path of ["/__control/response","/__control/fault"]) {
      for (const body of [{status:302},{status:307,headers:{location:"https://outside.invalid"}},{status:500,body:"hidden"},
        {status:503,error:"unlisted"}, {status:200,error:"invalid_payload"},{status:429,retryAfter:61},
        {status:200,retryAfter:0},{status:400,count:11},{status:500,count:0},{status:429,namespace:"b"}]) {
        const invalid = await post(path,body)
        expect(invalid.status).toBe(400)
        expect(invalid.headers.get("location")).toBeNull()
        expect(await invalid.json()).toEqual({ok:false,error:"invalid_override"})
      }
    }
    expect(await read("/__control/fault")).toEqual({ok:true,armed:[]})
    await (await post("/__control/response",{status:403,error:"action_prohibited"})).body?.cancel()
    const refused = await post("/slack",{text:"demo: read only"})
    expect(refused.status).toBe(403)
    expect(await refused.text()).toBe("action_prohibited")
    await (await post("/__control/reset",{})).body?.cancel()
    for (const [path,status] of [["/alerts?run=b",403],["/alerts?run=a&run=a",403],["/services/hidden-path",403]] as const) {
      const rejected = await post(path,{event:"demo: rejected"})
      expect(rejected.status).toBe(status)
      await rejected.body?.cancel()
    }
    const denied = await post("/alerts",{event:"demo: rejected"},"a",{origin:"https://outside.invalid"})
    expect(denied.status).toBe(403)
    await denied.body?.cancel()
    const oversized = await post("/alerts",{text:"a".repeat(33000)})
    expect(oversized.status).toBe(413)
    await oversized.body?.cancel()
    for (const path of ["/events?after=-1","/events?limit=0","/events?limit=65","/events?after=1"]) await read(path,"a",400)
    await read("/__control/state?all=1","a",403)
    await read("/__control/requests?namespace=b","a",403)
    expect(await (await post("/__control/reset",{all:true})).json()).toMatchObject({ok:false})
    expect((await read("/events")).events).toEqual([])
    expect(await (await post("/__control/response",{status:204},"b")).json()).toMatchObject({ok:true})
    for (let i = 1; i <= 67; i++) {
      expect(await (await post("/alerts",{text:"demo: attempt "+String(i)})).json()).toEqual({ok:true,id:i})
    }
    const page = await read("/events?limit=64")
    expect(page).toMatchObject({dropped:3,cursor:67,more:false})
    expect(page.events).toHaveLength(64)
    expect(page.events[0]).toMatchObject({id:4,previews:["demo: attempt 4"]})
    expect(await (await post("/__control/reset",{})).json()).toEqual({ok:true,namespace:"a",reset:true})
    expect((await read("/events")).events).toEqual([])
    const empty = await post("/alerts",{text:"demo: separate run"},"b")
    expect(empty.status).toBe(204)
    expect(await empty.text()).toBe("")
    expect((await read("/events","b")).events).toMatchObject([{id:1,status:204,accepted:true}])
    await (await post("/__control/response",{status:503})).body?.cancel()
    const clear = await fetch(origin+"/__control/response?run=a",{method:"DELETE",redirect:"error"})
    expect(await clear.json()).toEqual({ok:true,armed:[]})
  } finally { await stop() }
})

test("a failed Telegram webhook is retried over loopback HTTP and leaves a single accepted alert", {timeout:60000}, async () => {
  const sink = await startProvider("webhook-sink")
  const bot = await startProvider("telegram")
  try {
    const post = async (url:string,body:object) => {
      const response = await fetch(url,{method:"POST",redirect:"error",headers:{"content-type":"application/json"},body:JSON.stringify(body)})
      expect(response.status).toBe(200)
      return await response.json() as Json
    }
    const target = sink.origin+"/alerts?run=telegram"
    const base = bot.origin+"/bot"+TELEGRAM_TOKEN+"/"
    await post(sink.origin+"/__control/response?run=telegram",{status:503,error:"temporarily_unavailable",retryAfter:0})
    expect((await post(base+"setWebhook",{url:target,drop_pending_updates:true})).ok).toBe(true)
    const queued = await post(bot.origin+"/__control/message",{text:"demo: task completed"})
    expect(queued.deliveries).toEqual([{update_id:queued.update.update_id,status:503}])
    expect((await post(base+"getWebhookInfo",{})).result.pending_update_count).toBe(1)
    const retried = await post(bot.origin+"/__control/deliver",{})
    expect(retried.deliveries).toEqual([{update_id:queued.update.update_id,status:200}])
    expect(retried.webhook.pending_update_count).toBe(0)
    expect((await post(bot.origin+"/__control/deliver",{})).deliveries).toEqual([])
    const data = await (await fetch(sink.origin+"/events?run=telegram",{redirect:"error"})).json() as Json
    expect(data.events).toMatchObject([
      {id:1,status:503,accepted:false,previews:["demo: task completed"]},
      {id:2,status:200,accepted:true,previews:["demo: task completed"]}
    ])
  } finally { await bot.stop(); await sink.stop() }
})
