import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { sites } from "../src/catalog.ts"
import { directoryMark, publicMark } from "../src/marks.ts"
import { esc } from "../src/ui.ts"

const controls = new Map(readFileSync(new URL("../src/buttons.html",import.meta.url),"utf8").trim().split(/\r?\n/)
  .map(markup => [/data-quint="([^"]+)"/.exec(markup)[1], /data-story='([^']+)'/.exec(markup)[1]]))
const stories = [...new Set(controls.values())]
const label = story => story.slice(story.indexOf("Story: ") + 7,-1)
const digest = data => createHash("sha256").update(data).digest("hex")

export function journeys(results) {
  assert.equal(results.success,true,"Browser tests must have passed")
  const tests = results.testResults.flatMap(file => file.assertionResults)
  assert.equal(tests.length,results.numTotalTests)
  assert.equal(tests.length,results.numPassedTests)
  assert.ok(tests.every(test=>test.status === "passed"),"Skipped browser checks")
  const runs = tests.flatMap(t => t.meta?.website ? [t.meta.website] : [])
  assert.deepEqual(runs.map(r=>r.id).sort(),sites.map(s=>s.id).sort(),"Missing or duplicate site")
  return sites.map(({id,title,actions})=>{
    const run = runs.find(r=>r.id === id)
    assert.match(run.browser,/^\S+\/\d/)
    assert.deepEqual(run.actions.toSorted(),actions.toSorted(),id)
    assert.deepEqual(run.covered,actions.toSorted(),id)
    const accepted = new Set()
    for (const step of run.steps) {
      assert.ok(actions.includes(step.action),id+" unexpected action")
      assert.ok([200,403,409].includes(step.status) || (step.status===400 && step.action==="review"),id+" unexpected response")
      assert.ok(["A","BUTTON","DIV","INPUT"].includes(step.tag),id+" unexpected control")
      assert.equal(step.quint,controls.has(step.action) ? step.action : "participate")
      assert.equal(step.story,controls.get(step.quint))
      assert.match(step.control,/\S/)
      assert.match(step.phase,/^(guest|challenge|active)$/)
      assert.match(step.view,/\S/)
      if (step.status === 200) accepted.add(step.action)
    }
    assert.deepEqual([...accepted].sort(),actions.toSorted(),id+" missing successful action")
    assert.ok(run.steps.some(s=>s.action==="verify" && s.status===409 && s.phase==="challenge"),id+" missing refusal")
    assert.equal(run.steps.at(-1).action,"reset")
    assert.equal(run.steps.at(-1).phase,"guest")
    return {id,title,actions,browser:run.browser,steps:run.steps}
  })
}

function mark(id) {
  return directoryMark(id).replace(/src="(\/marks\/[^"]+)"/,(_,path)=>{
    const {type,body} = publicMark(path)
    return `src="data:${type};base64,${body.toString("base64")}"`
  })
}

function card({id,title,actions,steps}) {
  const rows = steps.map(({tag,control,action,quint,story,status,phase,view},index) =>
    `<tr data-result="${status===200?"accepted":"refused"}" data-story="${stories.indexOf(story)}">
      <td>${index+1}</td><td><b>${esc(control)}</b><code>&lt;${tag.toLowerCase()}&gt;</code></td>
      <td><code>${esc(action)}</code></td>
      <td><span class="response">${status} · ${status===200?"Accepted":"Refused"}</span></td>
      <td>${esc(phase)}<span> / </span>${esc(view)}</td>
      <td>${esc(label(story))}<code>${esc(quint)}</code></td></tr>`).join("")
  return `<details id="${esc(id)}"><summary>${mark(id)}<strong>${esc(title)}</strong>
    <span class="passed">${actions.length} / ${actions.length} actions</span>
    <span class="steps">${steps.length} steps</span></summary>
    <div class="grid" tabindex="0" role="region" aria-label="${esc(title)} steps">
      <table><thead><tr>${["#","Control","Action","Response","State","Story and transition"].map(h=>"<th scope=col>"+h+"</th>").join("")}</tr></thead>
        <tbody>${rows}</tbody></table></div></details>`
}

