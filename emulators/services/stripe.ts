import type { ServerResponse } from "node:http";
import { asRecord, escapeHtml, sendJson, sendRedirect, type EmulatorContext, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { idempotencyFingerprint } from "./shared.ts";
import { hmacHex, isLocalHost, isLoopbackUrl, nowSeconds, pageNamespace, postCallback, sendPage, token, withRun, type Obj } from "./callbacks.ts";

interface CheckoutRecord { items: Obj[]; intent: Obj; subscription: Obj }
interface AccountLink { account: string; return_url: string; refresh_url: string; expires_at: number; used: boolean }

export interface StripeEmulatorState {
  seq: number;
  requests: number;
  objects: Record<string, Obj>;
  checkout: Record<string, CheckoutRecord>;
  links: Record<string, AccountLink>;
  idempotency: Record<string, { fingerprint: string; status: number; body: unknown }>;
  deliveries: { event: string; endpoint: string; status: number }[];
}

interface Call {
  readonly state: StripeEmulatorState;
  readonly ns: string;
  readonly fallback: string;
  readonly origin: string;
  readonly p: Obj;
  readonly version: string;
  readonly request: { id: string | null; idempotency_key: string | null };
  readonly events: Obj[];
}

type Item = { price: Obj; quantity: number };

class StripeFailure extends Error {
  readonly status: number;
  readonly body: Obj;
  constructor(status: number, body: Obj) {
    super(String(body.message));
    this.status = status;
    this.body = body;
  }
}

const STRIPE_API_VERSION = "2025-09-30.clover";
const MISSING_KEY = "You did not provide an API key. You need to provide your API key in the Authorization header, using Bearer auth (e.g. 'Authorization: Bearer YOUR_SECRET_KEY'). See https://stripe.com/docs/api#authentication for details, or we can help at https://support.stripe.com/.";
const NO_PAYMENT_METHOD = "This customer has no attached payment source or default payment method. Please consider adding a default payment method. For more information, visit https://stripe.com/docs/billing/subscriptions/payment-methods-setting#payment-method-priority.";
const NO_BALANCE = "You have insufficient available funds in your Stripe account. Try adding funds directly to your available balance by creating Charges using the 4000000000000077 test card. See: https://stripe.com/docs/testing#available-balance";
const listParams = ["limit", "starting_after", "ending_before"];
const zeroDecimal = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"]);
const forbidden = new Set(["__proto__", "constructor", "prototype"]);
const cards: Readonly<Record<string, { brand: string; last4: string; decline?: readonly [string, string, string] }>> = {
  pm_card_visa: { brand: "visa", last4: "4242" },
  pm_card_visa_debit: { brand: "visa", last4: "5556" },
  pm_card_mastercard: { brand: "mastercard", last4: "4444" },
  pm_card_amex: { brand: "amex", last4: "8431" },
  pm_card_chargeDeclined: { brand: "visa", last4: "0002", decline: ["card_declined", "generic_decline", "Your card was declined."] },
  pm_card_chargeDeclinedInsufficientFunds: { brand: "visa", last4: "9995", decline: ["card_declined", "insufficient_funds", "Your card has insufficient funds."] },
  pm_card_chargeDeclinedExpiredCard: { brand: "visa", last4: "0069", decline: ["expired_card", "expired_card", "Your card has expired."] },
  pm_card_chargeCustomerFail: { brand: "visa", last4: "0341", decline: ["card_declined", "generic_decline", "Your card was declined."] },
};
const expandable = new Set(["account", "balance_transaction", "charge", "confirmation_secret", "customer", "default_payment_method", "default_price", "destination", "invoice", "latest_charge",
  "latest_invoice", "payment_intent", "payment_method", "price", "product", "setup_intent", "source_transaction", "subscription", "transfer"]);
const checkoutCards = ["pm_card_visa", "pm_card_mastercard", "pm_card_chargeDeclined", "pm_card_chargeDeclinedInsufficientFunds"];

const docs = (code: string) => `https://stripe.com/docs/error-codes/${code.replaceAll("_", "-")}`;
function invalid(message: string, param?: string, code?: string, status = 400): StripeFailure {
  return new StripeFailure(status, { type: "invalid_request_error", message, ...(code ? { code, doc_url: docs(code) } : {}), ...(param ? { param } : {}) });
}
const absent = (param: string) => invalid(`Missing required param: ${param}.`, param, "parameter_missing");
const missing = (label: string, id: string, param = "id", status = 400) => invalid(`No such ${label}: '${id}'`, param, "resource_missing", status);

const num = (o: Obj, key: string) => Number(o[key] ?? 0);
const str = (o: Obj, key: string) => (typeof o[key] === "string" ? o[key] : "");
const rec = (o: Obj, key: string): Obj => asRecord(o[key]) ?? {};
const arr = (o: Obj, key: string): Obj[] => (Array.isArray(o[key]) ? o[key].map((v) => asRecord(v) ?? {}) : []);
const card = (id: string) => (Object.hasOwn(cards, id) ? cards[id] : undefined);
const money = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(zeroDecimal.has(currency) ? amount : amount / 100);

export function decodeForm(raw: string): Obj {
  const root: Obj = {};
  for (const [key, value] of new URLSearchParams(raw)) {
    const parts = key.split("[").map((part, i) => (i === 0 ? part : part.replace(/\]$/, "")));
    if (parts.some((part) => forbidden.has(part))) continue;
    let node = root;
    for (const [i, part] of parts.entries()) {
      const name = part === "" ? String(Object.keys(node).length) : part;
      if (i === parts.length - 1) node[name] = value;
      else node = node[name] = asRecord(node[name]) ?? {};
    }
  }
  return listify(root) as Obj;
}

function listify(value: unknown, key = ""): unknown {
  const node = asRecord(value);
  if (!node) return value;
  const entries = Object.keys(node).map((k) => [k, listify(node[k], k)] as const);
  return key !== "metadata" && entries.length > 0 && entries.every(([k]) => /^\d+$/.test(k))
    ? [...entries].sort((a, b) => Number(a[0]) - Number(b[0])).map(([, v]) => v)
    : Object.fromEntries(entries);
}

function text(p: Obj, key: string, param = key): string | undefined {
  const value = p[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw invalid(`Invalid string: ${param}`, param);
  return value;
}
function need(p: Obj, key: string, param = key): string {
  const value = text(p, key, param);
  if (!value) throw absent(param);
  return value;
}
function int(p: Obj, key: string, param = key): number | undefined {
  const value = text(p, key, param);
  if (value === undefined || value === "") return undefined;
  if (!/^-?\d+$/.test(value)) throw invalid(`Invalid integer: ${value}`, param);
  return Number(value);
}
function flag(p: Obj, key: string, param = key): boolean | undefined {
  const value = text(p, key, param);
  if (value === undefined) return undefined;
  if (value !== "true" && value !== "false") throw invalid(`Invalid boolean: ${value}`, param);
  return value === "true";
}
function hash(p: Obj, key: string): Obj | undefined {
  const value = p[key];
  if (value === undefined || value === "") return value === "" ? {} : undefined;
  const record = asRecord(value);
  if (!record) throw invalid(`Invalid object`, key);
  return record;
}
function list(p: Obj, key: string): unknown[] | undefined {
  const value = p[key];
  if (value === undefined || value === "") return value === "" ? [] : undefined;
  if (!Array.isArray(value)) throw invalid(`Invalid array`, key);
  return value;
}
function oneOf(p: Obj, key: string, values: readonly string[], param = key): string | undefined {
  const value = text(p, key, param);
  if (value !== undefined && !values.includes(value)) throw invalid(`Invalid ${param}: must be one of ${values.join(", ")}`, param);
  return value;
}
function metadata(p: Obj, current: Obj = {}): Obj {
  const patch = hash(p, "metadata");
  if (!patch) return current;
  if (p.metadata === "") return {};
  for (const [key, value] of Object.entries(patch)) if (typeof value !== "string") throw invalid("Invalid metadata", `metadata[${key}]`);
  return Object.fromEntries(Object.entries({ ...current, ...patch }).filter(([, value]) => value !== ""));
}
function pick(p: Obj, keys: readonly string[]): Obj {
  return Object.fromEntries(keys.flatMap((key) => {
    const value = text(p, key);
    return value === undefined ? [] : [[key, value === "" ? null : value]];
  }));
}
function currencyOf(value: string, param = "currency"): string {
  const currency = value.toLowerCase();
  if (!/^[a-z]{3}$/.test(currency)) throw invalid(`Invalid currency: ${value}. Stripe currently supports these currencies: usd, eur, gbp, cad, aud, jpy and more.`, param);
  return currency;
}
function allow(p: Obj, keys: readonly string[]) {
  for (const key of Object.keys(p)) if (key !== "expand" && !keys.includes(key)) throw invalid(`Received unknown parameter: ${key}`, key, "parameter_unknown");
}
function timestamp(p: Obj, key: string, param = key): number | undefined {
  const value = int(p, key, param);
  if (value !== undefined && value <= nowSeconds()) throw invalid("Invalid timestamp: must be an integer Unix timestamp in the future.", param);
  return value;
}
function automaticTax(p: Obj): boolean | undefined {
  const value = hash(p, "automatic_tax");
  if (!value) return undefined;
  const enabled = flag(value, "enabled", "automatic_tax[enabled]");
  if (enabled === undefined) throw absent("automatic_tax[enabled]");
  return enabled;
}
function saveMethod(p: Obj): string | undefined {
  const settings = hash(p, "payment_settings");
  return settings && oneOf(settings, "save_default_payment_method", ["off", "on_subscription"], "payment_settings[save_default_payment_method]");
}
function address(p: Obj, key: string, param = key): Obj | null | undefined {
  const value = hash(p, key);
  if (!value || p[key] === "") return value && null;
  return Object.fromEntries(["city", "country", "line1", "line2", "postal_code", "state"].map((part) => [part, text(value, part, `${param}[${part}]`) ?? null]));
}
function customerFields(p: Obj): Obj {
  const shipping = hash(p, "shipping");
  if (shipping && p.shipping !== "" && !hash(shipping, "address")) throw absent("shipping[address]");
  return Object.fromEntries(Object.entries({
    address: address(p, "address"),
    shipping: shipping && (p.shipping === "" ? null : {
      address: address(shipping, "address", "shipping[address]"), name: need(shipping, "name", "shipping[name]"), phone: text(shipping, "phone", "shipping[phone]") ?? null,
    }),
    tax_exempt: oneOf(p, "tax_exempt", ["none", "exempt", "reverse"]),
    preferred_locales: list(p, "preferred_locales")?.map((locale, i) => {
      if (typeof locale !== "string") throw invalid("Invalid string", `preferred_locales[${String(i)}]`);
      return locale;
    }),
  }).filter(([, value]) => value !== undefined));
}
function loopback(p: Obj, key: string, required: boolean): string | undefined {
  const value = required ? need(p, key) : text(p, key);
  if (value && !isLoopbackUrl(value)) throw invalid(`Not a valid URL: the emulator only accepts loopback URLs (http://127.0.0.1, http://localhost or http://[::1]) for ${key}`, key, "url_invalid");
  return value || undefined;
}

function newId(c: Call, prefix: string, length = 24): string {
  c.state.seq += 1;
  return `${prefix}_${token(`${c.ns}:${prefix}:${String(c.state.seq)}`, length)}`;
}
const put = (c: Call, object: Obj) => (c.state.objects[str(object, "id")] = object);
function find(c: Call, type: string, id: string, status = 404, param = "id"): Obj {
  const object = Object.hasOwn(c.state.objects, id) ? c.state.objects[id] : undefined;
  if (!object || object.object !== type || object.deleted === true) throw missing(type, id, param, status);
  return object;
}
const ref = (c: Call, type: string, id: string, param: string) => find(c, type, id, 400, param);

function paymentMethod(id: string): Obj | undefined {
  const details = card(id);
  return details && {
    id, object: "payment_method", allow_redisplay: "unspecified",
    billing_details: { address: null, email: null, name: null, phone: null },
    card: { brand: details.brand, display_brand: details.brand, country: "US", exp_month: 12, exp_year: 2034, funding: "credit", last4: details.last4,
      checks: { address_line1_check: null, address_postal_code_check: null, cvc_check: "pass" } },
    created: 1700000000, customer: null, livemode: false, metadata: {}, type: "card",
  };
}
function methodRef(id: string, param: string): string {
  if (!card(id)) throw invalid(`No such PaymentMethod: '${id}'`, param, "resource_missing");
  return id;
}

function render(c: Call, value: Obj): Obj {
  let out = structuredClone(value);
  for (const raw of list(c.p, "expand") ?? []) {
    if (typeof raw !== "string") throw invalid("Invalid array", "expand");
    const path = raw.split(".");
    if (path.filter((part) => part !== "data").length > 4) throw invalid(`You cannot expand more than 4 levels of a property. Property: ${raw}`, "expand");
    out = expandPath(c, out, path) as Obj;
  }
  return out;
}
function expandPath(c: Call, value: unknown, path: readonly string[]): unknown {
  const node = asRecord(value);
  const [head, ...rest] = path;
  if (!node || head === undefined) return value;
  if (head === "data" && node.object === "list" && Array.isArray(node.data)) return { ...node, data: node.data.map((item) => expandPath(c, item, rest)) };
  if (head === "line_items" && node.object === "checkout.session") return { ...node, line_items: expandPath(c, lineItems(c, str(node, "id")), rest) };
  const field = node[head];
  const nested = asRecord(field);
  if (nested) return { ...node, [head]: expandPath(c, structuredClone(nested), rest) };
  if (!expandable.has(head)) throw invalid(`This property cannot be expanded (${head}).`, "expand");
  const resolved = typeof field === "string" ? (c.state.objects[field] ?? paymentMethod(field)) : field;
  if (!(head in node) || resolved === undefined) throw invalid(`This property cannot be expanded (${head}).`, "expand");
  return { ...node, [head]: expandPath(c, structuredClone(resolved), rest) };
}

function page(c: Call, items: readonly Obj[], url: string, label: string): Obj {
  const limit = int(c.p, "limit") ?? 10;
  if (limit < 1 || limit > 100) throw invalid("Invalid limit: must be between 1 and 100", "limit");
  const after = text(c.p, "starting_after");
  const before = text(c.p, "ending_before");
  const at = (id: string, param: string) => {
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) throw missing(label, id, param);
    return index;
  };
  const start = after ? at(after, "starting_after") + 1 : before ? Math.max(0, at(before, "ending_before") - limit) : 0;
  const end = before && !after ? at(before, "ending_before") : start + limit;
  return { object: "list", data: items.slice(start, end), has_more: before && !after ? start > 0 : end < items.length, url };
}
function listing(c: Call, type: string, url: string, keys: readonly string[], extra: (o: Obj) => boolean = () => true): Obj {
  const items = Object.values(c.state.objects).filter((o) => o.object === type && o.deleted !== true && extra(o) &&
    keys.every((key) => c.p[key] === undefined || o[key] === c.p[key]));
  return page(c, items.reverse(), url, type);
}

