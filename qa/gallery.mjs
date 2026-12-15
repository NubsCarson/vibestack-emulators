// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
// spec/index.md, "Story: Review and confirm"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import puppeteer from "puppeteer-core"
import { closeBrowser } from "./close-browser.ts"
import { startTwins } from "../src/server.ts"

const root = resolve(import.meta.dirname,"../dist/gallery")
const screens = [{name:"Desktop",width:1440,height:900},{name:"Mobile",width:390,height:844}]
const run = "?run=gallery"
const areas = {sfbay:"SF bay area",seattle:"seattle-tacoma",portland:"portland",austin:"austin"}
const records = []
const problems = []
const tokens = readFileSync(resolve(import.meta.dirname,"../src/styles.css"),"utf8").match(/:root \{[^}]*\}/)[0]
const escape = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;")

function reachability() {
  const action = 'button,a[href],summary,select,textarea,input:not([type=hidden]),[role=button],[role=tab],[role=menuitem],[role=link],[role=checkbox],[contenteditable=true]'
  const scope = document.querySelector("dialog:modal") ?? document
  let pointer = 0
  let keyboard = 0
  const blocked = []
  const describe = el => el && {
    tag:el.localName,id:el.id,action:el.getAttribute("data-action"),
    label:el.getAttribute("aria-label") || el.title || el.innerText?.trim().slice(0,60)
  }
  function reachable(control) {
    const accepts = el => control.contains(el) || el?.closest("label")?.control === control
    let obstacle
    for (const rect of control.getClientRects()) {
      const x = rect.x + rect.width / 2
      const y = rect.y + rect.height / 2
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
      obstacle = document.elementFromPoint(x,y)
      if (accepts(obstacle)) return true
    }
    return obstacle
  }
  for (const el of scope.querySelectorAll(action)) {
    if (el.matches(":disabled,[aria-disabled=true]") || el.closest("[inert],[hidden]") || !el.checkVisibility({visibilityProperty:true})) continue
    const {width,height} = el.getBoundingClientRect()
    if (!width || !height) continue
    const skip = el.matches('a[href^="#"]') && /^(?:Skip to |Jump to |Skip Navigation$)/.test(el.textContent.trim())
    const handle = el.matches("input[type=range]") && el.closest('[data-testid="LayoutResizer__resize-bar"]')
    if (skip || handle) el.focus()
    const pointerTarget = handle || el
    let target = reachable(pointerTarget)
    if (target !== true) {
      pointerTarget.scrollIntoView({block:"center",inline:"center",behavior:"instant"})
      target = reachable(pointerTarget)
    }
    if (target !== true || (skip || handle) && (document.activeElement !== el || el.tabIndex < 0) ||
      skip && (!el.hash || !document.getElementById(el.hash.slice(1)))) {
      blocked.push({control:describe(el),hit:target === true ? "unusable keyboard control" : describe(target)})
    } else if (skip) keyboard++
    else pointer++
    if (skip || handle) el.blur()
  }
  return {pointer,keyboard,blocked}
}

