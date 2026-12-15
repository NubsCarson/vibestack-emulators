import assert from "node:assert/strict"
import { esc } from "../src/ui.vibe"
import { hash, mark, openReport, style } from "./report-ui.mjs"

const css = style + `
header a{color:#aff4d1}
.filters{display:flex;align-items:flex-end}
.filters label{flex:1 1 240px}
.filters button{flex:0 1 auto}
header .brandline{flex-wrap:wrap}
summary strong{min-width:0;overflow-wrap:anywhere}
aside{padding:0 16px 12px;overflow-wrap:anywhere}
aside p{margin:.4em 0;color:var(--muted)}
article{border-top:1px solid var(--line);padding:14px 16px}
article h3{margin:0;overflow-wrap:anywhere;font-size:16px}
article p{margin:.25em 0}
article header{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;background:transparent;color:inherit;padding:0}
article span,.response{white-space:normal}
article section{display:grid;gap:12px;grid-template-columns:repeat(2,minmax(0,1fr));margin-top:10px}
article section div{background:#f6f8fb;border-radius:10px;padding:12px;overflow-wrap:anywhere}
article section b{color:var(--muted);font-size:13px}
article .coords{font-size:14px;color:#22435d;margin:5px 0;font-variant-numeric:tabular-nums}
.changes{background:#fff0dc;color:#764419}
code,.meta{overflow-wrap:anywhere}
.slots{overflow-wrap:anywhere;min-width:0}
footer{display:block}
@media(max-width:640px){
  article{padding:12px}
  article section{grid-template-columns:1fr}
  summary strong{font-size:14px}
  .filters label{flex:1 1 100%}
  .filters button{flex-grow:1}
}
`

const script = `
const q = document.querySelector("#find")
const mode = document.querySelector("#difference")
const sites = [...document.querySelectorAll("details")]
function filter(){
  const term = q.value.trim().toLowerCase()
  let matches = 0
  for(const site of sites){
    const items = [...site.querySelectorAll("article")]
    let shown = 0
    for(const item of items){
      const text = site.querySelector("summary strong").textContent + " " + item.textContent
      const selected = !mode.value || item.dataset.change.split(" ").includes(mode.value)
      item.hidden = !selected || !text.toLowerCase().includes(term)
      if(!item.hidden)shown++
    }
    site.hidden = !shown
    site.open = Boolean(term || mode.value) && shown>0
    site.querySelector(".passed").textContent = shown+" / "+items.length
    matches += shown
  }
  document.querySelector("output").textContent = matches+" visible comparisons"
}
q.addEventListener("input",filter)
mode.addEventListener("change",filter)
document.querySelector("#reset").addEventListener("click",()=>{
  q.value=""
  mode.value=""
  filter()
  q.focus()
})
filter()
${openReport}
`

const format = list => list.map(n=>Math.round(n*1000)/1000).join(", ")
const box = (caption,info,keys) => {
  const changed = keys.map(k=>k+"="+JSON.stringify(info.attrs[k])).join(" · ")
  return `<div><b>${caption}</b><p>${esc(info.tag)} · ${esc(info.name || "No captured label")}</p>
    <code class="coords">${format(info.box)}</code>
    <code>${esc(info.style.join(" / "))}</code>
    <p class="slots">${esc(info.parents.slice().reverse().join(" › "))}</p>
    ${changed ? "<code>"+esc(changed)+"</code>" : ""}</div>`
}
const differences = {
  tag:"Element",name:"Label",attrs:"Attribute",parents:"Parent tags",style:"Typography",geometry:"Position or size"
}

function comparison({node,selector,observed,actual,comparison:check,caption}) {
  const changed = Object.keys(differences).filter(k=>k === "attrs" ? check.attrs.length : !check[k])
  const title = actual.name || caption || observed.name
  const status = changed.length ? changed.map(k=>differences[k]).join(" · ") : "Matched the measured properties"
  const hit = actual.hit ? "Hit point "+format(actual.hit) : "Heading"
  return `<article data-change="${changed.join(" ")}"><header><h3>${esc(title)}</h3><span class="response${changed.length ? " changes" : ""}">${status}</span></header>
    <p class="meta">Public node ${node} · ${hit} · Offset from ${actual.anchor} · Local minus public ${format(check.delta)}</p>
    <code>${esc(selector)}</code>
    <section>${box("Public Chrome",observed,check.attrs)}${box("Local browser",actual,check.attrs)}</section></article>`
}

