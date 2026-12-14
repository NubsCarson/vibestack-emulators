import { createHash } from "node:crypto";
import { Schema as S } from "effect";
import { createFixtureServer } from "../../data/fixture-server.ts";
import { sendJson } from "vibestack/emulate";
import {
  apolloApiKey, apolloDetail, apolloFilters, bulkMatchPath, domainSchema, enrichPath, invalid, matchOptions, matchPath,
  maxQueryBytes, searchPath, type MatchDetail,
} from "./apollo-query.ts";

type Request = { url: URL; rawBytes: Buffer; headers: Readonly<Record<string, string>> };

function wireQuery(url: URL) {
  const raw = url.search.slice(1);
  return !url.hash && raw.length > 0 && Buffer.byteLength(raw) <= maxQueryBytes &&
    raw.split("&").every(pair => /^[a-z_]+(?:\[\]|%5b%5d)?=[^=]+$/i.test(pair) && !/%(?![a-f\d]{2})/i.test(pair));
}

function wireParams(req: Request) {
  const values: Record<string, unknown> = {};
  const add = (key: string, value: unknown) => {
    const name = key.replace(/\[\]$/, "");
    if (Object.hasOwn(values, name) || !/^[a-z_]+$/.test(name)) throw invalid();
    values[name] = value;
  };
  if (req.url.search) {
    if (!wireQuery(req.url)) throw invalid();
    for (const key of new Set(req.url.searchParams.keys())) {
      const items = req.url.searchParams.getAll(key);
      if (!key.endsWith("[]") && items.length !== 1) throw invalid();
      add(key, key.endsWith("[]") ? items : items[0]);
    }
  }
  if (req.rawBytes.length) {
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? "")) throw invalid();
    const body: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(req.rawBytes));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid();
    for (const [key, value] of Object.entries(body)) add(key, value);
  }
  return values;
}

function readSearch(values: Record<string, unknown>) {
  for (const key of ["page", "per_page"]) {
    const item = values[key];
    if (typeof item === "string" && /^[1-9]\d{0,2}$/.test(item)) values[key] = Number(item);
  }
  return apolloFilters(values);
}

const samples = [
  {
    id: "000000000000000000000001", first_name: "Avery", last_name: "Rowan", title: "Founder",
    seniority: "founder", location: "San Francisco", company: "Orbit Tools", domain: "orbit.example",
    headquarters: "San Francisco", email: "avery@orbit.example", email_status: "verified",
  },
  {
    id: "000000000000000000000002", first_name: "Sam", last_name: "Reed", title: "Head of Sales",
    seniority: "head", location: "New York", company: "Orbit Tools", domain: "orbit.example",
    headquarters: "San Francisco", email: "sam@orbit.example", email_status: null,
  },
  {
    id: "000000000000000000000003", first_name: "Devin", last_name: "Vale", title: "Marketing Director",
    seniority: "director", location: "New York", company: "Pine Labs", domain: "pine.example",
    headquarters: "Boston", email: "devin@pine.example", email_status: "unverified",
  },
] as const;

function searchSamples(query: ReturnType<typeof apolloFilters>) {
  const matches = (value: string, choices?: readonly string[]) =>
    !choices || choices.some(item => value.toLowerCase().includes(item.toLowerCase()));
  const rows = samples.filter(row =>
    matches(row.title, query.person_titles) && matches(row.location, query.person_locations) &&
    matches(row.headquarters, query.organization_locations) &&
    (!query.person_seniorities || query.person_seniorities.includes(row.seniority)) &&
    (!query.q_organization_domains_list || query.q_organization_domains_list.some(domain => domain.toLowerCase() === row.domain)) &&
    matches(row.company + " " + row.title, query.q_keywords ? [query.q_keywords] : undefined));
  const offset = (query.page - 1) * query.per_page;
  const people = rows.slice(offset, offset + query.per_page).map(row => ({
    id: row.id, first_name: row.first_name, last_name_obfuscated: row.last_name.slice(0, 1) + "***",
    title: row.title, has_email: true, organization: { name: row.company },
  }));
  return { total_entries: rows.length, people };
}

const organizations = [
  { id: "5f0000000000000000000001", name: "Orbit Tools", domain: "orbit.example", city: "San Francisco", state: "California",
    industry: "computer software", employees: 42, founded: 2019 },
  { id: "5f0000000000000000000002", name: "Pine Labs", domain: "pine.example", city: "Boston", state: "Massachusetts",
    industry: "marketing & advertising", employees: 18, founded: 2016 },
] as const;

