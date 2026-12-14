// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
import assert from "node:assert/strict"
import { readFileSync, mkdirSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import puppeteer from "puppeteer-core"
import { startTwins } from "../src/server.ts"

const read = name => JSON.parse(readFileSync(new URL("../research/" + name + ".json",import.meta.url),"utf8"))
const observations = read("observations")
const profiles = read("profiles")
const sources = read("public-surfaces").sites
const root = resolve(import.meta.dirname,"../dist")
const original = new Map(observations.map(row => [row.id,row]))
const report = []
const issues = []
function fieldCheck(item) {
  const measured = item.field
  if (!measured) return
  const observed = profiles.fields[item.id]
  const attrs = {...measured.attrs,...observed?.attrs}
  const ancestors = [...measured.ancestors]
  if (observed?.ancestor) ancestors[observed.ancestor.index] = observed.ancestor.attrs
  return {...measured,attrs,ancestors,source:observed ? "Chrome profile + anonymous" : "anonymous"}
}
function fieldContract(id) {
  const item = original.get(id)
  return fieldCheck(item) ?? profiles.fields[id]
}
async function measure(page,selector,levels) {
  return page.evaluate(({selector,levels}) => {
    const nodes = [...document.querySelectorAll(selector)].filter(el => {
      const {width,height} = el.getBoundingClientRect()
      return width > 0 && height > 0 && getComputedStyle(el).visibility !== "hidden"
    })
    const el = nodes[0]
    if (!el) return {count:0}
    function element(node) {
      const attrs = Object.fromEntries([...node.attributes].filter(a =>
        !["value","action","href","src","style"].includes(a.name)).map(a => [a.name,a.value]))
      return {tag:node.localName,attrs}
    }
    const ancestors = []
    let next = el.parentElement
    for (let n=0;n<levels && next;n++,next=next.parentElement) ancestors.push(element(next))
    const box = el.getBoundingClientRect()
    const css = getComputedStyle(el)
    return {count:nodes.length,...element(el),ancestors,
      label:el.getAttribute("aria-label") || el.innerText?.trim() || el.getAttribute("placeholder"),
      size:[box.width,box.height],fontSize:css.fontSize,lineHeight:css.lineHeight}
  },{selector,levels})
}
function compare(row,slot,actual,reference) {
  const failures = []
  const differences = []
  function expect(field,original,local) {
    if (original !== local) failures.push({field,expected:original,actual:local ?? null})
  }
  if (reference.many) {
    if (!actual.count) failures.push({field:"count",expected:"positive",actual:actual.count})
  } else expect("count",1,actual.count)
  if (reference.tag) expect("tag",reference.tag,actual.tag)
  if (reference.label) expect("label",reference.label,actual.label)
  for (const [attr,value] of Object.entries(reference.attrs ?? {})) expect(attr,value,actual.attrs?.[attr])
  for (const [i,fields] of (reference.ancestors ?? []).entries()) {
    const here = actual.ancestors?.[i]
    expect("parent " + i,"div",here?.tag)
    for (const [attr,value] of Object.entries(fields)) expect("parent " + i + " " + attr,value,here?.attrs?.[attr])
  }
  for (const key of ["size","fontSize","lineHeight"]) {
    if (reference[key] && JSON.stringify(reference[key]) !== JSON.stringify(actual[key])) {
      differences.push({field:key,observed:reference[key],local:actual[key]})
    }
  }
  const extras = Object.keys(actual.attrs ?? {}).filter(key => !Object.hasOwn(reference.attrs ?? {},key))
  row.controls.push({slot,source:reference.source,failures,differences,extraAttributes:extras,actual})
  if (failures.length) issues.push({site:row.id,slot,failures})
}

async function inspect(page,site,origin) {
  const {id} = site
  const ref = original.get(id)
  const row = {id,url:sources.find(s => s.id === id).publicPage ?? ref.url,
    anonymousPage:ref.status,anonymousControls:ref.controls ?? null,controls:[],wholePageParity:"unverified"}
  report.push(row)
  const route = "?run=markup"
  const action = async data => {
    const result = await fetch(origin + site.apiPath + "/actions" + route,{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)
    })
    assert.equal(result.status,200,id + " " + data.action)
    return result.json()
  }
  const show = async () => {
    const response = await page.goto(origin + site.path + route,{waitUntil:"load"})
    assert.equal(response.status(),200)
    assert.equal(await page.$("input[type=password],input[autocomplete=one-time-code]"),null)
    assert.equal(await page.$eval(".bar strong",node => node.innerText),"Local simulation")
  }
  const checks = async stage => {
    for (const anchor of profiles.controls[id] ?? []) {
      if (anchor.stage !== stage) continue
      const original = await measure(page,anchor.selector,0)
      if (!anchor.adapter) {
        compare(row,anchor.slot,original,anchor)
        continue
      }
      assert.equal(id,"taskrabbit")
      assert.equal(anchor.slot,"search submit")
      assert.equal(original.count,0)
      const adapted = await measure(page,anchor.adapter.selector,0)
      compare(row,anchor.slot,adapted,{...anchor,attrs:{type:"submit"}})
      row.controls.at(-1).adaptation = {publicSelector:anchor.selector,publicMatch:false,...anchor.adapter}
    }
  }
  await action({action:"signIn"})
  const state = await action({action:"verify",approved:true})
  await show()
  await checks("home")
  const measured = fieldContract(id)
  if (measured) {
    if (id === "wikipedia") {
      await action({action:"search",q:"solar"})
      await show()
    }
    const selector = 'form[role="search"] ' + measured.tag + ':not([type="hidden"]):not([type="submit"])'
    const actual = await measure(page,selector,measured.ancestors.length)
    compare(row,"search field",actual,measured)
    await checks("search")
  }
  for (const [stage,actionName] of [["item","selectItem"],["profile","profile"]]) {
    if (!profiles.controls[id]?.some(c => c.stage === stage)) continue
    await action({action:actionName,item:state.results[0].id})
    await show()
    await checks(stage)
  }
  await action({action:"reset"})
  process.stdout.write(id + " · " + row.controls.length + " public control checks · whole page unverified\n")
}

