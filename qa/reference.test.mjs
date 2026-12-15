// spec/index.md, "Story: Find and select"
import { createHash, randomInt } from "node:crypto"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { execFileSync } from "node:child_process"
import { writeBundle } from "./archive.mjs"
import { join, resolve } from "node:path"
import { gzipSync } from "node:zlib"
import puppeteer from "puppeteer-core"
import { closeBrowser } from "./close-browser.ts"
import { comparePaths, controls as profileControls, inspectProfile } from "./profile-dom.mjs"
import { galleryImages, publicJourneys } from "./share.mjs"
import { annotate, structuralCounts } from "./fidelity-report.mjs"
import { inspectDocument, openWorkspaceSearch } from "./snapshot.mjs"
import { expect, test } from "vitest"
import { compareTouch, verifyMobileSamples } from "./touch.mjs"
import { compareControls, compareProfileGraphics, coverage, examples, primary, referenceDevice, referenceViewport, selectorDigest, summarize } from "./observations.mjs"

const profiles = JSON.parse(readFileSync(new URL("../research/profiles.json",import.meta.url),"utf8"))
const hash = bytes => createHash("sha256").update(bytes).digest("hex")

test("public touch records reject duplicates and bad sources and distinguish geometry from semantics", () => {
  const samples = JSON.parse(readFileSync(new URL("../research/touch.json",import.meta.url),"utf8"))
  expect(verifyMobileSamples(samples)).toEqual({pages:19,sites:16,checks:166})
  for (const {key,capture} of samples.cases) {
    expect(capture.device?.split(",")[0]).toBe(referenceDevice(key,capture.screen))
    expect(referenceDevice(key,{width:1440,height:900,deviceScaleFactor:1})).toBeUndefined()
  }
  expect(samples.cases.filter(row => row.capture.device).map(row => row.key)).toEqual(["google","wikipedia","sp-search","ln-public"])
  const source = samples.cases[0]
  const [sample] = source.controls
  const changed = {version:1,cases:[{...source,controls:[sample,sample]}]}
  expect(() => verifyMobileSamples(changed)).toThrow()
  for (const mismatch of [{httpStatus:403},{url:"https://another.example/"},{device:"unknown"},{screenshot:""},{screen:{...source.capture.screen,hasTouch:false}}])
    expect(() => verifyMobileSamples({version:1,cases:[{...source,capture:{...source.capture,...mismatch}}]})).toThrow()
  const actual = structuredClone(sample.observed)
  actual.box[0] += 1
  expect(compareTouch(sample,actual)).toMatchObject({tag:true,name:true,attrs:[],parents:true,geometry:true})
  actual.box[3] -= 1.1
  actual.parents.shift()
  actual.tag = "span"
  actual.attrs.tabindex = "-1"
  expect(compareTouch(sample,actual)).toMatchObject({tag:false,attrs:["tabindex"],parents:false,geometry:false})
  expect(() => compareTouch(sample,{...actual,error:"Inactive"})).toThrow()
})

test("portable website bundles keep the same digest after a fresh checkout", () => {
  const root = mkdtempSync(join(tmpdir(),"emulator-archive-"))
  try {
    const source = join(root,"input")
    mkdirSync(join(source,"nested"),{recursive:true})
    const settings = join(source,"nested","a.json")
    const asset = join(source,"preview.png")
    const result = join(root,"archive.tar.gz")
    const pack = () => {
      writeBundle(source,result)
      return readFileSync(result)
    }
    const bytes = Buffer.from([0,255,128,27])
    writeFileSync(asset,bytes)
    writeFileSync(settings,"{}")
    const first = pack()
    const restored = join(root,"restored")
    mkdirSync(restored)
    execFileSync("tar",["-xzf",result,"-C",restored])
    expect(readFileSync(join(restored,"preview.png"))).toEqual(bytes)
    expect(readFileSync(join(restored,"nested","a.json"),"utf8")).toBe("{}")
    rmSync(source,{recursive:true})
    mkdirSync(join(source,"nested"),{recursive:true})
    writeFileSync(settings,"{}")
    writeFileSync(asset,bytes)
    chmodSync(settings,0o600)
    utimesSync(settings,100,100)
    expect(pack()).toEqual(first)
    writeFileSync(settings,'{"changed":true}')
    expect(pack()).not.toEqual(first)
    symlinkSync(asset,join(source,"link"))
    expect(pack).toThrow("Only regular files")
  } finally {
    rmSync(root,{recursive:true,force:true})
  }
})