function organizationView(domain: string) {
  const row = organizations.find(item => item.domain === domain);
  if (!row) return undefined;
  const slug = row.name.toLowerCase().replace(/\s+/g, "-");
  return {
    id: row.id, name: row.name, website_url: "http://www." + row.domain, blog_url: null, angellist_url: null,
    linkedin_url: "http://www.linkedin.com/company/" + slug, twitter_url: null, facebook_url: null, primary_phone: {},
    languages: [], alexa_ranking: null, phone: null, linkedin_uid: null, founded_year: row.founded,
    publicly_traded_symbol: null, publicly_traded_exchange: null, logo_url: null, crunchbase_url: null,
    primary_domain: row.domain, industry: row.industry, keywords: [], estimated_num_employees: row.employees,
    industries: [row.industry], secondary_industries: [], raw_address: row.city + ", " + row.state + ", United States",
    street_address: "", city: row.city, state: row.state, postal_code: null, country: "United States",
    owned_by_organization_id: null, short_description: null, suborganizations: [], num_suborganizations: 0,
    annual_revenue_printed: null, annual_revenue: null, technology_names: [], current_technologies: [],
  };
}

const slug = (url: string) => /\/in\/([\w-]+)/i.exec(url)?.[1].toLowerCase();
const same = (value: string | undefined, actual: string) => value === undefined || value.toLowerCase() === actual.toLowerCase();

function findPerson(detail: MatchDetail) {
  const { id, email, hashed_email, linkedin_url, first_name, last_name, name, organization_name, domain } = detail;
  const named = name !== undefined || (first_name !== undefined && last_name !== undefined);
  if (!id && !email && !hashed_email && !linkedin_url && !(named && (organization_name || domain))) return undefined;
  return samples.find(row => same(id, row.id) && same(email, row.email) && same(first_name, row.first_name) &&
    same(last_name, row.last_name) && same(name, row.first_name + " " + row.last_name) &&
    same(organization_name, row.company) && same(domain, row.domain) &&
    (!linkedin_url || slug(linkedin_url) === "fixture-" + row.first_name.toLowerCase()) &&
    (!hashed_email || [createHash("md5"), createHash("sha256")].some(hash => hash.update(row.email).digest("hex") === hashed_email.toLowerCase())));
}

function personView(row: (typeof samples)[number], personal: boolean) {
  const organization = organizationView(row.domain);
  return {
    id: row.id, first_name: row.first_name, last_name: row.last_name, name: row.first_name + " " + row.last_name,
    linkedin_url: "http://www.linkedin.com/in/fixture-" + row.first_name.toLowerCase(), title: row.title,
    email_status: row.email_status, photo_url: null, twitter_url: null, facebook_url: null, extrapolated_email_confidence: null,
    headline: row.title + " at " + row.company, email: row.email, organization_id: organization?.id ?? null,
    match_confidence: "high", employment_history: [], state: null, city: row.location, country: "United States",
    organization: organization ?? { name: row.company, primary_domain: row.domain },
    departments: [], subdepartments: [], seniority: row.seniority, functions: [],
    ...(personal ? { personal_emails: [] } : {}),
  };
}

const truthy = (value: unknown) => value === true || value === "true";
const authFailure = (code: string, message: string) => ({ error_details: {
  code: "AUTH.AUTHENTICATION." + code, message,
  suggestions: [
    { label: "Send a valid API key in the X-Api-Key header", header: "X-Api-Key" },
    { label: "Check how to create and send an Apollo API key", url: "https://docs.apollo.io/reference/authentication" },
  ],
  context: {},
} });
const failure = (code: string, message: string) => ({ error_details: { code, message, suggestions: [], context: {} } });

function readOptions(values: Record<string, unknown>): { personal: boolean } | { status: number; body: object } {
  const picked = Object.fromEntries(Object.entries(values).filter(([key]) => key in matchOptions.fields));
  const decoded = S.decodeUnknownOption(matchOptions, { onExcessProperty: "error" })(picked);
  if (decoded._tag === "None") throw invalid();
  const { webhook_url, poll_only, reveal_personal_emails, ...rest } = decoded.value;
  if (truthy(poll_only) && webhook_url) {
    return { status: 400, body: failure("SEARCH.VALIDATION.WEBHOOK_URL_WITH_POLL_ONLY", "Do not pass 'webhook_url' with poll_only=true.") };
  }
  if (Object.values(rest).some(truthy)) {
    return webhook_url || truthy(poll_only) ? { status: 422, body: { error: "Phone and waterfall enrichment are not simulated" } } :
      { status: 400, body: failure("SEARCH.VALIDATION.WEBHOOK_URL_REQUIRED",
        "Enrichment results will be delivered to the webhook, so please provide a valid 'webhook_url'") };
  }
  return { personal: truthy(reveal_personal_emails) };
}

type Receipt = { request_id_str: string; id: string | null; credits: number };
type EmulatorState = { searches: number; matches: number; credits: number; receipts: Receipt[]; timeout: boolean };

function lookup(state: EmulatorState, request_id_str: string, detail: MatchDetail, personal: boolean) {
  const row = findPerson(detail);
  const credits = row ? 1 : 0;
  state.credits += credits;
  state.receipts.push({ request_id_str, id: row?.id ?? null, credits });
  return row ? personView(row, personal) : null;
}