function change(c: Call, object: Obj, patch: Obj, type: string): Obj {
  const previous = Object.fromEntries(Object.entries(patch).filter(([key, value]) => JSON.stringify(object[key]) !== JSON.stringify(value)).map(([key]) => [key, structuredClone(object[key] ?? null)]));
  Object.assign(object, patch);
  if (Object.keys(previous).length > 0) emit(c, type, object, previous);
  return object;
}

const signingSecret = (ns: string, endpoint: string) => `whsec_${token(`${ns}:${endpoint}:signing`, 32)}`;
const endpointsFor = (state: StripeEmulatorState, type: string) => Object.values(state.objects).filter((o) =>
  o.object === "webhook_endpoint" && o.deleted !== true && o.status === "enabled" && Array.isArray(o.enabled_events) && o.enabled_events.some((e) => e === "*" || e === type));

function emit(c: Call, type: string, object: Obj, previous?: Obj) {
  c.events.push(put(c, {
    id: newId(c, "evt"), object: "event", api_version: c.version, created: nowSeconds(),
    data: { object: structuredClone(object), ...(previous ? { previous_attributes: previous } : {}) },
    livemode: false, pending_webhooks: endpointsFor(c.state, type).length, request: c.request, type,
  }));
}

async function deliver(state: StripeEmulatorState, ns: string, events: readonly Obj[]) {
  for (const event of events) {
    for (const endpoint of endpointsFor(state, str(event, "type"))) {
      const payload = JSON.stringify(event, null, 2);
      const t = String(nowSeconds());
      const status = await postCallback(str(endpoint, "url"), payload, {
        "stripe-signature": `t=${t},v1=${hmacHex(signingSecret(ns, str(endpoint, "id")), `${t}.${payload}`)}`,
        "user-agent": "Stripe/1.0 (+https://stripe.com/docs/webhooks)",
      });
      state.deliveries.push({ event: str(event, "id"), endpoint: str(endpoint, "id"), status });
      if (status >= 200 && status < 300) event.pending_webhooks = num(event, "pending_webhooks") - 1;
    }
  }
}

function bounds(amount: number, currency: string, param = "amount") {
  if (amount < 1 || (currency === "usd" && amount < 50)) throw invalid(`Amount must be at least ${money(50, "usd")} usd`, param, "amount_too_small");
  if (amount > 99999999) throw invalid(`Amount must be no more than ${money(99999999, currency)}`, param, "amount_too_large");
}

function createCustomer(c: Call, p = c.p): Obj {
  const method = text(p, "payment_method");
  if (method) methodRef(method, "payment_method");
  const settings = hash(p, "invoice_settings") ?? {};
  const fallback = text(settings, "default_payment_method", "invoice_settings[default_payment_method]");
  if (fallback) methodRef(fallback, "invoice_settings[default_payment_method]");
  const id = newId(c, "cus", 14);
  const customer = put(c, {
    id, object: "customer", address: null, balance: 0, created: nowSeconds(), currency: null, default_source: null, delinquent: false,
    description: null, discount: null, email: null, invoice_prefix: token(id, 8, "0123456789ABCDEF"),
    invoice_settings: { custom_fields: null, default_payment_method: fallback ?? null, footer: null, rendering_options: null },
    livemode: false, metadata: metadata(p), name: null, next_invoice_sequence: 1, phone: null, preferred_locales: [], shipping: null,
    tax_exempt: "none", test_clock: null, ...pick(p, ["description", "email", "name", "phone"]), ...customerFields(p),
  });
  emit(c, "customer.created", customer);
  return customer;
}
function updateCustomer(c: Call, id: string): Obj {
  const customer = find(c, "customer", id);
  const settings = hash(c.p, "invoice_settings");
  const fallback = settings && text(settings, "default_payment_method", "invoice_settings[default_payment_method]");
  if (fallback) methodRef(fallback, "invoice_settings[default_payment_method]");
  return change(c, customer, {
    ...pick(c.p, ["description", "email", "name", "phone"]), ...customerFields(c.p), metadata: metadata(c.p, rec(customer, "metadata")),
    ...(fallback !== undefined ? { invoice_settings: { ...rec(customer, "invoice_settings"), default_payment_method: fallback || null } } : {}),
  }, "customer.updated");
}
function deleteCustomer(c: Call, id: string): Obj {
  const customer = find(c, "customer", id);
  const gone = put(c, { id, object: "customer", deleted: true });
  emit(c, "customer.deleted", customer);
  return gone;
}

function newProduct(c: Call, p: Obj, param = ""): Obj {
  const name = need(p, "name", `${param}name`);
  const custom = text(p, "id");
  if (custom && Object.hasOwn(c.state.objects, custom)) throw invalid("Product already exists.", "id", "resource_already_exists");
  const now = nowSeconds();
  const images = list(p, "images") ?? [];
  const product = put(c, {
    id: custom ?? newId(c, "prod", 14), object: "product", active: flag(p, "active") ?? true, created: now, default_price: null, description: null,
    images, livemode: false, marketing_features: [], metadata: metadata(p), name, package_dimensions: null, shippable: null,
    statement_descriptor: null, tax_code: null, type: "service", unit_label: null, updated: now, url: null,
    ...pick(p, ["description", "statement_descriptor", "unit_label", "url", "tax_code"]),
  });
  emit(c, "product.created", product);
  return product;
}
function createProduct(c: Call): Obj {
  const product = newProduct(c, c.p);
  const priceData = hash(c.p, "default_price_data");
  if (priceData) product.default_price = str(newPrice(c, { ...priceData, product: str(product, "id") }, "default_price_data["), "id");
  return product;
}
function updateProduct(c: Call, id: string): Obj {
  const product = find(c, "product", id);
  const price = text(c.p, "default_price");
  if (price) ref(c, "price", price, "default_price");
  return change(c, product, {
    ...pick(c.p, ["name", "description", "statement_descriptor", "unit_label", "url", "default_price"]),
    ...(flag(c.p, "active") !== undefined ? { active: flag(c.p, "active") } : {}),
    metadata: metadata(c.p, rec(product, "metadata")), updated: nowSeconds(),
  }, "product.updated");
}

function newPrice(c: Call, p: Obj, param = "", inline = false): Obj {
  const name = (key: string) => (param ? `${param}${key}]` : key);
  const currency = currencyOf(need(p, "currency", name("currency")), name("currency"));
  const productData = hash(p, "product_data");
  const productId = text(p, "product", name("product"));
  const product = productId ? ref(c, "product", productId, name("product")) : productData ? newProduct(c, productData, `${name("product_data")}[`) : undefined;
  if (!product) throw absent(name("product"));
  const unit = int(p, "unit_amount", name("unit_amount"));
  if (unit === undefined) throw absent(name("unit_amount"));
  if (unit < 0) throw invalid("Invalid non-negative integer", name("unit_amount"));
  const recurring = hash(p, "recurring");
  const interval = recurring && oneOf(recurring, "interval", ["day", "week", "month", "year"], `${name("recurring")}[interval]`);
  if (recurring && !interval) throw absent(`${name("recurring")}[interval]`);
  const count = (recurring && int(recurring, "interval_count", `${name("recurring")}[interval_count]`)) ?? 1;
  if (count < 1) throw invalid("Invalid positive integer", `${name("recurring")}[interval_count]`);
  const lookup = text(p, "lookup_key");
  const holder = lookup ? Object.values(c.state.objects).find((o) => o.object === "price" && o.lookup_key === lookup) : undefined;
  if (holder && flag(p, "transfer_lookup_key") !== true) throw invalid(`A price (\`${str(holder, "id")}\`) already uses that lookup key.`, "lookup_key");
  if (holder) holder.lookup_key = null;
  const price = put(c, {
    id: newId(c, "price"), object: "price", active: inline ? false : (flag(p, "active") ?? true), billing_scheme: "per_unit", created: nowSeconds(), currency,
    custom_unit_amount: null, livemode: false, lookup_key: lookup ?? null, metadata: metadata(p), nickname: text(p, "nickname") ?? null,
    product: str(product, "id"), recurring: interval ? { interval, interval_count: count, meter: null, trial_period_days: null, usage_type: "licensed" } : null,
    tax_behavior: "unspecified", tiers_mode: null, transform_quantity: null, type: interval ? "recurring" : "one_time", unit_amount: unit, unit_amount_decimal: String(unit),
  });
  emit(c, "price.created", price);
  return price;
}
function updatePrice(c: Call, id: string): Obj {
  const price = find(c, "price", id);
  const lookup = text(c.p, "lookup_key");
  const holder = lookup ? Object.values(c.state.objects).find((o) => o.object === "price" && o.lookup_key === lookup && o.id !== id) : undefined;
  if (holder && flag(c.p, "transfer_lookup_key") !== true) throw invalid(`A price (\`${str(holder, "id")}\`) already uses that lookup key.`, "lookup_key");
  if (holder) holder.lookup_key = null;
  return change(c, price, {
    ...pick(c.p, ["nickname", "lookup_key"]), ...(flag(c.p, "active") !== undefined ? { active: flag(c.p, "active") } : {}),
    metadata: metadata(c.p, rec(price, "metadata")),
  }, "price.updated");
}

