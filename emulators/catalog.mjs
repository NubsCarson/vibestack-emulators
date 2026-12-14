import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve, posix, join, parse, sep } from "node:path"
import { parseArgs } from "node:util"
import projects from "./projects.json" with { type: "json" }

const path = new URL("./upstream.json", import.meta.url)
const hashes = new URL("./sources.json", import.meta.url)
const usage = [
  "pnpm upstream [query] [--json]",
  "pnpm upstream --verify | --rebuild",
  "pnpm upstream --pack NEW_DIRECTORY [--project ID] [--github | --directory SIBLING_PARENT] [--json]",
  "pnpm upstream --from PACK --verify [--json]",
  "pnpm upstream PROJECT/SERVICE --export NEW_DIRECTORY [--from PACK | --github | --directory CHECKOUT] [--json]",
  "Use a private, untracked destination with an existing parent. Keep source packs outside shared downloads and public web roots."
].join("\n") + "\n"
const { positionals, values } = parseArgs({
  allowPositionals:true,
  options:{ rebuild:{type:"boolean"}, verify:{type:"boolean"}, directory:{type:"string"},
    json:{type:"boolean"}, export:{type:"string"}, github:{type:"boolean"}, help:{type:"boolean"},
    pack:{type:"string"}, project:{type:"string"}, from:{type:"string"} }
})

