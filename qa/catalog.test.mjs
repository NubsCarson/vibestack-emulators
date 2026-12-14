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