const style = `
:root{color-scheme:light;--paper:#f7f9fb;--line:#dce4eb;--ink:#11273b;--muted:#53677b;--pine:#07654f}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.5 system-ui,sans-serif}
header{background:#102438;color:#fff;padding:18px 0 36px}
header div,main{width:min(1100px,91vw);margin:auto}
.brandline,summary,.meta,.filters,footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.brandline{color:#baf2d7;font-weight:650;font-size:14px}
.brandline b{display:grid;place-items:center;color:var(--ink);background:#afe4ce;border-radius:7px;width:27px;height:27px}
time{font:12px ui-monospace,monospace;color:#c4d0dd;margin-left:auto}
h1{margin:26px 0 4px;font-size:clamp(26px,4vw,40px);line-height:1.22;letter-spacing:-.04em}
header p{color:#c4d0dd;margin:10px 0;max-width:76ch}
.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:-18px 0 20px}
.metrics div,details{border:1px solid var(--line);border-radius:12px;background:white}
.metrics div{display:flex;flex-direction:column-reverse;align-items:flex-start;padding:17px}
dt,.meta,.steps,td span,footer{font-size:13px;color:var(--muted)}
dd{margin:0;font-size:26px;line-height:1.2;font-weight:700;font-variant-numeric:tabular-nums}
.filters{align-items:flex-end;margin:20px 0 12px}
.filters label{display:grid;gap:4px;font-size:13px;font-weight:600;min-width:0}
.filters label:first-child{flex:1 1 280px}
input,select,button{color:inherit;background:white;border:1px solid #a6b6c6;min-height:40px;font:500 14px system-ui;border-radius:8px;padding:8px 12px;min-width:0;max-width:100%}
button,select,summary{cursor:pointer}
button:hover,summary:hover{background:#f2faf8}
:focus-visible{outline:3px solid #248290;outline-offset:2px}
output{font-size:14px;color:var(--muted);display:block;margin:12px 0}
details{margin-bottom:10px}
summary{padding:13px 16px;border-radius:11px;list-style:none;flex-wrap:nowrap}
summary::-webkit-details-marker{display:none}
summary:after{content:"";width:8px;height:8px;border:solid #65798b;border-width:0 2px 2px 0;transform:rotate(45deg);margin:0 3px 4px 6px}
details[open] summary:after{transform:rotate(225deg);margin:4px 3px 0 6px}
strong{margin-right:auto;font-size:16px}
.brand{display:grid;place-items:center;width:30px;height:30px;object-fit:contain;flex:none}
.clip-symbol svg{width:24px}
.passed,.response{border-radius:6px;font-size:13px;background:#e5f6ee;color:var(--pine);padding:4px 8px;font-weight:600;white-space:nowrap}
.steps{min-width:68px;text-align:right;font-variant-numeric:tabular-nums}
.grid{overflow:auto;border-radius:0 0 11px 11px;max-height:65vh}
table{border-collapse:separate;border-spacing:0;width:100%;font-size:14px}
th,td{text-align:left;padding:11px 14px;vertical-align:middle;border-top:1px solid var(--line)}
td:first-child{color:var(--muted);font-variant-numeric:tabular-nums}
th{position:sticky;top:0;background:#f2f6fa;font-size:12px;color:var(--muted);white-space:nowrap}
td b{display:block;overflow-wrap:anywhere;min-width:120px}
code{color:#385977;font:13px ui-monospace,SFMono-Regular,monospace;display:block}
td:last-child{min-width:165px}
[data-result=refused] .response{background:#fff2df;color:#8a4504}
[hidden]{display:none}
footer{margin:24px 0 40px;overflow-wrap:anywhere}
footer code{font-size:12px;min-width:0}
@media(max-width:700px){
.metrics{grid-template-columns:repeat(2,1fr);gap:8px}
.metrics div{padding:10px 14px}
dd{font-size:22px}
.filters{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.filters label:first-child,.filters button{grid-column:1/-1}
input,select{font-size:16px;width:100%}
summary{padding:12px 9px;gap:7px}
.steps{display:none}.passed{font-size:12px}
time{display:block;margin:0;width:100%}
}
@media print{header{background:white;color:black}header p,time{color:#334}.metrics{margin:0}.filters,button,output{display:none}.grid{max-height:none;overflow:visible}th,td{padding:5px}th{position:static}}
`

