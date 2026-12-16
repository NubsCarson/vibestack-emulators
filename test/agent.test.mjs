// spec/index.md, "Story: Enter a simulation"; spec/index.md, "Story: Find and select"
import { spawn } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { once } from "node:events";
import { createHash, X509Certificate } from "node:crypto";
import { request } from "node:https";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import puppeteer from "puppeteer-core";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { closeBrowser } from "../qa/close-browser.ts";
import { androidCommand, checkServer, deviceSession, observePage, tour } from "../qa/android.mjs";
import { startFrameTwins } from "../qa/frame.mjs";
import { discoverWebsiteTwins } from "../qa/consumer.mjs";
import { exerciseWebsite, openWebsiteResult } from "../qa/consumer-browser.mjs";
import { startDeviceTwins } from "../qa/device.mjs";
import { practiceAgentCommand, rehearseWebsiteTwins, resultActionVersion, websiteAgentCommand } from "../qa/agent.mjs";
import { compactGoogleSubmit, revealSearch, searchField, validControl } from "../qa/practice-actions.mjs";
import { localResultLink } from "../qa/practice-walkthrough.mjs";
import { inspectPracticeForm, practiceWebsiteTasks } from "../qa/practice.mjs";
import { startTwins } from "../src/server.vibe";

// spec/index.md, "Story: Enter a simulation / Only this machine reaches a site, by a loopback name or a hostname the catalog lists"
// spec/index.md, "Story: Enter a simulation / Only a guest can start sign-in and only a successful challenge opens a session"
// spec/index.md, "Story: Find and select"
test("an embedded browser can use just its named local run, with other apps and API frames refused",async () => {
  for (const origin of ["http://localhost","https://127.0.0.1:5196","http://127.1:5196","http://127.0.0.1:80",
    "http://127.0.0.1:65536","http://localhost:5196/","http://localhost:5196/path","http://localhost:5196#other",
    "http://localhost:5196; frame-src *","http://localhost@outside.invalid:5196","http://example.org:4321",null]) {
    await expect(startFrameTwins(origin,"trial")).rejects.toThrow("loopback");
  }
  const app = createServer((_req,res) => {
    res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
    res.end('<!doctype html><title>App</title><iframe title="Website" sandbox="allow-forms allow-same-origin allow-scripts"></iframe>');
  });
  app.listen(0,"127.0.0.1");
  await once(app,"listening");
  const parent = "http://127.0.0.1:" + app.address().port;
  let browser,service;
  try {
    for (const run of [null,undefined,"","demo?run=other","../outside","a".repeat(65)])
      await expect(startFrameTwins(parent,run)).rejects.toThrow("loopback");
    service = await startFrameTwins(parent,"handheld");
    const {origin,run,directory} = service;
    const other = origin.replace("127.0.0.1","localhost");
    expect(directory).toBe(origin+"/?run=handheld");
    const catalog = await (await fetch(origin+"/api/catalog?run="+run)).json();
    expect(catalog.sites).toHaveLength(17);
    const urls = [directory,...catalog.sites.map(site => origin + site.path + "?run=" + run)];
    for (const address of urls) {
      const response = await fetch(address);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-security-policy")).toContain("frame-ancestors "+parent+";");
      expect(response.headers.has("access-control-allow-origin")).toBe(false);
      await response.text();
    }
    for (const path of ["/","/?run=different","/sites/gmail/","/sites/gmail/?run=other","/guide?run=handheld","/api/catalog?run=handheld"]) {
      const response = await fetch(origin+path);
      expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none';");
      await response.text();
    }
    const state = async name => (await fetch(origin+"/api/gmail/state?run="+name)).json();
    for (const foreign of ["null",parent,other]) {
      const denied = await fetch(origin+"/api/gmail/actions?run=handheld",{
        method:"POST",headers:{origin:foreign,"content-type":"application/json"},body:'{"action":"signIn"}'
      });
      expect(denied.status).toBe(403);
    }
    browser = await puppeteer.launch({
      ...(process.env.CHROME ? { executablePath:process.env.CHROME } : {channel:"chrome"}),timeout:150_000,protocolTimeout:150_000,
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(60_000);
    const foreign = [];
    const errors = [];
    const alternate = parent.replace("127.0.0.1","localhost");
    page.on("pageerror",error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on("request",r => {
      const url = new URL(r.url());
      if ([parent,origin,alternate].includes(url.origin) || url.protocol === "data:") return r.continue();
      foreign.push(url.origin);
      return r.abort();
    });
    async function frame(appUrl,target) {
      await page.goto(appUrl,{waitUntil:"load"});
      await page.$eval("iframe",(slot,url) => new Promise(resolve => {
        slot.addEventListener("load",() => resolve(true),{once:true});
        slot.src = url;
      }),target);
      return page.mainFrame().childFrames()[0];
    }
    for (const [owner,target] of [[alternate,directory],[parent,origin+"/?run=other"],[parent,origin+"/api/catalog?run=handheld"]]) {
      const blocked = await frame(owner,target);
      expect(blocked.url()).not.toBe(target);
      expect(await blocked.$("a.tile,pre")).toBeNull();
    }
    const website = await frame(parent,directory);
    expect(await website.$$eval("a.tile",tiles=>tiles.map(el => el.href))).toEqual(urls.slice(1));
    const navigate = async (role,name,action,status=200) => {
      const control = await website.$('::-p-aria([role="'+role+'"][name="'+name+'"])');
      expect(control,name).toBeTruthy();
      if (action) expect(await control.evaluate(el=>[el.dataset.story,el.dataset.quint]))
        .toEqual(['spec/index.md, "Story: '+(action === "search" ? "Find and select" : "Enter a simulation")+'"',action]);
      const [response] = await Promise.all([website.waitForNavigation({waitUntil:"load"}),control.click()]);
      expect(response.status()).toBe(status);
      expect(await website.$eval(".bar strong",el=>el.innerText)).toBe("Simulation");
      expect(page.url()).toBe(parent+"/");
    };
    await navigate("link","Gmail");
    await navigate("button","Sign in","signIn");
    await navigate("button","Deny","verify",409);
    expect(await website.$eval("[role=alert]",el=>el.textContent)).toContain("declined");
    expect((await state(run)).phase).toBe("challenge");
    await navigate("button","Approve","verify");
    await website.type("input[name=q]","observatory");
    await navigate("button","Search","search");
    expect((await state(run)).query).toBe("observatory");
    expect(await website.$('::-p-aria([role="button"][name="Observatory open night"])')).toBeTruthy();
    expect((await state("other")).phase).toBe("guest");
    const {sites:[listing,google,tiktok,youtube,spotify]} = await discoverWebsiteTwins({
      baseUrl:origin,run,sites:["craigslist","google","tiktok","youtube","spotify"],
    });
    const breakpoint = [390,580,581];
    for (const [site,query,selected,widths] of [
      [listing,"bicycle","bike",breakpoint],[google,"visitor","lantern",breakpoint],
      [tiktok,"sky","sky",[412]],[youtube,"solar","solar",[412]],[spotify,"moonlit","moon",[412]],
    ]) {
      for (const width of widths) {
        const mobile = await frame(parent,site.url);
        await page.$eval("iframe",(slot,width) => {
          slot.width = String(width);
          slot.height = "844";
        },width);
        await mobile.waitForFunction(size => innerWidth === size,{},width);
        expect(await exerciseWebsite(mobile,site,run)).toBe(query);
        await mobile.goto(site.url,{waitUntil:"load"});
        const field = site.id === "google" ? width <= 580 ? "input#mib.FjeS4b" : "textarea" : "input";
        expect(await mobile.$eval("[role=search] "+field+"[name="+site.search.field+"]",el=>el.value)).toBe(query);
        if (site === tiktok) {
          const before = await (await fetch(site.stateUrl)).json();
          const selector = searchField(site.search.field);
          await mobile.focus("header.bar > a");
          expect((await revealSearch(mobile,site.id,selector)).opened).toBe(true);
          expect(await mobile.$eval(selector,el=>[el.value,document.activeElement === el])).toEqual([query,true]);
          expect(await (await fetch(site.stateUrl)).json()).toEqual(before);
        }
        if (site === google && width <= 580) {
          const current = await (await fetch(site.stateUrl)).json();
          const control = await mobile.$(compactGoogleSubmit);
          const form = await inspectPracticeForm(control,site,"Google Search","search",current,query);
          expect(form.url).toBe(site.url);
          expect(form.body.get("btnG")).toBe("");
          expect(form.body.get("q")).toBe(query);
          const sibling = await mobile.$('input[type=submit][name=btnK]');
          expect(sibling).toBeTruthy();
          await expect(inspectPracticeForm(sibling,site,"Google Search","search",current,query)).rejects.toThrow();
        }
        await openWebsiteResult(mobile,site,run);
        expect(await (await fetch(site.stateUrl)).json()).toMatchObject({selected,query,view:"item",history:[]});
        expect(page.url()).toBe(parent+"/");
        const reset = await fetch(site.resetUrl,{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
        expect(reset.ok).toBe(true);
        expect(await (await fetch(site.stateUrl)).json()).toMatchObject({phase:"guest",selected:"",history:[]});
      }
    }
    expect((await state(run)).query).toBe("observatory");
    expect(errors).toEqual([]);
    expect(foreign).toEqual([]);
  } finally {
    await closeBrowser(browser);
    await service?.close();
    app.closeAllConnections();
    await new Promise(resolve => app.close(resolve));
  }
},300_000);

// spec/index.md, "Story: Enter a simulation / Only this machine reaches a site, by a loopback name or a hostname the catalog lists"
test("HTTPS device sessions use one transient loopback issuer and reject provider hosts",async () => {
  await expect(startDeviceTwins(443)).rejects.toThrow("port");
  const service = await startDeviceTwins(0);
  const {caFile,caSha256,origin} = service;
  const ca = readFileSync(caFile);
  const local = (path, options = {}) => new Promise((resolve,reject) => {
    const req = request(origin+path,{ca,...options},response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data",chunk => { body += chunk; });
      response.on("end",() => resolve({status:response.statusCode,body}));
    });
    req.on("error",reject);
    req.end(options.data);
  });
  try {
    expect(new URL(origin).hostname).toBe("127.0.0.1");
    expect(new URL(origin).protocol).toBe("https:");
    expect(readdirSync(dirname(caFile))).toEqual(["ca.pem"]);
    expect(createHash("sha256").update(ca).digest("hex")).toBe(service.caFileSha256);
    expect(createHash("sha256").update(new X509Certificate(ca).raw).digest("hex")).toBe(caSha256);
    const folder = mkdtempSync(join(tmpdir(),"android-session-"));
    try {
      const record = join(folder,"session.json");
      const issue = overrides => {
        writeFileSync(record,JSON.stringify({...service,...overrides}));
        return androidCommand(["--certificate",record]);
      };
      await expect(issue({})).resolves.toBe(new X509Certificate(ca).raw.toString("base64"));
      for (const invalid of [
        {caFileSha256:"0".repeat(64)},{caSha256:"0".repeat(64)},{origin:origin.replace("https","http")},
        {origin:origin.replace("127.0.0.1","0.0.0.0")},{origin:origin+"/path"},{origin:origin.replace("//","//user@")},
      ]) await expect(issue(invalid)).rejects.toThrow();
      await expect(androidCommand(["link",record,"browser.apk","--serial","emulator-5554"])).rejects.toThrow("Usage");
      await expect(androidCommand(["link",record,"browser.apk"])).rejects.toThrow("Usage");
      await expect(androidCommand(["browser",record,"browser.apk","com.example.app/.MainActivity","--serial"])).rejects.toThrow("Usage");
      await expect(androidCommand(["link",record,"browser.apk","com.example.app/.MainActivity","--journeys","--hold"])).rejects.toThrow("Usage");
      await expect(androidCommand(["__proto__",record,"browser.apk","com.example.app/.MainActivity"])).rejects.toThrow("Usage");
      writeFileSync(record,JSON.stringify(service));
      const savedAndroidHome = process.env.ANDROID_HOME;
      delete process.env.ANDROID_HOME;
      try {
        await expect(androidCommand(["link",record,"browser.apk","com.example.app/.MainActivity","--journeys"])).rejects.toThrow("Set ANDROID_HOME");
      } finally {
        if (savedAndroidHome !== undefined) process.env.ANDROID_HOME = savedAndroidHome;
      }
    } finally { rmSync(folder,{recursive:true,force:true}); }
    await expect(local("/health",{ca:undefined})).rejects.toThrow();
    const guide = (await local("/guide")).body;
    expect(guide).toContain("This HTTPS session is for your test browser.");
    expect(guide).toContain("export VIBESTACK_TWINS_URL=http://127.0.0.1:4319");
    expect(guide).toContain("caFileSha256");
    expect(guide).toContain("node qa/android.mjs --certificate session.json");
    expect(guide).toContain("pnpm test:android link session.json /path/to/app-debug.apk com.example.app/.MainActivity");
    expect(guide).toContain("pnpm test:android browser session.json /path/to/app-debug.apk com.example.app/.MainActivity");
    expect(guide).toContain("checks the selected result in the WebView and in saved state");
    expect(guide).toContain("--hold to explore a fresh directory with all sites signed out");
    expect(guide).toContain("pnpm test:embedded http://127.0.0.1:5196");
    const response = await local("/api/catalog");
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body).sites).toHaveLength(17);
    const host = "www.google.com:" + new URL(origin).port;
    expect((await local("/",{headers:{host},servername:"localhost"})).status).toBe(403);
    expect((await local("/",{servername:"localhost",headers:{host:"localhost:" + new URL(origin).port}})).status).toBe(200);
    const perform = (data,from=origin) => local("/api/gmail/actions?run=handheld",{
      method:"POST",headers:{"content-type":"application/json",origin:from},data:JSON.stringify(data),
    });
    expect((await perform({action:"signIn"},origin.replace("https:","http:"))).status).toBe(403);
    expect(JSON.parse((await perform({action:"signIn"})).body).phase).toBe("challenge");
    expect(JSON.parse((await perform({action:"verify",approved:true})).body).phase).toBe("active");
    expect((await local("/sites/gmail/?run=handheld")).body).toContain("Compose");
    expect(JSON.parse((await local("/api/gmail/state?run=elsewhere")).body).phase).toBe("guest");
  } finally { await service.close(); }
  expect(existsSync(caFile)).toBe(false);
  await expect(local("/health")).rejects.toThrow();
},60_000);

// spec/index.md, "Story: Enter a simulation / Only this machine reaches a site, by a loopback name or a hostname the catalog lists"
test("the Android driver reacquires its local WebView before input and never replays a tap", async () => {
  const server = await startTwins({port:0});
  let browser;
  try {
    browser = await puppeteer.launch({ ...(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:"chrome"}),timeout:150_000,protocolTimeout:150_000 });
    const port = new URL(browser.wsEndpoint()).port;
    const entry = server.origin + "/?run=android-reconnect";
    const unexpected = [];
    const open = async url => {
      const tab = await browser.newPage();
      await tab.setRequestInterception(true);
      tab.on("request",request => {
        const target = new URL(request.url());
        if (request.method() === "GET" && (target.origin === server.origin || target.protocol === "data:")) return request.continue();
        unexpected.push([request.method(),target.origin]);
        return request.abort();
      });
      await tab.goto(url,{waitUntil:"load"});
      return tab;
    };
    await open(server.origin + "/?run=other");
    let current = await open(entry);
    const closeDuringRead = tab => Promise.all([tab.evaluate("new Promise(() => {})"),current.close()]);
    const signal = AbortSignal.timeout(90_000);
    let reads = 0;
    let replacement;
    await observePage(port,entry,signal,async tab => {
      expect(await tab.evaluate("location.href")).toBe(entry);
      if (++reads === 1) {
        const pending = closeDuringRead(tab);
        replacement = open(entry);
        return pending;
      }
      expect(await tab.evaluate('document.querySelectorAll("#sites a.tile").length')).toBe(17);
    });
    expect(reads).toBe(2);
    current = await replacement;
    const interrupted = new AbortController();
    await expect(observePage(port,entry,AbortSignal.any([signal,interrupted.signal]),async tab => {
      interrupted.abort();
      await tab.tap('input[aria-label="Filter websites"]',"Filter websites");
    })).rejects.toThrow("Timed out waiting for the Filter websites touch target");
    let actions = 0;
    await expect(observePage(port,entry,signal,async tab => {
      actions++;
      await tab.tap('input[aria-label="Filter websites"]');
      await tab.send("Input.insertText",{text:"google"});
      expect(await tab.evaluate("document.activeElement.value")).toBe("google");
      await closeDuringRead(tab);
    })).rejects.toMatchObject({name:"AbortError"});
    expect(actions).toBe(1);
    expect(unexpected).toEqual([]);
  } finally {
    if (browser) await closeBrowser(browser);
    await server.close();
  }
},240_000);

// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
// spec/index.md, "Story: Review and confirm"
test("the Android driver completes full journeys and verifies HTML5 media across all 17 sites on a phone viewport", async () => {
  const service = await startDeviceTwins(0);
  const folder = mkdtempSync(join(tmpdir(),"android-journeys-"));
  let browser;
  try {
    const record = join(folder,"session.json");
    writeFileSync(record,JSON.stringify(service));
    const session = deviceSession(record);
    const run = "testing-journeys";
    const sites = await checkServer(session,run,false,true);
    expect(sites).toHaveLength(17);
    const entry = session.origin + "/?run=" + run;
    browser = await puppeteer.launch({
      ...(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:"chrome"}),
      acceptInsecureCerts:true,
      args:["--ignore-certificate-errors","--mute-audio","--autoplay-policy=no-user-gesture-required"],
      timeout:150_000,protocolTimeout:150_000,
    });
    const port = new URL(browser.wsEndpoint()).port;
    const tab = await browser.newPage();
    await tab.setViewport({ width:412, height:915, isMobile:true, hasTouch:true });
    await tab.goto(entry,{ waitUntil:"load" });
    const result = await tour(port,entry,sites,AbortSignal.timeout(300_000),session,true);
    expect(result.mediaVerified).toEqual(["tiktok","youtube","spotify"]);
  } finally {
    try { if (browser) await closeBrowser(browser); }
    finally {
      rmSync(folder,{recursive:true,force:true});
      await service.close();
    }
  }
},360_000);

