import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"

const digest = raw => createHash("sha256").update(raw).digest("hex")
export function readEntry(folder) {
  const read = file => readFileSync(join(folder,file))
  const trace = JSON.parse(read("observation.json"))
  const raw = gunzipSync(read("elements.json.gz"))
  assert.equal(digest(raw),trace.outline)
  assert.equal(digest(read("screen.png")),trace.screenshot)
  assert.equal(digest(read("rendered.html.txt")),trace.sanitizedMarkup)
  const {nodes,viewport} = JSON.parse(raw)
  assert.equal(nodes.length,trace.elements)
  const summary = {url:trace.url,at:trace.at,browser:trace.browser,status:trace.httpStatus,
    sha256:trace.outline,nodes:nodes.length,screen:trace.screenshot,viewport,entry:trace.id}
  const data = nodes.map(n => {
    const tag = /^[a-z][a-z0-9-]*$/.test(n.tag) && !/^(script|style|link|base|meta|frame|iframe|object|embed|template|applet|noscript)$/.test(n.tag)
      ? n.tag : "x-omitted"
    return {tag:n.tag === "#open-shadow-root" ? n.tag : tag,par:n.parent,...n.attrs,box:n.box,text:n.label}
  })
  return {data,summary}
}
