import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { baseUrlNames, baseUrlPaths } from "../emulators/environment.vibe"
import { sites } from "../src/catalog.vibe"
import { serviceCatalog } from "../src/registry.vibe"
import { archiveCommand } from "./archive.mjs"
import { journeys, report } from "./browser-report.mjs"
import { renderComparisons } from "./fidelity-report.mjs"
import { approvals } from "./practice-actions.mjs"
import { compareTouch } from "./touch.mjs"
import { mobilePage } from "./touch-report.mjs"
import { sharePage } from "./share-page.mjs"
import { checkLibrary } from "./share-check.mjs"

const root = resolve(import.meta.dirname,"..")
const out = join(root,"dist")
const digest = bytes => createHash("sha256").update(bytes).digest("hex")
const get = name => JSON.parse(readFileSync(join(root,"research",name+".json"),"utf8"))
const json = value => Buffer.from(JSON.stringify(value,null,2)+"\n")
const sum = (name,bytes) => digest(bytes)+"  "+name+"\n"
const identity = "vibestack-emulators/shared-library/v1"

export function inputHash() {
  const files = ["package.json","pnpm-lock.yaml","vibestack.json","LICENSE","gen/_machine.ts","gen/index.ts","gen/index.effect.vibe"]
  for (const name of ["src","emulators","qa","research","test","spec"]) {
    for (const entry of readdirSync(join(root,name),{recursive:true,withFileTypes:true})) {
      if (!entry.isFile()) continue
      const relative = join(entry.parentPath,entry.name).slice(root.length+1)
      if (!relative.includes("__traces__")) files.push(relative)
    }
  }
  return digest(files.sort().map(name=>sum(name,readFileSync(join(root,name)))).join(""))
}

export function publicJourneys(raw) {
  const checked = journeys(raw)
  const testResults = raw.testResults.map(file=>({
    assertionResults:file.assertionResults.map(({status,meta})=>{
      if (!meta?.website) return {status}
      const {id,browser,actions,covered,steps} = meta.website
      const rows = steps.map(({action,control,tag,quint,story,status,phase,view}) =>
        ({action,control,tag,quint,story,status,phase,view}))
      return {status,meta:{website:{id,browser,actions,covered,steps:rows}}}
    })
  }))
  const {startTime,success,numPassedTests,numTotalTests} = raw
  const proof = {startTime,success,numPassedTests,numTotalTests,testResults}
  assert.deepEqual(journeys(proof),checked)
  return proof
}

function practice(source,readOnly) {
  assert.equal(source.driver,"puppeteer")
  assert.deepEqual(source.results.map(r=>r.id).sort(),sites.map(s=>s.id).sort())
  return new Map(source.results.map(({id,completed,readOnly:limited,approved,applied})=>{
    assert.equal(completed,true,id)
    assert.equal(limited,readOnly,id)
    assert.deepEqual(applied.slice(0,2),["signIn","verify"])
    const allowed = sites.find(row=>row.id===id).actions
    assert.ok(applied.every(a=>allowed.includes(a)),id)
    if (readOnly) assert.deepEqual(applied,["signIn","verify","search"])
    else assert.ok(applied.length > 2)
    assert.equal(approved,readOnly ? null : approvals[id] ?? null)
    if (approved) assert.equal(applied.at(-1),approved)
    return [id,applied]
  }))
}

