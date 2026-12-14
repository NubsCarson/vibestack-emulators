// spec/index.md, "Story: Enter a simulation"; spec/index.md, "Story: Find and select"
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { rehearseWebsiteTwins, websiteAgentCommand } from "../qa/agent.mjs";
import { startTwins } from "../src/server.ts";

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
    for (const site of restricted.data.sites) {
      expect(await (await fetch(site.stateUrl)).json()).toMatchObject({ run: "training", phase: "guest", query: "" });
    }
  } finally {
    await server.close();
  }
});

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

test("an agent only sees a local task and its browser result must match the isolated server state", async () => {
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
    for (const state of states) {
      expect(await (await fetch(state)).json()).toMatchObject({ phase: "guest", query: "" });
    }
  } finally {
    await server.close();
  }
});