export function mobilePage({instant,browser,summary:s,results}) {
  const stats = [["Touch targets reached",s.reachable],["Within 1 CSS pixel",s.geometry+" / "+s.checks],["Same element",s.matched+" / "+s.checks],["Same label value",s.names+" / "+s.checks]]
  const body = results.map(({key,site,title,view,capture,controls}) => {
    const part = view.endsWith("/") ? view.slice(0,-1) : view
    return `<details id="${esc(key)}">
    <summary>${mark(site)}<strong>${esc(title)} · ${esc(part)}</strong><span class="passed">${controls.length}</span></summary>
    <aside><p>${esc(capture.url)}</p>
    <p>${esc(capture.browser)} · ${esc(capture.device ?? "Touch viewport")} · ${esc(capture.at)} · ${capture.elements} elements</p>
    <code>DOM SHA-256 ${capture.outline}</code><code>Screen SHA-256 ${capture.screenshot}</code></aside>
    ${controls.map(comparison).join("")}</details>`
  }).join("")
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'sha256-${hash(css)}'; script-src 'sha256-${hash(script)}'">
    <title>Mobile controls · Vibestack</title><style>${css}</style></head>
    <body><header><div><div class="brandline"><b>V</b> Local simulations · 390 × 844 <time datetime="${instant}">${instant.slice(0,16).replace("T"," ")} UTC</time></div>
    <h1>Mobile controls</h1>
    <p>${s.pages} public page samples across ${s.sites} sites compared with ${esc(browser)}. A public overlay can cover a recorded control. Only the local targets were hit-tested.</p>
    <p>Boxes show x, y, width and height in CSS pixels. Flow positions exclude the 40 px simulation bar. Bottom-fixed controls use the full viewport. Each value must be within one pixel to count as a geometry match.</p>
    <p>Labels come from the captured DOM. Local examples use fictional names and actions. These samples do not establish whole-page equivalence. <a href="fidelity.html">Desktop comparisons</a></p>
    </div></header><main><dl class="metrics">${stats.map(([label,n])=>`<div><dt>${label}</dt><dd>${n}</dd></div>`).join("")}</dl>
    <div class="filters"><label>Search<input type="search" id="find" placeholder="Site, label or selector"></label>
    <label>Difference<select id="difference"><option value="">All comparisons</option>${Object.entries(differences).map(([k,v])=>`<option value="${k}">${v}</option>`).join("")}</select></label>
    <button type="button" id="reset">Clear</button></div><output aria-live="polite"></output>
    ${body}<footer>${s.parents} matching parent paths · ${s.typography} matching type measurements · ${s.attributes} matching sets of sampled attributes.
    <a href="touch.json">View measurement data</a></footer></main><script>${script}</script></body></html>`
}

export async function checkMobilePage(browser,html,counts) {
  const page = await browser.newPage()
  const errors = []
  try {
    page.on("request",req=>{ if (!req.url().startsWith("data:")) errors.push("External resource") })
    page.on("pageerror",err=>errors.push(err.message))
    await page.setOfflineMode(true)
    await page.setContent(html,{waitUntil:"load",timeout:90000})
    const count = () => page.$$eval("article:not([hidden])",list=>list.length)
    assert.equal(await count(),counts.checks)
    for (const [kind,metric] of [["tag","matched"],["name","names"],["style","typography"],["parents","parents"],["attrs","attributes"],["geometry","geometry"]]) {
      await page.select("#difference",kind)
      assert.equal(await count(),counts.checks-counts[metric])
    }
    await page.click("#reset")
    await page.type("#find","craigslist")
    assert.equal(await page.$$eval("details[open]",items=>items.map(el=>el.id).join(",")),"craigslist")
    await page.click("#reset")
    assert.equal(await count(),counts.checks)
    await page.evaluate(()=>document.querySelectorAll("details").forEach(el=>{el.open=true}))
    for (const width of [320,390,1440]) {
      await page.setViewport({width,height:844})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    }
    assert.deepEqual(errors,[])
  } finally {
    await page.close()
  }
}
