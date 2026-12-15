import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve, join } from "node:path"
import { gzipSync } from "node:zlib"
import puppeteer, { KnownDevices } from "puppeteer-core"
import { closeBrowser } from "./close-browser.ts"
import { inspectDocument, openWorkspaceSearch } from "./snapshot.mjs"
import { compareControls, compareProfileGraphics, examples, primary, referenceDevice, referenceViewport, selectorDigest, summarize } from "./observations.mjs"

const approved = {
  craigslist:"https://sfbay.craigslist.org", linkedin:"https://www.linkedin.com", x:"https://x.com",
  tiktok:"https://www.tiktok.com", instagram:"https://www.instagram.com", facebook:"https://www.facebook.com",
  chase:"https://www.chase.com", youtube:"https://www.youtube.com", spotify:"https://open.spotify.com",
  instacart:"https://www.instacart.com", uber:"https://www.uber.com/us/en/ride/", taskrabbit:"https://www.taskrabbit.com",
  wikipedia:"https://en.wikipedia.org/wiki/Main_Page", google:"https://www.google.com",cloudflare:"https://www.cloudflare.com",
  gmail:"https://workspace.google.com/products/gmail/",gcal:"https://workspace.google.com/products/calendar/"
}
const digest = bytes => createHash("sha256").update(bytes).digest("hex")
const json = (file,value) => writeFileSync(file,JSON.stringify(value,null,2) + "\n")
const {screen,args} = referenceViewport(process.argv.slice(2))
process.umask(0o077)
const root = resolve(import.meta.dirname,"../.cache/public",new Date().toISOString().replace(/[:.]/g,"-"))
const extended = args[0] === "--examples"
const requested = args.slice(extended ? 1 : 0)
const pages = extended ? examples : primary
const allowed = extended ? new Map([
  ["yt-public","www.youtube.com"],["yt-search","www.youtube.com"],["yt-watch","www.youtube.com"],
  ["tt-public","www.tiktok.com"],["ig-public","www.instagram.com"],["fb-public","www.facebook.com"],
  ["ln-public","www.linkedin.com"],["calendar-widget","calendar.google.com"],["wiki-solar","en.wikipedia.org"],["wiki-search","en.wikipedia.org"],
  ["cf-public","developers.cloudflare.com"],["sp-search","open.spotify.com"],
  ["tr-furniture","www.taskrabbit.com"],["ic-apples","www.instacart.com"],["ic-product","www.instacart.com"]
]) : new Map()
const targets = requested.length ? [...new Set(requested)] : pages.map(s => s.id)
if (targets.some(id => extended ? !allowed.has(id) || !pages.some(p => p.id === id) : !Object.hasOwn(approved,id))) throw new Error("Choose IDs from the public website catalog.")
mkdirSync(root,{recursive:true})
process.stdout.write(root + "\n")

