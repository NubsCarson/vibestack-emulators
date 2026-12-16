import { execFile } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { discoverWebsiteTwins as discoverFromVibestack } from "vibestack/emulate/twins";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { expect, test } from "vitest";
import { startTwins } from "../src/server.vibe";
import { discoverWebsiteTwins, websiteCommand } from "./consumer.mjs";

// spec/index.md, "Story: Enter a simulation"
test("a plain Node app can request a task from an embedded checkout without a loader flag",async () => {
  const entry = new URL("./agent.mjs",import.meta.url).href;
  const client = new URL("./consumer.mjs",import.meta.url).href;
  const frame = new URL("./frame.mjs",import.meta.url).href;
  const device = new URL("./device.mjs",import.meta.url).href;
  const practice = new URL("./practice.mjs",import.meta.url).href;
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module","-e",[
    "const [entry,client,frame,device,practice] = process.argv.slice(1)",
    "const { practiceWebsiteTasks } = await import(practice)",
    "const [{ startWebsiteTwins }] = await Promise.all([import(entry),import(device)])",
    "const assert = await import('node:assert/strict')",
    "await assert.rejects(practiceWebsiteTasks({sites:['gmail']}), /Approval callback required/)",
    "await assert.rejects(startWebsiteTwins({port:'bad'}), RangeError)",
    "const isolated = await startWebsiteTwins()",
    "try {",
    "  const response = await fetch(isolated.origin + '/api/tasks?run=outside')",
    "  assert.equal(response.status,200)",
    "  assert.equal((await response.json()).tasks.length,17)",
    "} finally { await isolated.close() }",
    "const { startFrameTwins } = await import(frame)",
    "const { websiteCommand } = await import(client)",
    "const server = await startFrameTwins('http://127.0.0.1:5196','import_test')",
    "try {",
    "  const result = await websiteCommand({baseUrl:server.origin,run:'import_test',sites:['gmail'],tasks:true})",
    "  process.stdout.write(JSON.stringify(result.data.tasks))",
    "} finally { await server.close() }"
  ].join("\n"),entry,client,frame,device,practice],{cwd:tmpdir(),env:{...process.env,NODE_OPTIONS:""}});
  expect(JSON.parse(stdout)).toMatchObject([{id:"gmail",prompt:expect.stringContaining("Observatory open night")}]);
},180000);

