// spec/index.md, "Story: Enter a simulation"
import { spawn } from "node:child_process"
import { createHash, createHmac, createPublicKey, randomBytes, verify } from "node:crypto"
import { once } from "node:events"
import { createServer, type IncomingHttpHeaders } from "node:http"
import { createInterface } from "node:readline"
import { expect, test } from "vitest"
import { startProvider } from "../emulators/providers.ts"

type Hit = { headers: IncomingHttpHeaders, body: string }
type Json = ReturnType<typeof JSON.parse>

async function receiver() {
  const hits: Hit[] = []
  const waiters: { count: number, resolve: () => void }[] = []
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += String(chunk)
    hits.push({ headers: req.headers, body })
    res.writeHead(200).end()
    for (const waiter of waiters.filter(w => hits.length >= w.count)) waiter.resolve()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  const port = typeof address === "object" && address ? address.port : 0
  return {
    url: `http://127.0.0.1:${port}/hooks`, hits,
    until: (count: number) => hits.length >= count ? Promise.resolve() : new Promise<void>(resolve => waiters.push({ count, resolve })),
    close: async () => { server.closeAllConnections(); server.close(); await once(server, "close") }
  }
}

function client(origin: string, base: Record<string, string>) {
  return async (path: string, init: { method?: string, body?: unknown, headers?: Record<string, string>, ns?: string } = {}) => {
    const response = await fetch(origin + path, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"), redirect: "manual",
      headers: { "content-type": "application/json", "x-vibestack-namespace": init.ns ?? "mail", ...base, ...init.headers },
      ...(init.body === undefined ? {} : { body: typeof init.body === "string" ? init.body : JSON.stringify(init.body) })
    })
    const text = await response.text()
    let json: Json = {}
    try { json = text ? JSON.parse(text) : {} } catch { json = { text } }
    return { status: response.status, headers: response.headers, json, text }
  }
}

async function withProvider(id: string, exercise: (origin: string) => Promise<void>) {
  const provider = await startProvider(id)
  try { await exercise(provider.origin) } finally { await provider.stop() }
}

