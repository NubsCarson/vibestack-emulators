// spec/index.md, "Story: Find and select"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  chmodSync, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"

function fixture(exercise) {
  const root = mkdtempSync(join(realpathSync(tmpdir()),"vibestack-upstream-"))
  try {
    const tool = join(root,"tools","emulators")
    const owner = join(root,"sample")
    const pack = join(owner,".cache","pack")
    const target = join(root,"output")
    const env = {PATH:process.env.PATH,HOME:root,GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:join(root,"empty")}
    const git = (...args) => execFileSync("git",args,{cwd:owner,env,encoding:"utf8"}).trim()
    mkdirSync(tool,{recursive:true})
    mkdirSync(join(owner,"assets"),{recursive:true})
    mkdirSync(join(owner,".cache"))
    const cli = join(tool,"catalog.mjs")
    copyFileSync(new URL("../emulators/catalog.mjs",import.meta.url),cli)
    const binary = Buffer.from([0,255,10,42,0,8])
    const script = 'throw new Error("source must not execute")\n'
    writeFileSync(join(owner,"service.js"),script)
    writeFileSync(join(owner,"assets","source.bin"),binary)
    git("init","--quiet","--template=")
    git("add","service.js","assets/source.bin")
    git("-c","user.name=Local fixture","-c","user.email=fixture@example.invalid","commit","--quiet","--no-gpg-sign","-m","pin")
    const revision = git("rev-parse","HEAD")
    writeFileSync(join(owner,"service.js"),"changed working copy")
    const projects = [
      {id:"sample",repo:"owner/sample",revision,modules:{web:["assets/source.bin","service.js"],alias:["service.js"]}},
      {id:"second",repo:"owner/other",revision,checkout:"sample",modules:{api:["service.js"]}}
    ]
    writeFileSync(join(tool,"projects.json"),JSON.stringify(projects))
    const run = (...args) => spawnSync(process.execPath,[cli,...args],{
      cwd:root,encoding:"utf8",env:args.includes("--from") ? {...env,PATH:""} : env
    })
    const ok = (...args) => {
      const result = run(...args)
      expect(result.status,result.stderr).toBe(0)
      return result.stdout
    }
    const reject = (...args) => {
      const result = run(...args)
      expect(result.status).toBe(1)
      return result.stderr
    }
    ok("--rebuild")
    exercise({root,owner,tool,pack,target,revision,binary,script,ok,reject})
  } finally { rmSync(root,{recursive:true,force:true}) }
}

test("pinned binary and script sources survive an offline round trip with one copy per owner path", () => {
  fixture(({owner,pack,target,revision,binary,script,ok,reject}) => {
    expect(ok("--verify")).toContain("3 upstream entries and 3 distinct files")
    const report = JSON.parse(ok("--pack",pack,"--json"))
    expect(report).toEqual({ok:true,version:1,projects:["sample","second"],entries:3,files:3})
    const record = join(pack,"inventory.json")
    const index = JSON.parse(readFileSync(record,"utf8"))
    expect(index.projects[0].revision).toBe(revision)
    expect(index.files.map(f => f.path)).toEqual(["sample/assets/source.bin","sample/service.js","second/service.js"])
    expect(index.files[0]).toMatchObject({bytes:binary.length,sha256:createHash("sha256").update(binary).digest("hex")})
    expect(readFileSync(join(pack,"sample/service.js"),"utf8")).toBe(script)
    if (process.platform !== "win32") {
      for (const dir of [pack,join(pack,"sample/assets")]) expect(lstatSync(dir).mode & 0o777).toBe(0o700)
      for (const f of [record,join(pack,"sample/service.js")]) expect(lstatSync(f).mode & 0o777).toBe(0o600)
    }
    const selection = target + "-one"
    expect(JSON.parse(ok("--pack",selection,"--project","sample","--json"))).toMatchObject({entries:2,files:2})
    expect(ok("--pack",target + "-second","--project","second")).toContain("1 upstream entry and 1 distinct file for second")
    const direct = target + "-direct"
    const original = ok("sample/web","--directory",owner,"--export",direct,"--json")
    renameSync(join(owner,".git"),join(owner,"unavailable"))
    expect(JSON.parse(ok("--from",pack,"--verify","--json"))).toEqual(report)
    expect(reject("sample/web","--from",pack,"--export",join(pack,"child"))).toContain("outside the source pack")
    expect(existsSync(join(pack,"child"))).toBe(false)
    expect(reject("second/api","--export",target,"--from",selection)).toContain("Project missing")
    expect(existsSync(target)).toBe(false)
    expect(ok("sample/web","--from",pack,"--export",target,"--json")).toBe(original)
    expect(readFileSync(join(target,"assets/source.bin"))).toEqual(binary)
    expect(readFileSync(join(target,"service.js"),"utf8")).toBe(script)
    expect(reject("--pack",pack)).toContain("already exists")
    expect(reject("sample/web","--from",pack,"--export",target)).toContain("already exists")
  })
},120000)

