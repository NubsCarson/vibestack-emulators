import type { ServerResponse } from "node:http";
import { asRecord, asString, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { isMarker } from "../data/markers.ts";
import { body, createLoopbackService, day, daysBetween, digest, metric, type Json } from "./commerce.ts";

type Row = Record<string, Json>;
type Condition = { field: string; op: string; values: string[] };
type Query = { resource: string; fields: string[]; where: Condition[]; order: [string, boolean][]; limit?: number };
type Failure = { code: Record<string, string>; message: string; index?: number; field?: string };
export interface GoogleAdsEmulatorState {
  seq: number;
  budgets: Json[];
  campaigns: Json[];
  conversions: Json[];
}

const CUSTOMERS: Record<string, Json> = {
  "1234567890": { descriptive_name: "Fictional Outfitters", currency_code: "USD", time_zone: "America/Los_Angeles", manager: false },
  "9876543210": { descriptive_name: "Fictional Agency (manager)", currency_code: "USD", time_zone: "America/New_York", manager: true },
};
const CONVERSION_ACTIONS = [{ id: "987654321", name: "Fictional purchase", type: "UPLOAD_CLICKS", status: "ENABLED", category: "PURCHASE" }];
const FIELDS: Record<string, string[]> = {
  customer: ["id", "descriptive_name", "currency_code", "time_zone", "manager", "resource_name"],
  campaign: ["id", "name", "status", "advertising_channel_type", "campaign_budget", "start_date", "end_date", "bidding_strategy_type", "resource_name"],
  campaign_budget: ["id", "name", "amount_micros", "delivery_method", "explicitly_shared", "status", "resource_name"],
  conversion_action: ["id", "name", "type", "status", "category", "resource_name"],
};
const METRICS = ["impressions", "clicks", "cost_micros", "conversions", "conversions_value", "ctr", "average_cpc"];
const SEGMENTED = ["customer", "campaign"];
const CHANNELS = ["SEARCH", "DISPLAY", "SHOPPING", "VIDEO", "MULTI_CHANNEL", "PERFORMANCE_MAX", "DEMAND_GEN"];
const STATUSES = ["ENABLED", "PAUSED", "REMOVED"];
const BIDDING: Record<string, string> = { manualCpc: "MANUAL_CPC", maximizeConversions: "MAXIMIZE_CONVERSIONS", maximizeConversionValue: "MAXIMIZE_CONVERSION_VALUE",
  targetSpend: "TARGET_SPEND", targetCpa: "TARGET_CPA", targetRoas: "TARGET_ROAS", manualCpm: "MANUAL_CPM" };

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

function errorBody(version: string, status: number, grpc: string, message: string, failures: Failure[], requestId: string) {
  return { error: { code: status, message, status: grpc, details: [{ "@type": `type.googleapis.com/google.ads.googleads.${version}.errors.GoogleAdsFailure`,
    errors: failures.map((f) => ({ errorCode: f.code, message: f.message, ...(f.index === undefined ? {} : { location: { fieldPathElements: [{ fieldName: f.field ?? "operations", index: f.index }] } }) })),
    requestId }] } };
}

function tokenize(text: string): string[] | undefined {
  const tokens = text.match(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[A-Za-z_][\w.]*|-?\d+(?:\.\d+)?|!=|>=|<=|[=<>(),]/g);
  return tokens && tokens.join("").replace(/\s/g, "") === text.replace(/\s/g, "").replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, (m) => m.replace(/\s/g, "")) ? tokens : undefined;
}

