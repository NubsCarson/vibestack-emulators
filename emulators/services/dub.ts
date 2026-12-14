import type { ServerResponse } from "node:http";
import { asNumber, asRecord, asString, sendJson, sendRedirect, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { isMarker } from "../data/markers.ts";
import { body, createLoopbackService, deliver, digest, hmac, now, omit, origin, registerHook, type Delivery, type Hook, type Json } from "./commerce.ts";

type Click = Json & { id: string; linkId: string; at: number };
type Conversion = { linkId: string; clickId: string; customerId: string; eventName: string; at: number; amount: number; invoiceId?: string };
export interface DubEmulatorState {
  seq: number;
  links: Json[];
  clicks: Click[];
  leads: Conversion[];
  sales: Conversion[];
  customers: Json[];
  hooks: Hook[];
  deliveries: Delivery[];
}

export const DUB_WEBHOOK_SECRET = "whsec_sim_dub_signing_secret";
const EVENTS = ["link.created", "link.updated", "link.deleted", "link.clicked", "lead.created", "sale.created"];
const DOMAINS = ["dub.sh", "go.example.com"];
const GROUPS = ["count", "timeseries", "countries", "cities", "devices", "browsers", "os", "triggers", "referers", "top_links", "top_urls"];
const INTERVALS = ["24h", "7d", "30d", "90d", "1y", "mtd", "qtd", "ytd", "all"];
const KINDS = ["clicks", "leads", "sales", "composite"];
const BOOLEANS = ["trackConversion", "archived", "proxy", "rewrite", "doIndex", "publicStats"];
const STRINGS = ["externalId", "tenantId", "expiresAt", "expiredUrl", "password", "title", "description", "image", "video", "ios", "android", "comments", "folderId",
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];
const DEFAULTS: Json = Object.fromEntries([...BOOLEANS.map((k) => [k, false]), ...STRINGS.map((k) => [k, null]), ["geo", null]]);

const docs = (code: string) => `https://dub.co/docs/api-reference/errors#${code.replaceAll("_", "-")}`;
const fail = (res: ServerResponse, status: number, code: string, message: string) => sendJson(res, status, { error: { code, message, doc_url: docs(code) } });
const invalid = (res: ServerResponse, path: string, message: string) => fail(res, 422, "unprocessable_entity", `Validation error: ${message} at "${path}"`);
const workspace = (ns: string) => `ws_${digest(`dub:${ns}`, 24)}`;

const web = (value: unknown) => ["http:", "https:"].includes(URL.parse(asString(value) ?? "")?.protocol ?? "");

function linkProblem(input: Json): [string, string] | undefined {
  for (const key of BOOLEANS) if (input[key] !== undefined && typeof input[key] !== "boolean") return [key, "Expected boolean"];
  for (const key of [...STRINGS, "domain", "key", "prefix"]) if (input[key] !== undefined && input[key] !== null && typeof input[key] !== "string") return [key, "Expected string"];
  if (input.geo !== undefined && input.geo !== null && !asRecord(input.geo)) return ["geo", "Expected object"];
  for (const key of ["ios", "android", "expiredUrl"]) if (typeof input[key] === "string" && !web(input[key])) return [key, "Invalid URL"];
  for (const [country, target] of Object.entries(asRecord(input.geo) ?? {})) if (!web(target)) return [`geo.${country}`, "Invalid URL"];
  if (typeof input.key === "string" && !/^[\w\-/.~]{1,190}$/.test(input.key)) return ["key", "Invalid key"];
  if (typeof input.expiresAt === "string" && Number.isNaN(Date.parse(input.expiresAt))) return ["expiresAt", "Invalid datetime"];
  return undefined;
}

function present(link: Json, base: string) {
  const rest = omit(link, ["createdAtMs"]);
  const short = `${base}/${String(link.domain)}/${String(link.key)}`;
  return { ...rest, shortLink: short, qrCode: `${base}/qr?url=${encodeURIComponent(`${short}?qr=1`)}` };
}

function device(ua: string) {
  return {
    device: /iPad|Tablet/.test(ua) ? "Tablet" : /Mobile|Android|iPhone/.test(ua) ? "Mobile" : "Desktop",
    browser: /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Unknown",
    os: /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac OS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Unknown",
  };
}

function windowOf(query: Readonly<Record<string, string>>, at: number): [number, number, "hour" | "day" | "month"] {
  const end = query.end ? Date.parse(query.end) : at;
  const date = new Date(at);
  const [y, m] = [date.getUTCFullYear(), date.getUTCMonth()];
  const starts: Record<string, number> = {
    "24h": at - 86_400_000, "7d": at - 7 * 86_400_000, "30d": at - 30 * 86_400_000, "90d": at - 90 * 86_400_000, "1y": at - 365 * 86_400_000,
    mtd: Date.UTC(y, m, 1), qtd: Date.UTC(y, m - (m % 3), 1), ytd: Date.UTC(y, 0, 1), all: Date.UTC(y - 1, m, 1),
  };
  const start = query.start ? Date.parse(query.start) : starts[query.interval ?? "24h"] ?? at;
  const span = end - start;
  return [start, end, span <= 86_400_000 * 2 ? "hour" : span <= 90 * 86_400_000 ? "day" : "month"];
}

function bucketStart(at: number, unit: "hour" | "day" | "month") {
  const d = new Date(at);
  return unit === "hour" ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours())
    : unit === "day" ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

function nextBucket(at: number, unit: "hour" | "day" | "month") {
  const d = new Date(at);
  return unit === "hour" ? at + 3_600_000 : unit === "day" ? at + 86_400_000 : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

function analytics(state: DubEmulatorState, req: ParsedRequest, res: ServerResponse, base: string) {
  const q = req.query;
  const kind = q.event ?? "clicks";
  const group = q.groupBy ?? "count";
  if (!KINDS.includes(kind)) return invalid(res, "event", `Invalid enum value. Expected ${KINDS.map((k) => `'${k}'`).join(" | ")}, received '${kind}'`);
  if (!GROUPS.includes(group)) return invalid(res, "groupBy", `Invalid enum value. Expected ${GROUPS.map((k) => `'${k}'`).join(" | ")}, received '${group}'`);
  if (q.interval !== undefined && !INTERVALS.includes(q.interval)) return invalid(res, "interval", `Invalid enum value. Expected ${INTERVALS.map((k) => `'${k}'`).join(" | ")}, received '${q.interval}'`);
  if ([q.start, q.end].some((v) => v !== undefined && Number.isNaN(Date.parse(v)))) return invalid(res, q.start !== undefined && Number.isNaN(Date.parse(q.start)) ? "start" : "end", "Invalid date");
  let links = state.links;
  if (q.linkId || q.externalId || q.key) {
    const link = state.links.find((l) => q.linkId ? l.id === q.linkId : q.externalId ? l.externalId === q.externalId.replace(/^ext_/, "") : l.domain === (q.domain ?? "dub.sh") && l.key === q.key);
    if (!link) return fail(res, 404, "not_found", "Link not found.");
    links = [link];
  } else if (q.domain) links = links.filter((l) => l.domain === q.domain);
  const ids = new Set(links.map((l) => l.id));
  const [start, end, unit] = windowOf(q, Date.now());
  const within = (e: { linkId: string; at: number }) => ids.has(e.linkId) && e.at >= start && e.at <= end;
  const clicks = state.clicks.filter(within);
  const leads = state.leads.filter(within);
  const sales = state.sales.filter(within);
  const clickOf = new Map(state.clicks.map((c) => [c.id, c]));
  const tally = (pick: (e: { linkId: string; at: number; clickId?: string; id?: string }) => string | undefined) => {
    const rows = new Map<string, { clicks: number; leads: number; sales: number; saleAmount: number }>();
    const row = (key: string | undefined) => {
      const k = key ?? "Unknown";
      const found = rows.get(k) ?? { clicks: 0, leads: 0, sales: 0, saleAmount: 0 };
      rows.set(k, found);
      return found;
    };
    for (const c of clicks) row(pick(c)).clicks += 1;
    for (const l of leads) row(pick({ ...l, ...clickOf.get(l.clickId), at: l.at })).leads += 1;
    for (const s of sales) {
      const r = row(pick({ ...s, ...clickOf.get(s.clickId), at: s.at }));
      r.sales += 1;
      r.saleAmount += s.amount;
    }
    return rows;
  };
  const values = (r: { clicks: number; leads: number; sales: number; saleAmount: number }) =>
    kind === "clicks" ? { clicks: r.clicks } : kind === "leads" ? { leads: r.leads } : kind === "sales" ? { sales: r.sales, saleAmount: r.saleAmount } : r;
  const weight = (r: { clicks: number; leads: number; sales: number; saleAmount: number }) => kind === "leads" ? r.leads : kind === "sales" ? r.saleAmount : r.clicks;
  if (group === "count") return sendJson(res, 200, values(tally(() => "all").get("all") ?? { clicks: 0, leads: 0, sales: 0, saleAmount: 0 }));
  if (group === "timeseries") {
    const rows = tally((e) => String(bucketStart(e.at, unit)));
    const series = [];
    for (let at = bucketStart(start, unit); at <= end && series.length < 1000; at = nextBucket(at, unit)) {
      series.push({ start: new Date(at).toISOString(), ...values(rows.get(String(at)) ?? { clicks: 0, leads: 0, sales: 0, saleAmount: 0 }) });
    }
    return sendJson(res, 200, series);
  }
  const field = ({ countries: "country", cities: "city", devices: "device", browsers: "browser", os: "os", triggers: "trigger", referers: "referer", top_links: "linkId", top_urls: "url" } as Record<string, string>)[group] ?? "country";
  const rows = [...tally((e) => asString((e as Json)[field])).entries()].filter(([, r]) => weight(r) > 0).sort((a, b) => weight(b[1]) - weight(a[1]));
  return sendJson(res, 200, rows.map(([key, r]) => {
    if (group === "top_links") {
      const link = state.links.find((l) => l.id === key) ?? {};
      return { link: key, id: key, domain: link.domain, key: link.key, shortLink: `${base}/${String(link.domain)}/${String(link.key)}`, url: link.url, createdAt: link.createdAt, ...values(r) };
    }
    const click: Json = clicks.find((c) => c[field] === key) ?? {};
    const place = group === "countries" ? { city: "*", region: "*" } : group === "cities" ? { country: click.country, region: click.region } : {};
    return { [field === "linkId" ? "link" : field]: key, ...place, ...values(r) };
  }));
}

export async function createDubEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<DubEmulatorState>> {
  return createLoopbackService<DubEmulatorState>({
    options,
    createInitial: () => ({ seq: 0, links: [], clicks: [], leads: [], sales: [], customers: [], hooks: [], deliveries: [] }),
    onControl: (req, res, ctx) => {
      if (req.pathname === "/__control/webhooks" && req.method === "POST") return registerHook(req, res, ctx.getState().hooks, "wh_", EVENTS);
      return undefined;
    },
    onRequest: async (req, res, ctx) => {
      const state = ctx.getState();
      const base = origin(req);
      const ws = workspace(ctx.namespace);
      const next = (kind: string) => digest(`${ctx.namespace}:${kind}:${String(++state.seq)}`, 24).toUpperCase();
      const emit = async (event: string, data: Json) => {
        for (const hook of state.hooks.filter((h) => h.events.includes(event))) {
          const payload = JSON.stringify({ id: `evt_${next("evt")}`, event, createdAt: now(), data });
          await deliver(state.deliveries, event, hook.url, payload, { "dub-signature": hmac("sha256", DUB_WEBHOOK_SECRET, payload) });
        }
      };
      const shown = (link: Json) => present(link, base);
      const short = /^\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)\/(.+)$/i.exec(req.pathname);
      if (req.method === "GET" && short) {
        const link = state.links.find((l) => l.domain === short[1]?.toLowerCase() && l.key === decodeURIComponent(short[2] ?? ""));
        if (!link) return fail(res, 404, "not_found", "Link not found.");
        if (typeof link.expiresAt === "string" && Date.parse(link.expiresAt) < Date.now()) {
          return typeof link.expiredUrl === "string" ? sendRedirect(res, link.expiredUrl) : fail(res, 410, "not_found", "This link has expired.");
        }
        if (typeof link.password === "string" && req.query.pw !== link.password) return fail(res, 401, "unauthorized", "This link is password protected.");
        const ua = req.headers["user-agent"] ?? "";
        const kind = device(ua);
        const referer = URL.parse(req.headers.referer ?? "");
        const country = req.headers["x-vercel-ip-country"] ?? "US";
        const geo = asRecord(link.geo);
        const destination = String((kind.os === "iOS" && link.ios) || (kind.os === "Android" && link.android) || geo?.[country] || link.url);
        const click: Click = {
          id: digest(`${ctx.namespace}:click:${String(++state.seq)}`, 16), linkId: String(link.id), at: Date.now(), timestamp: now(), url: destination,
          country, city: req.headers["x-vercel-ip-city"] ?? "San Francisco", region: `${country}-${req.headers["x-vercel-ip-country-region"] ?? "CA"}`,
          continent: req.headers["x-vercel-ip-continent"] ?? "NA", ...kind, ua, trigger: req.query.qr === "1" ? "qr" : "link",
          referer: referer?.hostname ?? "(direct)", refererUrl: referer?.href ?? "(direct)", qr: req.query.qr === "1", ip: "127.0.0.1",
        };
        state.clicks.push(click);
        Object.assign(link, { clicks: Number(link.clicks) + 1, lastClicked: click.timestamp });
        await emit("link.clicked", { click: omit(click, ["linkId", "at"]), link: shown(link) });
        const target = new URL(destination);
        if (link.trackConversion === true) target.searchParams.set("dub_id", click.id);
        return sendRedirect(res, target.href, { "x-powered-by": "Dub - Link management for modern marketing teams" });
      }
      const auth = req.headers.authorization;
      if (auth === undefined) return fail(res, 401, "unauthorized", "Missing Authorization header.");
      if (!isMarker("dub", req.method, req.pathname, "authorization", auth)) return fail(res, 401, "unauthorized", "Unauthorized: Invalid API key.");
      const find = (id: string) => state.links.find((l) => id.startsWith("ext_") ? l.externalId === id.slice(4) : l.id === id);
      const create = (input: Json): Json | [number, string, string] => {
        const problem = linkProblem(input);
        if (problem) return [422, "unprocessable_entity", `Validation error: ${problem[1]} at "${problem[0]}"`];
        if (typeof input.url !== "string") return [422, "unprocessable_entity", 'Validation error: Required at "url"'];
        if (!web(input.url)) return [400, "bad_request", "Invalid destination URL"];
        const domain = String(input.domain ?? "dub.sh").toLowerCase();
        if (!DOMAINS.includes(domain)) return [403, "forbidden", "Domain does not belong to workspace."];
        const key = typeof input.key === "string" ? input.key : `${String(input.prefix ?? "")}${digest(`${ctx.namespace}:key:${String(state.seq + 1)}`, 7)}`;
        if (state.links.some((l) => l.domain === domain && l.key === key)) return [409, "conflict", "Duplicate key: This short link already exists."];
        if (typeof input.externalId === "string" && state.links.some((l) => l.externalId === input.externalId)) return [409, "conflict", "A link with this externalId already exists."];
        const at = now();
        const picked = Object.fromEntries(Object.keys(DEFAULTS).filter((k) => input[k] !== undefined).map((k) => [k, input[k]]));
        const link: Json = {
          id: `link_${next("link")}`, domain, key, url: input.url, ...DEFAULTS, ...picked, partnerId: null, programId: null, disabledAt: null,
          tags: [], tagId: null, webhookIds: [], userId: `user_${digest(`dub-user:${ctx.namespace}`, 24)}`, workspaceId: ws, projectId: ws.slice(3),
          clicks: 0, lastClicked: null, leads: 0, conversions: 0, sales: 0, saleAmount: 0, createdAt: at, updatedAt: at, createdAtMs: Date.now(),
          testVariants: null, testCompletedAt: null, testStartedAt: null,
        };
        state.links.push(link);
        return link;
      };
      const update = (link: Json, input: Json): Json | [number, string, string] => {
        const problem = linkProblem(input);
        if (problem) return [422, "unprocessable_entity", `Validation error: ${problem[1]} at "${problem[0]}"`];
        if (input.url !== undefined && !web(input.url)) return [400, "bad_request", "Invalid destination URL"];
        const domain = String(input.domain ?? link.domain).toLowerCase();
        const key = String(input.key ?? link.key);
        if (!DOMAINS.includes(domain)) return [403, "forbidden", "Domain does not belong to workspace."];
        if (state.links.some((l) => l !== link && l.domain === domain && l.key === key)) return [409, "conflict", "Duplicate key: This short link already exists."];
        if (typeof input.externalId === "string" && state.links.some((l) => l !== link && l.externalId === input.externalId)) return [409, "conflict", "A link with this externalId already exists."];
        const picked = Object.fromEntries([...Object.keys(DEFAULTS), "url"].filter((k) => input[k] !== undefined).map((k) => [k, input[k]]));
        return Object.assign(link, picked, { domain, key, updatedAt: now() });
      };
      const answer = async (result: Json | [number, string, string], event?: string) => {
        if (Array.isArray(result)) return fail(res, ...result);
        if (event) await emit(event, shown(result));
        return sendJson(res, 200, shown(result));
      };
      const { pathname: path, method } = req;
      if (path === "/links" && method === "POST") return answer(create(body(req)), "link.created");
      if (path === "/links" && method === "GET") {
        const q = req.query;
        const size = q.pageSize === undefined ? 100 : Number(q.pageSize);
        const page = q.page === undefined ? 1 : Number(q.page);
        if (!Number.isInteger(size) || size < 1 || size > 100) return invalid(res, "pageSize", "Number must be less than or equal to 100");
        if (!Number.isInteger(page) || page < 1) return invalid(res, "page", "Number must be greater than 0");
        const sort = q.sortBy ?? q.sort ?? "createdAt";
        if (!["createdAt", "clicks", "saleAmount", "lastClicked"].includes(sort)) return invalid(res, "sortBy", `Invalid enum value, received '${sort}'`);
        const order = q.sortOrder === "asc" ? 1 : -1;
        const term = q.search?.toLowerCase();
        const value = (l: Json) => sort === "createdAt" ? Number(l.createdAtMs) : sort === "lastClicked" ? Date.parse(String(l.lastClicked ?? 0)) || 0 : Number(l[sort]);
        const list = state.links
          .filter((l) => (q.domain === undefined || l.domain === q.domain) && (q.showArchived === "true" || l.archived !== true) &&
            (term === undefined || String(l.url).toLowerCase().includes(term) || String(l.key).toLowerCase().includes(term)))
          .map((l, index) => [l, index] as const)
          .sort(([a, ai], [b, bi]) => (value(a) - value(b)) * order || (ai - bi) * order)
          .map(([l]) => l);
        return sendJson(res, 200, list.slice((page - 1) * size, page * size).map(shown));
      }
      if (path === "/links/count" && method === "GET") {
        return sendJson(res, 200, state.links.filter((l) => (req.query.domain === undefined || l.domain === req.query.domain) && (req.query.showArchived === "true" || l.archived !== true)).length);
      }
      if (path === "/links/info" && method === "GET") {
        const { linkId, externalId, domain, key } = req.query;
        if (!linkId && !externalId && !(domain && key)) return fail(res, 400, "bad_request", "You must provide a domain and a key or a linkId or an externalId to retrieve a link.");
        const link = linkId ? find(linkId) : externalId ? find(`ext_${externalId.replace(/^ext_/, "")}`) : state.links.find((l) => l.domain === domain && l.key === key);
        return link ? sendJson(res, 200, shown(link)) : fail(res, 404, "not_found", "Link not found.");
      }
      if (path === "/links/upsert" && method === "PUT") {
        const input = body(req);
        const existing = state.links.find((l) => l.url === input.url);
        return existing ? answer(update(existing, input), "link.updated") : answer(create(input), "link.created");
      }
      if (path === "/links/bulk" && method === "POST") {
        if (!Array.isArray(req.body)) return invalid(res, "body", "Expected array");
        if (req.body.length > 100) return fail(res, 400, "bad_request", "You can only create up to 100 links at a time.");
        return sendJson(res, 200, req.body.map((item) => {
          const input = asRecord(item) ?? {};
          const result = create(input);
          return Array.isArray(result) ? { link: input, error: result[2], code: result[1] } : shown(result);
        }));
      }
      const one = /^\/links\/([^/]+)$/.exec(path);
      if (one && (method === "PATCH" || method === "DELETE")) {
        const link = find(decodeURIComponent(one[1] ?? ""));
        if (!link) return fail(res, 404, "not_found", "Link not found.");
        if (method === "PATCH") return answer(update(link, body(req)), "link.updated");
        state.links = state.links.filter((l) => l !== link);
        await emit("link.deleted", shown(link));
        return sendJson(res, 200, { id: link.id });
      }
      if (path === "/analytics" && method === "GET") return analytics(state, req, res, base);
      const customerOf = (c: Json) => ({ id: c.id, name: c.name, email: c.email, avatar: c.avatar, externalId: c.externalId });
      if (path === "/track/lead" && method === "POST") {
        const input = body(req);
        for (const field of ["clickId", "eventName", "customerExternalId"]) if (typeof input[field] !== "string") return invalid(res, field, "Required");
        const click = state.clicks.find((c) => c.id === input.clickId);
        if (!click) return fail(res, 404, "not_found", `Click event not found for clickId: ${String(input.clickId)}`);
        const link = state.links.find((l) => l.id === click.linkId);
        let customer = state.customers.find((c) => c.externalId === input.customerExternalId);
        if (!customer) {
          customer = { id: `cus_${next("cus")}`, name: input.customerName ?? null, email: input.customerEmail ?? null, avatar: input.customerAvatar ?? null,
            externalId: input.customerExternalId, stripeCustomerId: null, country: click.country, sales: 0, saleAmount: 0, createdAt: now(), firstSaleAt: null,
            subscriptionCanceledAt: null, clickId: click.id };
          state.customers.push(customer);
        }
        state.leads.push({ linkId: click.linkId, clickId: click.id, customerId: String(customer.id), eventName: String(input.eventName), at: Date.now(), amount: 0 });
        if (link) Object.assign(link, { leads: Number(link.leads) + 1, conversions: Number(link.conversions) + 1 });
        await emit("lead.created", { eventName: input.eventName, customer: omit(customer, ["clickId"]), click: omit(click, ["linkId", "at"]), link: link ? shown(link) : null, partner: null, metadata: input.metadata ?? null });
        return sendJson(res, 200, { click: { id: click.id }, customer: { name: customer.name, email: customer.email, avatar: customer.avatar, externalId: customer.externalId } });
      }
      if (path === "/track/sale" && method === "POST") {
        const input = body(req);
        if (typeof input.customerExternalId !== "string") return invalid(res, "customerExternalId", "Required");
        const amount = asNumber(input.amount);
        if (amount === undefined || !Number.isInteger(amount) || amount < 0) return invalid(res, "amount", "Expected a non-negative integer amount in cents");
        const processor = input.paymentProcessor ?? "custom";
        if (!["stripe", "shopify", "polar", "paddle", "revenuecat", "custom"].includes(String(processor))) return invalid(res, "paymentProcessor", `Invalid enum value, received '${String(processor)}'`);
        const eventName = String(input.eventName ?? "Purchase");
        const customer = state.customers.find((c) => c.externalId === input.customerExternalId);
        if (!customer) return sendJson(res, 200, { eventName, customer: null, sale: null });
        const sale = { amount, currency: String(input.currency ?? "usd").toLowerCase(), paymentProcessor: processor, invoiceId: input.invoiceId ?? null, metadata: input.metadata ?? null };
        const reply = { eventName, customer: customerOf(customer), sale };
        if (typeof input.invoiceId === "string" && state.sales.some((s) => s.invoiceId === input.invoiceId)) return sendJson(res, 200, reply);
        const click = state.clicks.find((c) => c.id === customer.clickId);
        const link = state.links.find((l) => l.id === click?.linkId);
        state.sales.push({ linkId: click?.linkId ?? "", clickId: click?.id ?? "", customerId: String(customer.id), eventName, at: Date.now(), amount, ...(typeof input.invoiceId === "string" ? { invoiceId: input.invoiceId } : {}) });
        Object.assign(customer, { sales: Number(customer.sales) + 1, saleAmount: Number(customer.saleAmount) + amount, firstSaleAt: customer.firstSaleAt ?? now() });
        if (link) Object.assign(link, { sales: Number(link.sales) + 1, saleAmount: Number(link.saleAmount) + amount });
        await emit("sale.created", { eventName, customer: omit(customer, ["clickId"]), click: click ? omit(click, ["linkId", "at"]) : null, link: link ? shown(link) : null, partner: null,
          sale: { amount, currency: sale.currency, paymentProcessor: processor, invoiceId: sale.invoiceId }, metadata: sale.metadata });
        return sendJson(res, 200, reply);
      }
      return fail(res, 404, "not_found", `The requested endpoint ${method} ${path} does not exist.`);
    },
  });
}
