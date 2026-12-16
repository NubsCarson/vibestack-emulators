import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { compactGoogleSubmit, researchResult, revealSearch, searchField, validControl } from "./practice-actions.mjs";
import { localResultLink, performWithWalkthrough } from "./practice-walkthrough.mjs";
import { discoverWebsiteTwins, websiteCommand } from "./consumer.mjs";

async function request(url, payload) {
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    ...(payload ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) } : {}),
  });
  if (!response.ok) throw new Error("Local rehearsal returned HTTP " + response.status);
  if (payload) return response.body?.cancel();
  return response.json();
}

async function check(site, run, phase, query = "") {
  const state = await request(site.stateUrl);
  assert.deepEqual([state.site, state.run, state.phase, state.query], [site.id, run, phase, query]);
  assert.equal(state.readOnly ?? false, site.readOnly ?? false);
  assert.deepEqual(state.actions, site.actions);
  return state;
}

export const resultActionVersion = 1;

// spec/index.md, "Story: Enter a simulation / Only this machine reaches a site, by a loopback name or a hostname the catalog lists"
export async function startWebsiteTwins({ port = 0 } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError("Expected a local port");
  const { startTwins } = await import("../src/server.vibe");
  return startTwins({ port });
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
async function inspectResult(exerciseResult, task, site, run, active, previous) {
  const { query, result } = researchResult(site, active);
  const observed = await exerciseResult({ ...task, query, result });
  assert.equal(observed, query, "The browser must read back the matching search.");
  const selected = await check(site, run, "active", query);
  const thread = result.operation === "readMessage";
  assert.notEqual(selected.version, previous.version);
  assert.deepEqual([selected.view, selected.selected, selected.receipts], [thread ? "thread" : "item", result.item, []], "Open the matching result before returning.");
  assert.deepEqual(selected.history, thread ? [{ kind:"readMessage",target:result.item,text:"",detail:"" }] : []);
  assert.deepEqual(researchResult(site, selected), { query, result });
}

export async function rehearseWebsiteTwins({ baseUrl, sites, exercise, exerciseResult, readOnlySites }) {
  if (typeof exercise !== "function") throw new TypeError("A browser exercise is required.");
  if (exerciseResult !== undefined && typeof exerciseResult !== "function") throw new TypeError("Expected a result exercise.");
  const run = "agent-" + randomUUID();
  const catalog = await discoverWebsiteTwins({ baseUrl, sites, run, readOnlySites });
  const verified = [];
  for (const site of catalog.sites) {
    const { id, title, url } = site;
    const query = "orchid " + randomUUID().slice(0, 8);
    await check(site, run, "guest");
    try {
      // spec/index.md, "Story: Enter a simulation"
      await request(site.actionsUrl, { action: "signIn" });
      await check(site, run, "challenge");
      await request(site.actionsUrl, { action: "verify", approved: true });
      const active = await check(site, run, "active");
      // spec/index.md, "Story: Find and select"
      const task = { id, title, url, query, searchLabel:site.search.label, searchName:site.search.field };
      const observed = await exercise({ ...task });
      assert.equal(observed, query, "The browser must observe the exact query on the resulting page.");
      const previous = await check(site, run, "active", query);
      assert.deepEqual([previous.selected,previous.history,previous.receipts],["",[],[]]);
      if (exerciseResult) await inspectResult(exerciseResult,task,site,run,active,previous);
      verified.push(id);
    } catch (cause) {
      throw new Error(id + " agent check failed. " + cause.message, { cause });
    } finally {
      await request(site.resetUrl, {});
      await check(site, run, "guest");
    }
  }
  return verified;
}

async function searchWithWalkthrough(page, { id, url, query, searchLabel, searchName, button, buttonName, opened }, walkthrough, input) {
  const allowedOrigins = [new URL(url).origin];
  const transport = walkthrough.createPlaywrightWalkthroughTransport(page, {
    allowedOrigins, allowSameSiteSubdomains: false, allowNewTabFollow: false, maxConsequence: "stage",
  });
  try {
    let submitted = false;
    const engine = walkthrough.createWalkthroughEngine({
      goal: {
        instruction: "Search for " + query + " and quote the search term from the results.",
        allowedOrigins, maxSteps: 5, requireApprovalForCommit: true, autoDismissBlockers: false,
      },
      transport,
      ports: {
        async issueCommitGrant({ actionKind, targetLabel, targetSelector }) {
          if (actionKind !== "click" || targetLabel !== buttonName || !targetSelector || page.url() !== url) return { approved: false };
          const matches = await button.evaluate((node, expected) => {
            if (document.querySelector(expected.selector) !== node || !node.form ||
                new URL(node.form.getAttribute("action"), document.baseURI).href !== expected.url ||
                node.form.method !== "post" || node.dataset.quint !== "search" ||
                node.dataset.story !== 'spec/index.md, "Story: Find and select"') return false;
            const data = new FormData(node.form);
            return data.get("operation") === "search" && data.get(expected.searchName) === expected.query;
          }, { selector: targetSelector, query, url, searchName });
          if (!matches) return { approved: false };
          return { approved: true, commitGrant: { selector: targetSelector, grantId: randomUUID(), expiresAt: Date.now() + 10_000 } };
        },
      },
      planner: {
        async plan({ observation }) {
          if (submitted && observation.textExcerpt.includes(query)) {
            return { action: { kind: "complete", summary: "Observed the search result", quotes: [query] } };
          }
          const search = observation.controls.filter((item) => !item.disabled);
          const field = search.find((item) => item.label === searchLabel && (item.tag === "input" || item.tag === "textarea"));
          const submit = search.find((item) => item.label === buttonName && item.tag === "button" &&
            (!["cloudflare","spotify","tiktok"].includes(id) || item.type === "submit"));
          if (!field || !submit || field.sensitive || field.readOnly) {
            return { action: { kind: "block", reason: "No available search form." } };
          }
          submitted = field.hasInput && await input.inputValue() === query;
          return { action: submitted
            ? { kind: "click", ref: submit.ref, reason: "Submit the search" }
            : { kind: "fill", ref: field.ref, text: query, reason: "Enter the search term" } };
        },
      },
    });
    if (opened && id === "tiktok") {
      const filled = await engine.step();
      assert.equal(filled.status, "continue", "Expected a completed search fill");
      assert.equal(page.url(), url);
      assert.equal(await page.locator(searchField(searchName)).inputValue(), query);
      await revealSearch(page, id, searchField(searchName));
    }
    const result = await engine.run();
    if (result.status !== "completed" || !result.quotesVerified) {
      throw new Error("Walkthrough " + result.status + " (" + (result.handoff?.kind ?? result.reason ?? "missing evidence") + ")");
    }
    return result.quotes[0];
  } finally {
    transport.dispose();
  }
}

function signature(data) {
  const fields = new URLSearchParams(data);
  fields.sort();
  return fields.toString();
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
async function drive(browser, driver, { result, ...task }) {
  const { origin, search } = new URL(task.url);
  const state = () => request(origin + "/api/" + task.id + "/state" + search);
  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block" });
  const failures = [];
  let observed;
  try {
    context.setDefaultTimeout(10_000);
    let permit;
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await context.route("**/*", async (route) => {
      const incoming = route.request();
      const target = new URL(incoming.url());
      if (target.origin !== origin || target.username || target.password ||
          (incoming.resourceType() === "document" && target.href !== task.url)) {
        failures.push("Off-site request");
        return route.abort("blockedbyclient");
      }
      if (incoming.method() !== "GET") {
        if (!permit || incoming.method() !== "POST" || target.href !== task.url || incoming.resourceType() !== "document" ||
            incoming.headers()["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded" ||
            signature(incoming.postData()) !== permit) {
          failures.push("Unexpected website action");
          return route.abort("blockedbyclient");
        }
        permit = undefined;
      }
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 });
      try {
        const location = response.headers().location;
        if (location && new URL(location, target).href !== task.url) {
          failures.push("Off-site redirect");
          return await route.abort("blockedbyclient");
        }
        return await route.fulfill({ response });
      } finally {
        await response.dispose();
      }
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => failures.push(error.message));
    assert.equal((await page.goto(task.url, { waitUntil: "domcontentloaded" }))?.status(), 200);
    async function submit(control, action, values, invoke) {
      assert.equal(page.url(), task.url);
      assert.ok(await control.evaluate(validControl, action), "Unexpected " + action.id + " form");
      permit = signature({ operation:action.id, version:action.version, ...values });
      const observed = await invoke();
      assert.deepEqual(failures, []);
      assert.equal(permit, undefined, "Expected one matching browser submission");
      assert.equal(page.url(), task.url);
      return observed;
    }
    const selector = searchField(task.searchName);
    const { compact, opened } = await revealSearch(page, task.id, selector);
    const searchLabel = compact ? "Google Search" : task.searchLabel;
    const buttonName = compact ? "Google Search" : "Search";
    const scope = page.getByRole("search");
    const choices = scope.getByRole("button", { name:buttonName, exact:true });
    const button = compact ? choices.and(scope.locator(compactGoogleSubmit)) : choices;
    const field = page.locator(selector).and(scope.getByLabel(searchLabel, { exact:true }));
    assert.equal(await field.getAttribute("name"), task.searchName);
    assert.ok(await button.evaluate((node, input) => node.form && node.form === input.form, await field.elementHandle()));
    const before = await state();
    observed = await submit(button, { id:"search", story:"Find and select", version:before.version },
      { [task.searchName]:task.query, ...(compact ? {btnG:""} : {}) }, () => driver.walkthrough
        ? searchWithWalkthrough(page, { ...task, searchLabel, button, buttonName, opened }, driver.walkthrough, field)
        : driver.search(page, { ...task, searchLabel }));
    assert.equal(observed, task.query);
    assert.deepEqual(await page.locator(selector).evaluate(el => [el.getAttribute("aria-label"), el.value]), [searchLabel, task.query]);
    if (result) {
      const { title, role, item, operation, story } = result;
      const found = await state();
      assert.notEqual(found.version, before.version);
      assert.equal(found.query, task.query);
      assert.deepEqual(found.results.filter(row => row.title === title).map(row => row.id), [item]);
      const match = page.getByRole(role, { name:title, exact:true });
      assert.equal(await match.count(), 1, "Expected a unique matching result");
      const element = await match.elementHandle();
      await submit(element, { id:operation, story, version:found.version, item }, { item }, async () => {
        const native = driver.walkthrough && role === "button" && !await localResultLink(element, operation);
        const [response] = await Promise.all([page.waitForNavigation({ waitUntil:"domcontentloaded" }), native
          ? performWithWalkthrough({ walkthrough:driver.walkthrough, page, element, kind:"click", origin, step:operation })
          : element.click()]);
        assert.equal(response?.status(), 200);
      });
      const heading = page.getByRole("heading", { name:title, exact:true });
      await heading.waitFor({ state:"visible" });
      assert.equal((await heading.innerText()).trim(), title);
    }
  } finally {
    try {
      await Promise.all(context.pages().map(page => page.close()));
      await context.unrouteAll({ behavior: "wait" });
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(failures, []);
  return observed;
}

const taskSetup = "Agent handoff needs /api/tasks. Update your vibestack-emulators checkout or bundle, restart the local server and retry.";

async function agentLinks({ baseUrl, run, sites, readOnlySites }) {
  const result = await websiteCommand({ baseUrl, run, sites, tasks: true, readOnlySites }).catch((cause) => {
    if (cause instanceof Error && /practice tasks|unexpected task for/i.test(cause.message)) {
      throw new Error(taskSetup, { cause });
    }
    throw cause;
  });
  if (!Array.isArray(result.data.tasks)) throw new Error(taskSetup);
  const restricted = new Set(result.data.sites.filter(site => site.readOnly).map(site => site.id));
  const blocked = result.data.tasks.filter((task) => restricted.has(task.id));
  if (!blocked.length) return result;
  const readOnly = blocked.map(({ id, url, prompt }) => ({ id, url, prompt }));
  const data = { ...result.data, tasks: result.data.tasks.filter((task) => !restricted.has(task.id)), readOnly };
  const lines = result.lines.filter((line) => !blocked.some((task) => line.includes(task.prompt)));
  return { ok: true, data, lines: [...lines, ...readOnly.map((item) => "[read-only] " + item.prompt)] };
}

// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Review and confirm"
export async function practiceAgentCommand({ baseUrl, run, sites, driver, readOnlySites = [] }) {
  const mode = process.env.VIBESTACK_TWINS_PRACTICE;
  if (mode !== "read-only" && mode !== "approve-local") {
    throw new Error("Set VIBESTACK_TWINS_PRACTICE to read-only or approve-local for one command.");
  }
  const catalog = await discoverWebsiteTwins({ baseUrl, run, sites });
  const { sites: fixtures } = await import("../src/catalog.vibe");
  const { taskFor } = await import("../src/tasks.vibe");
  const { initial } = await import("../gen/index.ts");
  const { approvals } = await import("./practice-actions.mjs");
  const { practiceWebsiteTasks } = await import("./practice.mjs");
  assert.ok(Array.isArray(readOnlySites), "Expected read-only site IDs");
  const restricted = new Set(readOnlySites);
  const pending = new Map();
  for (const site of catalog.sites) {
    const fixture = fixtures.find(row => row.id === site.id);
    assert.ok(fixture && ["signIn","verify","search"].every(action => site.actions.includes(action)), "Unsupported practice site");
    if (mode === "read-only" || site.readOnly || !fixture.actions.every(action => site.actions.includes(action))) restricted.add(site.id);
    if (!restricted.has(site.id) && Object.hasOwn(approvals, site.id)) pending.set(site.id, fixture);
  }
  let session;
  function approve({ id, operation, instruction, run }) {
    const fixture = pending.get(id);
    if (!fixture || operation !== approvals[id] || !/^practice-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(run) ||
        run === catalog.run || (session && session !== run)) return false;
    const task = taskFor(fixture, run, initial);
    if (!task.requiresConfirmation || instruction !== task.instruction) return false;
    session = run;
    return pending.delete(id);
  }
  const practice = await practiceWebsiteTasks({
    sites: catalog.sites.map(site => site.id), readOnlySites: [...restricted], driver,
    approve: mode === "approve-local" ? approve : undefined,
  });
  assert.equal(pending.size, 0);
  if (session) assert.equal(session, practice.run);
  const lines = practice.results.map(({ id, approved, readOnly }) =>
    id + " · " + (readOnly ? "read-only search" : approved ? "approved local " + approved : "task completed"));
  return {
    ok: true, data: { practice: { mode, ...practice } },
    lines: ["Practice ran on a fresh local simulator and reset its data. The attached run was unchanged.", ...lines],
  };
}

export const runPolicyVersion = 1;

export async function websiteAgentCommand({ baseUrl, run, sites, driver, readOnlySites = [] }) {
  if (process.env.VIBESTACK_TWINS_PRACTICE !== undefined) {
    if (typeof driver !== "function") throw new Error("Practice requires the app's browser driver. Enable --browse.");
    return practiceAgentCommand({ baseUrl, run, sites, driver, readOnlySites });
  }
  const result = await agentLinks({ baseUrl, run, sites, readOnlySites });
  if (!driver) return result;
  const client = await driver();
  const browser = await client.chromium.launch({ headless: true });
  try {
    const verified = await rehearseWebsiteTwins({
      baseUrl: result.data.origin, sites: result.data.sites.map((row) => row.id),
      readOnlySites: result.data.sites.filter(site => site.readOnly).map(site => site.id),
      exercise: (task) => drive(browser, client, task),
      exerciseResult: (task) => drive(browser, client, task),
    });
    return {
      ok: true,
      data: { ...result.data, verified },
      lines: [...result.lines, "Verified browser search, matching detail and reset for " + verified.join(", ") + "."],
    };
  } finally {
    await browser.close();
  }
}
