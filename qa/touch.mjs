// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { gunzipSync } from "node:zlib"

const read = file => JSON.parse(readFileSync(file,"utf8"))
const archive = read(new URL("../research/touch.json", import.meta.url))
const primary = read(new URL("../research/public-surfaces.json",import.meta.url)).sites
const extra = read(new URL("../research/profiles.json",import.meta.url)).captures
const digest = bytes => createHash("sha256").update(bytes).digest("hex")
const screen = {width:390,height:844,deviceScaleFactor:1,isMobile:true,hasTouch:true}

export function verifyMobileSamples(samples,roots = []) {
  assert.equal(samples.version,1)
  const keys = new Set()
  const sites = new Set()
  let checks = 0
  for (const {key,site,capture,controls,view} of samples.cases) {
    assert.match(key,/^[a-z]+(?:-[a-z]+)?$/)
    assert.ok(!keys.has(key),key)
    sites.add(site)
    keys.add(key)
    assert.match(site,/^[a-z]+$/)
    assert.match(view,/^(?:home|month|profile|browse|wiki\/Main_Page|(?:products\/(?:gmail|calendar)|about|dns)\/)$/)
    const page = site === key ? primary.find(p => p.id === key) : extra[key]
    assert.equal(page?.site ?? page?.id,site,key)
    assert.equal(capture.url,page.url,key)
    if (capture.device !== undefined) assert.equal(capture.device,"Pixel 5, 390 × 844")
    assert.equal(capture.httpStatus,200)
    assert.deepEqual(capture.screen,screen)
    assert.equal(new URL(capture.url).protocol,"https:")
    for (const hash of [capture.sanitizedMarkup,capture.screenshot,capture.document,capture.outline])
      assert.match(hash,/^[0-9a-f]{64}$/)
    let nodes
    if (roots.length) {
      const folder = roots.map(base => resolve(base,key)).find(dir => {
        const record = resolve(dir,"observation.json")
        return existsSync(record) && read(record).outline === capture.outline
      })
      assert.ok(folder,"Missing mobile source " + key + " from " + capture.at)
      const source = read(resolve(folder,"observation.json"))
      for (const [field,value] of Object.entries(capture)) assert.deepEqual(source[field],value,key+" "+field)
      const raw = gunzipSync(readFileSync(resolve(folder,"elements.json.gz")))
      assert.equal(digest(raw),capture.outline)
      assert.equal(digest(readFileSync(resolve(folder,"screen.png"))),capture.screenshot)
      assert.equal(digest(readFileSync(resolve(folder,"rendered.html.txt"))),capture.sanitizedMarkup)
      const frame = JSON.parse(raw)
      assert.deepEqual(frame.viewport,[screen.width,screen.height])
      nodes = frame.nodes
      assert.equal(nodes.length,capture.elements)
    }
    const seen = new Set()
    assert.ok(controls.length)
    for (const {node,selector,observed} of controls) {
      assert.ok(Number.isInteger(node) && node >= 0 && node < capture.elements && !seen.has(node),key+" node "+node)
      seen.add(node)
      assert.ok(selector.trim())
      assert.equal(observed.box.length,4)
      assert.ok(observed.box.every(Number.isFinite) && observed.box[2] > 0 && observed.box[3] > 0)
      assert.equal(observed.parents.at(-1),"html")
      if (nodes) {
        const el = nodes[node]
        const parents = []
        for (let i=el.parent;i>=0;i=nodes[i].parent) {
          assert.ok(i < node && nodes[i].parent < i)
          parents.push(nodes[i].tag)
        }
        assert.deepEqual(observed,{tag:el.tag,name:el.label ?? "",attrs:el.attrs ?? {},parents,box:el.box,style:el.css.slice(2,5)},key+" node "+node)
      }
      checks++
    }
  }
  return {pages:keys.size,sites:sites.size,checks}
}
if (import.meta.main) {
  assert.ok(process.argv.length >= 4,"Pass the public mobile reference directories including the primary and example pages.")
  process.stdout.write(JSON.stringify(verifyMobileSamples(archive,process.argv.slice(2)))+"\n")
}