function newIntent(c: Call, fields: Obj): Obj {
  const id = newId(c, "pi");
  return put(c, {
    id, object: "payment_intent", amount: 0, amount_capturable: 0, amount_received: 0, application_fee_amount: null, automatic_payment_methods: null,
    canceled_at: null, cancellation_reason: null, capture_method: "automatic", client_secret: `${id}_secret_${token(`${c.ns}:${id}`, 25)}`,
    confirmation_method: "automatic", created: nowSeconds(), currency: "usd", customer: null, description: null, last_payment_error: null, latest_charge: null,
    livemode: false, metadata: {}, next_action: null, on_behalf_of: null, payment_method: null, payment_method_options: {}, payment_method_types: ["card"],
    receipt_email: null, setup_future_usage: null, shipping: null, statement_descriptor: null, status: "requires_payment_method", transfer_data: null,
    transfer_group: null, ...fields,
  });
}

function attempt(c: Call, intent: Obj, method: string): Obj | undefined {
  const details = card(method);
  const amount = num(intent, "amount");
  const currency = str(intent, "currency");
  const chargeId = newId(c, "ch");
  const decline = details?.decline;
  const failure = decline && { charge: chargeId, code: decline[0], decline_code: decline[1], doc_url: docs(decline[0]), message: decline[2], payment_method: paymentMethod(method), type: "card_error" };
  const transfer = rec(intent, "transfer_data");
  const charge = put(c, {
    id: chargeId, object: "charge", amount, amount_captured: failure ? 0 : amount, amount_refunded: 0, application_fee_amount: intent.application_fee_amount ?? null,
    balance_transaction: null, billing_details: { address: null, email: null, name: null, phone: null }, captured: !failure, created: nowSeconds(), currency,
    customer: intent.customer ?? null, description: intent.description ?? null, failure_code: failure ? decline[0] : null, failure_message: failure ? decline[2] : null,
    livemode: false, metadata: structuredClone(intent.metadata ?? {}),
    outcome: { network_status: failure ? "declined_by_network" : "approved_by_network", reason: failure ? decline[1] : null, risk_level: "normal", risk_score: 20,
      seller_message: failure ? "The bank did not return any further details with this decline." : "Payment complete.", type: failure ? "issuer_declined" : "authorized" },
    paid: !failure, payment_intent: intent.id, payment_method: method, payment_method_details: { type: "card", card: { brand: details?.brand, last4: details?.last4 } },
    receipt_email: intent.receipt_email ?? null, refunded: false, status: failure ? "failed" : "succeeded", transfer: null,
    transfer_data: intent.transfer_data ?? null, transfer_group: intent.transfer_group ?? null,
  });
  Object.assign(intent, { payment_method: method, latest_charge: chargeId, status: failure ? "requires_payment_method" : "succeeded", amount_received: failure ? 0 : amount, last_payment_error: failure ?? null });
  if (failure) {
    emit(c, "payment_intent.payment_failed", intent);
    return failure;
  }
  if (transfer.destination) {
    charge.transfer = str(newTransfer(c, { amount: transfer.amount ?? amount - num(intent, "application_fee_amount"), currency, destination: transfer.destination, source_transaction: chargeId, transfer_group: intent.transfer_group ?? null }), "id");
  }
  emit(c, "charge.succeeded", charge);
  emit(c, "payment_intent.succeeded", intent);
  return undefined;
}

function createIntent(c: Call): Obj {
  const amount = int(c.p, "amount");
  if (amount === undefined) throw absent("amount");
  const currency = currencyOf(need(c.p, "currency"));
  bounds(amount, currency);
  const customer = text(c.p, "customer");
  if (customer) ref(c, "customer", customer, "customer");
  const method = text(c.p, "payment_method");
  if (method) methodRef(method, "payment_method");
  const transfer = hash(c.p, "transfer_data");
  const destination = transfer && need(transfer, "destination", "transfer_data[destination]");
  if (destination) ref(c, "account", destination, "transfer_data[destination]");
  const fee = int(c.p, "application_fee_amount");
  const automatic = hash(c.p, "automatic_payment_methods");
  const intent = newIntent(c, {
    amount, currency, customer: customer ?? null, metadata: metadata(c.p), payment_method: method ?? null,
    status: method ? "requires_confirmation" : "requires_payment_method", application_fee_amount: fee ?? null,
    capture_method: oneOf(c.p, "capture_method", ["automatic", "automatic_async"]) ?? "automatic",
    automatic_payment_methods: automatic ? { allow_redirects: text(automatic, "allow_redirects") ?? "always", enabled: flag(automatic, "enabled") ?? true } : null,
    payment_method_types: list(c.p, "payment_method_types") ?? ["card"], setup_future_usage: oneOf(c.p, "setup_future_usage", ["on_session", "off_session"]) ?? null,
    transfer_data: destination ? { destination, ...(transfer && int(transfer, "amount", "transfer_data[amount]") !== undefined ? { amount: int(transfer, "amount") } : {}) } : null,
    ...pick(c.p, ["description", "receipt_email", "transfer_group", "statement_descriptor"]),
  });
  emit(c, "payment_intent.created", intent);
  return flag(c.p, "confirm") ? confirmIntent(c, intent) : intent;
}
function confirmIntent(c: Call, intent: Obj): Obj {
  const status = str(intent, "status");
  if (status !== "requires_payment_method" && status !== "requires_confirmation") {
    throw invalid(`You cannot confirm this PaymentIntent because it has a status of ${status}.`, undefined, "payment_intent_unexpected_state");
  }
  const method = text(c.p, "payment_method") ?? (str(intent, "payment_method") || undefined);
  if (!method) throw invalid("You cannot confirm this PaymentIntent because it's missing a payment method. You can either update the PaymentIntent with a payment method and then confirm it again, or confirm it again directly with a payment method or ConfirmationToken.", undefined, "payment_intent_unexpected_state");
  methodRef(method, "payment_method");
  Object.assign(intent, pick(c.p, ["receipt_email"]));
  const failure = attempt(c, intent, method);
  if (failure) throw new StripeFailure(402, { ...failure, payment_intent: structuredClone(intent) });
  return intent;
}
function updateIntent(c: Call, id: string): Obj {
  const intent = find(c, "payment_intent", id);
  const status = str(intent, "status");
  if (status === "succeeded" || status === "canceled") throw invalid(`You cannot update this PaymentIntent because it has a status of ${status}.`, undefined, "payment_intent_unexpected_state");
  const amount = int(c.p, "amount");
  if (amount !== undefined) bounds(amount, str(intent, "currency"));
  const method = text(c.p, "payment_method");
  if (method) methodRef(method, "payment_method");
  const customer = text(c.p, "customer");
  if (customer) ref(c, "customer", customer, "customer");
  return change(c, intent, {
    ...(amount !== undefined ? { amount } : {}), ...(method ? { payment_method: method, status: "requires_confirmation" } : {}),
    ...pick(c.p, ["customer", "description", "receipt_email"]), metadata: metadata(c.p, rec(intent, "metadata")),
  }, "payment_intent.updated");
}
function cancelIntent(c: Call, id: string): Obj {
  const intent = find(c, "payment_intent", id);
  const status = str(intent, "status");
  if (status === "succeeded" || status === "canceled") {
    throw invalid(`You cannot cancel this PaymentIntent because it has a status of ${status}. Only a PaymentIntent with one of the following statuses may be canceled: requires_payment_method, requires_capture, requires_confirmation, requires_action, processing.`, undefined, "payment_intent_unexpected_state");
  }
  Object.assign(intent, { status: "canceled", canceled_at: nowSeconds(), cancellation_reason: oneOf(c.p, "cancellation_reason", ["duplicate", "fraudulent", "requested_by_customer", "abandoned"]) ?? null });
  emit(c, "payment_intent.canceled", intent);
  return intent;
}

function createRefund(c: Call): Obj {
  const intentId = text(c.p, "payment_intent");
  const chargeId = text(c.p, "charge");
  if (!intentId && !chargeId) throw invalid("One of the following params should be provided for this request: payment_intent or charge.", undefined, "parameter_missing");
  const intent = intentId ? ref(c, "payment_intent", intentId, "payment_intent") : undefined;
  if (intent && (intent.status !== "succeeded" || !intent.latest_charge)) throw invalid(`This PaymentIntent (${str(intent, "id")}) does not have a successful charge to refund.`, "payment_intent");
  const charge = ref(c, "charge", chargeId ?? str(intent ?? {}, "latest_charge"), "charge");
  const remaining = num(charge, "amount") - num(charge, "amount_refunded");
  if (remaining <= 0) throw invalid(`Charge ${str(charge, "id")} has already been refunded.`, undefined, "charge_already_refunded");
  const amount = int(c.p, "amount") ?? remaining;
  if (amount < 1) throw invalid("Invalid positive integer", "amount");
  if (amount > remaining) throw invalid(`Refund amount (${money(amount, str(charge, "currency"))}) is greater than unrefunded amount on charge (${money(remaining, str(charge, "currency"))})`, "amount", "amount_too_large");
  const refund = put(c, {
    id: newId(c, "re"), object: "refund", amount, balance_transaction: null, charge: charge.id, created: nowSeconds(), currency: charge.currency,
    destination_details: { type: "card", card: { type: "refund" } }, metadata: metadata(c.p), payment_intent: charge.payment_intent,
    reason: oneOf(c.p, "reason", ["duplicate", "fraudulent", "requested_by_customer"]) ?? null, receipt_number: null, source_transfer_reversal: null,
    status: "succeeded", transfer_reversal: null,
  });
  Object.assign(charge, { amount_refunded: num(charge, "amount_refunded") + amount, refunded: num(charge, "amount_refunded") + amount === num(charge, "amount") });
  emit(c, "refund.created", refund);
  emit(c, "charge.refunded", charge);
  return refund;
}

function balances(c: Call): Map<string, number> {
  const totals = new Map<string, number>();
  for (const o of Object.values(c.state.objects)) {
    const delta = o.object === "charge" && o.status === "succeeded" ? num(o, "amount") - num(o, "amount_refunded") : o.object === "transfer" ? -num(o, "amount") : 0;
    if (delta !== 0) totals.set(str(o, "currency"), (totals.get(str(o, "currency")) ?? 0) + delta);
  }
  return totals;
}
function balance(c: Call): Obj {
  const totals = [...balances(c)].map(([currency, amount]) => ({ amount, currency, source_types: { card: amount } }));
  return { object: "balance", available: totals.length ? totals : [{ amount: 0, currency: "usd", source_types: { card: 0 } }], connect_reserved: [{ amount: 0, currency: "usd" }],
    livemode: false, pending: [{ amount: 0, currency: "usd", source_types: { card: 0 } }] };
}

