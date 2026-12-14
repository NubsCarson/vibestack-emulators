import { execFileSync } from "node:child_process"
import { mkdtempSync, cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve, join } from "node:path"
import { pathToFileURL } from "node:url"
import assert from "node:assert/strict"

const root = resolve(import.meta.dirname, "..")
const out = join(root,"dist")
const stage = mkdtempSync(join(tmpdir(),"vibestack-websites-"))
try {
  mkdirSync(out,{recursive:true})
  for (const path of [
    "src","LICENSE","gen/_machine.ts","gen/index.ts","gen/index.store.ts",
    "emulators/projects.json","emulators/manifest.json","emulators/sources.json","emulators/catalog.mjs","emulators/upstream.json","qa/consumer.mjs","qa/consumer-browser.mjs","qa/agent.mjs"
  ]) cpSync(join(root,path),join(stage,path),{ recursive:true })
  writeFileSync(join(stage,"package.json"),JSON.stringify({
    name:"vibestack-websites",private:true,type:"module",engines:{node:">=26"},
    scripts:{start:"node src/cli.ts",twins:"node qa/consumer.mjs",upstream:"node emulators/catalog.mjs"}
  },null,2) + "\n")
  const { startTwins } = await import(pathToFileURL(join(stage,"src/server.ts")).href)
  const { discoverWebsiteTwins } = await import(pathToFileURL(join(stage,"qa/consumer.mjs")).href)
  const server = await startTwins({port:0})
  try {
    const { sites } = await discoverWebsiteTwins({baseUrl:server.origin,run:"bundle"})
    assert.equal(sites.length,17)
    for (const site of sites) {
      const response = await fetch(site.url)
      assert.equal(response.status,200)
      assert.match(await response.text(), /data-quint="signIn"/)
    }
  } finally { await server.close() }
  const archive = join(out,"vibestack-websites.tar.gz")
  execFileSync("tar",[...(process.platform === "darwin" ? ["--no-xattrs"] : []),"-czf",archive,"-C",stage,"."],{env:{...process.env,COPYFILE_DISABLE:"1"}})
  process.stdout.write("Verified standalone websites at " + archive + "\n")
} finally {
  rmSync(stage,{force:true,recursive:true})
}
