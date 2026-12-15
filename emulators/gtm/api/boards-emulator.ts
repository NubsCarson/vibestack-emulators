import { createFixtureServer } from "../../data/fixture-server.ts";
import { sendJson } from "vibestack/emulate";
import { jobFeedExamples } from "./boards-feed.ts";

const greenhouse = jobFeedExamples.greenhouse.jobs[0];
const lever = jobFeedExamples.lever[0];
const ashby = jobFeedExamples.ashby.jobs[0];

function greenhouseRows(openOnly: boolean) {
  return (openOnly ? [301, 302] : [301, 302, 303]).map(id => ({
    ...greenhouse, id, internal_job_id: 100000 + id, company_name: "Example Studio", language: "en",
    title: id === 302 ? "Partner Engineer" : greenhouse.title,
    absolute_url: id === 302 ? "https://careers.example/jobs?gh_jid=302" : "https://careers.example/jobs/" + id,
    application_deadline: id === 303 ? "2020-02-01T02:00:00Z" : null, updated_at: greenhouse.first_published,
    education: id === 301 ? "Equivalent experience" : null, requisition_id: id === 301 ? "DEV-301" : null, metadata: null,
    departments: [{ id: 12, name: greenhouse.departments?.[0].name, parent_id: 10, child_ids: [] }],
    offices: [{ id: 31, name: "Remote", location: id === 301 ? null : "Remote", parent_id: 30, child_ids: [32] }],
    data_compliance: [{
      type: "gdpr", requires_consent: true, requires_processing_consent: true, requires_retention_consent: true,
      demographic_data_consent_applies: false, retention_period: null,
    }],
    ai_disclaimer: null, include_ai_disclaimer: false, ai_opt_out_request_url: "https://careers.example/choices",
  }));
}

function ashbyRows() {
  return ["release", "unlisted"].map(id => {
    const jobUrl = "https://jobs.ashbyhq.com/example/" + id;
    return {
      ...ashby, id, jobUrl, applyUrl: jobUrl + "/application", isListed: id === "release",
      title: id === "release" ? ashby.title : "Unpublished role", team: "Releases", employmentType: "FullTime",
      isRemote: true, workplaceType: "Remote", descriptionHtml: "<p>" + ashby.descriptionPlain + "</p>",
      address: { postalAddress: { addressCountry: "US", addressLocality: id === "release" ? null : "Remote" } },
      secondaryLocations: [{ location: "Canada", address: { postalAddress: { addressCountry: "CA" } } }],
    };
  });
}

function leverRows(board: string, eu: boolean) {
  const site = eu ? "https://jobs.eu.lever.co" : "https://jobs.lever.co";
  return Array.from({ length: board === "paged" ? 53 : 2 }, (_, i) => {
    const id = "role-" + (27 + i);
    const hostedUrl = site + "/" + board + "/" + id;
    const html = "<p>" + lever.descriptionPlain + "</p>";
    return {
      ...lever, id, hostedUrl, applyUrl: hostedUrl + "/apply", text: i === 0 ? lever.text : "Platform Engineer " + i,
      categories: { ...lever.categories, location: "Remote", commitment: "Full-time" },
      workplaceType: "remote", country: eu ? "DE" : "US", opening: html, openingPlain: lever.descriptionPlain,
      description: html, descriptionBody: html, descriptionBodyPlain: lever.descriptionPlain, additional: "", additionalPlain: "",
      lists: [{ text: "Responsibilities", content: "<li>Maintain test suites</li>" }],
    };
  });
}

export function startBoardsEmulator(port = 0) {
  return serveBoards(port, () => true);
}

export function startBoardScanProbe(beforeRead: (path: string) => boolean) {
  return serveBoards(0, beforeRead);
}

async function serveBoards(port: number, beforeRead: (path: string) => boolean) {
  if (port !== 0 && (!Number.isSafeInteger(port) || port < 1024 || port > 65535)) throw new Error("Invalid board emulator port");
  const server = await createFixtureServer({
    options: { host: "127.0.0.1", port, maxBodyBytes: 16384, maxRequestLog: 1 },
    createInitial: () => ({ reads: 0 }),
    onRequest(req, res, ctx) {
      ctx.requests.clear();
      if (req.method !== "GET") return sendJson(res, 405, { error: "Read only" });
      if (req.pathname === "/health") return sendJson(res, 200, { service: "boards" });
      if (req.headers.origin || req.headers.authorization || req.headers.cookie || req.headers["x-api-key"]) {
        return sendJson(res, 400, { error: "Anonymous requests only" });
      }
      if (!beforeRead(req.pathname + req.url.search)) return sendJson(res, 503, { error: "Scan interrupted" });
      ctx.getState().reads++;
      if (["/v1/boards/example/jobs", "/v1/boards/open/jobs"].includes(req.pathname) && req.url.search === "?content=true") {
        const jobs = greenhouseRows(req.pathname === "/v1/boards/open/jobs");
        return sendJson(res, 200, { jobs, meta: { total: jobs.length } });
      }
      if (req.pathname === "/posting-api/job-board/example" && !req.url.search) {
        return sendJson(res, 200, { apiVersion: "1", jobs: ashbyRows() });
      }
      const path = /^\/v0\/postings\/(example|paged)$/.exec(req.pathname);
      if (!path) return sendJson(res, 404, { error: "Unknown board" });
      const query = req.url.searchParams;
      const skip = Number(query.get("skip"));
      const limit = Number(query.get("limit"));
      if (query.size !== 3 || query.get("mode") !== "json" || !query.has("skip") || !Number.isSafeInteger(skip) || skip < 0 ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 50) return sendJson(res, 400, { error: "Expected a bounded JSON page" });
      const jobs = leverRows(path[1], req.headers["x-local-site"] === "eu");
      sendJson(res, 200, jobs.slice(skip, skip + limit));
    },
  });
  return { origin: server.origin, close: () => server.stop() };
}
