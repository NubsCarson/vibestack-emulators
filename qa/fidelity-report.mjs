// spec/index.md, "Story: Find and select"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { sites } from "../src/catalog.vibe"
import { esc } from "../src/ui.vibe"
import { comparePaths } from "./profile-dom.mjs"
import { hash, mark, openReport, style } from "./report-ui.mjs"

export function annotate(capture,node,actual) {
  const index = new Map(capture.records.map(entry => [entry.node,entry]))
  const path = []
  for (let n=node;n!==-1;) {
    const entry = index.get(n)
    assert.ok(entry && entry.par < n,"Missing or cyclic public path")
    const {tag,ordinal,attributes:{id,role}} = entry
    path.push({tag,ordinal,...id && {id},...role && {role}})
    n = entry.par
  }
  assert.ok(path.length && path[0].tag === index.get(node).tag)
  assert.ok(actual.path?.length && actual.path[0].tag === actual.tag)
  const attrs = index.get(node).attributes
  const different = Object.keys(attrs).filter(k => attrs[k] !== actual.attrs[k])
  const additional = Object.keys(actual.attrs).filter(k => !Object.hasOwn(attrs,k))
  const mismatch = path.findIndex(({tag},i) => tag !== actual.path[i]?.tag)
  const parentDepth = Math.max(0,(mismatch < 0 ? path.length : mismatch) - 1)
  const sameTags = mismatch < 0 && path.length === actual.path.length
  const sameOrdinals = sameTags && path.every(({ordinal},i) => ordinal === actual.path[i].ordinal)
  return {path,parentDepth,sameTags,sameOrdinals,different,additional}
}

export function structuralCounts(controls) {
  const sampled = controls.filter(c => c.archived)
  return {
    recorded:sampled.length,
    matchingParent:sampled.filter(c => c.archived.parentDepth > 0).length,
    matchingTagPath:sampled.filter(c => c.archived.sameTags).length,
    matchingSiblingPath:sampled.filter(c => c.archived.sameOrdinals).length,
    differingAttributes:sampled.filter(c => c.archived.different.length > 0).length
  }
}

function controlsFor(site) {
  return [...site.controls,...(site.documentation ?? []),...(site.expandedCalendar ?? []),...(site.inboxControls ?? []),...(site.sharedNavigation ?? [])]
}