function newTransfer(c: Call, fields: Obj): Obj {
  const id = newId(c, "tr");
  const transfer = put(c, {
    id, object: "transfer", amount: 0, amount_reversed: 0, balance_transaction: null, created: nowSeconds(), currency: "usd", description: null,
    destination: null, destination_payment: newId(c, "py"), livemode: false, metadata: {}, reversals: { object: "list", data: [], has_more: false, total_count: 0, url: `/v1/transfers/${id}/reversals` },
    reversed: false, source_transaction: null, source_type: "card", transfer_group: null, ...fields,
  });
  emit(c, "transfer.created", transfer);
  return transfer;
}
function createTransfer(c: Call): Obj {
  const amount = int(c.p, "amount");
  if (amount === undefined) throw absent("amount");
  if (amount < 1) throw invalid("Invalid positive integer", "amount");
  const currency = currencyOf(need(c.p, "currency"));
  const account = ref(c, "account", need(c.p, "destination"), "destination");
  const capabilities = rec(account, "capabilities");
  if (!["transfers", "crypto_transfers", "legacy_payments"].some((name) => capabilities[name] === "active")) {
    throw invalid("Your destination account needs to have at least one of the following capabilities enabled: transfers, crypto_transfers, legacy_payments", "destination", "insufficient_capabilities_for_transfer");
  }
  const source = text(c.p, "source_transaction");
  if (source) ref(c, "charge", source, "source_transaction");
  else if ((balances(c).get(currency) ?? 0) < amount) throw invalid(NO_BALANCE, undefined, "balance_insufficient");
  return newTransfer(c, { amount, currency, destination: account.id, metadata: metadata(c.p), source_transaction: source ?? null, ...pick(c.p, ["description", "transfer_group"]) });
}

function createAccount(c: Call): Obj {
  const type = oneOf(c.p, "type", ["standard", "express", "custom"]);
  const controller = hash(c.p, "controller");
  if (!type && !controller) throw absent("type");
  const requested = Object.keys(hash(c.p, "capabilities") ?? {});
  const capabilities = Object.fromEntries((requested.length ? requested : ["card_payments", "transfers"]).map((name) => [name, "inactive"]));
  const due = ["business_type", "external_account", "tos_acceptance.date", "tos_acceptance.ip"];
  const id = newId(c, "acct", 16);
  const profile = hash(c.p, "business_profile") ?? {};
  return put(c, {
    id, object: "account", business_profile: { mcc: null, name: text(profile, "name") ?? null, product_description: null, support_email: null, url: text(profile, "url") ?? null },
    business_type: oneOf(c.p, "business_type", ["individual", "company", "non_profit", "government_entity"]) ?? null, capabilities, charges_enabled: false,
    controller: { is_controller: true, type: "application" }, country: (text(c.p, "country") ?? "US").toUpperCase(), created: nowSeconds(),
    default_currency: text(c.p, "default_currency") ?? "usd", details_submitted: false, email: text(c.p, "email") ?? null,
    external_accounts: { object: "list", data: [], has_more: false, total_count: 0, url: `/v1/accounts/${id}/external_accounts` },
    livemode: false, metadata: metadata(c.p), payouts_enabled: false,
    requirements: { alternatives: [], current_deadline: null, currently_due: due, disabled_reason: "requirements.past_due", errors: [], eventually_due: due, past_due: due, pending_verification: [] },
    tos_acceptance: { date: null }, type: type ?? "none",
  });
}
function updateAccount(c: Call, id: string): Obj {
  const account = find(c, "account", id);
  const added = Object.keys(hash(c.p, "capabilities") ?? {}).filter((name) => !(name in rec(account, "capabilities")));
  return change(c, account, {
    ...pick(c.p, ["email"]), metadata: metadata(c.p, rec(account, "metadata")),
    capabilities: { ...rec(account, "capabilities"), ...Object.fromEntries(added.map((name) => [name, account.details_submitted === true ? "active" : "inactive"])) },
  }, "account.updated");
}
function createAccountLink(c: Call): Obj {
  const account = ref(c, "account", need(c.p, "account"), "account");
  const refresh = loopback(c.p, "refresh_url", true) ?? "";
  const back = loopback(c.p, "return_url", true) ?? "";
  oneOf(c.p, "type", ["account_onboarding", "account_update"]);
  need(c.p, "type");
  const created = nowSeconds();
  const key = token(`${c.ns}:link:${String((c.state.seq += 1))}`, 32);
  c.state.links[key] = { account: str(account, "id"), return_url: back, refresh_url: refresh, expires_at: created + 300, used: false };
  return { object: "account_link", created, expires_at: created + 300, url: c.origin + withRun(`/connect/onboarding/${key}`, c.ns, c.fallback) };
}

function createWebhookEndpoint(c: Call): Obj {
  const url = loopback(c.p, "url", true);
  const events = list(c.p, "enabled_events");
  if (!events?.length) throw absent("enabled_events");
  events.forEach((event, i) => {
    if (typeof event !== "string" || !/^(?:\*|[a-z_]+(?:\.[a-z_*]+)+)$/.test(event)) throw invalid(`Invalid enabled_events[${String(i)}]: must be a valid event type or *`, `enabled_events[${String(i)}]`);
  });
  const endpoint = put(c, {
    id: newId(c, "we"), object: "webhook_endpoint", api_version: text(c.p, "api_version") ?? null, application: null, created: nowSeconds(), description: text(c.p, "description") ?? null,
    enabled_events: events, livemode: false, metadata: metadata(c.p), status: "enabled", url,
  });
  return { ...endpoint, secret: signingSecret(c.ns, str(endpoint, "id")) };
}
function updateWebhookEndpoint(c: Call, id: string): Obj {
  const endpoint = find(c, "webhook_endpoint", id);
  const url = loopback(c.p, "url", false);
  const events = list(c.p, "enabled_events");
  const disabled = flag(c.p, "disabled");
  return Object.assign(endpoint, {
    ...(url ? { url } : {}), ...(events?.length ? { enabled_events: events } : {}), ...pick(c.p, ["description"]),
    ...(disabled !== undefined ? { status: disabled ? "disabled" : "enabled" } : {}), metadata: metadata(c.p, rec(endpoint, "metadata")),
  });
}

function lineItems(c: Call, id: string): Obj {
  return { object: "list", data: c.state.checkout[id]?.items ?? [], has_more: false, url: `/v1/checkout/sessions/${id}/line_items` };
}
function readItems(c: Call, raw: unknown[], base: string): Item[] {
  return raw.map((entry, i) => {
    const item = asRecord(entry);
    const param = `${base}[${String(i)}]`;
    if (!item) throw invalid("Invalid object", param);
    const priceId = text(item, "price", `${param}[price]`);
    const data = hash(item, "price_data");
    const price = priceId ? ref(c, "price", priceId, `${param}[price]`) : data ? newPrice(c, data, `${param}[price_data][`, true) : undefined;
    if (!price) throw absent(`${param}[price]`);
    if (priceId && price.active !== true) throw invalid("The price specified is inactive. This field only accepts active prices.", `${param}[price]`);
    const quantity = int(item, "quantity", `${param}[quantity]`) ?? 1;
    if (quantity < 1) throw invalid("Invalid positive integer", `${param}[quantity]`);
    return { price, quantity };
  });
}
const total = (items: readonly Item[]) => items.reduce((sum, item) => sum + num(item.price, "unit_amount") * item.quantity, 0);
const productName = (c: Call, price: Obj) => str(c.state.objects[str(price, "product")] ?? {}, "name");

function createCheckoutSession(c: Call): Obj {
  const mode = oneOf(c.p, "mode", ["payment", "subscription", "setup"]);
  if (!mode) throw absent("mode");
  oneOf(c.p, "ui_mode", ["hosted"]);
  const success = loopback(c.p, "success_url", true);
  const cancel = loopback(c.p, "cancel_url", false);
  const customer = text(c.p, "customer");
  const email = text(c.p, "customer_email");
  if (customer && email) throw invalid("You may only specify one of these parameters: customer, customer_email.", "customer");
  if (customer) ref(c, "customer", customer, "customer");
  const raw = list(c.p, "line_items") ?? [];
  if (mode === "setup" && raw.length) throw invalid("You cannot pass `line_items` in `setup` mode.", "line_items");
  if (mode !== "setup" && !raw.length) throw absent("line_items");
  const items = readItems(c, raw, "line_items");
  const recurring = items.filter((item) => item.price.type === "recurring");
  if (mode === "subscription" && !recurring.length) throw invalid("You must specify at least one recurring price in `subscription` mode when using prices.", "line_items");
  if (mode === "payment" && recurring.length) throw invalid("You specified `payment` mode but passed a recurring price. Either switch to `subscription` mode or use only one-time prices.", "line_items");
  if (new Set(items.map((item) => item.price.currency)).size > 1) throw invalid("All prices on a Checkout Session must use the same currency.", "line_items");
  const created = nowSeconds();
  const expires = int(c.p, "expires_at") ?? created + 86400;
  if (expires < created + 1800 || expires > created + 86400) throw invalid("The `expires_at` timestamp must be between 30 minutes and 24 hours after Checkout Session creation.", "expires_at");
  const amount = total(items);
  const currency = items[0] ? str(items[0].price, "currency") : text(c.p, "currency") ?? null;
  const id = newId(c, "cs_test", 58);
  c.state.checkout[id] = {
    items: items.map((item) => ({
      id: newId(c, "li"), object: "item", amount_discount: 0, amount_subtotal: num(item.price, "unit_amount") * item.quantity, amount_tax: 0,
      amount_total: num(item.price, "unit_amount") * item.quantity, currency: item.price.currency, description: productName(c, item.price), price: structuredClone(item.price), quantity: item.quantity,
    })),
    intent: hash(c.p, "payment_intent_data") ?? {}, subscription: hash(c.p, "subscription_data") ?? {},
  };
  return put(c, {
    id, object: "checkout.session", after_expiration: null, allow_promotion_codes: flag(c.p, "allow_promotion_codes") ?? null, amount_subtotal: amount, amount_total: amount,
    automatic_tax: { enabled: automaticTax(c.p) ?? false, liability: null, status: null }, billing_address_collection: text(c.p, "billing_address_collection") ?? null, cancel_url: cancel ?? null,
    client_reference_id: text(c.p, "client_reference_id") ?? null, client_secret: null, created, currency, customer: customer ?? null,
    customer_creation: mode === "payment" ? (oneOf(c.p, "customer_creation", ["always", "if_required"]) ?? "if_required") : null, customer_details: null, customer_email: email ?? null,
    expires_at: expires, invoice: null, livemode: false, locale: text(c.p, "locale") ?? null, metadata: metadata(c.p), mode, payment_intent: null, payment_link: null,
    payment_method_types: list(c.p, "payment_method_types") ?? ["card"], payment_status: mode === "setup" ? "no_payment_required" : "unpaid", setup_intent: null, status: "open",
    submit_type: text(c.p, "submit_type") ?? null, subscription: null, success_url: success, total_details: { amount_discount: 0, amount_shipping: 0, amount_tax: 0 },
    ui_mode: "hosted", url: c.origin + withRun(`/c/pay/${id}`, c.ns, c.fallback),
  });
}
function expireCheckout(c: Call, session: Obj): Obj {
  if (session.status !== "open") throw invalid(`Only Checkout Sessions with a status of \`open\` can be expired. This Checkout Session has a status of \`${str(session, "status")}\`.`);
  Object.assign(session, { status: "expired", url: null });
  emit(c, "checkout.session.expired", session);
  return session;
}
function retrieveCheckout(c: Call, id: string): Obj {
  const session = find(c, "checkout.session", id);
  if (session.status === "open" && nowSeconds() >= num(session, "expires_at")) expireCheckout(c, session);
  return session;
}
function completeCheckout(c: Call, session: Obj, email: string, method: string): void {
  const record = c.state.checkout[str(session, "id")] ?? { items: [], intent: {}, subscription: {} };
  const mode = str(session, "mode");
  const existing = str(session, "customer");
  const items = record.items.map((line) => ({ price: rec(line, "price"), quantity: num(line, "quantity") }));
  const decline = card(method)?.decline;
  if (mode === "subscription" && decline) throw new StripeFailure(402, { type: "card_error", code: decline[0], decline_code: decline[1], message: decline[2] });
  const customer = existing ? find(c, "customer", existing) : mode === "subscription" || session.customer_creation === "always"
    ? createCustomer(c, { email, invoice_settings: { default_payment_method: method } }) : undefined;
  if (mode === "payment") {
    const transfer = rec(record.intent, "transfer_data");
    const intent = newIntent(c, {
      amount: session.amount_total, currency: session.currency, customer: customer?.id ?? null, description: text(record.intent, "description") ?? null,
      metadata: metadata(record.intent), receipt_email: email, application_fee_amount: int(record.intent, "application_fee_amount") ?? null,
      transfer_data: transfer.destination ? { destination: transfer.destination } : null,
    });
    const failure = attempt(c, intent, method);
    if (failure) throw new StripeFailure(402, failure);
    Object.assign(session, { payment_intent: intent.id, payment_status: "paid" });
  }
  if (mode === "subscription" && customer) {
    const subscription = subscribe(c, customer, items, {
      method, behavior: "error_if_incomplete", trialDays: int(record.subscription, "trial_period_days"), metadata: metadata(record.subscription),
      description: text(record.subscription, "description"),
    });
    Object.assign(session, { subscription: subscription.id, invoice: subscription.latest_invoice, payment_status: "paid" });
  }
  Object.assign(session, {
    status: "complete", url: null, customer: customer?.id ?? null,
    customer_details: { address: null, email, name: customer?.name ?? null, phone: null, tax_exempt: "none", tax_ids: [] },
  });
  emit(c, "checkout.session.completed", session);
}