test("a live diagnostics writer does not hold the runner open after browser exit", async () => {
  const child = spawn(process.execPath, ["-e", [
    'const { spawn } = require("node:child_process")',
    'spawn(process.execPath, ["-e", "process.stdin.resume()"], { stdio: [3, "ignore", "inherit"] }).unref()',
    'process.stdin.resume()',
  ].join("\n")], { stdio: ["pipe", "ignore", "pipe", "pipe"] });
  const pipes = () => process.getActiveResourcesInfo().filter(kind => kind === "PipeWrap").length;
  const exited = once(child, "exit");
  const drained = once(child.stderr, "close");
  let before;
  try {
    await closeBrowser({
      process: () => child,
      async close() {
        child.stdin.end();
        expect(await exited).toEqual([0, null]);
        before = pipes();
      },
    });
    expect(child.stderr.closed).toBe(false);
    expect(pipes()).toBe(before - 1);
  } finally {
    child.stdio[3].end();
    await drained;
  }
});

test("agent handoffs include named prompts and enforce read-only research in both JSON and text", async () => {
  const server = await startTwins({ port: 0 });
  try {
    const options = { baseUrl: server.origin, run: "training", sites: ["craigslist", "gmail"] };
    const normal = await websiteAgentCommand(options);
    const [listing, mail] = normal.data.tasks;
    expect(listing.id).toBe("craigslist");
    expect(listing.prompt).toContain("Publish a listing");
    expect(mail.prompt).toContain(normal.data.sites[1].url);
    expect(mail.prompt).toContain("Ask the user for approval");
    const restricted = await websiteAgentCommand({ ...options, readOnlySites: ["craigslist"] });
    expect(restricted.data.sites).toEqual([
      { ...normal.data.sites[0], readOnly: true, actions: ["signIn", "verify", "signOut", "reset", "search", "selectItem", "messages", "readMessage"] },
      normal.data.sites[1],
    ]);
    expect(await websiteAgentCommand(options)).toEqual(restricted);
    expect(restricted.data.tasks).toEqual([mail]);
    expect(restricted.data.readOnly).toMatchObject([{ id: "craigslist", url: listing.url }]);
    const [research] = restricted.data.readOnly;
    expect(research.prompt).toContain(listing.url);
    expect(research.prompt).toContain("read-only research");
    expect(restricted.lines.join("\n")).toContain(research.prompt);
    expect(restricted.lines.join("\n")).toContain(mail.prompt);
    expect(JSON.stringify(restricted)).not.toContain(listing.instruction);
    expect(restricted.data).not.toHaveProperty("verified");
    const browser = await puppeteer.launch({
      ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel:"chrome" }), timeout:150_000, protocolTimeout:150_000,
    });
    const folder = mkdtempSync(join(tmpdir(),"vibestack-handoff-"));
    try {
      const context = await browser.createBrowserContext();
      await context.setPermission(server.origin,{ permission:{name:"clipboard-write"}, state:"denied" });
      const client = await browser.target().createCDPSession();
      await client.send("Browser.setDownloadBehavior",{
        browserContextId:context.id, behavior:"allow", downloadPath:folder, eventsEnabled:true,
      });
      const page = await context.newPage();
      const failures = [];
      page.on("pageerror",e => failures.push(e.message));
      page.on("request",r => { if (!r.url().startsWith(server.origin + "/") && !r.url().startsWith("data:")) failures.push(r.url()); });
      await page.setViewport({width:390,height:844});
      await page.goto(server.origin + "/guide?run=training#practice");
      const instructions = await page.$eval("#practice", section => section.innerText);
      expect(instructions).toContain("68940d2");
      expect(instructions).toContain("a10781f");
      expect(instructions).toContain("The attached run stays unchanged.");
      expect(instructions).toContain("data.practice.results");
      expect(instructions).toContain("Read practice.results from the command’s JSON, or data.practice.results from the returned value");
      expect(instructions).toContain("Restricted sites stay read-only.");
      expect(instructions).toContain("VIBESTACK_TWINS_PRACTICE=approve-local");
      expect(instructions).toContain("run --tasks separately with the practice variable unset");
      expect(await page.$$eval("#practice article h3", headings => headings.map(el => el.textContent))).toEqual([
        "Command line", "Node or TypeScript", "Your app’s browser",
      ]);
      expect(await page.$$eval("#practice pre code", blocks => blocks.map(el => el.textContent))).toEqual([
        'VIBESTACK_TWINS_PRACTICE=read-only node "$VIBESTACK_EMULATORS_DIR/qa/consumer.mjs" gmail --run app-demo --browse --json',
        'const { data } = await websiteCommand({ baseUrl: process.env.VIBESTACK_TWINS_URL, run: "app-demo", sites: ["gmail"], browse: true })',
        'const { data } = await websiteAgentCommand({ baseUrl: process.env.VIBESTACK_TWINS_URL, run: "app-demo", sites: ["gmail"], driver })',
      ]);
      expect(await page.$eval("#practice", panel => panel.scrollWidth <= panel.clientWidth)).toBe(true);
      for (const [id,title,route] of [["gmail","Gmail","products/gmail/"],["gcal","Google Calendar","products/calendar/"],["cloudflare","Cloudflare","about/"]]) {
        const link = `::-p-aria([role="link"][name="Open local ${title} overview"])`;
        const url = server.origin + "/sites/" + id + "/" + route + "?run=training";
        await page.click("#" + id + " > summary");
        expect(await page.$eval(link,e => e.href)).toBe(url);
        await Promise.all([page.waitForNavigation(),page.click("#" + id + ' a[aria-label="Inspect public controls"]')]);
        expect(page.url()).toBe(server.origin + "/references?run=training&site=" + id);
        await page.click("#touch-" + id + " > summary");
        await page.click("#touch-" + id + " details > summary");
        const measured = "#touch-" + id + " details[open]";
        expect(await page.$eval(measured+" .dom-path",e => e.textContent)).toMatch(/^html › /);
        expect(await page.$eval(measured+" p:last-of-type code",e => e.textContent.length)).toBeGreaterThan(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
        await Promise.all([page.waitForNavigation(),page.click(link)]);
        expect(page.url()).toBe(url);
        expect(await page.$eval(".bar strong",e => e.innerText)).toBe("Simulation");
        await page.goto(server.origin + "/guide?run=training#websites");
      }
      await page.goto(server.origin + "/?run=training");
      const guide = await (await fetch(server.origin + "/guide")).text();
      expect(guide).toContain("VIBESTACK_TWINS_PRACTICE=read-only");
      expect(guide).toContain("VIBESTACK_TWINS_PRACTICE=approve-local");
      expect(guide).toContain("Restricted sites stay read-only.");
      expect(guide).toContain("pnpm reference:pages --mobile");
      expect(guide).toContain("results[].links.item");
      expect(guide).toContain("export VIBESTACK_TWINS_URL=" + server.origin);
      expect(guide).not.toContain("This HTTPS session is for your test browser.");
      const catalog = await websiteAgentCommand({ baseUrl:server.origin, run:"training" });
      const tasks = [...catalog.data.tasks, ...catalog.data.readOnly];
      expect(tasks).toHaveLength(17);
      expect(await page.$eval(".directory-filter [role=status]",e => e.textContent)).toBe("17 websites");
      const menu = ".directory-tools details";
      await page.click(menu + " summary");
      for (const [name,path] of [
        ["Agent tasks","/api/tasks?run=training"],["JSON catalog","/api/catalog?run=training"],
        ["Source index JSON","/api/upstream"],["Public sources and asset hashes","/marks/index.json"]
      ]) {
        const link = await page.$(menu + ' ::-p-aria([role="link"][name="' + name + '"])');
        const href = await link.evaluate(el => el.href);
        expect(href).toBe(server.origin + path);
        expect((await fetch(href)).status).toBe(200);
      }
      await page.click(menu + " summary");
      const cards = await page.$$eval(".service-card",nodes => nodes.map(node => ({
        prompt:node.querySelector("textarea").value, url:node.querySelector("a.tile").href,
        state:node.querySelector(".brief-tools a:last-child").href,
      })));
      expect(cards).toHaveLength(17);
      for (const {id,prompt,url} of tasks) {
        expect(cards.find(card => card.url === url)).toEqual({ prompt,url,state:server.origin+"/api/"+id+"/state?run=training" });
      }
      const input = page.locator('::-p-aria([name="Filter websites"])');
      await input.fill("nothing matches this");
      expect(await page.$eval(".directory-filter [role=status]",e => e.textContent)).toBe("0 websites");
      await page.click("button[data-clear-filter]");
      expect(await page.evaluate(() => document.activeElement.getAttribute("aria-controls"))).toBe("sites");
      await input.fill("craigslist");
      expect(await page.$$eval(".service-card:not([hidden])",nodes => nodes.map(n => n.querySelector("h2").textContent))).toEqual(["craigslist"]);
      await page.focus('[aria-label="Agent task for craigslist"]');
      await page.keyboard.press("Enter");
      const brief = "dialog[open]#task-craigslist";
      await page.waitForSelector(brief);
      expect(await page.$eval(brief+" textarea",field => field.value)).toBe(research.prompt);
      expect(await page.$eval(brief,e => e.textContent)).not.toContain(listing.instruction);
      expect(await page.evaluate(async () => (await navigator.permissions.query({name:"clipboard-write"})).state)).toBe("denied");
      await page.click(brief+" button[data-copy-prompt]");
      await page.waitForFunction(() => document.activeElement instanceof HTMLTextAreaElement);
      expect(await page.$eval(brief+" textarea",field => field.value.slice(field.selectionStart,field.selectionEnd))).toBe(research.prompt);
      const download = new Promise(resolve => client.on("Browser.downloadProgress",event => {
        if (event.state !== "inProgress") resolve(event.state);
      }));
      await page.click(brief+" a[download]");
      expect(await download).toBe("completed");
      expect(JSON.parse(readFileSync(join(folder,"craigslist-task.json"),"utf8"))).toEqual({
        version:1,origin:server.origin,run:"training",id:"craigslist",url:listing.url,prompt:research.prompt,
        stateUrl:server.origin+"/api/craigslist/state?run=training",requiresConfirmation:false,readOnly:true,
      });
      await page.keyboard.press("Escape");
      expect(await page.evaluate(() => document.activeElement.getAttribute("aria-controls"))).toBe("task-craigslist");
      await page.setViewport({width:1440,height:900});
      await input.fill("gmail reply");
      await page.locator('::-p-aria([name="Agent task for Gmail"])').click();
      expect(await page.$eval("dialog[open] textarea",field => field.value)).toBe(mail.prompt);
      expect(await page.$eval("dialog[open] .brief-status",e => e.textContent)).toContain("Approval required");
      await page.click("dialog[open] [data-close-dialog]");
      await page.locator('::-p-aria([name="Run name"])').fill("my-team");
      await Promise.all([page.waitForNavigation(),page.locator('::-p-aria([name="Open run"])').click()]);
      expect(page.url()).toBe(server.origin+"/?run=my-team");
      expect(await page.$eval("a.tile.craigslist",link => link.href)).toBe(server.origin+"/sites/craigslist/?run=my-team");
      expect(await page.$eval("#task-craigslist textarea",field => field.value)).toContain(listing.instruction);
      const registry = await page.goto(server.origin + "/registry?run=registry");
      expect(registry.headers()["content-security-policy"].split("; ")).toEqual(expect.arrayContaining([
        "default-src 'none'", "connect-src 'self'", "form-action 'self'", "frame-ancestors 'none'",
      ]));
      const examples = await page.evaluate(async () => {
        const run = location.search;
        const { sites } = await (await fetch("/api/catalog" + run)).json();
        const { routes } = await (await fetch("/api/providers" + run)).json();
        const rows = document.querySelectorAll("#routes tbody tr");
        return Promise.all(routes.map(async ({id,example,scope}, index) => {
          const site = sites.find(site => site.id === id);
          const link = rows[index].querySelector("td:last-child a");
          const expected = new URL(example,location.origin);
          expected.searchParams.set("run",new URLSearchParams(run).get("run"));
          if (!site || link.origin !== location.origin || link.textContent !== scope || link.pathname !== expected.pathname ||
              new URL(link.href).searchParams.toString() !== expected.searchParams.toString())
            throw new Error("Invalid provider link for " + id);
          const send = async data => {
            const response = await fetch(site.apiPath + "/actions" + run,{
              method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data),
            });
            return (await response.json()).phase;
          };
          const guest = await fetch(link.href);
          const challenge = await send({action:"signIn"});
          const active = await send({action:"verify",approved:true});
          const result = await fetch(link.href);
          const content = await result.json();
          return {id, before:guest.status, challenge, active, after:result.status, fields:Object.keys(content).length};
        }));
      });
      expect(examples.map(row => row.id).sort()).toEqual(tasks.map(row => row.id).sort());
      for (const row of examples) {
        expect(row).toMatchObject({before:403,challenge:"challenge",active:"active",after:200});
        expect(row.fields).toBeGreaterThan(0);
      }
      expect(failures).toEqual([]);
    } finally {
      await closeBrowser(browser);
      rmSync(folder,{recursive:true,force:true});
    }
    for (const site of restricted.data.sites) {
      expect(await (await fetch(site.stateUrl)).json()).toMatchObject({ run: "training", phase: "guest", query: "" });
    }
  } finally {
    await server.close();
  }
}, 180_000);

