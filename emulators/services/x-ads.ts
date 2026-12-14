import { timingSafeEqual } from "node:crypto";
import { asRecord, sendJson, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { isMarker, markerValues } from "../data/markers.ts";
import { body, createLoopbackService, digest, hmac, type Json } from "./commerce.ts";

export interface XAdsEmulatorState {
  seq: number;
  campaigns: Json[];
  lineItems: Json[];
  conversions: { key: string }[];
  received: number;
  deduplicated: number;
}

const ACCOUNTS: Record<string, Json> = { "18ce55fict": { name: "Fictional Outfitters", timezone: "America/Los_Angeles", currency: "USD", approval_status: "ACCEPTED" } };
const FUNDING = { id: "fisim1", account: "18ce55fict", type: "CREDIT_CARD", currency: "USD", description: "Fictional test card", entity_status: "ACTIVE" };
const PIXEL = "simpx1";
const EVENTS = ["tw-simpx1-simev1", "tw-simpx1-simev2"];
const OBJECTIVES = ["APP_ENGAGEMENTS", "APP_INSTALLS", "REACH", "FOLLOWERS", "ENGAGEMENTS", "VIDEO_VIEWS", "PREROLL_VIEWS", "WEBSITE_CLICKS"];
const PLACEMENTS = ["ALL_ON_TWITTER", "PUBLISHER_NETWORK", "TAP_BANNER", "TAP_FULL", "TAP_FULL_LANDSCAPE", "TAP_NATIVE", "TAP_MRECT", "TWITTER_PROFILE", "TWITTER_REPLIES", "TWITTER_SEARCH", "TWITTER_TIMELINE"];
const STATUSES = ["ACTIVE", "PAUSED", "DRAFT"];
type Problem = { code: string; message: string; parameter?: string };

export const percent = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

function verifyOAuth(req: ParsedRequest): boolean {
  const header = req.headers.authorization ?? "";
  if (!header.startsWith("OAuth ")) return false;
  const oauth = Object.fromEntries([...header.slice(6).matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k = "", v = ""]) => [decodeURIComponent(k), decodeURIComponent(v)]));
  const [consumerSecret] = markerValues("x-ads", "oauth consumer secret");
  const [tokenSecret] = markerValues("x-ads", "oauth token secret");
  if (!consumerSecret || !tokenSecret || oauth.oauth_signature_method !== "HMAC-SHA1" || typeof oauth.oauth_signature !== "string") return false;
  if (!isMarker("x-ads", req.method, req.pathname, "oauth_consumer_key", oauth.oauth_consumer_key) || !isMarker("x-ads", req.method, req.pathname, "oauth_token", oauth.oauth_token)) return false;
  const form = (req.headers["content-type"] ?? "").includes("application/x-www-form-urlencoded") ? [...new URLSearchParams(req.rawBody)] : [];
  const params = [...Object.entries(oauth).filter(([k]) => k !== "oauth_signature" && k !== "realm"), ...req.url.searchParams, ...form]
    .map(([k, v]) => [percent(k), percent(v)]).sort(([a = "", x = ""], [b = "", y = ""]) => a.localeCompare(b) || x.localeCompare(y)).map(([k, v]) => `${k ?? ""}=${v ?? ""}`).join("&");
  const base = [req.method, percent(`http://${(req.headers.host ?? "").toLowerCase()}${req.pathname}`), percent(params)].join("&");
  const expected = Buffer.from(hmac("sha1", `${percent(consumerSecret)}&${percent(tokenSecret)}`, base, "base64"));
  const given = Buffer.from(oauth.oauth_signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export async function createXAdsEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<XAdsEmulatorState>> {
  return createLoopbackService<XAdsEmulatorState>({
    options,
    createInitial: () => ({ seq: 0, campaigns: [], lineItems: [], conversions: [], received: 0, deduplicated: 0 }),
    onRequest: (req, res, ctx) => {
      const echo: Json = {};
      const send = (status: number, payload: Json) => sendJson(res, status, { request: { params: echo }, ...payload });
      const fail = (status: number, errors: Problem[]) => send(status, { errors });
      if (!verifyOAuth(req)) return fail(401, [{ code: "UNAUTHORIZED_ACCESS", message: "This request is not properly authenticated" }]);
      const state = ctx.getState();
      const params: Record<string, string> = Object.fromEntries(Object.entries({ ...req.query, ...((req.headers["content-type"] ?? "").includes("form") ? asRecord(req.body) : {}) }).map(([k, v]) => [k, String(v)]));
      const path = req.pathname.replace(/^\/\d+(?=\/)/, "");
      const { method } = req;
      const iso = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
      const newId = (kind: string) => digest(`${ctx.namespace}:${kind}:${String(++state.seq)}`, 5).replace(/^\d/, "c");
      const required = (names: string[]) => names.filter((n) => params[n] === undefined).map((parameter) => ({ code: "MISSING_PARAMETER", message: `"${parameter}" is a required parameter`, parameter }));
      const conversion = /^\/measurement\/conversions\/(\w+)$/.exec(path);
      if (conversion && method === "POST") {
        echo.pixel_id = conversion[1];
        if (conversion[1] !== PIXEL) return fail(404, [{ code: "NOT_FOUND", message: "The requested resource was not found" }]);
        const list = Array.isArray(body(req).conversions) ? (body(req).conversions as unknown[]).map((c) => asRecord(c)) : [];
        if (list.length === 0 || list.length > 500) return fail(400, [{ code: "INVALID_PARAMETER", message: "conversions must contain between 1 and 500 events", parameter: "conversions" }]);
        for (const [index, c] of list.entries()) {
          const ids = Array.isArray(c?.identifiers) ? c.identifiers.map((i) => asRecord(i) ?? {}) : [];
          const problem = !c ? "must be an object" : !EVENTS.includes(String(c.event_id)) ? "event_id must be a conversion event of this pixel"
            : typeof c.conversion_time !== "string" || Number.isNaN(Date.parse(c.conversion_time)) ? "conversion_time must be an ISO 8601 timestamp"
              : ids.length === 0 || !ids.every((i) => typeof i.twclid === "string" || /^[0-9a-f]{64}$/.test(String(i.hashed_email ?? i.hashed_phone_number ?? "")))
                ? "identifiers must contain a twclid or SHA-256 hashed_email or hashed_phone_number" : undefined;
          if (problem) return fail(400, [{ code: "INVALID_PARAMETER", message: `conversions[${String(index)}]: ${problem}`, parameter: "conversions" }]);
        }
        for (const c of list) {
          state.received += 1;
          const key = `${String(c?.event_id)}:${String(c?.conversion_id ?? "")}`;
          if (c?.conversion_id !== undefined && state.conversions.some((x) => x.key === key)) state.deduplicated += 1;
          else state.conversions.push({ key });
        }
        return send(200, { data: { conversions_processed: list.length, debug_id: digest(`${ctx.namespace}:debug:${String(state.received)}`, 16) } });
      }
      if (path === "/accounts" && method === "GET") return send(200, { data: Object.entries(ACCOUNTS).map(([id, a]) => ({ id, ...a, deleted: false })), next_cursor: null });
      const scoped = /^\/accounts\/(\w+)(?:\/(campaigns|line_items|funding_instruments)(?:\/(\w+))?)?$/.exec(path);
      if (!scoped) return fail(404, [{ code: "ROUTE_NOT_FOUND", message: "Sorry, that page does not exist" }]);
      const [, account = "", collection, id] = scoped;
      echo.account_id = account;
      if (!ACCOUNTS[account]) return fail(404, [{ code: "NOT_FOUND", message: "The requested resource was not found" }]);
      if (!collection) return send(200, { data: { id: account, ...ACCOUNTS[account], deleted: false } });
      if (collection === "funding_instruments") return send(200, { data: [{ ...FUNDING, account_id: account, deleted: false }], next_cursor: null });
      const store = collection === "campaigns" ? state.campaigns : state.lineItems;
      const owned = store.filter((e) => e.account_id === account && (e.deleted !== true || params.with_deleted === "true"));
      if (id) {
        echo[collection === "campaigns" ? "campaign_id" : "line_item_id"] = id;
        const entity = owned.find((e) => e.id === id);
        if (!entity || entity.deleted === true) return fail(404, [{ code: "NOT_FOUND", message: "The requested resource was not found" }]);
        if (method === "GET") return send(200, { data: entity });
        if (method === "DELETE") {
          Object.assign(entity, { deleted: true, updated_at: iso() });
          return send(200, { data: entity });
        }
        if (method === "PUT") {
          if (params.entity_status !== undefined && !STATUSES.slice(0, 2).includes(params.entity_status)) return fail(400, [{ code: "INVALID_PARAMETER", message: "entity_status must be ACTIVE or PAUSED", parameter: "entity_status" }]);
          for (const key of ["name", "entity_status", "daily_budget_amount_local_micro", "total_budget_amount_local_micro", "bid_amount_local_micro"]) {
            if (params[key] !== undefined) entity[key] = key.endsWith("_micro") ? Number(params[key]) : params[key];
          }
          entity.updated_at = iso();
          return send(200, { data: entity });
        }
      }
      if (!id && method === "GET") {
        const filter = (name: string) => params[name]?.split(",");
        const ids = filter(collection === "campaigns" ? "campaign_ids" : "line_item_ids");
        const campaigns = filter("campaign_ids");
        const count = Math.min(Math.max(Number(params.count ?? 200) || 200, 1), 1000);
        const rows = owned.filter((e) => (!ids || ids.includes(String(e.id))) && (collection === "campaigns" || !campaigns || campaigns.includes(String(e.campaign_id))));
        const offset = Number(params.cursor ? Buffer.from(params.cursor, "base64url").toString() : 0) || 0;
        return send(200, { data: rows.slice(offset, offset + count), next_cursor: offset + count < rows.length ? Buffer.from(String(offset + count)).toString("base64url") : null,
          ...(params.with_total_count === "true" ? { total_count: rows.length } : {}) });
      }
      if (!id && method === "POST") {
        Object.assign(echo, params);
        const status = params.entity_status ?? "ACTIVE";
        if (!STATUSES.includes(status)) return fail(400, [{ code: "INVALID_PARAMETER", message: "entity_status must be one of ACTIVE, PAUSED, DRAFT", parameter: "entity_status" }]);
        const at = iso();
        if (collection === "campaigns") {
          const missing = required(["name", "funding_instrument_id"]);
          if (!params.daily_budget_amount_local_micro && !params.total_budget_amount_local_micro) missing.push({ code: "MISSING_PARAMETER", message: '"daily_budget_amount_local_micro" or "total_budget_amount_local_micro" is required', parameter: "daily_budget_amount_local_micro" });
          if (missing.length) return fail(400, missing);
          if (params.funding_instrument_id !== FUNDING.id) return fail(400, [{ code: "INVALID_PARAMETER", message: "funding_instrument_id is not a funding instrument of this account", parameter: "funding_instrument_id" }]);
          const micros = (key: string) => (params[key] === undefined ? null : Number(params[key]));
          if (["daily_budget_amount_local_micro", "total_budget_amount_local_micro"].some((k) => params[k] !== undefined && !/^\d+$/.test(params[k] ?? ""))) {
            return fail(400, [{ code: "INVALID_PARAMETER", message: "Budget amounts must be integers in local micro currency", parameter: "daily_budget_amount_local_micro" }]);
          }
          const campaign = { id: newId("campaign"), account_id: account, name: params.name, funding_instrument_id: FUNDING.id, entity_status: status, effective_status: status === "ACTIVE" ? "RUNNING" : status,
            daily_budget_amount_local_micro: micros("daily_budget_amount_local_micro"), total_budget_amount_local_micro: micros("total_budget_amount_local_micro"), currency: "USD",
            standard_delivery: params.standard_delivery !== "false", budget_optimization: "CAMPAIGN", purchase_order_number: params.purchase_order_number ?? null,
            reasons_not_servable: status === "ACTIVE" ? [] : [status === "PAUSED" ? "PAUSED_BY_ADVERTISER" : "DRAFT"], servable: status === "ACTIVE", created_at: at, updated_at: at, deleted: false };
          state.campaigns.push(campaign);
          return send(200, { data: campaign });
        }
        const missing = required(["campaign_id", "objective", "product_type", "placements"]);
        if (missing.length) return fail(400, missing);
        const campaign = state.campaigns.find((c) => c.id === params.campaign_id && c.account_id === account && c.deleted !== true);
        if (!campaign) return fail(400, [{ code: "INVALID_PARAMETER", message: "campaign_id does not belong to this account", parameter: "campaign_id" }]);
        if (!OBJECTIVES.includes(params.objective ?? "")) return fail(400, [{ code: "INVALID_PARAMETER", message: `objective must be one of ${OBJECTIVES.join(", ")}`, parameter: "objective" }]);
        const placements = (params.placements ?? "").split(",");
        if (placements.some((p) => !PLACEMENTS.includes(p))) return fail(400, [{ code: "INVALID_PARAMETER", message: `placements must be from ${PLACEMENTS.join(", ")}`, parameter: "placements" }]);
        if (params.bid_amount_local_micro !== undefined && !/^\d+$/.test(params.bid_amount_local_micro)) return fail(400, [{ code: "INVALID_PARAMETER", message: "bid_amount_local_micro must be an integer", parameter: "bid_amount_local_micro" }]);
        const line = { id: newId("line"), account_id: account, campaign_id: campaign.id, name: params.name ?? null, objective: params.objective, product_type: params.product_type, placements,
          bid_amount_local_micro: params.bid_amount_local_micro === undefined ? null : Number(params.bid_amount_local_micro), bid_strategy: params.bid_strategy ?? (params.bid_amount_local_micro ? "MAX" : "AUTO"),
          goal: params.goal ?? null, entity_status: status, currency: "USD", pay_by: "IMPRESSION", start_time: params.start_time ?? null, end_time: params.end_time ?? null,
          created_at: at, updated_at: at, deleted: false };
        state.lineItems.push(line);
        return send(200, { data: line });
      }
      return fail(405, [{ code: "METHOD_NOT_ALLOWED", message: `${method} is not supported for ${path}` }]);
    },
  });
}
