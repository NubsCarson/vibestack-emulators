import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  assertNoSecrets, captureExchange, saveCapture, validateCapturedExchange, verifyEmulatorParity,
} from "vibestack/emulate";
import { startBoardsEmulator } from "../emulators/gtm/api/boards-emulator.vibe";

const probes = [
  {
    service: "greenhouse",
    url: "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true",
    local: "/v1/boards/open/jobs?content=true",
    required: ["id", "title", "absolute_url", "location", "content", "departments"],
  },
  {
    service: "lever",
    url: "https://api.lever.co/v0/postings/palantir?mode=json&skip=0&limit=2",
    local: "/v0/postings/example?mode=json&skip=0&limit=2",
    required: ["id", "text", "hostedUrl", "applyUrl", "categories", "descriptionPlain"],
  },
  {
    service: "ashbyhq",
    url: "https://api.ashbyhq.com/posting-api/job-board/linear",
    local: "/posting-api/job-board/example",
    required: ["id", "title", "isListed", "jobUrl", "applyUrl", "descriptionPlain"],
  },
];
export const boardRoutes = probes.map(({ service, local }) => ({ service, local }));
const names = new Set([
  "absolute_url", "additional", "additionalPlain", "address", "addressCountry", "addressLocality", "addressRegion",
  "ai_disclaimer", "ai_opt_out_request_url", "allLocations", "apiVersion", "application_deadline", "applyUrl",
  "categories", "child_ids", "commitment", "company_name", "content", "country", "createdAt", "data_compliance",
  "demographic_data_consent_applies", "department", "departments", "description", "descriptionBody", "descriptionBodyPlain",
  "descriptionHtml", "descriptionPlain", "education", "employmentType", "first_published", "hostedUrl", "id", "internal_job_id",
  "include_ai_disclaimer", "isListed", "isRemote", "jobUrl", "jobs", "language", "lists", "location", "meta", "metadata", "name", "offices",
  "opening", "openingPlain", "parent_id", "postalAddress", "publishedAt", "requires_consent", "requires_processing_consent",
  "requires_retention_consent", "requisition_id", "retention_period", "secondaryLocations", "team", "text", "title", "total",
  "type", "updated_at", "value", "value_type", "workplaceType",
]);
const fingerprint = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const options = { stripVolatileKeys: false };
const root = resolve(import.meta.dirname, "..");

export function boardCapturePath(service) {
  check(probes.some(probe => probe.service === service), "Unsupported service");
  return "emulators/gtm/fixtures/captures/" + service + "/public-jobs.json";
}

class Refusal extends Error {}

function check(value, reason) {
  if (!value) throw new Refusal(reason);
}

function inspect(node, path, empty, classes) {
  check(node.kind !== "unknown" && (node.kind !== "union" || node.variants.length > 1), "Unknown JSON type");
  if (node.volatile) classes.set(path, node.volatile);
  if (node.kind === "object") for (const [key, value] of Object.entries(node.fields)) {
    check(names.has(key), "Unreviewed field " + fingerprint(key).slice(0, 12));
    inspect(value, path + "." + key, empty, classes);
  }
  if (node.kind === "array") {
    if (node.empty) {
      check(node.item.kind === "unknown", "An empty array cannot establish an item type");
      empty.add(path);
    } else inspect(node.item, path + "[]", empty, classes);
  }
  if (node.kind === "union") for (const variant of node.variants) inspect(variant, path, empty, classes);
}

function inspectShape(probe, shape) {
  check(shape.status === 200 && shape.contentType === "application/json", "Expected a 200 JSON feed");
  const empty = new Set();
  const classes = new Map();
  inspect(shape.body, "$.body", empty, classes);
  const rows = probe.service === "lever" ? shape.body : shape.body.fields?.jobs;
  check(rows?.kind === "array" && !rows.empty && rows.item.kind === "object" &&
    probe.required.every(name => Object.hasOwn(rows.item.fields, name)), "Missing contract fields");
  return { empty: [...empty].sort(), classes };
}

function minimized(probe, capture) {
  validateCapturedExchange(capture);
  const { capturedAt, shape } = capture;
  check(new Date(capturedAt).toISOString() === capturedAt && Date.parse(capturedAt) <= Date.now(), "Invalid capture timestamp");
  check(capture.request.url === probe.url && capture.request.method === "GET", "Wrong capture source");
  inspectShape(probe, shape);
  const value = {
    version: 1, capturedAt,
    request: { method: "GET", url: probe.url, headers: {} },
    response: { status: shape.status, contentType: shape.contentType, headers: {} },
    shape,
  };
  assertNoSecrets(value, "board shape");
  return value;
}