test("an older catalog gives an actionable error before launching a browser", async () => {
  const server = createServer((request, response) => {
    if (request.url !== "/api/catalog") return response.writeHead(404).end();
    response.end(JSON.stringify({ version: 1, sites: [
      { id: "gmail", title: "Gmail", path: "/sites/gmail/", apiPath: "/api/gmail", actions: ["search"] },
    ] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const baseUrl = "http://127.0.0.1:" + server.address().port;
    await expect(websiteAgentCommand({ baseUrl })).rejects.toThrow(/\/api\/tasks.*restart/);
    await expect(websiteAgentCommand({ baseUrl, readOnlySites: ["gmail"] })).rejects.toThrow(/read-only.*restart/);
    await expect(websiteAgentCommand({ baseUrl: "https://example.invalid" })).rejects.toThrow(/loopback/);
  } finally {
    server.close();
    await once(server, "close");
  }
});

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
test("an agent only sees a local task and its browser result must match the isolated server state", {timeout:180000}, async () => {
  const server = await startTwins({ port: 0 });
  const sites = ["wikipedia"];
  const states = new Set();
  try {
    const baseUrl = server.origin;
    const verified = await rehearseWebsiteTwins({
      sites, baseUrl, readOnlySites: ["wikipedia"],
      async exercise(task) {
        expect(Object.keys(task).sort()).toEqual(["id", "query", "searchLabel", "searchName", "title", "url"]);
        expect(task).toMatchObject({ searchLabel:"Search Wikipedia",searchName:"search" });
        const target = new URL(task.url);
        expect(target.origin).toBe(baseUrl);
        expect(target.pathname).toBe("/sites/wikipedia/");
        states.add(baseUrl + "/api/wikipedia/state" + target.search);
        const edit = await fetch(baseUrl + "/api/wikipedia/actions" + target.search, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "editArticle", item: "solar", text: "New article" }),
        });
        expect(edit.status).toBe(403);
        const res = await fetch(baseUrl + "/api/wikipedia/actions" + target.search, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "search", q: task.query }),
        });
        expect(res.ok).toBe(true);
        const page = await fetch(target);
        expect(await page.text()).toContain(task.query);
        return task.query;
      },
    });
    expect(verified).toEqual(sites);
    await expect(rehearseWebsiteTwins({
      sites, baseUrl,
      async exercise({ url, query }) {
        states.add(baseUrl + "/api/wikipedia/state" + new URL(url).search);
        return query;
      },
    })).rejects.toThrow("wikipedia agent check failed");
    await expect(rehearseWebsiteTwins({
      sites, baseUrl,
      async exercise({ url }) {
        states.add(baseUrl + "/api/wikipedia/state" + new URL(url).search);
        throw new Error("Browser closed.");
      },
    })).rejects.toThrow("Browser closed.");
    expect(states.size).toBe(3);
    expect(resultActionVersion).toBe(1);
    await expect(rehearseWebsiteTwins({ sites, baseUrl, exercise() {}, exerciseResult: true })).rejects.toThrow("Expected a result exercise");
    const browser = await puppeteer.launch({ ...(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:"chrome"}),timeout:150_000,protocolTimeout:150_000 });
    try {
      const page = await browser.newPage();
      await page.setViewport({ width:1440,height:900 });
      const failures = [];
      await page.setRequestInterception(true);
      page.on("request", request => {
        if (new URL(request.url()).origin === baseUrl || request.url().startsWith("data:image/")) return request.continue();
        failures.push("external request");
        return request.abort();
      });
      const search = async ({ id, url, searchName, query }) => {
        const target = new URL(url);
        expect(target.origin).toBe(baseUrl);
        states.add(baseUrl + "/api/" + id + "/state" + target.search);
        expect((await page.goto(url)).status()).toBe(200);
        const field = 'form[role=search] [name="' + searchName + '"]';
        await page.locator(field).fill(query);
        const submit = await page.$('form[role=search] ::-p-aria([name="Search"][role="button"])');
        expect(await submit.evaluate(button => [button.dataset.story,button.dataset.quint])).toEqual(['spec/index.md, "Story: Find and select"',"search"]);
        const [res] = await Promise.all([page.waitForNavigation(),submit.click()]);
        expect(res.status()).toBe(200);
        return page.$eval(field,el => el.value);
      };
      const ids = ["wikipedia","gmail","craigslist","instacart"];
      const options = { baseUrl, sites:ids, readOnlySites:ids, exercise:search };
      const visited = [];
      const exerciseResult = async task => {
        const observed = await search(task);
        const { title, role, item, operation, story } = task.result;
        const state = await (await fetch(baseUrl + "/api/" + task.id + "/state" + new URL(task.url).search)).json();
        expect(state.query).toBe(task.query);
        expect(state.results.filter(row => row.title === title).map(row => row.id)).toEqual([item]);
        const control = await page.$('::-p-aria([name="' + title + '"][role="' + role + '"])');
        expect(await control.evaluate(el => {
          const form = el.form ?? document.getElementById(el.dataset.submit);
          return [el.dataset.story,el.dataset.quint,form.elements.namedItem("item").value];
        })).toEqual(['spec/index.md, "Story: ' + story + '"',operation,item]);
        const action = { id:operation, story, item, version:state.version };
        expect(await control.evaluate(validControl,action)).toBe(true);
        if (task.id === "instacart") {
          expect(await localResultLink(control,operation)).toBe(true);
          expect(await localResultLink(control,"checkout")).toBe(false);
          expect(state.readOnly).toBe(true);
          expect(await page.$$('[data-quint=addToCart],input[name=operation][value=addToCart],form[id^=ic-add-]')).toHaveLength(0);
          const owner = await control.evaluateHandle(node => document.getElementById(node.dataset.submit));
          expect(await owner.evaluate(form => [form.hidden,form.elements.namedItem("operation").value])).toEqual([true,"selectItem"]);
          const inspect = () => inspectPracticeForm(control, { id: task.id, actions: state.actions }, title, operation, state);
          expect((await inspect()).body.get("item")).toBe(item);
          await owner.evaluate(form => { form.elements.namedItem("item").value = "milk"; });
          await expect(inspect()).rejects.toThrow("Expected the named practice result");
          expect(await (await fetch(baseUrl + "/api/" + task.id + "/state" + new URL(task.url).search)).json()).toEqual(state);
          await owner.evaluate((form, id) => { form.elements.namedItem("item").value = id; }, item);
          expect((await inspect()).body.get("item")).toBe(item);
          await owner.evaluate(form => { form.hidden = false; });
          await expect(localResultLink(control,operation)).rejects.toThrow("Expected a local result link");
          await owner.evaluate(form => {
            form.hidden = true;
            form.elements.namedItem("operation").value = "addToCart";
          });
          await expect(localResultLink(control,operation)).rejects.toThrow("Expected a local result link");
          await owner.evaluate(form => {
            form.elements.namedItem("operation").value = "selectItem";
            form.parentElement.parentElement.append(form);
          });
          await expect(localResultLink(control,operation)).rejects.toThrow("Expected a local result link");
          await control.evaluate(node => node.after(document.getElementById(node.dataset.submit)));
          await owner.dispose();
          for (const [key,value] of [["href","#elsewhere"],["data-submit","elsewhere"],["target","_blank"],["download",""]]) {
            const prior = await control.evaluate((node,{key,value})=>{
              const saved = node.getAttribute(key);
              node.setAttribute(key,value);
              return saved;
            },{key,value});
            await expect(localResultLink(control,operation)).rejects.toThrow("Expected a local result link");
            await control.evaluate((node,{key,prior})=>{
              if (prior === null) node.removeAttribute(key);
              else node.setAttribute(key,prior);
            },{key,prior});
          }
          expect(await localResultLink(control,operation)).toBe(true);
        } else if (role === "button") expect(await localResultLink(control,operation)).toBe(false);
        for (const other of [{ item:"other" },{ version:"stale" },{ id:"reply" },{ story:"Review and confirm" }]) {
          expect(await control.evaluate(validControl,{ ...action,...other })).toBe(false);
        }
        const [res] = await Promise.all([page.waitForNavigation(),control.click()]);
        expect(res.status()).toBe(200);
        expect(await page.$eval('::-p-aria([name="' + title + '"][role="heading"])',el => el.innerText.trim())).toBe(title);
        if (task.id === "instacart")
          expect(await page.$$('[data-quint=addToCart],input[name=operation][value=addToCart],form[id^=ic-add-]')).toHaveLength(0);
        visited.push([task.id,operation,item,role]);
        return observed;
      };
      expect(await rehearseWebsiteTwins({ ...options, exerciseResult })).toEqual(ids);
      expect(visited).toEqual([["wikipedia","selectItem","solar","button"],["gmail","readMessage","m1","button"],["craigslist","selectItem","bike","link"],["instacart","selectItem","apples","button"]]);
      await expect(rehearseWebsiteTwins({ ...options, exerciseResult:search })).rejects.toThrow("Open the matching result");
      expect(failures).toEqual([]);
      expect(states.size).toBe(8);
    } finally {
      await closeBrowser(browser);
    }
    for (const state of states) {
      expect(await (await fetch(state)).json()).toMatchObject({ phase: "guest", query: "" });
    }
  } finally {
    await server.close();
  }
});

