import { createFixtureServer } from "../../data/fixture-server.ts";
import { sendJson } from "vibestack/emulate";
import { apolloFilters, arrays, invalid, matchPath, maxQueryBytes, searchPath, switches, validApolloId } from "./apollo-query.ts";

function readSearch(params: URLSearchParams) {
  const values: Record<string, unknown> = {};
  let seen = 0;
  for (const key of arrays) {
    const items = params.getAll(key + "[]");
    if (items.length) values[key] = items;
    seen += items.length;
  }
  for (const key of ["q_keywords", "page", "per_page"]) {
    const item = params.get(key);
    if (item === null) continue;
    if (key !== "q_keywords" && !/^[1-9]\d{0,2}$/.test(item)) throw invalid();
    values[key] = key === "q_keywords" ? item : Number(item);
    seen++;
  }
  if (seen !== params.size) throw invalid();
  return apolloFilters(values);
}

function wireQuery(url: URL) {
  const raw = url.search.slice(1);
  return !url.hash && raw.length > 0 && Buffer.byteLength(raw) <= maxQueryBytes &&
    raw.split("&").every(pair => /^[a-z_]+(?:\[\]|%5b%5d)?=[^=]+$/i.test(pair) && !/%(?![a-f\d]{2})/i.test(pair));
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

type Receipt = { request_id_str: string; id: string; credits: number };
type EmulatorState = { searches: number; matches: number; credits: number; receipts: Receipt[]; timeout: boolean };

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
      if (req.pathname !== searchPath && req.pathname !== matchPath) return sendJson(res, 404, { error: "Unknown route" });
      if (req.method !== "POST") return sendJson(res, 405, { error: "Expected POST" });
      if ("origin" in req.headers || "cookie" in req.headers || "x-api-key" in req.headers || "authorization" in req.headers ||
        "transfer-encoding" in req.headers || req.headers["content-type"] !== "application/json" ||
        "http://" + req.headers.host !== "http://127.0.0.1:" + String(res.socket?.localPort)) {
        return sendJson(res, 400, { error: "Invalid test request" });
      }
      if (req.rawBytes.length || !wireQuery(req.url)) {
        return sendJson(res, req.rawBytes.length && req.url.search ? 400 : 422, { error: "Expected query parameters only" });
      }
      const params = req.url.searchParams;
      const state = ctx.getState();
      if (req.pathname === searchPath) {
        try {
          const result = searchSamples(readSearch(params));
          state.searches++;
          return sendJson(res, 200, result);
        } catch {
          return sendJson(res, 422, { error: "Invalid filters" });
        }
      }
      const id = params.get("id");
      if (!validApolloId(id) || params.size !== switches.length + 1 || switches.some(name => params.get(name) !== "false")) {
        return sendJson(res, 422, { error: "Expected a private match by ID" });
      }
      if (state.receipts.length >= 10_000) return sendJson(res, 429, { error: "Reset the test service" });
      const row = samples.find(item => item.id === id);
      const request_id_str = "sim-" + String(++state.matches);
      const credits = row ? 1 : 0;
      state.credits += credits;
      state.receipts.push({ request_id_str, id, credits });
      if (state.timeout) {
        state.timeout = false;
        return;
      }
      const matched = row ? {
        id, first_name: row.first_name, last_name: row.last_name, title: row.title, match_confidence: "high",
        organization: { name: row.company, primary_domain: row.domain },
        linkedin_url: "http://www.linkedin.com/in/fixture-" + row.first_name.toLowerCase(),
        email: row.email, email_status: row.email_status,
      } : null;
      sendJson(res, 200, { person: matched, request_id_str });
    },
  });
  return { origin: server.origin, close: () => server.stop() };
}
