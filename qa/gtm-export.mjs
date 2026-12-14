import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { gzipSync } from "node:zlib"

const root = resolve(import.meta.dirname, "..")
const git = (...args) => execFileSync("git",args,{ cwd: root, maxBuffer: 16 * 1024 * 1024 })
const sha = data => createHash("sha256").update(data).digest("hex")
const tree = git("rev-parse","HEAD:emulators/gtm").toString().trim()
const files = {}
const hashes = {}
for (const line of git("ls-tree","-rz",tree).toString().split("\0").filter(Boolean)) {
  const [,blob,path] = /^100644 blob ([0-9a-f]+)\t(.+)$/.exec(line) ?? []
  if (!path || !/^(?:service\.ts|(?:api|web|fixtures)\/(?:[\w-]+\/)*[\w.-]+)$/.test(path) ||
      path.includes("..") || path.includes("/.")) throw new Error("Unexpected GTM export path " + line)
  const content = git("cat-file","blob",blob)
  files[path] = content.toString("base64")
  hashes[path] = sha(content)
}
for (const file of ["service.ts","web/lab.css","api/apollo-emulator.ts","fixtures/traffic.json"]) {
  if (!hashes[file]) throw new Error("Missing GTM asset " + file)
}
const archive = gzipSync(JSON.stringify(files),{level:9})
const lock = {
  version:1, repository:"SlopDotCash/vibestack-emulators", directory:"emulators/gtm",
  revision:git("rev-parse","HEAD").toString().trim(), tree, sha256:sha(archive), files:hashes
}
const out = resolve(root,"dist")
mkdirSync(out,{recursive:true})
writeFileSync(resolve(out,"gtm.json.gz"),archive)
writeFileSync(resolve(out,"gtm.lock.json"),JSON.stringify(lock,null,2)+"\n")
process.stdout.write("GTM export " + tree + " · " + Object.keys(files).length + " files · " + lock.sha256 + "\n")