test("shared evidence refuses missing journeys, unlabelled simulations and paths outside the gallery", () => {
  const browser = { success:true,numTotalTests:1,numPassedTests:1,testResults:[{assertionResults:[{status:"passed"}]}] }
  expect(()=>publicJourneys(browser)).toThrow("Missing or duplicate site")
  browser.testResults[0].assertionResults[0].status="skipped"
  expect(()=>publicJourneys(browser)).toThrow("Skipped browser checks")
  const frames = [1440,390].map(width=>({file:"x-home-"+width+".png",width,sha256:"0".repeat(64),
    checks:{simulation:"Local simulation",hasContent:true,credentialFields:0,brokenImages:0,unnamed:[],unbound:[],overflow:0,reach:{blocked:[],pointer:3,keyboard:1}}}))
  const gallery = {synthetic:true,problems:[],records:[{id:"x",stage:"home",frames}],pointer:6,keyboard:2}
  expect(galleryImages(gallery)).toEqual(frames)
  for (const change of [{simulation:null},{credentialFields:1},{brokenImages:1},{overflow:5},{reach:{blocked:["a"],pointer:3,keyboard:1}}]) {
    const bad = structuredClone(gallery)
    Object.assign(bad.records[0].frames[0].checks,change)
    expect(()=>galleryImages(bad)).toThrow()
  }
  frames[0].file="../private/x-home-1440.png"
  expect(()=>galleryImages(gallery)).toThrow()
})

test("the 17 primary pages only compare controls recorded at their own entry and URL", () => {
  expect(new Set(primary.map(page => page.id)).size).toBe(17)
  expect(referenceViewport(["youtube"])).toEqual({screen:{width:1440,height:900,deviceScaleFactor:1},args:["youtube"]})
  expect(referenceViewport(["--examples","--mobile","yt-public"])).toEqual({
    screen:{width:390,height:844,deviceScaleFactor:1,isMobile:true,hasTouch:true},args:["--examples","yt-public"]
  })
  expect(referenceViewport(["--mobile","unexpected","wikipedia"]).args).toEqual(["unexpected","wikipedia"])
  const owners = [...primary,...examples]
  for (const [key,capture] of Object.entries(profiles.captures)) {
    const pages = owners.filter(page => page.selectors.some(check => check.capture === key))
    expect(pages.map(page => page.id)).toEqual([capture.entry ?? key])
    expect(pages[0].url).toBe(capture.url)
    const planned = pages[0].selectors.filter(row => row.capture === key)
    const recorded = profiles.controls[capture.site].filter(row => row.capture === key)
    expect(planned.map(c => c.selector)).toEqual(recorded.map(c => c.selector))
  }
  expect(primary.flatMap(p => p.selectors).length).toBeGreaterThanOrEqual(56)
  const search = examples.find(p => p.id === "wiki-search")
  expect(search.url).toBe("https://en.wikipedia.org/w/index.php?fulltext=1&search=solar+system&title=Special%3ASearch")
  expect(search.selectors.filter(row => row.selector.includes(".mw-search-result-heading"))).toHaveLength(20)
  expect(search.selectors.some(row => row.attrs?.id === "ooui-php-1")).toBe(true)
  expect(search.selectors.filter(row => row.selector.includes("#mw-interwiki-results"))).toHaveLength(15)
  expect(search.selectors.filter(row => row.attrs?.name === "limit")).toHaveLength(2)
  const shelf = examples.find(p => p.id === "ic-apples")
  const apple = examples.find(p => p.id === "ic-product")
  expect(shelf.url).toBe("https://www.instacart.com/store/s?k=apples")
  expect(shelf.selectors.some(row => row.attrs?.["data-testid"] === "item-card-image")).toBe(true)
  expect(apple.url).toBe("https://www.instacart.com/products/48565250-honeycrisp-apple-1-lb")
  expect(apple.selectors.some(row => row.attrs?.["data-testid"] === "item_image_zoom")).toBe(true)
  const assembly = examples.find(p => p.id === "tr-furniture")
  expect(assembly.url).toBe("https://www.taskrabbit.com/services/furniture-assembly")
  expect(assembly.selectors.filter(row => row.attrs?.["aria-label"]?.startsWith("Book Now "))).toHaveLength(10)
  const watch = examples.find(p => p.id === "yt-watch")
  expect(new Set(watch.selectors.map(c => c.capture))).toEqual(new Set(["yt-watch","yt-idle"]))
  expect(primary.find(p => p.id === "youtube").selectors.every(c => c.capture === "home-youtube")).toBe(true)
  expect(coverage([],{})).toMatchObject({status:"unprofiled",checked:0})
})