// spec/index.md, "Story: Enter a simulation"
test("a consumer can hand the same scoped website and API to a browser agent", async () => {
  const { origin, close } = await startTwins({ port: 0 });
  try {
    const options = { baseUrl: origin, run: "agent_1", sites: ["gmail", "x", "gmail"] };
    const { entries } = JSON.parse(readFileSync(new URL("../emulators/manifest.json",import.meta.url),"utf8"));
    expect(entries.filter(entry => entry.kind === "website")).toMatchObject([{
      service:"websites", baseUrlEnv:"VIBESTACK_TWINS_URL", port:4319, healthPath:"/health", startCommand:"node --import vibelang/register src/cli.vibe"
    }]);
    const discover = site => discoverFromVibestack({baseUrl:origin,run:options.run,site});
    const native = await discover();
    const portable = await discoverWebsiteTwins({...options,sites:[]});
    expect(native.sites).toHaveLength(17);
    expect(native.sites).toMatchObject(portable.sites);
    for (const site of native.sites) {
      expect(site.url).toBe(origin+site.path+"?run="+options.run);
      expect(site.actionsUrl).toBe(origin+site.apiPath.replace(/\/$/,"")+"/actions?run="+options.run);
    }
    const { data, lines } = await websiteCommand(options);
    expect(data.sites.map((site) => site.id)).toEqual(["gmail", "x"]);
    const [mail] = data.sites;
    expect(mail.url).toBe(origin + "/sites/gmail/?run=agent_1");
    expect(lines[0]).toContain(mail.url);
    const handoff = await websiteCommand({...options,tasks:true})
    expect(handoff.data.tasks.map(t => t.id)).toEqual(["gmail","x"])
    expect(handoff.data.tasks[0]).toMatchObject({url:mail.url,completed:false,requiresConfirmation:true})
    expect(handoff.data.tasks[0].prompt).toContain("Ask the user for approval")
    expect(handoff.data.tasks[0].prompt).toContain("Observatory open night")
    expect(mail.actionsUrl).toBe(origin + "/api/gmail/actions?run=agent_1");
    expect(mail.resetUrl).toBe(origin + "/api/gmail/reset?run=agent_1");
    expect((await fetch(mail.url)).headers.get("content-type")).toContain("text/html");
    expect(await (await fetch(mail.stateUrl)).json()).toMatchObject({ site: "gmail", run: "agent_1", phase: "guest" });
    // spec/index.md, "Story: Find and select"
    const restricted = await websiteCommand({ ...options, tasks: true, readOnlySites: ["gmail"] });
    const mailOnly = await discover("gmail");
    expect(mailOnly.sites).toMatchObject([restricted.data.sites[0]]);
    expect(mailOnly.sites[0].readOnly).toBe(true);
    expect(mailOnly.sites[0].actions).not.toContain("reply");
    await expect(discover("missing")).rejects.toThrow(/Unknown twin site/);
    expect(restricted.lines[0]).toContain("[read-only]");
    expect(restricted.lines[1]).not.toContain("[read-only]");
    expect(restricted.data.sites[0].actions).not.toContain("reply");
    expect(restricted.data.sites[1].actions).toContain("reply");
    expect(restricted.data.tasks[0]).toMatchObject({requiresConfirmation:false,completed:false});
    expect(restricted.data.tasks[0].prompt).toContain("read-only research");
    expect(await websiteCommand({ ...options, tasks:true })).toEqual(restricted);
    expect(await websiteCommand({ ...options, run:"independent" }).then(r => r.data.sites[0].actions)).toContain("reply");
    await expect(discoverWebsiteTwins({ baseUrl: origin, sites: ["missing"] })).rejects.toThrow(/Unknown website ID/);
    await expect(discoverWebsiteTwins({ baseUrl: origin, run: "path/escape" })).rejects.toThrow(/Invalid run/);
  } finally {
    await close();
  }
});

// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Review and confirm"
test("portable practice requires explicit browsing and only reads the attached catalog", async () => {
  const server = await startTwins({ port: 0 });
  const options = { baseUrl: server.origin, run: "held", sites: ["gmail", "gcal"] };
  const previous = process.env.VIBESTACK_TWINS_PRACTICE;
  const requests = [];
  const replies = channel("http.server.response.finish");
  function observe({ request }) {
    if (request.headers.host === new URL(server.origin).host) requests.push([request.method, request.url]);
  }
  try {
    const catalog = await discoverWebsiteTwins({ ...options, readOnlySites: ["gmail"] });
    const states = () => Promise.all(catalog.sites.map(async site => (await fetch(site.stateUrl)).json()));
    const before = await states();
    replies.subscribe(observe);
    process.env.VIBESTACK_TWINS_PRACTICE = "approve-local";
    await expect(websiteCommand(options)).rejects.toThrow(/--browse/);
    await expect(websiteCommand({ ...options, browse: true, tasks: true })).rejects.toThrow(/--tasks/);
    await expect(websiteCommand({ ...options, browse: true, baseUrl: "https://example.invalid" })).rejects.toThrow(/loopback/);
    process.env.VIBESTACK_TWINS_PRACTICE = "yes";
    await expect(websiteCommand({ ...options, browse: true })).rejects.toThrow(/read-only or approve-local/);
    expect(requests).toEqual([]);
    process.env.VIBESTACK_TWINS_PRACTICE = "approve-local";
    const script = fileURLToPath(new URL("./consumer.mjs", import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, [
      "--import", "vibelang/register", script, ...options.sites, "--url", server.origin, "--run", options.run, "--browse", "--json",
    ]);
    const { practice } = JSON.parse(stdout);
    const research = { completed: true, readOnly: true, approved: null, applied: ["signIn", "verify", "search"] };
    expect(practice).toMatchObject({ mode: "approve-local", driver: "puppeteer", results: [
      { id: "gmail", ...research },
      { id: "gcal", completed: true, readOnly: false, approved: "respond", applied: ["signIn", "verify", "search", "selectItem", "respond"] },
    ] });
    const restricted = await websiteCommand({ ...options, sites: ["gcal"], readOnlySites: ["gcal"], browse: true });
    expect(restricted.data.practice.results).toMatchObject([{ id: "gcal", ...research }]);
    expect(new Set([options.run, practice.run, restricted.data.practice.run]).size).toBe(3);
    expect(requests).toEqual([["GET", "/api/catalog"], ["GET", "/api/catalog"]]);
    expect(await states()).toEqual(before);
    delete process.env.VIBESTACK_TWINS_PRACTICE;
    const ordinary = await websiteCommand({ ...options, tasks: true, browse: true });
    expect(ordinary.data).toMatchObject({ ...catalog, verified: options.sites });
    expect(ordinary.data.tasks.map(task => task.id)).toEqual(options.sites);
    expect(ordinary.data).not.toHaveProperty("practice");
    const narrow = await websiteCommand({ ...options, sites: ["tiktok"], browse: true });
    expect(narrow.data.verified).toEqual(["tiktok"]);
    expect(ordinary.lines.at(-1)).toContain("result detail and reset");
    for (const id of [...options.sites,"tiktok"]) {
      const calls = requests.filter(([method,url]) => method === "POST" && url.startsWith("/sites/" + id + "/?run=qa-"));
      expect(calls,id).toHaveLength(4);
      expect(new Set(calls.map(([,url]) => url)).size).toBe(1);
      const url = new URL(calls[0][1],server.origin);
      const saved = await (await fetch(server.origin + "/api/" + id + "/state" + url.search)).json();
      expect(saved).toMatchObject({phase:"guest",selected:"",results:[],history:[],receipts:[]});
    }
    expect(await states()).toEqual(before);
  } finally {
    replies.unsubscribe(observe);
    if (previous === undefined) delete process.env.VIBESTACK_TWINS_PRACTICE;
    else process.env.VIBESTACK_TWINS_PRACTICE = previous;
    await server.close();
  }
}, 180_000);

// spec/index.md, "Story: Enter a simulation"
test("discovery refuses remote hosts, credentials and paths before sending requests", async () => {
  for (const baseUrl of ["https://example.invalid", "http://localhost.evil.invalid", "http://user@127.0.0.1", "http://127.0.0.1/secret", "http://127.0.0.1?proxy=1"]) {
    await expect(discoverWebsiteTwins({ baseUrl })).rejects.toThrow(/loopback/);
  }
})

// spec/index.md, "Story: Find and select"
test("discovery preserves explicit access metadata and refuses ambiguous catalogs", async () => {
  let readOnly = false;
  const gateway = createServer((_request, response) => {
    response.end(JSON.stringify({ version:1,sites:[
      { id:"example",title:"Example",path:"/sites/example/",apiPath:"/api/example",actions:["search"],readOnly }
    ] }));
  });
  gateway.listen(0, "127.0.0.1");
  await once(gateway,"listening");
  try {
    const options = {baseUrl:"http://127.0.0.1:" + gateway.address().port};
    expect((await discoverWebsiteTwins(options)).sites[0]).toHaveProperty("readOnly",false);
    for (readOnly of [0, "false", null, [], {}]) {
      await expect(discoverWebsiteTwins(options)).rejects.toThrow(/Invalid website entry/);
    }
  } finally {
    await new Promise(resolve => gateway.close(resolve));
  }
});