function validate(data,profiles,paths) {
  const {counts,captures,report} = data
  assert.equal(data.version,1)
  assert.equal(new Date(data.instant).toISOString(),data.instant)
  assert.match(data.browser,/^\S+\/\d/)
  assert.deepEqual(data.errors,[])
  for (const n of Object.values(counts)) assert.ok(Number.isSafeInteger(n) && n>=0)
  assert.equal(counts.unexpectedMismatches,0)
  assert.deepEqual(data.structure,structuralCounts(report.flatMap(s=>s.controls)))
  assert.equal(counts.expandedCalendarChecks,report.flatMap(s=>s.expandedCalendar ?? []).length)
  assert.equal(counts.documentationChecks,report.flatMap(s=>s.documentation ?? []).length)
  assert.equal(counts.inboxChecks,report.flatMap(s=>s.inboxControls ?? []).length)
  assert.equal(counts.navigationChecks,report.flatMap(s=>s.sharedNavigation ?? []).length)
  for (const [id,capture,stage,total] of [["tiktok","tt-public","profile",15],["youtube","yt-search","results",4]]) {
    const item = report.find(site=>site.id === id)
    const original = item.controls.filter(c=>c.capture === capture && c.stage === "home")
    assert.equal(original.length,total)
    assert.deepEqual(item.sharedNavigation.map(c=>[c.node,c.selector,c.stage,c.archived.sameOrdinals]),
      original.map(c=>[c.node,c.selector,stage,true]))
  }
  assert.deepEqual(captures,profiles.captures)
  assert.deepEqual(report.filter(row => row.visibleProfile).map(row=>row.id),["x"])
  const sample = report.find(row=>row.id === "x").visibleProfile
  assert.deepEqual(sample,comparePaths(sample.checks.map(c=>c.actual)))
  assert.deepEqual([counts.profileChecks,counts.profileTags,counts.profilePositions,counts.profileAttributes],
    [sample.checks.length,sample.tags,sample.ordinal,sample.attributes])
  assert.deepEqual(Object.keys(captures).sort(),Object.keys(paths).sort())
  assert.equal(report.length,counts.sites)
  assert.deepEqual(report.map(s=>s.id).sort(),sites.map(s=>s.id).sort())
  const expected = new Map()
  for (const [id,items] of Object.entries(profiles.controls)) for (const c of items) {
    if (c.capture) expected.set(c.capture+"/"+c.node,{...c,id})
  }
  assert.equal(expected.size,counts.archivedNodes)
  assert.equal(counts.archivedNodes,data.structure.recorded)
  assert.equal(counts.controls,report.flatMap(s=>s.controls).length)
  assert.equal(counts.geometryOrTypeDifferences,report.flatMap(s=>s.controls).filter(c=>c.differences.length).length)
  for (const site of report) {
    assert.equal(site.wholePageParity,"unverified")
    assert.ok(site.controls.length)
    const selected = profiles.controls[site.id] ?? []
    const identify = c => [c.slot,c.stage,c.selector].join("\n")
    assert.deepEqual(site.controls.filter(c=>c.slot!=="search field").map(identify).sort(),selected.map(identify).sort(),site.id)
    for (const c of controlsFor(site)) {
      assert.deepEqual(c.failures,[])
      assert.ok([c.actual.count,c.actual.interaction.tested].every(n=>Number.isSafeInteger(n) && n>=0))
      assert.ok([c.actual.size,c.expected.size].every(pair=>!pair || (pair.length===2 && pair.every(n=>Number.isFinite(n) && n>0))))
      assert.ok(c.actual.count && c.actual.tag === c.actual.path[0].tag && c.actual.path.at(-1).tag === "html",c.slot)
      assert.deepEqual(c.actual.interaction.failed,[])
      if (c.adaptation) assert.deepEqual(c.adaptation.failures,[])
      if (!c.capture) {
        assert.ok(!c.archived)
        continue
      }
      assert.ok(Number.isSafeInteger(c.node))
      const key = c.capture+"/"+c.node
      const original = paths[c.capture]
      assert.equal(captures[c.capture].site,site.id)
      assert.equal(captures[c.capture].sha256,original.sha256)
      const retained = original.records.find(r=>r.node===c.node)
      assert.equal(retained.tag,c.actual.tag,key)
      assert.deepEqual(retained.size,c.expected.size,key)
      assert.deepEqual(c.archived,annotate(original,c.node,c.actual),key)
      if (site.controls.includes(c)) {
        const check = expected.get(key)
        assert.ok(check && check.id === site.id && check.selector === c.selector,key)
        expected.delete(key)
      }
    }
  }
  assert.equal(expected.size,0,"Missing public control")
}

function line(path) {
  return path?.toReversed().map(({tag,ordinal,id,role},i) =>
    tag + (id ? "#"+id : "") + (role ? "[role="+role+"]" : "") + (i ? "·"+(ordinal+1) : "")).join(" › ") ?? "No archived path"
}

