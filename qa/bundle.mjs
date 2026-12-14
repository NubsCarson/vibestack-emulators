import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { readFileSync, mkdtempSync, cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve, join } from "node:path"
import { pathToFileURL } from "node:url"
import assert from "node:assert/strict"

const root = resolve(import.meta.dirname, "..")
const out = join(root,"dist")
const stage = mkdtempSync(join(tmpdir(),"vibestack-websites-"))
try {
  mkdirSync(out,{recursive:true})
  const manifest = JSON.parse(readFileSync(join(root,"emulators/manifest.json"),"utf8"))
  const entries = manifest.entries.filter(entry => !entry.startCommand.startsWith("node emulators/gtm/"))
  const serviceFiles = entries.flatMap(entry => entry.files)
  const bundled = new Set([
    ...serviceFiles,"LICENSE","gen/_machine.ts","gen/index.ts","gen/index.store.ts",
    "emulators/manifest.json","emulators/catalog.mjs","emulators/grace/LICENSE",
    "qa/consumer.mjs","qa/consumer-browser.mjs","qa/agent.mjs","qa/slop.mjs"
  ])
  for (const path of bundled) {
    assert.match(path,/^(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+$/)
    assert.ok(!path.includes(".."))
    const file = join(stage,path)
    cpSync(join(root,path),file)
    if (path.startsWith("emulators/grace/") && path.endsWith(".ts")) {
      writeFileSync(file,readFileSync(file,"utf8").replaceAll('"vibestack/emulate"','"../vibestack/index.mjs"'))
    }
  }
  writeFileSync(join(stage,"emulators/manifest.json"),JSON.stringify({...manifest,entries},null,2)+"\n")
  const lib = import.meta.resolve("vibestack/emulate")
  const runtime = join(stage,"emulators/vibestack")
  mkdirSync(runtime)
  for (const js of ["server.js","fixtures.js"]) cpSync(new URL(js,lib),join(runtime,js))
  cpSync(new URL("../../LICENSE",lib),join(runtime,"LICENSE"))
  writeFileSync(join(runtime,"index.mjs"),'export * from "./server.js"\nexport * from "./fixtures.js"\n')
  writeFileSync(join(stage,"package.json"),JSON.stringify({
    name:"vibestack-websites",private:true,type:"module",engines:{node:">=26"},
    devDependencies:{"puppeteer-core":JSON.parse(readFileSync(join(root,"package.json"),"utf8")).devDependencies["puppeteer-core"]},
    scripts:{"slop:provider":"node emulators/slop/serve.mjs --service","slop:test":"node qa/slop.mjs",start:"node src/cli.ts",provider:"node emulators/providers.ts",twins:"node qa/consumer.mjs",upstream:"node emulators/catalog.mjs"}
  },null,2) + "\n")
  const { startTwins } = await import(pathToFileURL(join(stage,"src/server.ts")).href)
  const { discoverWebsiteTwins, practiceTasks } = await import(pathToFileURL(join(stage,"qa/consumer.mjs")).href)
  const server = await startTwins({port:0})
  try {
    const { sites } = await discoverWebsiteTwins({baseUrl:server.origin,run:"bundle"})
    assert.equal(sites.length,17)
    assert.equal((await practiceTasks({sites,origin:server.origin,run:"bundle"})).length,17)
    assert.match(await (await fetch(server.origin + "/styles.css")).text(),/\.bar\s*\{/)
    const registry = await (await fetch(server.origin + "/registry")).text()
    assert.match(registry,/Source index/)
    assert.doesNotMatch(registry,/pnpm gtm:provider /)
    for (const entry of entries.slice(1)) assert.ok(registry.includes(entry.startCommand))
    for (const site of sites) {
      const response = await fetch(site.url)
      assert.equal(response.status,200)
      assert.match(await response.text(), /data-quint="signIn"/)
    }
  } finally { await server.close() }
  const {providers,startProvider} = await import(pathToFileURL(join(stage,"emulators/providers.ts")).href)
  const {runSlopSmoke} = await import(pathToFileURL(join(stage,"qa/slop.mjs")).href)
  const portable = [...Object.keys(providers),...await runSlopSmoke()].sort()
  assert.deepEqual(portable,entries.map(e => e.service).filter(id => id !== "websites").sort())
  for (const id of Object.keys(providers)) {
    const provider = await startProvider(id)
    try {
      const headers = { "x-vibestack-namespace":"archive" }
      const state = await fetch(provider.origin + "/__control/state",{headers})
      assert.equal(state.status,200,id)
      await state.json()
      const reset = await fetch(provider.origin + "/__control/reset",{method:"POST",body:"{}",headers:{...headers,"Content-Type":"application/json"}})
      assert.equal(reset.status,200,id)
      await reset.body?.cancel()
    } finally { await provider.stop() }
  }
  const archive = join(out,"vibestack-websites.tar.gz")
  execFileSync("tar",[...(process.platform === "darwin" ? ["--no-xattrs"] : []),"-czf",archive,"-C",stage,"."],{env:{...process.env,COPYFILE_DISABLE:"1"}})
  const digest = createHash("sha256").update(readFileSync(archive)).digest("hex")
  writeFileSync(archive + ".sha256",digest + "  vibestack-websites.tar.gz\n")
  process.stdout.write("Verified 17 websites and " + portable.length + " API servers at " + archive + "\n" + digest + "\n")
} finally {
  rmSync(stage,{force:true,recursive:true})
}