export function validateBoardReplay(service, stored) {
  const probe = probes.find(item => item.service === service);
  check(probe, "Unsupported service");
  const capture = minimized(probe, stored);
  check(isDeepStrictEqual(stored, capture), "Only response shapes may be retained");
  return capture;
}

export function replayBoard(service) {
  const raw = readFileSync(resolve(root, boardCapturePath(service)), "utf8");
  check(raw.length <= 65536, "Unexpected capture size");
  return validateBoardReplay(service, JSON.parse(raw));
}

function getOnly(expected) {
  return async (url, init) => {
    check(url === expected && init.method === "GET" && init.body === undefined, "Request outside the selected contract");
    return fetch(expected, {
      method: "GET", headers: { Accept: "application/json" }, credentials: "omit", redirect: "error", signal: init.signal,
    });
  };
}

async function capturePublic(probe) {
  return minimized(probe, await captureExchange({
    url: probe.url, method: "GET", headers: { accept: "application/json" }, extractOptions: options,
    fetchImpl: getOnly(probe.url), timeoutMs: 30000, maxBodyBytes: 32 * 1024 * 1024,
  }));
}

async function compare(probe, origin, live, outputRoot) {
  const capture = live ? await capturePublic(probe) : replayBoard(probe.service);
  const result = await verifyEmulatorParity({
    realCapture: capture, emulatorOrigin: origin, path: probe.local, method: "GET", diffOptions: options,
    fetchImpl: getOnly(origin + probe.local), timeoutMs: 5000, maxBodyBytes: 1024 * 1024,
  });
  const expected = inspectShape(probe, result.expectedShape);
  const actual = inspectShape(probe, result.actualShape);
  const normalized = [...new Set([...expected.classes.keys(), ...actual.classes.keys()])].sort()
    .filter(path => expected.classes.get(path) !== actual.classes.get(path))
    .map(path => ({ path, observed: expected.classes.get(path) ?? null, synthetic: actual.classes.get(path) ?? null }));
  const issues = result.issues.map(({ path, kind }) => ({ path, kind }));
  if (!isDeepStrictEqual(expected.empty, actual.empty)) issues.push({ kind: "empty-array-mismatch", localEmpty: actual.empty });
  const match = result.ok && !issues.length;
  const saved = live && match ? ".cache/gtm/captures/" + probe.service + "/public-jobs.json" : undefined;
  if (saved) saveCapture(resolve(outputRoot, saved), capture);
  return {
    service: probe.service, evidence: live ? "anonymous-public-get" : "offline-shape-replay", request: capture.request.url, local: probe.local,
    capturedAt: capture.capturedAt, comparedAt: result.verifiedAt, shapeSha256: fingerprint(capture.shape),
    match, emptyCollections: expected.empty, normalized, issues, ...(saved ? { saved } : {}),
  };
}

export async function boardParity(args = [], outputRoot = root, command = "qa/board-parity.mjs") {
  const live = args[0] === "--capture-public" && (args.length === 1 ||
    args.length === 2 && probes.some(probe => probe.service === args[1]));
  check(live || !args.length, "Usage: node " + command + " [--capture-public [greenhouse|lever|ashbyhq]]");
  const server = await startBoardsEmulator();
  const results = [];
  try {
    const url = new URL(server.origin);
    check(url.protocol === "http:" && url.hostname === "127.0.0.1" && Number(url.port) >= 1024 && url.origin === server.origin,
      "Expected fresh IPv4 loopback board emulator");
    for (const probe of probes) {
      try {
        results.push(await compare(probe, server.origin, live && (!args[1] || args[1] === probe.service), outputRoot));
      } catch (error) {
        results.push({ service: probe.service, match: false, error: error instanceof Refusal ? error.message : "Capture or validation failed" });
      }
    }
  } finally {
    await server.close();
  }
  return { scope: "Observed GET response structure only", credentialed: false, registryUpdated: false, results };
}

if (import.meta.main) {
  const report = await boardParity(process.argv.slice(2));
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  if (report.results.some(row => !row.match)) process.exitCode = 1;
}