// spec/index.md, "Story: Exchange messages"; spec/index.md, "Story: Review and confirm"
test("practice gates local writes and isolates each run from read-only and existing sites", async () => {
  const sites = ["gmail"];
  await expect(practiceWebsiteTasks({ sites })).rejects.toThrow(/Approval callback required/);
  for (const extra of [{ baseUrl: "https://example.invalid" }, { run: "existing" }]) {
    await expect(practiceWebsiteTasks({ ...extra, sites })).rejects.toThrow(/isolated loopback/);
  }
  for (const selection of [["gmail", "gmail"], ["../gmail"], ["constructor"]]) {
    await expect(practiceWebsiteTasks({ sites: selection })).rejects.toThrow(/Invalid practice site/);
  }
  const decisions = [];
  await expect(practiceWebsiteTasks({
    sites,
    approve: request => { decisions.push(request); return "yes"; },
  })).rejects.toThrow(/Local approval declined for reply/);
  const { results, run, driver } = await practiceWebsiteTasks({
    sites: ["gmail", "craigslist"], readOnlySites: ["craigslist"],
    approve: request => { decisions.push(request); return request.id === "gmail" && request.operation === "reply"; },
  });
  expect(driver).toBe("puppeteer");
  expect(decisions).toHaveLength(2);
  expect(decisions[0].run).not.toBe(run);
  expect(decisions[1]).toEqual({ ...decisions[0], run });
  expect(results).toMatchObject([
    { id: "gmail", completed: true, readOnly: false, approved: "reply", applied: ["signIn", "verify", "search", "readMessage", "reply"] },
    { id: "craigslist", completed: true, readOnly: true, approved: null, applied: ["signIn", "verify", "search"] },
  ]);
}, 180_000);

