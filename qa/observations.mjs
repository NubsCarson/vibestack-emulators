import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { resolve, join, relative, isAbsolute } from "node:path"
import { gunzipSync } from "node:zlib"

const base = resolve(import.meta.dirname,"../.cache/public")
const profiles = JSON.parse(readFileSync(new URL("../research/profiles.json",import.meta.url),"utf8"))
export const examples = Object.entries(profiles.captures).filter(([,page]) => !page.entry).map(([id,page]) => ({
  id,url:page.url,scope:"Additional public " + page.site + " page. Compare visible selectors to the recorded sample.",
  selectors:profiles.controls[page.site].filter(c => c.capture === id || profiles.captures[c.capture]?.entry === id)
    .map(({selector,slot,attrs,tag,variant}) => ({selector,slot,attrs,tag,variant}))
}))
const sources = [...JSON.parse(readFileSync(new URL("../research/public-surfaces.json",import.meta.url),"utf8")).sites,...examples]
const hash = data => createHash("sha256").update(data).digest("hex")
const esc = text => String(text).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;")
const selectors = {
  craigslist: ["placeholder","search craigslist"],
  google: ["name","q"],
  instacart: ["id","search-bar-input"],
  taskrabbit: ["id","home-search-bar"],
  wikipedia: ["id","searchInput"],
  youtube: ["name","search_query"],
  uber: ["id","rv-pudo-select-drop0"],
  spotify: ["data-testid","search-input"],
  x: ["data-testid","SearchBox_Search_Input"]
}
function fieldFrom(nodes,id) {
  const pair = selectors[id]
  if (!pair) return
  const item = nodes.find(n => n.control && ["input","textarea"].includes(n.tag) && n.attrs?.[pair[0]] === pair[1])
  if (!item) return
  const ancestors = []
  let next = nodes[item.parent]
  while (next?.tag === "div" && ancestors.length < 3) {
    const {id:identifier, "class":name, "data-testid":testid} = next.attrs ?? {}
    ancestors.push({id:identifier,class:name,"data-testid":testid})
    next = nodes[next.parent]
  }
  return {tag:item.tag,attrs:item.attrs,ancestors,size:item.box.slice(2),fontSize:item.css[2],lineHeight:item.css[4]}
}
export function summarize(folder) {
  const root = resolve(folder)
  const sub = relative(base,root)
  if (!sub || sub.startsWith("..") || isAbsolute(sub) || !/^[\dTZ-]+$/.test(sub)) throw new Error("Expected a timestamp directory under .cache/public")
  const evidence = []
  const cards = []
  for (const {id,url,scope} of sources) {
    const dir = join(root,id)
    if (!existsSync(join(dir,"observation.json"))) continue
    const read = name => readFileSync(join(dir,name))
    const trace = JSON.parse(read("observation.json"))
    assert.equal(trace.id,id)
    assert.equal(trace.url,url)
    const { at,browser,status,httpStatus,document:documentDigest,outline,sanitizedMarkup,screenshot } = trace
    const summary = {id,url,at,browser,status,httpStatus,documentDigest,outline,sanitizedMarkup,screenshot}
    let preview = ""
    if (outline) {
      const raw = gunzipSync(read("elements.json.gz"))
      assert.equal(hash(raw),outline)
      assert.equal(hash(read("rendered.html.txt")),sanitizedMarkup)
      assert.equal(hash(read("screen.png")),screenshot)
      const {nodes,viewport} = JSON.parse(raw)
      const resources = JSON.parse(read("resources.json"))
      if (documentDigest) assert.ok(resources.some(r => r.type === "document" && r.sha256 === documentDigest))
      Object.assign(summary,{
        viewport,elements:nodes.length,controls:nodes.filter(n => n.control).length,
        scripts:resources.filter(r => r.type === "script" && r.sha256).length,
        stylesheets:resources.filter(r => r.type === "stylesheet" && r.sha256).length,
        field:fieldFrom(nodes,id)
      })
      preview = `<a href="${id}/screen.png"><img loading="lazy" alt="Public ${id} page in Chrome" src="${id}/screen.png"></a>
        <p>${summary.elements} elements · ${summary.controls} visible controls · ${summary.scripts} script hashes</p>
        <p class="links"><a href="${id}/rendered.html.txt">Sanitized HTML</a><a href="${id}/resources.json">Asset hashes</a><a href="${id}/elements.json.gz">DOM data</a></p>`
    }
    if (trace.comparison) {
      summary.comparison = trace.comparison
      const active = trace.comparison.filter(c => !c.alternate)
      const missing = active.filter(c => !c.matches)
      const variant = trace.comparison.find(c => c.player)?.player
      preview += `<p>${active.length-missing.length} of ${active.length} recorded selectors match visible elements and their recorded attributes.${variant ? " Player state · " + esc(variant) + ". " + (trace.comparison.length-active.length) + " checks belong to the other state." : ""}</p>`
      if (missing.length) preview += `<ul>${missing.map(c => "<li>" + esc(c.slot) + (c.changed ? " · " + esc(c.changed.join(", ")) : "") + "</li>").join("")}</ul>`
    }
    evidence.push(summary)
    cards.push(`<article><h2>${id} <small>${esc(status)} · ${esc(httpStatus ?? "no HTTP status")}</small></h2>
      <p>${esc(scope)}</p>${preview}<small>${esc(at)}</small></article>`)
  }
  if (!cards.length) throw new Error("No reference observations found")
  writeFileSync(join(root,"observations.json"),JSON.stringify(evidence,null,2)+"\n",{mode:0o600})
  writeFileSync(join(root,"index.html"),`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>Public Chrome references</title><style>
  body{font:16px/1.5 system-ui,sans-serif;color:#162936;background:#f3f5f7;margin:auto;padding:4vw;max-width:1500px}
  main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(390px,100%),1fr));gap:20px}article{padding:20px;background:white;border-radius:16px}
  img{display:block;width:100%;height:auto;border:1px solid #d5dde2}h2{margin:0;display:flex;align-items:center;justify-content:space-between;gap:10px}
  a{color:#055c78}small{font-size:13px;color:#5d6f7c;font-weight:500}.links{display:flex;gap:20px;flex-wrap:wrap}
  </style></head><body><h1>Public Chrome references</h1><p>Local evidence from fresh sessions. Screenshots show the anonymous page at capture time. Scope notes can include additional manual observations of public pages. Live scripts, credentials, cookies and active links are excluded from the HTML samples.</p>
  <p><a href="observations.json">View measurements</a></p><main>${cards.join("")}</main></body></html>`,{mode:0o600})
  return evidence
}

if (import.meta.main) {
  const samples = summarize(process.argv[2])
  process.stdout.write("Reviewed " + samples.length + " public page observations. See " + join(process.argv[2],"index.html") + "\n")
}
