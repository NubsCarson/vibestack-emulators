import type { ServerResponse } from "node:http";
import { asNumber, asRecord, asString, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { isMarker } from "../data/markers.ts";
import { body, createLoopbackService, deliver, digest, isLoopbackUrl, type Delivery, type Json } from "./commerce.ts";

type Variant = { id: number; external_id: string; product: number; variant_id: number; catalog_product: number; name: string; cost: number; retail: number; sku: string };
type Config = { url: string; types: string[]; params: unknown[] };
export interface PrintfulEmulatorState {
  seq: number;
  orders: Json[];
  webhook: Config | null;
  deliveries: Delivery[];
}

const PRODUCTS = [
  { id: 301001, external_id: "trail-tee", name: "Fictional Trail Tee", thumbnail_url: "https://files.example.test/printful/trail-tee.png" },
  { id: 301002, external_id: "harbor-poster", name: "Harbor Lights Poster", thumbnail_url: "https://files.example.test/printful/harbor-poster.png" },
];
const VARIANTS: Variant[] = [
  ...["S", "M", "L"].map((size, i) => ({ id: 401001 + i, external_id: `trail-tee-${size.toLowerCase()}`, product: 301001, variant_id: 4011 + i, catalog_product: 71,
    name: `Fictional Trail Tee / ${size}`, cost: 12.95, retail: 24, sku: `TT-${size}` })),
  { id: 401010, external_id: "harbor-poster-18x24", product: 301002, variant_id: 1349, catalog_product: 1, name: "Harbor Lights Poster / 18x24", cost: 9.25, retail: 18, sku: "HLP-1824" },
];
const TYPES = ["package_shipped", "package_returned", "order_created", "order_updated", "order_failed", "order_canceled", "order_put_hold", "order_remove_hold", "product_synced", "product_updated", "product_deleted"];
const STATES_REQUIRED = ["US", "CA", "AU"];
const money = (n: number) => n.toFixed(2);
const reasons: Record<number, string> = { 400: "BadRequest", 401: "Unauthorized", 404: "NotFound" };
const fail = (res: ServerResponse, code: number, message: string) => sendJson(res, code, { code, result: message, error: { reason: reasons[code] ?? "Error", message } });
const ok = (res: ServerResponse, result: unknown, extra: Json = {}) => sendJson(res, 200, { code: 200, result, extra: [], ...extra });
const unix = () => Math.floor(Date.now() / 1000);
const storeOf = (namespace: string) => 10_000_000 + (Number.parseInt(digest(`printful:${namespace}`, 6), 16) % 9_000_000);

function variantFrom(item: Json): Variant | undefined {
  return VARIANTS.find((v) => item.sync_variant_id !== undefined ? v.id === asNumber(item.sync_variant_id)
    : item.external_variant_id !== undefined ? v.external_id === item.external_variant_id : v.variant_id === asNumber(item.variant_id));
}

function recipientProblem(recipient: Json | undefined): string | undefined {
  if (!recipient) return "Recipient: Recipient is missing";
  for (const [field, label] of [["address1", "Address"], ["city", "City"], ["country_code", "Country code"]]) {
    if (typeof recipient[field] !== "string" || recipient[field] === "") return `Recipient: ${label} is missing`;
  }
  if (STATES_REQUIRED.includes(String(recipient.country_code)) && typeof recipient.state_code !== "string") return "Recipient: State code is missing";
  if (String(recipient.country_code) === "US" && typeof recipient.zip !== "string" && typeof recipient.zip !== "number") return "Recipient: ZIP/Postal code is missing";
  return undefined;
}

function rates(recipient: Json, count: number) {
  const domestic = recipient.country_code === "US";
  const at = Date.now();
  const date = (days: number) => new Date(at + days * 86_400_000).toISOString().slice(0, 10);
  return [
    { id: "STANDARD", name: `Flat Rate (Estimated delivery: ${date(domestic ? 5 : 10)}-${date(domestic ? 8 : 20)})`, rate: money((domestic ? 4.75 : 9.5) + (count - 1) * 2.2),
      currency: "USD", minDeliveryDays: domestic ? 5 : 10, maxDeliveryDays: domestic ? 8 : 20, minDeliveryDate: date(domestic ? 5 : 10), maxDeliveryDate: date(domestic ? 8 : 20) },
    { id: "STANDARD_EXPRESS", name: "Express", rate: money((domestic ? 12.25 : 24) + (count - 1) * 3), currency: "USD",
      minDeliveryDays: domestic ? 2 : 4, maxDeliveryDays: domestic ? 3 : 7, minDeliveryDate: date(domestic ? 2 : 4), maxDeliveryDate: date(domestic ? 3 : 7) },
  ];
}

export async function createPrintfulEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<PrintfulEmulatorState>> {
  return createLoopbackService<PrintfulEmulatorState>({
    options,
    createInitial: () => ({ seq: 0, orders: [], webhook: null, deliveries: [] }),
    onControl: async (req, res, ctx) => {
      const match = /^\/__control\/orders\/(\d+)\/ship$/.exec(req.pathname);
      if (!match || req.method !== "POST") return undefined;
      const state = ctx.getState();
      const order = state.orders.find((o) => o.id === Number(match[1]));
      if (!order) return sendJson(res, 404, { ok: false, error: "Unknown order" });
      if (!["pending", "inprocess"].includes(String(order.status))) return sendJson(res, 409, { ok: false, error: `Order is ${String(order.status)}; confirm it before shipping` });
      const items = (order.items as Json[]).map((i) => ({ item_id: i.id, quantity: i.quantity, picked: 1, printed: 1 }));
      const tracking = `9400${digest(`${ctx.namespace}:track:${String(order.id)}`, 18).replace(/\D/g, "7").slice(0, 18)}`;
      const shipment = { id: 500000 + (order.shipments as Json[]).length + Number(order.id) % 1000, carrier: "USPS", service: String(order.shipping_service_name), tracking_number: tracking,
        tracking_url: `https://tracking.example.test/usps/${tracking}`, created: unix(), ship_date: new Date().toISOString().slice(0, 10), shipped_at: unix(), reshipment: false, items };
      (order.shipments as Json[]).push(shipment);
      Object.assign(order, { status: "fulfilled", updated: unix() });
      await send(state, ctx.namespace, "package_shipped", { shipment, order });
      await send(state, ctx.namespace, "order_updated", { order });
      return sendJson(res, 200, { ok: true, order });
    },
    onRequest: async (req, res, ctx) => {
      const auth = req.headers.authorization;
      if (!auth?.startsWith("Bearer ")) return fail(res, 401, "Malformed Authorization header.");
      if (!isMarker("printful", req.method, req.pathname, "authorization", auth)) return fail(res, 401, "The access token provided is invalid.");
      const state = ctx.getState();
      const store = storeOf(ctx.namespace);
      const { pathname: path, method, query } = req;
      const paging = () => {
        const offset = Number(query.offset ?? 0);
        const limit = Number(query.limit ?? 20);
        return Number.isInteger(offset) && offset >= 0 && Number.isInteger(limit) && limit >= 1 && limit <= 100 ? { offset, limit } : undefined;
      };
      const findOrder = (id: string) => state.orders.find((o) => id.startsWith("@") ? o.external_id === id.slice(1) : o.id === Number(id));
      if (path === "/store/products" && method === "GET") {
        const page = paging();
        if (!page) return fail(res, 400, "Invalid paging parameters");
        const term = query.search?.toLowerCase();
        const list = PRODUCTS.filter((p) => !term || p.name.toLowerCase().includes(term))
          .filter(() => query.status === undefined || ["all", "synced"].includes(query.status))
          .map((p) => ({ ...p, variants: VARIANTS.filter((v) => v.product === p.id).length, synced: VARIANTS.filter((v) => v.product === p.id).length, is_ignored: false }));
        return ok(res, list.slice(page.offset, page.offset + page.limit), { paging: { total: list.length, offset: page.offset, limit: page.limit } });
      }
      const product = /^\/store\/products\/(@?[\w-]+)$/.exec(path);
      if (product && method === "GET") {
        const id = product[1] ?? "";
        const found = PRODUCTS.find((p) => id.startsWith("@") ? p.external_id === id.slice(1) : p.id === Number(id));
        if (!found) return fail(res, 404, "Could not find sync product");
        const variants = VARIANTS.filter((v) => v.product === found.id);
        return ok(res, {
          sync_product: { ...found, variants: variants.length, synced: variants.length, is_ignored: false },
          sync_variants: variants.map((v) => ({ id: v.id, external_id: v.external_id, sync_product_id: v.product, name: v.name, synced: true, variant_id: v.variant_id,
            retail_price: money(v.retail), currency: "USD", is_ignored: false, sku: v.sku, product: { variant_id: v.variant_id, product_id: v.catalog_product, image: found.thumbnail_url, name: v.name },
            files: [], options: [], main_category_id: 24, warehouse_product_variant_id: null, availability_status: "active" })),
        });
      }
      if (path === "/shipping/rates" && method === "POST") {
        const input = body(req);
        const recipient = asRecord(input.recipient);
        const problem = recipient ? (typeof recipient.country_code === "string" ? undefined : "Recipient: Country code is missing") : "Recipient: Recipient is missing";
        if (problem || !recipient) return fail(res, 400, problem ?? "");
        const items = Array.isArray(input.items) ? input.items.map((i) => asRecord(i) ?? {}) : [];
        if (items.length === 0) return fail(res, 400, "Items: Items are missing");
        const bad = items.findIndex((i) => !variantFrom(i));
        if (bad >= 0) return fail(res, 400, `Item ${String(bad)}: Variant not found`);
        return ok(res, rates(recipient, items.reduce((n, i) => n + (asNumber(i.quantity) ?? 1), 0)));
      }
      if (path === "/webhooks") {
        if (method === "GET") return ok(res, state.webhook ?? { url: null, types: [], params: [] });
        if (method === "DELETE") {
          const removed = state.webhook ?? { url: null, types: [], params: [] };
          state.webhook = null;
          return ok(res, removed);
        }
        if (method === "POST") {
          const input = body(req);
          if (typeof input.url !== "string") return fail(res, 400, "Url is missing");
          if (!isLoopbackUrl(input.url)) return fail(res, 400, "Webhook URL must be a loopback http(s) URL in the emulator");
          const types = Array.isArray(input.types) ? input.types.filter((t): t is string => typeof t === "string") : [];
          const unknown = types.find((t) => !TYPES.includes(t));
          if (types.length === 0 || unknown) return fail(res, 400, unknown ? `Invalid webhook event type: ${unknown}` : "Types are missing");
          state.webhook = { url: input.url, types, params: Array.isArray(input.params) ? input.params : [] };
          return ok(res, state.webhook);
        }
      }
      if (path === "/orders" && method === "GET") {
        const page = paging();
        if (!page) return fail(res, 400, "Invalid paging parameters");
        const list = state.orders.filter((o) => query.status === undefined || o.status === query.status).toReversed();
        return ok(res, list.slice(page.offset, page.offset + page.limit), { paging: { total: list.length, offset: page.offset, limit: page.limit } });
      }
      if (path === "/orders" && method === "POST") {
        const input = body(req);
        const recipient = asRecord(input.recipient);
        const problem = recipientProblem(recipient);
        if (problem || !recipient) return fail(res, 400, problem ?? "");
        const items = Array.isArray(input.items) ? input.items.map((i) => asRecord(i) ?? {}) : [];
        if (items.length === 0) return fail(res, 400, "Items: Items are missing");
        for (const [index, item] of items.entries()) {
          if (!variantFrom(item)) return fail(res, 400, `Item ${String(index)}: Variant not found`);
          const quantity = item.quantity ?? 1;
          if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1) return fail(res, 400, `Item ${String(index)}: Quantity must be a positive integer`);
        }
        if (typeof input.external_id === "string" && state.orders.some((o) => o.external_id === input.external_id)) return fail(res, 400, `Order with External ID ${input.external_id} already exists`);
        const count = items.reduce((n, i) => n + (asNumber(i.quantity) ?? 1), 0);
        const shippingId = asString(input.shipping) ?? "STANDARD";
        const rate = rates(recipient, count).find((r) => r.id === shippingId);
        if (!rate) return fail(res, 400, `Shipping method ${shippingId} is not available`);
        const id = 90_000_000 + Number.parseInt(digest(`${ctx.namespace}:order:${String(++state.seq)}`, 6), 16) % 9_000_000;
        const lines = items.map((item, index) => {
          const v = variantFrom(item) as Variant;
          return { id: id * 10 + index, external_id: item.external_id ?? null, variant_id: v.variant_id, sync_variant_id: v.id, external_variant_id: v.external_id,
            quantity: item.quantity ?? 1, price: money(v.cost), retail_price: money(asNumber(item.retail_price) ?? v.retail), name: v.name, sku: v.sku,
            product: { variant_id: v.variant_id, product_id: v.catalog_product, image: PRODUCTS.find((p) => p.id === v.product)?.thumbnail_url, name: v.name },
            files: Array.isArray(item.files) ? item.files : [], options: Array.isArray(item.options) ? item.options : [], discontinued: false, out_of_stock: false };
        });
        const subtotal = lines.reduce((n, l) => n + Number(l.price) * Number(l.quantity), 0);
        const retail = lines.reduce((n, l) => n + Number(l.retail_price) * Number(l.quantity), 0);
        const costs = (sub: number) => ({ currency: "USD", subtotal: money(sub), discount: "0.00", shipping: rate.rate, digitization: "0.00", additional_fee: "0.00",
          fulfillment_fee: "0.00", retail_delivery_fee: "0.00", tax: "0.00", vat: "0.00", total: money(sub + Number(rate.rate)) });
        const confirm = query.confirm === "true" || query.confirm === "1" || input.confirm === true;
        const order: Json = {
          id, external_id: input.external_id ?? null, store, status: confirm ? "pending" : "draft", shipping: shippingId, shipping_service_name: rate.name.replace(/ \(.*$/, ""),
          created: unix(), updated: unix(), recipient, items: lines, branding_items: [], incomplete_items: [], is_sample: false, needs_approval: false, not_synced: false,
          has_discontinued_items: false, can_change_hold: false, costs: costs(subtotal), retail_costs: costs(retail), pricing_breakdown: [], shipments: [], gift: input.gift ?? null,
          packing_slip: input.packing_slip ?? null, dashboard_url: `https://www.printful.com/dashboard?order_id=${String(id)}`,
        };
        state.orders.push(order);
        await send(state, ctx.namespace, "order_created", { order });
        return ok(res, order);
      }
      const one = /^\/orders\/(@?[\w-]+)(\/confirm)?$/.exec(path);
      if (one) {
        const order = findOrder(one[1] ?? "");
        if (!order) return fail(res, 404, "Order not found");
        if (method === "GET" && !one[2]) return ok(res, order);
        if (method === "POST" && one[2]) {
          if (order.status !== "draft") return fail(res, 400, "Only draft orders can be confirmed");
          Object.assign(order, { status: "pending", updated: unix() });
          await send(state, ctx.namespace, "order_updated", { order });
          return ok(res, order);
        }
        if (method === "DELETE" && !one[2]) {
          if (!["draft", "pending", "failed", "onhold"].includes(String(order.status))) return fail(res, 400, `Order with status ${String(order.status)} cannot be canceled`);
          Object.assign(order, { status: "canceled", updated: unix() });
          await send(state, ctx.namespace, "order_canceled", { order });
          return ok(res, order);
        }
      }
      return fail(res, 404, "Not found");
    },
  });
}

async function send(state: PrintfulEmulatorState, namespace: string, type: string, data: Json) {
  if (!state.webhook?.types.includes(type)) return;
  await deliver(state.deliveries, type, state.webhook.url, JSON.stringify({ type, created: unix(), retries: 0, store: storeOf(namespace), data }), {});
}