// spec/index.md, "Story: Exchange messages"; spec/index.md, "Story: Participate on a site"
test("app practice only reads the attached catalog and confines approvals to fresh local tasks", async () => {
  const server = await startTwins({ port: 0 });
  const options = { baseUrl: server.origin, run: "pending", sites: ["gmail", "x", "craigslist"] };
  const previous = process.env.VIBESTACK_TWINS_PRACTICE;
  const requests = [];
  const replies = channel("http.server.response.finish");
  function observe({ request }) {
    if (request.headers.host === new URL(server.origin).host) requests.push([request.method, request.url]);
  }
  try {
    delete process.env.VIBESTACK_TWINS_PRACTICE;
    await expect(practiceAgentCommand(options)).rejects.toThrow(/read-only or approve-local/);
    const initial = await websiteAgentCommand({ ...options, readOnlySites: ["x"] });
    const [gmail] = initial.data.sites;
    const enter = await fetch(gmail.actionsUrl, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "signIn" }),
    });
    expect(enter.status).toBe(200);
    const pending = await (await fetch(gmail.stateUrl)).json();
    expect(pending.phase).toBe("challenge");
    replies.subscribe(observe);
    process.env.VIBESTACK_TWINS_PRACTICE = "true";
    await expect(practiceAgentCommand(options)).rejects.toThrow(/read-only or approve-local/);
    process.env.VIBESTACK_TWINS_PRACTICE = "approve-local";
    await expect(websiteAgentCommand(options)).rejects.toThrow(/--browse/);
    await expect(practiceAgentCommand({ ...options, baseUrl: "https://example.invalid" })).rejects.toThrow(/loopback/);
    await expect(practiceAgentCommand({ ...options, sites: ["../gmail"] })).rejects.toThrow(/Invalid website ID/);
    const approved = await practiceAgentCommand({ ...options, readOnlySites: ["craigslist"] });
    expect(approved.lines[0]).toContain("The attached run was unchanged.");
    expect(approved.data.practice.results).toMatchObject([
      { id: "gmail", completed: true, approved: "reply", readOnly: false },
      { id: "x", completed: true, approved: null, readOnly: true, applied: ["signIn", "verify", "search"] },
      { id: "craigslist", completed: true, approved: null, readOnly: true, applied: ["signIn", "verify", "search"] },
    ]);
    process.env.VIBESTACK_TWINS_PRACTICE = "read-only";
    const research = await practiceAgentCommand({ ...options, sites: ["gmail"] });
    expect(research.data.practice.results).toMatchObject([
      { id: "gmail", completed: true, approved: null, readOnly: true, applied: ["signIn", "verify", "search"] },
    ]);
    expect(new Set([options.run, research.data.practice.run, approved.data.practice.run]).size).toBe(3);
    expect(requests).toEqual([["GET", "/api/catalog"], ["GET", "/api/catalog"]]);
    expect(await (await fetch(gmail.stateUrl)).json()).toEqual(pending);
    delete process.env.VIBESTACK_TWINS_PRACTICE;
    expect(await websiteAgentCommand(options)).toEqual(initial);
  } finally {
    replies.unsubscribe(observe);
    if (previous === undefined) delete process.env.VIBESTACK_TWINS_PRACTICE;
    else process.env.VIBESTACK_TWINS_PRACTICE = previous;
    await server.close();
  }
}, 180_000);
