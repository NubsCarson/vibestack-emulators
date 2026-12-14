import type { ServerResponse } from "node:http";
import { asRecord, asString, sendJson, tryParseJsonHeuristic, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { isMarker } from "../data/markers.ts";
import { createLoopbackService, day, daysBetween, digest, metric, type Json } from "./commerce.ts";

type Node = Json & { id: string; kind: "campaign" | "adset" | "ad" | "adcreative"; account: string; createdMs: number };
type Pixel = { received: number; deduplicated: number; test: number; events: { key: string; at: number; test: boolean }[] };
export interface MetaAdsEmulatorState {
  seq: number;
  nodes: Node[];
  pixels: Record<string, Pixel>;
}

const ACCOUNTS: Record<string, Json> = { act_100000000000001: { name: "Fictional Outfitters", currency: "USD", timezone_name: "America/Los_Angeles", account_status: 1 } };
const PIXELS = ["200000000000001"];
const OBJECTIVES = ["OUTCOME_APP_PROMOTION", "OUTCOME_AWARENESS", "OUTCOME_ENGAGEMENT", "OUTCOME_LEADS", "OUTCOME_SALES", "OUTCOME_TRAFFIC"];
const STATUSES = ["ACTIVE", "PAUSED", "DELETED", "ARCHIVED"];
const SOURCES = ["email", "website", "app", "phone_call", "chat", "physical_store", "system_generated", "business_messaging", "other"];
const EDGES = { campaigns: "campaign", adsets: "adset", ads: "ad", adcreatives: "adcreative" } as const;
const PRESETS = ["today", "yesterday", "this_month", "last_month", "this_quarter", "maximum", "last_3d", "last_7d", "last_14d", "last_28d", "last_30d", "last_90d", "this_year", "last_year"];
const METRICS = ["impressions", "clicks", "spend", "reach", "ctr", "cpc", "cpm", "frequency"];
const IDENTITY = ["account_id", "account_name", "campaign_id", "campaign_name", "adset_id", "adset_name", "ad_id", "ad_name", "date_start", "date_stop"];

const trace = (seed: string) => `A${digest(seed, 22)}`;
type GraphError = { message: string; code: number; type?: string; subcode?: number; title?: string; user?: string };
function fail(res: ServerResponse, e: GraphError, status = 400) {
  sendJson(res, status, { error: { message: e.message, type: e.type ?? "OAuthException", code: e.code, ...(e.subcode ? { error_subcode: e.subcode } : {}),
    ...(e.title ? { is_transient: false, error_user_title: e.title, error_user_msg: e.user ?? e.message } : {}), fbtrace_id: trace(e.message) } });
}
const missing = (id: string): GraphError => ({ code: 100, subcode: 33, type: "GraphMethodException",
  message: `Unsupported get request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation. Please read the Graph API documentation at https://developers.facebook.com/docs/graph-api` });
const param = (message: string): GraphError => ({ code: 100, message: `(#100) ${message}` });

function list(value: unknown): unknown[] | undefined {
  const parsed = typeof value === "string" ? tryParseJsonHeuristic(value, { forceJson: true }) : value;
  return Array.isArray(parsed) ? parsed : undefined;
}

function range(params: Readonly<Record<string, unknown>>, created: number): [string, string] | GraphError {
  const today = day(Date.now());
  const back = (n: number) => day(Date.now() - n * 86_400_000);
  const timeRange = asRecord(typeof params.time_range === "string" ? tryParseJsonHeuristic(params.time_range, { forceJson: true }) : params.time_range);
  if (timeRange) {
    const [since, until] = [asString(timeRange.since), asString(timeRange.until)];
    if (!since || !until || !/^\d{4}-\d{2}-\d{2}$/.test(since) || !/^\d{4}-\d{2}-\d{2}$/.test(until) || since > until) return param("time_range must be an object with since and until dates");
    return [since, until];
  }
  const preset = asString(params.date_preset) ?? "last_30d";
  if (!PRESETS.includes(preset)) return param(`Param date_preset must be one of {${PRESETS.join(", ")}}`);
  const now = new Date();
  const [y, m] = [now.getUTCFullYear(), now.getUTCMonth()];
  const iso = (ms: number) => day(ms);
  const span: Record<string, [string, string]> = {
    today: [today, today], yesterday: [back(1), back(1)], this_month: [iso(Date.UTC(y, m, 1)), today], last_month: [iso(Date.UTC(y, m - 1, 1)), iso(Date.UTC(y, m, 0))],
    this_quarter: [iso(Date.UTC(y, m - (m % 3), 1)), today], maximum: [day(created), today], this_year: [iso(Date.UTC(y, 0, 1)), today], last_year: [iso(Date.UTC(y - 1, 0, 1)), iso(Date.UTC(y - 1, 11, 31))],
  };
  const days = /^last_(\d+)d$/.exec(preset);
  return span[preset] ?? [back(Number(days?.[1] ?? 30)), back(1)];
}

function idOf(state: MetaAdsEmulatorState, ns: string) {
  return `1202${String(Number.parseInt(digest(`${ns}:meta:${String(++state.seq)}`, 10), 16)).padStart(14, "0").slice(0, 14)}`;
}

export async function createMetaAdsEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<MetaAdsEmulatorState>> {
  return createLoopbackService<MetaAdsEmulatorState>({
    options,
    createInitial: () => ({ seq: 0, nodes: [], pixels: {} }),
    onRequest: (req, res, ctx) => {
      const params = req.params;
      const bearer = /^(?:Bearer|OAuth) (.+)$/.exec(req.headers.authorization ?? "")?.[1];
      const token = asString(params.access_token) ?? bearer;
      if (!token) return fail(res, { code: 2500, message: "An active access token must be used to query information about the current user." });
      if (!isMarker("meta-ads", req.method, req.pathname, "access_token", token)) return fail(res, { code: 190, message: "Invalid OAuth access token - Cannot parse access token" });
      const state = ctx.getState();
      const path = req.pathname.replace(/^\/v\d+\.\d+(?=\/)/, "");
      const method = req.method;
      const node = (id: string) => state.nodes.find((n) => n.id === id && n.status !== "DELETED");
      const fields = (n: Json, requested: unknown, fallback: string[]) => {
        const names = (asString(requested)?.split(",").map((f) => f.trim()).filter(Boolean)) ?? fallback;
        return Object.fromEntries(["id", ...names].filter((f) => n[f] !== undefined).map((f) => [f, n[f]]));
      };
      const pixelMatch = /^\/(\d+)\/events$/.exec(path);
      if (pixelMatch && method === "POST") return conversions(req, res, state, pixelMatch[1] ?? "");
      const edge = /^\/(act_\d+)\/(campaigns|adsets|ads|adcreatives|insights)$/.exec(path);
      if (edge) {
        const account = edge[1] ?? "";
        if (!ACCOUNTS[account]) return fail(res, missing(account));
        if (edge[2] === "insights" && method === "GET") return insights(req, res, state, state.nodes.filter((n) => n.account === account), { kind: "account", id: account });
        const kind = EDGES[edge[2] as keyof typeof EDGES];
        if (method === "GET") {
          const statuses = list(params.effective_status)?.map(String);
          const rows = state.nodes.filter((n) => n.account === account && n.kind === kind && n.status !== "DELETED" && (!statuses || statuses.includes(String(n.effective_status))))
            .toSorted((a, b) => b.createdMs - a.createdMs || b.id.localeCompare(a.id));
          const limit = Math.min(Math.max(Number(params.limit ?? 25) || 25, 1), 5000);
          const after = asString(params.after) ? rows.findIndex((r) => Buffer.from(r.id).toString("base64url") === params.after) + 1 : 0;
          const data = rows.slice(after, after + limit);
          const cursor = (n?: Node) => (n ? Buffer.from(n.id).toString("base64url") : undefined);
          const next = after + limit < rows.length ? `http://${req.headers.host ?? ""}${req.pathname}?limit=${String(limit)}&after=${String(cursor(data.at(-1)))}` : undefined;
          return sendJson(res, 200, { data: data.map((n) => fields(n, params.fields, [])), paging: { cursors: { before: cursor(data[0]), after: cursor(data.at(-1)) }, ...(next ? { next } : {}) } });
        }
        if (method !== "POST") return fail(res, param("Unsupported method"));
        const name = asString(params.name);
        if (!name) return fail(res, param("The parameter name is required"));
        const status = asString(params.status) ?? "PAUSED";
        if (!STATUSES.slice(0, 2).includes(status)) return fail(res, param(`Param status must be one of {ACTIVE, PAUSED}`));
        const budget = (key: string) => params[key] === undefined ? undefined : String(params[key]);
        for (const key of ["daily_budget", "lifetime_budget"]) if (budget(key) !== undefined && !/^\d+$/.test(budget(key) ?? "")) return fail(res, param(`Param ${key} must be a non-negative integer`));
        const base = { id: idOf(state, ctx.namespace), kind, account, account_id: account.slice(4), name, status, configured_status: status, createdMs: Date.now(),
          created_time: new Date().toISOString().replace(/\.\d+Z$/, "+0000"), updated_time: new Date().toISOString().replace(/\.\d+Z$/, "+0000") } as Node;
        if (kind === "campaign") {
          const objective = asString(params.objective);
          if (!objective || !OBJECTIVES.includes(objective)) return fail(res, param(`Param objective must be one of {${OBJECTIVES.join(", ")}}`));
          const categories = list(params.special_ad_categories);
          if (!categories) return fail(res, { ...param("The parameter special_ad_categories is required"), subcode: 1885419, title: "Special Ad Categories Required", user: "Declare special_ad_categories, using an empty list when none apply." });
          Object.assign(base, { objective, special_ad_categories: categories, buying_type: asString(params.buying_type) ?? "AUCTION", daily_budget: budget("daily_budget"),
            lifetime_budget: budget("lifetime_budget"), effective_status: status });
        } else if (kind === "adset") {
          const campaign = node(asString(params.campaign_id) ?? "");
          if (campaign?.kind !== "campaign" || campaign.account !== account) return fail(res, param("Param campaign_id must be a valid campaign in this ad account"));
          if (!asString(params.billing_event)) return fail(res, param("The parameter billing_event is required"));
          if (campaign.daily_budget === undefined && campaign.lifetime_budget === undefined && budget("daily_budget") === undefined && budget("lifetime_budget") === undefined) {
            return fail(res, { ...param("Ad set budget required"), subcode: 1885621, title: "Budget Required", user: "Set daily_budget or lifetime_budget on the ad set or its campaign." });
          }
          const targeting = asRecord(typeof params.targeting === "string" ? tryParseJsonHeuristic(params.targeting, { forceJson: true }) : params.targeting);
          if (!targeting) return fail(res, param("The parameter targeting is required"));
          Object.assign(base, { campaign_id: campaign.id, billing_event: params.billing_event, optimization_goal: asString(params.optimization_goal) ?? "LINK_CLICKS", targeting,
            daily_budget: budget("daily_budget"), lifetime_budget: budget("lifetime_budget"), bid_amount: params.bid_amount, start_time: params.start_time,
            effective_status: campaign.status === "ACTIVE" ? status : "CAMPAIGN_PAUSED" });
        } else if (kind === "ad") {
          const adset = node(asString(params.adset_id) ?? "");
          if (adset?.kind !== "adset" || adset.account !== account) return fail(res, param("Param adset_id must be a valid ad set in this ad account"));
          const creative = asRecord(typeof params.creative === "string" ? tryParseJsonHeuristic(params.creative, { forceJson: true }) : params.creative);
          const creativeNode = node(asString(creative?.creative_id) ?? "");
          if (creativeNode?.kind !== "adcreative") return fail(res, param("Param creative must reference an existing creative_id"));
          Object.assign(base, { adset_id: adset.id, campaign_id: adset.campaign_id, creative: { id: creativeNode.id },
            effective_status: node(String(adset.campaign_id))?.status !== "ACTIVE" ? "CAMPAIGN_PAUSED" : adset.status !== "ACTIVE" ? "ADSET_PAUSED" : status });
        } else {
          Object.assign(base, { object_story_spec: asRecord(params.object_story_spec) ?? tryParseJsonHeuristic(String(params.object_story_spec ?? "{}"), { forceJson: true }), status: "ACTIVE" });
        }
        state.nodes.push(base);
        return sendJson(res, 200, { id: base.id });
      }
      const one = /^\/(\d+)(\/insights)?$/.exec(path);
      if (one) {
        const found = node(one[1] ?? "");
        if (!found) return fail(res, missing(one[1] ?? ""));
        if (one[2] && method === "GET") return insights(req, res, state, state.nodes.filter((n) => n.id === found.id || n.campaign_id === found.id || n.adset_id === found.id), found);
        if (one[2]) return fail(res, param("Unsupported method"));
        if (method === "GET") return sendJson(res, 200, fields(found, params.fields, []));
        if (method === "DELETE") {
          Object.assign(found, { status: "DELETED", effective_status: "DELETED" });
          return sendJson(res, 200, { success: true });
        }
        if (method === "POST") {
          const status = asString(params.status);
          if (status !== undefined && !STATUSES.includes(status)) return fail(res, param(`Param status must be one of {${STATUSES.join(", ")}}`));
          for (const key of ["name", "daily_budget", "lifetime_budget", "status"]) if (params[key] !== undefined) found[key] = String(params[key]);
          if (status) Object.assign(found, { configured_status: status, effective_status: status });
          for (const child of state.nodes.filter((n) => n.campaign_id === found.id || n.adset_id === found.id)) {
            const campaign = node(String(child.campaign_id));
            const adset = child.kind === "ad" ? node(String(child.adset_id)) : undefined;
            child.effective_status = campaign?.status !== "ACTIVE" ? "CAMPAIGN_PAUSED" : adset && adset.status !== "ACTIVE" ? "ADSET_PAUSED" : child.status;
          }
          found.updated_time = new Date().toISOString().replace(/\.\d+Z$/, "+0000");
          return sendJson(res, 200, { success: true });
        }
      }
      const account = /^\/(act_\d+)$/.exec(path);
      if (account && method === "GET") {
        const found = ACCOUNTS[account[1] ?? ""];
        if (!found) return fail(res, missing(account[1] ?? ""));
        return sendJson(res, 200, fields({ id: account[1], account_id: account[1]?.slice(4), ...found }, params.fields, []));
      }
      return fail(res, { code: 2500, message: `Unknown path components: ${path}`, type: "OAuthException" });
    },
  });
}

function insights(req: ParsedRequest, res: ServerResponse, state: MetaAdsEmulatorState, scope: Node[], target: { kind: string; id: string }) {
  const params = req.params;
  const requested = asString(params.fields)?.split(",").map((f) => f.trim()).filter(Boolean) ?? ["impressions", "spend", "date_start", "date_stop"];
  const unknown = requested.find((f) => !METRICS.includes(f) && !IDENTITY.includes(f));
  if (unknown) return fail(res, param(`${unknown} is not valid for fields param. please check https://developers.facebook.com/docs/marketing-api/reference/ads-insights/ for all valid values`));
  const level = asString(params.level) ?? (target.kind === "account" ? "account" : target.kind);
  if (!["account", "campaign", "adset", "ad"].includes(level)) return fail(res, param("Param level must be one of {ad, adset, campaign, account}"));
  const ads = scope.filter((n) => n.kind === "ad");
  const created = Math.min(Date.now(), ...scope.map((n) => n.createdMs));
  const window = range(params, created);
  if (!Array.isArray(window)) return fail(res, window);
  const increment = params.time_increment === undefined || params.time_increment === "all_days" ? 0 : Number(params.time_increment);
  if (!Number.isInteger(increment) || increment < 0 || increment > 90) return fail(res, param("Param time_increment must be an integer between 1 and 90 or all_days"));
  const node = (id: unknown) => state.nodes.find((n) => n.id === id);
  const buckets = new Map<string, { key: Json; start: string; stop: string; impressions: number; clicks: number; reach: number; spend: number }>();
  const days = daysBetween(...window);
  for (const ad of ads) {
    const campaign = node(ad.campaign_id);
    const adset = node(ad.adset_id);
    for (const [index, date] of days.entries()) {
      if (date < day(ad.createdMs) || date > day(Date.now()) || ad.effective_status !== "ACTIVE") continue;
      const owner = level === "campaign" ? campaign : level === "adset" ? adset : level === "ad" ? ad : undefined;
      const key: Json = { account_id: ad.account_id, account_name: ACCOUNTS[ad.account]?.name, ...(owner ? { [`${level}_id`]: owner.id, [`${level}_name`]: owner.name } : {}),
        ...(level === "ad" || level === "adset" ? { campaign_id: campaign?.id, campaign_name: campaign?.name } : {}), ...(level === "ad" ? { adset_id: adset?.id, adset_name: adset?.name } : {}) };
      const slot = increment === 0 ? 0 : Math.floor(index / increment);
      const start = increment === 0 ? window[0] : days[slot * increment] ?? date;
      const stop = increment === 0 ? window[1] : days[Math.min(days.length - 1, slot * increment + increment - 1)] ?? date;
      const id = `${String(owner?.id ?? ad.account)}:${start}`;
      const bucket = buckets.get(id) ?? { key, start, stop, impressions: 0, clicks: 0, reach: 0, spend: 0 };
      const seed = `${ad.id}:${date}`;
      const impressions = metric(`${seed}:imp`, 800, 2400);
      const clicks = metric(`${seed}:clk`, 8, 64);
      bucket.impressions += impressions;
      bucket.clicks += clicks;
      bucket.reach += Math.round(impressions * 0.82);
      bucket.spend += clicks * 0.41;
      buckets.set(id, bucket);
    }
  }
  const rows = [...buckets.values()].map((b) => {
    const values: Json = { ...b.key, impressions: String(b.impressions), clicks: String(b.clicks), reach: String(b.reach), spend: b.spend.toFixed(2),
      ctr: String(b.impressions ? (b.clicks / b.impressions) * 100 : 0), cpc: String(b.clicks ? b.spend / b.clicks : 0), cpm: String(b.impressions ? (b.spend / b.impressions) * 1000 : 0),
      frequency: String(b.reach ? b.impressions / b.reach : 0), date_start: b.start, date_stop: b.stop };
    return Object.fromEntries([...requested, "date_start", "date_stop"].filter((f) => values[f] !== undefined).map((f) => [f, values[f]]));
  });
  return sendJson(res, 200, { data: rows, paging: { cursors: { before: "MAZDZD", after: "MAZDZD" } } });
}

function conversions(req: ParsedRequest, res: ServerResponse, state: MetaAdsEmulatorState, pixel: string) {
  if (!PIXELS.includes(pixel)) return fail(res, missing(pixel));
  const events = list(req.params.data);
  const reject = (index: number, user: string, subcode = 2804050) => fail(res, { code: 100, subcode, message: "Invalid parameter", title: "Invalid parameter", user: `data[${String(index)}]: ${user}` });
  if (!events || events.length === 0) return fail(res, param("The parameter data is required"));
  if (events.length > 1000) return fail(res, { ...param("data may contain at most 1000 events"), subcode: 2804001 });
  const nowSeconds = Math.floor(Date.now() / 1000);
  for (const [index, raw] of events.entries()) {
    const event = asRecord(raw);
    if (!event || typeof event.event_name !== "string") return reject(index, "event_name is required");
    const time = Number(event.event_time);
    if (!Number.isInteger(time)) return reject(index, "event_time must be a Unix timestamp in seconds");
    if (time < nowSeconds - 7 * 86_400) return reject(index, "event_time is more than 7 days in the past", 2804003);
    if (time > nowSeconds + 60) return reject(index, "event_time is in the future", 2804004);
    if (!SOURCES.includes(String(event.action_source))) return reject(index, `action_source must be one of ${SOURCES.join(", ")}`);
    const user = asRecord(event.user_data);
    if (!user || !["em", "ph", "external_id", "fbc", "fbp", "client_ip_address", "client_user_agent", "madid", "fn", "ln"].some((k) => user[k] !== undefined)) {
      return reject(index, "user_data must contain at least one customer information parameter", 2804019);
    }
    if (event.action_source === "website" && typeof user.client_user_agent !== "string") return reject(index, "client_user_agent is required for website events", 2804037);
    for (const k of ["em", "ph"]) {
      const values = Array.isArray(user[k]) ? user[k] : user[k] === undefined ? [] : [user[k]];
      if (values.some((v) => typeof v !== "string" || !/^[0-9a-f]{64}$/.test(v))) return reject(index, `user_data.${k} must be SHA-256 hashed`, 2804024);
    }
  }
  const test = typeof req.params.test_event_code === "string";
  const pixelState = state.pixels[pixel] ?? { received: 0, deduplicated: 0, test: 0, events: [] };
  state.pixels[pixel] = pixelState;
  for (const raw of events) {
    const event = asRecord(raw) ?? {};
    const at = Number(event.event_time) * 1000;
    const key = `${String(event.event_name)}:${String(event.event_id ?? "")}`;
    pixelState.received += 1;
    if (test) pixelState.test += 1;
    if (event.event_id !== undefined && pixelState.events.some((e) => e.key === key && e.test === test && Math.abs(e.at - at) <= 48 * 3_600_000)) pixelState.deduplicated += 1;
    else pixelState.events.push({ key, at, test });
  }
  return sendJson(res, 200, { events_received: events.length, messages: [], fbtrace_id: trace(`${pixel}:${String(pixelState.received)}`) });
}
