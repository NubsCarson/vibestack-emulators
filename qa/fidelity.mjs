// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
import assert from "node:assert/strict"
import { readFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import puppeteer from "puppeteer-core"
import { closeBrowser } from "./close-browser.ts"
import { startTwins } from "../src/server.vibe"
import { inspectProfile } from "./profile-dom.mjs"
import { checkTouch } from "./touch.mjs"
import { checkMobilePage, mobilePage } from "./touch-report.mjs"
import { annotate, renderComparisons, structuralCounts, verifyComparisonPage } from "./fidelity-report.mjs"

const read = name => JSON.parse(readFileSync(new URL("../research/" + name + ".json",import.meta.url),"utf8"))
const observations = read("observations")
const profiles = read("profiles")
const sources = read("public-surfaces").sites
const root = resolve(import.meta.dirname,"../dist")
const paths = read("control-paths")
const instant = new Date().toISOString()
for (const file of ["fidelity.html","touch.html","touch.json"]) rmSync(resolve(root,file),{force:true})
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
async function measure(page,selector,levels,keyboardOnly = false,hosts = []) {
  return page.evaluate(({selector,levels,keyboardOnly,hosts}) => {
    let scope = document
    for (const tag of hosts) {
      scope = scope.querySelector(tag)?.shadowRoot
      if (!scope) throw new Error("Expected an open shadow root on "+tag)
    }
    const nodes = [...scope.querySelectorAll(selector)].filter(el => {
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
    const path = []
    for (let node=el;node;) {
      const parent = node.parentNode
      const ordinal = parent?.children ? Array.prototype.indexOf.call(parent.children,node) : 0
      path.push({tag:node.localName,ordinal,...node.id && {id:node.id},...node.hasAttribute("role") && {role:node.getAttribute("role")}})
      if (parent instanceof ShadowRoot) {
        path.push({tag:"#open-shadow-root",ordinal:parent.host.children.length})
        node = parent.host
      } else node = node.parentElement
    }
    const box = el.getBoundingClientRect()
    const css = getComputedStyle(el)
    const targets = nodes.filter(node => node.matches('button,input,select,textarea,a[href],[role=button],[role=link],[role=tab],[role=menuitem]'))
    const failed = []
    const positions = new Map()
    for (const [index,node] of targets.entries()) {
      if (node.matches(":disabled,[aria-disabled=true]") || node.closest("[inert]")) {
        failed.push({index,reason:"inactive"})
        continue
      }
      if (keyboardOnly) {
        node.focus({preventScroll:true})
        if (node.tabIndex < 0 || document.activeElement !== node) failed.push({index,reason:"focus"})
        node.blur()
        continue
      }
      for (let parent=node.parentElement;parent;parent=parent.parentElement) {
        if (!positions.has(parent) && (parent.scrollWidth > parent.clientWidth || parent.scrollHeight > parent.clientHeight))
          positions.set(parent,[parent.scrollLeft,parent.scrollTop])
      }
      node.scrollIntoView({behavior:"instant",block:"center",inline:"center"})
      const {x,y,width,height} = node.getBoundingClientRect()
      let target = document.elementFromPoint(x + width/2,y + height/2)
      for (let i=0;i<hosts.length && target?.shadowRoot;i++)
        target = target.shadowRoot.elementFromPoint(x + width/2,y + height/2)
      if (!node.contains(target)) failed.push({index,reason:"covered",hit:target?.localName,id:target?.id})
    }
    for (const [parent,[left,top]] of positions) parent.scrollTo({behavior:"instant",left,top})
    return {count:nodes.length,...element(el),ancestors,path,interaction:{method:keyboardOnly ? "keyboard" : "pointer",tested:targets.length,failed},controlText:el.localName === "button" ? el.innerText.trim() : undefined,
      label:el.getAttribute("aria-label") || el.innerText?.trim() || el.getAttribute("placeholder"),
      size:[box.width,box.height],fontSize:css.fontSize,lineHeight:css.lineHeight}
  },{selector,levels,keyboardOnly,hosts})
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
  if (actual.interaction?.failed.length) failures.push({field:actual.interaction.method,blocked:actual.interaction.failed})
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
  const {capture,node,stage,selector,tag,attrs,label,size,fontSize,lineHeight} = reference
  const expected = {tag,attrs,label,size,fontSize,lineHeight}
  const archived = capture && actual.count ? annotate(paths[capture],node,actual) : undefined
  row.controls.push({slot,source:reference.source,capture,node,stage,selector,expected,archived,failures,differences,extraAttributes:extras,actual})
  if (failures.length) issues.push({site:row.id,slot,failures})
}

async function inspectClassifieds(page,row) {
  const directory = read("classified-directory")
  assert.equal(directory.source,profiles.captures["home-craigslist"].sha256)
  const actual = await page.evaluate(() => {
    const names = (parent,selector) => Array.from(parent.querySelectorAll(selector),node => node.innerText.trim())
    const sections = [...document.querySelectorAll("div.categories > div")].map(panel =>
      [...panel.querySelectorAll(":scope > div.cl-link-table")].map(table => {
        const first = table.querySelector(":scope > a[tabindex='0']:first-child")
        return {node:Number(table.dataset.section),icon:first.querySelector(".emoji").innerText,
          title:first.querySelector(".label").innerText,heading:first.className,
          links:[...table.querySelectorAll(":scope > div.link-container > div.column")].map(column =>
            names(column,':scope > a.cl-app-anchor.text-only[tabindex="0"][data-quint="search"] > .label'))}
      }))
    function readGroup(group) {
      const header = group.querySelector(":scope > button.bd-button.text-only")
      const list = group.querySelector(":scope > .list")
      if (!header || !list?.hidden || header.getAttribute("aria-controls") !== list.id || header.getAttribute("aria-expanded") !== "false")
        throw new Error("Missing regional menu")
      const tag = list.firstElementChild.localName
      const items = [...list.children].map(child=>{
        if (tag !== child.localName) throw new Error("Unexpected regional control tag")
        if (tag === "div") return readGroup(child)
        const name = child.textContent.trim()
        if (child.matches('a.cl-app-anchor.text-only[data-city]')) {
          const url = new URL(child.href)
          const key = child.dataset.city
          const path = "/sites/craigslist/" + (key === "sfbay" ? "" : key + "/")
          if (url.origin !== location.origin || url.pathname !== path || url.search !== location.search)
            throw new Error("Wrong classifieds route")
          return name
        }
        if (!child.matches('[tabindex="0"][data-quint="search"]') || child.dataset.query !== name ||
            child.dataset.submit !== "cl-browse") throw new Error("Unbound regional search")
        return name
      })
      return {name:header.textContent.trim(),tag,items}
    }
    const regions = Array.from(document.querySelectorAll(".cl-desktop-homepage .content > .right > .cl-link-expando-group:not(.expanded)"),readGroup)
    const guides = [1,2].map(n=>names(document, ".cl-desktop-homepage .link-group-"+n+" > a.cl-app-anchor.text-only > .label"))
    const footer = names(document,"footer.cl-footer > .link-container a.cl-app-anchor.text-only > .label")
    return {sections,areas:names(document,".cl-subareas > button"),nearby:names(document,"#nearby > a.cl-app-anchor"),regions,guides,footer}
  })
  const {source,...expected} = directory
  assert.deepEqual(actual,expected,source)
  const links = actual.sections.flatMap(panel => panel.flatMap(table => table.links.flat()))
  assert.equal(links.length,184)
  const regionalLinks = actual.regions.flatMap(r=>r.tag === "div" ? r.items.flatMap(group=>group.items) : r.items)
  assert.equal(regionalLinks.length,186)
  row.directory = {headings:directory.sections.flat().length,categoryLinks:links.length,areas:actual.areas.length,nearby:actual.nearby.length,
    regionalLinks:regionalLinks.length,guides:actual.guides.flat().length,footer:actual.footer.length}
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
      const original = await measure(page,anchor.selector,0,anchor.keyboardOnly)
      if (anchor.renderedLabel) {
        const text = await page.$eval(anchor.selector,node => node.textContent.trim())
        assert.equal(text,anchor.label,anchor.slot+" DOM text")
        compare(row,anchor.slot,original,{...anchor,label:anchor.renderedLabel})
        continue
      }
      if (anchor.creatorLabel) {
        assert.equal(id,"tiktok")
        assert.equal(anchor.slot,"follow")
        assert.equal(original.controlText,anchor.label)
        const author = state.results[0].author
        compare(row,anchor.slot,original,{...anchor,label:anchor.creatorLabel.replace("{creator}",author)})
        continue
      }
      if (!anchor.adapter) {
        compare(row,anchor.slot,original,anchor)
        continue
      }
      assert.equal(id,"taskrabbit")
      assert.equal(anchor.slot,"search submit")
      compare(row,anchor.slot,original,anchor)
      assert.equal((await measure(page,anchor.adapter.selector,0)).count,0)
      const field = page.locator("#home-search-bar")
      await field.fill("assembly")
      assert.equal((await measure(page,anchor.selector,0)).count,0)
      const adapted = await measure(page,anchor.adapter.selector,0)
      const typed = {id,controls:[]}
      compare(typed,"populated search submit",adapted,{...anchor,attrs:{type:"submit"}})
      row.controls.at(-1).adaptation = {
        when:"nonempty query",publicSelector:anchor.selector,publicMatch:false,...anchor.adapter,
        actual:adapted,differences:typed.controls[0].differences,failures:typed.controls[0].failures
      }
      await page.keyboard.press("End")
      await page.keyboard.down("Shift")
      await page.keyboard.press("Home")
      await page.keyboard.up("Shift")
      await page.keyboard.press("Backspace")
      assert.equal((await measure(page,anchor.selector,0)).count,1)
    }
  }
  await action({action:"signIn"})
  const state = await action({action:"verify",approved:true})
  await show()
  await checks("home")
  if (id === "gmail") {
    const response = await page.goto(origin + site.path + "products/gmail/" + route,{waitUntil:"load"})
    assert.equal(response.status(),200)
    assert.equal(await page.$eval(".bar strong",node=>node.innerText),"Local simulation")
    assert.equal(await page.$("input[type=password],input[autocomplete=one-time-code]"),null)
    await page.evaluate(async()=>{await document.fonts.ready})
    await checks("product")
    const archived = row.controls.filter(c=>c.capture === "home-gmail" && c.stage === "home")
    assert.equal(archived.length,3)
    row.inboxControls = archived
    row.controls = row.controls.filter(c=>!archived.includes(c))
    const panel = profiles.controls.gmail.filter(c=>c.capture === "home-gmail" && c.stage === "home")
    const skip = panel.find(c=>c.keyboardOnly)
    compare(row,skip.slot,await measure(page,skip.selector,0,true),skip)
    await page.click("gws-search-header-trigger > button")
    const hosts = ["gws-search-header-trigger","gws-ai-search-input"]
    await page.waitForSelector(hosts.join(" >>> ")+" >>> input[role=combobox]",{visible:true})
    await page.waitForFunction(()=>{
      const host = document.querySelector("gws-search-header-trigger")
      return [host.shadowRoot,host.shadowRoot.querySelector("gws-ai-search-input").shadowRoot]
        .every(root=>root.querySelector('link[rel=stylesheet]')?.sheet)
    })
    for (const anchor of panel.filter(c=>!c.keyboardOnly))
      compare(row,anchor.slot,await measure(page,anchor.selector,0,false,hosts),anchor)
    await show()
  }
  if (id === "craigslist") await inspectClassifieds(page,row)
  if (id === "gcal") {
    await page.click('a[aria-label="Expand calendar"]')
    await page.waitForSelector("#calendar-widget:target")
    const expanded = {id,controls:[]}
    for (const anchor of profiles.controls[id].filter(item => item.capture === "calendar-widget")) {
      const actual = await measure(page,anchor.selector,0)
      compare(expanded,anchor.slot,actual,anchor)
    }
    row.expandedCalendar = expanded.controls
    await page.click(".calendar-back")
    await page.waitForSelector(".productivity .mast",{visible:true})
  }
  if (id === "cloudflare") {
    const href = await page.$eval('a[aria-label="Cloudflare Docs"]',link => link.href)
    assert.equal(href,origin+site.path+"dns/"+route)
    const response = await page.goto(href,{waitUntil:"load"})
    assert.equal(response.status(),200)
    await page.evaluate(async () => { await document.fonts.ready })
    await checks("documentation")
    const overview = {id,controls:[]}
    for (const entry of profiles.controls[id].filter(item => item.capture === "cf-public" && item.stage !== "documentation")) {
      const actual = await measure(page,entry.selector,0)
      compare(overview,entry.slot,actual,entry)
    }
    row.documentation = overview.controls
    await show()
  }
  const measured = fieldContract(id)
  if (measured) {
    if (id === "wikipedia") {
      await action({action:"search",q:"solar"})
      await show()
    }
    const selector = id === "uber" ? '.css-ldbowJ[role=search] input#rv-pudo-select-drop0[form=ride-search]'
      : id === "taskrabbit" ? '#tr-hero-b-search-slot[role=search] input#home-search-bar[form=tr-search]'
      : 'form[role="search"] ' + measured.tag + ':not([type="hidden"]):not([type="submit"])'
    if (id === "uber" || id === "taskrabbit") {
      assert.ok(await page.$eval(selector,field => field.form?.method === "post" &&
        field.form.action === location.href && field.form.elements.namedItem(field.name) === field &&
        field.closest("[role=search]").querySelector("button[data-action=search]")?.form === field.form))
    }
    const actual = await measure(page,selector,measured.ancestors.length)
    compare(row,"search field",actual,{...measured,selector,stage:"search"})
    await checks("search")
  }
  const sharedNavigation = async (stage,capture,count) => {
    const view = {id,controls:[]}
    for (const anchor of profiles.controls[id].filter(c=>c.stage === "home" && c.capture === capture)) {
      const actual = await measure(page,anchor.selector,0,anchor.keyboardOnly)
      compare(view,anchor.slot,actual,{...anchor,stage})
    }
    assert.equal(view.controls.length,count,capture)
    for (const control of view.controls) assert.ok(control.archived?.sameOrdinals,capture+" "+control.slot)
    row.sharedNavigation = view.controls
  }
  if (profiles.controls[id]?.some(c => c.stage === "results")) {
    await action({action:"search",q:id === "taskrabbit" ? "Furniture Assembly" : id === "instacart" ? "apples" : "solar system"})
    await show()
    await checks("results")
    if (id === "youtube") await sharedNavigation("results","yt-search",4)
  }
  for (const [stage,actionName] of [["item","selectItem"],["play","play"],["profile","profile"]]) {
    if (!profiles.controls[id]?.some(c => c.stage === stage)) continue
    await action({action:actionName,item:state.results[0].id})
    await show()
    await checks(stage)
    if (id === "tiktok" && stage === "profile") await sharedNavigation(stage,"tt-public",15)
    if (id === "x" && stage === "profile") row.visibleProfile = await inspectProfile(page)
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
  const seen = new Set()
  for (const [site,controls] of Object.entries(profiles.controls)) {
    for (const anchor of controls) {
      if (!anchor.capture) continue
      const capture = profiles.captures[anchor.capture]
      assert.equal(capture.site,site)
      assert.ok(Number.isInteger(anchor.node) && anchor.node >= 0 && anchor.node < capture.nodes)
      assert.ok(anchor.size.length === 2 && anchor.size.every(n => Number.isFinite(n) && n > 0))
      const key = anchor.capture + "/" + anchor.node
      assert.ok(!seen.has(key),"Duplicate public node " + key)
      seen.add(key)
    }
  }
  for (const [name,capture] of Object.entries(profiles.captures)) {
    assert.equal(capture.status,200)
    assert.equal(new URL(capture.url).protocol,"https:")
    assert.match(capture.sha256,/^[a-f0-9]{64}$/)
    assert.match(capture.screen,/^[a-f0-9]{64}$/)
    assert.deepEqual(capture.viewport,[1440,900])
    assert.ok(profiles.controls[capture.site].some(c => c.capture === name))
  }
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
  const expanded = report.find(row => row.id === "gcal").expandedCalendar
  const documentation = report.find(row => row.id === "cloudflare").documentation
  const visibleProfile = report.find(row => row.id === "x").visibleProfile
  const counts = {profileChecks:visibleProfile.checks.length,profileTags:visibleProfile.tags,profilePositions:visibleProfile.ordinal,profileAttributes:visibleProfile.attributes,
    sites:report.length,sitesWithChecks:report.filter(r => r.controls.length).length,fields:controls.filter(c => c.slot === "search field").length,
    controls:controls.length,archivedNodes:seen.size,
    navigationChecks:report.flatMap(row=>row.sharedNavigation ?? []).length,
    inboxChecks:report.find(row=>row.id==="gmail").inboxControls.length,
    documentationChecks:documentation.length,documentationDifferences:documentation.filter(c => c.differences.length > 0).length,
    expandedCalendarChecks:expanded.length,expandedCalendarDifferences:expanded.filter(c => c.differences.length > 0).length,
    pointerTargets:controls.reduce((n,c) => n + (c.actual.interaction?.method === "pointer" ? c.actual.interaction.tested : 0),0),
    keyboardTargets:controls.reduce((n,c) => n + (c.actual.interaction?.method === "keyboard" ? c.actual.interaction.tested : 0),0),
    documentedAdaptations:controls.filter(c => c.adaptation).length,unexpectedMismatches:issues.length,geometryOrTypeDifferences:controls.filter(c => c.differences.length).length}
  mkdirSync(root,{recursive:true})
  const structure = structuralCounts(controls)
  const results = {version:1,instant,browser:await browser.version(),counts,structure,captures:profiles.captures,report,errors}
  const source = Buffer.from(JSON.stringify(results,null,2)+"\n")
  writeFileSync(resolve(root,"fidelity.json"),source)
  process.stdout.write(JSON.stringify(counts)+"\n")
  assert.deepEqual(errors,[])
  assert.deepEqual(issues,[])
  assert.equal(counts.documentedAdaptations,1)
  assert.equal(counts.profileChecks,29)
  for (const key of ["profileTags","profilePositions","profileAttributes"])
    assert.equal(counts[key],counts.profileChecks,JSON.stringify(visibleProfile.checks.filter(c=>!c.ordinal || c.fields.length)))
  assert.equal(controls.filter(c => c.capture === "cf-public").length,107)
  assert.equal(counts.documentationChecks,12)
  assert.equal(controls.filter(c => c.capture === "wiki-solar").length,99)
  assert.equal(controls.filter(c => c.capture === "wiki-search").length,49)
  const searchControls = controls.filter(c => c.capture === "wiki-search")
  assert.equal(searchControls.filter(c => c.archived.sameOrdinals).length,49)
  for (const control of searchControls) {
    for (const diff of control.differences) {
      assert.equal(diff.field,"size",control.slot)
      assert.ok(diff.observed.every((value,index)=>Math.abs(value-diff.local[index]) < 1),control.slot)
    }
  }
  assert.equal(controls.filter(c => c.capture === "fb-public").length,39)
  assert.equal(controls.filter(c => c.capture === "ig-public").length,34)
  assert.equal(controls.filter(c => c.capture === "ln-public").length,33)
  assert.equal(controls.filter(c => c.capture === "calendar-widget").length,30)
  assert.equal(counts.expandedCalendarChecks,30)
  for (const layout of [controls.filter(c => c.capture === "calendar-widget"),expanded]) {
    const positions = layout.filter(c=>c.slot !== "event action")
    assert.equal(positions.length,29)
    assert.ok(positions.every(c=>c.archived.sameOrdinals))
  }
  for (const [capture,count] of [["yt-search",29],["yt-watch",18],["yt-idle",6],["yt-public",19],["tt-public",52],["home-tiktok",4],["sp-search",27],["home-spotify",26]])
    assert.equal(controls.filter(c => c.capture === capture).length,count)
  assert.equal(controls.filter(c => c.source === "Public X profile controls observed in Chrome").length,21)
  assert.equal(controls.filter(c => c.source === "Public store controls observed in Chrome").length,14)
  const gmail = controls.filter(c => c.capture === "home-gmail")
  assert.equal(gmail.filter(c => c.stage === "home").length,3)
  assert.equal(gmail.filter(c => c.stage === "product").length,20)
  assert.equal(counts.inboxChecks,3)
  assert.equal(counts.navigationChecks,19)
  assert.equal(gmail.filter(c => c.archived.sameOrdinals).length,23)
  assert.equal(controls.filter(c => c.capture === "home-chase").length,2)
  assert.equal(controls.filter(c => c.capture === "home-craigslist").length,45)
  assert.equal(controls.filter(c => c.capture === "home-instacart").length,31)
  assert.equal(controls.filter(c => c.capture === "home-uber").length,35)
  assert.equal(controls.filter(c => c.capture === "home-taskrabbit").length,61)
  const assembly = controls.filter(c => c.capture === "tr-furniture")
  assert.equal(controls.filter(c => c.capture === "ic-apples").length,61)
  assert.equal(controls.filter(c => c.capture === "ic-product").length,18)
  assert.equal(assembly.length,42)
  for (const control of assembly) {
    assert.ok(control.archived.sameOrdinals,control.slot)
    assert.deepEqual(control.archived.different,[],control.slot)
  }
  assert.deepEqual(controls.filter(c => c.capture === "calendar-widget" && c.differences.length).map(c=>c.slot),[])
  assert.equal(controls.filter(c => c.capture === "home-google").length,17)
  assert.ok(counts.fields >= 9 && counts.sitesWithChecks === 17 && counts.controls >= 966)
  assert.ok(counts.pointerTargets > 0 && counts.keyboardTargets >= 2)
  assert.ok(controls.filter(c => c.capture).length >= 911)
  assert.equal(structure.matchingParent,structure.recorded)
  assert.equal(structure.matchingTagPath,structure.recorded)
  assert.equal(controls.filter(c => c.capture === "home-google" && c.archived.sameOrdinals).length,17)
  assert.equal(controls.filter(c => c.capture === "home-wikipedia" && c.archived.sameOrdinals).length,1)
  assert.equal(controls.filter(c => c.capture === "wiki-solar" && c.archived.sameOrdinals).length,99)
  assert.equal(controls.filter(c => c.capture === "sp-search" && c.archived.sameOrdinals).length,27)
  assert.equal(controls.filter(c => c.capture === "home-chase" && c.archived.sameOrdinals).length,2)
  assert.equal(controls.filter(c => c.capture === "home-youtube" && c.archived.sameOrdinals).length,2)
  assert.equal(controls.filter(c => c.capture === "yt-search" && c.archived.sameOrdinals).length,25)
  assert.equal(controls.filter(c => c.capture === "yt-watch" && c.archived.sameOrdinals).length,12)
  assert.equal(controls.filter(c => c.capture === "yt-public" && c.archived.sameOrdinals).length,19)
  assert.equal(controls.filter(c => c.capture === "home-tiktok" && c.archived.sameOrdinals).length,4)
  assert.equal(controls.filter(c => c.capture === "tt-public" && c.archived.sameOrdinals).length,37)
  assert.equal(controls.filter(c => c.capture === "home-instacart" && c.archived.sameOrdinals).length,31)
  assert.equal(controls.filter(c => c.capture === "home-uber" && c.archived.sameOrdinals).length,35)
  assert.equal(controls.filter(c => c.capture === "home-taskrabbit" && c.archived.sameOrdinals).length,61)
  assert.equal(controls.filter(c => c.capture === "fb-public" && c.archived.sameOrdinals).length,39)
  assert.equal(controls.filter(c => c.capture === "ig-public" && c.archived.sameOrdinals).length,34)
  assert.equal(controls.filter(c => c.capture === "home-craigslist" && c.archived.sameOrdinals).length,45)
  assert.equal(controls.filter(c => c.capture === "cf-public" && c.archived.sameOrdinals).length,107)
  assert.equal(controls.filter(c => c.capture === "ln-public" && c.archived.sameOrdinals).length,33)
  assert.equal(controls.length,counts.fields + Object.values(profiles.controls).flat().length)
  const html = renderComparisons(source,profiles,paths)
  await verifyComparisonPage(browser,html,counts)
  const mobile = await checkTouch(page,server.origin,sites,root)
  assert.deepEqual(errors,[])
  const {summary} = mobile
  assert.equal(summary.reachable,summary.checks-2)
  assert.deepEqual([summary.pages,summary.sites,summary.checks],[19,16,166])
  assert.equal(summary.matched,166)
  assert.equal(summary.parents,summary.checks)
  assert.ok(summary.names >= 140)
  assert.equal(summary.typography,summary.checks)
  assert.ok(summary.geometry >= 164 && summary.attributes >= 165)
  const touch = mobilePage(mobile)
  await checkMobilePage(browser,touch,summary)
  writeFileSync(resolve(root,"touch.html"),touch+"\n")
  writeFileSync(resolve(root,"fidelity.html"),html+"\n")
  process.stdout.write(JSON.stringify(structure)+"\nDOM comparisons · dist/fidelity.html · dist/touch.html\n")
} finally {
  await closeBrowser(browser)
  await server.close()
}