const filters = `
const query = document.getElementById("query")
const story = document.getElementById("story")
const statusFilter = document.getElementById("status-filter")
const sections = [...document.querySelectorAll("details")]
const toggle = document.getElementById("expand")
const visible = () => sections.filter(el=>!el.hidden)
const sync = () => {
  toggle.disabled = !visible().length
  toggle.textContent = visible().some(el=>!el.open) || toggle.disabled ? "Expand all" : "Collapse all"
}
const entries = sections.map(section=>({
  section, title:section.querySelector("strong").textContent.toLowerCase(),rows:[...section.querySelectorAll("tbody tr")].map(row=>[row,row.textContent.toLowerCase()])
}))
function display() {
  const term = query.value.trim().toLowerCase()
  const filtering = !!(term || story.value || statusFilter.value)
  let total = 0
  for(const {section,title,rows} of entries){
    const full = title.includes(term) || section.id.includes(term)
    let matched = 0
    for(const [row,content] of rows) {
      row.hidden = (!full && !content.includes(term)) ||
        (!!story.value && row.dataset.story!==story.value) ||
        (!!statusFilter.value && row.dataset.result!==statusFilter.value)
      if (!row.hidden) matched++
    }
    total+=matched
    section.hidden=!matched
    section.open=filtering && !!matched
    section.querySelector(".steps").textContent = (filtering ? matched+" / " : "")+rows.length+" steps"
  }
  document.getElementById("count").textContent = total ? visible().length+" of "+sections.length+" sites · "+total+" matching steps" : "No matching steps. Try another name or clear the filters."
  sync()
}
for(const field of [query,story,statusFilter]) field.addEventListener("input",display)
document.getElementById("clear").addEventListener("click",()=>{
  query.value=story.value=statusFilter.value=""
  display()
  query.focus()
})
for(const el of sections) el.addEventListener("toggle",sync)
toggle.addEventListener("click",()=>{
  const open=visible().some(el=>!el.open)
  for(const el of visible()) el.open=open
  sync()
})
document.querySelector(".filters").hidden=false
display()
`

export function report(buffer) {
  const results = JSON.parse(buffer.toString("utf8"))
  const sites = journeys(results)
  const steps = sites.flatMap(s=>s.steps)
  const actions = sites.reduce((n,s)=>n+s.actions.length,0)
  const refusals = steps.filter(s=>s.status!==200).length
  const when = new Date(results.startTime).toISOString()
  const versions = [...new Set(sites.map(s=>s.browser))].map(esc).join(", ")
  const counts = [["Sites",sites.length],["Site and action pairs",actions],["Recorded steps",steps.length],["Expected refusals",refusals]]
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'sha256-${hash(style)}'; script-src 'sha256-${hash(filters)}'; base-uri 'none'; form-action 'none'">
<title>Browser journeys · Vibestack</title><style>${style}</style></head>
<body><header><div>
<div class="brandline"><b>V</b> Vibestack · Local simulations <time datetime="${when}">${when.slice(0,16).replace("T"," ")} UTC</time></div>
<h1>Browser journeys</h1>
<p>${results.numPassedTests} tests passed in ${versions}. Each advertised action succeeded at least once.
Expected refusals include a denied two-step prompt. These checks cover the local sites. They do not establish equivalence to production.</p>
</div></header>
<main><dl class="metrics">${counts.map(([name,n])=>`<div><dt>${name}</dt><dd>${n}</dd></div>`).join("")}</dl>
<div class="filters" hidden><label>Find a step<input type="search" id="query" placeholder="Site, action or control label" autocomplete="off"></label>
<label>Story<select id="story"><option value="">All stories</option>${stories.map((s,i)=>`<option value="${i}">${esc(label(s))}</option>`).join("")}</select></label>
<label>Response<select id="status-filter"><option value="">All responses</option><option value="accepted">Accepted</option><option value="refused">Refused</option></select></label>
<button id="clear" type="button">Clear filters</button><button id="expand" type="button">Expand all</button></div>
<output id="count"></output>
${sites.map(card).join("")}
<footer>Source · browser.json · SHA-256 <code>${digest(buffer)}</code></footer></main>
<script>${filters}</script></body></html>`
}

function hash(text) {
  return createHash("sha256").update(text).digest("base64")
}

if (import.meta.main) {
  const html = report(readFileSync(new URL("../dist/browser.json",import.meta.url)))
  writeFileSync(new URL("../dist/browser.html",import.meta.url),html+"\n")
  process.stdout.write("Browser journeys verified · dist/browser.html\n")
}