const svixValid = (secret: string, hit: Hit) => {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64")
  const id = String(hit.headers["svix-id"])
  const timestamp = String(hit.headers["svix-timestamp"])
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${hit.body}`).digest("base64")
  return String(hit.headers["svix-signature"]).split(" ").includes(`v1,${expected}`) && Math.abs(Date.now() / 1000 - Number(timestamp)) < 300
}

test("Resend sends single and batch email, signs Svix webhooks for test recipients, verifies domains and isolates namespaces", () =>
  withProvider("resend", async origin => {
    const call = client(origin, { authorization: "Bearer re_sim_resend_api_key" })
    const hooks = await receiver()
    try {
      expect((await call("/domains", { headers: { authorization: "" } })).json).toMatchObject({ statusCode: 401, name: "missing_api_key" })
      expect((await call("/emails", { body: {}, headers: { authorization: "Bearer re_wrong" } })).json).toMatchObject({ statusCode: 401, name: "validation_error", message: "API key is invalid" })
      expect((await call("/domains", { headers: { authorization: "Bearer re_wrong" } })).status).toBe(400)
      expect((await call("/domains", { headers: { authorization: "Bearer re_sim_resend_sending_key" } })).json).toMatchObject({ statusCode: 401, name: "restricted_api_key" })
      expect((await call("/domains")).json).toMatchObject({ object: "list", data: [{ name: "example.com", status: "verified" }] })
      expect((await call("/webhooks", { body: { endpoint: "https://hooks.example.com/resend", events: ["email.sent"] } })).status).toBe(422)
      expect((await call("/webhooks", { body: { endpoint: hooks.url, events: ["email.nope"] } })).status).toBe(422)
      const webhook = await call("/webhooks", { body: { endpoint: hooks.url, events: ["email.sent", "email.delivered", "email.bounced", "email.complained"] } })
      expect(webhook.json).toMatchObject({ object: "webhook", id: expect.any(String), signing_secret: expect.stringMatching(/^whsec_/) })
      const secret = webhook.json.signing_secret
      const message = { from: "Acme <hello@example.com>", to: ["delivered@resend.dev"], subject: "Welcome", html: "<p>Hi</p>", tags: [{ name: "category", value: "welcome" }] }
      expect((await call("/emails", { body: { ...message, from: "news@example.org" } })).json).toMatchObject({ statusCode: 403, name: "validation_error", message: expect.stringContaining("example.org domain is not verified") })
      expect((await call("/emails", { body: { ...message, subject: undefined } })).json).toMatchObject({ statusCode: 422, name: "missing_required_field", message: "Missing `subject` field." })
      expect((await call("/emails", { body: { ...message, to: ["not-an-address"] } })).json).toMatchObject({ statusCode: 422, name: "validation_error" })
      expect((await call("/emails", { body: { ...message, html: undefined } })).json).toMatchObject({ statusCode: 422, name: "missing_required_field" })
      expect((await call("/emails", { body: message, headers: { authorization: "Bearer re_sim_resend_sending_key" } })).status).toBe(200)
      await hooks.until(2)
      const sent = await call("/emails", { body: message, headers: { "idempotency-key": "welcome-1" } })
      expect(sent.json).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/) })
      expect((await call("/emails", { body: message, headers: { "idempotency-key": "welcome-1" } })).json).toEqual(sent.json)
      expect((await call("/emails", { body: { ...message, subject: "Other" }, headers: { "idempotency-key": "welcome-1" } })).json).toMatchObject({ statusCode: 409, name: "invalid_idempotent_request" })
      await hooks.until(4)
      const events = hooks.hits.slice(2, 4).map(hit => JSON.parse(hit.body))
      expect(events.map(e => e.type)).toEqual(["email.sent", "email.delivered"])
      expect(events[1]).toMatchObject({ data: { email_id: sent.json.id, to: ["delivered@resend.dev"], subject: "Welcome", tags: { category: "welcome" } } })
      expect(hooks.hits.every(hit => svixValid(secret, hit))).toBe(true)
      expect(svixValid(secret, { ...hooks.hits[2]!, body: hooks.hits[2]!.body.replace("Welcome", "Tampered") })).toBe(false)
      expect((await call(`/emails/${sent.json.id}`)).json).toMatchObject({ object: "email", id: sent.json.id, last_event: "delivered", to: ["delivered@resend.dev"], html: "<p>Hi</p>", text: null })
      expect((await call("/emails/not-a-uuid")).json).toMatchObject({ statusCode: 422, name: "invalid_parameter" })
      expect((await call("/emails/00000000-0000-4000-8000-000000000000")).json).toMatchObject({ statusCode: 404, name: "not_found" })
      const batch = await call("/emails/batch", { body: [{ ...message, to: "bounced@resend.dev" }, { ...message, to: ["complained+label@resend.dev"] }] })
      expect(batch.json.data).toHaveLength(2)
      await hooks.until(9)
      const later = hooks.hits.slice(4).map(hit => JSON.parse(hit.body))
      expect(later.map(e => e.type).sort()).toEqual(["email.bounced", "email.complained", "email.delivered", "email.sent", "email.sent"])
      expect(later.find(e => e.type === "email.bounced").data).toMatchObject({ email_id: batch.json.data[0].id, bounce: { type: "Permanent" } })
      expect((await call(`/emails/${batch.json.data[0].id}`)).json.last_event).toBe("bounced")
      expect((await call("/emails/batch", { body: [{ ...message, attachments: [{ filename: "a.txt", content: "YQ==" }] }] })).json).toMatchObject({ statusCode: 422, name: "validation_error" })
      const permissive = await call("/emails/batch", { body: [message, { ...message, from: "bad" }], headers: { "x-batch-validation": "permissive" } })
      expect(permissive.json).toMatchObject({ data: [{ id: expect.any(String) }], errors: [{ index: 1, message: expect.stringContaining("`from`") }] })
      await hooks.until(11)
      const domain = await call("/domains", { body: { name: "mail.example.org" } })
      expect(domain.json).toMatchObject({ name: "mail.example.org", status: "not_started", records: expect.any(Array) })
      expect((await call("/domains", { body: { name: "mail.example.org" } })).status).toBe(403)
      expect((await call("/emails", { body: { ...message, from: "team@mail.example.org" } })).status).toBe(403)
      expect((await call(`/domains/${domain.json.id}/verify`, { method: "POST" })).json).toEqual({ object: "domain", id: domain.json.id })
      expect((await call(`/domains/${domain.json.id}`)).json).toMatchObject({ object: "domain", status: "verified" })
      expect((await call("/emails", { body: { ...message, from: "team@mail.example.org", to: "suppressed@resend.dev" } })).status).toBe(200)
      await hooks.until(12)
      const control = await call("/__control/events", { body: { id: sent.json.id, event: "email.complained" } })
      expect(control.json).toEqual({ ok: true, deliveries: [{ event: "email.complained", url: hooks.url, status: 200 }] })
      expect((await call("/__control/events", { body: { id: sent.json.id, event: "email.unknown" } })).status).toBe(400)
      const listed = await call("/__control/messages")
      expect(listed.json.messages).toHaveLength(6)
      const state = await call("/__control/state")
      expect(state.text).not.toContain("re_sim_resend_api_key")
      expect(state.json.state.deliveries.length).toBe(13)
      expect((await call(`/emails/${sent.json.id}`, { ns: "other" })).status).toBe(404)
      expect((await call("/__control/messages", { ns: "other" })).json.messages).toEqual([])
      expect((await call("/__control/reset", { body: {} })).status).toBe(200)
      expect((await call(`/emails/${sent.json.id}`)).status).toBe(404)
      expect((await call("/webhooks")).json.data).toEqual([])
    } finally { await hooks.close() }
  }), 60000)

test("SendGrid accepts v3 mail sends, renders dynamic templates and signs Event Webhook batches with ECDSA", () =>
  withProvider("sendgrid", async origin => {
    const call = client(origin, { authorization: "Bearer SG.sim-sendgrid.sim-sendgrid-api-key" })
    const hooks = await receiver()
    try {
      expect((await call("/v3/mail/send", { body: {}, headers: { authorization: "" } })).json).toEqual({ errors: [{ field: null, message: "authorization required", help: null }] })
      expect((await call("/v3/mail/send", { body: {}, headers: { authorization: "Bearer SG.wrong.key" } })).status).toBe(401)
      expect((await call("/v3/user/webhooks/event/settings", { method: "PATCH", body: { url: "https://hooks.example.com/sg" } })).json).toMatchObject({ errors: [{ field: "url" }] })
      const settings = await call("/v3/user/webhooks/event/settings", { method: "PATCH", body: { enabled: true, url: hooks.url, processed: true, delivered: true, bounce: true, dropped: true, open: true } })
      expect(settings.json).toMatchObject({ enabled: true, url: hooks.url, delivered: true, click: false })
      const signed = await call("/v3/user/webhooks/event/settings/signed", { method: "PATCH", body: { enabled: true } })
      const publicKey = createPublicKey({ key: Buffer.from(signed.json.public_key, "base64"), format: "der", type: "spki" })
      expect(publicKey.asymmetricKeyDetails).toMatchObject({ namedCurve: "prime256v1" })
      const invalid = await call("/v3/mail/send", { body: { personalizations: [] } })
      expect(invalid.status).toBe(400)
      expect(invalid.json.errors.map((e: Json) => e.field)).toEqual(["personalizations", "from.email", "subject", "content"])
      expect((await call("/v3/mail/send", { body: { personalizations: [{ to: [{ email: "nope" }] }], from: { email: "a@example.com" }, subject: "s", content: [{ type: "text/plain", value: "x" }] } })).json.errors[0].field).toBe("personalizations.0.to.0.email")
      const mail = { from: { email: "orders@example.com", name: "Orders" }, subject: "Receipt", content: [{ type: "text/plain", value: "Thanks" }, { type: "text/html", value: "<p>Thanks</p>" }],
        categories: ["receipt"], custom_args: { order: "42" } }
      const sent = await call("/v3/mail/send", { body: { ...mail, personalizations: [{ to: [{ email: "alex@example.com" }, { email: "bounce@example.net" }] }] } })
      expect(sent.status).toBe(202)
      expect(sent.text).toBe("")
      const messageId = sent.headers.get("x-message-id")
      expect(messageId).toMatch(/^[\w-]{22}$/)
      await hooks.until(1)
      const [hit] = hooks.hits
      const signature = Buffer.from(String(hit!.headers["x-twilio-email-event-webhook-signature"]), "base64")
      const timestamp = String(hit!.headers["x-twilio-email-event-webhook-timestamp"])
      expect(verify("sha256", Buffer.from(timestamp + hit!.body), publicKey, signature)).toBe(true)
      expect(verify("sha256", Buffer.from(timestamp + hit!.body + " "), publicKey, signature)).toBe(false)
      const batch = JSON.parse(hit!.body)
      expect(batch.map((e: Json) => `${e.email}:${e.event}`)).toEqual(["alex@example.com:processed", "alex@example.com:delivered", "bounce@example.net:processed", "bounce@example.net:bounce"])
      expect(batch[1]).toMatchObject({ sg_message_id: `${messageId}.filterdrecv-0`, category: ["receipt"], order: "42", timestamp: expect.any(Number) })
      expect((await call("/v3/mail/send", { body: { ...mail, personalizations: [{ to: [{ email: "bounce@example.net" }] }] } })).status).toBe(202)
      await hooks.until(2)
      expect(JSON.parse(hooks.hits[1]!.body).map((e: Json) => e.event)).toEqual(["processed", "dropped"])
      const template = await call("/v3/templates", { body: { name: "Welcome", generation: "dynamic" } })
      expect(template.json).toMatchObject({ id: expect.stringMatching(/^d-[0-9a-f]{32}$/), generation: "dynamic", versions: [] })
      const usesTemplate = { from: mail.from, template_id: template.json.id, personalizations: [{ to: [{ email: "sam@example.com" }], dynamic_template_data: { name: "<Sam>", items: ["tea", "cake"], vip: true } }] }
      expect((await call("/v3/mail/send", { body: usesTemplate })).json.errors[0]).toMatchObject({ field: "template_id" })
      expect((await call(`/v3/templates/${template.json.id}/versions`, { body: { name: "v1", subject: "Hi {{name}}",
        html_content: "<p>{{name}}{{#if vip}} (VIP){{/if}}</p><ul>{{#each items}}<li>{{this}}</li>{{/each}}</ul>" } })).status).toBe(201)
      expect((await call("/v3/mail/send", { body: usesTemplate })).status).toBe(202)
      expect((await call("/v3/mail/send", { body: { ...usesTemplate, template_id: "d-00000000000000000000000000000000" } })).json.errors[0]).toMatchObject({ field: "template_id" })
      expect((await call("/v3/mail/send", { body: { ...mail, personalizations: [{ to: [{ email: "sandbox@example.com" }] }], mail_settings: { sandbox_mode: { enable: true } } } })).status).toBe(200)
      await hooks.until(3)
      const messages = (await call("/__control/messages")).json.messages
      expect(messages).toHaveLength(3)
      expect(messages[2]).toMatchObject({ subject: "Hi <Sam>", html: "<p>&lt;Sam&gt; (VIP)</p><ul><li>tea</li><li>cake</li></ul>", text: "<Sam> (VIP) tea cake", template_id: template.json.id })
      const opened = await call("/__control/events", { body: { id: messageId, event: "open" } })
      expect(opened.json.deliveries).toEqual([{ event: "open,open", url: hooks.url, status: 200 }])
      expect((await call("/__control/messages", { ns: "other" })).json.messages).toEqual([])
      expect((await call("/v3/user/webhooks/event/settings", { ns: "other" })).json).toMatchObject({ enabled: false, url: "" })
      await call("/__control/reset", { body: {} })
      expect((await call("/__control/messages")).json.messages).toEqual([])
      expect((await call("/v3/user/webhooks/event/settings/signed")).json).toEqual({ public_key: "" })
    } finally { await hooks.close() }
  }), 60000)

test("Postmark sends with server tokens, renders templates, reports ErrorCode failures and posts delivery and bounce webhooks", () =>
  withProvider("postmark", async origin => {
    const call = client(origin, { "x-postmark-server-token": "sim-postmark-server-token", accept: "application/json" })
    const hooks = await receiver()
    try {
      expect((await call("/email", { body: {}, headers: { "x-postmark-server-token": "" } })).json).toMatchObject({ ErrorCode: 10 })
      expect((await call("/email", { body: {}, headers: { "x-postmark-server-token": "wrong" } })).status).toBe(401)
      expect((await call("/email", { body: "{not json" })).json).toEqual({ ErrorCode: 402, Message: "Received invalid JSON input." })
      expect((await call("/webhooks", { body: { Url: "https://hooks.example.com/pm" } })).json).toMatchObject({ ErrorCode: 403 })
      const webhook = await call("/webhooks", { body: { Url: hooks.url, HttpAuth: { Username: "hook", Password: "local-only" }, HttpHeaders: [{ Name: "X-Source", Value: "postmark" }],
        Triggers: { Delivery: { Enabled: true }, Bounce: { Enabled: true } } } })
      expect(webhook.json).toMatchObject({ ID: expect.any(Number), MessageStream: "outbound", Triggers: { Delivery: { Enabled: true }, Open: { Enabled: false } } })
      const email = { From: "sender@example.com", To: "pat@example.com", Subject: "Hello", TextBody: "Hi Pat", Tag: "welcome", Metadata: { account: "7" } }
      expect((await call("/email", { body: { ...email, TextBody: undefined } })).json).toEqual({ ErrorCode: 300, Message: "Provide either email TextBody or HtmlBody or both." })
      expect((await call("/email", { body: { ...email, To: "" } })).json).toEqual({ ErrorCode: 300, Message: "Zero recipients specified" })
      const sent = await call("/email", { body: email })
      expect(sent.json).toEqual({ To: "pat@example.com", SubmittedAt: expect.any(String), MessageID: expect.stringMatching(/^[0-9a-f-]{36}$/), ErrorCode: 0, Message: "OK" })
      await hooks.until(1)
      expect(hooks.hits[0]!.headers).toMatchObject({ authorization: "Basic " + Buffer.from("hook:local-only").toString("base64"), "x-source": "postmark" })
      expect(JSON.parse(hooks.hits[0]!.body)).toMatchObject({ RecordType: "Delivery", MessageID: sent.json.MessageID, Recipient: "pat@example.com", Tag: "welcome", Metadata: { account: "7" } })
      expect((await call("/email", { body: { ...email, To: "HardBounce@bounce-testing.postmarkapp.com" } })).json.ErrorCode).toBe(0)
      await hooks.until(2)
      expect(JSON.parse(hooks.hits[1]!.body)).toMatchObject({ RecordType: "Bounce", Type: "HardBounce", TypeCode: 1, Inactive: true, Email: "HardBounce@bounce-testing.postmarkapp.com" })
      expect((await call("/email", { body: { ...email, To: "hardbounce@bounce-testing.postmarkapp.com" } })).json).toMatchObject({ ErrorCode: 406 })
      const template = await call("/templates", { body: { Name: "Welcome", Alias: "welcome", Subject: "Welcome {{name}}", HtmlBody: "<p>Hello {{name}}</p><ul>{{#items}}<li>{{title}}</li>{{/items}}</ul>", TextBody: "Hello {{name}}" } })
      expect(template.json).toMatchObject({ TemplateId: expect.any(Number), Alias: "welcome", Active: true, TemplateType: "Standard" })
      expect((await call("/templates", { body: { Name: "Dup", Alias: "welcome", Subject: "x", TextBody: "x" } })).json).toMatchObject({ ErrorCode: 1122 })
      expect((await call(`/templates/${template.json.TemplateId}`)).json).toMatchObject({ Name: "Welcome", Subject: "Welcome {{name}}" })
      expect((await call("/email/withTemplate", { body: { From: email.From, To: "lee@example.com", TemplateAlias: "missing", TemplateModel: {} } })).json).toMatchObject({ ErrorCode: 1101 })
      expect((await call("/email/withTemplate", { body: { From: email.From, To: "lee@example.com", TemplateAlias: "welcome", TemplateModel: { name: "Lee & Co", items: [{ title: "Tea" }, { title: "Cake" }] } } })).json.ErrorCode).toBe(0)
      const batch = await call("/email/batch", { body: [{ ...email, To: "kim@example.com" }, { ...email, From: "" }] })
      expect(batch.json).toEqual([expect.objectContaining({ ErrorCode: 0, To: "kim@example.com" }), expect.objectContaining({ ErrorCode: 300 })])
      const test = await call("/email", { body: email, headers: { "x-postmark-server-token": "POSTMARK_API_TEST" } })
      expect(test.json).toMatchObject({ ErrorCode: 0, Message: "Test job accepted" })
      await hooks.until(4)
      const messages = (await call("/__control/messages")).json.messages
      expect(messages.map((m: Json) => m.Status)).toEqual(["Sent", "Bounced", "Sent", "Sent"])
      expect(messages[2]).toMatchObject({ Subject: "Welcome Lee & Co", HtmlBody: "<p>Hello Lee &amp; Co</p><ul><li>Tea</li><li>Cake</li></ul>", TextBody: "Hello Lee & Co" })
      expect((await call("/__control/events", { body: { id: sent.json.MessageID, event: "Open" } })).json).toEqual({ ok: true, deliveries: [] })
      expect((await call(`/webhooks/${webhook.json.ID}`, { method: "PUT", body: { Triggers: { Open: { Enabled: true } } } })).json.Triggers).toMatchObject({ Open: { Enabled: true }, Delivery: { Enabled: true } })
      expect((await call("/__control/events", { body: { id: sent.json.MessageID, event: "Open" } })).json.deliveries).toEqual([{ event: "Open", url: hooks.url, status: 200 }])
      expect((await call("/webhooks/1")).json).toMatchObject({ ErrorCode: 1400 })
      expect((await call("/__control/messages", { ns: "other" })).json.messages).toEqual([])
      expect((await call("/email", { body: { ...email, To: "hardbounce@bounce-testing.postmarkapp.com" }, ns: "other" })).json.ErrorCode).toBe(0)
      await call("/__control/reset", { body: {} })
      expect((await call("/webhooks")).json).toEqual({ Webhooks: [] })
      expect((await call("/email", { body: { ...email, To: "hardbounce@bounce-testing.postmarkapp.com" } })).json.ErrorCode).toBe(0)
    } finally { await hooks.close() }
  }), 60000)

test("AgentMail creates inboxes, sends and replies between them, and lists threads and messages with page tokens", () =>
  withProvider("agentmail", async origin => {
    const call = client(origin, { authorization: "Bearer am_sim_agentmail_api_key" })
    expect((await call("/v0/inboxes", { headers: { authorization: "Bearer am_wrong" } })).status).toBe(401)
    const support = await call("/v0/inboxes", { body: { username: "support", display_name: "Support Desk", client_id: "support-1" } })
    expect(support.json).toEqual({ pod_id: expect.any(String), inbox_id: "support@agentmail.to", email: "support@agentmail.to", display_name: "Support Desk",
      client_id: "support-1", created_at: expect.any(String), updated_at: expect.any(String) })
    expect((await call("/v0/inboxes", { body: { username: "other", client_id: "support-1" } })).json.inbox_id).toBe("support@agentmail.to")
    expect((await call("/v0/inboxes", { body: { username: "support" } })).status).toBe(409)
    expect((await call("/v0/inboxes", { body: { username: "Bad Name!" } })).json).toMatchObject({ name: "ValidationError", errors: [{ path: ["username"] }] })
    expect((await call("/v0/inboxes", { body: { username: "x", domain: "example.com" } })).status).toBe(422)
    await call("/v0/inboxes", { body: { username: "ops" } })
    const first = await call("/v0/inboxes?limit=1")
    expect(first.json).toMatchObject({ count: 1, limit: 1, inboxes: [{ inbox_id: "ops@agentmail.to" }], next_page_token: expect.any(String) })
    expect((await call(`/v0/inboxes?limit=1&page_token=${first.json.next_page_token}`)).json).toMatchObject({ count: 1, inboxes: [{ inbox_id: "support@agentmail.to" }] })
    expect((await call("/v0/inboxes/support@agentmail.to/messages/send", { body: { subject: "No one" } })).json).toMatchObject({ name: "ValidationError", errors: [{ path: ["to"] }] })
    expect((await call("/v0/inboxes/missing@agentmail.to/messages/send", { body: { to: "ops@agentmail.to" } })).json).toMatchObject({ name: "NotFoundError", code: "not_found" })
    const sent = await call("/v0/inboxes/support@agentmail.to/messages/send", { body: { to: ["ops@agentmail.to"], subject: "Shift handoff", text: "Queue is clear.", labels: ["handoff"] } })
    expect(sent.json).toEqual({ message_id: expect.stringMatching(/^<.+@agentmail\.to>$/), thread_id: expect.any(String) })
    const inbox = await call("/v0/inboxes/ops@agentmail.to/messages?labels=unread")
    expect(inbox.json).toMatchObject({ count: 1, messages: [{ from: "Support Desk <support@agentmail.to>", subject: "Shift handoff", labels: ["received", "unread"], preview: "Queue is clear." }] })
    expect(inbox.json.messages[0]).not.toHaveProperty("text")
    const received = inbox.json.messages[0]
    const id = encodeURIComponent(received.message_id)
    expect((await call(`/v0/inboxes/ops@agentmail.to/messages/${id}`)).json).toMatchObject({ text: "Queue is clear.", message_id: sent.json.message_id })
    expect((await call(`/v0/inboxes/ops@agentmail.to/messages/${id}`, { method: "PATCH", body: { remove_labels: ["unread"] } })).json.labels).toEqual(["received"])
    const reply = await call(`/v0/inboxes/ops@agentmail.to/messages/${id}/reply`, { body: { text: "Thanks!" } })
    expect(reply.json.thread_id).toBe(received.thread_id)
    const threads = await call("/v0/inboxes/support@agentmail.to/threads")
    expect(threads.json).toMatchObject({ count: 1, threads: [{ thread_id: sent.json.thread_id, message_count: 2, subject: "Shift handoff", labels: expect.arrayContaining(["sent", "received", "handoff"]) }] })
    const thread = await call(`/v0/inboxes/support@agentmail.to/threads/${sent.json.thread_id}`)
    expect(thread.json.messages.map((m: Json) => [m.subject, m.in_reply_to ?? null])).toEqual([["Shift handoff", null], ["Re: Shift handoff", sent.json.message_id]])
    expect((await call("/v0/inboxes/support@agentmail.to/threads/unknown")).status).toBe(404)
    const outside = await call("/__control/messages", { body: { inbox_id: "support@agentmail.to", from: "Casey <casey@example.com>", subject: "Question", text: "Hello?" } })
    expect(outside.json).toMatchObject({ ok: true, thread_id: expect.any(String) })
    expect((await call("/v0/inboxes/support@agentmail.to/messages?labels=unread")).json.messages.map((m: Json) => m.from)).toEqual(["Casey <casey@example.com>", "ops@agentmail.to"])
    expect((await call("/__control/messages", { body: { inbox_id: "nobody@agentmail.to", from: "casey@example.com" } })).status).toBe(400)
    expect((await call("/v0/inboxes", { ns: "other" })).json).toMatchObject({ count: 0, inboxes: [] })
    expect((await call("/v0/inboxes/ops@agentmail.to", { method: "DELETE" })).status).toBe(200)
    expect((await call("/v0/inboxes/ops@agentmail.to")).status).toBe(404)
    await call("/__control/reset", { body: {} })
    expect((await call("/v0/inboxes")).json.count).toBe(0)
  }), 60000)

test("Microsoft identity issues PKCE and refresh tokens to loopback apps, and Graph serves mail, folders and events with OData queries", () =>
  withProvider("microsoft-graph", async origin => {
    const call = client(origin, {})
    const publicClient = "00000000-0000-4000-8000-000000000a11"
    const authorize = `/common/oauth2/v2.0/authorize`
    const verifier = randomBytes(32).toString("base64url")
    const challenge = createHash("sha256").update(verifier).digest("base64url")
    const params = { client_id: publicClient, response_type: "code", redirect_uri: "http://localhost:8400/callback", scope: "openid email offline_access User.Read Mail.Read https://graph.microsoft.com/Mail.Send Calendars.ReadWrite",
      state: "s1", nonce: "n1", code_challenge: challenge, code_challenge_method: "S256" }
    const query = (extra: Record<string, string> = {}) => "?" + new URLSearchParams({ ...params, ...extra })
    expect((await call(authorize + query({ client_id: "11111111-1111-4111-8111-111111111111" }))).text).toContain("AADSTS700016")
    expect((await call(authorize + query({ redirect_uri: "https://app.example.com/callback" }))).text).toContain("AADSTS50011")
    expect((await call("/unknown-tenant/oauth2/v2.0/token", { method: "POST" })).json).toMatchObject({ error: "invalid_tenant", error_codes: [90002] })
    const invalidScope = await call(authorize + query({ scope: "openid Files.Destroy" }))
    expect(new URL(invalidScope.headers.get("location")!).searchParams.get("error")).toBe("invalid_scope")
    const consent = await call(authorize + query())
    expect(consent.status).toBe(200)
    expect(consent.text).toContain("avery.quinn@example.com")
    const decide = async (decision: string) => {
      const response = await fetch(origin + authorize, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ...params, namespace: "mail", decision }) })
      return new URL(response.headers.get("location")!)
    }
    expect((await decide("deny")).searchParams.get("error")).toBe("access_denied")
    const redirect = await decide("accept")
    expect([redirect.origin + redirect.pathname, redirect.searchParams.get("state")]).toEqual(["http://localhost:8400/callback", "s1"])
    const code = redirect.searchParams.get("code")!
    const exchange = (body: Record<string, string>, ns = "mail") => fetch(origin + "/common/oauth2/v2.0/token", { method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-vibestack-namespace": ns }, body: new URLSearchParams(body) }).then(async r => ({ status: r.status, json: await r.json() }))
    const redeem = { client_id: publicClient, grant_type: "authorization_code", code, redirect_uri: params.redirect_uri }
    expect((await exchange({ ...redeem, code_verifier: "x".repeat(43) })).json).toMatchObject({ error: "invalid_grant", error_codes: [501481] })
    expect((await exchange({ ...redeem, code_verifier: verifier }, "other")).json).toMatchObject({ error: "invalid_grant", error_codes: [70000] })
    const tokens = await exchange({ ...redeem, code_verifier: verifier })
    expect(tokens.json).toMatchObject({ token_type: "Bearer", expires_in: 3599, access_token: expect.any(String), refresh_token: expect.any(String), id_token: expect.any(String),
      scope: expect.stringContaining("https://graph.microsoft.com/Mail.Read") })
    expect((await exchange({ ...redeem, code_verifier: verifier })).json).toMatchObject({ error: "invalid_grant", error_codes: [54005] })
    const [head, payload, signature] = tokens.json.id_token.split(".")
    const { keys } = (await call("/common/discovery/v2.0/keys")).json
    const header = JSON.parse(Buffer.from(head, "base64url").toString())
    const jwk = keys.find((k: Json) => k.kid === header.kid)
    expect(verify("sha256", Buffer.from(`${head}.${payload}`), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(signature, "base64url"))).toBe(true)
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toMatchObject({ aud: publicClient, nonce: "n1", email: "avery.quinn@example.com", preferred_username: "avery.quinn@example.com" })
    expect((await call("/common/v2.0/.well-known/openid-configuration")).json).toMatchObject({ token_endpoint: `${origin}/common/oauth2/v2.0/token`, jwks_uri: `${origin}/common/discovery/v2.0/keys` })
    const refreshed = await exchange({ client_id: publicClient, grant_type: "refresh_token", refresh_token: tokens.json.refresh_token, scope: "User.Read Mail.Read" })
    expect(refreshed.json).toMatchObject({ access_token: expect.any(String), refresh_token: expect.any(String), scope: "https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read" })
    expect((await exchange({ client_id: publicClient, grant_type: "refresh_token", refresh_token: tokens.json.refresh_token, scope: "Mail.ReadWrite" })).json.error_codes).toEqual([65001])
    expect((await exchange({ client_id: "00000000-0000-4000-8000-000000000c11", grant_type: "refresh_token", refresh_token: "x", client_secret: "wrong" })).json).toMatchObject({ error: "invalid_client", error_codes: [7000215] })
    expect((await exchange({ client_id: publicClient, grant_type: "password" })).json.error).toBe("unsupported_grant_type")

    const graph = client(origin, { authorization: `Bearer ${tokens.json.access_token}` })
    expect((await graph("/v1.0/me", { headers: { authorization: "" } })).json).toMatchObject({ error: { code: "InvalidAuthenticationToken", message: "Access token is empty." } })
    expect((await graph("/v1.0/me", { headers: { authorization: "Bearer forged" } })).status).toBe(401)
    expect((await graph("/v1.0/me", { ns: "other" })).status).toBe(401)
    expect((await graph("/v1.0/me")).json).toMatchObject({ "@odata.context": `${origin}/v1.0/$metadata#users/$entity`, displayName: "Avery Quinn", mail: "avery.quinn@example.com" })
    const page = await graph("/v1.0/me/messages?$top=2&$select=subject,isRead")
    expect(page.json.value).toEqual([
      { "@odata.etag": expect.any(String), id: expect.any(String), subject: "Quarterly planning agenda", isRead: false },
      { "@odata.etag": expect.any(String), id: expect.any(String), subject: "Your December statement is ready", isRead: true }])
    expect(page.json["@odata.nextLink"]).toContain("$skip=2")
    expect((await graph(page.json["@odata.nextLink"].slice(origin.length))).json.value.map((m: Json) => m.subject)).toEqual(["Lunch on Thursday?"])
    const filter = async (expression: string) => (await graph("/v1.0/me/messages?$filter=" + encodeURIComponent(expression))).json.value?.map((m: Json) => m.subject)
    expect(await filter("isRead eq false")).toEqual(["Quarterly planning agenda", "Lunch on Thursday?"])
    expect(await filter("from/emailAddress/address eq 'billing@example.net'")).toEqual(["Your December statement is ready"])
    expect(await filter("contains(subject,'lunch') and receivedDateTime ge 2026-12-01T00:00:00Z")).toEqual(["Lunch on Thursday?"])
    expect((await graph("/v1.0/me/messages?$orderby=subject asc&$count=true")).json).toMatchObject({ "@odata.count": 3, value: [{ subject: "Lunch on Thursday?" }, {}, {}] })
    expect((await graph("/v1.0/me/messages?$filter=" + encodeURIComponent("color eq 'red'"))).json.error.code).toBe("BadRequest")
    expect((await graph("/v1.0/me/messages?$select=colour")).status).toBe(400)
    expect((await graph("/v1.0/me/messages?$top=0")).status).toBe(400)
    const text = await graph(`/v1.0/me/messages/${page.json.value[0].id}`, { headers: { prefer: 'outlook.body-content-type="text"' } })
    expect(text.json.body).toEqual({ contentType: "text", content: "Draft agenda for the planning session is attached below." })
    expect((await graph(`/v1.0/me/messages/${page.json.value[0].id}`, { method: "PATCH", body: { isRead: true } })).status).toBe(403)
    expect((await graph("/v1.0/me/messages/AAMkmissing")).json.error.code).toBe("ErrorItemNotFound")
    expect((await graph("/v1.0/me/sendMail", { body: { message: { subject: "Empty", toRecipients: [] } } })).json.error.code).toBe("ErrorInvalidRecipients")
    expect((await graph("/v1.0/me/sendMail", { body: { message: { subject: "Bad", toRecipients: [{ emailAddress: { address: "nobody" } }] } } })).json.error.code).toBe("ErrorInvalidRecipients")
    const note = { message: { subject: "Note to self", body: { contentType: "Text", content: "Remember the agenda" }, toRecipients: [{ emailAddress: { address: "avery.quinn@example.com" } }],
      ccRecipients: [{ emailAddress: { address: "jordan.lee@example.org", name: "Jordan Lee" } }] } }
    const sent = await graph("/v1.0/me/sendMail", { body: note })
    expect([sent.status, sent.text]).toEqual([202, ""])
    expect((await graph("/v1.0/me/mailFolders/sentitems/messages")).json.value).toMatchObject([{ subject: "Note to self", isRead: true, ccRecipients: [{ emailAddress: { name: "Jordan Lee" } }] }])
    expect((await graph("/v1.0/me/mailFolders/inbox")).json).toMatchObject({ displayName: "Inbox", totalItemCount: 4, unreadItemCount: 3 })
    expect((await graph("/v1.0/me/mailFolders")).json.value.map((f: Json) => f.displayName)).toEqual(["Inbox", "Drafts", "Sent Items", "Deleted Items", "Archive", "Junk Email"])
    const marker = client(origin, { authorization: "Bearer sim-graph-access-token" })
    expect((await marker(`/v1.0/me/messages/${page.json.value[0].id}`, { method: "PATCH", body: { isRead: true } })).json.isRead).toBe(true)
    expect((await marker(`/v1.0/me/messages/${page.json.value[0].id}`, { method: "PATCH", body: { subject: "Changed" } })).status).toBe(400)
    expect((await graph("/v1.0/me/events?$orderby=start/dateTime desc")).json.value.map((e: Json) => e.subject)).toEqual(["Planning review", "Team sync"])
    expect((await graph("/v1.0/me/events", { body: { subject: "Backwards", start: { dateTime: "2026-12-20T10:00:00", timeZone: "UTC" }, end: { dateTime: "2026-12-20T09:00:00", timeZone: "UTC" } } })).status).toBe(400)
    expect((await graph("/v1.0/me/events", { body: { subject: "No times" } })).status).toBe(400)
    const created = await graph("/v1.0/me/events", { body: { subject: "Design review", start: { dateTime: "2026-12-21T09:00:00", timeZone: "Pacific Standard Time" },
      end: { dateTime: "2026-12-21T10:00:00", timeZone: "Pacific Standard Time" }, location: { displayName: "Room 7" }, attendees: [{ emailAddress: { address: "morgan.diaz@example.com", name: "Morgan Diaz" }, type: "required" }] } })
    expect(created.status).toBe(201)
    expect(created.json).toMatchObject({ subject: "Design review", start: { dateTime: "2026-12-21T09:00:00.0000000", timeZone: "Pacific Standard Time" }, location: { displayName: "Room 7" },
      attendees: [{ type: "required", status: { response: "none" }, emailAddress: { address: "morgan.diaz@example.com" } }], organizer: { emailAddress: { address: "avery.quinn@example.com" } } })
    expect((await graph(`/v1.0/me/calendar/events/${created.json.id}`)).json.subject).toBe("Design review")
    expect((await graph(`/v1.0/me/events/${created.json.id}`, { method: "DELETE" })).status).toBe(204)
    expect((await graph(`/v1.0/me/events/${created.json.id}`)).status).toBe(404)
    expect((await graph("/v1.0/me/drive")).json.error.code).toBe("BadRequest")
    expect((await call("/__control/messages", { body: { from: "Riley <riley@example.org>", subject: "Inbound", text: "Hello" } })).json.ok).toBe(true)
    expect((await graph("/v1.0/me/messages?$filter=" + encodeURIComponent("subject eq 'Inbound'"))).json.value[0]).toMatchObject({ subject: "Inbound", from: { emailAddress: { address: "riley@example.org" } } })
    const state = await call("/__control/state")
    expect(state.text).not.toContain(tokens.json.access_token)
    expect((await marker("/v1.0/me/messages", { ns: "other" })).json.value).toHaveLength(3)
    await call("/__control/reset", { body: {} })
    expect((await graph("/v1.0/me")).status).toBe(401)
    expect((await marker("/v1.0/me/messages")).json.value).toHaveLength(3)
  }), 60000)

