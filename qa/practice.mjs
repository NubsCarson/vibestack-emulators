// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
// spec/index.md, "Story: Review and confirm"
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { closeBrowser } from "./close-browser.ts";
import { localResultLink, performWithWalkthrough } from "./practice-walkthrough.mjs";
import { discoverWebsiteTwins, practiceTasks } from "./consumer.mjs";
import { approvals, compactGoogleSubmit, journeys, researchResult, researchSteps, revealSearch, searchField } from "./practice-actions.mjs";

const stories = new Map(readFileSync(new URL("../src/buttons.html", import.meta.url), "utf8").trim().split(/\r?\n/)
  .map(html => [/data-quint="([^"]+)"/.exec(html)[1], /data-story='([^']+)'/.exec(html)[1]]));
const names = Object.keys(journeys);
const viewport = { width: 1440, height: 960 };
export const nativeActionVersion = 1;

async function json(url, reset = false) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: "error",
    ...(reset ? { method: "POST", headers: { "content-type": "application/json" }, body: "{}" } : {}) });
  assert.equal(response.status, 200);
  return response.json();
}

function signature(data) {
  const fields = new URLSearchParams(data);
  fields.sort();
  return fields.toString();
}

function gate(page, { origin, run }, site) {
  const errors = [];
  let permit;
  page.on("pageerror", error => errors.push(error.message));
  function inScope(url) {
    return url.origin === origin && !url.username && !url.password &&
      url.pathname.startsWith("/sites/" + site.id + "/") && url.search === "?run=" + run;
  }
  function allowed(request) {
    const url = new URL(request.url());
    if (request.method() === "GET" && request.resourceType() === "image" && /^data:image\/svg\+xml[,;]/.test(url.href)) return true;
    if (url.origin !== origin || url.username || url.password) return false;
    if (request.method() === "GET") {
      if (request.resourceType() === "document") return inScope(url);
      if (site.id === "cloudflare" && request.resourceType() === "image" && url.href === origin + "/sites/cloudflare/dns/logo.svg") return true;
      if (request.resourceType() === "font" && !url.search && /^\/sites\/cloudflare\/dns\/(?:inter|mono)\.woff2$/.test(url.pathname)) return true;
      return !url.search && /^\/(?:styles\.css|controls\.js|favicon\.ico|(?:art|marks|media|portal|previews)\/[\w./-]+)$/.test(url.pathname);
    }
    if (request.method() !== "POST" || !inScope(url) || permit?.url !== url.href ||
        !request.headers()["content-type"]?.startsWith("application/x-www-form-urlencoded") ||
        signature(request.postData()) !== permit.body) return false;
    permit = undefined;
    return true;
  }
  return {
    inScope,
    allow(request) {
      if (allowed(request)) return true;
      errors.push("Unexpected " + request.method() + " " + request.resourceType() + " " + new URL(request.url()).protocol);
      return false;
    },
    arm(url, body) {
      assert.ok(!permit && inScope(new URL(url)), "Expected one local form");
      permit = { url, body: signature(body) };
    },
    check() {
      assert.deepEqual(errors, []);
      assert.equal(permit, undefined, "Expected a single matching browser submission");
      assert.ok(inScope(new URL(page.url())), "Page left the local practice site");
    },
  };
}

async function openPage(context, catalog, site, playwright, agent) {
  const page = agent ? agent.page : await context.newPage();
  if (agent) assert.equal(page.context(), context, "The driver must use the isolated practice context");
  page.setDefaultTimeout(15_000);
  const policy = gate(page, catalog, site);
  if (playwright) {
    await context.routeWebSocket("**/*", socket => socket.close());
    await context.route("**/*", route => {
      if (!policy.allow(route.request())) return route.abort("blockedbyclient");
      return agent ? route.fallback() : route.continue();
    });
  } else {
    await page.setViewport(viewport);
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on("request", request => policy.allow(request) ? request.continue() : request.abort());
  }
  const [response] = agent
    ? await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), agent.perform("navigate", site.url)])
    : [await page.goto(site.url, { waitUntil: "domcontentloaded" })];
  assert.equal(response?.status(), 200);
  policy.check();
  return { page, policy };
}

async function button(page, playwright, name, operation, compact) {
  const buttons = playwright
    ? await page.getByRole("button", { name, exact: true }).elementHandles()
    : await page.$$('::-p-aria([role="button"][name="' + name + '"])');
  const matches = [];
  for (const el of buttons) {
    if (await el.evaluate((n, {op, selector}) => n.dataset.action === op && (!selector || n.matches(selector)),
      {op:operation, selector:compact && compactGoogleSubmit})) matches.push(el);
  }
  assert.equal(matches.length, 1, "Expected one " + name + " control for " + operation);
  return matches[0];
}