test("fresh Chrome comparisons report visible tag and attribute matches, drift, and missing controls safely", async () => {
  const browser = await puppeteer.launch({...(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:"chrome"}),
    timeout:150000,protocolTimeout:120000})
  const base = resolve(import.meta.dirname,"../.cache/public")
  const root = join(base,"0000-00-00T00-00-00-" + randomInt(1_000_000_000) + "Z")
  try {
    const page = await browser.newPage()
    const requests = []
    await page.setRequestInterception(true)
    page.on("request",request => { requests.push(request.resourceType()); return request.abort() })
    const viewport = page.viewport()
    const partial = await inspectProfile(page)
    expect(page.viewport()).toEqual(viewport)
    expect(partial).toMatchObject({attributes:0,tags:0,ordinal:0,sample:{url:"https://x.com/NASA",nodes:154}})
    const altered = structuredClone(profileControls)
    altered[0].path[1].tag = "section"
    altered[1].path[0].ordinal += 1
    altered[2].attributes.class = "changed"
    const moved = comparePaths(altered)
    expect(moved).toMatchObject({tags:28,ordinal:27,attributes:28})
    expect(moved.checks[2].fields).toEqual(["class"])
    expect(()=>comparePaths(altered.slice(1))).toThrow()
    const landing = primary.find(p => p.id === "wikipedia")
    await page.setContent('<form id="searchform"><button type="button" class="cdx-button cdx-search-input__end-button">Go</button></form>' +
      '<button hidden>Hidden</button><input type="email" disabled><div id="movie_player"><button class="ytp-play-button" aria-label="Play (k)">Play</button></div>')
    const checks = [
      {selector:"#searchform button",slot:"drift",tag:"button",attrs:{title:"Search"}},
      {selector:"#searchform",slot:"tag",tag:"div"},
      {selector:"button[hidden]",slot:"hidden",tag:"button"},
      {selector:"input",slot:"sensitive",tag:"input"},
      {selector:".ytp-play-button",slot:"player",tag:"button",variant:"paused"},
      {selector:".ytp-pause-button",slot:"pause",tag:"button",variant:"playing"}
    ]
    const comparison = await page.evaluate(compareControls,checks)
    expect(comparison.map(c => c.changed)).toEqual([["title"],["tag"],["missing"],["missing"],[],["missing"]])
    expect(comparison[3].visible).toBe(0)
    const state = {status:"public",outline:"recorded",comparison}
    expect(coverage(checks,state)).toEqual({status:"compared",planned:6,checked:5,matched:1,alternate:1})
    expect(coverage(checks,{...state,status:"blocked"})).toMatchObject({status:"unavailable",checked:0})
    expect(coverage(checks,{...state,comparison:undefined})).toMatchObject({status:"unmeasured",checked:0})
    expect(coverage(checks.slice(1),state)).toMatchObject({status:"stale",checked:0})
    const updated = checks.map(check => ({...check,attrs:{role:"link"}}))
    expect(coverage(updated,{...state,selectorDigest:selectorDigest(checks)})).toMatchObject({status:"stale",checked:0})
    const rows = await page.evaluate(compareControls,landing.selectors)
    const button = rows.find(r => r.slot === landing.selectors[0].slot)
    expect(button).toMatchObject({capture:"home-wikipedia",visible:1,matches:1,changed:[]})
    const observed = JSON.parse(readFileSync(new URL("../research/control-paths.json",import.meta.url),"utf8"))["home-wikipedia"]
    const actual = await page.$eval("#searchform button",el => ({
      attrs:Object.fromEntries([...el.attributes].map(a=>[a.name,a.value])),tag:el.localName,
      path:[el,el.parentElement,document.body,document.documentElement].map(node => ({
        tag:node.localName,ordinal:[...node.parentNode.children].indexOf(node)
      }))
    }))
    const node = landing.selectors[0].node ?? profiles.controls.wikipedia.find(c=>c.capture==="home-wikipedia").node
    const archived = annotate(observed,node,actual)
    expect(archived.sameTags).toBe(false)
    expect(archived.sameOrdinals).toBe(false)
    expect(archived.parentDepth).toBeGreaterThanOrEqual(1)
    expect(archived.path[0].tag).toBe("button")
    expect(structuralCounts([{archived},{}])).toMatchObject({recorded:1,matchingParent:1,matchingTagPath:0,matchingSiblingPath:0})
    expect(() => annotate(observed,-2,actual)).toThrow("Missing or cyclic")
    const markup = await page.$eval("#searchform",form => form.outerHTML)
    const screenshot = await page.screenshot({type:"png"})
    const frame = JSON.stringify(await page.evaluate(() => ({
      nodes:[...document.querySelectorAll("#searchform, #searchform button")].map((el,i) =>
        ({tag:el.localName,parent:i-1,control:el.matches("button")})),
      viewport:[innerWidth,innerHeight]
    })))
    mkdirSync(base,{recursive:true,mode:0o700})
    mkdirSync(root,{mode:0o700})
    try {
      const dir = join(root,landing.id)
      mkdirSync(dir,{mode:0o700})
      const trace = {id:landing.id,url:landing.url,screen:page.viewport(),status:"public",httpStatus:200,comparison:rows,
        selectorDigest:selectorDigest(landing.selectors),outline:hash(frame),sanitizedMarkup:hash(markup),screenshot:hash(screenshot)}
      for (const [name,data] of Object.entries({"observation.json":JSON.stringify(trace),"resources.json":"[]",
        "elements.json.gz":gzipSync(frame),"screen.png":screenshot,"rendered.html.txt":markup})) {
        writeFileSync(join(dir,name),data,{mode:0o600})
      }
      expect(summarize(root)[0].selectorCoverage).toMatchObject({status:"compared",matched:1})
      expect(summarize(root)[0].screen).toEqual(page.viewport())
      expect(readFileSync(join(root,"index.html"),"utf8")).toContain("Layout viewport " + JSON.parse(frame).viewport.join(" × "))
      expect(readFileSync(join(root,"index.html"),"utf8")).toContain("1 of " + rows.length + " recorded selectors match")
      expect(readFileSync(join(root,"observations.json"),"utf8")).toContain("home-wikipedia")
    } finally { rmSync(root,{recursive:true,force:true}) }
    await page.evaluate(() => {
      const host = document.createElement("gws-search-header-trigger")
      document.body.append(host)
      const trigger = document.createElement("button")
      trigger.className = "AiSearchTrigger_searchTriggerButton"
      trigger.setAttribute("aria-label","Open search")
      trigger.setAttribute("aria-expanded","false")
      trigger.textContent = "Open search"
      host.append(trigger)
      const outer = host.attachShadow({mode:"open"})
      const input = document.createElement("gws-ai-search-input")
      outer.append(document.createElement("slot"),input)
      input.style.opacity = "0"
      trigger.addEventListener("click",() => {
        input.style.opacity = "1"
        input.shadowRoot.querySelector("input").setAttribute("aria-expanded","true")
        trigger.setAttribute("aria-expanded","true")
      })
      const inner = input.attachShadow({mode:"open"})
      inner.innerHTML = '<form role="search"><div class="search-row"><div class="input-wrapper">' +
        '<input type="search" role="combobox" value="unsaved-text" autocomplete="off" aria-label="Search" aria-controls="search-listbox" aria-autocomplete="list" aria-expanded="false"></div>' +
        '<button class="close-button" type="button" aria-label="Close search">Close search</button></div></form>' +
        '<form><span>Private field</span><input type="password" value="never-export"></form>' +
        '<script type="application/json">never-export</script><a href="https://example.invalid" onclick="neverExport()">Link</a>'
      const closed = document.createElement("div")
      document.body.append(closed)
      closed.attachShadow({mode:"closed"}).innerHTML = '<button id="closed-control">not-exported</button>'
    })
    const mail = primary.find(page => page.id === "gmail")
    const inRoots = await page.evaluate(compareControls,mail.selectors)
    for (const slot of ["public search","close search"]) {
      const found = inRoots.find(c => c.slot === slot)
      expect(found).toMatchObject({visible:1,matches:1,transparent:1,shadowHosts:["gws-search-header-trigger","gws-ai-search-input"]})
    }
    expect(await openWorkspaceSearch(page)).toMatchObject({status:"open",expanded:"true",pointerTargets:["public search","close search"]})
    const opened = await page.evaluate(compareControls,mail.selectors)
    expect(opened.some(c => c.transparent)).toBe(false)
    expect(opened.find(c => c.slot === "public search").changed).toEqual(["aria-expanded"])
    expect(await openWorkspaceSearch(page)).toEqual({status:"no trigger"})
    const outside = await page.evaluate(compareControls,[
      {selector:"gws-search-header-trigger form[role=search]",tag:"form"},{selector:"#closed-control",tag:"button"}
    ])
    expect(outside.map(c => c.visible)).toEqual([0,0])
    const snapshot = await inspectDocument(page)
    expect(snapshot.nodes.filter(row => row.tag === "#open-shadow-root")).toHaveLength(2)
    expect(snapshot.publicHTML.match(/<template shadowrootmode="open">/g)).toHaveLength(2)
    expect(snapshot.publicHTML).toContain('aria-controls="search-listbox"')
    expect(snapshot.publicHTML).not.toMatch(/<script|never-export|Private field|unsaved-text|https:|onclick|not-exported|value=/i)
    const {icons} = JSON.parse(readFileSync(new URL("../emulators/marks/instagram-profile.json",import.meta.url),"utf8"))
    expect(Object.keys(icons)).toHaveLength(10)
    expect(Object.values(icons).join("")).not.toMatch(/(?:script|style|href|[ ]on[a-z]+[ ]*=|foreignObject|data:|url\()/i)
    await page.setContent('<section><div class="_acum">'+Object.values(icons).join("")+"</div></section>")
    const verified = await page.evaluate(compareProfileGraphics,icons)
    expect(verified.map(row => row.status)).toEqual(Array(10).fill("matched"))
    await page.$eval('svg[aria-label=Instagram] path',el => el.setAttribute("d","M0 0"))
    await page.$eval('svg[aria-label=Clip]',el => el.remove())
    const drift = await page.evaluate(compareProfileGraphics,icons)
    expect(drift.filter(row => row.status !== "matched")).toEqual([{label:"Instagram",status:"changed"},{label:"Clip",status:"missing"}])
    expect(requests).toEqual([])
  } finally { await closeBrowser(browser) }
},150000)