function addInterval(at: number, recurring: Obj): number {
  const date = new Date(at * 1000);
  const count = num(recurring, "interval_count") || 1;
  const interval = str(recurring, "interval");
  if (interval === "day") date.setUTCDate(date.getUTCDate() + count);
  if (interval === "week") date.setUTCDate(date.getUTCDate() + 7 * count);
  if (interval === "month") date.setUTCMonth(date.getUTCMonth() + count);
  if (interval === "year") date.setUTCFullYear(date.getUTCFullYear() + count);
  return Math.floor(date.getTime() / 1000);
}
const itemsOf = (subscription: Obj) => arr(rec(subscription, "items"), "data");
const defaultMethod = (c: Call, subscription: Obj) =>
  str(subscription, "default_payment_method") || str(rec(find(c, "customer", str(subscription, "customer")), "invoice_settings"), "default_payment_method") || undefined;

function subscriptionItems(c: Call, subscription: string, items: readonly Item[], start: number, end: number): Obj {
  return {
    object: "list", has_more: false, total_count: items.length, url: `/v1/subscription_items?subscription=${subscription}`,
    data: items.map((item) => ({ id: newId(c, "si", 14), object: "subscription_item", created: start, current_period_end: end, current_period_start: start, discounts: [], metadata: {},
      price: structuredClone(item.price), quantity: item.quantity, subscription, tax_rates: [] })),
  };
}

function bill(c: Call, subscription: Obj, reason: string, free: boolean, method = defaultMethod(c, subscription)): Obj {
  const customer = find(c, "customer", str(subscription, "customer"));
  const id = newId(c, "in");
  const [start, end] = [num(subscription, "current_period_start"), num(subscription, "current_period_end")];
  const lines = itemsOf(subscription).map((item) => {
    const price = rec(item, "price");
    const quantity = num(item, "quantity");
    const amount = free ? 0 : num(price, "unit_amount") * quantity;
    const name = productName(c, price);
    return {
      id: newId(c, "il"), object: "line_item", amount, currency: price.currency,
      description: free ? `Trial period for ${name}` : `${String(quantity)} × ${name} (at ${money(num(price, "unit_amount"), str(price, "currency"))} / ${str(rec(price, "recurring"), "interval")})`,
      discount_amounts: [], discountable: true, discounts: [], invoice: id, livemode: false, metadata: {},
      parent: { type: "subscription_item_details", subscription_item_details: { proration: false, subscription: subscription.id, subscription_item: item.id } },
      period: { end, start }, price, pricing: { type: "price_details", price_details: { price: price.id, product: price.product }, unit_amount_decimal: price.unit_amount_decimal },
      proration: false, quantity, subscription: subscription.id, type: "subscription",
    };
  });
  const amount = lines.reduce((sum, line) => sum + line.amount, 0);
  const sequence = num(customer, "next_invoice_sequence") || 1;
  customer.next_invoice_sequence = sequence + 1;
  const now = nowSeconds();
  const invoice = put(c, {
    id, object: "invoice", account_country: "US", account_name: "Emulated Stripe account", amount_due: amount, amount_paid: 0, amount_remaining: amount,
    attempt_count: 0, attempted: false, auto_advance: true, billing_reason: reason, collection_method: "charge_automatically", confirmation_secret: null,
    created: now, currency: subscription.currency, customer: customer.id, customer_email: customer.email ?? null, customer_name: customer.name ?? null,
    default_payment_method: null, description: null, hosted_invoice_url: null, invoice_pdf: null,
    lines: { object: "list", data: lines, has_more: false, total_count: lines.length, url: `/v1/invoices/${id}/lines` },
    livemode: false, metadata: {}, number: `${str(customer, "invoice_prefix")}-${String(sequence).padStart(4, "0")}`, paid: false,
    parent: { quote_details: null, subscription_details: { metadata: subscription.metadata, subscription: subscription.id }, type: "subscription_details" },
    payment_intent: null, period_end: end, period_start: start, status: "open",
    status_transitions: { finalized_at: now, marked_uncollectible_at: null, paid_at: null, voided_at: null }, subscription: subscription.id, subtotal: amount, total: amount,
  });
  subscription.latest_invoice = id;
  emit(c, "invoice.finalized", invoice);
  if (amount === 0) {
    markPaid(c, invoice);
    return invoice;
  }
  const intent = newIntent(c, { amount, currency: subscription.currency, customer: customer.id, description: reason === "subscription_create" ? "Subscription creation" : "Subscription update" });
  Object.assign(invoice, { payment_intent: intent.id, confirmation_secret: { client_secret: intent.client_secret, type: "payment_intent" } });
  if (method) settle(c, invoice, method);
  return invoice;
}
function settle(c: Call, invoice: Obj, method: string): Obj | undefined {
  const intent = find(c, "payment_intent", str(invoice, "payment_intent"));
  Object.assign(invoice, { attempt_count: num(invoice, "attempt_count") + 1, attempted: true });
  const failure = attempt(c, intent, method);
  if (failure) emit(c, "invoice.payment_failed", invoice);
  else markPaid(c, invoice);
  return failure;
}
function markPaid(c: Call, invoice: Obj) {
  Object.assign(invoice, { status: "paid", paid: true, amount_paid: invoice.amount_due, amount_remaining: 0, status_transitions: { ...rec(invoice, "status_transitions"), paid_at: nowSeconds() } });
  emit(c, "invoice.paid", invoice);
  emit(c, "invoice.payment_succeeded", invoice);
}