test("mail senders refuse pathological addresses and strip hostile HTML in linear time", async () => {
  const spaced = "a" + " ".repeat(40000) + "b"
  const dotted = "a@" + "a.".repeat(40000) + "@"
  const styles = "<style".repeat(40000)
  const started = performance.now()
  await withProvider("resend", async origin => {
    const call = client(origin, { authorization: "Bearer re_sim_resend_api_key" })
    const message = { from: "Acme <hello@example.com>", to: ["delivered@resend.dev"], subject: "Hi", html: "<p>Hi</p>" }
    expect((await call("/emails", { body: { ...message, from: spaced } })).json).toMatchObject({ statusCode: 422, name: "validation_error" })
    expect((await call("/emails", { body: { ...message, to: [dotted] } })).json).toMatchObject({ statusCode: 422, name: "validation_error" })
    expect((await call("/emails", { body: { ...message, from: `"${"n".repeat(300)}" <hello@example.com>` } })).json).toMatchObject({ statusCode: 422 })
  })
  await withProvider("postmark", async origin => {
    const call = client(origin, { "x-postmark-server-token": "sim-postmark-server-token", accept: "application/json" })
    expect((await call("/email", { body: { From: spaced, To: "a@example.com", Subject: "s", TextBody: "x" } })).json).toMatchObject({ ErrorCode: 300 })
  })
  await withProvider("sendgrid", async origin => {
    const call = client(origin, { authorization: "Bearer SG.sim-sendgrid.sim-sendgrid-api-key" })
    const sent = await call("/v3/mail/send", { body: { personalizations: [{ to: [{ email: dotted }] }], from: { email: "a@example.com" }, subject: "s", content: [{ type: "text/plain", value: "x" }] } })
    expect([sent.status, sent.json.errors[0].field]).toEqual([400, "personalizations.0.to.0.email"])
  })
  await withProvider("agentmail", async origin => {
    const call = client(origin, { authorization: "Bearer am_sim_agentmail_api_key" })
    await call("/v0/inboxes", { body: { username: "desk" } })
    expect((await call("/v0/inboxes/desk@agentmail.to/messages/send", { body: { to: [spaced] } })).json).toMatchObject({ name: "ValidationError", errors: [{ path: ["to"] }] })
    expect((await call("/v0/inboxes/desk@agentmail.to/messages/send", { body: { to: ["desk@agentmail.to"], subject: "Styles", html: styles + "<p>tail" } })).status).toBe(200)
  })
  await withProvider("microsoft-graph", async origin => {
    const graph = client(origin, { authorization: "Bearer sim-graph-access-token" })
    expect((await graph("/v1.0/me/sendMail", { body: { message: { subject: "Bad", toRecipients: [{ emailAddress: { address: dotted } }] } } })).json.error.code).toBe("ErrorInvalidRecipients")
    const sent = await graph("/v1.0/me/sendMail", { body: { message: { subject: "Styles", body: { contentType: "HTML", content: "<p>Before</p>" + styles }, toRecipients: [{ emailAddress: { address: "avery.quinn@example.com" } }] } } })
    expect(sent.status).toBe(202)
    expect((await graph("/v1.0/me/mailFolders/sentitems/messages?$select=bodyPreview")).json.value[0].bodyPreview).toBe(("Before " + styles).slice(0, 255))
  })
  expect(performance.now() - started).toBeLessThan(5000)
}, 60000)

