// spec/index.md, "Story: Find and select"
import { expect, test } from "vitest"
import { startTwins } from "../src/server.ts"

test("the directory and API identify all nine pinned upstream catalogs", async () => {
  const server = await startTwins({port:0})
  try {
    expect(await (await fetch(server.origin)).text()).toContain("/api/upstream")
    const response = await fetch(server.origin + "/api/upstream")
    const { projects, entries } = await response.json() as {
      projects: { id:string, revision:string }[], entries: { key:string, files:string[], missing?:string[] }[]
    }
    expect(projects.map(p => p.id).sort()).toEqual(["alpha","autogtm","billworld","eliza","grace","slop.tech","slopdotcash","thenetwork","vibestack"])
    for (const project of projects) {
      expect(project.revision).toMatch(/^[a-f0-9]{40}$/)
      expect(entries.some(e => e.key.startsWith(project.id + "/"))).toBe(true)
    }
    expect(new Set(entries.map(e => e.key)).size).toBe(entries.length)
    for (const entry of entries) {
      expect(entry.missing).toBeUndefined()
      expect(entry.files.length).toBeGreaterThan(0)
      for (const path of entry.files) expect(path).not.toMatch(/(^\/|\.\.|\\|:)/)
    }
  } finally { await server.close() }
})
