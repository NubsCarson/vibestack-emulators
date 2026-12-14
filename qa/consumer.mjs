import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";

const siteId = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const runId = /^[A-Za-z0-9_-]{1,64}$/;
const local = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::[1-9]\d{0,4})?\/?$/;

function endpoints(origin, site, run) {
  const { id, title, path, apiPath, actions } = site ?? {};
  if (
    typeof id !== "string" || !siteId.test(id) ||
    typeof title !== "string" || !title.trim() || /\p{Cc}/u.test(title) ||
    path !== "/sites/" + id + "/" ||
    (apiPath !== "/api/" + id && apiPath !== "/api/" + id + "/") ||
    !Array.isArray(actions) || !actions.length ||
    !actions.every((action) => typeof action === "string" && /^[A-Za-z][A-Za-z0-9_-]*$/.test(action))
  ) throw new Error("Invalid website entry in /api/catalog.");
  const scope = "?run=" + run;
  const api = origin + "/api/" + id + "/";
  return {
    id, title, actions,
    url: origin + path + scope,
    stateUrl: api + "state" + scope,
    actionsUrl: api + "actions" + scope,
    resetUrl: api + "reset" + scope,
  };
}

export async function discoverWebsiteTwins({
  baseUrl = process.env.VIBESTACK_TWINS_URL ?? "http://127.0.0.1:4319",
  run = "default",
  sites = [],
} = {}) {
  if (typeof baseUrl !== "string" || !local.test(baseUrl)) {
    throw new Error("VIBESTACK_TWINS_URL must be a loopback HTTP origin without credentials, paths, queries or fragments.");
  }
  if (typeof run !== "string" || !runId.test(run)) throw new Error("Invalid run. Use up to 64 letters, digits, hyphens or underscores.");
  if (!Array.isArray(sites) || !sites.every((id) => typeof id === "string" && siteId.test(id))) throw new Error("Invalid website ID.");
  const { origin } = new URL(baseUrl);
  const response = await fetch(origin + "/api/catalog", { redirect: "error", signal: AbortSignal.timeout(10_000) })
    .catch((cause) => { throw new Error("Cannot load the local catalog at " + origin + ". Start vibestack-emulators with pnpm start.", { cause }); });
  if (!response.ok) throw new Error("Website catalog returned HTTP " + response.status + ".");
  const catalog = await response.json();
  if (catalog?.version !== 1 || !Array.isArray(catalog.sites) || !catalog.sites.length) throw new Error("Expected website catalog version 1.");
  const rows = catalog.sites.map((site) => endpoints(origin, site, run));
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (byId.size !== rows.length) throw new Error("Duplicate website ID in catalog.");
  const selected = sites.length ? [...new Set(sites)].map((id) => {
    if (!byId.has(id)) throw new Error("Unknown website ID " + id + ". Available sites are " + [...byId.keys()].join(", ") + ".");
    return byId.get(id);
  }) : rows;
  return { ok: true, version: 1, origin, run, sites: selected };
}

export async function websiteCommand({ browse = false, ...options } = {}) {
  const catalog = await discoverWebsiteTwins(options);
  const lines = catalog.sites.map(({ id, title, url }) => id + " (" + title + ")  " + url);
  if (!browse) return { ok: true, data: catalog, lines };
  const { verifyWebsites } = await import("./consumer-browser.mjs");
  const isolated = await discoverWebsiteTwins({ ...options, run: "qa-" + randomUUID() });
  const verified = await verifyWebsites(isolated);
  lines.push("Verified sign-in, demo verification, search and reset for " + verified.join(", ") + ".");
  return { ok: true, data: { ...catalog, verified }, lines };
}

if (import.meta.main) {
  const json = process.argv.slice(2).includes("--json");
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        url: { type: "string" },
        run: { type: "string" },
        browse: { type: "boolean" },
        json: { type: "boolean" },
      },
    });
    const result = await websiteCommand({ sites: positionals, run: values.run, baseUrl: values.url, browse: values.browse });
    process.stdout.write((json ? JSON.stringify(result.data) : result.lines.join("\n")) + "\n");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(JSON.stringify({ ok: false, error: message }) + "\n");
    else process.stderr.write(message + "\n");
    process.exitCode = 1;
  }
}