const type = box => box?.map(v => String(Math.round(v*1000)/1000)).join(" × ") ?? "Unmeasured"
const code = s => `<code>${esc(s)}</code>`
const hint = (text,different=false) => `<span class="response${different ? " diff" : ""}">${esc(text)}</span>`
const extras = new Map([["gmail","Local inbox"],["gcal","Expanded calendar"],["cloudflare","Documentation page"],["tiktok","Creator navigation"],["youtube","Search results navigation"]])
function comparison(row,control,paths,captures,secondary) {
  const {slot,stage,selector,actual,archived,expected,capture,node,differences,adaptation} = control
  const target = paths[capture]?.records.find(item=>item.node === node)
  const source = captures[capture]
  const observed = target?.attributes ?? expected.attrs ?? {}
  const names = [...new Set([...Object.keys(observed),...Object.keys(actual.attrs)])].sort()
  const attributes = names.map(name=>{
    const field = Object.hasOwn(observed,name) ? observed[name] === actual.attrs[name] ? "same" : "changed" : "extra"
    const val = a => Object.hasOwn(a,name) ? code(JSON.stringify(a[name])) : "—"
    return `<div data-field="${field}">${code(name)}<div>${val(observed)}</div><div>${val(actual.attrs)}</div></div>`
  }).join("")
  const label = target?.label ?? expected.label
  const shown = label === undefined ? "" : `<p>${esc(label)}${label !== actual.label ? " → "+esc(actual.label ?? "Missing") : ""}</p>`
  const badge = archived ? hint(archived.sameTags ? "Same parent tags" : archived.parentDepth===0 ? "Different parent" : archived.parentDepth+" matching "+(archived.parentDepth===1?"ancestor":"ancestors"),!archived.sameTags) : hint("No archived path",true)
  const delta = archived?.different.length
  const flags = [differences.length && "dimensions",delta && "attributes",!archived && "unarchived",
    archived && !archived.sameTags && "tags",archived && !archived.sameOrdinals && "positions",
    adaptation && "adapted",secondary && "alternate"].filter(Boolean).join(" ")
  const rows = [
    ["Tag",expected.tag,actual.tag],["Width × height",type(expected.size),type(actual.size)],
    ["Font size",expected.fontSize,actual.fontSize],["Line height",expected.lineHeight,actual.lineHeight]
  ].filter(([,value])=>value!==undefined)
  const location = secondary ? extras.get(row.id) : stage
  const bound = actual.attrs["data-quint"]
  return `<details class="control" data-criteria="${flags}" data-stage="${esc(location)}">
    <summary><span><b>${esc(slot)}</b><small>${esc(location)} · &lt;${esc(actual.tag)}&gt;${bound?" · "+esc(bound):""}</small></span>
    <span class="meta">${badge}${delta ? hint(delta+(delta===1 ? " attribute differs" : " attributes differ"),true) : ""}${differences.length ? hint("Dimensions differ",true) : ""}${adaptation ? hint("Adapted",true) : ""}</span></summary>
    <div class="body">${code(selector)}${shown}
    <p class="meta">${actual.count} visible · ${actual.interaction.tested} ${esc(actual.interaction.method)} targets
      ${archived ? " · "+(archived.sameOrdinals ? "Same tag and sibling positions" : "Tag or sibling positions differ") : ""}</p>
    ${adaptation ? `<aside>${esc(adaptation.when)} · ${esc(adaptation.reason)}${code(adaptation.selector)}</aside>` : ""}
    <div class="pair"><div><b>Public reference</b>${code(line(archived?.path))}</div><div><b>Local page</b>${code(line(actual.path))}</div></div>
    <div class="measurements">${rows.map(([name,a,b])=>`<div data-field="${a!==b ? "changed" : "same"}"><b>${name}</b>${code(a)}${code(b)}</div>`).join("")}</div>
    ${names.length ? `<div class="attributes"><div><b>Attribute</b><b>Recorded</b><b>Local</b></div>${attributes}</div>` : ""}
    ${source ? `<p>${esc(capture)} · node ${node} · ${esc(source.at)} · ${esc(source.browser)} · ${type(source.viewport)}</p>${code(source.url)}${code("DOM SHA-256 "+source.sha256)}${code("Screen SHA-256 "+source.screen)}` : `<p>${esc(control.source ?? "Control observation")} · The original hierarchy was unavailable.</p>`}
    </div></details>`
}

