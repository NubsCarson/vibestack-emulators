import { asNumber, asRecord, asString, sendJson, tryParseJsonHeuristic, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { isMarker } from "../data/markers.ts";
import { body, createLoopbackService, day, daysBetween, digest, metric, type Json } from "./commerce.ts";

export interface TikTokAdsEmulatorState {
  seq: number;
  campaigns: Json[];
  events: { pixel: string; key: string; test: boolean }[];
  received: number;
  deduplicated: number;
}

const ADVERTISERS = ["7000000000000000001"];
const PIXELS = ["CSIMPIXEL00000000001"];
const OBJECTIVES = ["REACH", "TRAFFIC", "VIDEO_VIEWS", "LEAD_GENERATION", "ENGAGEMENT", "APP_PROMOTION", "WEB_CONVERSIONS", "PRODUCT_SALES"];
const BUDGET_MODES = ["BUDGET_MODE_INFINITE", "BUDGET_MODE_DAY", "BUDGET_MODE_TOTAL"];
const METRICS = ["spend", "impressions", "clicks", "ctr", "cpc", "cpm", "reach", "conversion", "campaign_name"];
const EVENT_SOURCES = ["web", "app", "offline", "crm"];

const json = (value: unknown) => (typeof value === "string" ? tryParseJsonHeuristic(value, { forceJson: true }) : value);
const stamp = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

export async function createTikTokAdsEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<TikTokAdsEmulatorState>> {
  return createLoopbackService<TikTokAdsEmulatorState>({
    options,
    createInitial: () => ({
      seq: 0, events: [], received: 0, deduplicated: 0,
      campaigns: [{ campaign_id: "1800000000000000001", advertiser_id: ADVERTISERS[0], campaign_name: "Fictional Summer Launch", objective_type: "TRAFFIC", budget_mode: "BUDGET_MODE_DAY",
        budget: 100, operation_status: "ENABLE", secondary_status: "CAMPAIGN_STATUS_ENABLE", create_time: stamp(Date.now() - 45 * 86_400_000), modify_time: stamp(Date.now() - 45 * 86_400_000), is_new_structure: true }],
    }),
    onRequest: (req, res, ctx) => {
      const state = ctx.getState();
      const requestId = `${day(Date.now()).replaceAll("-", "")}${digest(`${ctx.namespace}:${String(++state.seq)}`, 18).toUpperCase()}`;
      const reply = (code: number, message: string, data: unknown = {}) => sendJson(res, 200, { code, message, request_id: requestId, data }, { "x-tt-logid": requestId });
      const token = req.headers["access-token"];
      if (!token) return reply(40104, "Access token is null, please check and try again.");
      if (!isMarker("tiktok-ads", req.method, req.pathname, "access-token", token)) return reply(40105, "Access token is incorrect or has been revoked.");
      const path = req.pathname.replace(/^\/open_api\/v1\.3/, "");
      const input = req.method === "GET" ? req.query as Json : body(req);
      if (path === "/event/track/" && req.method === "POST") {
        if (!EVENT_SOURCES.includes(String(input.event_source))) return reply(40002, `event_source: must be one of ${EVENT_SOURCES.join(", ")}`);
        const pixel = asString(input.event_source_id);
        if (!pixel || !PIXELS.includes(pixel)) return reply(40002, "event_source_id: invalid pixel code or event set id");
        const data = Array.isArray(input.data) ? input.data.map((d) => asRecord(d)) : [];
        if (data.length === 0 || data.length > 1000) return reply(40002, "data: must contain between 1 and 1000 events");
        const nowSeconds = Math.floor(Date.now() / 1000);
        for (const [index, event] of data.entries()) {
          if (!event || typeof event.event !== "string") return reply(40002, `data[${String(index)}].event: required`);
          const time = asNumber(event.event_time);
          if (time === undefined || !Number.isInteger(time)) return reply(40002, `data[${String(index)}].event_time: must be a Unix timestamp in seconds`);
          if (time < nowSeconds - 7 * 86_400) return reply(40002, `data[${String(index)}].event_time: events older than 7 days are not accepted`);
          const user = asRecord(event.user);
          for (const key of ["email", "phone", "external_id"]) {
            const value = user?.[key];
            const values = Array.isArray(value) ? value : value === undefined ? [] : [value];
            if (values.some((v) => typeof v !== "string" || !/^[0-9a-f]{64}$/.test(v))) return reply(40002, `data[${String(index)}].user.${key}: must be SHA-256 hashed`);
          }
        }
        const test = typeof input.test_event_code === "string";
        for (const event of data) {
          state.received += 1;
          const key = `${String(event?.event)}:${String(event?.event_id ?? "")}`;
          if (event?.event_id !== undefined && state.events.some((e) => e.pixel === pixel && e.key === key && e.test === test)) state.deduplicated += 1;
          else state.events.push({ pixel, key, test });
        }
        return reply(0, "OK");
      }
      const advertiser = asString(input.advertiser_id);
      if (!advertiser) return reply(40002, "advertiser_id: Missing data for required field.");
      if (!ADVERTISERS.includes(advertiser)) return reply(40001, `No permission to operate advertiser ${advertiser}.`);
      const owned = state.campaigns.filter((c) => c.advertiser_id === advertiser && c.operation_status !== "DELETE");
      if (path === "/campaign/create/" && req.method === "POST") {
        const name = asString(input.campaign_name);
        if (!name) return reply(40002, "campaign_name: Missing data for required field.");
        if (name.length > 512) return reply(40002, "campaign_name: Length must be at most 512 characters.");
        if (owned.some((c) => c.campaign_name === name)) return reply(40002, "Campaign name already exists. Please use another name.");
        const objective = asString(input.objective_type);
        if (!objective || !OBJECTIVES.includes(objective)) return reply(40002, `objective_type: Must be one of: ${OBJECTIVES.join(", ")}.`);
        const mode = asString(input.budget_mode) ?? "BUDGET_MODE_INFINITE";
        if (!BUDGET_MODES.includes(mode)) return reply(40002, `budget_mode: Must be one of: ${BUDGET_MODES.join(", ")}.`);
        const budget = asNumber(input.budget);
        if (mode !== "BUDGET_MODE_INFINITE" && (budget === undefined || budget < 50)) return reply(40002, "budget: The budget must be at least 50.");
        const status = asString(input.operation_status) ?? "ENABLE";
        if (!["ENABLE", "DISABLE"].includes(status)) return reply(40002, "operation_status: Must be one of: ENABLE, DISABLE.");
        const at = stamp(Date.now());
        const campaign = { campaign_id: `18${String(Number.parseInt(digest(`${ctx.namespace}:campaign:${String(state.seq)}`, 12), 16)).padStart(17, "0").slice(0, 17)}`, advertiser_id: advertiser,
          campaign_name: name, objective_type: objective, budget_mode: mode, budget: mode === "BUDGET_MODE_INFINITE" ? 0 : budget, operation_status: status,
          secondary_status: status === "ENABLE" ? "CAMPAIGN_STATUS_ENABLE" : "CAMPAIGN_STATUS_DISABLE", create_time: at, modify_time: at, is_new_structure: true };
        state.campaigns.push(campaign);
        return reply(0, "OK", campaign);
      }
      if (path === "/campaign/get/" && req.method === "GET") {
        const filtering = asRecord(json(input.filtering)) ?? {};
        const ids = Array.isArray(filtering.campaign_ids) ? filtering.campaign_ids.map(String) : undefined;
        const page = Number(input.page ?? 1);
        const size = Number(input.page_size ?? 10);
        if (!Number.isInteger(page) || page < 1 || !Number.isInteger(size) || size < 1 || size > 1000) return reply(40002, "page_size: Must be between 1 and 1000.");
        const list = owned.filter((c) => (!ids || ids.includes(String(c.campaign_id))) && (filtering.campaign_name === undefined || String(c.campaign_name).includes(String(filtering.campaign_name))) &&
          (filtering.objective_type === undefined || c.objective_type === filtering.objective_type));
        return reply(0, "OK", { list: list.slice((page - 1) * size, page * size), page_info: { page, page_size: size, total_number: list.length, total_page: Math.ceil(list.length / size) } });
      }
      if (path === "/campaign/status/update/" && req.method === "POST") {
        const ids = Array.isArray(input.campaign_ids) ? input.campaign_ids.map(String) : [];
        const status = asString(input.operation_status);
        if (ids.length === 0) return reply(40002, "campaign_ids: Missing data for required field.");
        if (!status || !["ENABLE", "DISABLE", "DELETE"].includes(status)) return reply(40002, "operation_status: Must be one of: ENABLE, DISABLE, DELETE.");
        const missing = ids.find((id) => !owned.some((c) => c.campaign_id === id));
        if (missing) return reply(40002, `Campaign ${missing} does not exist.`);
        for (const c of owned.filter((x) => ids.includes(String(x.campaign_id)))) {
          Object.assign(c, { operation_status: status, secondary_status: status === "ENABLE" ? "CAMPAIGN_STATUS_ENABLE" : status === "DISABLE" ? "CAMPAIGN_STATUS_DISABLE" : "CAMPAIGN_STATUS_DELETE", modify_time: stamp(Date.now()) });
        }
        return reply(0, "OK", { campaign_ids: ids, status });
      }
      if (path === "/report/integrated/get/" && req.method === "GET") return report(input, owned, reply);
      return sendJson(res, 404, { code: 40400, message: "Not Found", request_id: requestId, data: {} });
    },
  });
}

function report(input: Json, campaigns: Json[], reply: (code: number, message: string, data?: unknown) => void) {
  if (input.report_type !== "BASIC") return reply(40002, "report_type: Must be one of: BASIC, AUDIENCE, PLAYABLE_MATERIAL, CATALOG.");
  const level = asString(input.data_level) ?? "AUCTION_ADVERTISER";
  if (!["AUCTION_ADVERTISER", "AUCTION_CAMPAIGN"].includes(level)) return reply(40002, "data_level: Must be one of: AUCTION_ADVERTISER, AUCTION_CAMPAIGN.");
  const dimensions = json(input.dimensions);
  const metrics = json(input.metrics) ?? ["spend", "impressions"];
  if (!Array.isArray(dimensions) || dimensions.length === 0) return reply(40002, "dimensions: Missing data for required field.");
  const allowed = level === "AUCTION_CAMPAIGN" ? ["campaign_id", "stat_time_day"] : ["advertiser_id", "stat_time_day"];
  const wrong = dimensions.find((d) => !allowed.includes(String(d)));
  if (wrong !== undefined) return reply(40002, `dimensions: ${String(wrong)} is not supported for data_level ${level}.`);
  if (!Array.isArray(metrics) || metrics.some((m) => !METRICS.includes(String(m)))) return reply(40002, `metrics: Must be a list containing: ${METRICS.join(", ")}.`);
  const lifetime = input.query_lifetime === true || input.query_lifetime === "true";
  if (lifetime && dimensions.includes("stat_time_day")) return reply(40002, "stat_time_day cannot be used when query_lifetime is true.");
  const [start, end] = [asString(input.start_date), asString(input.end_date)];
  if (!lifetime && (!start || !end || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end)) return reply(40002, "start_date and end_date are required in YYYY-MM-DD format.");
  if (!lifetime && dimensions.includes("stat_time_day") && daysBetween(start ?? "", end ?? "").length > 30) return reply(40002, "The time span cannot exceed 30 days when stat_time_day is a dimension.");
  const today = day(Date.now());
  const rows = new Map<string, { dimensions: Json; spend: number; impressions: number; clicks: number; conversion: number; name: string }>();
  for (const c of campaigns.filter((x) => x.operation_status === "ENABLE")) {
    const created = String(c.create_time).slice(0, 10);
    for (const date of daysBetween(lifetime ? created : start ?? today, lifetime ? today : end ?? today)) {
      if (date < created || date > today) continue;
      const dims: Json = Object.fromEntries(dimensions.map((d) => [d, d === "stat_time_day" ? `${date} 00:00:00` : d === "campaign_id" ? c.campaign_id : c.advertiser_id]));
      const key = JSON.stringify(dims);
      const row = rows.get(key) ?? { dimensions: dims, spend: 0, impressions: 0, clicks: 0, conversion: 0, name: String(c.campaign_name) };
      const seed = `${String(c.campaign_id)}:${date}`;
      const clicks = metric(`${seed}:clk`, 15, 120);
      row.impressions += metric(`${seed}:imp`, 1200, 5200);
      row.clicks += clicks;
      row.spend += clicks * 0.29;
      row.conversion += metric(`${seed}:conv`, 0, 6);
      rows.set(key, row);
    }
  }
  const page = Number(input.page ?? 1);
  const size = Number(input.page_size ?? 10);
  const list = [...rows.values()].map((r) => {
    const all: Json = { spend: r.spend.toFixed(2), impressions: String(r.impressions), clicks: String(r.clicks), ctr: (r.impressions ? (r.clicks / r.impressions) * 100 : 0).toFixed(2),
      cpc: (r.clicks ? r.spend / r.clicks : 0).toFixed(2), cpm: (r.impressions ? (r.spend / r.impressions) * 1000 : 0).toFixed(2), reach: String(Math.round(r.impressions * 0.7)),
      conversion: String(r.conversion), campaign_name: r.name };
    return { dimensions: r.dimensions, metrics: Object.fromEntries(metrics.map((m) => [String(m), all[String(m)]])) };
  });
  return reply(0, "OK", { list: list.slice((page - 1) * size, page * size), page_info: { page, page_size: size, total_number: list.length, total_page: Math.ceil(list.length / size) } });
}
