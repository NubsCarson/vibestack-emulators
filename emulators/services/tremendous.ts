import type { ServerResponse } from "node:http";
import { asRecord, escapeHtml, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { hmacHex, isLocalHost, isLoopbackUrl, pageNamespace, postCallback, sendPage, token, withRun, type Obj } from "./callbacks.ts";

export interface TremendousEmulatorState {
  seq: number;
  balanceCents: number;
  orders: Obj[];
  webhook: Obj | null;
  deliveries: { event: string; status: number }[];
}

type Payload = Record<string, string[]>;

const upper = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const products = [
  ["Q24BD9EZ332J", "Example Books gift card", "merchant_card", 5, 500],
  ["OKMHM2X2OHYV", "Northwind prepaid card", "visa_card", 5, 2000],
  ["ET0ZVETV5ILN", "Bank transfer (ACH)", "ach", 1, 2500],
  ["CHARITYEXMPL", "Example Food Bank donation", "charity", 1, 10000],
].map(([id, name, category, min, max]) => ({
  id, name, category, currency_codes: ["USD"], countries: [{ abbr: "US" }], description: `${String(name)} for reward recipients.`, disclosure: "Synthetic reward product.",
  images: [{ src: `https://example.com/rewards/${String(id)}.png`, type: "card" }], skus: [{ min, max }], usage_instructions: "Redeem from the delivery link.",
}));
const events = ["ORDERS.CREATED", "ORDERS.APPROVED", "ORDERS.DECLINED", "ORDERS.FAILED", "REWARDS.DELIVERY.SUCCEEDED", "REWARDS.DELIVERY.FAILED", "REWARDS.CANCELED", "TEST"];
const iso = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
const fail = (res: ServerResponse, status: number, message: string, payload: Payload = {}) => sendJson(res, status, { errors: { message, payload } });
const fundingSources = (state: TremendousEmulatorState) => [
  { id: "BALANCEEXMPL", method: "balance", type: "COMMERCIAL", meta: { available_cents: state.balanceCents, pending_cents: 0 } },
  { id: "CARDEXAMPLE1", method: "credit_card", type: "COMMERCIAL", meta: { last4: "4242", network: "VISA", expired: false, failed_last_charge: false } },
];

function rewardsOf(state: TremendousEmulatorState, ns: string, origin: string, body: Obj, payload: Payload, orderId: string): Obj[] {
  const raw = body.reward !== undefined ? [body.reward] : Array.isArray(body.rewards) ? body.rewards : [];
  if (!raw.length) payload.reward = ["can't be blank"];
  return raw.map((entry, i) => {
    const reward = asRecord(entry) ?? {};
    const at = (key: string) => (body.reward !== undefined ? `reward.${key}` : `rewards[${String(i)}].${key}`);
    const value = asRecord(reward.value) ?? {};
    const denomination = value.denomination;
    const currency = typeof value.currency_code === "string" ? value.currency_code : "USD";
    const ids = Array.isArray(reward.products) ? reward.products.filter((id): id is string => typeof id === "string") : [];
    const chosen = ids.map((id) => products.find((p) => p.id === id));
    const recipient = asRecord(reward.recipient) ?? {};
    const method = (asRecord(reward.delivery) ?? {}).method ?? "EMAIL";
    const add = (key: string, message: string) => (payload[at(key)] = [...(payload[at(key)] ?? []), message]);
    if (typeof denomination !== "number" || !(denomination > 0)) add("value.denomination", "must be greater than 0");
    if (currency !== "USD") add("value.currency_code", "is not supported");
    if (!ids.length && reward.campaign_id === undefined) add("products", "can't be blank");
    if (chosen.some((p) => !p)) add("products", "contains an unknown product");
    for (const product of chosen) {
      const sku = product?.skus[0];
      if (sku && typeof denomination === "number" && (denomination < Number(sku.min) || denomination > Number(sku.max))) add("value.denomination", `must be between ${String(sku.min)} and ${String(sku.max)} for ${product.id}`);
    }
    if (!["EMAIL", "LINK", "PHONE"].includes(String(method))) add("delivery.method", "is not included in the list");
    if (typeof recipient.name !== "string" || !recipient.name.trim()) add("recipient.name", "can't be blank");
    if (method === "EMAIL" && (typeof recipient.email !== "string" || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient.email))) add("recipient.email", "is invalid");
    if (method === "PHONE" && (typeof recipient.phone !== "string" || !/^\+?[\d\s-]{7,}$/.test(recipient.phone))) add("recipient.phone", "is invalid");
    const id = token(`${ns}:reward:${String((state.seq += 1))}`, 12, upper);
    return {
      id, order_id: orderId, created_at: iso(), value: { denomination, currency_code: currency }, products: ids,
      recipient: { name: recipient.name ?? null, email: recipient.email ?? null, phone: recipient.phone ?? null },
      delivery: { method, status: "SUCCEEDED", ...(method === "LINK" ? { link: origin + withRun(`/rewards/${id}/redeem`, ns, "default") } : {}) },
      ...(reward.campaign_id !== undefined ? { campaign_id: reward.campaign_id } : {}), ...(reward.custom_fields !== undefined ? { custom_fields: reward.custom_fields } : {}),
    };
  });
}