export function galleryImages(gallery) {
  assert.equal(gallery.synthetic,true)
  assert.deepEqual(gallery.problems,[])
  const frames = []
  for (const {id,stage,frames:pair} of gallery.records) {
    assert.ok(id==="directory" || sites.some(s=>s.id===id))
    assert.match(stage,/^[a-z0-9-]+$/)
    assert.deepEqual(pair.map(f=>f.width),[1440,390])
    for (const f of pair) {
      assert.equal(f.file,id+"-"+stage+"-"+f.width+".png")
      assert.match(f.sha256,/^[a-f0-9]{64}$/)
      const c = f.checks
      assert.deepEqual([c.simulation,c.hasContent,c.credentialFields,c.brokenImages,c.unnamed,c.unbound,c.reach.blocked],
        ["Simulation",true,0,0,[],[],[]])
      assert.ok(c.reach.pointer>0 && c.overflow<=1)
      frames.push(f)
    }
  }
  assert.equal(new Set(frames.map(f=>f.file)).size,frames.length)
  for (const key of ["pointer","keyboard"]) assert.equal(gallery[key],frames.reduce((n,f)=>n+f.checks.reach[key],0))
  return frames
}

function touchEvidence(touch) {
  const samples = get("touch").cases
  assert.deepEqual(touch.errors,[])
  assert.equal(touch.results.length,samples.length)
  let reachable = 0
  for (const [i,{key,site,controls,capture}] of touch.results.entries()) {
    const sample = samples[i]
    assert.deepEqual([key,site,capture,controls.length],[sample.key,sample.site,sample.capture,sample.controls.length])
    for (const [j,{actual,comparison,...recorded}] of controls.entries()) {
      assert.deepEqual(recorded,sample.controls[j])
      assert.deepEqual(comparison,compareTouch(recorded,actual))
      if (actual.reachable) reachable++
    }
  }
  assert.equal(reachable,touch.summary.reachable)
  assert.equal(touch.summary.checks,samples.reduce((n,row)=>n+row.controls.length,0))
}

function services() {
  return serviceCatalog.services.map(entry=>{
    const {service,baseUrlEnv,kind,port,healthPath} = entry
    const startCommand = archiveCommand(entry.startCommand)
    const origin = "http://127.0.0.1:"+port
    const values = baseUrlNames(entry).map(name=>[name,origin])
    const paths = Object.entries(baseUrlPaths[service] ?? {}).map(([name,path])=>[name,origin+path])
    return {service,baseUrlEnv,kind,startCommand,port,healthPath,environment:Object.fromEntries([...values,...paths]),
      full:startCommand.startsWith("node emulators/gtm/") || startCommand.startsWith("node emulators/thenetwork/")}
  }).sort((a,b)=>a.service.localeCompare(b.service))
}