function profileControls(evidence) {
  const {sample,checks} = evidence
  return checks.map(({name,selector,tags,ordinal,fields,expected,actual})=>{
    const flags = ["profile-dom",!tags && "tags",!ordinal && "positions",fields.length && "attributes"].filter(Boolean).join(" ")
    return `<details class="control" data-stage="profile" data-criteria="${flags}">
    <summary><span><b>${esc(name)}</b><small>profile · &lt;${esc(expected.path[0].tag)}&gt; · Chrome DOM sample</small></span>
    <span class="meta">${hint(ordinal ? "Same tags and positions" : tags ? "Different sibling positions" : "Different tags",!ordinal)}
      ${hint(fields.length ? "Attributes differ" : "Recorded attributes match",fields.length>0)}</span></summary>
    <div class="body">${code(selector)}
    <div class="pair"><div><b>Public reference</b>${code(line(expected.path))}</div><div><b>Local page</b>${code(line(actual.path))}</div></div>
    <div class="attributes"><div><b>Attribute</b><b>Recorded</b><b>Local</b></div>${Object.entries(expected.attributes).map(([k,v])=>
      `<div data-field="${fields.includes(k) ? "changed" : "same"}">${code(k)}<div>${code(v)}</div><div>${code(actual.attributes[k] ?? "Missing")}</div></div>`).join("")}</div>
    <p>${esc(sample.at)} · ${type(sample.viewport)} · ${sample.nodes} nodes in the public sample</p>
    <p>${esc(sample.method)}</p>${code(sample.url)}${code("Sample SHA-256 "+sample.sha256)}
    </div></details>`
  }).join("")
}

function section(row,paths,captures) {
  const controls = controlsFor(row)
  const title = sites.find(s=>s.id===row.id).title
  const extras = controls.length - row.controls.length
  const saved = row.controls.filter(c=>c.archived).length
  const dom = row.visibleProfile
  return `<details class="site" id="${esc(row.id)}"><summary>${mark(row.id)}<strong>${esc(title)}</strong>
    <span class="passed${saved || dom ? "" : " manual"}">${saved ? saved+" archived" : dom ? dom.checks.length+" DOM paths" : "No saved paths"}</span><span class="steps">${row.controls.length} checks${extras ? " + "+extras+" alternate" : ""}${dom ? " + "+dom.checks.length+" DOM" : ""}</span></summary>
    <div class="list">${controls.map((control,i)=>comparison(row,control,paths,captures,i>=row.controls.length)).join("")}${dom ? profileControls(dom) : ""}</div>
  </details>`
}

const css = style+`
header a{color:#afe4ce}
.control{margin:0;border:none;border-top:1px solid var(--line);border-radius:0}
.control summary{font-size:14px;border-radius:0;padding:11px 20px}
.control summary>span:first-child{flex:1}
.control summary .meta{gap:6px}
.control small{display:block;color:var(--muted)}
.control .body{border-top:1px solid var(--line);padding:16px 20px 22px;overflow-wrap:anywhere}
.control .body>code{line-height:1.55}
.control .body>p{margin:10px 0;font-size:14px}
.control .response{font-size:12px}
.control .diff,.passed.manual,aside,[data-field=changed]{background:#fff1da;color:#733800}
aside{border-radius:8px;margin:12px 0;padding:10px}
aside code{margin-top:8px}
.site[open] .control:not([open]) summary:after{transform:rotate(45deg);margin:0 3px 4px 6px}
.control summary:after,.site>summary:after{flex:none}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin:12px 0}
.pair>div{border:1px solid var(--line);background:var(--paper);padding:12px;border-radius:10px}
.pair code{margin-top:6px;line-height:1.5}
.attributes,.measurements{font-size:13px;margin:12px auto;border-radius:8px;border:1px solid var(--line);overflow:hidden}
.attributes>div,.measurements>div{display:grid;grid-template-columns:minmax(90px,1fr) repeat(2,minmax(0,2fr));gap:12px;padding:7px 12px;border-bottom:1px solid var(--line)}
.attributes>div:last-child,.measurements>div:last-child{border-bottom:none}
.attributes>div:first-child{background:var(--paper)}
.attributes code,.measurements code{line-height:1.4}
[data-field=extra] code{color:var(--muted)}
.explain{font-size:14px;color:var(--muted);max-width:90ch}
.site>.list>.control:last-child,.site>.list>.control:last-child>summary{border-radius:0 0 12px 12px}
@media(max-width:730px){
 .filters label{grid-column:1/-1}
 .site>summary .steps{display:none}
 .pair{grid-template-columns:minmax(0,1fr);gap:8px}
 .control .body{padding:12px}
 .control summary{display:grid;grid-template-columns:1fr 14px;gap:4px 8px;padding:10px 12px}
 .control summary .meta{grid-area:2 / 1 / 3 / 3}
 .control summary:after{grid-column:2;grid-row:1}
 .control summary>span:first-child{overflow-wrap:anywhere}
 .attributes>div,.measurements>div{grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 10px;padding:8px}
 .attributes>div>:first-child,.measurements>div>:first-child{grid-column:1/-1;font-weight:650}
 .attributes>div:first-child>b:first-child{display:none}
 .metrics div{min-width:0}
}
`