const browser = await puppeteer.launch({...(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:"chrome"}),timeout:150000,protocolTimeout:120000})
try {
  for (const id of targets) {
    const original = pages.find(r => r.id === id)
    const target = extended ? original.url : approved[id]
    const url = new URL(target)
    if (original.url !== target || url.protocol !== "https:" || url.port || url.username || url.password ||
        (extended && url.hostname !== allowed.get(id))) throw new Error("Public origin mismatch for " + id)
    const folder = join(root,id)
    mkdirSync(folder)
    const context = await browser.createBrowserContext()
    const info = {id,url:target,at:new Date().toISOString(),browser:await browser.version(),screen,status:"unknown"}
    try {
      const page = await context.newPage()
      const device = referenceDevice(id,screen)
      if (device) {
        await page.emulate({...KnownDevices[device],viewport:screen})
        info.device = device + ", " + screen.width + " × " + screen.height
      } else await page.setViewport(screen)
      await page.setBypassServiceWorker(true)
      page.setDefaultTimeout(60000)
      await page.setRequestInterception(true)
      page.on("request",req => {
        if (req.isInterceptResolutionHandled()) return
        const url = new URL(req.url())
        if (!["GET","HEAD","OPTIONS"].includes(req.method()) || !["https:","data:","blob:"].includes(url.protocol)) return req.abort()
        if (extended && (req.resourceType() === "media" || req.isNavigationRequest() && url.origin !== new URL(target).origin))
          return req.abort()
        if (req.isNavigationRequest() && req.frame() === page.mainFrame() &&
          !(url.origin === new URL(target).origin || (id === "craigslist" && url.hostname === "www.craigslist.org"))) return req.abort()
        return req.continue()
      })
      const resources = []
      const pending = []
      page.on("response",res => {
        const type = res.request().resourceType()
        if (!["script","stylesheet","document"].includes(type) || res.status() !== 200) return
        if (type === "document" && res.request().frame() !== page.mainFrame()) return
        pending.push(res.content().then(bytes => {
          resources.push({type,bytes:bytes.length,sha256:digest(bytes)})
        }).catch(() => { resources.push({type,unavailable:true}) }))
      })
      const response = await page.goto(target,{timeout:90000,waitUntil:"domcontentloaded"})
      info.httpStatus = response?.status()
      if (!response?.ok()) { info.status = "blocked"; continue }
      await page.waitForNetworkIdle({idleTime:600,timeout:8000}).catch(()=>{})
      if (id === "yt-watch") await page.waitForSelector("#movie_player video",{visible:true,timeout:12000}).catch(() => {})
      if (original.selectors.length) {
        info.selectorDigest = selectorDigest(original.selectors)
        info.comparison = await page.evaluate(compareControls,original.selectors)
      }
      if (id === "ig-public" && new URL(page.url()).origin === url.origin) {
        const {icons} = JSON.parse(readFileSync(new URL("../emulators/marks/instagram-profile.json",import.meta.url),"utf8"))
        info.profileIcons = await page.evaluate(compareProfileGraphics,icons)
      }
      const {publicHTML,...frame} = await inspectDocument(page)
      if (/<script[ >]|<input[^>]+type="(?:hidden|password|email)"| (?:value|href|src|srcset|on[a-z]+|action)="/i.test(publicHTML))
        throw new Error("Unexpected interactive content in public HTML.")
      if (!page.url().startsWith("https:")) { info.status = "blocked"; continue }
      writeFileSync(join(folder,"rendered.html.txt"),publicHTML,{mode:0o600})
      info.sanitizedMarkup = digest(publicHTML)
      info.finalOrigin = new URL(page.url()).origin
      const screenshot = await page.screenshot({type:"png",captureBeyondViewport:false})
      await Promise.allSettled(pending)
      const content = JSON.stringify(frame)
      writeFileSync(join(folder,"screen.png"),screenshot)
      writeFileSync(join(folder,"elements.json.gz"),gzipSync(content))
      json(join(folder,"resources.json"),resources)
      info.document = resources.find(r => r.type === "document")?.sha256 ?? null
      info.outline = digest(content)
      info.screenshot = digest(screenshot)
      info.elements = frame.nodes.length
      info.controls = frame.nodes.filter(n => n.control).length
      info.status = info.controls ? "public" : "incomplete"
      if (id === "gmail" && new URL(page.url()).origin === url.origin) {
        const panel = await openWorkspaceSearch(page).catch(() => ({status:"unavailable"}))
        if (panel.status === "open" && new URL(page.url()).origin === url.origin) {
          const expandedChecks = original.selectors.filter(c => panel.pointerTargets.includes(c.slot)).map(c =>
            c.slot === "public search" ? {...c,attrs:{...c.attrs,"aria-expanded":"true"}} : c)
          const rows = await page.evaluate(compareControls,expandedChecks)
          const image = await page.screenshot({type:"png",captureBeyondViewport:false})
          writeFileSync(join(folder,"search-open.png"),image)
          info.searchPanel = {...panel,comparison:rows,screenshot:digest(image)}
        } else info.searchPanel = {status:panel.status === "open" ? "unavailable" : panel.status}
      }
    } catch (error) {
      info.status = "unavailable"
      info.failure = error.name
      process.stderr.write(id + " " + error.message.slice(0,100) + "\n")
    } finally {
      json(join(folder,"observation.json"),info)
      process.stdout.write([id,info.status,info.httpStatus,info.elements,info.controls].join(" ") + "\n")
      await context.close()
    }
  }
} finally { await closeBrowser(browser) }
summarize(root)
process.stdout.write("Local public reference report " + join(root,"index.html") + "\n")