interface SubscribeOptions {
  method?: string; behavior: string; trialDays?: number; trialEnd?: number; metadata: Obj; description?: string; cancelAtPeriodEnd?: boolean; cancelAt?: number; tax?: boolean; save?: string;
}
function subscribe(c: Call, customer: Obj, items: readonly Item[], o: SubscribeOptions): Obj {
  const first = items[0];
  if (!first) throw absent("items");
  items.forEach((item, i) => {
    if (item.price.type !== "recurring") throw invalid("The price specified is set to `type=one_time` but this field only accepts prices with `type=recurring`.", `items[${String(i)}][price]`);
    if (item.price.currency !== first.price.currency) throw invalid("All prices on a subscription must have the same `currency`.", `items[${String(i)}][price]`);
  });
  const created = nowSeconds();
  const trialEnd = o.trialEnd ?? (o.trialDays ? created + o.trialDays * 86400 : undefined);
  const method = o.method ?? (str(rec(customer, "invoice_settings"), "default_payment_method") || undefined);
  const due = !trialEnd && total(items) > 0;
  if (due && !method && o.behavior !== "default_incomplete") throw invalid(NO_PAYMENT_METHOD, undefined, "resource_missing");
  const decline = method ? card(method)?.decline : undefined;
  if (due && decline && o.behavior === "error_if_incomplete") throw new StripeFailure(402, { type: "card_error", code: decline[0], decline_code: decline[1], message: decline[2], doc_url: docs(decline[0]) });
  const id = newId(c, "sub");
  const end = trialEnd ?? addInterval(created, rec(first.price, "recurring"));
  const subscription = put(c, {
    id, object: "subscription", application: null, application_fee_percent: null, automatic_tax: { enabled: o.tax ?? false, liability: null }, billing_cycle_anchor: trialEnd ?? created,
    cancel_at: o.cancelAt ?? (o.cancelAtPeriodEnd ? end : null), cancel_at_period_end: o.cancelAt === undefined && (o.cancelAtPeriodEnd ?? false), canceled_at: null,
    cancellation_details: { comment: null, feedback: null, reason: null }, collection_method: "charge_automatically", created, currency: first.price.currency,
    current_period_end: end, current_period_start: created, customer: customer.id, days_until_due: null, default_payment_method: o.method ?? null, description: o.description ?? null,
    discounts: [], ended_at: null, items: subscriptionItems(c, id, items, created, end), latest_invoice: null, livemode: false, metadata: o.metadata, pause_collection: null,
    payment_settings: { payment_method_options: null, payment_method_types: null, save_default_payment_method: o.save ?? "off" }, pending_update: null,
    start_date: created, status: "incomplete", trial_end: trialEnd ?? null, trial_start: trialEnd ? created : null,
  });
  const invoice = bill(c, subscription, "subscription_create", Boolean(trialEnd), method);
  subscription.status = trialEnd ? "trialing" : invoice.status === "paid" ? "active" : "incomplete";
  emit(c, "customer.subscription.created", subscription);
  return subscription;
}
function createSubscription(c: Call): Obj {
  const customer = ref(c, "customer", need(c.p, "customer"), "customer");
  const method = text(c.p, "default_payment_method");
  if (method) methodRef(method, "default_payment_method");
  const trialEnd = text(c.p, "trial_end");
  if (trialEnd !== undefined && !/^\d+$/.test(trialEnd)) throw invalid(`Invalid integer: ${trialEnd}`, "trial_end");
  if (trialEnd !== undefined && Number(trialEnd) <= nowSeconds()) throw invalid("Invalid timestamp: must be an integer Unix timestamp in the future.", "trial_end");
  return subscribe(c, customer, readItems(c, list(c.p, "items") ?? [], "items"), {
    method, behavior: oneOf(c.p, "payment_behavior", ["allow_incomplete", "default_incomplete", "error_if_incomplete", "pending_if_incomplete"]) ?? "allow_incomplete",
    trialDays: int(c.p, "trial_period_days"), trialEnd: trialEnd === undefined ? undefined : Number(trialEnd), metadata: metadata(c.p),
    description: text(c.p, "description"), cancelAtPeriodEnd: flag(c.p, "cancel_at_period_end"), cancelAt: timestamp(c.p, "cancel_at"), tax: automaticTax(c.p), save: saveMethod(c.p),
  });
}
function nextPeriod(c: Call, subscription: Obj, start: number): Obj {
  const end = addInterval(start, rec(rec(itemsOf(subscription)[0] ?? {}, "price"), "recurring"));
  return {
    current_period_start: start, current_period_end: end,
    items: { ...rec(subscription, "items"), data: itemsOf(subscription).map((item) => ({ ...item, current_period_start: start, current_period_end: end })) },
  };
}
function updateSubscription(c: Call, id: string): Obj {
  const subscription = find(c, "subscription", id);
  const status = str(subscription, "status");
  const ended = status === "canceled" || status === "incomplete_expired";
  if (ended && Object.keys(c.p).some((key) => !["metadata", "description", "cancellation_details", "expand"].includes(key))) {
    throw invalid("A canceled subscription can only update its cancellation_details, description and metadata.");
  }
  const patch: Obj = { ...pick(c.p, ["description"]), metadata: metadata(c.p, rec(subscription, "metadata")) };
  const method = text(c.p, "default_payment_method");
  if (method) patch.default_payment_method = methodRef(method, "default_payment_method");
  const cancel = flag(c.p, "cancel_at_period_end");
  if (cancel !== undefined) Object.assign(patch, { cancel_at_period_end: cancel, cancel_at: cancel ? subscription.current_period_end : null, canceled_at: cancel ? nowSeconds() : null });
  const cancelAt = c.p.cancel_at === "" ? null : timestamp(c.p, "cancel_at");
  if (cancelAt !== undefined) Object.assign(patch, { cancel_at: cancelAt, cancel_at_period_end: false, canceled_at: cancelAt === null ? null : nowSeconds() });
  const tax = automaticTax(c.p);
  if (tax !== undefined) patch.automatic_tax = { ...rec(subscription, "automatic_tax"), enabled: tax };
  const save = saveMethod(c.p);
  if (save) patch.payment_settings = { ...rec(subscription, "payment_settings"), save_default_payment_method: save };
  const pause = hash(c.p, "pause_collection");
  if (pause) {
    const behavior = c.p.pause_collection === "" ? undefined : oneOf(pause, "behavior", ["keep_as_draft", "mark_uncollectible", "void"], "pause_collection[behavior]");
    if (c.p.pause_collection !== "" && !behavior) throw absent("pause_collection[behavior]");
    patch.pause_collection = behavior ? { behavior, resumes_at: timestamp(pause, "resumes_at", "pause_collection[resumes_at]") ?? null } : null;
  }
  const raw = list(c.p, "items");
  if (raw) {
    const current = itemsOf(subscription);
    let next = [...current];
    raw.forEach((entry, i) => {
      const item = asRecord(entry) ?? {};
      const param = `items[${String(i)}]`;
      const itemId = text(item, "id", `${param}[id]`);
      const existing = itemId ? current.find((o) => o.id === itemId) : undefined;
      if (itemId && !existing) throw invalid(`Invalid subscription item: ${itemId} is not part of this subscription.`, `${param}[id]`);
      if (existing && flag(item, "deleted") === true) {
        next = next.filter((o) => o.id !== itemId);
        return;
      }
      const [read] = text(item, "price") || hash(item, "price_data") ? readItems(c, [item], "items") : [];
      if (read && (read.price.type !== "recurring" || read.price.currency !== subscription.currency)) throw invalid("The price specified must be recurring and use the subscription's currency.", `${param}[price]`);
      const quantity = int(item, "quantity", `${param}[quantity]`);
      const updated = { ...(existing ?? { id: newId(c, "si", 14), object: "subscription_item", created: nowSeconds(), current_period_start: subscription.current_period_start,
        current_period_end: subscription.current_period_end, discounts: [], metadata: {}, subscription: id, tax_rates: [] }),
        ...(read ? { price: structuredClone(read.price) } : {}), quantity: quantity ?? (existing ? existing.quantity : 1) };
      if (!updated.price) throw absent(`${param}[price]`);
      next = existing ? next.map((o) => (o.id === itemId ? updated : o)) : [...next, updated];
    });
    if (!next.length) throw invalid("A subscription must have at least one active plan.", "items");
    patch.items = { ...rec(subscription, "items"), data: next, total_count: next.length };
  }
  const trial = text(c.p, "trial_end");
  if (trial !== undefined && status !== "trialing") throw invalid("Only a trialing subscription can change trial_end.", "trial_end");
  if (trial !== undefined && trial !== "now" && (!/^\d+$/.test(trial) || Number(trial) <= nowSeconds())) throw invalid("Invalid timestamp: must be an integer Unix timestamp in the future or `now`.", "trial_end");
  if (trial !== undefined && trial !== "now") Object.assign(patch, { trial_end: Number(trial), current_period_end: Number(trial), cancel_at: subscription.cancel_at_period_end === true ? Number(trial) : subscription.cancel_at });
  const previous = structuredClone(subscription);
  Object.assign(subscription, patch);
  if (trial === "now") {
    const now = nowSeconds();
    Object.assign(subscription, { trial_end: now, billing_cycle_anchor: now }, nextPeriod(c, subscription, now));
    subscription.status = bill(c, subscription, "subscription_cycle", false).status === "paid" ? "active" : "past_due";
  }
  return finishUpdate(c, subscription, previous);
}
function finishUpdate(c: Call, subscription: Obj, before: Obj): Obj {
  const previous = Object.fromEntries(Object.keys(subscription).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(subscription[key])).map((key) => [key, before[key] ?? null]));
  if (Object.keys(previous).length > 0) emit(c, subscription.status === "canceled" ? "customer.subscription.deleted" : "customer.subscription.updated", subscription, previous);
  return subscription;
}
function cancelSubscription(c: Call, id: string): Obj {
  const subscription = find(c, "subscription", id);
  if (subscription.status === "canceled" || subscription.status === "incomplete_expired") throw missing("subscription", id, "id", 404);
  const details = hash(c.p, "cancellation_details") ?? {};
  const before = structuredClone(subscription);
  const now = nowSeconds();
  Object.assign(subscription, {
    status: "canceled", canceled_at: now, ended_at: now, cancel_at: null, cancel_at_period_end: false,
    cancellation_details: { comment: text(details, "comment") ?? null, feedback: text(details, "feedback") ?? null, reason: "cancellation_requested" },
  });
  return finishUpdate(c, subscription, before);
}
function advance(c: Call, subscription: Obj): Obj {
  const before = structuredClone(subscription);
  const status = str(subscription, "status");
  if (status === "canceled" || status === "incomplete_expired") throw invalid(`The subscription has already ended with status ${status}.`);
  const end = num(subscription, "current_period_end");
  if (status === "incomplete") {
    subscription.status = "incomplete_expired";
    const invoice = c.state.objects[str(subscription, "latest_invoice")];
    if (invoice?.status === "open") Object.assign(invoice, { status: "void", status_transitions: { ...rec(invoice, "status_transitions"), voided_at: nowSeconds() } });
  } else if (subscription.cancel_at_period_end === true || (typeof subscription.cancel_at === "number" && subscription.cancel_at <= end)) {
    Object.assign(subscription, { status: "canceled", ended_at: subscription.cancel_at ?? end, cancellation_details: { ...rec(subscription, "cancellation_details"), reason: "cancellation_requested" } });
  } else {
    Object.assign(subscription, nextPeriod(c, subscription, end));
    subscription.status = bill(c, subscription, "subscription_cycle", false).status === "paid" ? "active" : "past_due";
  }
  return finishUpdate(c, subscription, before);
}
function payInvoice(c: Call, id: string): Obj {
  const invoice = find(c, "invoice", id);
  if (invoice.status !== "open") throw invalid(`Invoice ${id} is ${str(invoice, "status")} and cannot be paid.`, undefined, "invoice_not_open");
  const subscription = c.state.objects[str(invoice, "subscription")];
  const given = text(c.p, "payment_method");
  const method = given ? methodRef(given, "payment_method") : subscription ? defaultMethod(c, subscription) : undefined;
  if (!method) throw invalid(NO_PAYMENT_METHOD, undefined, "resource_missing");
  const failure = settle(c, invoice, method);
  if (failure) throw new StripeFailure(402, failure);
  if (subscription && (subscription.status === "incomplete" || subscription.status === "past_due")) {
    const before = structuredClone(subscription);
    subscription.status = "active";
    finishUpdate(c, subscription, before);
  }
  return invoice;
}

function createPortalSession(c: Call): Obj {
  const customer = ref(c, "customer", need(c.p, "customer"), "customer");
  const back = loopback(c.p, "return_url", false);
  const id = newId(c, "bps");
  return put(c, {
    id, object: "billing_portal.session", configuration: `bpc_${token(`${c.ns}:portal`, 24)}`, created: nowSeconds(), customer: customer.id, flow: null,
    livemode: false, locale: text(c.p, "locale") ?? null, on_behalf_of: null, return_url: back ?? null, url: c.origin + withRun(`/p/session/${id}`, c.ns, c.fallback),
  });
}