test("Microsoft identity answers the raw token requests MSAL sends with client_info and echoed request ids", () =>
  withProvider("microsoft-graph", async origin => {
    const clientId = "00000000-0000-4000-8000-000000000a11"
    const redirectUri = "http://localhost:8400/callback"
    const verifier = randomBytes(32).toString("base64url")
    const authorize = new URLSearchParams({ client_id: clientId, response_type: "code", redirect_uri: redirectUri, scope: "User.Read openid profile offline_access", response_mode: "query",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", client_info: "1", "x-client-SKU": "msal.js.node", "x-client-VER": "2.16.2",
      "x-client-OS": "darwin", "x-client-CPU": "arm64", "client-request-id": "7f3c2c1e-0d4e-4a8b-9a43-5d1f8e2b6c01", prompt: "select_account", state: "s2" })
    const consent = await fetch(`${origin}/common/oauth2/v2.0/authorize`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", "x-vibestack-namespace": "msal" },
      body: new URLSearchParams([...authorize, ["decision", "accept"]]) })
    const code = new URL(consent.headers.get("location")!).searchParams.get("code")!
    const requestId = "0b9d2e6a-41a4-4c55-8f8b-2a7e9c3d1f00"
    const token = (body: Record<string, string>, ns = "msal") => fetch(`${origin}/common/oauth2/v2.0/token`, { method: "POST", headers: {
      "content-type": "application/x-www-form-urlencoded;charset=utf-8", "client-request-id": requestId, "return-client-request-id": "true", "x-client-current-telemetry": "5|871,0,,,|,",
      "x-client-last-telemetry": "5|0|||0,0", "x-vibestack-namespace": ns }, body: new URLSearchParams({ client_id: clientId, scope: "User.Read openid profile offline_access", "x-client-SKU": "msal.js.node",
      "x-client-VER": "2.16.2", "x-client-OS": "darwin", "x-client-CPU": "arm64", "x-ms-lib-capability": "retry-after, h429", "x-client-current-telemetry": "5|871,0,,,|,", "x-client-last-telemetry": "5|0|||0,0",
      client_info: "1", ...body }) })
    const redeemed = await token({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier })
    expect(redeemed.headers.get("client-request-id")).toBe(requestId)
    const tokens = await redeemed.json()
    expect(tokens).toMatchObject({ token_type: "Bearer", access_token: expect.any(String), refresh_token: expect.any(String), id_token: expect.any(String), client_info: expect.any(String) })
    const info = JSON.parse(Buffer.from(tokens.client_info, "base64url").toString())
    const claims = JSON.parse(Buffer.from(tokens.id_token.split(".")[1], "base64url").toString())
    expect(info).toEqual({ uid: claims.oid, utid: claims.tid })
    const refreshed = await (await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token })).json()
    expect(refreshed.client_info).toBe(tokens.client_info)
    expect((await (await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }, "other")).json()).error).toBe("invalid_grant")
    const me = await fetch(`${origin}/v1.0/me`, { headers: { authorization: `Bearer ${refreshed.access_token}`, "x-vibestack-namespace": "msal" } })
    expect((await me.json()).id).toBe(info.uid)
  }), 60000)

