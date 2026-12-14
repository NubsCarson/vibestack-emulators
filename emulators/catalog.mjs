import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve, posix, join } from "node:path"
import { parseArgs } from "node:util"
import projects from "./projects.json" with { type: "json" }

const path = new URL("./upstream.json", import.meta.url)
const { positionals, values } = parseArgs({
  allowPositionals:true,
  options:{ rebuild:{ type:"boolean" }, directory:{ type:"string" }, json:{ type:"boolean" }, export:{ type:"string" } }
})

const root = resolve(import.meta.dirname, "../..")
function git(project, ...args) {
  const dir = values.directory ? resolve(values.directory) : join(root, project.checkout ?? project.id)
  if (!/^[a-f0-9]{40}$/.test(project.revision)) throw new Error("Pin a full commit id.")
  return execFileSync("git", ["-C", dir, ...args], { maxBuffer: 32 * 1024 * 1024 })
}
function index(project) {
  const { id, revision, modules } = project
  const paths = new Set(git(project,"ls-tree","-r","--name-only","-z",revision).toString().split("\0"))
  return (project.roots ?? [""]).flatMap(dir => {
    const manifest = posix.join(dir,"emulators/manifest.json")
    const entries = modules
      ? Object.entries(modules).map(([service,files]) => ({ service, kind:"custom", provider:"source", files }))
      : JSON.parse(git(project,"show",revision + ":" + manifest).toString()).entries
    return entries.map(({service,kind,provider,baseUrlEnv,files,startCommand}) => {
      const key = id + "/" + service
      const references = [...new Set(files.map(f => posix.join(dir,f)))].sort()
      const missing = references.filter(f => !paths.has(f))
      if (missing.length) process.stderr.write(`${key} missing upstream: ${missing.join(", ")}\n`)
      return { key, kind, provider, baseUrlEnv, manifest: modules ? undefined : manifest,
        lifecycle: startCommand ? "managed upstream" : "source",
        files: references.filter(f => paths.has(f)), ...(missing.length ? {missing} : {}) }
    })
  })
}

if (values.rebuild) {
  if (values.directory) throw new Error("Rebuild reads each pinned project from its sibling checkout.")
  const entries = projects.flatMap(index)
  writeFileSync(path, "[\n" + entries.map(e => "  " + JSON.stringify(e)).join(",\n") + "\n]\n")
  process.stdout.write(`Indexed ${entries.length} upstream entries.\n`)
} else {
  const data = JSON.parse(readFileSync(path,"utf8"))
  const match = positionals.join(" ").toLowerCase()
  const entries = data.filter(e => values.export ? e.key === match : e.key.includes(match))
  if (!entries.length) throw new Error("No matching upstream emulator.")
  if (values.export) {
    if (entries.length !== 1) throw new Error("Specify a unique project/service key.")
    const entry = entries[0]
    const project = projects.find(p => entry.key.startsWith(p.id + "/"))
    const target = resolve(values.export)
    const files = entry.files.map(f => {
      if (posix.normalize(f) !== f || /(^\/|^\.\.|\\|:|^\.git\/)/.test(f)) throw new Error("Expected a relative source path.")
      return [f, git(project,"show",project.revision + ":" + f)]
    })
    if (!files.length) throw new Error("No source files at the pinned revision.")
    mkdirSync(target)
    for (const [file, bytes] of files) {
      mkdirSync(join(target,posix.dirname(file)),{ recursive:true })
      writeFileSync(join(target,file),bytes,{ flag:"wx" })
    }
  }
  const resolved = entries.map(e => {
    const { repo, revision } = projects.find(p => e.key.startsWith(p.id + "/"))
    return { ...e, repo, revision, urls:e.files.map(f => `https://github.com/${repo}/blob/${revision}/${f}`) }
  })
  process.stdout.write(values.json ? JSON.stringify(resolved,null,2) + "\n"
    : resolved.map(e => `${e.key}  ${e.kind}  ${e.lifecycle}  ${e.baseUrlEnv ?? ""}\n  ${e.urls.join("\n  ")}`).join("\n") + "\n")
}
