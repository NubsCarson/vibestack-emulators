import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve, posix, join } from "node:path"
import { parseArgs } from "node:util"
import projects from "./projects.json" with { type: "json" }

const path = new URL("./upstream.json", import.meta.url)
const hashes = new URL("./sources.json", import.meta.url)
const { positionals, values } = parseArgs({
  allowPositionals:true,
  options:{ rebuild:{type:"boolean"}, verify:{type:"boolean"}, directory:{type:"string"},
    json:{type:"boolean"}, export:{type:"string"}, github:{type:"boolean"} }
})

const root = resolve(import.meta.dirname, "../..")
const maxBuffer = 32 * 1024 * 1024
function git(project, ...args) {
  const dir = values.directory ? resolve(values.directory) : join(root, project.checkout ?? project.id)
  if (!/^[a-f0-9]{40}$/.test(project.revision)) throw new Error("Pin a full commit id.")
  return execFileSync("git", ["-C", dir, ...args], { maxBuffer })
}
function safePath(f) {
  if (!f || f === "." || posix.normalize(f) !== f || /(^\/|^\.\.|\\|:|(^|\/)\.git(\/|$)|\p{Cc})/iu.test(f))
    throw new Error("Expected a relative source path.")
  return f
}
function index(project, sources) {
  const { id, revision, modules } = project
  const paths = new Map()
  for (const line of git(project,"ls-tree","-r","-z",revision).toString().split("\0")) {
    const result = /^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/.exec(line)
    if (result) paths.set(result[2],result[1])
  }
  return (project.roots ?? [""]).flatMap(dir => {
    const manifest = posix.join(dir,"emulators/manifest.json")
    const entries = modules
      ? Object.entries(modules).map(([service,files]) => ({ service, kind:"custom", provider:"source", files }))
      : JSON.parse(git(project,"show",revision + ":" + manifest).toString()).entries
    return entries.map(({service,kind,provider,baseUrlEnv,files,startCommand}) => {
      const key = id + "/" + service
      const references = [...new Set(files.map(f => safePath(posix.join(dir,f))))].sort()
      if (!references.length) throw new Error("No sources for " + key)
      for (const f of references) {
        if (!paths.has(f)) throw new Error(`${key} source missing at ${revision}: ${f}`)
        sources[id + "/" + f] = paths.get(f)
      }
      return { key, kind, provider, baseUrlEnv, manifest: modules ? undefined : manifest,
        lifecycle: startCommand ? "managed upstream" : "source", files: references }
    })
  })
}

function source(project, file, sha) {
  safePath(file)
  if (!/^[a-f0-9]{40}$/.test(sha) || !/^[\w.-]+\/[\w.-]+$/.test(project.repo)) throw new Error("Invalid source lock.")
  const bytes = values.github
    ? execFileSync("gh",["api","--hostname","github.com","-H","Accept: application/vnd.github.raw+json",
      `repos/${project.repo}/git/blobs/${sha}`],{ maxBuffer })
    : git(project,"show",project.revision + ":" + file)
  const digest = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex")
  if (digest !== sha) throw new Error("Unexpected Git object for " + file)
  return [file,bytes]
}

if (values.github && (!values.export || values.directory)) throw new Error("Use --github with --export and without --directory.")
if (values.rebuild || values.verify) {
  if (values.directory || values.export || positionals.length) throw new Error("Indexing reads all pinned sibling checkouts.")
  const sources = {}
  const entries = projects.flatMap(project => index(project, sources))
  const files = [
    [path,"[\n" + entries.map(e => "  " + JSON.stringify(e)).join(",\n") + "\n]\n"],
    [hashes, JSON.stringify(sources,Object.keys(sources).sort(),2) + "\n"]
  ]
  for (const [name,text] of files) {
    if (values.verify) {
      if (readFileSync(name,"utf8") !== text) throw new Error("Stale index " + name.pathname)
    } else writeFileSync(name,text)
  }
  process.stdout.write(`${values.verify ? "Verified" : "Indexed"} ${entries.length} upstream entries and ${Object.keys(sources).length} distinct files.\n`)
} else {
  const data = JSON.parse(readFileSync(path,"utf8"))
  const sources = JSON.parse(readFileSync(hashes,"utf8"))
  const match = positionals.join(" ").toLowerCase()
  const entries = data.filter(e => values.export ? e.key.toLowerCase() === match : e.key.toLowerCase().includes(match))
  if (!entries.length) throw new Error("No matching upstream emulator.")
  if (values.export) {
    if (entries.length !== 1) throw new Error("Specify a unique project/service key.")
    const entry = entries[0]
    const project = projects.find(p => entry.key.startsWith(p.id + "/"))
    const target = resolve(values.export)
    const files = entry.files.map(f => source(project, f, sources[project.id + "/" + f]))
    if (!files.length) throw new Error("No source files at the pinned revision.")
    mkdirSync(target)
    for (const [file, bytes] of files) {
      mkdirSync(join(target,posix.dirname(file)),{ recursive:true })
      writeFileSync(join(target,file),bytes,{ flag:"wx" })
    }
  }
  const resolved = entries.map(e => {
    const { repo, revision, id } = projects.find(p => e.key.startsWith(p.id + "/"))
    return { ...e, repo, revision, blobs:e.files.map(f => sources[id + "/" + f]),
      urls:e.files.map(f => `https://github.com/${repo}/blob/${revision}/${f}`) }
  })
  process.stdout.write(values.json ? JSON.stringify(resolved,null,2) + "\n"
    : resolved.map(e => `${e.key}  ${e.kind}  ${e.lifecycle}  ${e.baseUrlEnv ?? ""}\n  ${e.urls.join("\n  ")}`).join("\n") + "\n")
}
