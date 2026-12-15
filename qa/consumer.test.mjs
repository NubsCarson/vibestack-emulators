import { once } from "node:events";
import { readFileSync } from "node:fs";
import { discoverWebsiteTwins as discoverFromVibestack } from "vibestack/emulate/twins";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { startTwins } from "../src/server.ts";
import { discoverWebsiteTwins, websiteCommand } from "./consumer.mjs";

// spec/index.md, "Story: Enter a simulation"
test("a consumer can hand the same scoped website and API to a browser agent", async () => {
  const { origin, close } = await startTwins({ port: 0 });
  try {
    const options = { baseUrl: origin, run: "agent_1", sites: ["gmail", "x", "gmail"] };
    const { entries } = JSON.parse(readFileSync(new URL("../emulators/manifest.json",import.meta.url),"utf8"));
    expect(entries.filter(entry => entry.kind === "website")).toMatchObject([{
      service:"websites", baseUrlEnv:"VIBESTACK_TWINS_URL", port:4319, healthPath:"/health", startCommand:"node src/cli.ts"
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
