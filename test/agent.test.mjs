// spec/index.md, "Story: Enter a simulation"; spec/index.md, "Story: Find and select"
import { expect, test } from "vitest";
import { rehearseWebsiteTwins } from "../qa/agent.mjs";
import { startTwins } from "../src/server.ts";

test("an agent only sees a local task and its browser result must match the isolated server state", async () => {
  const server = await startTwins({ port: 0 });
  const sites = ["wikipedia"];
  const states = new Set();
  try {
    const baseUrl = server.origin;
    const verified = await rehearseWebsiteTwins({
      sites, baseUrl,
      async exercise(task) {
        expect(Object.keys(task).sort()).toEqual(["id", "query", "title", "url"]);
        const target = new URL(task.url);
        expect(target.origin).toBe(baseUrl);
        expect(target.pathname).toBe("/sites/wikipedia/");
        states.add(baseUrl + "/api/wikipedia/state" + target.search);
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