test("a modified blob or inventory refuses the whole offline pack before writing any export", () => {
  fixture(({pack,target,script,ok,reject}) => {
    ok("--pack",pack)
    const file = join(pack,"second/service.js")
    const record = join(pack,"inventory.json")
    if (process.platform !== "win32") {
      const outside = target + "-metadata"
      renameSync(record,outside)
      symlinkSync(outside,record)
      expect(reject("--from",pack,"--verify")).toContain("without links")
      unlinkSync(record)
      renameSync(outside,record)
    }
    const original = readFileSync(record)
    const index = JSON.parse(original.toString())
    const changed = "untrusted"
    writeFileSync(file,changed)
    index.files[2].sha256 = createHash("sha256").update(changed).digest("hex")
    index.files[2].blob = createHash("sha1").update("blob 9\0" + changed).digest("hex")
    index.files[2].bytes = changed.length
    writeFileSync(record,JSON.stringify(index,null,2) + "\n")
    expect(reject("sample/web","--from",pack,"--export",target)).toContain("Unexpected Git object")
    expect(existsSync(target)).toBe(false)
    writeFileSync(file,script)
    index.files[2].path = "../outside"
    writeFileSync(record,JSON.stringify(index,null,2) + "\n")
    expect(reject("--from",pack,"--verify")).toContain("inventory does not match")
    writeFileSync(record,original)
    writeFileSync(join(pack,"extra"),"unused")
    expect(reject("--verify","--from",pack)).toContain("Unexpected or missing files")
    unlinkSync(join(pack,"extra"))
    unlinkSync(file)
    expect(reject("--verify","--from",pack)).toContain("Unexpected or missing files")
  })
},120000)

test("offline reading refuses linked paths, ambiguous flags and unsafe local source names", () => {
  fixture(({root,tool,pack,target,ok,reject}) => {
    ok("--pack",pack)
    const file = join(pack,"sample/service.js")
    const outside = join(root,"original")
    const link = join(root,"alias")
    renameSync(file,outside)
    linkSync(outside,file)
    expect(reject("--from",pack,"--verify")).toContain("without links")
    unlinkSync(file)
    if (process.platform !== "win32") {
      symlinkSync(outside,file)
      expect(reject("--from",pack,"--verify")).toContain("without links")
      unlinkSync(file)
      symlinkSync(pack,link,"dir")
      expect(reject("--from",link,"--verify")).toContain("without symlinks")
      expect(reject("--pack",join(link,"child"))).toContain("without symlinks")
      expect(existsSync(join(pack,"child"))).toBe(false)
    }
    renameSync(outside,file)
    if (process.platform !== "win32") {
      chmodSync(file,0o644)
      expect(reject("--from",pack,"--verify")).toContain("private directories")
      chmodSync(file,0o600)
      const assets = join(pack,"sample/assets")
      renameSync(assets,outside)
      symlinkSync(outside,assets,"dir")
      expect(reject("--from",pack,"--verify")).toContain("without links")
    }
    expect(reject("--pack",target,"--project","unknown")).toContain("Unknown source project")
    expect(reject("--from",pack,"--github","--verify")).toContain("pnpm upstream")
    expect(reject("--rebuild","--from",pack)).toContain("pnpm upstream")
    const catalog = join(tool,"upstream.json")
    const entries = JSON.parse(readFileSync(catalog,"utf8"))
    entries[0].files[0] = "../../private"
    writeFileSync(catalog,JSON.stringify(entries))
    expect(reject("--pack",target)).toContain("relative source path")
    expect(existsSync(target)).toBe(false)
  })
},120000)