export async function inspectPracticeForm(el, site, label, operation, state, query) {
  assert.ok(site.actions.includes(operation), "Operation is outside the selected site policy");
  const form = await el.evaluate(node => {
    const owner = node.form ?? (node.dataset.submit ? document.getElementById(node.dataset.submit) : node.closest("form"));
    if (!(owner instanceof HTMLFormElement) || owner.method !== "post" || node.disabled) return null;
    const data = new FormData(owner, node.type === "submit" ? node : undefined);
    return { url: owner.action, fields: [...data.entries()], story: node.dataset.story, quint: node.dataset.quint };
  });
  assert.ok(form, "Expected a local form owner");
  const quint = stories.has(operation) ? operation : "participate";
  assert.deepEqual([form.story, form.quint], [stories.get(quint), quint]);
  const body = new URLSearchParams(form.fields);
  assert.equal(body.size, new Set(body.keys()).size);
  assert.equal(body.get("operation"), operation);
  assert.equal(body.get("version"), state.version);
  if (operation === "verify") assert.equal(body.get("approved"), "true");
  if (operation === "selectItem" || operation === "readMessage") {
    const { query: expected, result } = researchResult(site, state);
    assert.deepEqual([state.query, label, operation, body.get("item")], [expected, result.title, result.operation, result.item],
      "Expected the named practice result");
  }
  if (query !== undefined) {
    assert.equal(operation, "search");
    const compact = site.id === "google" && label === "Google Search";
    assert.equal(body.size, compact ? 4 : 3);
    if (compact) assert.equal(body.get("btnG"), "");
    assert.ok(body.has(site.search.field));
    body.set(site.search.field, query);
  }
  return { url: form.url, body };
}

async function runSite({ page, policy, catalog, site, task, approve, client, agent }) {
  const playwright = !!client?.chromium;
  const { id } = site;
  const steps = site.readOnly ? [researchSteps(id)[0]] : journeys[id];
  const consent = site.readOnly ? undefined : approvals[id];
  assert.equal(task.requiresConfirmation, !!consent);
  if (consent) assert.deepEqual(steps.at(-1).slice(2), [consent]);
  const applied = [];
  const native = [];
  const anchored = [];
  const walkthrough = client?.walkthrough;
  async function perform(element, kind, step, text, selector) {
    if (agent) {
      const control = page.locator(selector);
      assert.equal(await control.count(), 1, "Expected a unique control for " + step);
      assert.ok(await control.evaluate((node, expected) => node === expected, element), "Driver target changed for " + step);
      await agent.perform(kind, selector, text);
      native.push(step);
    } else if (walkthrough && !["signIn", "verify"].includes(step) && !await localResultLink(element, step)) {
      if (await performWithWalkthrough({ walkthrough, page, element, kind, text, origin: catalog.origin, step })) anchored.push(step);
      native.push(step);
    } else if (kind === "click") await element.click();
    else if (kind === "fill") await element.fill(text);
    else if (playwright) await element.selectOption(text);
    else await element.select(text);
  }
  async function input(selector, kind, text) {
    const field = walkthrough || agent ? await page.waitForSelector(selector, { state: "visible" }) : page.locator(selector);
    if (kind === "select" && !playwright) await page.select(selector, text);
    else await perform(field, kind, kind + " " + selector, text, selector);
    assert.equal(await page.$eval(selector, el => el.value), text);
  }
  let state = await json(site.stateUrl);
  assert.deepEqual([state.site, state.run, state.phase, state.readOnly ?? false], [id, catalog.run, "guest", site.readOnly ?? false]);
  async function submit(label, operation, nativeQuery) {
    const compact = id === "google" && operation === "search" && label === "Google Search";
    const el = await button(page, playwright, label, operation, compact);
    const { url, body } = await inspectPracticeForm(el, site, label, operation, state, nativeQuery);
    if (operation === consent) {
      const decision = await approve({ id, run: catalog.run, operation, instruction: task.instruction });
      if (decision !== true) {
        assert.deepEqual(await json(site.stateUrl), state);
        assert.equal((await practiceTasks(catalog)).find(t => t.id === id).completed, false);
        throw new Error("Local approval declined for " + operation);
      }
    }
    policy.arm(url, body);
    const selector = compact ? "[role=search] " + compactGoogleSubmit : (operation === "search" ? '[role="search"] >> ' : "") + "role=button[name=" + JSON.stringify(label) + "s]";
    const [response, observed] = await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded" }),
      nativeQuery === undefined ? perform(el, "click", operation, undefined, selector) : client.search(page, {
        id, title: site.title, url: site.url, query: nativeQuery, searchLabel: compact ? label : site.search.label, searchName: site.search.field,
      }),
    ]);
    policy.check();
    assert.equal(response?.status(), 200, operation + " did not complete");
    if (nativeQuery !== undefined) { assert.equal(observed, nativeQuery); native.push(operation); }
    const next = await json(site.stateUrl);
    assert.deepEqual([next.site, next.run, next.phase], [id, catalog.run, operation === "signIn" ? "challenge" : "active"]);
    assert.notEqual(next.version, state.version);
    if (operation === "selectItem" || operation === "readMessage") assert.equal(next.selected, body.get("item"));
    state = next;
    applied.push(operation);
  }
  await submit("Sign in", "signIn");
  await submit("Approve", "verify");
  for (const [kind, target, value] of steps) {
    if (kind === "search") {
      const field = searchField(site.search.field);
      const { compact, opened } = await revealSearch(page, id, field);
      const label = compact ? "Google Search" : "Search";
      assert.equal(await page.$eval(field, node => node.getAttribute("aria-label")), compact ? label : site.search.label);
      if (client?.search) await submit(label, "search", target);
      else {
        await input(field, "fill", target);
        if (opened && id === "tiktok") await revealSearch(page, id, field);
        await submit(label, "search");
      }
      assert.equal(state.query, target);
      if (site.readOnly) assert.ok(state.results.length > 0, "Expected a nonempty research result for " + id);
    } else if (kind === "click") await submit(target, value);
    else if (kind === "fill" || kind === "select") await input(target, kind, value);
    else {
      assert.equal(kind, "link");
      const href = await page.$eval(target, node => node.href);
      assert.ok(policy.inScope(new URL(href)));
      const link = walkthrough || agent ? await page.waitForSelector(target, { state: "visible" }) : page.locator(target);
      const follow = () => perform(link, "click", "link", undefined, target);
      if (new URL(href).hash) await follow();
      else await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), follow()]);
    }
    policy.check();
  }
  if (consent) assert.equal(applied.filter(op => op === consent).length, 1);
  assert.equal((await page.reload({ waitUntil: "domcontentloaded" }))?.status(), 200);
  policy.check();
  assert.equal(await page.$eval(".mission summary", el => el.textContent), site.readOnly ? "Research complete" : "Task completed");
  assert.equal(await page.$eval(".mission p span:last-child", el => el.textContent), task.instruction);
  assert.deepEqual(await json(site.stateUrl), state);
  const proof = (await practiceTasks(catalog)).find(t => t.id === id);
  assert.deepEqual(proof, { ...task, completed: true });
  return { id, completed: true, readOnly: !!site.readOnly, approved: consent ?? null, applied, native, ...(anchored.length ? { anchored } : {}) };
}

