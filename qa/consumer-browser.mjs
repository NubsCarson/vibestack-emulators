import { closeBrowser } from "./close-browser.ts";
import assert from "node:assert/strict";
import { collapsedSearch, researchResult, researchSteps, validControl } from "./practice-actions.mjs";
import puppeteer from "puppeteer-core";

async function checkState(site, run, phase, query = "") {
  const response = await fetch(site.stateUrl, { redirect: "error", signal: AbortSignal.timeout(10_000) });
  assert.equal(response.status, 200, site.id + " state");
  const state = await response.json();
  assert.deepEqual([state.site, state.run, state.phase, state.query], [site.id, run, phase, query]);
  assert.equal(state.readOnly ?? false, site.readOnly ?? false, site.id + " browser run policy");
  assert.deepEqual(state.actions, site.actions, site.id + " browser actions");
  return state;
}

async function submit(page, name, action, story, scope = "") {
  const button = await page.waitForSelector(scope + '::-p-aria([name="' + name + '"][role="button"])', { visible: true });
  const binding = await button.evaluate((node) => [node.tagName, node.dataset.quint, node.dataset.story]);
  assert.deepEqual(binding, ["BUTTON", action, 'spec/index.md, "Story: ' + story + '"']);
  const [result] = await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), button.click()]);
  assert.equal(result?.status(), 200, "Submitting " + name);
}

async function journey(page, site, origin, run) {
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === origin || url.protocol === "data:") return request.continue();
    failures.push("Blocked off-site request to " + url.origin);
    return request.abort();
  });
  assert.equal((await page.goto(site.url, { waitUntil: "domcontentloaded" }))?.status(), 200, site.id);
  const query = await exerciseWebsite(page,site,run);
  await page.reload({ waitUntil: "domcontentloaded" });
  const result = `form[role="search"] [name="${site.search.field}"]`;
  assert.equal(await page.$eval(result, (field) => field.value), query);
  await openWebsiteResult(page,site,run);
  assert.deepEqual(failures, []);
}

// spec/index.md, "Story: Enter a simulation"
export async function exerciseWebsite(page, site, run) {
  assert.equal(page.url(), site.url);
  await checkState(site, run, "guest");
  await submit(page, "Sign in", "signIn", "Enter a simulation");
  await checkState(site, run, "challenge");
  await submit(page, "Approve", "verify", "Enter a simulation");
  await checkState(site, run, "active");
  // spec/index.md, "Story: Find and select"
  const [[,query]] = researchSteps(site.id);
  const external = site.id === "uber" ? "ride-search" : site.id === "taskrabbit" ? "tr-search" :
    site.id === "craigslist" && await page.$(".cl-mobile-homepage") ? "cl-search" : "";
  const input = external ? `div[role="search"] input[form="${external}"][name="${site.search.field}"]`
    : `form[role="search"] [name="${site.search.field}"]`;
  if (external) assert.ok(await page.$eval(input, field => field.form?.method === "post" &&
    field.form.action === location.href && field.form.elements.namedItem(field.name) === field &&
    field.closest("[role=search]").querySelector("button[data-action=search]")?.form === field.form));
  const compactGoogle = site.id === "google" && await page.$eval(input, field => field.matches("input#mib.FjeS4b[type=text]"));
  assert.equal(await page.$eval(input, el => el.getAttribute("aria-label")),compactGoogle ? "Google Search" : site.search.label);
  if (collapsedSearch[site.id] && !await page.$eval(input,el => el.checkVisibility({visibilityProperty:true}))) {
    await page.click(collapsedSearch[site.id]);
    assert.ok(await page.$eval(input,el => document.activeElement === el), "Collapsed search did not focus the query");
  }
  await page.locator(input).fill(query);
  await submit(page, compactGoogle ? "Google Search" : "Search", "search", "Find and select",
    site.id === "cloudflare" || compactGoogle ? "form[role=search] " : "");
  await checkState(site, run, "active", query);
  return query;
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
export async function openWebsiteResult(page, site, run) {
  const [[,query]] = researchSteps(site.id);
  const state = await checkState(site,run,"active",query);
  const {result:{title,operation:action,item,role,story}} = researchResult(site,state);
  const thread = action === "readMessage";
  const name = '::-p-aria([name="' + title + '"][role="' + role + '"])';
  const matches = await page.$$(name);
  assert.equal(matches.length,1,site.id + " accessible result");
  assert.equal(page.url(),site.url);
  assert.ok(await matches[0].evaluate(validControl,{
    id:action, story, version:state.version, item,
  }),site.id + " scoped result form");
  const [response] = await Promise.all([page.waitForNavigation({waitUntil:"domcontentloaded"}),matches[0].click()]);
  assert.equal(response?.status(),200,site.id + " open result");
  assert.equal(page.url(),site.url);
  const selected = await checkState(site,run,"active",query);
  assert.notEqual(selected.version,state.version);
  assert.deepEqual([selected.selected,selected.view,selected.receipts],[item,thread ? "thread" : "item",[]]);
  const heading = '::-p-aria([role="heading"][name="' + title + '"])';
  const detail = await page.waitForSelector(heading,{visible:true});
  assert.equal(await detail.evaluate(node => node.innerText.trim()),title);
}

export async function verifyWebsites({ origin, run, sites }) {
  const location = process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" };
  const browser = await puppeteer.launch({ ...location, timeout:150_000, protocolTimeout:150_000 });
  try {
    for (const site of sites) {
      const context = await browser.createBrowserContext();
      try {
        await journey(await context.newPage(), site, origin, run);
      } catch (cause) {
        throw new Error(site.id + " browser check failed. " + cause.message, { cause });
      } finally {
        await context.close();
        const reset = await fetch(site.resetUrl, {
          method: "POST", headers: { "content-type": "application/json" }, body: "{}",
          redirect: "error", signal: AbortSignal.timeout(10_000),
        });
        assert.ok(reset.ok, site.id + " reset failed");
        await checkState(site, run, "guest");
      }
    }
    return sites.map((site) => site.id);
  } finally {
    await closeBrowser(browser);
  }
}
