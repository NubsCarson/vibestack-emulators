import type { ServerResponse } from "node:http";
import { asNumber, asRecord, asString, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { isMarker } from "../data/markers.ts";
import { body, createLoopbackService, digest, now, type Json } from "./commerce.ts";

export interface RedditAdsEmulatorState {
  seq: number;
  campaigns: Json[];
  conversions: { pixel: string; key: string; test: boolean }[];
  received: number;
  deduplicated: number;
}

const ACCOUNTS = ["a2_fictional01"];
const PIXELS = ["a2_fictionalpx1"];
const OBJECTIVES = ["IMPRESSIONS", "CLICKS", "CONVERSIONS", "VIDEO_VIEWABLE_IMPRESSIONS", "APP_INSTALLS", "CATALOG_SALES", "LEAD_GENERATION"];
const TRACKING = ["PAGE_VISIT", "VIEW_CONTENT", "SEARCH", "ADD_TO_CART", "ADD_TO_WISHLIST", "PURCHASE", "LEAD", "SIGN_UP", "CUSTOM"];
const SOURCES = ["WEBSITE", "APP", "PHYSICAL_STORE", "OTHER"];
type Field = { field: string; message: string };

const fail = (res: ServerResponse, status: number, code: string, message: string, fields: Field[] = []) =>
  sendJson(res, status, { error: { code, message, ...(fields.length ? { fields } : {}) } });

function campaignProblem(input: Json, creating: boolean): Field | undefined {
  if (creating && (typeof input.name !== "string" || input.name === "")) return { field: "name", message: "This field is required." };
  if (input.name !== undefined && (typeof input.name !== "string" || input.name.length > 255)) return { field: "name", message: "Must be a string of at most 255 characters." };
  if ((creating || input.objective !== undefined) && !OBJECTIVES.includes(String(input.objective))) return { field: "objective", message: `Must be one of ${OBJECTIVES.join(", ")}.` };
  if (input.configured_status !== undefined && !["ACTIVE", "PAUSED", "ARCHIVED"].includes(String(input.configured_status))) return { field: "configured_status", message: "Must be one of ACTIVE, PAUSED, ARCHIVED." };
  if (input.spend_cap !== undefined && input.spend_cap !== null && !Number.isInteger(input.spend_cap)) return { field: "spend_cap", message: "Must be an integer number of microcurrency units." };
  return undefined;
}

export async function createRedditAdsEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<RedditAdsEmulatorState>> {
  return createLoopbackService<RedditAdsEmulatorState>({
    options,
    createInitial: () => ({ seq: 0, campaigns: [], conversions: [], received: 0, deduplicated: 0 }),
    onRequest: (req, res, ctx) => {
      const auth = req.headers.authorization;
      if (!auth?.startsWith("Bearer ")) return fail(res, 401, "UNAUTHORIZED", "Missing bearer token.");
      if (!isMarker("reddit-ads", req.method, req.pathname, "authorization", auth)) return fail(res, 401, "UNAUTHORIZED", "Invalid or expired access token.");
      const state = ctx.getState();
      const { pathname: path, method } = req;
      const data = asRecord(body(req).data);
      const conversions = /^\/api\/v3\/pixels\/([\w-]+)\/conversion_events$/.exec(path);
      if (conversions && method === "POST") {
        const pixel = conversions[1] ?? "";
        if (!PIXELS.includes(pixel)) return fail(res, 404, "NOT_FOUND", `Pixel ${pixel} not found.`);
        const events = Array.isArray(data?.events) ? data.events.map((e) => asRecord(e)) : undefined;
        if (!events || events.length === 0) return fail(res, 400, "VALIDATION_ERROR", "Invalid request.", [{ field: "data.events", message: "This field is required." }]);
        if (events.length > 1000) return fail(res, 400, "VALIDATION_ERROR", "Invalid request.", [{ field: "data.events", message: "At most 1000 events per request." }]);
        const oldest = Date.now() - 7 * 86_400_000;
        for (const [index, event] of events.entries()) {
          const at = typeof event?.event_at === "string" ? Date.parse(event.event_at) : asNumber(event?.event_at);
          const type = asRecord(event?.type);
          const problem: Field | undefined = !event ? { field: `data.events[${String(index)}]`, message: "Must be an object." }
            : at === undefined || Number.isNaN(at) ? { field: `data.events[${String(index)}].event_at`, message: "Must be an ISO 8601 timestamp or epoch milliseconds." }
              : at < oldest ? { field: `data.events[${String(index)}].event_at`, message: "Events older than 7 days are not accepted." }
                : !SOURCES.includes(String(event.action_source)) ? { field: `data.events[${String(index)}].action_source`, message: `Must be one of ${SOURCES.join(", ")}.` }
                  : !TRACKING.includes(String(type?.tracking_type)) ? { field: `data.events[${String(index)}].type.tracking_type`, message: `Must be one of ${TRACKING.join(", ")}.` }
                    : type?.tracking_type === "CUSTOM" && typeof type.custom_event_name !== "string" ? { field: `data.events[${String(index)}].type.custom_event_name`, message: "Required for CUSTOM events." }
                      : undefined;
          if (problem) return fail(res, 400, "VALIDATION_ERROR", "Invalid request.", [problem]);
        }
        const test = typeof data?.test_id === "string";
        for (const event of events) {
          const type = asRecord(event?.type);
          const id = asString(asRecord(event?.metadata)?.conversion_id);
          const key = `${String(type?.tracking_type)}:${String(type?.custom_event_name ?? "")}:${id ?? ""}`;
          state.received += 1;
          if (id && state.conversions.some((c) => c.pixel === pixel && c.key === key && c.test === test)) state.deduplicated += 1;
          else state.conversions.push({ pixel, key, test });
        }
        return sendJson(res, 200, { data: { message: `Successfully processed ${String(events.length)} conversion events.`, test_mode: test } });
      }
      const collection = /^\/api\/v3\/ad_accounts\/([\w-]+)\/campaigns$/.exec(path);
      if (collection) {
        const account = collection[1] ?? "";
        if (!ACCOUNTS.includes(account)) return fail(res, 404, "NOT_FOUND", `Ad account ${account} not found.`);
        if (method === "GET") {
          const size = Number(req.query["page.size"] ?? 100);
          if (!Number.isInteger(size) || size < 1 || size > 1000) return fail(res, 400, "VALIDATION_ERROR", "Invalid request.", [{ field: "page.size", message: "Must be between 1 and 1000." }]);
          const owned = state.campaigns.filter((c) => c.ad_account_id === account && c.configured_status !== "DELETED");
          const offset = Number(req.query["page.token"] ? Buffer.from(req.query["page.token"], "base64url").toString() : 0) || 0;
          const token = offset + size < owned.length ? Buffer.from(String(offset + size)).toString("base64url") : undefined;
          return sendJson(res, 200, { data: owned.slice(offset, offset + size), pagination: { next_url: token ? `http://${req.headers.host ?? ""}${path}?page.size=${String(size)}&page.token=${token}` : null } });
        }
        if (method === "POST") {
          if (!data) return fail(res, 400, "VALIDATION_ERROR", "Invalid request.", [{ field: "data", message: "This field is required." }]);
          const problem = campaignProblem(data, true);
          if (problem) return fail(res, 400, "VALIDATION_ERROR", "Invalid request.", [problem]);
          const at = now();
          const status = String(data.configured_status ?? "PAUSED");
          const campaign: Json = { id: String(Number.parseInt(digest(`${ctx.namespace}:campaign:${String(++state.seq)}`, 12), 16)), ad_account_id: account, name: data.name,
            objective: data.objective, configured_status: status, effective_status: status === "ACTIVE" ? "ACTIVE" : status, spend_cap: data.spend_cap ?? null,
            funding_instrument_id: data.funding_instrument_id ?? null, special_ad_categories: data.special_ad_categories ?? ["NONE"], app_id: null, created_at: at, modified_at: at };
          state.campaigns.push(campaign);
          return sendJson(res, 200, { data: campaign });
        }
      }
      const one = /^\/api\/v3\/campaigns\/(\d+)$/.exec(path);
      if (one && (method === "GET" || method === "PATCH")) {
        const campaign = state.campaigns.find((c) => c.id === one[1]);
        if (!campaign) return fail(res, 404, "NOT_FOUND", `Campaign ${one[1] ?? ""} not found.`);
        if (method === "GET") return sendJson(res, 200, { data: campaign });
        if (!data) return fail(res, 400, "VALIDATION_ERROR", "Invalid request.", [{ field: "data", message: "This field is required." }]);
        const problem = campaignProblem(data, false);
        if (problem) return fail(res, 400, "VALIDATION_ERROR", "Invalid request.", [problem]);
        for (const key of ["name", "configured_status", "spend_cap", "funding_instrument_id"]) if (data[key] !== undefined) campaign[key] = data[key];
        Object.assign(campaign, { effective_status: campaign.configured_status, modified_at: now() });
        return sendJson(res, 200, { data: campaign });
      }
      return fail(res, 404, "NOT_FOUND", `No route for ${method} ${path}.`);
    },
  });
}