async function deliver(state: TremendousEmulatorState, ns: string, items: readonly [string, string, string][]) {
  const hook = state.webhook;
  if (!hook) return;
  for (const [event, id, type] of items) {
    const body = JSON.stringify({ event, uuid: token(`${ns}:event:${String((state.seq += 1))}`, 32, "0123456789abcdef").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"),
      created_utc: iso(), payload: { resource: { id, type }, meta: {} } });
    const status = await postCallback(String(hook.url), body, { "tremendous-webhook-signature": `sha256=${hmacHex(String(hook.private_key), body)}` });
    state.deliveries.push({ event, status });
  }
}

export async function createTremendousEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<TremendousEmulatorState>> {
  return createFixtureServer<TremendousEmulatorState>({
    options,
    createInitial: () => ({ seq: 0, balanceCents: 1_000_000, orders: [], webhook: null, deliveries: [] }),
    onRequest: async (req, res, ctx) => {
      if (!isLocalHost(req, res)) return fail(res, 403, "Local requests only");
      const redeem = /^\/rewards\/([A-Z0-9]{12})\/redeem$/.exec(req.pathname);
      if (redeem && req.method === "GET") {
        const reward = ctx.getState(pageNamespace(req)).orders.flatMap((o) => (Array.isArray(o.rewards) ? o.rewards : [])).map((r) => asRecord(r) ?? {}).find((r) => r.id === redeem[1]);
        if (!reward) return sendPage(res, 404, "Reward", "<h1>Reward not found</h1>");
        const value = asRecord(reward.value) ?? {};
        return sendPage(res, 200, "Your reward", `<h1>You received a reward</h1><p>${escapeHtml(String(value.denomination))} ${escapeHtml(String(value.currency_code))}</p><p>Choose from: ${escapeHtml((Array.isArray(reward.products) ? reward.products : []).map((id) => products.find((p) => p.id === id)?.name ?? String(id)).join(", "))}</p>`);
      }
      const auth = req.headers.authorization;
      if (!auth || !isMarker("tremendous", req.method, req.pathname, "authorization", auth)) return fail(res, 401, "Authentication failed");
      const state = ctx.getState();
      const ns = ctx.namespace;
      const origin = `http://${req.headers.host ?? ""}`;
      const path = req.pathname.replace(/\/$/, "");
      const body = asRecord(req.body) ?? {};
      const match = (pattern: RegExp) => pattern.exec(path)?.[1];
      if (req.method === "GET" && path === "/api/v2/products") {
        const country = req.query.country?.toUpperCase();
        const currency = req.query.currency?.toUpperCase();
        return sendJson(res, 200, { products: products.filter((p) => (!country || p.countries.some((c) => c.abbr === country)) && (!currency || p.currency_codes.includes(currency))) });
      }
      const productId = match(/^\/api\/v2\/products\/([^/]+)$/);
      if (req.method === "GET" && productId) {
        const product = products.find((p) => p.id === productId);
        return product ? sendJson(res, 200, { product }) : fail(res, 404, "Record not found");
      }
      if (req.method === "GET" && path === "/api/v2/funding_sources") return sendJson(res, 200, { funding_sources: fundingSources(state) });
      const sourceId = match(/^\/api\/v2\/funding_sources\/([^/]+)$/);
      if (req.method === "GET" && sourceId) {
        const source = fundingSources(state).find((s) => s.id === sourceId);
        return source ? sendJson(res, 200, { funding_source: source }) : fail(res, 404, "Record not found");
      }
      if (req.method === "POST" && path === "/api/v2/orders") {
        const external = typeof body.external_id === "string" ? body.external_id : undefined;
        const existing = external ? state.orders.find((o) => o.external_id === external) : undefined;
        if (existing) return sendJson(res, 201, { order: existing });
        const payload: Payload = {};
        const payment = asRecord(body.payment) ?? {};
        const sourceKey = payment.funding_source_id === "balance" ? "BALANCEEXMPL" : payment.funding_source_id;
        const source = fundingSources(state).find((s) => s.id === sourceKey);
        if (!source) payload["payment.funding_source_id"] = [payment.funding_source_id === undefined ? "can't be blank" : "is invalid"];
        const orderId = token(`${ns}:order:${String((state.seq += 1))}`, 12, upper);
        const rewards = rewardsOf(state, ns, origin, body, payload, orderId);
        if (Object.keys(payload).length) return fail(res, 400, "Please correct the following errors", payload);
        const subtotal = rewards.reduce((sum, r) => sum + Number(asRecord(r.value)?.denomination ?? 0), 0);
        const cents = Math.round(subtotal * 100);
        if (source?.method === "balance" && cents > state.balanceCents) return fail(res, 400, "Insufficient funds in balance", { "payment.funding_source_id": ["has insufficient funds"] });
        if (source?.method === "balance") state.balanceCents -= cents;
        const order = { id: orderId, external_id: external ?? null, campaign_id: null, channel: "API", created_at: iso(), status: "EXECUTED",
          payment: { subtotal, total: subtotal, fees: 0, discount: 0, funding_source_id: source?.id }, rewards };
        state.orders.push(order);
        sendJson(res, 200, { order });
        return deliver(state, ns, [["ORDERS.CREATED", orderId, "orders"], ...rewards.filter((r) => asRecord(r.delivery)?.method !== "LINK").map((r): [string, string, string] => ["REWARDS.DELIVERY.SUCCEEDED", String(r.id), "rewards"])]);
      }
      if (req.method === "GET" && path === "/api/v2/orders") {
        const offset = Number(req.query.offset ?? 0);
        const limit = Number(req.query.limit ?? 10);
        if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 500) return fail(res, 400, "Please correct the following errors", { limit: ["must be between 1 and 500"] });
        const matching = state.orders.filter((o) => !req.query.external_id || o.external_id === req.query.external_id).reverse();
        return sendJson(res, 200, { orders: matching.slice(offset, offset + limit), total_count: matching.length });
      }
      const orderId = match(/^\/api\/v2\/orders\/([^/]+)$/);
      if (req.method === "GET" && orderId) {
        const order = state.orders.find((o) => o.id === orderId);
        return order ? sendJson(res, 200, { order }) : fail(res, 404, "Record not found");
      }
      const rewardId = match(/^\/api\/v2\/rewards\/([^/]+)$/);
      if (req.method === "GET" && rewardId) {
        const reward = state.orders.flatMap((o) => (Array.isArray(o.rewards) ? o.rewards : [])).find((r) => asRecord(r)?.id === rewardId);
        return reward ? sendJson(res, 200, { reward }) : fail(res, 404, "Record not found");
      }
      if (req.method === "POST" && path === "/api/v2/webhooks") {
        if (state.webhook) return fail(res, 400, "Please correct the following errors", { url: ["only one webhook is allowed per organization"] });
        if (!isLoopbackUrl(body.url)) return fail(res, 400, "Please correct the following errors", { url: ["must be a loopback http(s) URL such as http://127.0.0.1:PORT/path"] });
        const id = token(`${ns}:webhook:${String((state.seq += 1))}`, 12, upper);
        state.webhook = { id, url: body.url, created_utc: iso(), private_key: token(`${ns}:${id}:private`, 40, "0123456789abcdef") };
        return sendJson(res, 200, { webhook: state.webhook });
      }
      if (req.method === "GET" && path === "/api/v2/webhooks") return sendJson(res, 200, { webhooks: state.webhook ? [state.webhook] : [] });
      const hookId = match(/^\/api\/v2\/webhooks\/([^/]+)(?:\/events|\/simulate)?$/);
      if (hookId) {
        if (state.webhook?.id !== hookId) return fail(res, 404, "Record not found");
        if (req.method === "GET" && path.endsWith("/events")) return sendJson(res, 200, { events });
        if (req.method === "GET" && !path.endsWith("/simulate")) return sendJson(res, 200, { webhook: state.webhook });
        if (req.method === "POST" && path.endsWith("/simulate")) {
          if (typeof body.event !== "string" || !events.includes(body.event)) return fail(res, 400, "Please correct the following errors", { event: ["is not included in the list"] });
          sendJson(res, 200, {});
          return deliver(state, ns, [[body.event, state.orders.at(-1)?.id === undefined ? "TESTRESOURCE" : String(state.orders.at(-1)?.id), body.event.startsWith("REWARDS") ? "rewards" : "orders"]]);
        }
      }
      return fail(res, 404, "Not found");
    },
  });
}