const interaction = `
const by = id => document.getElementById(id)
const sites = [...document.querySelectorAll(".site")].map(section=>({
  section, title:section.querySelector("strong").textContent.toLowerCase(),
  rows:[...section.querySelectorAll(".control")].map(detail=>[detail,detail.textContent.toLowerCase()])
}))
const query = by("find")
const stage = by("stage")
const issue = by("issue")
const expand = by("expand")
function toggleLabel(){
  const collapsed = sites.some(s=>!s.section.hidden && !s.section.open)
  expand.textContent = collapsed ? "Expand sites" : "Collapse sites"
}
function display(){
  const term = query.value.trim().toLowerCase()
  const filtered = Boolean(term || issue.value || stage.value)
  let n=0, sections=0
  for (const {section,title,rows} of sites) {
    let visible=0
    for (const [detail,haystack] of rows) {
      const matched = (!issue.value || detail.dataset.criteria.split(" ").includes(issue.value))
        && (!stage.value || detail.dataset.stage === stage.value)
        && (!term || title.includes(term) || haystack.includes(term))
      detail.hidden = !matched
      if(matched) visible++
    }
    section.hidden = !visible
    section.open = filtered && visible > 0
    n+=visible
    if(visible) sections++
  }
  by("total").textContent = n+(n===1?" comparison across ":" comparisons across ")+sections+(sections===1?" site":" sites")
  expand.disabled = !sections
  toggleLabel()
}
for(const {section} of sites) section.addEventListener("toggle",toggleLabel)
query.addEventListener("input",display)
for(const select of [issue,stage]) select.addEventListener("change",display)
by("reset").addEventListener("click",()=>{
  query.value = issue.value = stage.value = ""
  for(const {rows} of sites) for(const [detail] of rows) detail.open=false
  display()
  query.focus()
})
expand.addEventListener("click",()=>{
  const open=sites.some(s=>!s.section.hidden && !s.section.open)
  for(const {section} of sites) if(!section.hidden) section.open=open
  toggleLabel()
})
document.querySelector(".filters").hidden=false
display()
${openReport}
`

