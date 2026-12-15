import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { sites } from "../src/catalog.vibe"
import { hash, mark, openReport, style } from "./report-ui.mjs"
import { esc } from "../src/ui.vibe"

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
${openReport}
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

if (import.meta.main) {
  const html = report(readFileSync(new URL("../dist/browser.json",import.meta.url)))
  writeFileSync(new URL("../dist/browser.html",import.meta.url),html+"\n")
  process.stdout.write("Browser journeys verified · dist/browser.html\n")
}