export function assemble(from,folder,source) {
  const sums = []
  const receipt = file => {
    const path = join(from,file)
    assert.ok(lstatSync(path).isFile(),file)
    return readFileSync(path)
  }
  const read = file => JSON.parse(receipt(file).toString("utf8"))
  function write(file,value) {
    const bytes = Buffer.from(value)
    if (/\.(json|html)$/.test(file)) {
      assert.doesNotMatch(bytes.toString("utf8"),/\/(?:Users|home|private\/var|tmp)\/[^/\s]+\/|file:\/\/\/|[A-Z]:\\\\Users\\\\/i,file)
    }
    writeFileSync(join(folder,file),bytes,{flag:"wx"})
    sums.push(sum(file,bytes))
  }
  const evidence = publicJourneys(read("browser.json"))
  const proof = json(evidence)
  const visited = journeys(evidence)
  const readOnly = practice(read("practice-read-only.json"),true)
  const approved = practice(read("practice-approved.json"),false)
  const gallery = read("gallery/checks.json")
  const frames = galleryImages(gallery)
  const desktop = read("fidelity.json")
  const touch = read("touch.json")
  assert.deepEqual(desktop.errors,[])
  assert.equal(desktop.counts.unexpectedMismatches,0)
  assert.equal(desktop.structure.recorded,desktop.structure.matchingTagPath)
  touchEvidence(touch)
  assert.ok(visited.every(s=>s.browser===gallery.browser) && desktop.browser===gallery.browser && touch.browser===gallery.browser,"Chrome versions differ")
  const references = sites.map(({id,path})=>{
    const tested = visited.find(j=>j.id===id)
    const controls = desktop.report.find(c=>c.id===id)
    assert.equal(controls.wholePageParity,"unverified")
    const mobile = touch.results.filter(c=>c.site===id).map(c=>({key:c.key,view:c.view,count:c.controls.length}))
    const rows = gallery.records.filter(row=>row.id===id)
    assert.ok(["home","search","detail"].every(stage=>rows.some(row=>row.stage===stage)))
    const home = rows.find(row=>row.stage==="home").frames.map(f=>f.file)
    return {...tested,path,home,desktop:controls.controls.length,mobile,visible:rows.length*2,
      practice:{read:readOnly.get(id),local:approved.get(id)}}
  })
  const entries = services()
  const archives = [false,true].map(full=>{
    const name = full ? "vibestack-emulators.tar.gz" : "vibestack-websites.tar.gz"
    const bytes = receipt(name)
    const checksum = receipt(name+".sha256").toString("utf8")
    assert.equal(checksum,sum(name,bytes),name)
    write(name,bytes)
    write(name+".sha256",checksum)
    return {name,full,services:entries.filter(row=>full || !row.full).length,sha256:digest(bytes),size:bytes.length}
  })
  mkdirSync(join(folder,"gallery"))
  for (const frame of frames) {
    const path = "gallery/"+frame.file
    const bytes = receipt(path)
    assert.equal(digest(bytes),frame.sha256,path)
    write(path,bytes)
  }
  write("gallery/checks.json",json(gallery))
  write("gallery/index.html",receipt("gallery/index.html"))
  write("browser.json",proof)
  write("browser.html",report(proof)+"\n")
  const comparison = json(desktop)
  write("fidelity.json",comparison)
  write("fidelity.html",renderComparisons(comparison,get("profiles"),get("control-paths"))+"\n")
  write("touch.json",json(touch))
  write("touch.html",mobilePage(touch)+"\n")
  const catalog = {format:identity,source,instant:new Date(evidence.startTime).toISOString(),tests:evidence.numPassedTests,
    actions:visited.reduce((n,s)=>n+s.actions.length,0),sites:references,archives,services:entries,frames:frames.length,
    desktop:desktop.structure,mobile:touch.summary,wholePageParity:"unverified"}
  write("catalog.json",json(catalog))
  write("index.html",sharePage(catalog)+"\n")
  writeFileSync(join(folder,"SHA256SUMS"),sums.sort().join(""),{flag:"wx"})
  return catalog
}

async function build() {
  mkdirSync(out,{recursive:true})
  const source = inputHash()
  const run = task => execFileSync("pnpm",[task],{cwd:root,stdio:"inherit"})
  run("test:browser")
  for (const [flag,label] of [["--read-only","read-only"],["--approve-local","approved"]]) {
    const result = execFileSync(process.execPath,["--import","vibelang/register","qa/practice.mjs",flag],{cwd:root,stdio:["ignore","pipe","inherit"]})
    writeFileSync(join(out,"practice-"+label+".json"),result)
  }
  for (const task of ["evidence","fidelity","gallery","bundle","bundle:full"]) run(task)
  assert.equal(inputHash(),source,"Inputs changed during the build")
  const stage = mkdtempSync(join(out,".library-"))
  const output = join(out,"share")
  try {
    const catalog = assemble(out,stage,source)
    await checkLibrary(stage,catalog)
    assert.equal(inputHash(),source,"Inputs changed during verification")
    if (existsSync(output)) {
      assert.ok(lstatSync(output).isDirectory())
      assert.equal(JSON.parse(readFileSync(join(output,"catalog.json"),"utf8")).format,identity)
      rmSync(output,{force:true,recursive:true})
    }
    renameSync(stage,output)
    process.stdout.write("Verified "+catalog.sites.length+" websites and "+catalog.services.length+" API entries · dist/share/index.html\n")
  } finally {
    rmSync(stage,{force:true,recursive:true})
  }
}
if (import.meta.main) await build()