export function renderComparisons(source,profiles,paths) {
  const data = JSON.parse(source.toString("utf8"))
  validate(data,profiles,paths)
  const {report,instant,counts,structure} = data
  const measures = [["Controls checked",counts.controls],["Archived paths",structure.recorded],
    ["Same parent tag",structure.matchingParent],["Attribute differences",structure.differingAttributes]]
  const filters = [["attributes","Recorded attributes differ"],["tags","Parent tags differ"],
    ["positions","Tags or sibling positions differ"],["dimensions","Dimensions or type differ"],
    ["adapted","Adapted selector"],["unarchived","No saved path"],["alternate","Alternate layouts"],["profile-dom","Chrome profile sample"]]
  const views = [...new Set([...report.flatMap(site=>site.controls.map(c=>c.stage)),...extras.values()])].sort()
  const digest = createHash("sha256").update(source).digest("hex")
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'sha256-${hash(css)}'; script-src 'sha256-${hash(interaction)}'; base-uri 'none'; form-action 'none'">
<title>Public DOM comparisons · Vibestack</title><style>${css}</style></head>
<body><header><div>
<div class="brandline"><b>V</b> Vibestack · Local simulations <time datetime="${instant}">${instant.slice(0,16).replace("T"," ")} UTC</time></div>
<h1>Public DOM comparisons</h1>
<p><a href="touch.html">Open the 390 × 844 mobile comparisons</a></p>
<p>${report.length} local sites in ${esc(data.browser)} passed the selected control checks. Expand a control to see the recorded attributes and the local result. Whole pages and private screens remain unverified.</p>
</div></header><main>
<dl class="metrics">${measures.map(([name,n])=>`<div><dt>${name}</dt><dd>${n}</dd></div>`).join("")}</dl>
<p class="explain">Each archived path starts at the document root. Numbers after each tag show its position among siblings, starting at 1. A matching parent tag counts the immediate parent only. ${structure.matchingTagPath} paths match every tag, and ${structure.matchingSiblingPath} also match every recorded position.</p>
<p class="explain">Amber marks differences from the recorded public page. These include labels for local people and items. Additional attributes support local actions. The ${counts.expandedCalendarChecks+counts.documentationChecks+counts.inboxChecks+counts.navigationChecks} additional calendar, inbox, documentation and navigation checks appear separately from the totals.</p>
<p class="explain">A separate public X profile sample covers ${counts.profileChecks} controls. Of these, ${counts.profileTags} match every tag, ${counts.profilePositions} also match sibling positions and ${counts.profileAttributes} match the measured attributes. This sample records DOM structure only. Some controls also appear in the main checks.</p>
<div hidden class="filters">
  <label>Find a control<input type="search" id="find" placeholder="Site, label, attribute or selector" autocomplete="off"></label>
  <label>View<select id="stage"><option value="">All views</option>${views.map(view=>`<option>${esc(view)}</option>`).join("")}</select></label>
  <label>Comparison<select id="issue"><option value="">All comparisons</option>${filters.map(([key,label])=>`<option value="${key}">${label}</option>`).join("")}</select></label>
  <button type="button" id="reset">Clear filters</button><button type="button" id="expand">Expand sites</button>
</div>
<output id="total"></output>
${report.map(row=>section(row,paths,data.captures)).join("")}
<footer>Source · fidelity.json · SHA-256 ${code(digest)}</footer>
</main><script>${interaction}</script></body></html>`
}

export async function verifyComparisonPage(browser,html,counts) {
  const page = await browser.newPage()
  const errors = []
  try {
    page.on("pageerror",error=>errors.push(error.message))
    page.on("request",request=>{
      if(!request.url().startsWith("data:")) errors.push("External request")
    })
    await page.setOfflineMode(true)
    await page.setViewport({width:1440,height:900})
    await page.setContent(html,{waitUntil:"load",timeout:90000})
    const alternate = counts.documentationChecks+counts.expandedCalendarChecks+counts.inboxChecks+counts.navigationChecks
    const multiple = counts.controls+alternate+counts.profileChecks
    const visible = ".site:not([hidden]) .control:not([hidden])"
    const count = () => page.evaluate(selector=>document.querySelectorAll(selector).length,visible)
    assert.equal(await count(),multiple)
    assert.equal(await page.evaluate(()=>[...document.images].every(img=>img.naturalWidth>0)),true)
    await page.click("#expand")
    assert.equal(await page.evaluate(()=>document.querySelectorAll(".site[open]").length),counts.sites)
    await page.select("#issue","alternate")
    assert.equal(await count(),alternate)
    await page.select("#issue","profile-dom")
    assert.equal(await count(),counts.profileChecks)
    await page.focus(visible+" > summary")
    await page.keyboard.press("Enter")
    assert.equal(await page.$eval(visible+"[open] .body",node=>node.textContent.includes("https://x.com/NASA")),true)
    for (const width of [1440,390,320]) {
      await page.setViewport({width,height:900})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    }
    await page.select("#issue","adapted")
    assert.equal(await count(),counts.documentedAdaptations)
    await page.focus(visible+" > summary")
    await page.keyboard.press("Enter")
    assert.equal(await page.$eval(visible+"[open] aside",aside=>aside.textContent.includes("nonempty query")),true)
    for (const width of [1440,390,320]) {
      await page.setViewport({width,height:900})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    }
    await page.click("#reset")
    await page.type("#find","TRButton-Root")
    assert.ok(await count() > 0 && await count() < multiple)
    await page.select("#stage","profile")
    assert.equal(await count(),0)
    await page.click("#reset")
    assert.equal(await count(),multiple)
    assert.deepEqual(errors,[])
  } finally {
    await page.close()
  }
}