type Route = readonly [method: string, path: RegExp, params: readonly string[], run: (c: Call, id: string) => Obj];
const ignored = {
  customer: ["balance", "cash_balance", "coupon", "invoice_prefix", "next_invoice_sequence", "promotion_code", "source", "tax", "tax_id_data", "test_clock"],
  checkout: ["adaptive_pricing", "consent_collection", "custom_fields", "custom_text", "customer_update", "discounts", "invoice_creation", "optional_items", "payment_method_collection",
    "payment_method_configuration", "payment_method_options", "phone_number_collection", "saved_payment_method_options", "setup_intent_data", "shipping_address_collection",
    "shipping_options", "tax_id_collection"],
  subscription: ["add_invoice_items", "application_fee_percent", "billing_cycle_anchor", "billing_thresholds", "days_until_due", "default_source", "default_tax_rates", "discounts",
    "off_session", "on_behalf_of", "pending_invoice_item_interval", "transfer_data", "trial_settings"],
  intent: ["confirmation_method", "error_on_requires_action", "mandate_data", "on_behalf_of", "payment_method_configuration", "payment_method_options", "radar_options", "shipping",
    "statement_descriptor_suffix", "use_stripe_sdk"],
};
const customerParams = ["description", "email", "name", "phone", "metadata", "payment_method", "invoice_settings", "address", "shipping", "tax_exempt", "preferred_locales", ...ignored.customer];
const subscriptionParams = ["automatic_tax", "cancel_at", "payment_settings", ...ignored.subscription];
const routes: readonly Route[] = [
  ["POST", /^\/v1\/customers$/, customerParams, (c) => createCustomer(c)],
  ["GET", /^\/v1\/customers$/, [...listParams, "email"], (c) => listing(c, "customer", "/v1/customers", ["email"])],
  ["GET", /^\/v1\/customers\/([^/]+)$/, [], (c, id) => (c.state.objects[id]?.object === "customer" ? (c.state.objects[id] ?? {}) : find(c, "customer", id))],
  ["POST", /^\/v1\/customers\/([^/]+)$/, customerParams.filter((key) => key !== "payment_method"), updateCustomer],
  ["DELETE", /^\/v1\/customers\/([^/]+)$/, [], deleteCustomer],
  ["POST", /^\/v1\/products$/, ["id", "name", "active", "description", "images", "metadata", "url", "default_price_data", "statement_descriptor", "unit_label", "tax_code"], (c) => createProduct(c)],
  ["GET", /^\/v1\/products$/, [...listParams, "active"], (c) => listing(c, "product", "/v1/products", [], (o) => c.p.active === undefined || String(o.active) === c.p.active)],
  ["GET", /^\/v1\/products\/([^/]+)$/, [], (c, id) => find(c, "product", id)],
  ["POST", /^\/v1\/products\/([^/]+)$/, ["name", "active", "description", "metadata", "url", "default_price", "statement_descriptor", "unit_label"], updateProduct],
  ["POST", /^\/v1\/prices$/, ["currency", "product", "product_data", "unit_amount", "recurring", "lookup_key", "transfer_lookup_key", "nickname", "metadata", "active", "tax_behavior"], (c) => newPrice(c, c.p)],
  ["GET", /^\/v1\/prices$/, [...listParams, "active", "product", "type", "currency", "lookup_keys"], (c) => listing(c, "price", "/v1/prices", ["product", "type", "currency"],
    (o) => (c.p.active === undefined || String(o.active) === c.p.active) && (!Array.isArray(c.p.lookup_keys) || c.p.lookup_keys.includes(o.lookup_key)))],
  ["GET", /^\/v1\/prices\/([^/]+)$/, [], (c, id) => find(c, "price", id)],
  ["POST", /^\/v1\/prices\/([^/]+)$/, ["active", "metadata", "nickname", "lookup_key", "transfer_lookup_key"], updatePrice],
  ["POST", /^\/v1\/checkout\/sessions$/, ["mode", "ui_mode", "success_url", "cancel_url", "customer", "customer_email", "customer_creation", "client_reference_id", "line_items",
    "metadata", "expires_at", "payment_method_types", "payment_intent_data", "subscription_data", "allow_promotion_codes", "billing_address_collection", "locale", "submit_type", "currency", "automatic_tax", ...ignored.checkout],
    (c) => createCheckoutSession(c)],
  ["GET", /^\/v1\/checkout\/sessions$/, [...listParams, "customer", "payment_intent", "subscription", "status"], (c) => listing(c, "checkout.session", "/v1/checkout/sessions", ["customer", "payment_intent", "subscription", "status"])],
  ["GET", /^\/v1\/checkout\/sessions\/([^/]+)$/, [], retrieveCheckout],
  ["GET", /^\/v1\/checkout\/sessions\/([^/]+)\/line_items$/, listParams, (c, id) => page(c, arr(lineItems(c, str(retrieveCheckout(c, id), "id")), "data"), `/v1/checkout/sessions/${id}/line_items`, "item")],
  ["POST", /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/, [], (c, id) => expireCheckout(c, retrieveCheckout(c, id))],
  ["POST", /^\/v1\/billing_portal\/sessions$/, ["customer", "return_url", "configuration", "locale", "on_behalf_of"], (c) => createPortalSession(c)],
  ["POST", /^\/v1\/subscriptions$/, ["customer", "items", "default_payment_method", "payment_behavior", "trial_period_days", "trial_end", "cancel_at_period_end", "metadata", "description", "collection_method", "proration_behavior", ...subscriptionParams], (c) => createSubscription(c)],
  ["GET", /^\/v1\/subscriptions$/, [...listParams, "customer", "price", "status"], (c) => {
    const status = oneOf(c.p, "status", ["active", "all", "canceled", "ended", "incomplete", "incomplete_expired", "past_due", "paused", "trialing", "unpaid"]);
    return listing(c, "subscription", "/v1/subscriptions", ["customer"], (o) =>
      (status === "all" || (status === "ended" ? ["canceled", "incomplete_expired"].includes(str(o, "status")) : status ? o.status === status : !["canceled", "incomplete_expired"].includes(str(o, "status")))) &&
      (c.p.price === undefined || itemsOf(o).some((item) => rec(item, "price").id === c.p.price)));
  }],
  ["GET", /^\/v1\/subscriptions\/([^/]+)$/, [], (c, id) => find(c, "subscription", id)],
  ["POST", /^\/v1\/subscriptions\/([^/]+)$/, ["cancel_at_period_end", "metadata", "default_payment_method", "items", "proration_behavior", "trial_end", "description", "cancellation_details", "payment_behavior",
    "pause_collection", "proration_date", ...subscriptionParams], updateSubscription],
  ["DELETE", /^\/v1\/subscriptions\/([^/]+)$/, ["invoice_now", "prorate", "cancellation_details"], cancelSubscription],
  ["GET", /^\/v1\/invoices$/, [...listParams, "customer", "subscription", "status"], (c) => listing(c, "invoice", "/v1/invoices", ["customer", "subscription", "status"])],
  ["GET", /^\/v1\/invoices\/([^/]+)$/, [], (c, id) => find(c, "invoice", id)],
  ["POST", /^\/v1\/invoices\/([^/]+)\/pay$/, ["payment_method", "off_session"], payInvoice],
  ["POST", /^\/v1\/payment_intents$/, ["amount", "currency", "customer", "description", "metadata", "payment_method", "payment_method_types", "automatic_payment_methods", "confirm",
    "receipt_email", "setup_future_usage", "transfer_data", "application_fee_amount", "transfer_group", "statement_descriptor", "capture_method", "off_session", "return_url", ...ignored.intent],
    (c) => createIntent(c)],
  ["GET", /^\/v1\/payment_intents$/, [...listParams, "customer"], (c) => listing(c, "payment_intent", "/v1/payment_intents", ["customer"])],
  ["GET", /^\/v1\/payment_intents\/([^/]+)$/, ["client_secret"], (c, id) => find(c, "payment_intent", id)],
  ["POST", /^\/v1\/payment_intents\/([^/]+)$/, ["amount", "customer", "description", "metadata", "payment_method", "receipt_email"], updateIntent],
  ["POST", /^\/v1\/payment_intents\/([^/]+)\/confirm$/, ["payment_method", "receipt_email", "return_url", "off_session"], (c, id) => confirmIntent(c, find(c, "payment_intent", id))],
  ["POST", /^\/v1\/payment_intents\/([^/]+)\/cancel$/, ["cancellation_reason"], cancelIntent],
  ["GET", /^\/v1\/payment_methods\/([^/]+)$/, [], (c, id) => {
    const method = paymentMethod(id);
    if (!method) throw missing("PaymentMethod", id, "id", 404);
    return method;
  }],
  ["GET", /^\/v1\/charges\/([^/]+)$/, [], (c, id) => find(c, "charge", id)],
  ["POST", /^\/v1\/refunds$/, ["payment_intent", "charge", "amount", "reason", "metadata"], (c) => createRefund(c)],
  ["GET", /^\/v1\/refunds$/, [...listParams, "payment_intent", "charge"], (c) => listing(c, "refund", "/v1/refunds", ["payment_intent", "charge"])],
  ["GET", /^\/v1\/refunds\/([^/]+)$/, [], (c, id) => find(c, "refund", id)],
  ["GET", /^\/v1\/balance$/, [], (c) => balance(c)],
  ["POST", /^\/v1\/accounts$/, ["type", "country", "email", "capabilities", "business_type", "business_profile", "metadata", "controller", "default_currency"], (c) => createAccount(c)],
  ["GET", /^\/v1\/accounts$/, listParams, (c) => listing(c, "account", "/v1/accounts", [])],
  ["GET", /^\/v1\/accounts\/([^/]+)$/, [], (c, id) => find(c, "account", id)],
  ["POST", /^\/v1\/accounts\/([^/]+)$/, ["email", "metadata", "capabilities"], updateAccount],
  ["POST", /^\/v1\/account_links$/, ["account", "refresh_url", "return_url", "type", "collect", "collection_options"], (c) => createAccountLink(c)],
  ["POST", /^\/v1\/transfers$/, ["amount", "currency", "destination", "description", "metadata", "source_transaction", "transfer_group"], (c) => createTransfer(c)],
  ["GET", /^\/v1\/transfers$/, [...listParams, "destination", "transfer_group"], (c) => listing(c, "transfer", "/v1/transfers", ["destination", "transfer_group"])],
  ["GET", /^\/v1\/transfers\/([^/]+)$/, [], (c, id) => find(c, "transfer", id)],
  ["POST", /^\/v1\/webhook_endpoints$/, ["url", "enabled_events", "description", "metadata", "api_version", "connect"], (c) => createWebhookEndpoint(c)],
  ["GET", /^\/v1\/webhook_endpoints$/, listParams, (c) => listing(c, "webhook_endpoint", "/v1/webhook_endpoints", [])],
  ["GET", /^\/v1\/webhook_endpoints\/([^/]+)$/, [], (c, id) => find(c, "webhook_endpoint", id)],
  ["POST", /^\/v1\/webhook_endpoints\/([^/]+)$/, ["url", "enabled_events", "description", "metadata", "disabled"], updateWebhookEndpoint],
  ["DELETE", /^\/v1\/webhook_endpoints\/([^/]+)$/, [], (c, id) => put(c, { id: find(c, "webhook_endpoint", id).id, object: "webhook_endpoint", deleted: true })],
  ["GET", /^\/v1\/events$/, [...listParams, "type", "types", "delivery_success"], (c) => {
    const type = text(c.p, "type");
    const types = list(c.p, "types");
    return listing(c, "event", "/v1/events", [], (o) => (!type || (type.endsWith("*") ? str(o, "type").startsWith(type.slice(0, -1)) : o.type === type)) && (!types || types.includes(o.type)) &&
      (c.p.delivery_success === undefined || (num(o, "pending_webhooks") === 0) === (c.p.delivery_success === "true")));
  }],
  ["GET", /^\/v1\/events\/([^/]+)$/, [], (c, id) => find(c, "event", id)],
];

function route(c: Call, method: string, path: string): Obj {
  for (const [verb, pattern, params, run] of routes) {
    const match = pattern.exec(path);
    if (match && verb === method) {
      allow(c.p, params);
      return run(c, decodeURIComponent(match[1] ?? ""));
    }
  }
  throw invalid(`Unrecognized request URL (${method}: ${path}). Please see https://stripe.com/docs or we can help at https://support.stripe.com/.`, undefined, undefined, 404);
}

function credential(headers: Readonly<Record<string, string>>): string | undefined {
  const header = headers.authorization;
  if (!header) return undefined;
  const basic = /^Basic (.+)$/i.exec(header);
  return basic ? `Bearer ${Buffer.from(basic[1] ?? "", "base64").toString("utf8").replace(/:$/, "")}` : header;
}

function makeCall(ctx: EmulatorContext<StripeEmulatorState>, ns: string, origin: string, p: Obj, request: Call["request"], version = STRIPE_API_VERSION): Call {
  return { state: ctx.getState(ns), ns, fallback: "default", origin, p, version, request, events: [] };
}

function checkoutPage(c: Call, session: Obj, error?: string): string {
  const record = c.state.checkout[str(session, "id")];
  const currency = str(session, "currency") || "usd";
  const recurring = rec(rec(record?.items[0] ?? {}, "price"), "recurring");
  const rows = (record?.items ?? []).map((line) => `<tr><td>${escapeHtml(str(line, "description"))} × ${String(num(line, "quantity"))}</td><td>${escapeHtml(money(num(line, "amount_total"), currency))}</td></tr>`).join("");
  const action = session.mode === "subscription" ? "Subscribe" : session.mode === "setup" ? "Save card" : "Pay";
  const back = str(session, "cancel_url");
  if (session.status !== "open") {
    return `<h1>This Checkout Session is no longer available</h1><p>Status: ${escapeHtml(str(session, "status"))}</p>${back ? `<p><a href="${escapeHtml(back)}">Return to the merchant</a></p>` : ""}`;
  }
  const email = str(session, "customer_email") || str(c.state.objects[str(session, "customer")] ?? {}, "email");
  const options = checkoutCards.map((id, i) => {
    const details = card(id);
    return `<label><input type="radio" name="payment_method" value="${id}"${i === 0 ? " checked" : ""}> ${escapeHtml(details?.brand ?? "")} •••• ${escapeHtml(details?.last4 ?? "")}${details?.decline ? ` (${escapeHtml(details.decline[2])})` : " (succeeds)"}</label>`;
  }).join("");
  return `<h1>${action}</h1><table><tbody>${rows}</tbody><tfoot><tr><th>Total</th><th>${escapeHtml(money(num(session, "amount_total"), currency))}${recurring.interval ? ` per ${escapeHtml(str(recurring, "interval"))}` : ""}</th></tr></tfoot></table>` +
    (error ? `<p role="alert">${escapeHtml(error)}</p>` : "") +
    `<form method="post" action="${escapeHtml(withRun(`/c/pay/${str(session, "id")}`, c.ns, c.fallback))}"><label>Email <input type="email" name="email" required value="${escapeHtml(email)}"${session.customer ? " readonly" : ""}></label>` +
    `<fieldset><legend>Test card</legend>${options}</fieldset><button type="submit">${action}</button></form>` +
    (back ? `<p><a href="${escapeHtml(back)}">Cancel and return</a></p>` : "");
}