export function parseGaql(text: string): Query | Failure {
  const tokens = tokenize(text.trim());
  const bad = (message: string, code = "UNEXPECTED_INPUT"): Failure => ({ code: { queryError: code }, message });
  if (!tokens) return bad("Error in query: unexpected input.");
  let i = 0;
  const peek = () => tokens[i]?.toUpperCase();
  const take = () => tokens[i++] ?? "";
  const expect = (word: string) => (peek() === word ? (i++, true) : false);
  if (!expect("SELECT")) return bad("Error in query: expected SELECT.", "EXPECTED_SELECT");
  const fields: string[] = [];
  do fields.push(take()); while (expect(","));
  if (!expect("FROM")) return bad("Error in query: expected FROM.", "EXPECTED_FROM");
  const resource = take();
  const where: Condition[] = [];
  if (expect("WHERE")) {
    do {
      const field = take();
      let op = take().toUpperCase();
      if (op === "NOT" && expect("IN")) op = "NOT IN";
      if (op === "IS") op = expect("NOT") ? "IS NOT NULL" : "IS NULL";
      if (op.startsWith("IS") && !expect("NULL")) return bad("Error in query: expected NULL.");
      const values: string[] = [];
      const value = () => take().replace(/^['"]|['"]$/g, "");
      if (op === "IN" || op === "NOT IN") {
        if (!expect("(")) return bad("Error in query: expected (.");
        do values.push(value()); while (expect(","));
        if (!expect(")")) return bad("Error in query: expected ).");
      } else if (op === "BETWEEN") {
        values.push(value());
        if (!expect("AND")) return bad("Error in query: expected AND.");
        values.push(value());
      } else if (!op.startsWith("IS")) {
        if (!["=", "!=", ">", ">=", "<", "<=", "LIKE", "DURING"].includes(op)) return bad(`Error in query: unsupported operator ${op}.`, "INVALID_OPERATOR");
        values.push(value());
      }
      where.push({ field, op, values });
    } while (expect("AND"));
  }
  const order: [string, boolean][] = [];
  if (expect("ORDER")) {
    if (!expect("BY")) return bad("Error in query: expected BY.");
    do {
      const field = take();
      order.push([field, expect("DESC") ? true : (expect("ASC"), false)]);
    } while (expect(","));
  }
  let limit: number | undefined;
  if (expect("LIMIT")) {
    limit = Number(take());
    if (!Number.isInteger(limit) || limit < 1) return bad("Error in query: LIMIT must be a positive integer.", "LIMIT_VALUE_MUST_BE_POSITIVE");
  }
  if (i < tokens.length) return bad(`Error in query: unexpected input ${tokens[i] ?? ""}.`);
  const known = FIELDS[resource];
  if (!known) return bad(`Error in query: unrecognized resource ${resource}.`, "INVALID_RESOURCE_NAME");
  for (const field of [...fields, ...where.map((w) => w.field), ...order.map(([f]) => f)]) {
    const [scope, name] = [field.slice(0, field.lastIndexOf(".")), field.slice(field.lastIndexOf(".") + 1)];
    const ok = (scope === resource && known.includes(name)) || (SEGMENTED.includes(resource) && ((scope === "metrics" && METRICS.includes(name)) || field === "segments.date"));
    if (!ok) {
      const segmentable = scope === "metrics" || scope === "segments";
      const kind = segmentable && !SEGMENTED.includes(resource) ? (scope === "metrics" ? "PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE" : "PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE")
        : FIELDS[scope] && scope !== resource ? "PROHIBITED_RESOURCE_TYPE_IN_SELECT_CLAUSE" : "UNRECOGNIZED_FIELD";
      return bad(`Error in query: ${field} cannot be used with resource ${resource}.`, kind);
    }
  }
  return { resource, fields, where, order, limit };
}

function during(value: string): [string, string] | undefined {
  const back = (n: number) => day(Date.now() - n * 86_400_000);
  const now = new Date();
  const [y, m] = [now.getUTCFullYear(), now.getUTCMonth()];
  const named: Record<string, [string, string]> = {
    TODAY: [back(0), back(0)], YESTERDAY: [back(1), back(1)], LAST_7_DAYS: [back(7), back(1)], LAST_14_DAYS: [back(14), back(1)], LAST_30_DAYS: [back(30), back(1)],
    THIS_MONTH: [day(Date.UTC(y, m, 1)), back(0)], LAST_MONTH: [day(Date.UTC(y, m - 1, 1)), day(Date.UTC(y, m, 0))],
  };
  return named[value];
}

function matches(value: unknown, condition: Condition) {
  const text = value === undefined || value === null ? "" : String(value);
  const [first = "", second = ""] = condition.values;
  const numeric = !Number.isNaN(Number(text)) && !Number.isNaN(Number(first)) && text !== "";
  const cmp = numeric ? Number(text) - Number(first) : text.localeCompare(first);
  switch (condition.op) {
    case "=": return text === first;
    case "!=": return text !== first;
    case ">": return cmp > 0;
    case ">=": return cmp >= 0;
    case "<": return cmp < 0;
    case "<=": return cmp <= 0;
    case "IN": return condition.values.includes(text);
    case "NOT IN": return !condition.values.includes(text);
    case "LIKE": return new RegExp(`^${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("%", ".*").replaceAll("_", ".")}$`).test(text);
    case "BETWEEN": return text >= first && text <= second;
    case "IS NULL": return text === "";
    case "IS NOT NULL": return text !== "";
    default: return false;
  }
}

export async function createGoogleAdsEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<GoogleAdsEmulatorState>> {
  return createLoopbackService<GoogleAdsEmulatorState>({
    options,
    createInitial: () => {
      const prefix = "customers/1234567890";
      const started = day(Date.now() - 60 * 86_400_000);
      return {
        seq: 0, conversions: [],
        budgets: [{ customer: "1234567890", id: "10000000001", name: "Fictional daily budget", amount_micros: "50000000", delivery_method: "STANDARD", explicitly_shared: false,
          status: "ENABLED", resource_name: `${prefix}/campaignBudgets/10000000001` }],
        campaigns: [["20000000001", "Fictional Spring Sale", "ENABLED", "SEARCH"], ["20000000002", "Fictional Brand Awareness", "PAUSED", "DISPLAY"]].map(([id, name, status, channel]) => ({
          customer: "1234567890", id, name, status, advertising_channel_type: channel, campaign_budget: `${prefix}/campaignBudgets/10000000001`, bidding_strategy_type: "MANUAL_CPC",
          start_date: started, end_date: "2037-12-30", resource_name: `${prefix}/campaigns/${String(id)}` })),
      };
    },
    onRequest: (req, res, ctx) => {
      const state = ctx.getState();
      const requestId = digest(`${ctx.namespace}:req:${String(++state.seq)}`, 22);
      const route = /^\/(v\d+)\/customers(?::listAccessibleCustomers|\/(\d+)(?:\/(googleAds:searchStream|googleAds:search|campaigns:mutate|campaignBudgets:mutate)|(:uploadClickConversions)))$/.exec(req.pathname);
      const version = route?.[1] ?? "v21";
      const fail = (status: number, grpc: string, message: string, failures: Failure[]) => sendJson(res, status, errorBody(version, status, grpc, message, failures, requestId), { "request-id": requestId });
      const auth = req.headers.authorization;
      if (!auth || !isMarker("google-ads", req.method, req.pathname, "authorization", auth)) {
        return fail(401, "UNAUTHENTICATED", "Request is missing required authentication credential. Expected OAuth 2 access token, login cookie or other valid authentication credential.",
          [{ code: { authenticationError: auth ? "OAUTH_TOKEN_INVALID" : "NOT_ADS_USER" }, message: auth ? "Oauth token is invalid." : "User in the cookie is not a valid Ads user." }]);
      }
      const developer = req.headers["developer-token"];
      if (!developer) return fail(401, "UNAUTHENTICATED", "Request is missing required authentication credential.", [{ code: { authenticationError: "DEVELOPER_TOKEN_PARAMETER_MISSING" }, message: "Developer token parameter is missing." }]);
      if (!isMarker("google-ads", req.method, req.pathname, "developer-token", developer)) {
        return fail(403, "PERMISSION_DENIED", "The caller does not have permission", [{ code: { authorizationError: "DEVELOPER_TOKEN_NOT_APPROVED" }, message: "The developer token is not approved." }]);
      }
      if (!route) return fail(404, "NOT_FOUND", `Method not found: ${req.method} ${req.pathname}`, [{ code: { requestError: "UNKNOWN" }, message: "Unknown endpoint." }]);
      if (req.method !== "POST" && !(req.method === "GET" && !route[2])) return fail(405, "UNIMPLEMENTED", "Method not allowed", [{ code: { requestError: "UNKNOWN" }, message: "Use POST." }]);
      if (!route[2]) return sendJson(res, 200, { resourceNames: Object.keys(CUSTOMERS).map((id) => `customers/${id}`) }, { "request-id": requestId });
      const customer = route[2];
      const login = req.headers["login-customer-id"]?.replaceAll("-", "");
      if (!CUSTOMERS[customer] || (login !== undefined && !CUSTOMERS[login])) {
        return fail(403, "PERMISSION_DENIED", "The caller does not have permission", [{ code: { authorizationError: "USER_PERMISSION_DENIED" },
          message: "User doesn't have permission to access customer. Note: If you're accessing a client customer, the manager's customer id must be set in the 'login-customer-id' header." }]);
      }
      const input = body(req);
      const prefix = `customers/${customer}`;
      const budgets = state.budgets.filter((b) => b.customer === customer);
      const campaigns = state.campaigns.filter((c) => c.customer === customer);
      if (route[3] === "googleAds:searchStream" || route[3] === "googleAds:search") {
        if (typeof input.query !== "string") return fail(400, "INVALID_ARGUMENT", "Request contains an invalid argument.", [{ code: { queryError: "BAD_VALUE" }, message: "query is required." }]);
        const query = parseGaql(input.query);
        if ("code" in query) return fail(400, "INVALID_ARGUMENT", "Request contains an invalid argument.", [query]);
        const dateCondition = query.where.find((w) => w.field === "segments.date");
        let window: [string, string] | undefined;
        if (dateCondition) {
          window = dateCondition.op === "DURING" ? during(dateCondition.values[0] ?? "") : dateCondition.op === "BETWEEN" ? [dateCondition.values[0] ?? "", dateCondition.values[1] ?? ""]
            : dateCondition.op === "=" ? [dateCondition.values[0] ?? "", dateCondition.values[0] ?? ""] : undefined;
          if (!window) return fail(400, "INVALID_ARGUMENT", "Request contains an invalid argument.", [{ code: { queryError: "INVALID_VALUE_WITH_DURING_OPERATOR" }, message: "Unsupported date range." }]);
        }
        const segmented = query.fields.includes("segments.date");
        if (segmented && !window) return fail(400, "INVALID_ARGUMENT", "Request contains an invalid argument.", [{ code: { queryError: "MISSING_DATE_FILTER" }, message: "A date range filter is required when segments.date is selected." }]);
        const entities: Json[] = query.resource === "customer" ? [{ id: customer, ...CUSTOMERS[customer], resource_name: prefix }]
          : query.resource === "campaign" ? campaigns : query.resource === "campaign_budget" ? budgets
            : CONVERSION_ACTIONS.map((a) => ({ ...a, resource_name: `${prefix}/conversionActions/${a.id}` }));
        const sources = query.resource === "customer" ? campaigns : undefined;
        const rows: Row[] = [];
        for (const entity of entities) {
          const delivering = (sources ?? [entity]).filter((c) => c.status === "ENABLED" && typeof c.start_date === "string");
          const dates = window ? daysBetween(...window) : [];
          const totals = (range: string[] | undefined) => {
            const sum = { impressions: 0, clicks: 0, cost: 0, conversions: 0 };
            for (const c of delivering) for (const d of range ?? daysBetween(String(c.start_date), day(Date.now()))) {
              if (d < String(c.start_date) || d > day(Date.now())) continue;
              const seed = `${String(c.id)}:${d}`;
              const clicks = metric(`${seed}:clk`, 12, 90);
              sum.impressions += metric(`${seed}:imp`, 900, 3200);
              sum.clicks += clicks;
              sum.cost += clicks * 380_000;
              sum.conversions += metric(`${seed}:conv`, 0, 4);
            }
            if (sources) sum.conversions += state.conversions.filter((v) => v.customer === customer && (!range || range.includes(String(v.conversionDateTime).slice(0, 10)))).length;
            return sum;
          };
          for (const date of segmented ? dates : [undefined]) {
            const t = totals(date ? [date] : window ? dates : undefined);
            const metrics: Json = { impressions: String(t.impressions), clicks: String(t.clicks), costMicros: String(t.cost), conversions: t.conversions, conversionsValue: t.conversions * 42,
              ctr: t.impressions ? t.clicks / t.impressions : 0, averageCpc: t.clicks ? t.cost / t.clicks : 0 };
            const flat: Record<string, unknown> = { ...Object.fromEntries(Object.entries(entity).map(([k, v]) => [`${query.resource}.${k}`, v])),
              ...Object.fromEntries(Object.entries(metrics).map(([k, v]) => [`metrics.${snake(k)}`, v])), "segments.date": date };
            if (!query.where.every((w) => w.field === "segments.date" || matches(flat[w.field], w))) continue;
            if (date === undefined && segmented) continue;
            const row: Row = { [camel(query.resource)]: { resourceName: entity.resource_name } };
            for (const field of query.fields) {
              const [scope, name] = [field.slice(0, field.lastIndexOf(".")), field.slice(field.lastIndexOf(".") + 1)];
              const target = (row[camel(scope)] ??= {});
              const value = flat[field];
              if (value !== undefined && value !== null && value !== "") target[camel(name)] = typeof value === "number" && scope !== "metrics" ? String(value) : value;
            }
            rows.push(row);
          }
        }
        const read = (row: Row, field: string) => {
          const [scope, name] = [field.slice(0, field.lastIndexOf(".")), field.slice(field.lastIndexOf(".") + 1)];
          return row[camel(scope)]?.[camel(name)];
        };
        rows.sort((a, b) => {
          for (const [field, desc] of query.order) {
            const [x, y] = [read(a, field), read(b, field)];
            const diff = typeof x === "number" || (!Number.isNaN(Number(x)) && !Number.isNaN(Number(y))) ? Number(x) - Number(y) : String(x ?? "").localeCompare(String(y ?? ""));
            if (diff !== 0) return desc ? -diff : diff;
          }
          return 0;
        });
        const limited = rows.slice(0, query.limit ?? rows.length);
        const mask = query.fields.map((f) => f.split(".").map((p, n) => (n === 0 ? p : camel(p))).join(".")).join(",");
        if (route[3] === "googleAds:searchStream") return sendJson(res, 200, [{ ...(limited.length ? { results: limited } : {}), fieldMask: mask, requestId }], { "request-id": requestId });
        const offset = Number(asString(input.pageToken) ? Buffer.from(String(input.pageToken), "base64url").toString() : 0) || 0;
        const page = limited.slice(offset, offset + 10_000);
        return sendJson(res, 200, { ...(page.length ? { results: page } : {}), fieldMask: mask, requestId,
          ...(offset + 10_000 < limited.length ? { nextPageToken: Buffer.from(String(offset + 10_000)).toString("base64url") } : {}),
          ...(input.returnTotalResultsCount === true ? { totalResultsCount: String(limited.length) } : {}) }, { "request-id": requestId });
      }
      if (route[3] === "campaigns:mutate" || route[3] === "campaignBudgets:mutate") {
        const isBudget = route[3] === "campaignBudgets:mutate";
        const operations = Array.isArray(input.operations) ? input.operations.map((o) => asRecord(o) ?? {}) : [];
        if (operations.length === 0) return fail(400, "INVALID_ARGUMENT", "Request contains an invalid argument.", [{ code: { mutateError: "OPERATION_REQUIRED" }, message: "At least one operation is required." }]);
        const store = isBudget ? state.budgets : state.campaigns;
        const draft = store.map((e) => ({ ...e }));
        const failures: Failure[] = [];
        const results: Json[] = [];
        const nextId = () => String(Number.parseInt(digest(`${ctx.namespace}:${isBudget ? "budget" : "campaign"}:${String(++state.seq)}`, 10), 16) % 90_000_000_000 + 10_000_000_000);
        for (const [index, op] of operations.entries()) {
          const failure = (code: Record<string, string>, message: string) => {
            failures.push({ code, message, index });
            results.push({});
          };
          const create = asRecord(op.create);
          const update = asRecord(op.update);
          const kind = isBudget ? "campaignBudget" : "campaign";
          if (create) {
            if (typeof create.name !== "string" || create.name === "") { failure({ fieldError: "REQUIRED" }, "The required field was not present."); continue; }
            if (draft.some((e) => e.customer === customer && e.name === create.name && e.status !== "REMOVED")) {
              failure(isBudget ? { campaignBudgetError: "DUPLICATE_NAME" } : { campaignError: "DUPLICATE_CAMPAIGN_NAME" }, "A resource with this name already exists.");
              continue;
            }
            const id = nextId();
            if (isBudget) {
              if (!/^\d+$/.test(String(create.amountMicros ?? "")) || Number(create.amountMicros) <= 0) { failure({ campaignBudgetError: "MONEY_AMOUNT_TOO_SMALL" }, "Budget amount is too small."); continue; }
              draft.push({ customer, id, name: create.name, amount_micros: String(create.amountMicros), delivery_method: asString(create.deliveryMethod) ?? "STANDARD",
                explicitly_shared: create.explicitlyShared === true, status: "ENABLED", resource_name: `${prefix}/campaignBudgets/${id}` });
            } else {
              const budget = asString(create.campaignBudget);
              if (!budget || !state.budgets.some((b) => b.resource_name === budget && b.status !== "REMOVED")) { failure({ campaignError: "CAMPAIGN_BUDGET_NOT_FOUND" }, "The campaign budget was not found."); continue; }
              const channel = asString(create.advertisingChannelType);
              if (!channel || !CHANNELS.includes(channel)) { failure({ campaignError: "INVALID_ADVERTISING_CHANNEL_TYPE" }, "advertisingChannelType is required."); continue; }
              const strategy = Object.keys(BIDDING).find((k) => create[k] !== undefined);
              if (!strategy) { failure({ biddingError: "BIDDING_STRATEGY_NOT_SUPPORTED" }, "A bidding strategy such as manualCpc is required."); continue; }
              const status = asString(create.status) ?? "ENABLED";
              if (!STATUSES.slice(0, 2).includes(status)) { failure({ fieldError: "INVALID_VALUE" }, "status must be ENABLED or PAUSED."); continue; }
              draft.push({ customer, id, name: create.name, status, advertising_channel_type: channel, campaign_budget: budget, bidding_strategy_type: BIDDING[strategy],
                start_date: asString(create.startDate) ?? day(Date.now()), end_date: asString(create.endDate) ?? "2037-12-30", resource_name: `${prefix}/campaigns/${id}` });
            }
            results.push({ resourceName: `${prefix}/${isBudget ? "campaignBudgets" : "campaigns"}/${id}` });
          } else if (update || typeof op.remove === "string") {
            const name = asString(update?.resourceName) ?? asString(op.remove);
            const target = draft.find((e) => e.resource_name === name && e.customer === customer);
            if (!target || target.status === "REMOVED") { failure({ mutateError: "RESOURCE_NOT_FOUND" }, "The resource was not found."); continue; }
            if (update) {
              const mask = asString(op.updateMask)?.split(",").map((f) => f.trim()).filter(Boolean) ?? [];
              if (mask.length === 0) { failure({ fieldMaskError: "FIELD_MASK_MISSING" }, "The field mask must be set for update operations."); continue; }
              const allowed = isBudget ? ["name", "amountMicros", "deliveryMethod"] : ["name", "status", "endDate", "campaignBudget"];
              const wrong = mask.find((f) => !allowed.includes(f));
              if (wrong) { failure({ fieldMaskError: "FIELD_NOT_FOUND" }, `The field mask contained an invalid field: ${wrong}.`); continue; }
              if (mask.includes("status") && !STATUSES.slice(0, 2).includes(String(update.status))) { failure({ fieldError: "INVALID_VALUE" }, "status must be ENABLED or PAUSED."); continue; }
              for (const f of mask) target[snake(f)] = update[f] === undefined ? null : String(update[f]);
            } else target.status = "REMOVED";
            results.push({ resourceName: name });
          } else failure({ mutateError: "OPERATION_REQUIRED" }, `${kind} operation must set create, update or remove.`);
        }
        if (failures.length > 0 && input.partialFailure !== true) {
          return fail(400, "INVALID_ARGUMENT", "Request contains an invalid argument.", failures);
        }
        if (input.validateOnly === true) return sendJson(res, 200, {}, { "request-id": requestId });
        store.splice(0, store.length, ...draft);
        const full = input.responseContentType === "MUTABLE_RESOURCE";
        const shown = results.map((r) => {
          const entity = store.find((e) => e.resource_name === r.resourceName);
          return full && entity ? { ...r, [isBudget ? "campaignBudget" : "campaign"]: Object.fromEntries(Object.entries(entity).filter(([k]) => k !== "customer").map(([k, v]) => [camel(k), v])) } : r;
        });
        return sendJson(res, 200, { results: shown, ...(failures.length ? { partialFailureError: { code: 3, message: failures.map((f) => f.message).join(", "),
          details: errorBody(version, 400, "INVALID_ARGUMENT", "", failures, requestId).error.details } } : {}) }, { "request-id": requestId });
      }
      return upload(res, state, input, customer, prefix, version, requestId, fail);
    },
  });
}

function upload(res: ServerResponse, state: GoogleAdsEmulatorState, input: Json, customer: string, prefix: string, version: string, requestId: string,
  fail: (status: number, grpc: string, message: string, failures: Failure[]) => void) {
  if (input.partialFailure !== true) {
    return fail(400, "INVALID_ARGUMENT", "Request contains an invalid argument.", [{ code: { requestError: "INVALID_INPUT" }, message: "Partial failure must be enabled (partialFailure: true) for click conversion uploads." }]);
  }
  const conversions = Array.isArray(input.conversions) ? input.conversions.map((c) => asRecord(c) ?? {}) : [];
  if (conversions.length === 0 || conversions.length > 2000) return fail(400, "INVALID_ARGUMENT", "Request contains an invalid argument.", [{ code: { requestError: "REQUIRED_FIELD_MISSING" }, message: "Between 1 and 2000 conversions are required." }]);
  const failures: Failure[] = [];
  const results: Json[] = [];
  const accepted: Json[] = [];
  for (const [index, c] of conversions.entries()) {
    const failure = (code: string, message: string) => {
      failures.push({ code: { conversionUploadError: code }, message, index, field: "conversions" });
      results.push({});
    };
    const click = asString(c.gclid) ?? asString(c.gbraid) ?? asString(c.wbraid);
    const action = asString(c.conversionAction);
    const when = asString(c.conversionDateTime);
    if (!click || !/^[\w-]{10,}$/.test(click)) { failure("UNPARSEABLE_GCLID", "The click ID could not be decoded."); continue; }
    if (!action || !CONVERSION_ACTIONS.some((a) => `${prefix}/conversionActions/${a.id}` === action)) { failure("NO_CONVERSION_ACTION_FOUND", "The conversion action was not found."); continue; }
    if (!when || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(when)) { failure("INVALID_CONVERSION_ACTION_TYPE", "conversionDateTime must be yyyy-mm-dd hh:mm:ss+|-hh:mm."); continue; }
    if (Date.parse(when.replace(" ", "T")) > Date.now() + 60_000) { failure("CONVERSION_PRECEDES_EVENT", "The conversion time is in the future."); continue; }
    const duplicate = [...state.conversions, ...accepted].some((e) => e.customer === customer && e.click === click && e.conversionAction === action && e.conversionDateTime === when);
    const order = asString(c.orderId);
    if (duplicate || (order && [...state.conversions, ...accepted].some((e) => e.customer === customer && e.orderId === order && e.conversionAction === action))) {
      failure("CLICK_CONVERSION_ALREADY_EXISTS", "A conversion with the same click ID, conversion action and time, or the same order ID, already exists.");
      continue;
    }
    accepted.push({ customer, click, conversionAction: action, conversionDateTime: when, orderId: order, conversionValue: c.conversionValue, currencyCode: c.currencyCode });
    results.push({ ...(c.gclid ? { gclid: click } : c.gbraid ? { gbraid: click } : { wbraid: click }), conversionAction: action, conversionDateTime: when });
  }
  if (input.validateOnly !== true) state.conversions.push(...accepted);
  return sendJson(res, 200, { results, ...(failures.length ? { partialFailureError: { code: 3, message: failures.map((f) => `${f.message}, at conversions[${String(f.index)}]`).join(", "),
    details: errorBody(version, 400, "INVALID_ARGUMENT", "", failures, requestId).error.details } } : {}), jobId: String(Number.parseInt(digest(requestId, 8), 16)) }, { "request-id": requestId });
}