async function inspect(page,controls) {
  return page.evaluate(controls => {
    const bar = document.querySelector(".bar")?.getBoundingClientRect().height
    if (bar !== 40 || document.querySelector(".bar strong")?.innerText !== "Local simulation") throw Error("Missing local simulation notice")
    if (innerWidth !== 390 || innerHeight !== 844 || !navigator.maxTouchPoints) throw Error("Unexpected touch viewport")
    if (document.querySelector('input[type=password],input[autocomplete=one-time-code]')) throw Error("Unexpected credential field")
    const label = el => {
      const by = (el.getAttribute("aria-labelledby") || "").split(" ").map(id => document.getElementById(id)?.textContent || "").join(" ").trim()
      const native = Array.from(el.labels ?? []).map(node => node.textContent).join(" ")
      const alt = el.querySelector("img[alt]")?.getAttribute("alt")
      const value = by || el.getAttribute("aria-label") || native || el.innerText || alt || el.getAttribute("alt") || el.title || el.placeholder
      return value?.replace(/\s+/g," ").trim() ?? ""
    }
    const selected = new Set()
    const targets = []
    const results = controls.map(({selector,localName,localTag,observed}) => {
      const elements = [...document.querySelectorAll(selector)].filter(el => {
        const box = el.getBoundingClientRect()
        return box.width && box.height && el.checkVisibility({visibilityProperty:true,opacityProperty:true})
      })
      const found = elements.filter(el => el.localName === (localTag ?? observed.tag) &&
        (el.localName === "h1" || label(el) === (localName ?? observed.name)))
      if (found.length !== 1) return {error:"Expected one visible target",matches:found.length,candidates:elements.slice(0,4).map(label)}
      const el = found[0]
      if (selected.has(el)) return {error:"Reused local control"}
      selected.add(el)
      const parents = []
      let bottom = false
      for (let p=el.parentElement;p;p=p.parentElement) {
        parents.push(p.localName)
        const css = getComputedStyle(p)
        if (css.position === "fixed" && css.bottom === "0px") bottom = true
      }
      const attrs = Object.fromEntries(Object.keys(observed.attrs).map(k => [k,el.getAttribute(k)]))
      const {x,y,width,height} = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      const result = {tag:el.localName,name:el.localName === "h1" ? "" : label(el),attrs,parents,
        box:[x,y-(bottom ? 0 : bar),width,height],anchor:bottom ? "viewport" : "content",style:[style.fontSize,style.fontWeight,style.lineHeight]}
      if (el.localName !== "h1") targets.push({el,result})
      return result
    })
    for (const {el,result} of targets) {
      if (el.matches(":disabled,[aria-disabled=true]") || el.closest("[inert]")) {
        result.error = "Inactive"
        continue
      }
      el.scrollIntoView({block:"center",inline:"center",behavior:"instant"})
      const pieces = Array.from(el.getClientRects()).filter(r => r.width && r.height)
      const point = pieces.find(({x,y,width,height}) => el.contains(document.elementFromPoint(x+width/2,y+height/2)))
      result.reachable = !!point
      if (point) result.hit = [point.x+point.width/2,point.y+point.height/2]
      else result.error = "No reachable text fragment or control center"
    }
    return results
  },controls)
}

export function compareTouch(sample,local) {
  const {observed} = sample
  assert.ok(local.box && !local.error)
  const attrs = Object.keys(observed.attrs).filter(k => observed.attrs[k] !== local.attrs[k])
  const delta = observed.box.map((n,i) => local.box[i]-n)
  return {tag:observed.tag === local.tag,name:observed.name === local.name,attrs,
    parents:observed.parents.join("/") === local.parents.join("/"),
    style:observed.style.join("/") === local.style.join("/"),delta,
    geometry:delta.every(n => Math.abs(n) <= 1)}
}

export async function checkTouch(page,origin,sites,root) {
  const counts = verifyMobileSamples(archive)
  const errors = []
  const results = []
  const route = "?run=mobile-controls"
  await page.setViewport(screen)
  for (const {key,site,capture,controls,view} of archive.cases) {
    const current = sites.find(item => item.id === site)
    assert.ok(current,site)
    const action = async data => {
      const response = await fetch(origin+current.apiPath+"/actions"+route,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)})
      assert.equal(response.status,200,site+" "+data.action)
      return response.json()
    }
    await action({action:"signIn"})
    const state = await action({action:"verify",approved:true})
    if (view === "profile") {
      const item = state.results[0].id
      await action({action:"selectItem",item})
      await action({action:"profile",item})
    }
    const path = current.path+(view.endsWith("/") || view === "wiki/Main_Page" ? view : "")
    const response = await page.goto(origin+path+route+(view === "month" ? "#calendar-widget" : ""),{waitUntil:"load"})
    assert.equal(response.status(),200,key)
    if (view === "browse") {
      await page.tap('::-p-aria([role="button"][name="Browse"])')
      await page.waitForSelector('#sp-browse [data-testid="search"]',{visible:true})
    }
    if (view === "month" && await page.$("#results:not([hidden])")) {
      await page.tap('button[aria-controls="calendar-views"]')
      await page.waitForSelector('#calendar-views [data-display="month"]',{visible:true})
      await page.tap('#calendar-views [data-display="month"]')
      await page.waitForSelector("#results[hidden]")
    }
    await page.evaluate(async () => { await document.fonts.ready })
    const local = await inspect(page,controls)
    const comparisons = controls.map((sample,i) => {
      const actual = local[i]
      if (actual.error) errors.push({key,node:sample.node,selector:sample.selector,actual})
      return {...sample,actual,comparison:actual.error ? null : compareTouch(sample,actual)}
    })
    results.push({key,site,title:current.title,capture,view,path,controls:comparisons})
    await action({action:"reset"})
  }
  const rows = results.flatMap(r=>r.controls)
  const sum = key => rows.filter(c=>c.comparison?.[key]).length
  const summary = {...counts,matched:sum("tag"),names:sum("name"),geometry:sum("geometry"),parents:sum("parents"),
    typography:sum("style"),attributes:rows.filter(c=>c.comparison?.attrs.length === 0).length,
    reachable:rows.filter(c=>c.actual.reachable).length,errors:errors.length}
  const report = {version:1,instant:new Date().toISOString(),browser:await page.browser().version(),screen,summary,results,errors}
  writeFileSync(resolve(root,"touch.json"),JSON.stringify(report,null,2)+"\n")
  process.stdout.write(JSON.stringify(summary)+"\n")
  assert.deepEqual(errors,[])
  return report
}