const root = resolve(import.meta.dirname, "../..")
const maxBuffer = 32 * 1024 * 1024
const sha1 = /^[a-f0-9]{40}$/
function safePath(f) {
  if (typeof f !== "string" || !f || posix.normalize(f) !== f || f.split("/").some(part =>
    !/^[\w@.+-]+$/.test(part) || part.endsWith(".") || /^\.git$/i.test(part)))
    throw new Error("Expected a relative source path.")
  return f
}
function checkProject(project) {
  if (!project || !sha1.test(project.revision) || !/^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(project.repo) ||
      safePath(project.id).includes("/") || safePath(project.checkout ?? project.id).includes("/"))
    throw new Error("Invalid source project.")
}
function git(project, args, input) {
  checkProject(project)
  const dir = values.directory && !values.pack ? resolve(values.directory)
    : join(resolve(values.directory ?? root), project.checkout ?? project.id)
  return execFileSync("git", ["-C",dir,"--no-replace-objects",...args], {
    input, maxBuffer, env:{...process.env, GIT_NO_LAZY_FETCH:"1", GIT_TERMINAL_PROMPT:"0"}
  })
}
function index(project, sources) {
  const { id, revision, modules } = project
  const paths = new Map()
  for (const line of git(project,["ls-tree","-r","-z",revision]).toString().split("\0")) {
    const result = /^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/.exec(line)
    if (result) paths.set(result[2],result[1])
  }
  return (project.roots ?? [""]).flatMap(dir => {
    const manifest = posix.join(dir,"emulators/manifest.json")
    const entries = modules
      ? Object.entries(modules).map(([service,files]) => ({ service, kind:"custom", provider:"source", files }))
      : JSON.parse(git(project,["cat-file","blob",revision + ":" + manifest]).toString()).entries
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

function verified(key, bytes) {
  const expected = sources[key]
  const digest = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex")
  if (digest !== expected) throw new Error("Unexpected Git object for " + key)
  return bytes
}

function load(project, files) {
  checkProject(project)
  const keys = files.map(f => project.id + "/" + safePath(f))
  if (!keys.length || keys.some(k => !sha1.test(sources[k]))) throw new Error("Invalid source lock.")
  if (values.github) return keys.map(key => {
    let bytes
    try {
      bytes = execFileSync("gh",["api","--hostname","github.com","--method","GET",
        "-H","Accept: application/vnd.github.raw+json","repos/" + project.repo + "/git/blobs/" + sources[key]],
        {maxBuffer,stdio:"pipe",env:{...process.env,GH_DEBUG:"",GH_PROMPT_DISABLED:"1",GH_NO_UPDATE_NOTIFIER:"1"}})
    } catch {
      throw new Error("Unable to read pinned GitHub blob for " + key + ". Check GitHub CLI access.")
    }
    return [key,verified(key,bytes)]
  })
  const input = files.map(f => project.revision + ":" + f + "\n").join("")
  const batch = git(project,["cat-file","--batch"],input)
  let start = 0
  return keys.map(key => {
    const end = batch.indexOf(10,start)
    const header = /^([a-f0-9]{40}) blob (\d+)$/.exec(batch.toString("ascii",start,end))
    if (!header || header[1] !== sources[key]) throw new Error("Unexpected Git object for " + key)
    const bytes = batch.subarray(end + 1,end + 1 + Number(header[2]))
    start = end + 2 + bytes.length
    if (batch[start-1] !== 10) throw new Error("Incomplete Git object for " + key)
    return [key,verified(key,bytes)]
  })
}

function plan(project) {
  const selected = projects.filter(p => project === null || p.id === project)
  if (!selected.length) throw new Error("Unknown source project.")
  const groups = selected.map(p => {
    checkProject(p)
    const entries = data.filter(e => e.key.startsWith(p.id + "/"))
    const files = [...new Set(entries.flatMap(e => e.files.map(safePath)))].sort()
    const keys = files.map(f => p.id + "/" + f)
    if (!keys.length || keys.some(k => !sha1.test(sources[k])) ||
        keys.length !== Object.keys(sources).filter(k => k.startsWith(p.id + "/")).length)
      throw new Error("Inconsistent source lock for " + p.id)
    return {p,entries,files,keys}
  })
  const keys = groups.flatMap(group => group.keys)
  if (new Set(keys.map(k => k.toLowerCase())).size !== keys.length ||
      (project === null && keys.length !== Object.keys(sources).length)) throw new Error("Ambiguous source paths.")
  return {project,groups,keys}
}

function inventory({project,groups,keys}, content) {
  const projects = groups.map(({p:{id,repo,revision}}) => ({id,repo,revision}))
  const entries = groups.flatMap(group => group.entries)
  const files = keys.map(path => {
    const bytes = content.get(path)
    return {path,blob:sources[path],bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")}
  })
  return {version:1,project,projects,entries,files}
}
const encoded = index => Buffer.from(JSON.stringify(index,null,2) + "\n")
function folder(input, output = false) {
  const absolute = resolve(input)
  const path = process.platform === "darwin" ? absolute.replace(/^\/(tmp|var)\//,"/private/$1/") : absolute
  const parent = output ? dirname(path) : path
  let here = parse(parent).root
  for (const name of parent.slice(here.length).split(sep)) {
    here = join(here,name)
    if (!lstatSync(here).isDirectory()) throw new Error("Expected a directory without symlinks.")
  }
  if (output && lstatSync(path,{throwIfNoEntry:false})) throw new Error("Output directory already exists.")
  return path
}

function privateNode(path, directory) {
  const stat = lstatSync(path)
  if (!(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1 && stat.size <= maxBuffer) ||
      (process.platform !== "win32" && (stat.mode & 0o077)))
    throw new Error("Expected private directories and regular files without links.")
  return stat
}
function readPrivate(file) {
  folder(dirname(file))
  const before = privateNode(file,false)
  const fd = openSync(file,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const opened = fstatSync(fd)
    if (!opened.isFile() || opened.nlink !== 1 || opened.ino !== before.ino ||
        opened.dev !== before.dev || opened.size !== before.size || opened.mode !== before.mode)
      throw new Error("Source changed during verification.")
    return readFileSync(fd)
  } finally { closeSync(fd) }
}
function tree(paths) {
  const children = new Map([["",new Set()]])
  for (const key of paths) {
    const parts = safePath(key).split("/")
    let dir = ""
    for (const [i,name] of parts.entries()) {
      children.get(dir).add(name)
      dir = dir ? dir + "/" + name : name
      if (i + 1 < parts.length && !children.has(dir)) children.set(dir,new Set())
    }
  }
  return children
}
function offline(target) {
  const base = folder(values.from)
  if (target?.toLowerCase().startsWith(base.toLowerCase() + sep))
    throw new Error("Export outside the source pack.")
  privateNode(base,true)
  const raw = readPrivate(join(base,"inventory.json"))
  const layout = plan(JSON.parse(raw.toString("utf8")).project)
  for (const [dir,names] of tree(["inventory.json",...layout.keys])) {
    const path = join(base,dir)
    privateNode(path,true)
    const found = readdirSync(path)
    if (names.size !== found.length || found.some(name => !names.has(name)))
      throw new Error("Unexpected or missing files in source pack.")
  }
  const content = new Map()
  for (const key of layout.keys) content.set(key,verified(key,readPrivate(join(base,key))))
  const index = inventory(layout,content)
  if (!raw.equals(encoded(index))) throw new Error("Source inventory does not match the pinned catalog.")
  return {index,content}
}
function save(target, files) {
  folder(target,true)
  for (const [dir] of tree(files.keys())) mkdirSync(join(target,dir),{mode:0o700})
  for (const [key,bytes] of files) writeFileSync(join(target,key),bytes,{flag:"wx",mode:0o600})
}
function summary(index) {
  const projects = index.projects.map(p => p.id)
  const entries = index.entries.length
  const files = index.files.length
  const action = values.pack ? "Packed" : "Verified"
  process.stdout.write(values.json ? JSON.stringify({ok:true,version:index.version,projects,entries,files}) + "\n" :
    action + " " + entries + " upstream " + (entries === 1 ? "entry" : "entries") + " and " + files + " distinct " +
    (files === 1 ? "file" : "files") + " for " + projects.join(", ") + ".\n")
}

const { rebuild, verify, pack, from, directory, github } = values
const writing = values.export || pack
if (values.help) {
  process.stdout.write(usage)
  process.exit(0)
}
if (Object.values(values).some(v => typeof v === "string" && !v.trim()) ||
    [rebuild,verify,pack,values.export].filter(Boolean).length > 1 ||
    [directory,github,from].filter(Boolean).length > 1 ||
    ((github || directory) && !writing) || (from && !verify && !values.export) ||
    (values.project && !pack) || ((pack || verify || rebuild) && positionals.length))
  throw new Error(usage)

const data = rebuild ? [] : JSON.parse(readFileSync(path,"utf8"))
const sources = rebuild ? {} : JSON.parse(readFileSync(hashes,"utf8"))
if (pack) {
  const target = folder(pack,true)
  const layout = plan(values.project ?? null)
  const content = new Map(layout.groups.flatMap(({p,files}) => load(p,files)))
  const index = inventory(layout,content)
  content.set("inventory.json",encoded(index))
  save(target,content)
  summary(index)
} else if (from && verify) {
  summary(offline().index)
} else if (rebuild || verify) {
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
  const match = positionals.join(" ").toLowerCase()
  const entries = data.filter(e => values.export ? e.key.toLowerCase() === match : e.key.toLowerCase().includes(match))
  if (!entries.length) throw new Error("No matching upstream emulator.")
  if (values.export) {
    if (entries.length !== 1) throw new Error("Specify a unique project/service key.")
    const entry = entries[0]
    const project = projects.find(p => entry.key.startsWith(p.id + "/"))
    const target = folder(values.export,true)
    if (!entry.files.length) throw new Error("No source files at the pinned revision.")
    const content = from ? offline(target).content : new Map(load(project,entry.files))
    const output = new Map(entry.files.map(file => {
      const bytes = content.get(project.id + "/" + safePath(file))
      if (!bytes) throw new Error("Project missing from source pack.")
      return [file,bytes]
    }))
    save(target,output)
  }
  const resolved = entries.map(e => {
    const { repo, revision, id } = projects.find(p => e.key.startsWith(p.id + "/"))
    return { ...e, repo, revision, blobs:e.files.map(f => sources[id + "/" + f]),
      urls:e.files.map(f => `https://github.com/${repo}/blob/${revision}/${f}`) }
  })
  process.stdout.write(values.json ? JSON.stringify(resolved,null,2) + "\n"
    : resolved.map(e => `${e.key}  ${e.kind}  ${e.lifecycle}  ${e.baseUrlEnv ?? ""}\n  ${e.urls.join("\n  ")}`).join("\n") + "\n")
}