export async function startApolloEmulator(port = 0): Promise<{ origin: string; close: () => Promise<void> }> {
  if (port !== 0 && (!Number.isSafeInteger(port) || port < 1024 || port > 65535)) throw new Error("Invalid Apollo emulator port.");
  const server = await createFixtureServer<EmulatorState>({
    options: { host: "127.0.0.1", port, maxBodyBytes: 256 * 1024, maxRequestLog: 1 },
    createInitial: () => ({ searches: 0, matches: 0, credits: 0, receipts: [], timeout: false }),
    onControl(req, res, ctx) {
      if (req.method !== "POST" || req.pathname !== "/__control/timeout" || req.headers.origin) return false;
      ctx.getState().timeout = true;
      sendJson(res, 200, { ok: true });
      return true;
    },
    onRequest(req, res, ctx) {
      ctx.requests.clear();
      if (req.method === "GET" && req.pathname === "/health") return sendJson(res, 200, { service: "apollo" });
      const routes = [searchPath, matchPath, bulkMatchPath, enrichPath];
      if (!routes.includes(req.pathname)) return sendJson(res, 404, { error: "Unknown route" });
      if (req.method !== (req.pathname === enrichPath ? "GET" : "POST")) return sendJson(res, 405, { error: "Method not allowed" });
      if ("origin" in req.headers || "cookie" in req.headers || "transfer-encoding" in req.headers ||
        "http://" + req.headers.host !== "http://127.0.0.1:" + String(res.socket?.localPort)) {
        return sendJson(res, 400, { error: "Invalid test request" });
      }
      const key = req.headers["x-api-key"];
      if ("authorization" in req.headers) return sendJson(res, 401, authFailure("ACCESS_TOKEN_INVALID", "This access token is not valid."));
      if (key === undefined) return sendJson(res, 401, authFailure("CREDENTIALS_MISSING", "This request carried no credential to authenticate."));
      if (key !== apolloApiKey) return sendJson(res, 401, authFailure("API_KEY_INVALID", "This API key is not valid."));
      let values: Record<string, unknown>;
      try {
        values = wireParams(req);
      } catch {
        return sendJson(res, 422, { error: "Invalid parameters" });
      }
      const state = ctx.getState();
      if (req.pathname === searchPath) {
        try {
          const result = searchSamples(readSearch(values));
          state.searches++;
          return sendJson(res, 200, result);
        } catch {
          return sendJson(res, 422, { error: "Invalid parameters" });
        }
      }
      if (req.pathname === enrichPath) {
        const { domain, ...rest } = values;
        if (domain === undefined && !Object.keys(rest).length) {
          return sendJson(res, 422, failure("ORGANIZATION.VALIDATION.ORGANIZATION_IDENTIFIER_REQUIRED",
            "Include a company name, domain, website URL, or LinkedIn URL to find a match."));
        }
        if (!S.is(domainSchema)(domain) || Object.keys(rest).length) return sendJson(res, 422, { error: "Invalid parameters" });
        const organization = organizationView(domain.toLowerCase().replace(/^www\./, ""));
        if (organization) state.credits++;
        return sendJson(res, 200, organization ? { organization } : {});
      }
      if (state.receipts.length >= 10_000) return sendJson(res, 429, { error: "Reset the test service" });
      const bulk = req.pathname === bulkMatchPath;
      let options: ReturnType<typeof readOptions>;
      let details: MatchDetail[];
      try {
        options = readOptions(values);
        const { details: rows, ...rest } = values;
        const fields = Object.fromEntries(Object.entries(rest).filter(([name]) => !(name in matchOptions.fields)));
        const list: unknown[] = Array.isArray(rows) ? rows : [];
        if (bulk && !list.length) {
          return sendJson(res, 400, { status: "failed", error_code: "INVALID_REQUEST", error_message: "invalid request, missing details" });
        }
        if (bulk && list.length > 10) {
          return sendJson(res, 400, { status: "failed", error_code: "RECORD_LIMIT_EXCEEDED", error_message: "cannot enrich more than 10 in a single request" });
        }
        if ((bulk && Object.keys(fields).length) || (!bulk && rows !== undefined)) throw invalid();
        details = (bulk ? list : [fields]).map(apolloDetail);
        if (!bulk && !Object.keys(fields).length) throw invalid();
      } catch {
        return sendJson(res, 422, bulk ? { status: "failed", error_code: "UNKNOWN_ERROR", error_message: "Invalid parameters" } :
          { error: "Invalid parameters" });
      }
      if ("status" in options) return sendJson(res, options.status, options.body);
      const request_id_str = "sim-" + String(++state.matches);
      const people = details.map(detail => lookup(state, request_id_str, detail, options.personal));
      if (bulk) {
        const found = people.filter(person => person !== null);
        return sendJson(res, 200, {
          status: "success", error_code: null, error_message: null, total_requested_enrichments: people.length,
          unique_enriched_records: new Set(found.map(person => person.id)).size, missing_records: people.length - found.length,
          credits_consumed: found.length, matches: people, request_id_str,
        });
      }
      if (state.timeout) {
        state.timeout = false;
        return;
      }
      sendJson(res, 200, { person: people[0], request_id_str });
    },
  });
  return { origin: server.origin, close: () => server.stop() };
}