export async function practiceWebsiteTasks(options = {}) {
  const { sites = names, readOnlySites = [], driver, approve, ...extra } = options;
  assert.deepEqual(Object.keys(extra), [], "Practice always starts an isolated loopback service");
  for (const group of [sites, readOnlySites]) {
    assert.ok(Array.isArray(group) && group.every(id => names.includes(id)) && new Set(group).size === group.length, "Invalid practice site selection");
  }
  assert.ok(sites.length, "Select at least one practice site");
  if (sites.some(id => approvals[id] && !readOnlySites.includes(id))) assert.equal(typeof approve, "function", "Approval callback required for practice writes");
  const { startTwins } = await import("../src/server.vibe");
  const service = await startTwins({ port: 0 });
  let browser;
  try {
    const run = "practice-" + randomUUID();
    assert.match(service.origin, /^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}$/);
    const catalog = await discoverWebsiteTwins({ baseUrl: service.origin, sites, readOnlySites, run });
    assert.deepEqual(catalog.sites.map(s => s.id), sites);
    const tasks = await practiceTasks(catalog);
    assert.ok(tasks.every(t => !t.completed));
    const client = driver ? await driver() : undefined;
    if (driver) assert.equal(typeof client?.chromium?.launch, "function");
    if (client?.openAgent) assert.ok(!client.search && !client.walkthrough, "Choose one practice driver");
    browser = driver ? await client.chromium.launch({ headless: true })
      : await (await import("puppeteer-core")).default.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
    const results = [];
    for (const [index, site] of catalog.sites.entries()) {
      const context = driver ? await browser.newContext({ acceptDownloads: false, serviceWorkers: "block", viewport })
        : await browser.createBrowserContext();
      try {
        const agent = await client?.openAgent?.(context, viewport);
        if (client?.openAgent) assert.equal(typeof agent?.perform, "function", "Expected a native action driver");
        const { page, policy } = await openPage(context, catalog, site, !!driver, agent);
        results.push(await runSite({ page, policy, catalog, site, task: tasks[index], approve, client, agent }));
      } catch (cause) {
        throw new Error(site.id + " practice failed. " + cause.message, { cause });
      } finally {
        await context.close();
        await json(site.resetUrl, true);
        const clean = await json(site.stateUrl);
        assert.deepEqual([clean.run, clean.phase, clean.history, clean.cart], [run, "guest", [], []]);
      }
    }
    assert.deepEqual(await practiceTasks(catalog), tasks);
    return { run, driver: client?.openAgent ? "native" : client?.walkthrough ? "walkthrough" : client?.search ? "playwright-search" : driver ? "playwright" : "puppeteer", results };
  } finally {
    await closeBrowser(browser);
    await service.close();
  }
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { "approve-local": { type: "boolean" }, "read-only": { type: "boolean" } } });
  const sites = positionals.length ? positionals : names;
  assert.ok(!values["read-only"] || !values["approve-local"], "Select either read-only research or approved local actions");
  const result = await practiceWebsiteTasks({
    sites, readOnlySites: values["read-only"] ? sites : [],
    approve: values["approve-local"] ? () => true : undefined,
  });
  process.stdout.write(JSON.stringify(result) + "\n");
}