async function capture(page,url,id,stage,title) {
  assert.ok(!records.some(row => row.id === id && row.stage === stage),id + " " + stage)
  const record = {id,stage,title,frames:[]}
  const month = id === "gcal" && stage === "month"
  const expanded = stage === "embed" || month
  for (const {name,width,height} of screens) {
    await page.setViewport({width,height,deviceScaleFactor:1})
    const target = url+run+(expanded ? "#calendar-widget" : "")
    if (expanded || new URL(page.url()).hash) await page.goto("about:blank")
    const response = await page.goto(target,{waitUntil:"load"})
    assert.equal(response?.status(),200,id+" "+stage)
    assert.equal(page.url(),target)
    if (expanded) assert.ok(await page.$("#calendar-widget:target"))
    if (month) {
      const view = name === "Mobile" ? "Schedule" : "Month"
      await page.click(`#calendar-widget:target ::-p-aria([role="button"][name="${view}"])`)
      await page.click('#calendar-views ::-p-aria([role="menuitem"][name="Month"])')
      const grid = '#calendar-widget:target .Kr9IMe:not([hidden]) [role="grid"][aria-label="December 2026"]'
      await page.waitForSelector(grid,{visible:true})
      assert.ok(await page.$("#calendar-widget:target #results[hidden]"))
      assert.equal((await page.$$(grid+' [role="gridcell"]')).length,35)
      const planning = await page.$eval(grid+' ::-p-aria([role="button"][name="Planning meeting"])',el =>
        [el.dataset.eventid,el.dataset.story,el.dataset.quint,el.dataset.action])
      assert.deepEqual(planning,["planning",'spec/index.md, "Story: Find and select"',"selectItem","selectItem"])
    }
    if (id === "craigslist" && (stage.startsWith("city-") || stage.startsWith("post-"))) {
      const label = areas[stage.split("-")[1]]
      const picker = width === 390 && stage.startsWith("city-") ? ".cl-mobile-homepage .cl-left-group button.location-button" : "button.cl-goto-location-picker"
      assert.equal(await page.$eval(picker + ' .label',el => el.textContent),label)
      assert.equal(await page.$eval(picker,el => el.getAttribute("popovertarget")),"cl-cities")
      if (stage.startsWith("post-")) {
        assert.equal(await page.$eval("#post-ad",el => el.getAttribute("aria-label")),label)
        for (const field of ["select[name=category]","input[name=detail]","input[name=compensation]","textarea[name=text]"])
          assert.ok(await page.$("#post-ad "+field),id+" "+stage+" "+field)
      }
    }
    if (id === "spotify" && stage === "browse") {
      const browse = '::-p-aria([role="button"][name="Browse"])'
      await page.click(browse)
      await page.waitForSelector('#sp-browse:not([hidden]) [data-view="podcasts"]',{visible:true})
      assert.equal(await page.$eval(browse,el => el.getAttribute("aria-pressed")),"true")
      if (name === "Mobile") {
        const field = '#sp-browse ::-p-aria([role="button"][name="Search"])'
        assert.equal(await page.$eval(field,el=>el.innerText.trim()),"What do you want to play?")
        assert.equal(await page.$eval(field,el=>el.getAttribute("data-testid")),"search")
        const music = await page.$eval('#sp-browse ::-p-aria([role="button"][name="Music"])',el =>
          [el.dataset.story,el.dataset.quint,el.dataset.action])
        assert.deepEqual(music,['spec/index.md, "Story: Find and select"',"search","search"])
      }
    }
    if (id === "linkedin") {
      if (stage === "jobs") assert.equal((await page.$$(".jobs-list [data-job-id]")).length,2)
      if (stage === "job") assert.ok(await page.$(".job-view .easy-apply select[name=email]"))
      if (stage === "review") assert.ok(await page.$('.job-view [aria-label="Review your application"] [data-quint=checkout]'))
      if (stage === "confirmation") {
        assert.ok(await page.$('.job-view .receipt [role=status] [role="img"][aria-label="Application submitted"]'))
        assert.equal(await page.$eval(".job-view .receipt [role=status] strong",el => el.innerText),"Frontend engineer")
      }
    }
    const checks = await page.evaluate(async () => {
      await document.fonts.ready
      const empty = [...document.querySelectorAll("button,a[href],[role=button]")].filter(node =>
        node.getClientRects().length && !node.closest('[inert],[aria-hidden="true"]') && !node.innerText?.trim() &&
        !node.getAttribute("aria-label") && !node.getAttribute("aria-labelledby") && !node.getAttribute("title") &&
        !node.querySelector('img[alt]:not([alt=""]),svg title'))
      const controls = [...document.querySelectorAll("[data-action]")].filter(el => el.getClientRects().length && !el.closest("[hidden],[inert]"))
      const unbound = controls.filter(el => !el.hasAttribute("data-quint") || !el.getAttribute("data-story")?.startsWith('spec/index.md, "Story: '))
      const badge = document.querySelector(".bar strong")
      const label = document.createRange()
      if (badge?.lastChild) label.selectNodeContents(badge.lastChild)
      const bounds = label.getBoundingClientRect()
      const visible = badge && getComputedStyle(badge).visibility === "visible" && bounds.width > 60 && bounds.height >= 12 &&
        bounds.x >= 0 && bounds.y >= 0 && bounds.right <= window.innerWidth && bounds.bottom <= window.innerHeight
      return {
        width:window.innerWidth,
        overflow:document.documentElement.scrollWidth-window.innerWidth,
        actions:[...new Set(controls.map(el => el.getAttribute("data-action")))].sort(),
        unbound:unbound.map(el => [el.localName,el.getAttribute("data-action")]),
        brokenImages:Array.from(document.images).filter(image => !image.complete || !image.naturalWidth).length,
        unnamed:empty.map(node=>[node.localName,node.className]),
        credentialFields:document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"],input[autocomplete^="cc-"]').length,
        simulation:visible ? badge.innerText : null,
        hasContent:Boolean(document.querySelector('main,body#store.instacart #store-wrapper[role="main"],body.youtube :is(ytd-search,ytd-watch-flexy,ytd-browse)[role="main"],body.facebook .fb-profile[role="main"],body.tiktok #app .tt-main[role="main"]')?.innerText.trim())
      }
    })
    const file = id+"-"+stage+"-"+width+".png"
    if (checks.width !== width || checks.overflow > 1 || checks.brokenImages || checks.unnamed.length || checks.unbound.length ||
      checks.credentialFields || checks.simulation !== "Local simulation" || !checks.hasContent)
      problems.push({file,checks})
    const frameHeight = month ? await page.evaluate(() => document.documentElement.scrollHeight) : height
    const image = await page.screenshot({type:"png",path:resolve(root,file),fullPage:month})
    const reach = await page.evaluate(reachability)
    if (!reach.pointer || reach.blocked.length) problems.push({file,reach})
    if (id === "instacart" && (stage === "search" || stage === "detail")) {
      assert.ok(reach.keyboard >= 1,file)
      await page.focus('#skip_navigation_link[href="#store-wrapper"]')
      await page.keyboard.press("Enter")
      await page.waitForSelector("#store-wrapper:focus",{visible:true})
      assert.equal(page.url(),target)
      assert.ok(await page.$eval("#store-wrapper",el => el.innerText.trim().length > 0),file)
    }
    record.frames.push({name,width,height:frameHeight,file,sha256:createHash("sha256").update(image).digest("hex"),checks:{...checks,reach}})
  }
  records.push(record)
}