function portalPage(c: Call, session: Obj): string {
  const customer = c.state.objects[str(session, "customer")] ?? {};
  const action = escapeHtml(withRun(`/p/session/${str(session, "id")}`, c.ns, c.fallback));
  const subscriptions = Object.values(c.state.objects).filter((o) => o.object === "subscription" && o.customer === customer.id && !["canceled", "incomplete_expired"].includes(str(o, "status")));
  const plans = subscriptions.map((o) => {
    const price = rec(itemsOf(o)[0] ?? {}, "price");
    const ends = new Date(num(o, "current_period_end") * 1000).toISOString().slice(0, 10);
    const control = o.cancel_at_period_end === true
      ? `<button name="action" value="renew">Renew plan</button>` : `<button name="action" value="cancel" class="secondary">Cancel plan</button>`;
    return `<tr><td>${escapeHtml(productName(c, price))}<br>${escapeHtml(money(num(price, "unit_amount"), str(price, "currency")))} per ${escapeHtml(str(rec(price, "recurring"), "interval"))}</td>` +
      `<td>${escapeHtml(str(o, "status"))}<br>${o.cancel_at_period_end === true ? "Cancels" : "Renews"} ${ends}</td>` +
      `<td><form method="post" action="${action}"><input type="hidden" name="subscription" value="${escapeHtml(str(o, "id"))}">${control}</form></td></tr>`;
  }).join("");
  const invoices = Object.values(c.state.objects).filter((o) => o.object === "invoice" && o.customer === customer.id).reverse()
    .map((o) => `<tr><td>${escapeHtml(str(o, "number"))}</td><td>${escapeHtml(money(num(o, "amount_due"), str(o, "currency")))}</td><td>${escapeHtml(str(o, "status"))}</td></tr>`).join("");
  const fallback = str(rec(customer, "invoice_settings"), "default_payment_method");
  const options = checkoutCards.map((id) => `<option value="${id}"${id === fallback ? " selected" : ""}>${escapeHtml(card(id)?.brand ?? "")} •••• ${escapeHtml(card(id)?.last4 ?? "")}</option>`).join("");
  const back = str(session, "return_url");
  return `<h1>Billing</h1><p>${escapeHtml(str(customer, "email") || str(customer, "name"))}</p><h2>Current plans</h2>` +
    (plans ? `<table><tbody>${plans}</tbody></table>` : "<p>No active plans.</p>") +
    `<h2>Payment method</h2><form method="post" action="${action}"><label>Card <select name="payment_method">${options}</select></label><button name="action" value="card">Update payment method</button></form>` +
    `<h2>Invoice history</h2>${invoices ? `<table><tbody>${invoices}</tbody></table>` : "<p>No invoices yet.</p>"}` +
    (back ? `<p><a href="${escapeHtml(back)}">Return</a></p>` : "");
}

async function handlePage(req: ParsedRequest, res: ServerResponse, ctx: EmulatorContext<StripeEmulatorState>): Promise<boolean> {
  const match = /^\/(c\/pay|p\/session|connect\/onboarding)\/([^/]+)$/.exec(req.pathname);
  if (!match || (req.method !== "GET" && req.method !== "POST")) return false;
  const ns = pageNamespace(req);
  const c = makeCall(ctx, ns, `http://${req.headers.host ?? ""}`, {}, { id: null, idempotency_key: null });
  const form = asRecord(req.body) ?? {};
  const id = decodeURIComponent(match[2] ?? "");
  const post = req.method === "POST";
  const finish = async (location: string) => {
    sendRedirect(res, location, {}, 303);
    await deliver(c.state, ns, c.events);
  };
  if (match[1] === "c/pay") {
    const session = c.state.objects[id];
    if (session?.object !== "checkout.session") {
      sendPage(res, 404, "Checkout", "<h1>Something went wrong</h1><p>The page you were looking for could not be found.</p>");
      return true;
    }
    retrieveCheckout(c, id);
    if (post && session.status === "open") {
      const email = typeof form.email === "string" ? form.email.trim() : "";
      const method = typeof form.payment_method === "string" && card(form.payment_method) ? form.payment_method : "";
      try {
        if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new StripeFailure(400, { message: "Enter a valid email address." });
        if (!method) throw new StripeFailure(400, { message: "Choose a test card." });
        completeCheckout(c, session, email, method);
      } catch (cause) {
        if (!(cause instanceof StripeFailure)) throw cause;
        sendPage(res, 402, "Checkout", checkoutPage(c, session, String(cause.body.message)));
        await deliver(c.state, ns, c.events);
        return true;
      }
      await finish(str(session, "success_url").replaceAll("{CHECKOUT_SESSION_ID}", id));
      return true;
    }
    sendPage(res, 200, "Checkout", checkoutPage(c, session));
    await deliver(c.state, ns, c.events);
    return true;
  }
  if (match[1] === "p/session") {
    const session = c.state.objects[id];
    if (session?.object !== "billing_portal.session") {
      sendPage(res, 404, "Billing", "<h1>This session has expired</h1>");
      return true;
    }
    if (post) {
      const subscription = c.state.objects[typeof form.subscription === "string" ? form.subscription : ""];
      if (form.action === "card" && typeof form.payment_method === "string" && card(form.payment_method)) {
        const customer = find(c, "customer", str(session, "customer"));
        change(c, customer, { invoice_settings: { ...rec(customer, "invoice_settings"), default_payment_method: form.payment_method } }, "customer.updated");
      } else if (subscription?.object === "subscription" && subscription.customer === session.customer && (form.action === "cancel" || form.action === "renew")) {
        const cancel = form.action === "cancel";
        change(c, subscription, { cancel_at_period_end: cancel, cancel_at: cancel ? subscription.current_period_end : null, canceled_at: cancel ? nowSeconds() : null,
          cancellation_details: { comment: null, feedback: null, reason: cancel ? "cancellation_requested" : null } }, "customer.subscription.updated");
      } else {
        sendPage(res, 400, "Billing", "<h1>That change is not available</h1>");
        return true;
      }
      await finish(withRun(`/p/session/${id}`, ns, c.fallback));
      return true;
    }
    sendPage(res, 200, "Billing", portalPage(c, session));
    return true;
  }
  const link = Object.hasOwn(c.state.links, id) ? c.state.links[id] : undefined;
  if (!link) {
    sendPage(res, 404, "Onboarding", "<h1>This link is invalid</h1>");
    return true;
  }
  if (link.used || nowSeconds() > link.expires_at) {
    sendRedirect(res, link.refresh_url, {}, 303);
    return true;
  }
  const account = find(c, "account", link.account);
  if (post) {
    link.used = true;
    change(c, account, {
      details_submitted: true, charges_enabled: true, payouts_enabled: true, tos_acceptance: { date: nowSeconds() },
      capabilities: Object.fromEntries(Object.keys(rec(account, "capabilities")).map((name) => [name, "active"])),
      requirements: { ...rec(account, "requirements"), currently_due: [], eventually_due: [], past_due: [], disabled_reason: null },
    }, "account.updated");
    await finish(link.return_url);
    return true;
  }
  sendPage(res, 200, "Onboarding", `<h1>Set up payouts</h1><p>${escapeHtml(str(account, "email") || str(account, "id"))} · ${escapeHtml(str(account, "type"))} account</p>` +
    `<form method="post" action="${escapeHtml(withRun(`/connect/onboarding/${id}`, ns, c.fallback))}"><p>Test mode: submitting fills every requirement with test data.</p><button type="submit">Agree and submit</button></form>`);
  return true;
}

async function handleControl(req: ParsedRequest, res: ServerResponse, ctx: EmulatorContext<StripeEmulatorState>): Promise<boolean> {
  if (req.pathname !== "/__control/advance" || req.method !== "POST") return false;
  const c = makeCall(ctx, req.namespace, `http://${req.headers.host ?? ""}`, {}, { id: null, idempotency_key: null });
  const id = typeof req.params.subscription === "string" ? req.params.subscription : "";
  try {
    const subscription = advance(c, find(c, "subscription", id));
    sendJson(res, 200, { ok: true, subscription });
  } catch (cause) {
    if (!(cause instanceof StripeFailure)) throw cause;
    sendJson(res, cause.status === 404 ? 404 : 409, { ok: false, error: cause.body.message });
  }
  await deliver(c.state, c.ns, c.events);
  return true;
}

export async function createStripeEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<StripeEmulatorState>> {
  return createFixtureServer<StripeEmulatorState>({
    options,
    createInitial: () => ({ seq: 0, requests: 0, objects: {}, checkout: {}, links: {}, idempotency: {}, deliveries: [] }),
    onControl: handleControl,
    onRequest: async (req, res, ctx) => {
      if (!isLocalHost(req, res)) return sendJson(res, 403, { error: { type: "invalid_request_error", message: "The emulator answers loopback requests only." } });
      if (await handlePage(req, res, ctx)) return;
      const state = ctx.getState();
      state.requests += 1;
      const requestId = `req_${token(`${ctx.namespace}:request:${String(state.requests)}`, 14)}`;
      const requested = req.headers["stripe-version"];
      const version = requested ?? STRIPE_API_VERSION;
      const headers = { "request-id": requestId, "stripe-version": version };
      const fail = (status: number, error: Obj) => sendJson(res, status, { error: { ...error, request_log_url: `https://dashboard.stripe.com/test/logs/${requestId}` } }, headers);
      const key = credential(req.headers);
      if (!key) return fail(401, { type: "invalid_request_error", message: MISSING_KEY });
      if (!isMarker("stripe", req.method, req.pathname, "authorization", key)) return fail(401, { type: "invalid_request_error", message: "Invalid API Key provided." });
      if (requested !== undefined && !/^\d{4}-\d{2}-\d{2}(?:\.[a-z]+)?$/.test(requested)) return fail(400, { type: "invalid_request_error", message: `Invalid Stripe API version: ${requested}` });
      const p = { ...decodeForm(req.url.search.slice(1)), ...(req.method === "GET" ? {} : decodeForm(req.rawBody)) };
      const idempotencyKey = req.method === "POST" ? req.headers["idempotency-key"] : undefined;
      const fingerprint = idempotencyFingerprint(`${req.method} ${req.pathname}`, p);
      const replay = idempotencyKey ? state.idempotency[idempotencyKey] : undefined;
      if (idempotencyKey && idempotencyKey.length > 255) return fail(400, { type: "invalid_request_error", message: "Idempotency-Key must be at most 255 characters long." });
      if (replay && replay.fingerprint !== fingerprint) {
        return fail(400, { type: "idempotency_error", message: `Keys for idempotent requests can only be used with the same parameters they were first used with. Try using a key other than '${idempotencyKey ?? ""}' if you meant to execute a different request.` });
      }
      if (replay) return sendJson(res, replay.status, replay.body, { ...headers, "idempotency-key": idempotencyKey ?? "", "idempotent-replayed": "true" });
      const c = makeCall(ctx, ctx.namespace, `http://${req.headers.host ?? ""}`, p, { id: requestId, idempotency_key: idempotencyKey ?? null }, version);
      let [status, body]: [number, unknown] = [200, undefined];
      try {
        body = render(c, route(c, req.method, req.pathname));
      } catch (cause) {
        if (!(cause instanceof StripeFailure)) throw cause;
        [status, body] = [cause.status, { error: { ...cause.body, request_log_url: `https://dashboard.stripe.com/test/logs/${requestId}` } }];
      }
      if (idempotencyKey) state.idempotency[idempotencyKey] = { fingerprint, status, body };
      sendJson(res, status, body, { ...headers, ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) });
      await deliver(state, ctx.namespace, c.events);
    },
  });
}