test("mail autoconfig describes the local IMAP and SMTP host for reserved example domains only", () =>
  withProvider("mail-autoconfig", async origin => {
    const call = client(origin, {})
    const wellKnown = await call("/.well-known/autoconfig/mail/config-v1.1.xml?emailaddress=" + encodeURIComponent("pat@example.com"))
    expect(wellKnown.headers.get("content-type")).toMatch(/^text\/xml/)
    expect(wellKnown.text).toContain('<emailProvider id="example.com">')
    expect(wellKnown.text).toMatch(/<incomingServer type="imap">\s*<hostname>127\.0\.0\.1<\/hostname>\s*<port>3143<\/port>/)
    expect(wellKnown.text).toMatch(/<outgoingServer type="smtp">\s*<hostname>127\.0\.0\.1<\/hostname>\s*<port>3025<\/port>/)
    expect(wellKnown.text).toContain("<username>%EMAILADDRESS%</username>")
    expect((await call("/mail/config-v1.1.xml?emailaddress=sam@mail.example.test")).text).toContain("<domain>mail.example.test</domain>")
    expect((await call("/v1.1/example.org")).status).toBe(200)
    expect((await call("/v1.1/mail.example.net.attacker.com")).status).toBe(404)
    expect((await call("/mail/config-v1.1.xml?emailaddress=someone@gmail.com")).status).toBe(404)
    expect((await call("/mail/config-v1.1.xml")).status).toBe(400)
    expect((await call("/v1.1/example.org", { method: "POST", body: {} })).status).toBe(405)
    expect((await call("/__control/state")).json.state).toEqual({ lookups: ["example.com", "mail.example.test", "example.org"] })
    expect((await call("/__control/state", { ns: "other" })).json.state).toEqual({ lookups: [] })
    await call("/__control/reset", { body: {} })
    expect((await call("/__control/state")).json.state).toEqual({ lookups: [] })
  }), 60000)

test("the Microsoft Graph launch advertises the Graph and authority URLs", async () => {
  const child = spawn(process.execPath, ["emulators/providers.ts", "microsoft-graph", "--json"], {
    cwd: new URL("../", import.meta.url), env: { SystemRoot: process.env.SystemRoot, PORT: "0" }, stdio: ["ignore", "pipe", "inherit"], timeout: 45000
  })
  const closed = once(child, "close")
  const lines = createInterface({ input: child.stdout })
  try {
    const [line] = await once(lines, "line")
    const { origin, environment } = JSON.parse(line)
    expect(environment).toEqual({ MICROSOFT_GRAPH_BASE_URL: origin, MICROSOFT_GRAPH_API_URL: origin + "/v1.0", MICROSOFT_AUTHORITY_URL: origin + "/common" })
    const me = await fetch(environment.MICROSOFT_GRAPH_API_URL + "/me", { headers: { authorization: "Bearer sim-graph-access-token" }, redirect: "error" })
    expect((await me.json()).displayName).toBe("Avery Quinn")
  } finally {
    lines.close()
    child.kill()
    await closed
  }
}, 60000)
