import { readFileSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import { Refusal } from "./workspace.ts"

const files = ["moon.ogg","summer.ogg","blue.ogg","solar.webm","sky.webm","eclipse.webm","meteor.webm","aurora.webm","lunar.webm"]
const media = new Map(files.map(name => [
  "/media/" + name,readFileSync(new URL("./media/" + name,import.meta.url))
]))

// spec/index.md, "Story: Participate on a site"
export function serveMedia(req: IncomingMessage, res: ServerResponse, path: string) {
  const bytes = media.get(path)
  if (!bytes) throw new Refusal("Unknown media.",404)
  if (req.method !== "GET" && req.method !== "HEAD") throw new Refusal("Read only.",405)
  const range = req.headers.range
  let start = 0
  let end = bytes.length - 1
  res.setHeader("Accept-Ranges","bytes")
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (!match || (!match[1] && !match[2])) throw new Refusal("Invalid range.",416)
    if (match[1]) {
      start = Number(match[1])
      if (match[2]) end = Math.min(end,Number(match[2]))
    } else start = Math.max(0,bytes.length - Number(match[2]))
    if (start > end) {
      res.setHeader("Content-Range","bytes */" + bytes.length)
      throw new Refusal("Unsatisfiable range.",416)
    }
    res.setHeader("Content-Range",`bytes ${start}-${end}/${bytes.length}`)
  }
  res.writeHead(range ? 206 : 200,{
    "Content-Type":path.endsWith(".ogg") ? "audio/ogg" : "video/webm",
    "Content-Length":end-start+1
  })
  res.end(req.method === "HEAD" ? undefined : bytes.subarray(start,end+1))
}