const server = await startTwins({port:0})
let browser
try {
  const {sites} = await (await fetch(server.origin + "/api/catalog")).json()
  assert.equal(sites.length,17)
  assert.deepEqual(sites.map(s => s.id).sort(),[...original.keys()].sort())
  assert.deepEqual(sites.map(s => s.id).sort(),sources.map(s => s.id).sort())
  for (const name of [...Object.keys(profiles.fields),...Object.keys(profiles.controls)]) assert.ok(original.has(name))
  browser = await puppeteer.launch({...(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:"chrome"}),timeout:150000,protocolTimeout:120000})
  const page = await browser.newPage()
  await page.setViewport({width:1440,height:900,deviceScaleFactor:1})
  page.setDefaultTimeout(90000)
  const errors = []
  page.on("pageerror",err => errors.push(err.message))
  await page.setRequestInterception(true)
  page.on("request",req => {
    if (new URL(req.url()).origin === server.origin || req.url().startsWith("data:image/svg+xml")) return req.continue()
    errors.push("Unexpected network activity")
    return req.abort()
  })
  for (const site of sites) await inspect(page,site,server.origin)
  const controls = report.flatMap(row => row.controls)
  const counts = {sites:report.length,sitesWithChecks:report.filter(r => r.controls.length).length,fields:controls.filter(c => c.slot === "search field").length,
    controls:controls.length,documentedAdaptations:controls.filter(c => c.adaptation).length,unexpectedMismatches:issues.length,geometryOrTypeDifferences:controls.filter(c => c.differences.length).length}
  mkdirSync(root,{recursive:true})
  writeFileSync(resolve(root,"fidelity.json"),JSON.stringify({version:1,browser:await browser.version(),counts,report,errors},null,2)+"\n")
  process.stdout.write(JSON.stringify(counts)+"\n")
  assert.deepEqual(errors,[])
  assert.deepEqual(issues,[])
  assert.equal(counts.documentedAdaptations,1)
  assert.ok(counts.fields >= 9 && counts.sitesWithChecks >= 13 && counts.controls >= 53)
  assert.equal(controls.length,counts.fields + Object.values(profiles.controls).flat().length)
} finally {
  await browser?.close()
  await server.close()
}
