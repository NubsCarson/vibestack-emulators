// spec/index.md, "Story: Enter a simulation"
import { spawn } from "node:child_process"
import { createHmac } from "node:crypto"
import { once } from "node:events"
import { createServer, request, type IncomingHttpHeaders } from "node:http"
import type { AddressInfo } from "node:net"
import { createInterface } from "node:readline"
import { expect, test } from "vitest"
import { startProvider } from "../emulators/providers.ts"
import type { StripeEmulatorState } from "../emulators/services/stripe.ts"
import type { TremendousEmulatorState } from "../emulators/services/tremendous.ts"

type Hook = { headers: IncomingHttpHeaders, body: string }
type Parsed = ReturnType<typeof JSON.parse>

async function receiver() {
  const received: Hook[] = []
  const waiting: [(hook: Hook) => boolean, (hook: Hook) => void][] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on("data", chunk => chunks.push(chunk))
    req.on("end", () => {
      const hook = { headers: req.headers, body: Buffer.concat(chunks).toString("utf8") }
      received.push(hook)
      res.writeHead(200).end()
      for (const entry of waiting.splice(0)) if (entry[0](hook)) entry[1](hook); else waiting.push(entry)
    })
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/hooks`, received,
    until: (match: (hook: Hook) => boolean) => {
      const found = received.find(match)
      return found ? Promise.resolve(found) : new Promise<Hook>(resolve => waiting.push([match, resolve]))
    },
    close: () => {
      server.closeAllConnections()
      return new Promise(resolve => server.close(resolve))
    }
  }
}

async function send(url: string, init: RequestInit) {
  const response = await fetch(url, { redirect: "manual", ...init })
  const text = await response.text()
  return { status: response.status, headers: response.headers, body: text.startsWith("{") ? JSON.parse(text) : text }
}

function foreignHost(origin: string, path: string) {
  const { port } = new URL(origin)
  return new Promise<number>((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, headers: { host: "payments.example.com" } }, res => {
      res.resume()
      resolve(res.statusCode ?? 0)
    }).on("error", reject).end()
  })
}

async function reset(origin: string, ns: string) {
  const response = await fetch(origin + "/__control/reset", { method: "POST", headers: { "x-vibestack-namespace": ns } })
  expect(response.status).toBe(200)
  await response.body?.cancel()
}

test("Stripe: catalog, hosted Checkout, subscriptions, payments, Connect and signed webhooks", async () => {
  const stripe = await startProvider("stripe")
  const hooks = await receiver()
  try {
    const api = (method: string, path: string, params?: Record<string, string>, headers: Record<string, string> = {}, ns = "shop") => {
      const form = params ? new URLSearchParams(params).toString() : ""
      return send(stripe.origin + path + (method === "GET" && form ? "?" + form : ""), {
        method, body: method === "GET" || !params ? undefined : form,
        headers: { authorization: "Bearer sk_test_sim_emulator_key", "stripe-version": "2025-09-30.clover", "x-vibestack-namespace": ns,
          "content-type": "application/x-www-form-urlencoded", ...headers }
      })
    }
    const ok = async (method: string, path: string, params?: Record<string, string>, headers?: Record<string, string>) => {
      const reply = await api(method, path, params, headers)
      expect(reply.status, JSON.stringify(reply.body)).toBe(200)
      return reply.body
    }
    const refused = async (status: number, method: string, path: string, params?: Record<string, string>) => {
      const reply = await api(method, path, params)
      expect(reply.status, JSON.stringify(reply.body)).toBe(status)
      expect(reply.body.error.request_log_url).toMatch(/^https:\/\/dashboard\.stripe\.com\/test\/logs\/req_/)
      return reply.body.error
    }

    const anonymous = await send(stripe.origin + "/v1/customers", {})
    expect(anonymous.status).toBe(401)
    expect(anonymous.body.error.message).toContain("You did not provide an API key")
    const live = await api("GET", "/v1/customers", undefined, { authorization: "Bearer sk_live_real_key" })
    expect([live.status, live.body.error.message]).toEqual([401, "Invalid API Key provided."])
    expect(JSON.stringify(live.body)).not.toContain("sk_live_real_key")
    expect((await api("GET", "/v1/customers", undefined, { "stripe-version": "yesterday" })).status).toBe(400)
    const basic = await api("GET", "/v1/customers", undefined, { authorization: "Basic " + Buffer.from("sk_test_sim_emulator_key:").toString("base64") })
    expect(basic.body).toEqual({ object: "list", data: [], has_more: false, url: "/v1/customers" })
    expect(basic.headers.get("request-id")).toMatch(/^req_/)
    expect(await foreignHost(stripe.origin, "/v1/customers")).toBe(403)
    expect((await refused(404, "GET", "/v1/unknown")).message).toContain("Unrecognized request URL (GET: /v1/unknown)")

    expect(await refused(400, "POST", "/v1/webhook_endpoints", { url: "https://hooks.example.com/stripe", "enabled_events[0]": "*" })).toMatchObject({ param: "url", code: "url_invalid" })
    expect(await refused(400, "POST", "/v1/webhook_endpoints", { url: hooks.url })).toMatchObject({ code: "parameter_missing", param: "enabled_events" })
    const endpoint = await ok("POST", "/v1/webhook_endpoints", { url: hooks.url, "enabled_events[0]": "*" })
    expect(endpoint).toMatchObject({ object: "webhook_endpoint", status: "enabled", url: hooks.url, secret: expect.stringMatching(/^whsec_\w{32}$/) })
    expect(await ok("GET", "/v1/webhook_endpoints/" + endpoint.id)).not.toHaveProperty("secret")
    const signed = async (match: (event: Parsed) => boolean) => {
      const hook = await hooks.until(h => match(JSON.parse(h.body)))
      const parts = Object.fromEntries(String(hook.headers["stripe-signature"]).split(",").map(part => part.split("=")))
      expect(createHmac("sha256", endpoint.secret).update(parts.t + "." + hook.body).digest("hex")).toBe(parts.v1)
      expect(hook.headers["user-agent"]).toContain("Stripe/1.0")
      return JSON.parse(hook.body)
    }

    const customers = []
    for (const name of ["Ada Example", "Ben Example", "Cy Example"]) {
      customers.push(await ok("POST", "/v1/customers", { name, email: name.split(" ")[0].toLowerCase() + "@example.test", "metadata[tier]": "gold" }))
    }
    expect(customers[0]).toMatchObject({ object: "customer", id: expect.stringMatching(/^cus_\w{14}$/), livemode: false, metadata: { tier: "gold" } })
    const first = await ok("GET", "/v1/customers", { limit: "2" })
    expect([first.data.map((c: Parsed) => c.name), first.has_more]).toEqual([["Cy Example", "Ben Example"], true])
    const rest = await ok("GET", "/v1/customers", { limit: "2", starting_after: first.data[1].id })
    expect([rest.data.map((c: Parsed) => c.name), rest.has_more]).toEqual([["Ada Example"], false])
    expect((await ok("GET", "/v1/customers", { email: "ben@example.test" })).data).toHaveLength(1)
    expect(await refused(400, "GET", "/v1/customers", { starting_after: "cus_missing" })).toMatchObject({ code: "resource_missing", param: "starting_after" })
    expect(await refused(400, "POST", "/v1/customers", { nickname: "Ace" })).toMatchObject({ code: "parameter_unknown", param: "nickname" })
    expect(await refused(404, "GET", "/v1/customers/cus_missing")).toMatchObject({ code: "resource_missing", message: "No such customer: 'cus_missing'" })
    expect(await ok("POST", "/v1/customers/" + customers[0].id, { "metadata[tier]": "", phone: "+15550100" })).toMatchObject({ metadata: {}, phone: "+15550100" })
    expect((await signed(e => e.type === "customer.updated")).data.previous_attributes).toEqual({ metadata: { tier: "gold" }, phone: null })
    const shipped = await ok("POST", "/v1/customers", { email: "fay@example.test", "address[line1]": "1 Example Way", "address[country]": "US", "shipping[name]": "Fay Example",
      "shipping[address][city]": "Springfield", "preferred_locales[0]": "en", tax_exempt: "none", "tax_id_data[0][type]": "us_ein", "tax_id_data[0][value]": "00-0000000" })
    expect(shipped).toMatchObject({ address: { line1: "1 Example Way", country: "US", city: null }, shipping: { name: "Fay Example", address: { city: "Springfield" } }, preferred_locales: ["en"] })
    expect(await refused(400, "POST", "/v1/customers", { "shipping[name]": "Fay Example" })).toMatchObject({ code: "parameter_missing", param: "shipping[address]" })
    expect(await ok("POST", "/v1/customers/" + shipped.id, { address: "" })).toMatchObject({ address: null })
    expect(await ok("GET", "/v1/customers/" + shipped.id, { "expand[0]": "invoice_settings.default_payment_method" })).toMatchObject({ invoice_settings: { default_payment_method: null } })
    await ok("DELETE", "/v1/customers/" + shipped.id)
    expect(await ok("DELETE", "/v1/customers/" + customers[2].id)).toEqual({ id: customers[2].id, object: "customer", deleted: true })
    expect(await ok("GET", "/v1/customers/" + customers[2].id)).toEqual({ id: customers[2].id, object: "customer", deleted: true })
    expect(await refused(404, "POST", "/v1/customers/" + customers[2].id, { name: "Gone" })).toMatchObject({ code: "resource_missing" })

    const pro = await api("POST", "/v1/products", { name: "Pro plan" }, { "idempotency-key": "product-1" })
    const again = await api("POST", "/v1/products", { name: "Pro plan" }, { "idempotency-key": "product-1" })
    expect([again.status, again.body.id, again.headers.get("idempotent-replayed")]).toEqual([200, pro.body.id, "true"])
    const clash = await api("POST", "/v1/products", { name: "Team plan" }, { "idempotency-key": "product-1" })
    expect([clash.status, clash.body.error.type]).toEqual([400, "idempotency_error"])
    expect((await ok("GET", "/v1/products")).data).toHaveLength(1)
    const monthly = await ok("POST", "/v1/prices", { product: pro.body.id, currency: "USD", unit_amount: "1500", "recurring[interval]": "month", lookup_key: "pro_monthly" })
    expect(monthly).toMatchObject({ object: "price", currency: "usd", type: "recurring", recurring: { interval: "month", interval_count: 1 }, unit_amount: 1500 })
    expect(await refused(400, "POST", "/v1/prices", { product: pro.body.id, currency: "usd", unit_amount: "1500", lookup_key: "pro_monthly" })).toMatchObject({ param: "lookup_key" })
    expect(await refused(400, "POST", "/v1/prices", { product: pro.body.id, currency: "usd", unit_amount: "ten" })).toMatchObject({ message: "Invalid integer: ten", param: "unit_amount" })
    expect((await ok("GET", "/v1/prices", { "lookup_keys[0]": "pro_monthly" })).data.map((p: Parsed) => p.id)).toEqual([monthly.id])
    const poster = await ok("POST", "/v1/prices", { currency: "usd", unit_amount: "2500", "product_data[name]": "Poster" })
    expect((await ok("GET", "/v1/prices/" + poster.id, { "expand[0]": "product" })).product).toMatchObject({ object: "product", name: "Poster" })
    expect(await refused(400, "GET", "/v1/prices/" + poster.id, { "expand[0]": "nickname" })).toMatchObject({ param: "expand" })

    const success = "http://127.0.0.1:9/done?session={CHECKOUT_SESSION_ID}"
    expect(await refused(400, "POST", "/v1/checkout/sessions", { mode: "payment", success_url: success })).toMatchObject({ param: "line_items", code: "parameter_missing" })
    expect(await refused(400, "POST", "/v1/checkout/sessions", { mode: "payment", success_url: success, "line_items[0][price]": monthly.id, "line_items[0][quantity]": "1" }))
      .toMatchObject({ message: expect.stringContaining("passed a recurring price") })
    expect(await refused(400, "POST", "/v1/checkout/sessions", { mode: "payment", success_url: "https://shop.example.com/done", "line_items[0][price]": poster.id, "line_items[0][quantity]": "1" }))
      .toMatchObject({ param: "success_url" })
    const session = await ok("POST", "/v1/checkout/sessions", { mode: "payment", success_url: success, cancel_url: "http://127.0.0.1:9/cart", customer_email: "dee@example.test",
      client_reference_id: "cart-7", "line_items[0][price]": poster.id, "line_items[0][quantity]": "2", "metadata[order]": "7" })
    expect(session).toMatchObject({ object: "checkout.session", status: "open", payment_status: "unpaid", amount_total: 5000, currency: "usd", mode: "payment",
      id: expect.stringMatching(/^cs_test_\w{58}$/), url: expect.stringMatching(/\/c\/pay\/cs_test_\w+\?run=shop$/) })
    const view = await send(session.url, {})
    expect(view.status).toBe(200)
    expect(view.body).toContain("Poster × 2")
    expect(view.body).toContain("$50.00")
    const pay = (payment_method: string) => send(session.url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: "dee@example.test", payment_method }) })
    const declined = await pay("pm_card_chargeDeclined")
    expect([declined.status, declined.body.includes("Your card was declined.")]).toEqual([402, true])
    expect((await ok("GET", "/v1/checkout/sessions/" + session.id)).status).toBe("open")
    const paid = await pay("pm_card_visa")
    expect([paid.status, paid.headers.get("location")]).toEqual([303, success.replace("{CHECKOUT_SESSION_ID}", session.id)])
    const complete = await ok("GET", "/v1/checkout/sessions/" + session.id, { "expand[0]": "payment_intent", "expand[1]": "line_items" })
    expect(complete).toMatchObject({ status: "complete", payment_status: "paid", url: null, customer_details: { email: "dee@example.test" },
      payment_intent: { object: "payment_intent", status: "succeeded", amount: 5000 }, line_items: { data: [{ quantity: 2, price: { id: poster.id } }] } })
    expect((await ok("GET", "/v1/checkout/sessions/" + session.id + "/line_items")).data).toMatchObject([{ object: "item", amount_total: 5000, description: "Poster" }])
    expect(await refused(400, "POST", "/v1/checkout/sessions/" + session.id + "/expire")).toMatchObject({ message: expect.stringContaining("status of `complete`") })
    expect((await signed(e => e.type === "checkout.session.completed")).data.object).toMatchObject({ id: session.id, client_reference_id: "cart-7", metadata: { order: "7" } })
    expect((await signed(e => e.type === "payment_intent.succeeded")).data.object.id).toBe(complete.payment_intent.id)
    const abandoned = await ok("POST", "/v1/checkout/sessions", { mode: "payment", success_url: success, "line_items[0][price]": poster.id, "line_items[0][quantity]": "1" })
    expect(await ok("POST", "/v1/checkout/sessions/" + abandoned.id + "/expire")).toMatchObject({ status: "expired", url: null })
    expect(await signed(e => e.type === "checkout.session.expired")).toMatchObject({ data: { object: { id: abandoned.id } } })
    expect((await send(abandoned.url, {})).body).toContain("no longer available")
    const taxed = await ok("POST", "/v1/checkout/sessions", { mode: "payment", success_url: success, "line_items[0][price]": poster.id, "line_items[0][quantity]": "1",
      "automatic_tax[enabled]": "true", "shipping_address_collection[allowed_countries][0]": "US", "phone_number_collection[enabled]": "true", "customer_update[address]": "auto",
      "custom_fields[0][key]": "gift", "custom_fields[0][type]": "text", "custom_fields[0][label][type]": "custom", "custom_fields[0][label][custom]": "Gift note" })
    expect(taxed.automatic_tax).toEqual({ enabled: true, liability: null, status: null })
    expect(await refused(400, "POST", "/v1/checkout/sessions", { mode: "payment", success_url: success, "line_items[0][price]": poster.id, "line_items[0][quantity]": "1", gift_wrap: "true" }))
      .toMatchObject({ code: "parameter_unknown", param: "gift_wrap" })
    expect(await refused(400, "POST", "/v1/checkout/sessions", { mode: "payment", success_url: success, "line_items[0][price]": poster.id, "line_items[0][quantity]": "1", "automatic_tax[enabled]": "yes" }))
      .toMatchObject({ param: "automatic_tax[enabled]" })
    expect((await send(stripe.origin + "/c/pay/cs_test_missing", {})).status).toBe(404)

    expect(await refused(400, "POST", "/v1/payment_intents", { amount: "20", currency: "usd" })).toMatchObject({ code: "amount_too_small", param: "amount" })
    const rejected = await api("POST", "/v1/payment_intents", { amount: "2000", currency: "usd", payment_method: "pm_card_chargeDeclinedInsufficientFunds", confirm: "true" })
    expect(rejected.status).toBe(402)
    expect(rejected.body.error).toMatchObject({ type: "card_error", code: "card_declined", decline_code: "insufficient_funds", payment_intent: { status: "requires_payment_method" } })
    expect((await signed(e => e.type === "payment_intent.payment_failed" && e.data.object.amount === 2000)).data.object.last_payment_error.decline_code).toBe("insufficient_funds")
    expect(await refused(400, "POST", "/v1/payment_intents", { amount: "2000", currency: "usd", payment_method: "pm_unknown" })).toMatchObject({ code: "resource_missing", param: "payment_method" })
    const intent = await ok("POST", "/v1/payment_intents", { amount: "3000", currency: "usd", "automatic_payment_methods[enabled]": "true" })
    expect(intent).toMatchObject({ status: "requires_payment_method", client_secret: expect.stringMatching(new RegExp("^" + intent.id + "_secret_")) })
    expect(await refused(400, "POST", "/v1/payment_intents/" + intent.id + "/confirm")).toMatchObject({ code: "payment_intent_unexpected_state" })
    expect(await ok("POST", "/v1/payment_intents/" + intent.id + "/confirm", { payment_method: "pm_card_visa" })).toMatchObject({ status: "succeeded", amount_received: 3000 })
    expect(await refused(400, "POST", "/v1/payment_intents/" + intent.id + "/confirm", { payment_method: "pm_card_visa" })).toMatchObject({ code: "payment_intent_unexpected_state" })
    expect(await refused(400, "POST", "/v1/payment_intents/" + intent.id + "/cancel")).toMatchObject({ code: "payment_intent_unexpected_state" })
    expect(await ok("POST", "/v1/refunds", { payment_intent: intent.id, amount: "1000", reason: "requested_by_customer" })).toMatchObject({ object: "refund", status: "succeeded", amount: 1000 })
    expect(await refused(400, "POST", "/v1/refunds", { payment_intent: intent.id, amount: "5000" })).toMatchObject({ code: "amount_too_large" })
    expect(await refused(400, "POST", "/v1/refunds", { payment_intent: rejected.body.error.payment_intent.id })).toMatchObject({ param: "payment_intent" })
    expect((await signed(e => e.type === "charge.refunded")).data.object).toMatchObject({ amount_refunded: 1000, refunded: false })
    expect((await ok("GET", "/v1/balance")).available).toEqual([{ amount: 7000, currency: "usd", source_types: { card: 7000 } }])
    expect(await ok("GET", "/v1/payment_methods/pm_card_amex")).toMatchObject({ type: "card", card: { brand: "amex", last4: "8431" } })

    expect(await refused(400, "POST", "/v1/subscriptions", { customer: customers[0].id, "items[0][price]": monthly.id })).toMatchObject({ code: "resource_missing" })
    expect(await refused(400, "POST", "/v1/subscriptions", { customer: customers[0].id, "items[0][price]": poster.id, payment_behavior: "default_incomplete" }))
      .toMatchObject({ param: "items[0][price]" })
    const pending = await ok("POST", "/v1/subscriptions", { customer: customers[0].id, "items[0][price]": monthly.id, payment_behavior: "default_incomplete", "expand[0]": "latest_invoice.payment_intent" })
    expect(pending).toMatchObject({ status: "incomplete", latest_invoice: { status: "open", amount_due: 1500, payment_intent: { client_secret: expect.any(String) } } })
    expect(await ok("POST", "/v1/invoices/" + pending.latest_invoice.id + "/pay", { payment_method: "pm_card_visa" })).toMatchObject({ status: "paid", amount_paid: 1500 })
    expect((await ok("GET", "/v1/subscriptions/" + pending.id)).status).toBe("active")
    expect(await refused(400, "POST", "/v1/invoices/" + pending.latest_invoice.id + "/pay")).toMatchObject({ code: "invoice_not_open" })
    const guided = await ok("POST", "/v1/subscriptions", { customer: customers[1].id, "items[0][price]": monthly.id, payment_behavior: "default_incomplete",
      "payment_settings[save_default_payment_method]": "on_subscription", "automatic_tax[enabled]": "true", "expand[0]": "latest_invoice.confirmation_secret" })
    expect(guided).toMatchObject({ status: "incomplete", automatic_tax: { enabled: true }, payment_settings: { save_default_payment_method: "on_subscription" },
      latest_invoice: { confirmation_secret: { type: "payment_intent", client_secret: expect.stringMatching(/^pi_\w+_secret_/) } } })
    expect(await refused(400, "POST", "/v1/subscriptions", { customer: customers[1].id, "items[0][price]": monthly.id, payment_behavior: "default_incomplete", seats: "3" }))
      .toMatchObject({ code: "parameter_unknown", param: "seats" })
    expect(await refused(400, "POST", "/v1/subscriptions", { customer: customers[1].id, "items[0][price]": monthly.id, payment_behavior: "default_incomplete",
      "payment_settings[save_default_payment_method]": "always" })).toMatchObject({ param: "payment_settings[save_default_payment_method]" })
    const cutoff = guided.current_period_start + 86400
    expect(await ok("POST", "/v1/subscriptions/" + guided.id, { cancel_at: String(cutoff), "pause_collection[behavior]": "void" }))
      .toMatchObject({ cancel_at: cutoff, cancel_at_period_end: false, pause_collection: { behavior: "void", resumes_at: null } })
    expect(await refused(400, "POST", "/v1/subscriptions/" + guided.id, { cancel_at: "1" })).toMatchObject({ param: "cancel_at" })
    expect(await ok("POST", "/v1/subscriptions/" + guided.id, { pause_collection: "" })).toMatchObject({ pause_collection: null })
    const payer = await ok("POST", "/v1/customers", { email: "eve@example.test", "invoice_settings[default_payment_method]": "pm_card_visa" })
    const plan = await ok("POST", "/v1/subscriptions", { customer: payer.id, "items[0][price]": monthly.id, "metadata[seat]": "1", "expand[0]": "latest_invoice" })
    expect(plan).toMatchObject({ status: "active", items: { data: [{ price: { id: monthly.id }, quantity: 1 }] }, latest_invoice: { status: "paid", amount_paid: 1500 } })
    expect(plan.current_period_end).toBeGreaterThan(plan.current_period_start + 27 * 86400)
    expect((await signed(e => e.type === "invoice.paid" && e.data.object.subscription === plan.id)).data.object.parent.subscription_details.subscription).toBe(plan.id)
    expect((await signed(e => e.type === "customer.subscription.created" && e.data.object.id === plan.id)).data.object.status).toBe("active")
    expect(await ok("POST", "/v1/subscriptions/" + plan.id, { cancel_at_period_end: "true" })).toMatchObject({ cancel_at_period_end: true, cancel_at: plan.current_period_end })
    expect((await signed(e => e.type === "customer.subscription.updated" && e.data.object.id === plan.id)).data.previous_attributes).toMatchObject({ cancel_at_period_end: false })
    const advanced = await send(stripe.origin + "/__control/advance", { method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": "shop" }, body: JSON.stringify({ subscription: plan.id }) })
    expect(advanced.body).toMatchObject({ ok: true, subscription: { status: "canceled", ended_at: plan.current_period_end } })
    expect((await signed(e => e.type === "customer.subscription.deleted")).data.object.id).toBe(plan.id)
    expect(await refused(400, "POST", "/v1/subscriptions/" + plan.id, { cancel_at_period_end: "false" })).toMatchObject({ message: expect.stringContaining("canceled subscription") })
    expect((await ok("GET", "/v1/subscriptions", { customer: payer.id })).data).toEqual([])
    expect((await ok("GET", "/v1/subscriptions", { customer: payer.id, status: "all" })).data.map((s: Parsed) => s.id)).toEqual([plan.id])
    const dated = await ok("POST", "/v1/subscriptions", { customer: payer.id, "items[0][price]": monthly.id, cancel_at: String(plan.current_period_start + 86400) })
    expect(dated).toMatchObject({ status: "active", cancel_at: plan.current_period_start + 86400, cancel_at_period_end: false })
    const ended = await send(stripe.origin + "/__control/advance", { method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": "shop" }, body: JSON.stringify({ subscription: dated.id }) })
    expect(ended.body).toMatchObject({ ok: true, subscription: { status: "canceled", ended_at: dated.cancel_at } })

    const trial = await ok("POST", "/v1/subscriptions", { customer: payer.id, "items[0][price]": monthly.id, trial_period_days: "7" })
    expect(trial).toMatchObject({ status: "trialing", trial_end: trial.current_period_end })
    expect(await ok("POST", "/v1/subscriptions/" + trial.id, { trial_end: "now" })).toMatchObject({ status: "active" })
    expect((await ok("GET", "/v1/invoices", { subscription: trial.id })).data.map((i: Parsed) => [i.billing_reason, i.amount_paid])).toEqual([["subscription_cycle", 1500], ["subscription_create", 0]])
    expect(await refused(400, "POST", "/v1/subscriptions/" + trial.id, { trial_end: "now" })).toMatchObject({ param: "trial_end" })

    const portal = await ok("POST", "/v1/billing_portal/sessions", { customer: payer.id, return_url: "http://127.0.0.1:9/account" })
    expect(portal).toMatchObject({ object: "billing_portal.session", url: expect.stringMatching(/\/p\/session\/bps_\w+\?run=shop$/) })
    expect(await refused(400, "POST", "/v1/billing_portal/sessions", { customer: "cus_missing" })).toMatchObject({ param: "customer" })
    const billing = await send(portal.url, {})
    expect(billing.body).toContain("Cancel plan")
    expect(billing.body).toContain("http://127.0.0.1:9/account")
    const portalPost = (fields: Record<string, string>) => send(portal.url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) })
    expect((await portalPost({ action: "card", payment_method: "pm_card_chargeDeclined" })).status).toBe(303)
    const renewal = await send(stripe.origin + "/__control/advance", { method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": "shop" }, body: JSON.stringify({ subscription: trial.id }) })
    expect(renewal.body.subscription).toMatchObject({ status: "past_due" })
    expect((await signed(e => e.type === "invoice.payment_failed")).data.object).toMatchObject({ subscription: trial.id, status: "open", attempt_count: 1 })
    expect((await portalPost({ action: "cancel", subscription: trial.id })).status).toBe(303)
    expect((await ok("GET", "/v1/subscriptions/" + trial.id)).cancel_at_period_end).toBe(true)
    expect((await send(portal.url, {})).body).toContain("Renew plan")
    expect(await ok("DELETE", "/v1/subscriptions/" + trial.id)).toMatchObject({ status: "canceled", cancellation_details: { reason: "cancellation_requested" } })
    expect(await refused(404, "DELETE", "/v1/subscriptions/" + trial.id)).toMatchObject({ code: "resource_missing" })

    const account = await ok("POST", "/v1/accounts", { type: "express", email: "studio@example.test", "capabilities[transfers][requested]": "true" })
    expect(account).toMatchObject({ object: "account", id: expect.stringMatching(/^acct_/), charges_enabled: false, capabilities: { transfers: "inactive" } })
    expect(await refused(400, "POST", "/v1/transfers", { amount: "2000", currency: "usd", destination: account.id })).toMatchObject({ code: "insufficient_capabilities_for_transfer" })
    expect(await refused(400, "POST", "/v1/account_links", { account: account.id, refresh_url: "https://shop.example.com/r", return_url: "http://127.0.0.1:9/r", type: "account_onboarding" })).toMatchObject({ param: "refresh_url" })
    const link = await ok("POST", "/v1/account_links", { account: account.id, refresh_url: "http://127.0.0.1:9/refresh", return_url: "http://127.0.0.1:9/return", type: "account_onboarding" })
    expect((await send(link.url, {})).body).toContain("Agree and submit")
    expect((await send(link.url, { method: "POST" })).headers.get("location")).toBe("http://127.0.0.1:9/return")
    expect((await send(link.url, {})).headers.get("location")).toBe("http://127.0.0.1:9/refresh")
    expect(await ok("GET", "/v1/accounts/" + account.id)).toMatchObject({ charges_enabled: true, payouts_enabled: true, details_submitted: true, capabilities: { transfers: "active" } })
    expect((await signed(e => e.type === "account.updated")).data.previous_attributes).toMatchObject({ charges_enabled: false })
    expect(await ok("POST", "/v1/transfers", { amount: "2000", currency: "usd", destination: account.id, transfer_group: "order-7" })).toMatchObject({ object: "transfer", amount: 2000, destination: account.id })
    expect(await refused(400, "POST", "/v1/transfers", { amount: "999999", currency: "usd", destination: account.id })).toMatchObject({ code: "balance_insufficient" })
    expect((await ok("GET", "/v1/transfers", { destination: account.id })).data).toHaveLength(1)

    const checkoutEvents = await ok("GET", "/v1/events", { type: "checkout.session.*", limit: "100" })
    expect(checkoutEvents.data.map((e: Parsed) => e.type).sort()).toEqual(["checkout.session.completed", "checkout.session.expired"])
    expect(checkoutEvents.data[0]).toMatchObject({ object: "event", api_version: "2025-09-30.clover", livemode: false })
    expect(await ok("GET", "/v1/events/" + checkoutEvents.data[0].id)).toMatchObject({ id: checkoutEvents.data[0].id })

    expect((await api("GET", "/v1/customers", undefined, {}, "elsewhere")).body.data).toEqual([])
    expect((await api("GET", "/v1/customers/" + customers[0].id, undefined, {}, "elsewhere")).status).toBe(404)
    expect((await send(session.url.replace("run=shop", "run=elsewhere"), {})).status).toBe(404)
    const { deliveries } = stripe.getState("shop") as StripeEmulatorState
    expect(deliveries.length).toBeGreaterThan(10)
    expect(deliveries.every(d => d.status === 200)).toBe(true)
    const log = await send(stripe.origin + "/__control/requests?namespace=*", {})
    expect(JSON.stringify(log.body)).not.toContain("sk_test_sim_emulator_key")
    await reset(stripe.origin, "shop")
    expect(stripe.getState("shop")).toEqual({ seq: 0, requests: 0, objects: {}, checkout: {}, links: {}, idempotency: {}, deliveries: [] })
    expect((await ok("GET", "/v1/customers")).data).toEqual([])
  } finally {
    await hooks.close()
    await stripe.stop()
  }
}, 60000)

test("Plaid: link, exchange, accounts, auth, identity and transactions sync with Plaid errors", async () => {
  const plaid = await startProvider("plaid")
  try {
    const keys = { client_id: "sim-plaid-client-id", secret: "sim-plaid-sandbox-secret" }
    const post = (path: string, body: object, ns = "bank", headers: Record<string, string> = {}) => send(plaid.origin + path, {
      method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": ns, ...headers }, body: JSON.stringify(body) })
    const ok = async (path: string, body: object, ns = "bank") => {
      const reply = await post(path, { ...keys, ...body }, ns)
      expect(reply.status, JSON.stringify(reply.body)).toBe(200)
      expect(reply.body.request_id).toMatch(/^\w{15}$/)
      return reply.body
    }
    const refused = async (path: string, body: object, type: string, code: string, ns = "bank") => {
      const reply = await post(path, body, ns)
      expect(reply.status).toBe(400)
      expect(reply.body).toMatchObject({ error_type: type, error_code: code, display_message: null, request_id: expect.any(String), documentation_url: expect.stringContaining("plaid.com/docs/errors") })
      return reply.body.error_message
    }
    expect(await refused("/accounts/get", { access_token: "access-sandbox-x" }, "INVALID_REQUEST", "MISSING_FIELDS")).toBe("the following required fields are missing: client_id, secret")
    expect(await refused("/accounts/get", { ...keys, secret: "wrong" }, "INVALID_INPUT", "INVALID_API_KEYS")).toBe("invalid client_id or secret provided")
    expect((await post("/accounts/get", { ...keys, secret: "wrong" })).body.error_message).not.toContain("wrong")
    expect(await refused("/link/token/create", { ...keys, client_name: "Budget Example", language: "en", country_codes: ["US"], products: ["transactions"] }, "INVALID_REQUEST", "MISSING_FIELDS"))
      .toContain("user.client_user_id")
    const link = await ok("/link/token/create", { client_name: "Budget Example", language: "en", country_codes: ["US"], products: ["transactions", "auth"], user: { client_user_id: "user-1" } })
    expect(link.link_token).toMatch(/^link-sandbox-[0-9a-f-]{36}$/)
    expect(await refused("/sandbox/public_token/create", { ...keys, institution_id: "ins_404", initial_products: ["auth"] }, "INVALID_INPUT", "INVALID_INSTITUTION")).toBe("invalid institution_id provided")
    const { public_token } = await ok("/sandbox/public_token/create", { institution_id: "ins_109508", initial_products: ["auth", "transactions", "identity"] })
    expect(public_token).toMatch(/^public-sandbox-/)
    const { access_token, item_id } = await ok("/item/public_token/exchange", { public_token })
    expect(access_token).toMatch(/^access-sandbox-[0-9a-f-]{36}$/)
    expect(await refused("/item/public_token/exchange", { ...keys, public_token }, "INVALID_INPUT", "INVALID_PUBLIC_TOKEN")).toContain("expired")

    const headers = { "plaid-client-id": keys.client_id, "plaid-secret": keys.secret }
    const accounts = await post("/accounts/get", { access_token }, "bank", headers)
    expect(accounts.status).toBe(200)
    expect(accounts.body.item).toMatchObject({ item_id, institution_id: "ins_109508", institution_name: "First Platypus Bank", products: ["auth", "transactions", "identity"] })
    expect(accounts.body.accounts.map((a: Parsed) => [a.name, a.mask, a.subtype])).toEqual([["Plaid Checking", "0000", "checking"], ["Plaid Saving", "1111", "savings"], ["Plaid Credit Card", "3333", "credit card"]])
    const checking = accounts.body.accounts[0].account_id
    expect((await ok("/accounts/get", { access_token, options: { account_ids: [checking] } })).accounts).toHaveLength(1)
    const auth = await ok("/auth/get", { access_token })
    expect(auth.numbers.ach).toEqual([
      { account: "111122223330000", account_id: checking, routing: "011401533", wire_routing: "021000021" },
      { account: "111122223331111", account_id: auth.accounts[1].account_id, routing: "011401533", wire_routing: "021000021" }])
    expect((await ok("/identity/get", { access_token })).accounts[0].owners[0]).toMatchObject({ names: ["Jordan Rivera"], emails: [{ data: "jordan.rivera@example.test" }] })

    const seen: Parsed[] = []
    let cursor = ""
    for (let more = true; more;) {
      const page = await ok("/transactions/sync", { access_token, cursor, count: 5 })
      expect(page).toMatchObject({ modified: [], removed: [], transactions_update_status: "HISTORICAL_UPDATE_COMPLETE" })
      seen.push(...page.added)
      cursor = page.next_cursor
      more = page.has_more
    }
    expect(seen).toHaveLength(12)
    expect(new Set(seen.map(t => t.transaction_id)).size).toBe(12)
    expect(seen[0]).toMatchObject({ amount: -2500, merchant_name: "Example Payroll Co", personal_finance_category: { primary: "INCOME" }, pending: false })
    expect((await ok("/transactions/sync", { access_token, cursor })).added).toEqual([])
    await ok("/sandbox/transactions/create", { access_token, transactions: [{ amount: 42.5, date_posted: "2026-12-01", date_transacted: "2026-12-01", description: "Example Hardware" }] })
    expect((await ok("/transactions/sync", { access_token, cursor })).added).toMatchObject([{ name: "Example Hardware", amount: 42.5, account_id: checking }])
    expect(await refused("/transactions/sync", { ...keys, access_token, cursor: "bogus" }, "INVALID_REQUEST", "INVALID_FIELD")).toContain("cursor")
    expect(await refused("/transactions/sync", { ...keys, access_token, count: 900 }, "INVALID_REQUEST", "INVALID_FIELD")).toContain("count")
    expect(await refused("/accounts/get", { ...keys, access_token: "not-a-token" }, "INVALID_INPUT", "INVALID_ACCESS_TOKEN")).toContain("invalid format")
    expect(await refused("/accounts/get", { ...keys, access_token }, "ITEM_ERROR", "ITEM_NOT_FOUND", "elsewhere")).toContain("cannot be found")
    expect((await post("/unknown", keys)).status).toBe(404)
    expect(await foreignHost(plaid.origin, "/accounts/get")).toBe(400)
    await ok("/item/remove", { access_token })
    await refused("/accounts/get", { ...keys, access_token }, "ITEM_ERROR", "ITEM_NOT_FOUND")
    await reset(plaid.origin, "bank")
    expect(plaid.getState("bank")).toEqual({ seq: 0, linkTokens: [], publicTokens: {}, items: {} })
  } finally {
    await plaid.stop()
  }
}, 30000)

test("Checkbook: digital checks are created, listed, read, moved on and voided", async () => {
  const checkbook = await startProvider("checkbook")
  try {
    const call = (method: string, path: string, body?: object, ns = "payouts", authorization = "sim-checkbook-key:sim-checkbook-secret") => send(checkbook.origin + path, {
      method, headers: { "content-type": "application/json", "x-vibestack-namespace": ns, ...(authorization ? { authorization } : {}) }, body: body && JSON.stringify(body) })
    expect((await call("GET", "/v3/check", undefined, "payouts", "")).status).toBe(401)
    const wrong = await call("GET", "/v3/check", undefined, "payouts", "sim-checkbook-key:wrong")
    expect([wrong.status, wrong.body]).toEqual([401, { error: "Invalid credentials" }])
    expect(await call("POST", "/v3/check/digital", { recipient: "sam@example.test", name: "Sam Example" })).toMatchObject({ status: 400, body: { error: "Missing parameter: amount" } })
    expect((await call("POST", "/v3/check/digital", { recipient: "not-an-email", name: "Sam Example", amount: 5 })).body.error).toContain("recipient")
    expect((await call("POST", "/v3/check/digital", { recipient: "sam@example.test", name: "Sam Example", amount: 5.555 })).body.error).toContain("amount")
    const first = await call("POST", "/v3/check/digital", { recipient: "sam@example.test", name: "Sam Example", amount: 125.5, description: "Invoice 12" })
    expect(first).toMatchObject({ status: 201, body: { id: expect.stringMatching(/^[0-9a-f]{32}$/), amount: 125.5, status: "UNPAID", number: 1000, recipient: "sam@example.test" } })
    const second = (await call("POST", "/v3/check/digital", { recipient: "kim@example.test", name: "Kim Example", amount: 40, number: 2001 })).body
    expect(await call("GET", "/v3/check?per_page=1")).toMatchObject({ status: 200, body: { checks: [{ id: second.id }], page: 1, pages: 2, total: 2 } })
    expect((await call("GET", "/v3/check/" + first.body.id)).body).toEqual(first.body)
    expect((await call("GET", "/v3/check/" + "0".repeat(32))).status).toBe(404)
    const move = (id: string, status: string) => send(checkbook.origin + "/__control/checks/" + id, { method: "POST", headers: { "content-type": "application/json", "x-vibestack-namespace": "payouts" }, body: JSON.stringify({ status }) })
    expect((await move(first.body.id, "IN_PROCESS")).body).toMatchObject({ ok: true, check: { status: "IN_PROCESS" } })
    expect((await move(first.body.id, "PAID")).body.check.status).toBe("PAID")
    expect(await call("DELETE", "/v3/check/" + first.body.id)).toMatchObject({ status: 400, body: { error: expect.stringContaining("PAID") } })
    expect((await call("DELETE", "/v3/check/" + second.id)).status).toBe(200)
    expect((await move(second.id, "PAID")).status).toBe(409)
    expect((await call("GET", "/v3/check?status=void")).body).toMatchObject({ checks: [{ id: second.id, status: "VOID" }], total: 1 })
    expect((await call("GET", "/v3/check?status=LOST")).status).toBe(400)
    expect((await call("GET", "/v3/check", undefined, "elsewhere")).body.total).toBe(0)
    for (const amount of [19.99, 0.29, 4.35, 1.1, 0.01]) expect((await call("POST", "/v3/check/digital", { recipient: "lee@example.test", name: "Lee Example", amount }, "cents")).body).toMatchObject({ amount, status: "UNPAID" })
    expect((await call("POST", "/v3/check/digital", { recipient: "lee@example.test", name: "Lee Example", amount: 19.999 }, "cents")).status).toBe(400)
    expect(await foreignHost(checkbook.origin, "/v3/check")).toBe(403)
    const log = await send(checkbook.origin + "/__control/requests?namespace=*", {})
    expect(JSON.stringify(log.body)).not.toContain("sim-checkbook-secret")
    await reset(checkbook.origin, "payouts")
    expect(checkbook.getState("payouts")).toEqual({ seq: 0, checks: [] })
  } finally {
    await checkbook.stop()
  }
}, 30000)

test("Tremendous: products, funding, orders, rewards and signed webhooks", async () => {
  const tremendous = await startProvider("tremendous")
  const hooks = await receiver()
  try {
    const call = (method: string, path: string, body?: object, ns = "rewards", authorization = "Bearer TEST_sim-tremendous-api-key") => send(tremendous.origin + path, {
      method, headers: { "content-type": "application/json", "x-vibestack-namespace": ns, authorization }, body: body && JSON.stringify(body) })
    expect(await call("GET", "/api/v2/products", undefined, "rewards", "Bearer PROD_key")).toMatchObject({ status: 401, body: { errors: { message: "Authentication failed", payload: {} } } })
    const { products } = (await call("GET", "/api/v2/products?country=US")).body
    expect(products.map((p: Parsed) => p.category)).toEqual(["merchant_card", "visa_card", "ach", "charity"])
    expect((await call("GET", "/api/v2/products/" + products[0].id)).body.product.name).toBe("Example Books gift card")
    expect((await call("GET", "/api/v2/funding_sources")).body.funding_sources[0]).toMatchObject({ method: "balance", meta: { available_cents: 1_000_000 } })
    expect(await call("POST", "/api/v2/webhooks", { url: "https://hooks.example.com/t" })).toMatchObject({ status: 400, body: { errors: { payload: { url: [expect.any(String)] } } } })
    const { webhook } = (await call("POST", "/api/v2/webhooks", { url: hooks.url })).body
    expect(webhook).toMatchObject({ url: hooks.url, private_key: expect.stringMatching(/^[0-9a-f]{40}$/) })
    expect((await call("POST", "/api/v2/webhooks", { url: hooks.url })).status).toBe(400)
    const signed = async (event: string) => {
      const hook = await hooks.until(h => JSON.parse(h.body).event === event)
      expect(hook.headers["tremendous-webhook-signature"]).toBe("sha256=" + createHmac("sha256", webhook.private_key).update(hook.body).digest("hex"))
      return JSON.parse(hook.body)
    }

    const invalid = await call("POST", "/api/v2/orders", { payment: {}, reward: { value: { denomination: 9000, currency_code: "USD" }, products: [products[0].id], recipient: { name: "Pat Example", email: "nope" }, delivery: { method: "EMAIL" } } })
    expect(invalid.status).toBe(400)
    expect(Object.keys(invalid.body.errors.payload).sort()).toEqual(["payment.funding_source_id", "reward.recipient.email", "reward.value.denomination"])
    const reward = { value: { denomination: 50, currency_code: "USD" }, products: [products[0].id, products[1].id], recipient: { name: "Pat Example", email: "pat@example.test" }, delivery: { method: "EMAIL" } }
    const created = await call("POST", "/api/v2/orders", { external_id: "survey-1", payment: { funding_source_id: "balance" }, reward })
    expect(created).toMatchObject({ status: 200, body: { order: { status: "EXECUTED", external_id: "survey-1", payment: { subtotal: 50, total: 50, fees: 0 },
      rewards: [{ value: { denomination: 50 }, delivery: { method: "EMAIL", status: "SUCCEEDED" }, recipient: { email: "pat@example.test" } }] } } })
    const order = created.body.order
    expect(await signed("ORDERS.CREATED")).toMatchObject({ payload: { resource: { id: order.id, type: "orders" } }, uuid: expect.stringMatching(/^[0-9a-f-]{36}$/) })
    expect((await signed("REWARDS.DELIVERY.SUCCEEDED")).payload.resource).toEqual({ id: order.rewards[0].id, type: "rewards" })
    expect(await call("POST", "/api/v2/orders", { external_id: "survey-1", payment: { funding_source_id: "balance" }, reward })).toMatchObject({ status: 201, body: { order: { id: order.id } } })
    const linked = (await call("POST", "/api/v2/orders", { payment: { funding_source_id: "CARDEXAMPLE1" }, rewards: [{ ...reward, recipient: { name: "Lee Example" }, delivery: { method: "LINK" } }] })).body.order
    const redeem = await send(linked.rewards[0].delivery.link, {})
    expect([redeem.status, redeem.body.includes("Example Books gift card")]).toEqual([200, true])
    expect((await call("GET", "/api/v2/orders/" + order.id)).body.order.id).toBe(order.id)
    expect((await call("GET", "/api/v2/orders/MISSINGORDER")).body).toEqual({ errors: { message: "Record not found", payload: {} } })
    expect((await call("GET", "/api/v2/rewards/" + order.rewards[0].id)).body.reward.order_id).toBe(order.id)
    expect((await call("GET", "/api/v2/orders?external_id=survey-1")).body).toMatchObject({ orders: [{ id: order.id }], total_count: 1 })
    expect((await call("GET", "/api/v2/funding_sources/BALANCEEXMPL")).body.funding_source.meta.available_cents).toBe(995_000)
    const transfer = { payment: { funding_source_id: "BALANCEEXMPL" }, reward: { ...reward, products: ["ET0ZVETV5ILN"], value: { denomination: 2500, currency_code: "USD" } } }
    for (const remaining of [745_000, 495_000, 245_000]) {
      expect((await call("POST", "/api/v2/orders", transfer)).status).toBe(200)
      expect((await call("GET", "/api/v2/funding_sources/BALANCEEXMPL")).body.funding_source.meta.available_cents).toBe(remaining)
    }
    expect(await call("POST", "/api/v2/orders", transfer)).toMatchObject({ status: 400, body: { errors: { message: "Insufficient funds in balance" } } })
    expect((await call("POST", "/api/v2/webhooks/" + webhook.id + "/simulate", { event: "NOPE" })).status).toBe(400)
    expect((await call("POST", "/api/v2/webhooks/" + webhook.id + "/simulate", { event: "TEST" })).status).toBe(200)
    expect((await signed("TEST")).payload.resource.type).toBe("orders")
    expect((await call("GET", "/api/v2/webhooks/" + webhook.id + "/events")).body.events).toContain("REWARDS.DELIVERY.SUCCEEDED")
    expect((await call("GET", "/api/v2/orders", undefined, "elsewhere")).body.total_count).toBe(0)
    expect(await foreignHost(tremendous.origin, "/api/v2/products")).toBe(403)
    expect((tremendous.getState("rewards") as TremendousEmulatorState).deliveries.every(d => d.status === 200)).toBe(true)
    await reset(tremendous.origin, "rewards")
    expect(tremendous.getState("rewards")).toEqual({ seq: 0, balanceCents: 1_000_000, orders: [], webhook: null, deliveries: [] })
  } finally {
    await hooks.close()
    await tremendous.stop()
  }
}, 30000)

test("payment launches print the base URLs their clients read", async () => {
  const expected: Record<string, Record<string, string>> = {
    stripe: { STRIPE_BASE_URL: "", STRIPE_API_BASE: "" }, plaid: { PLAID_BASE_URL: "" },
    checkbook: { CHECKBOOK_BASE_URL: "", CHECKBOOK_API_URL: "/v3" }, tremendous: { TREMENDOUS_BASE_URL: "", TREMENDOUS_API_URL: "/api/v2" }
  }
  for (const [service, paths] of Object.entries(expected)) {
    const child = spawn(process.execPath, ["emulators/providers.ts", service, "--json"], {
      cwd: new URL("../", import.meta.url), env: { SystemRoot: process.env.SystemRoot, PORT: "0" }, stdio: ["ignore", "pipe", "inherit"], timeout: 45000 })
    const closed = once(child, "close")
    const lines = createInterface({ input: child.stdout })
    try {
      const [line] = await once(lines, "line", { signal: AbortSignal.timeout(30000) })
      const { origin, environment } = JSON.parse(line)
      expect(environment).toEqual(Object.fromEntries(Object.entries(paths).map(([name, path]) => [name, origin + path])))
      expect((await fetch(origin + "/__control/state")).status).toBe(200)
    } finally {
      lines.close()
      child.kill()
      await closed
    }
  }
}, 60000)
