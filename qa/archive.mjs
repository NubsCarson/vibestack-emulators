import assert from "node:assert/strict"
import { readdirSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { create } from "tar"

export const archiveCommand = command => command.replaceAll("node --import vibelang/register ","node ").replace(/(\S+)\.vibe\b/g,"$1.ts")

export function writeBundle(cwd, file) {
  const entries = readdirSync(cwd,{recursive:true,withFileTypes:true})
  const paths = []
  for (const entry of entries) {
    if (entry.isDirectory()) continue
    assert.ok(entry.isFile(),"Only regular files belong in a shared bundle")
    const path = relative(cwd,join(entry.parentPath,entry.name)).split(sep).join("/")
    assert.match(path,/^(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+$/)
    paths.push("./"+path)
  }
  create({cwd,file,sync:true,strict:true,portable:true,noMtime:true,gzip:{level:9},
    onWriteEntry(entry) {
      assert.equal(entry.type,"File")
      entry.stat.mode = 0o644
    }
  },paths.sort())
}