function render(sites,browser) {
  function block(row) {
    return `<div class="pair" id="${row.id}-${row.stage}"><h3><a href="#${row.id}-${row.stage}">${escape(row.title)}</a></h3>${row.frames.map(f => `<figure>
      <a href="${f.file}"><img width="${f.width}" height="${f.height}" alt="${escape(row.title)} · ${f.name}" loading="lazy" src="${f.file}"></a>
      <figcaption>${f.name} · ${f.width} × ${f.height}<br>${f.checks.reach.pointer} pointer targets${f.checks.reach.keyboard ? " · " + f.checks.reach.keyboard + " skip link" : ""}</figcaption>
      ${f.checks.actions.length ? `<details><summary>Controls on this page</summary><code>${f.checks.actions.map(escape).join(" · ")}</code></details>` : ""}</figure>`).join("")}</div>`
  }
  const sections = [{id:"directory",title:"Websites"},...sites]
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'">
    <title>Website gallery · Local simulation</title>
    <style>
    ${tokens}
    *{box-sizing:border-box}html{scroll-padding-top:var(--space-5)}body{margin:0}
    header{display:flex;align-items:center;flex-wrap:wrap;gap:var(--space-3) var(--space-5);padding:var(--space-5) 4vw;background:var(--chrome);color:var(--on-chrome)}
    header p{margin:0;font-size:var(--text-sm);opacity:.8}header a{color:var(--chrome-accent)}
    h1,h2,h3{margin:0}h1{margin-right:auto;font-size:var(--text-xl);letter-spacing:-.02em}h2{font-size:var(--text-lg);letter-spacing:-.01em}h3{grid-column:1/-1;font-size:var(--text-md);font-weight:600}
    a{color:var(--accent);text-underline-offset:3px}:focus-visible{outline:3px solid var(--focus);outline-offset:3px}
    .wrap{display:grid;grid-template-columns:172px minmax(0,1fr);gap:3vw;max-width:1700px;margin:auto;padding:var(--space-5) 4vw}
    nav{align-self:start;position:sticky;top:var(--space-4);max-height:calc(100vh - 2 * var(--space-4));overflow:auto;padding:var(--space-1)}
    nav a{display:block;padding:var(--space-1) var(--space-2);border-radius:var(--radius-sm);text-decoration:none;font-weight:550;font-size:var(--text-sm)}
    nav a:is(:hover,:focus-visible){background:var(--sunken)}section{margin:0 0 var(--space-7)}section+section{border-top:1px solid var(--line);padding-top:var(--space-5)}
    .heading{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap}
    .pair{display:grid;grid-template-columns:minmax(0,144fr) minmax(155px,39fr);align-items:start;gap:var(--space-4);margin-top:var(--space-4);padding:var(--space-4);border:1px solid var(--line);border-radius:var(--radius-lg);background:var(--surface)}
    details{margin-top:6px;font-size:13px}summary{cursor:pointer}code{overflow-wrap:anywhere;font-size:12px;line-height:1.7}
    .pair h3 a{color:inherit;text-decoration:none}.pair h3 a:hover{text-decoration:underline}
    figure{margin:0;min-width:0}figure a{display:block}img{display:block;width:100%;height:auto;border:1px solid var(--line)}figcaption{margin-top:var(--space-2);font-size:var(--text-sm);color:var(--muted)}
    @media(max-width:950px){.wrap{display:block}nav{position:static;max-height:none;display:flex;flex-wrap:wrap;margin-bottom:var(--space-6)}}
    @media(max-width:640px){.pair{grid-template-columns:minmax(0,1fr);padding:var(--space-3)}.pair figure+figure{max-width:260px;justify-self:center}}
    </style></head><body><header id="top"><h1>Website gallery</h1><p>${escape(browser)} · <a href="checks.json">checks.json</a></p></header>
    <div class="wrap"><nav aria-label="Gallery">${sections.map(s => `<a href="#${s.id}">${escape(s.title)}</a>`).join("")}</nav>
    <main>${sections.map(s => `<section id="${s.id}"><div class="heading"><h2>${escape(s.title)}</h2><a href="#top">Back to top</a></div>
      ${records.filter(r => r.id === s.id).map(block).join("")}</section>`).join("")}</main></div></body></html>`
}

mkdirSync(root,{recursive:true})
const server = await startTwins({port:0})
let browser
try {
  browser = await puppeteer.launch({...(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:"chrome"}),timeout:150000,protocolTimeout:150000})
  const page = await browser.newPage()
  page.setDefaultTimeout(90000)
  page.on("pageerror",error => problems.push(String(error)))
  page.on("response",res => { if (res.status() >= 400) problems.push({path:new URL(res.url()).pathname,status:res.status()}) })
  await page.setRequestInterception(true)
  page.on("request",req => {
    if (new URL(req.url()).origin === server.origin || req.url().startsWith("data:image/svg+xml")) return req.continue()
    problems.push("Unexpected network request")
    return req.abort()
  })
  const {sites} = await (await fetch(server.origin+"/api/catalog"+run)).json()
  assert.equal(sites.length,17)
  assert.equal(new Set(sites.map(site => site.id)).size,17)
  await capture(page,server.origin+"/","directory","home","Websites")
  const review = {
    linkedin:{email:"riley@example.test",phone:"555 0101",resume:"Riley_Park_Resume.pdf"},
    chase:{date:"2026-12-18"},
    instacart:{slot:"Today 4–6 pm"},
    uber:{pickup:"Home",tier:"UberX"},
    taskrabbit:{hours:"1",date:"2026-12-18",time:"10:30"}
  }
  for (const {id,path,apiPath,title,actions} of sites) {
    assert.match(id,/^[a-z]+$/)
    assert.equal(path,"/sites/"+id+"/")
    assert.equal(apiPath,"/api/"+id)
    const action = async data => {
      const result = await fetch(server.origin+apiPath+"/actions"+run,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)})
      assert.equal(result.status,200,id+" "+data.action)
      return result.json()
    }
    const url = server.origin+path
    if (id === "wikipedia") await capture(page,url,"directory","signin","Sign in")
    await action({action:"signIn"})
    if (id === "wikipedia") await capture(page,url,"directory","verify","Two-step verification")
    const state = await action({action:"verify",approved:true})
    await capture(page,url,id,"home",title+" · Home")
    if (id === "craigslist") for (const [area,label] of Object.entries(areas)) {
      if (area !== "sfbay") await capture(page,url+area+"/",id,"city-"+area,title+" · "+label)
      await capture(page,url+area+"/post",id,"post-"+area,title+" · Post an ad in "+label)
    }
    if (id === "spotify") await capture(page,url,id,"browse",title+" · Browse all")
    if (id === "wikipedia") await capture(page,url+"wiki/Main_Page",id,"main-page",title+" · English main page")
    if (id === "gmail") await capture(page,url+"products/gmail/",id,"product",title+" · Product page")
    if (id === "gcal") await capture(page,url+"products/calendar/",id,"product",title+" · Product page")
    if (id === "gcal") {
      await capture(page,url,id,"embed",title+" · Expanded calendar")
      await capture(page,url,id,"month",title+" · Month")
    }
    if (id === "cloudflare") await capture(page,url+"about/",id,"about",title+" · Public home")
    if (id === "cloudflare") await capture(page,url+"dns/",id,"docs",title+" · DNS documentation")
    const item = state.results[0]
    const show = (stage,description,address = path) => {
      assert.ok(address.startsWith(path))
      return capture(page,server.origin+address,id,stage,title+" · "+description)
    }
    const found = await action({action:"search",q:item.title})
    assert.ok(found.results.some(row => row.id === item.id),id+" missing search result")
    await show("search","Search results")
    const opened = await action({action:id === "gmail" ? "readMessage" : "selectItem",item:item.id})
    assert.equal(opened.selected,item.id)
    await capture(page,url,id,"detail",title+" · "+item.title)
    if (actions.includes("profile")) {
      const person = await action({action:"profile",item:item.id})
      assert.equal(person.view,"profile")
      if (id === "linkedin") assert.equal(person.address,path+"in/maya-chen/")
      await show("profile",item.author,person.address)
    }
    if (actions.includes("review")) {
      let target = item
      if (id === "linkedin") {
        const results = await action({action:"search",keywords:"hybrid"})
        assert.deepEqual(results.jobs.map(job => job.id),["researcher","engineer"])
        target = results.jobs[1]
        await show("jobs","Hybrid jobs",path+"jobs/")
      }
      const selected = await action({action:"selectItem",item:target.id})
      assert.equal(selected.selected,target.id)
      if (id === "linkedin") {
        assert.equal(selected.address,path+"jobs/view/engineer/")
        await show("job",target.title,selected.address)
      }
      if (actions.includes("addToCart")) {
        const cart = await action({action:"addToCart",item:item.id})
        assert.deepEqual(cart.cart,[item.id])
        await show("cart","Cart")
      }
      const order = await action({action:"review",...review[id]})
      assert.ok(order.pending)
      assert.deepEqual(order.receipts,[])
      await show("review","Review",order.address)
      const receipt = await action({action:"checkout"})
      assert.equal(receipt.receipts.length,1)
      assert.equal(receipt.receipts[0].total,target.cents)
      if (id === "linkedin") {
        assert.equal(receipt.receipts[0].title,target.title)
        assert.ok(receipt.jobs.find(job => job.id === target.id)?.applied)
      }
      await show("confirmation","Confirmation",receipt.address)
    }
    if (actions.includes("messages")) {
      const inbox = await action({action:"messages"})
      assert.equal(inbox.view,"messages")
      await show("inbox","Message list")
      const message = inbox.messages[0]
      const thread = await action({action:"readMessage",item:message.id})
      assert.equal(thread.selected,message.id)
      assert.equal(thread.view,"thread")
      await show("thread","Read and reply")
      const editor = await action({action:"compose"})
      assert.equal(editor.view,"compose")
      await show("compose","Write a message")
    }
    const reset = await action({action:"reset"})
    assert.equal(reset.phase,"guest")
    assert.deepEqual(reset.history,[])
    process.stdout.write(id+" · desktop and mobile\n")
  }
  const version = await browser.version()
  const images = records.flatMap(record=>record.frames)
  assert.equal(records.filter(row => ["directory","signin","verify","home","detail"].includes(row.stage)).flatMap(row=>row.frames).length,74)
  const counts = Object.fromEntries(["search","profile","cart","review","confirmation","inbox","thread","compose","embed","month","docs","product","about","browse","jobs","job"].map(stage =>
    [stage,records.filter(row => row.stage === stage).length]))
  assert.deepEqual(counts,{search:17,profile:9,cart:1,review:5,confirmation:5,inbox:11,thread:11,compose:11,embed:1,month:1,docs:1,product:2,about:1,browse:1,jobs:1,job:1})
  assert.deepEqual(records.filter(row => row.stage.startsWith("city-") || row.stage.startsWith("post-")).map(row => row.stage),
    ["post-sfbay","city-seattle","post-seattle","city-portland","post-portland","city-austin","post-austin"])
  assert.deepEqual(records.filter(row => row.stage === "main-page").map(row => row.id),["wikipedia"])
  assert.deepEqual(records.filter(row => row.stage === "product").map(row => row.id),["gmail","gcal"])
  assert.deepEqual(records.filter(row => row.stage === "about").map(row => row.id),["cloudflare"])
  assert.deepEqual(records.filter(row => row.stage === "browse").map(row => row.id),["spotify"])
  assert.equal(images.length,248)
  assert.equal(new Set(images.map(image=>image.file)).size,images.length)
  const pointer = images.reduce((sum,frame) => sum + frame.checks.reach.pointer,0)
  const keyboard = images.reduce((sum,frame) => sum + frame.checks.reach.keyboard,0)
  writeFileSync(resolve(root,"checks.json"),JSON.stringify({version:1,browser:version,synthetic:true,pointer,keyboard,records,problems},null,2)+"\n")
  writeFileSync(resolve(root,"index.html"),render(sites,version))
  assert.deepEqual(problems,[])
  const grocery = records.filter(row=>row.id === "instacart" && ["search","detail"].includes(row.stage)).flatMap(row=>row.frames)
  assert.equal(grocery.length,4)
  assert.ok(grocery.every(frame=>frame.checks.hasContent && frame.checks.reach.keyboard >= 1))
  assert.ok(pointer >= images.length && keyboard >= 143)
  process.stdout.write("Verified "+images.length+" simulation views, "+pointer+" pointer targets and "+keyboard+" skip links in dist/gallery/index.html\n")
} finally {
  await closeBrowser(browser)
  await server.close()
}
