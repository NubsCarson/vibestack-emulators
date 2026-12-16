import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import "vibelang/register";

const siteId = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const runId = /^[A-Za-z0-9_-]{1,64}$/;
const local = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::[1-9]\d{0,4})?\/?$/;

function endpoints(origin, site, run) {
  const { id, title, path, apiPath, actions, readOnly } = site ?? {};
  if (
    typeof id !== "string" || !siteId.test(id) ||
    typeof title !== "string" || !title.trim() || /\p{Cc}/u.test(title) ||
    path !== "/sites/" + id + "/" ||
    (apiPath !== "/api/" + id && apiPath !== "/api/" + id + "/") ||
    (readOnly !== undefined && typeof readOnly !== "boolean") ||
    !Array.isArray(actions) || !actions.length ||
    !actions.every((action) => typeof action === "string" && /^[A-Za-z][A-Za-z0-9_-]*$/.test(action))
  ) throw new Error("Invalid website entry in /api/catalog.");
  const { label,field } = site.search ?? {label:"Search",field:"q"};
  if (typeof label !== "string" || !label.trim() || label.length > 100 || /\p{Cc}/u.test(label) ||
    !["q","search","search_query"].includes(field)) throw new Error("Unexpected website search metadata.");
  const scope = "?run=" + run;
  const api = origin + "/api/" + id + "/";
  return {
    id, title, actions, search:{label,field}, ...(readOnly === undefined ? {} : { readOnly }),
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
  readOnlySites = [],
} = {}) {
  if (typeof baseUrl !== "string" || !local.test(baseUrl)) {
    throw new Error("VIBESTACK_TWINS_URL must be a loopback HTTP origin without credentials, paths, queries or fragments.");
  }
  if (typeof run !== "string" || !runId.test(run)) throw new Error("Invalid run. Use up to 64 letters, digits, hyphens or underscores.");
  for (const list of [sites, readOnlySites]) {
    if (!Array.isArray(list) || !list.every((id) => typeof id === "string" && siteId.test(id))) throw new Error("Invalid website ID.");
  }
  const { origin } = new URL(baseUrl);
  if (readOnlySites.length) {
    const configured = await fetch(origin + "/api/policy?run=" + run, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { "content-type": "application/json" }, body: JSON.stringify({ readOnlySites }),
    });
    if (!configured.ok) throw new Error("Cannot set read-only sites. Check the site IDs and restart an updated local server.");
    const policy = await configured.json();
    if (policy.version !== 1 || policy.run !== run || !Array.isArray(policy.readOnlySites) ||
      !readOnlySites.every(id => policy.readOnlySites.includes(id))) throw new Error("Missing read-only run policy.");
  }
  const response = await fetch(origin + "/api/catalog", {
    redirect: "error", signal: AbortSignal.timeout(10_000), headers: { "x-vibestack-namespace": run },
  })
    .catch((cause) => { throw new Error("Cannot load the local catalog at " + origin + ". Start vibestack-emulators with pnpm start.", { cause }); });
  if (!response.ok) throw new Error("Website catalog returned HTTP " + response.status + ".");
  const catalog = await response.json();
  if (catalog?.version !== 1 || !Array.isArray(catalog.sites) || !catalog.sites.length) throw new Error("Expected website catalog version 1.");
  const rows = catalog.sites.map((site) => endpoints(origin, site, run));
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (byId.size !== rows.length) throw new Error("Duplicate website ID in catalog.");
  if (!readOnlySites.every(id => byId.get(id)?.readOnly)) throw new Error("Catalog does not enforce the read-only run policy.");
  const selected = sites.length ? [...new Set(sites)].map((id) => {
    if (!byId.has(id)) throw new Error("Unknown website ID " + id + ". Available sites are " + [...byId.keys()].join(", ") + ".");
    return byId.get(id);
  }) : rows;
  return { ok: true, version: 1, origin, run, sites: selected };
}

export async function practiceTasks(catalog) {
  const { agentPrompt } = await import("../src/prompt.vibe")
  const { origin, run, sites } = catalog
  if (!local.test(origin) || !runId.test(run)) throw new Error("Use a local catalog with a valid run.")
  const res = await fetch(origin + "/api/tasks?run=" + run, { redirect:"error",signal:AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error("Cannot discover practice tasks.")
  const body = await res.json()
  if (body.version !== 1 || body.run !== run || !Array.isArray(body.tasks)) throw new Error("Expected the current run's practice tasks.")
  return sites.map(({ id,url,readOnly }) => {
    const task = body.tasks.find(row => row.id === id)
    if (!task || task.startPath !== "/sites/" + id + "/?run=" + run || origin + task.startPath !== url ||
        typeof task.instruction !== "string" || !task.instruction.trim() || typeof task.completed !== "boolean" ||
        typeof task.requiresConfirmation !== "boolean") throw new Error("Unexpected task for " + id)
    const { instruction,completed,requiresConfirmation } = task
    const prompt = agentPrompt(origin,url,task,readOnly)
    return { id,url,instruction,requiresConfirmation,completed,prompt }
  })
}

// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Review and confirm"
export async function websiteCommand({ browse = false, tasks = false, ...options } = {}) {
  if (process.env.VIBESTACK_TWINS_PRACTICE !== undefined) {
    if (browse !== true) throw new Error("Practice requires --browse.");
    if (tasks) throw new Error("Run --tasks separately to inspect the attached run.");
    const { practiceAgentCommand } = await import("./agent.mjs");
    const { baseUrl, run, sites, readOnlySites } = options;
    return practiceAgentCommand({ baseUrl, run, sites, readOnlySites });
  }
  const catalog = await discoverWebsiteTwins(options);
  const lines = catalog.sites.map(({ id, title, url, readOnly }) => id + " (" + title + ")" + (readOnly ? " [read-only]" : "") + "  " + url);
  if (tasks) {
    catalog.tasks = await practiceTasks(catalog)
    for (const task of catalog.tasks) lines.push((task.completed ? "[done] " : "[open] ") + task.prompt)
  }
  if (!browse) return { ok: true, data: catalog, lines };
  const { verifyWebsites } = await import("./consumer-browser.mjs");
  const isolated = await discoverWebsiteTwins({
    baseUrl: catalog.origin, run: "qa-" + randomUUID(),
    sites: catalog.sites.map(site => site.id),
    readOnlySites: catalog.sites.filter(site => site.readOnly).map(site => site.id),
  });
  const verified = await verifyWebsites(isolated);
  lines.push("Verified sign-in, demo verification, search, result detail and reset for " + verified.join(", ") + ".");
  return { ok: true, data: { ...catalog, verified }, lines };
}

async function main() {
  const json = process.argv.slice(2).includes("--json");
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        url: { type: "string" },
        run: { type: "string" },
        browse: { type: "boolean" },
        tasks: { type: "boolean" },
        json: { type: "boolean" },
      },
    });
    const result = await websiteCommand({ sites: positionals, run: values.run, baseUrl: values.url, browse: values.browse, tasks: values.tasks });
    process.stdout.write((json ? JSON.stringify(result.data) : result.lines.join("\n")) + "\n");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(JSON.stringify({ ok: false, error: message }) + "\n");
    else process.stderr.write(message + "\n");
    process.exitCode = 1;
  }
}

if (import.meta.main) void main();