test("a separate private checkout list produces an offline, independently pinned catalog without changing public results", () => {
  fixture(({root,owner,tool,pack,target,revision,binary,script,ok,reject}) => {
    const selected = join(root,"repositories.json")
    const entry = {id:"practice",repo:"group/website",revision,checkout:"sample",modules:{demo:["service.js","assets/source.bin"]}}
    const record = join(pack,"inventory.json")
    const make = (...entries) => writeFileSync(selected,JSON.stringify(entries),{mode:0o600})
    const command = ["--projects",selected,"--directory",root,"--pack",pack,"--json"]
    const listed = ok("--json")
    const shipped = ["projects","upstream","sources"].map(f => join(tool,f+".json"))
    const originals = shipped.map(f => readFileSync(f))
    make(entry)
    const report = JSON.parse(ok(...command))
    const digest = createHash("sha256").update(readFileSync(record)).digest("hex")
    expect(report).toEqual({ok:true,version:1,projects:["practice"],entries:1,files:2,inventorySha256:digest})
    renameSync(join(owner,".git"),join(owner,"unavailable"))
    const trusted = ["--from",pack,"--digest",digest]
    expect(reject("--from",pack,"--verify")).toContain("Unexpected or missing files")
    expect(reject("--from",pack,"--digest","f".repeat(64),"--verify")).toContain("Unexpected inventory SHA-256")
    expect(reject("--digest",digest)).toContain("pnpm upstream")
    for (const flag of ["--github","--rebuild","--pack","--projects"]) {
      const extra = flag === "--pack" || flag === "--projects" ? [target] : []
      expect(reject(...trusted,flag,...extra)).toContain("pnpm upstream")
    }
    expect(JSON.parse(ok(...trusted,"--verify","--json"))).toEqual(report)
    const results = JSON.parse(ok("actICE/d",...trusted,"--json"))
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({key:"practice/demo",repo:entry.repo,revision,files:["assets/source.bin","service.js"]})
    expect(reject("sample/web",...trusted)).toContain("No matching")
    expect(JSON.parse(ok("practice/demo",...trusted,"--export",target,"--json"))).toEqual(results)
    expect(readFileSync(join(target,"service.js"),"utf8")).toBe(script)
    expect(readFileSync(join(target,"assets/source.bin"))).toEqual(binary)
    expect(ok("--json")).toBe(listed)
    expect(shipped.map(f => readFileSync(f))).toEqual(originals)
    writeFileSync(join(pack,"practice","service.js"),"changed")
    expect(reject(...trusted)).toContain("Unexpected Git object")
    expect(reject("practice/demo",...trusted,"--export",target+"-bad")).toContain("Unexpected Git object")
    expect(existsSync(target+"-bad")).toBe(false)
  })
},120000)

test("a trusted digest still rejects traversal, duplicate services and undeclared files before export", () => {
  fixture(({root,pack,target,revision,ok,reject}) => {
    const selected = join(root,"plan.json")
    const project = {id:"practice",repo:"team/website",revision,checkout:"sample",modules:{demo:["service.js"]}}
    const command = ["--projects",selected,"--directory",root,"--pack",pack]
    for (const unsafe of [
      [project,{...project,id:"Practice"}],
      [{...project,repo:"owner@example.invalid/repo"}],
      [{...project,checkout:"../sample"}],
      [{...project,revision:"HEAD"}],
      [{...project,roots:["../"]}],
      [{...project,modules:{test:["assets/../service.js"]}}],
      [{...project,modules:{test:["service.js"],Test:["service.js"]}}]
    ]) {
      writeFileSync(selected,JSON.stringify(unsafe),{mode:0o600})
      reject(...command)
      expect(existsSync(pack)).toBe(false)
    }
    writeFileSync(selected,JSON.stringify([project]))
    expect(ok(...command)).toContain("Inventory SHA-256 ")
    const filename = join(pack,"inventory.json")
    const original = readFileSync(filename,"utf8")
    for (const edit of [
      index => { index.files[0].path = "../other" },
      index => { index.entries[0].files = ["../other"] },
      index => { index.entries[0].key = "practice/demo\n" },
      index => { index.entries.push(index.entries[0]) },
      index => { index.entries[0].startCommand = "node service.js" },
      index => { index.projects[0].repo = "user:password@example.invalid/team" },
      index => { index.files[0].sha256 = "f".repeat(64) },
      index => { index.files[0].bytes++ },
      index => { index.files.push(index.files[0]) },
      index => { index.project = "other" }
    ]) {
      const changed = JSON.parse(original)
      edit(changed)
      const raw = JSON.stringify(changed,null,2) + "\n"
      const digest = createHash("sha256").update(raw).digest("hex")
      writeFileSync(filename,raw)
      reject("practice/demo","--from",pack,"--digest",digest,"--export",target)
      expect(existsSync(target)).toBe(false)
    }
  })
},120000)
