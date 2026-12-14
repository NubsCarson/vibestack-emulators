import { expect, test } from "vitest";
import { startTwins } from "../src/server.ts";
import { discoverWebsiteTwins, websiteCommand } from "./consumer.mjs";

// spec/index.md, "Story: Enter a simulation"
test("a consumer can hand the same scoped website and API to a browser agent", async () => {
  const { origin, close } = await startTwins({ port: 0 });
  try {
    const options = { baseUrl: origin, run: "agent_1", sites: ["gmail", "x", "gmail"] };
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
