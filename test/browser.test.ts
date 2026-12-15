// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
// spec/index.md, "Story: Review and confirm"
import { afterAll, beforeAll, expect, test } from "vitest"
import { readFileSync } from "node:fs"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { closeBrowser } from "../qa/close-browser.ts"
import { startTwins } from "../src/server.ts"

type Observation = { id: string, observed: string[], searchControl?: string }
const observations: { sites: Observation[] } = JSON.parse(readFileSync(new URL("../research/public-surfaces.json", import.meta.url), "utf8"))
const bindings = new Map(readFileSync(new URL("../src/buttons.html", import.meta.url), "utf8").trim().split(/\r?\n/)
  .map(markup => [/data-quint="([^"]+)"/.exec(markup)![1], /data-story='([^']+)'/.exec(markup)![1]]))

let browser: Browser
let server: Awaited<ReturnType<typeof startTwins>>
type State = {
  site: string, run: string, version: string, phase: string, query: string, history: { kind: string, target: string, text: string, detail: string }[],
  selected: string, results: { id: string, author: string, title: string, body: string, links?: { item:string, profile?:string } }[], cart: string[], totalCents?: number,
  messages: { id: string, title: string, links:{list:string,thread:string} }[], actions: string[], view: string, pending: string,
  receipts: { title: string, description: string, total: number }[]
  address?: string, jobs?: { id: string, title: string, applied: boolean, path: string }[], people?: { handle: string, name: string, path: string }[]
}
const scenarios = [
  ["craigslist","bicycle"], ["linkedin","designer"], ["x","sky"], ["tiktok","sky"],
  ["instagram","sunrise"], ["facebook","picnic"], ["chase","electric"], ["youtube","solar"],
  ["spotify","moonlit"], ["instacart","apples"], ["uber","penn"], ["taskrabbit","assembly"],
  ["wikipedia","solar"], ["google","visitor"], ["cloudflare","lantern"], ["gmail","observatory"],
  ["gcal","planning"]
]

beforeAll(async () => {
  server = await startTwins({ port: 0 })
  browser = await puppeteer.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" })
}, 120000)
afterAll(async () => {
  await closeBrowser(browser)
  await server?.close()
}, 60000)

async function instrument(page: Page, origin: string) {
  const problems: string[] = []
  page.on("pageerror", error => problems.push(String(error)))
  page.on("requestfailed", req => problems.push(req.url() + " " + req.failure()?.errorText))
  await page.setRequestInterception(true)
  page.on("request", req => {
    if (new URL(req.url()).origin === origin || (req.resourceType() === "image" && req.url().startsWith("data:image/svg+xml"))) return req.continue()
    problems.push(req.url())
    return req.abort()
  })
  return problems
}

// spec/index.md, "Story: Exchange messages"
test("a browser reads a synthetic Signal thread, replays its receipt and receives a live reply", {timeout:60000}, async () => {
  const { startProvider } = await import("../emulators/providers.ts")
  const signal = await startProvider("signal")
  const context = await browser.createBrowserContext()
  try {
    const page = await context.newPage()
    const problems = await instrument(page,signal.origin)
    await page.goto(signal.origin+"/status")
    const result = await page.evaluate(async () => {
      const call = async (path: string, body?:object, expected = 200) => {
        const response = await fetch(path,{method:body ? "POST" : "GET",redirect:"error",
          headers:{"content-type":"application/json"},body:JSON.stringify(body)})
        if (response.status !== expected) throw new Error(path+" returned "+String(response.status))
        return response.json()
      }
      const [contact] = (await call("/search?q=river")).contacts
      const [message] = (await call("/messages?thread="+String(contact.id))).messages
      await call("/read",{messageId:message.id})
      const stream = new EventSource("/events?after=0")
      const next = (kind: string) => new Promise<MessageEvent<string>>((resolve,reject) => {
        stream.addEventListener(kind, event => resolve(event as MessageEvent<string>),{once:true})
        stream.onerror = () => reject(new Error("Interrupted Signal stream"))
      })
      try {
        const replay = await next("read")
        const delivery = next("message")
        const draft = {to:contact.id,text:"See you there",replyTo:message.id,clientMessageId:"browser"}
        const post = await call("/send",draft,201)
        const reply = await delivery
        const retry = await call("/send",draft)
        await call("/send",{...draft,to:"garden"},400)
        const stored = await call("/messages/"+String(post.id))
        const closed = new Promise<void>(resolve => { stream.onerror = () => { stream.close(); resolve() } })
        await call("/__control/reset",{})
        await closed
        return {read:JSON.parse(replay.data).read,ids:[replay.lastEventId,reply.lastEventId],
          delivered:JSON.parse(reply.data).id === post.id,once:retry.id === post.id,
          text:stored.text,replyTo:stored.replyTo,cursor:(await call("/status")).cursor}
      } finally { stream.close() }
    })
    expect(result).toEqual({read:true,ids:["1","2"],delivered:true,once:true,text:"See you there",replyTo:"m1",cursor:0})
    expect(problems).toEqual([])
  } finally {
    await context.close()
    await signal.stop()
  }
})

// spec/index.md, "Story: Exchange messages"
test("a browser retries a synthetic Slack alert and reads only its run's filtered deliveries", {timeout:60000}, async () => {
  const { startProvider } = await import("../emulators/providers.ts")
  const inbox = await startProvider("webhook-sink")
  const context = await browser.createBrowserContext()
  try {
    const page = await context.newPage()
    const problems = await instrument(page,inbox.origin)
    await page.goto(inbox.origin+"/events?run=preview")
    const proof = await page.evaluate(async () => {
      const post = (path:string,body:object) => fetch(path+"?run=preview",{method:"POST",redirect:"error",
        headers:{"content-type":"application/json"},body:JSON.stringify(body)})
      const arm = await post("/__control/response",{status:503,path:"/slack",retryAfter:0})
      if (!arm.ok) throw new Error("Could not set a synthetic failure")
      const payload = {text:"demo: deployment ready",extra:"hidden-alert-value"}
      const first = await post("/slack",payload)
      const retry = await post("/slack",payload)
      const {events} = await (await fetch("/events?run=preview")).json()
      const other = await (await fetch("/events?run=other")).json()
      await post("/__control/reset",{})
      const reset = await (await fetch("/events?run=preview")).json()
      return {statuses:[first.status,retry.status],retryAfter:first.headers.get("retry-after"),ack:await retry.text(),
        events,other:other.events,reset:reset.events}
    })
    expect(proof).toEqual({statuses:[503,200],retryAfter:"0",ack:"ok",events:[
      {id:1,path:"/slack",status:503,accepted:false,blocks:0,attachments:0,previews:["demo: deployment ready"]},
      {id:2,path:"/slack",status:200,accepted:true,blocks:0,attachments:0,previews:["demo: deployment ready"]}
    ],other:[],reset:[]})
    expect(problems).toEqual([])
  } finally {
    await context.close()
    await inbox.stop()
  }
})

const mobileWorkspaceTarget = (page:Page,selector:string) => page.$eval(selector,el => {
  const {x,y,width,height} = el.getBoundingClientRect()
  const {fontFamily,fontSize,fontWeight,lineHeight} = getComputedStyle(el)
  return {x,y:y-40,width,height,fontFamily,font:[fontSize,fontWeight,lineHeight],
    hit:el.contains(document.elementFromPoint(x+width/2,y+height/2))}
})

async function checkMobileWorkspaceHeader(page:Page,scope:string) {
  for (const [name,x,y,size] of [["Open menu",0,4,48],["Open search",342,10,36]] as const) {
    const control = scope+`::-p-aria([role="button"][name="${name}"])`
    expect(await mobileWorkspaceTarget(page,control),name).toEqual({
      x,y,width:size,height:size,fontFamily:"Arial",font:["13.3333px","400","normal"],hit:true
    })
  }
}

test.for(scenarios)("exercise every advertised control on %s", {timeout:240000}, async ([id,term],{task:journey}) => {
  const context = await browser.createBrowserContext()
  try {
    const page = await context.newPage()
    const problems = await instrument(page,server.origin)
    const run = "browser-" + id
    const root = server.origin + "/sites/" + id + "/?run=" + run
    const state = async (): Promise<State> => {
      const response = await fetch(server.origin + "/api/" + id + "/state?run=" + run)
      expect(response.status).toBe(200)
      return response.json() as Promise<State>
    }
    const verifyTask = async (completed: boolean, readOnly = false) => {
      const response = await fetch(server.origin + "/api/tasks?run=" + run)
      expect(response.status).toBe(200)
      const results = await response.json() as { run: string, tasks: { id: string, completed: boolean, instruction: string }[] }
      expect(results.run).toBe(run)
      expect(results.tasks).toHaveLength(17)
      const task = results.tasks.find(t => t.id === id)
      expect(task).toMatchObject({ completed, startPath:new URL(root).pathname + "?run=" + run })
      expect(await page.$eval(".mission p",el => el.textContent)).toContain(task!.instruction)
      expect(await page.$eval(".mission summary",el => el.textContent)).toBe(completed ? readOnly ? "Research complete" : "Task completed" : "Practice task")
    }
    const fromProvider = async (path: string) => {
      const response = await fetch(server.origin + path,{ headers:{ "x-vibestack-namespace":run } })
      expect(response.status).toBe(200)
      return response.json()
    }
    const body = () => page.$eval('main,body#store.instacart #store-wrapper[role=main],body.facebook .fb-profile[role=main],body.tiktok > #app > .short-app > .tt-main[role=main],body.youtube ytd-page-manager > [role=main]', el => (el as HTMLElement).innerText)
    const covered = new Set<string>()
    const steps: { action:string, control:string, tag:string, quint:string, story:string, status:number, phase:string, view:string }[] = []
    const fill = async (name: string, value: string) => {
      await page.locator(`[name="${name}"]:not([type=hidden])`).fill(value)
    }
    const linkedinCard = ["div","section","section","main","body","html"]
    const linkedinLogo = "nav__logo-link link-no-visited-state z-1 mr-auto min-h-[52px] flex items-center babybear:z-0 hover:no-underline focus:no-underline active:no-underline\n          "
    const linkedinNarrow = {
      logo:[linkedinLogo,["nav","header","body","html"]],
      jobs:["A","top-card-layout__cta mt-2 ml-1.5 h-auto babybear:flex-auto top-card-layout__cta--primary btn-md btn-primary",["div","div","div",...linkedinCard]],
      follow:["A","top-card-layout__cta mt-2 ml-1.5 h-auto babybear:flex-auto top-card-layout__cta--secondary btn-md btn-secondary",null,"ln-follow",true,"Follow",["div","div","div",...linkedinCard]],
      form:[true,"post",true,1],
      pile:["top-card-layout__footer mt-2","face-pile__text-container self-center",["span","li","ul","div",...linkedinCard]]
    }
    const linkedinWide = {
      logo:[linkedinLogo + " babymamabear:mr-3",["nav","header","body","html"]],
      jobs:linkedinNarrow.jobs,
      follow:["BUTTON",null,"button","",false,"Follow",["form","div","div","div",...linkedinCard]],
      form:[false,"post",true,1],
      pile:[null,"face-pile__text-container self-center",["span","li","ul","div","div",...linkedinCard]]
    }
    const linkedinLayout = async (width: number) => {
      await page.waitForSelector(width <= 640 ? ".ln-profile .top-card-layout__cta-container > a[data-action=follow]" : ".ln-profile .top-card-layout__cta-container > form:not([hidden]) > button[data-action=follow]")
      return page.evaluate(() => {
        const path = (el: Element) => {
          const chain: string[] = []
          for (let node = el.parentElement; node; node = node.parentElement) chain.push(node.tagName.toLowerCase())
          return chain
        }
        const here = location.href.split("#")[0]
        const logo = document.querySelector("body > header > nav[aria-label=Primary] > a.nav__logo-link")!
        const jobs = document.querySelector(".ln-profile .top-card-layout__cta--primary")!
        const follow = document.querySelector(".ln-profile .top-card-layout__cta-container [data-action=follow]")!
        const form = document.getElementById("ln-follow") as HTMLFormElement
        const pile = document.querySelector(".ln-profile a.face-pile")!
        return {
          logo:[logo.getAttribute("class"),path(logo)],
          jobs:[jobs.tagName,jobs.getAttribute("class"),path(jobs)],
          follow:[follow.tagName,follow.getAttribute("class"),follow.getAttribute("type"),follow.getAttribute("data-submit"),follow instanceof HTMLAnchorElement && new URL(follow.href).origin === location.origin && follow.href === here,follow.getAttribute("aria-label"),path(follow)],
          form:[form.hidden,form.method,form.action === here,document.querySelectorAll(".ln-profile [data-action=follow]").length],
          pile:[pile.closest("ul")!.parentElement!.getAttribute("class"),pile.querySelector(".face-pile__text")!.parentElement!.getAttribute("class"),path(pile)]
        }
      })
    }
    const facebookMenuItem = (name:string) => `#profile-options[role=menu] ::-p-aria([role="menuitem"][name="${name}"])`
    const step = async (name: string, action: string, status = 200, at?: string, reaction?: "Enter" | "Space" | "click") => {
      const quint = bindings.has(action) ? action : "participate"
      const story = bindings.get(quint)
      const listing = id === "craigslist" && action === "selectItem"
      const grocery = id === "instacart" && action === "selectItem" ? await state() : undefined
      const product = grocery?.view === "home" && !!grocery.query
      const message = id === "instagram" && name === "Message" || id === "gmail" && ["Compose","Send (Ctrl-Enter)"].includes(name)
      const clip = id === "tiktok" && name === "Watch in full screen"
      const option = id === "taskrabbit" && name === "Furniture Assembly" || id === "x" && name === "Home"
      const selector = id === "facebook" && name === "Open latest post" ? facebookMenuItem(name)
        : `::-p-aria([role="${listing || option ? "link" : "button"}"][name="${name}"])`
      const scope = product ? ".ic-shelf ul.e-2asy9h " : id === "cloudflare" && name === "Search" ? "form[role=search] " : ""
      const button = await page.$(scope + selector)
      if (!button) throw new Error(`${id} expected ${name} on ${await body()}`)
      const [tag,binding,event,operation] = await button.evaluate(el => [el.tagName,el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")] as const)
      expect([tag,binding,event,operation])
        .toEqual([listing || option || product ? "A" : message || clip || reaction ? "DIV" : id === "google" && (name === "Google Search" || name === "I'm Feeling Lucky") ? "INPUT" : "BUTTON",story,quint,action])
      const grocerySearch = id === "instacart" && action === "search" && name === "Search"
      if (grocerySearch) {
        await page.evaluate(async () => { await document.fonts.ready })
        expect(await button.evaluate(el => el.matches('form[role="search"] button[type=submit]'))).toBe(true)
      }
      const [navigation] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),
        message ? button.press("Enter") : reaction && reaction !== "click" ? button.press(reaction)
          : grocerySearch ? button.asLocator().click() : button.click()])
      expect(navigation?.status(), `${name} on ${id}`).toBe(status)
      if (status === 200) covered.add(action)
      const current = await state()
      expect(page.url()).toBe(at ?? (current.address ? server.origin + current.address + "?run=" + run : root))
      expect(current.site).toBe(id)
      expect(current.run).toBe(run)
      steps.push({action,control:name,tag,quint:event!,story:binding!,status:navigation!.status(),phase:current.phase,view:current.view})
      return current
    }
    const home = () => step(id === "gmail" ? "Inbox" : "Home","search")
    // spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
    let sharedAddress = ""
    let resultsLink = ""
    const selectedLink = async (label:string,expected:string) => {
      const dialog = "dialog#social-link[open]"
      expect(await page.$eval(dialog + " h2",el => el.textContent)).toBe(label)
      const input = dialog + ' input[aria-label="Local link"]'
      expect(await page.$eval(input,el => document.activeElement === el)).toBe(true)
      expect(await page.$$eval(dialog + " button",buttons => buttons.map(el => {
        const box = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(box.x + box.width / 2,box.y + box.height / 2))
      }))).toEqual([true,true])
      await page.keyboard.press("End")
      await page.click(dialog + ' ::-p-aria([role="button"][name="Select link"])')
      const address = await page.$eval(input,el => {
        const field = el as HTMLInputElement
        return [field.readOnly,field.value,field.selectionStart,field.selectionEnd] as const
      })
      expect(address).toEqual([true,expected,0,expected.length])
      if (label === "Share profile") await page.click(dialog + ' button[aria-label=Close]')
      else await page.keyboard.press("Escape")
      expect(await page.$(dialog)).toBeNull()
      return address[1]
    }
    const open = async (row: State["results"][number]) => {
      const next = await step(row.title, id === "gmail" ? "readMessage" : "selectItem")
      expect(next.selected).toBe(row.id)
      expect(await body()).toContain(row.title)
    }
    await page.goto(server.origin + "/?run=" + run)
    if (id !== "tiktok") {
      const asset = await page.$eval(`a.tile.${id} img`,el => [(el as HTMLImageElement).naturalWidth,(el as HTMLImageElement).naturalHeight])
      for (const size of asset) expect(size).toBeGreaterThan(0)
    }
    const link = await page.$(`a[href="/sites/${id}/?run=${run}"]`)
    expect(link).toBeTruthy()
    await Promise.all([page.waitForNavigation({waitUntil:"load"}),link!.click()])
    expect(page.url()).toBe(root)
    await verifyTask(false)
    expect(await page.$("input[type=password]")).toBeNull()
    expect(await page.$(".login img")).toBeNull()
    expect((await step("Sign in","signIn")).phase).toBe("challenge")
    expect((await step("Deny","verify",409)).phase).toBe("challenge")
    expect(await body()).toContain("declined")
    expect((await step("Cancel","signOut")).phase).toBe("guest")
    await step("Sign in","signIn")
    const active = await step("Approve","verify")
    expect(active.phase).toBe("active")
    if (id === "wikipedia") {
      expect(await page.$('form#search-form[role="search"] input#searchInput[name="search"]')).toBeTruthy()
      const desktop = page.viewport()
      try {
        await page.setViewport({width:320,height:760})
        await page.focus("#searchLanguage")
        await page.click("#searchInput")
        expect(await page.evaluate(() => document.activeElement?.id)).toBe("searchInput")
      } finally { await page.setViewport(desktop) }
      const width = await page.$eval('img[src*="Wikipedia-logo"]',img => (img as HTMLImageElement).naturalWidth)
      expect(width).toBeGreaterThan(0)
      const english = await page.$('nav[aria-label="Top languages"] ::-p-aria([role="link"][name="English 7,275,000+ articles"])')
      const main = server.origin + "/sites/wikipedia/wiki/Main_Page?run=" + run
      expect(await english?.evaluate(el => [(el as HTMLAnchorElement).href,el.getAttribute("data-story"),el.getAttribute("data-quint"),(el as HTMLAnchorElement).innerText.startsWith("English")]))
        .toEqual([main,bindings.get("search"),"search",true])
      await english!.focus()
      expect(await english!.evaluate(el => document.activeElement === el)).toBe(true)
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("Enter")])
      expect(page.url()).toBe(main)
      expect(await page.$("#p-search > .vector-typeahead-search-container form#searchform[role=search] input#searchInput[name=search]")).toBeTruthy()
      const columns = "main#content > #bodyContent > #mw-content-text > .mw-parser-output > section > #mp-upper"
      expect(await page.$$eval(columns + " > .MainPageBG > h2.mp-h2",els => els.map(el=>el.id)))
        .toEqual(["mp-tfa-h2","mp-dyk-h2","mp-afi-h2","mp-itn-h2","mp-otd-h2"])
      await page.click('::-p-aria([role="button"][name="Close notice"])')
      expect(await page.$("#centralNotice")).toBeNull()
      expect(await page.$("main#content:focus")).toBeTruthy()
      const beforeMain = await state()
      const minerva = "body.page-Main_Page.skin-minerva > #mw-mf-viewport > #mw-mf-page-center"
      const masthead = minerva + " > header.header-container.header-chrome > div.minerva-header"
      try {
        await page.setViewport({width:390,height:844})
        await page.waitForSelector(masthead)
        expect(await page.$("#centralNotice")).toBeNull()
        expect(await page.$eval("#mp-upper",el => {
          const [a,b] = Array.from(el.children,c => c.getBoundingClientRect())
          return [a.left === b.left,a.bottom <= b.top,document.documentElement.scrollWidth]
        })).toEqual([true,true,390])
        const featured = await page.$('#mp-tfa ::-p-aria([role="link"][name="Solar System"])')
        const article = server.origin + "/sites/wikipedia/wiki/Solar_System?run=" + run
        expect(await featured?.evaluate(el => [(el as HTMLAnchorElement).href,el.getAttribute("data-story"),el.getAttribute("data-quint")]))
          .toEqual([article,bindings.get("selectItem"),"selectItem"])
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),featured!.click()])
        expect(page.url()).toBe(article)
        expect((await state()).selected).toBe("solar")
        expect(await page.$eval("#firstHeading",el => el.textContent)).toBe("Solar System")
      } finally { await page.setViewport(desktop) }
      await page.goto(main)
      const restored = await state()
      expect(restored).toMatchObject({view:"home",query:"",selected:"",history:beforeMain.history})
      expect(restored.version).not.toBe(beforeMain.version)
      await page.reload()
      expect(await state()).toEqual(restored)
      expect(await page.$eval("#p-search > button.search-toggle",el => el.checkVisibility())).toBe(false)
      await page.focus('#p-search a[href="#searchInput"]')
      await page.keyboard.press("Enter")
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("searchInput")
      try {
        const desktopControls = () => page.$$eval(".vector-header #vector-main-menu-dropdown-checkbox,.vector-header a.mw-logo,.vector-header #searchInput,.vector-header #searchform button,.vector-header #p-personal button,#mp-welcomecount a",els => els.map(el => {
          const {x,y,width,height} = el.getBoundingClientRect()
          return [el.tagName,el.id,el.parentElement?.tagName,...[x,y + scrollY,width,height].map(Math.round)]
        }))
        await page.setViewport({width:1440,height:900})
        const originalLayout = await desktopControls()
        await page.setViewport({width:390,height:844})
        await page.goto(main)
        expect(await state()).toEqual(restored)
        const box = (selector: string) => page.$eval(selector,el => {
          const {x,y,width,height} = el.getBoundingClientRect()
          return [x,y + scrollY - 40,width,height].map(Math.round)
        })
        expect(await page.$eval(".bar",el => [el.getBoundingClientRect().top,el.getBoundingClientRect().height,el.querySelector("strong")?.innerText])).toEqual([0,40,"Local simulation"])
        const opener = await page.$(masthead + ' > form#p-search ::-p-aria([role="button"][name="Search"])')
        const user = await page.$('#vector-user-links-dropdown ::-p-aria([role="button"][name="User menu"])')
        const menu = await page.$(masthead + ' > nav.navigation-drawer.toggle-list ::-p-aria([role="button"][name="Main menu"])')
        const wordmark = await page.$(masthead + ' > div.branding-box ::-p-aria([role="link"][name="Wikipedia"])')
        expect(await wordmark?.evaluate(el => [el.matches("div.branding-box > a.mw-logo"),el.getAttribute("href")])).toEqual([true,"#content"])
        const menuReferences = () => page.$$eval(".vector-main-menu-landmark input[type=checkbox],#vector-user-links-dropdown > input",els => els.map(el => {
          const input = el as HTMLInputElement
          const label = input.labels?.[0]
          const target = input.getAttribute("aria-controls")
          return [input.id,input.className,input.getAttribute("aria-label"),label?.id,
            label?.control === input && label === input.nextElementSibling,target && input.parentElement?.querySelector("#"+target)?.id]
        }))
        const phoneControls = async (expanded:boolean) => {
          expect(await menu?.evaluate(el => el.matches('nav.navigation-drawer > input#main-menu-input.toggle-list__checkbox[type=checkbox][role=button][aria-haspopup=true][aria-expanded=false][aria-controls=vector-main-menu][aria-label="Main menu"]'))).toBe(true)
          expect(await user?.evaluate((el,head) => el.matches(head + " > nav.minerva-user-navigation > div.minerva-user-menu.toggle-list > input#minerva-user-menu-checkbox.toggle-list__checkbox[type=checkbox][role=button][aria-haspopup=true][aria-expanded=false][aria-controls=p-personal]"),masthead)).toBe(true)
          expect(await menuReferences()).toEqual([
            ["main-menu-input","toggle-list__checkbox","Main menu","mw-mf-main-menu-button",true,"vector-main-menu"],
            ["minerva-user-menu-checkbox","toggle-list__checkbox","User menu","minerva-user-menu-toggle",true,"p-personal"]
          ])
          expect(await opener?.evaluate((el,head) => el.matches(head + " > form#p-search.minerva-search-form[role=search] > button#searchIcon[type=button]"),masthead)).toBe(true)
          expect(await opener!.evaluate(el => [el.tagName,el.className,el.getAttribute("title"),el.querySelector(".sr-only")?.textContent,
            el.getAttribute("aria-controls"),el.getAttribute("aria-expanded"),el.parentElement?.querySelector("#searchform #searchInput") === document.activeElement]))
            .toEqual(["BUTTON","cdx-button cdx-button--size-large cdx-button--icon-only cdx-button--weight-quiet skin-minerva-search-trigger","Search","Search","searchform",String(expanded),expanded])
          expect(await page.$("#vector-main-menu-dropdown-checkbox,#vector-user-links-dropdown-checkbox,#p-search > button.search-toggle")).toBeNull()
        }
        await phoneControls(false)
        expect(await Promise.all(["#main-menu-input","a.mw-logo img.mw-logo-wordmark","#p-search > button#searchIcon","#minerva-user-menu-checkbox"].map(box)))
          .toEqual([[4,5,32,44],[53,16,140,22],[282,5,44,44],[326,5,60,44]])
        expect([(await box("#centralNotice"))[1],(await box("#mp-topbanner"))[1]]).toEqual([56,161])
        const type = (selector: string) => page.$eval(selector,el => {
          const {display,fontFamily,fontSize,fontWeight,lineHeight,color} = getComputedStyle(el)
          const center = el.getBoundingClientRect()
          return [el.tagName,display,fontFamily.startsWith("-apple-system,") && fontFamily.endsWith("Helvetica, Arial, sans-serif") ? "minerva" : fontFamily,
            fontSize,fontWeight,lineHeight,color,center.top + center.height / 2 + scrollY - 40]
        })
        const welcome = ['#mp-welcome ::-p-aria([role="link"][name="Wikipedia"])','#mp-free ::-p-aria([role="link"][name="free"])',
          '#mp-free ::-p-aria([role="link"][name="anyone can edit"])','#articlecount ::-p-aria([role="link"][name="English"])']
        const header = ["#main-menu-input","a.mw-logo","#p-search > button#searchIcon","#minerva-user-menu-checkbox"]
        const banner = minerva + " > main#content > div#bodyContent.content > #mw-content-text > .mw-parser-output > section#mwAQ > #mp-topbanner > #mp-welcomecount"
        expect(await Promise.all(welcome.map(selector => page.$eval(selector,(el,root) => [
          el.closest("#mp-welcomecount")?.matches(root),el.parentElement?.localName,el.id,el.getAttribute("title"),el.getAttribute("href")
        ],banner)))).toEqual([
          [true,"h1","mwBg","Wikipedia","#mp-other"],[true,"div","mwBw","Free content","#cite-page"],
          [true,"div","mwCA","Help:Introduction to Wikipedia","#mp-afi"],[true,"li","mwEA","English language","#mp-lang"]
        ])
        expect(await page.$(banner + " > #mp-welcome > h1#Welcome_to_Wikipedia.html-heading.mw-html-heading > a#mwBg")).toBeTruthy()
        expect(await Promise.all([...header,...welcome].map(selector => page.$eval(selector,el => {
          const {x,y,width,height} = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(x + width / 2,y + height / 2))
        })))).toEqual([true,true,true,true,true,true,true,true])
        const measured = await Promise.all([...header,...welcome].map(type))
        expect(measured.map(row => row.slice(0,7))).toEqual([
          ["INPUT","block","Arial","13.3333px","400","normal","rgb(0, 0, 0)"],
          ["A","block","minerva","16px","400","22.4px","rgb(32, 33, 34)"],
          ["BUTTON","flex","minerva","16px","700","normal","rgb(64, 66, 68)"],
          ["INPUT","block","Arial","13.3333px","400","normal","rgb(0, 0, 0)"],
          ["A","inline","minerva","25.92px","400","35.64px","rgb(51, 102, 204)"],
          ["A","inline","minerva","15.2px","400","25.08px","rgb(51, 102, 204)"],
          ["A","inline","minerva","15.2px","400","25.08px","rgb(51, 102, 204)"],
          ["A","inline","minerva","13.6px","400","22.44px","rgb(51, 102, 204)"]])
        expect(measured.slice(4).map((row,i) => Math.abs(Number(row[7]) - [191.97,228.31,228.31,274.81][i]) < 1)).toEqual([true,true,true,true])
        expect(await page.$$eval("#mp-welcome, #mp-free",els => els.map(el => {
          const range = document.createRange()
          range.selectNodeContents(el)
          const {left,right} = range.getBoundingClientRect()
          return Math.abs((left + right) / 2 - 195) < 1 && left >= 16 && right <= 374
        }))).toEqual([true,true])
        expect(await page.$$eval("#articlecount > ul > li",list=>list.map(el=>el.textContent))).toEqual(["0 local edits","24 example articles in English"])
        expect(await page.$$eval("#mp-other-content li a",links=>new Set(links.map(el=>el.getAttribute("href"))).size)).toBe(24)
        expect(await page.$eval('#articlecount a[href="#history"]',el => el.getAttribute('href'))).toBe("#history")
        await wordmark!.click()
        expect(await page.$("main#content:target:focus")).toBeTruthy()
        for (const [index,target] of ["mp-other","cite-page","mp-afi"].entries()) {
          await page.click(welcome[index])
          expect(await page.$eval("#"+target+":target",el => el.checkVisibility())).toBe(true)
        }
        await page.click('#articlecount ::-p-aria([role="link"][name="English"])')
        expect(await page.$eval("#mp-lang",el => [location.hash,el.getBoundingClientRect().top >= 0,el.getBoundingClientRect().top < innerHeight])).toEqual(["#mp-lang",true,true])
        await page.evaluate(() => scrollTo(0,0))
        expect(await page.$eval("#mp-tfa-img img",img => {
          const frame = img.getBoundingClientRect(), column = img.closest("#mp-tfa")!.getBoundingClientRect()
          return [(img as HTMLImageElement).naturalWidth > 0,Math.round(frame.width),Math.abs(frame.left + frame.width / 2 - (column.left + column.width / 2)) < 1]
        })).toEqual([true,137,true])
        expect(await page.$eval('#mp-tfa ::-p-aria([role="link"][name="Solar System"])',el => getComputedStyle(el).color)).toBe("rgb(51, 102, 204)")
        expect(await page.$eval("#searchInput",el => el.checkVisibility())).toBe(false)
        await opener!.focus()
        await page.keyboard.press("Enter")
        expect(await page.evaluate(() => [document.activeElement?.id,document.querySelector("#p-search > button#searchIcon")?.getAttribute("aria-expanded")])).toEqual(["searchInput","true"])
        const submit = await page.$('#searchform ::-p-aria([role="button"][name="Search"])')
        expect(await submit!.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.checkVisibility()])).toEqual([bindings.get("search"),"search",true])
        expect((await box("#searchform"))[1]).toBeGreaterThanOrEqual(54)
        await page.keyboard.type("s")
        const roundTrip = [320,390,1440,390]
        for (const width of [...roundTrip,320,768,970,1152,1440,390]) {
          await page.setViewport({width,height:width === 1440 ? 900 : 844})
          const form = width <= 760 ? masthead + " > form#p-search" :
            "body.page-Main_Page > .vector-header-container > header.vector-header > .vector-header-end > div#p-search > .vector-typeahead-search-container > .cdx-typeahead-search > form#searchform"
          await page.waitForSelector(form + "[role=search] input#searchInput:focus")
          expect(await page.$$eval("input#searchInput",els => els.map(el => {
            const field = el as HTMLInputElement
            const button = document.querySelector<HTMLButtonElement>("#searchform button[data-quint=search]")
            return [field.value,field.form === button?.form,button?.checkVisibility(),document.documentElement.scrollWidth]
          }))).toEqual([["s",true,true,width]])
          if (width > 760) {
            expect(await page.$("body.page-Main_Page > .mw-page-container > .mw-page-container-inner > .mw-content-container > main#content #mp-welcome > span > a")).toBeTruthy()
            expect(await page.$('.vector-header-start > nav > #vector-main-menu-dropdown > input#vector-main-menu-dropdown-checkbox[aria-label="Main menu"]:not([role]):not([aria-haspopup]):not([aria-description])')).toBeTruthy()
            expect(await menuReferences()).toEqual([
              ["vector-main-menu-dropdown-checkbox","vector-dropdown-checkbox","Main menu","",true,null],
              ["vector-user-links-dropdown-checkbox","vector-dropdown-checkbox","User menu","",true,null]
            ])
            expect(await opener!.evaluate(el => [el.matches('#p-search > button.search-toggle[aria-controls=searchform][aria-expanded=false]'),el.getAttribute("title"),el.querySelector(".sr-only")?.textContent,el.checkVisibility()]))
              .toEqual([true,"Search Wikipedia","Search Wikipedia",false])
            expect(await page.$("#mw-mf-viewport, #searchIcon, #main-menu-input, #minerva-user-menu-checkbox, #mw-mf-main-menu-button, #minerva-user-menu-toggle")).toBeNull()
          } else await phoneControls(true)
          if (width === 1440) expect(await desktopControls()).toEqual(originalLayout)
        }
        expect(await state()).toEqual(restored)
        await page.keyboard.press("End")
        await page.keyboard.press("Backspace")
        await page.keyboard.press("Escape")
        expect(await opener!.evaluate(el => [document.activeElement === el,el.getAttribute("aria-expanded"),document.getElementById("searchInput")!.checkVisibility()])).toEqual([true,"false",false])
        const checkMenuFocus = async (phone:string,wide:string) => {
          for (const width of roundTrip) {
            await page.setViewport({width,height:width === 1440 ? 900 : 844})
            await page.waitForSelector(width === 1440 ? ".vector-header" : masthead)
            expect(await page.$eval(width === 1440 ? wide : phone,el => el === document.activeElement && el.checkVisibility())).toBe(true)
          }
          await phoneControls(false)
        }
        await menu!.focus()
        await checkMenuFocus("#main-menu-input","#vector-main-menu-dropdown-checkbox")
        await page.keyboard.press("Space")
        expect(await page.$("#main-menu-input:focus:checked[aria-expanded=true]")).toBeTruthy()
        expect(await page.$eval('#vector-main-menu ::-p-aria([role="link"][name="Featured article"])',el => el.checkVisibility())).toBe(true)
        await page.keyboard.press("Escape")
        expect(await page.$("#main-menu-input:focus:not(:checked)[aria-expanded=false]")).toBeTruthy()
        await user!.focus()
        await checkMenuFocus("#minerva-user-menu-checkbox",'#p-personal button[aria-label="Home"][data-quint=search]')
        await page.keyboard.press("Enter")
        expect(await user!.evaluate(el => [el.matches("#minerva-user-menu-checkbox:checked:focus"),el.getAttribute("aria-expanded")])).toEqual([true,"true"])
        expect(await page.$$eval("#p-personal button",els => els.map(el => [el.getAttribute("aria-label"),el.getAttribute("data-quint"),el.checkVisibility()])))
          .toEqual([["Home","search",true],["Sign out","signOut",true],["Reset run","reset",true]])
        for (const [label,action] of [["Home","search"],["Sign out","signOut"],["Reset run","reset"]]) {
          const control = await page.$(`#p-personal ::-p-aria([role="button"][name="${label}"])`)
          expect(await control?.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get(action),action])
        }
        await page.keyboard.press("Escape")
        expect(await user!.evaluate(el => [document.activeElement === el,el.getAttribute("aria-expanded")])).toEqual([true,"false"])
        expect(await page.$eval("#p-personal",el => el.checkVisibility())).toBe(false)
        await page.click('#mp-lang-content a[href="#searchInput"]')
        expect(await page.evaluate(() => document.activeElement?.id)).toBe("searchInput")
        await page.keyboard.press("Escape")
        await opener!.click()
        await page.keyboard.type("garden")
        const [found] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("Enter")])
        expect(found?.status()).toBe(200)
        const searched = await state()
        expect(searched).toMatchObject({view:"home",query:"garden",history:beforeMain.history})
        expect(searched.results.map(item => item.id)).toEqual(["garden"])
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      } finally { await page.setViewport(desktop) }
      await page.goto(main)
      expect(await state()).toMatchObject({view:"home",query:"",selected:""})
      await page.locator("#searchform input#searchInput").fill("garden")
      expect((await step("Search","search")).results.map(item=>item.id)).toEqual(["garden"])
      await home()
      expect(await page.$("form#search-form")).toBeTruthy()
    }
    const queryName = id === "wikipedia" || id === "taskrabbit" ? "search" : id === "youtube" ? "search_query" : "q"
    const queryLabel = id === "wikipedia" ? "Search Wikipedia" : id === "uber" ? "Dropoff location needs to be filled in"
      : id === "spotify" ? "What do you want to play?" : id === "x" ? "Search query" : "Search"
    const searchScope = id === "uber" ? "div.css-ldbowJ[role=search]" : id === "taskrabbit" ? "div#tr-hero-b-search-slot[role=search]" : "form[role=search]"
    const nativeSearch = await page.$(searchScope + ' [name="' + queryName + '"]')
    if (id === "uber" || id === "taskrabbit") {
      expect(await nativeSearch?.evaluate(node => {
        const field = node as HTMLInputElement
        const owner = field.form!
        const submit = field.closest("[role=search]")!.querySelector<HTMLButtonElement>("button[data-action=search]")!
        return [owner.id,owner.method,owner.action,owner.elements.namedItem(field.name) === field,
          field.closest("form"),submit.closest("form"),submit.form === owner,new FormData(owner).get("operation"),
          submit.id === owner.id+"-submit",document.querySelectorAll("#"+CSS.escape(submit.id)).length]
      })).toEqual([id === "uber" ? "ride-search" : "tr-search","post",root,true,null,null,true,"search",true,1])
    }
    expect(await nativeSearch?.evaluate(el => el.getAttribute("aria-label"))).toBe(queryLabel)
    const observed = observations.sites.find(site => site.id === id)
    expect(observed).toBeDefined()
    if (observed?.searchControl) {
      expect(observed.observed).toContain(observed.searchControl)
      expect(await page.$(searchScope + ' ' + observed.searchControl + '[name="' + queryName + '"]')).toBeTruthy()
    }
    if (id === "craigslist") {
      expect(await page.$("body.en.desktop > div.cl-desktop-homepage > .content > div.left .cl-goto-post")).toBeTruthy()
      expect(await page.$("body > .cl-desktop-homepage > footer.cl-footer")).toBeTruthy()
      const count = await page.$$(".cl-content ol.cl-static-search-results > li.cl-static-search-result > a > .title + .details > .price + .location")
      expect(count).toHaveLength(active.results.length)
      await page.click(".cl-goto-favorites")
      expect(await page.$eval("#cl-saved:target",el => el.textContent)).toContain("No favorites yet")
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("cl-saved")
      const [posting] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click(".cl-goto-post")])
      expect(posting?.status()).toBe(200)
      expect(page.url()).toBe(server.origin + "/sites/craigslist/sfbay/post?run=" + run)
      await page.waitForFunction(() => document.activeElement?.getAttribute("name") === "detail", {timeout:5000})
      expect(await page.evaluate(() => document.activeElement?.getAttribute("name"))).toBe("detail")
      await page.goto(root)
      const group = ".cl-groups .category-sse + .link-container"
      const bikes = await page.$(group+' ::-p-aria([role="link"][name="bikes"])')
      expect(await bikes!.evaluate(el => [el.tagName,el.className,el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual(["A","cl-app-anchor text-only",'spec/index.md, "Story: Find and select"',"search"])
      expect(await page.$$(".categories .cl-link-table > .link-container > .column > a.cl-app-anchor")).toHaveLength(184)
      expect(await page.$("body > div.cl-desktop-homepage:first-child .location > button.cl-goto-location-picker + div.cl-subareas")).toBeTruthy()
      expect(await page.$eval(".bar",el=>[el.getBoundingClientRect().top,el.querySelector("strong")?.innerText])).toEqual([0,"Local simulation"])
      expect(await page.$eval(".cl-desktop-homepage",el=>el.getBoundingClientRect().top>=document.querySelector(".bar")!.getBoundingClientRect().bottom)).toBe(true)
      expect(await page.$$(".cl-date-picker tr.week > td")).toHaveLength(35)
      expect(await page.$$("#nearby a")).toHaveLength(18)
      await page.click('button[aria-controls="nearby"]')
      expect(await page.$("#nearby[hidden]")).toBeTruthy()
      await page.click('button[aria-controls="nearby"]')
      expect(await page.$("#nearby[hidden]")).toBeNull()
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),bikes!.press("Enter")])
      expect((await state()).results.map(row => row.id)).toEqual(["bike"])
      await home()
      const scoped = async (name:string, role:string, term:string, expected:string[]) => {
        const target = await page.$(`::-p-aria([role="${role}"][name="${name}"])`)
        if (!target) throw new Error("No accessible " + role + " for " + name)
        expect(await target.evaluate(node => [node.getAttribute("data-story"),node.getAttribute("data-quint")]))
          .toEqual(['spec/index.md, "Story: Find and select"',"search"])
        const [navigation] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),target.click()])
        expect(navigation?.status()).toBe(200)
        const after = await state()
        expect(after.query).toBe(term)
        expect(after.results.map(row => row.id)).toEqual(expected)
        await home()
      }
      await scoped("Events on Dec 18","link","Dec 18",["picnic"])
      await scoped("sby","button","sby",["coffee","sedan"])
      await scoped("bakersfield","link","bakersfield",["bread"])
      await scoped("chico","link","chico",[])
      const expand = async (name:string, count:number) => {
        const toggle = await page.$(`.cl-link-expando-group ::-p-aria([role="button"][name="${name}"])`)
        expect(await toggle?.evaluate(el=>el.getAttribute("aria-expanded"))).toBe("false")
        await toggle!.press("Space")
        expect(await toggle!.evaluate(el=>[el.getAttribute("aria-expanded"),el.nextElementSibling?.hasAttribute("hidden"),
          el.nextElementSibling?.children.length])).toEqual(["true",false,count])
      }
      for (const [name,city,title] of [["seattle","seattle","Touring kayak with paddle"],["portland","portland","Table loom, 24 inch"],["austin","austin","Practice guitar amp"]]) {
        await expand("us cities",23)
        const target = await page.$(`#cl-places-0 ::-p-aria([role="link"][name="${name}"])`)
        expect(await target?.evaluate(el=>[el.getAttribute("data-city"),el.getAttribute("data-story")]))
          .toEqual([city,'spec/index.md, "Story: Find and select"'])
        const [loaded] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),target!.press("Enter")])
        expect(loaded?.status()).toBe(200)
        expect(page.url()).toBe(server.origin + "/sites/craigslist/"+city+"/?run="+run)
        expect(await body()).toContain(title)
        expect(await body()).not.toContain("City bicycle, 54 cm")
        expect(await page.$$eval("img.art",items=>items.map(img=>(img as HTMLImageElement).naturalWidth))).toEqual([480,480])
        await expand("us cities",23)
        const back = await page.$('#cl-places-0 ::-p-aria([role="link"][name="SF bay area"])')
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),back!.click()])
        expect(page.url()).toBe(root)
        expect(await body()).toContain("City bicycle, 54 cm")
      }
      await expand("us states",51)
      await scoped("texas","button","texas",[])
      await expand("ca cities",12)
      await scoped("toronto","link","toronto",[])
      await expand("ca provs",12)
      await scoped("ontario","button","ontario",[])
      await expand("cl worldwide",6)
      await expand("150",27)
      await scoped("France","button","France",[])
      const snapshot = await state()
      await page.click('::-p-aria([role="link"][name="avoid scams & fraud"])')
      expect(await page.$eval("dialog[open] p",el=>el.textContent)).toContain("Never transfer money")
      await page.keyboard.press("Escape")
      expect(await page.$("dialog[open]")).toBeNull()
      await page.click('footer.cl-footer ::-p-aria([role="link"][name="privacy"])')
      expect(await page.$eval("dialog[open] p",el=>el.textContent)).toContain("The run is local")
      await page.click('dialog[open] ::-p-aria([role="button"][name="Close"])')
      expect(await page.$("dialog[open]")).toBeNull()
      expect(await state()).toEqual(snapshot)
      const desktop = page.viewport()
      await page.goto("about:blank")
      await page.setViewport({width:390,height:844,hasTouch:true})
      await page.goto(root)
      const picker = ".cl-mobile-homepage > .cl-category-picker"
      await page.waitForSelector(picker)
      const tab = (name:string) => picker + ` .level-section ::-p-aria([role="tab"][name="${name}"])`
      const panel = picker + ' > .level-category[role=tabpanel]'
      const selected = () => page.$eval(picker + ' [role=tab][aria-selected=true]',el =>
        [el.querySelector(".label")?.textContent,el === document.activeElement])
      expect(await page.$eval(".bar",el => [el.getBoundingClientRect().height,el.querySelector("strong")?.innerText])).toEqual([40,"Local simulation"])
      expect(await page.$$eval(".cl-mobile-homepage > :is(header.cl-header-ng,.cl-home-search-query-ng,.cl-category-picker)",nodes =>
        nodes.map(node => {
          const {y,width,height} = node.getBoundingClientRect()
          return [Math.round(y),Math.round(width),Math.round(height)]
        }))).toEqual([[40,390,45],[90,382,33],[129,390,724]])
      expect(await page.$$eval('input[name=q][aria-label="Search"]',fields => fields.map(field => (field as HTMLInputElement).form?.id))).toEqual(["cl-search"])
      expect(await page.$$('[role="search"]')).toHaveLength(1)
      expect(await page.$('.cl-home-search-query-ng[role="search"] input[name=q][form=cl-search]')).toBeTruthy()
      const query = 'body > .cl-mobile-homepage > .with-magnifier.cl-home-search-query-ng > .bd-posit-box > .cl-magnifier + input[placeholder="search craigslist"]'
      expect(await page.$eval(query,el => {
        const field = el as HTMLInputElement
        const owner = field.form!
        const tags: string[] = []
        for (let node = field.parentElement; node; node = node.parentElement) tags.push(node.localName)
        const {x,y,width,height} = field.getBoundingClientRect()
        const {display,fontSize,fontWeight,lineHeight,color,backgroundColor,borderRadius} = getComputedStyle(field)
        return [tags.join(" "),field.closest("form"),field.autocomplete,field.getAttribute("tabindex"),field.getAttribute("enterkeyhint"),
          owner.closest("[role=search]")?.getAttribute("role"),owner.method,owner.parentElement === field.parentElement!.parentElement,new FormData(owner).getAll("q"),
          owner.querySelector('button[type=submit][aria-label="Search"]')?.getAttribute("data-quint"),
          [x,y,width,height].map(Math.round),display,fontSize,fontWeight,lineHeight,color,backgroundColor,borderRadius]
      })).toEqual(["div div div body html",null,"off","0","search","search","post",true,[""],"search",
        [31,96,350,21],"block","16px","400","19.2px","rgb(34, 34, 34)","rgb(255, 255, 255)","4px"])
      expect(await page.$eval("header.cl-header-ng > .cl-left-group > button.location-button",el => el.className))
        .toBe("bd-button two-line-dropdown-button location-button")
      expect(await page.$(".cl-mobile-homepage .cl-goto-location-picker")).toBeNull()
      expect(await page.$eval(picker,el => el.getAttribute("data-story"))).toBe(bindings.get("search"))
      expect(await page.$$(picker + ' .level-section > button[role=tab]')).toHaveLength(7)
      expect(await page.$eval(tab("jobs"),el => {
        const {y,width,height} = el.getBoundingClientRect()
        return [el.getAttribute("aria-selected"),el.getAttribute("aria-controls"),Math.round(y),Math.round(width),Math.round(height)]
      })).toEqual(["true",await page.$eval(panel,el => el.id),350,102,44])
      expect(await page.$eval(panel,el => el.scrollHeight > el.clientHeight)).toBe(true)
      expect(await page.$$eval("header.cl-header-ng button.location-button > span",spans => spans.map(s=>s.textContent))).toEqual(["location","SF bay area"])
      expect(await page.$$eval(picker+" .level-section > button .label",nodes => nodes.map(n=>n.textContent)))
        .toEqual(["autos","community","for sale","gigs","housing","jobs","services"])
      expect(await page.$$eval(panel+" > a.bd-anchor:not(.bd-hidden)",nodes => nodes.map(n=>n.querySelector(".label")?.textContent)))
        .toEqual(["ALL JOBS","admin/office","business","customer service","education","engineering","etcetera","finance","food/bev/hosp","general labor","government","healthcare","human resource","legal","manufacturing","marketing","media","nonprofit","real estate","retail/wholesale","sales","salon/spa/fitness","science","security","skilled trades","software","systems/networking","tech support","transport","tv video radio","web design","writing","RESUMES"])
      const cityPicker = 'header.cl-header-ng > .cl-left-group ::-p-aria([role="button"][name="location SF bay area"])'
      expect(await page.$eval(cityPicker,el => [el.className,el.getAttribute("popovertarget"),el.getAttribute("data-story")]))
        .toEqual(["bd-button two-line-dropdown-button location-button","cl-cities",bindings.get("search")])
      await page.click(cityPicker)
      await page.waitForSelector("#cl-cities:popover-open")
      await page.keyboard.press("Escape")
      expect(await page.$("#cl-cities:popover-open")).toBeNull()
      const categories = ["autos","community","for sale","gigs","housing","jobs","services"]
      expect(await page.$$eval(picker + " .level-section > button[role=tab]",tabs => tabs.map(el => [el.getAttribute("tabindex"),(el as HTMLElement).tabIndex])))
        .toEqual(categories.map(() => ["0",0]))
      const focused = (selector:string) => page.$eval(selector,el => el === document.activeElement)
      await page.focus(query)
      await page.keyboard.press("Tab")
      expect(await focused('.cl-home-search-query-ng[role=search] > form#cl-search ::-p-aria([role="button"][name="Search"])')).toBe(true)
      for (const name of categories) {
        await page.keyboard.press("Tab")
        expect(await focused(tab(name)), name).toBe(true)
      }
      expect(await selected()).toEqual(["jobs",false])
      await page.keyboard.press("Tab")
      expect(await page.$eval(panel,el => el.querySelector("a.first-visible") === document.activeElement)).toBe(true)
      await page.keyboard.down("Shift")
      await page.keyboard.press("Tab")
      await page.keyboard.up("Shift")
      expect(await focused(tab("services"))).toBe(true)
      await page.keyboard.press("Enter")
      expect(await selected()).toEqual(["services",true])
      await page.keyboard.press("Home")
      expect(await selected()).toEqual(["autos",true])
      expect(await state()).toEqual(snapshot)
      for (const [name,first,last] of [["autos","ALL AUTOS","trailers"],["community","ALL COMMUNITY","volunteers"],
        ["for sale","ALL FOR SALE","wanted"],["gigs","ALL GIGS","writing gigs"],["housing","ALL HOUSING","wanted: sublet/temp"],
        ["jobs","ALL JOBS","RESUMES"],["services","ALL SERVICES","write/edit/trans"]]) {
        await page.tap(tab(name))
        expect(await page.$$eval(panel+" > a.bd-anchor:not(.bd-hidden)",nodes =>
          nodes.filter(el => getComputedStyle(el).display !== "none").map(el => el.querySelector(".label")?.textContent))).toEqual(expect.arrayContaining([first,last]))
      }
      await page.click(tab("for sale"))
      expect(await selected()).toEqual(["for sale",true])
      await page.keyboard.press("ArrowDown")
      expect(await selected()).toEqual(["gigs",true])
      expect(await page.$(panel + ' ::-p-aria([role="link"][name="bikes"])')).toBeNull()
      await page.keyboard.press("ArrowUp")
      await page.keyboard.press("ArrowRight")
      expect(await page.$eval(panel,el => el.querySelector("a.first-visible") === document.activeElement)).toBe(true)
      await page.keyboard.press("ArrowLeft")
      expect(await selected()).toEqual(["for sale",true])
      expect(await state()).toEqual(snapshot)
      const mobileBikes = await page.$(panel + ' ::-p-aria([role="link"][name="bikes"])')
      expect(await mobileBikes!.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-query")]))
        .toEqual([bindings.get("search"),"search","bicycle"])
      const [searched] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),mobileBikes!.tap()])
      expect(searched?.status()).toBe(200)
      expect(await state()).toMatchObject({query:"bicycle",results:[{id:"bike"}]})
      expect(await body()).toContain("City bicycle, 54 cm")
      await home()
      await fill("q","bicycle")
      expect(await step("Search","search")).toMatchObject({query:"bicycle",results:[{id:"bike"}]})
      await home()
      await page.locator(query).fill("bicycle")
      expect(await focused(query)).toBe(true)
      const [entered] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("Enter")])
      expect(entered?.status()).toBe(200)
      expect(await state()).toMatchObject({query:"bicycle",results:[{id:"bike"}]})
      await home()
      await page.setViewport({width:320,height:760,hasTouch:true})
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.click('.cl-header-main-menu ::-p-aria([role="link"][name="acct"])')
      expect(await page.$("#cl-account:target [data-action=signOut]")).toBeTruthy()
      await page.click('.cl-header-main-menu ::-p-aria([role="link"][name="faves"])')
      expect(await page.$eval("#cl-saved:target",el => el.textContent)).toContain("No favorites yet")
      await fill("q","bicycle")
      for (const width of [768,970,1152,1440]) {
        await page.setViewport({width,height:844,hasTouch:true})
        await page.waitForSelector("body.en.desktop > .cl-desktop-homepage .content form[role=search]")
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        expect(await page.$$eval('form[role=search] input[name=q]',fields => fields.map(field => field.value))).toEqual(["bicycle"])
        expect(await page.$$eval(".categories .cl-link-table > .link-container > .column > a.cl-app-anchor",links => links.length)).toBe(184)
        expect(await page.$('#cl-directory ::-p-aria([role="link"][name="admin / office"])')).toBeTruthy()
      }
      await page.goto(root)
      await page.setViewport(desktop)
    }
    if (id === "spotify") {
      expect(await page.$('form[role=search] > .v7y8KylpRn9udNgOgj0r > input[data-testid=search-input]')).toBeTruthy()
      expect(await page.$eval('input[data-testid=search-input]',el => el.getAttribute("aria-controls"))).toBe("search-dropdown")
      expect(await page.$$eval(".YourLibraryX .HD0PcaJoFMfKGzhl7jyq > section .EaIdz8ZYv8opTmtxwP8x > span",nodes => nodes.map(n => n.textContent)))
        .toEqual(["Create your first playlist","It's easy, we'll help you","Let's find some podcasts to follow","We'll keep you updated on new episodes"])
      expect(await page.$$eval('aside[aria-label="Now playing bar"] [data-testid=general-controls] button',buttons =>
        buttons.map(b => [b.parentElement?.tagName,b.getAttribute("aria-label"),b.form?.id ?? ""])))
        .toEqual([["DIV","Enable shuffle",""],["DIV","Previous","sp-previous"],["DIV","Play","sp-playback"],["DIV","Next","sp-next"],["DIV","Disable repeat",""]])
      const desktop = page.viewport()
      const browse = '#global-nav-bar ::-p-aria([role="button"][name="Browse"])'
      const grid = "#sp-browse .sp-browse"
      const tile = (name:string) => grid + ` ::-p-aria([role="button"][name="${name}"])`
      const panels = [["Podcasts","podcasts","Podcasts"],["Saved songs","liked","Liked Songs"],["Play queue","queue","Queue"]]
      const albums = active.results.map(row => row.body.split(" · ")[0])
      const artists = active.results.map(row => row.author)
      const names = ["Music",...panels.map(([name]) => name),...albums,...artists]
      await page.goto("about:blank")
      await page.setViewport({width:390,height:844,hasTouch:true})
      await page.goto(root)
      await page.tap(browse)
      expect(await page.$eval(".bar",el => [el.getBoundingClientRect().height,el.querySelector("strong")?.innerText])).toEqual([40,"Local simulation"])
      expect(await page.$$(grid+" :is(a,button)")).toHaveLength(10)
      expect(await page.$$eval(grid+" a[role=button][href]",links => links.map(link => {
        const label = link.querySelector(":scope > div.e-101111-legacy-box--tinted > p.encore-text-body-medium-bold")!
        const {display,fontSize,fontWeight,lineHeight} = getComputedStyle(link)
        const {x,y,width,height} = link.getBoundingClientRect()
        return [link.getAttribute("aria-label"),label.textContent,label.getAttribute("data-testid"),label.nextElementSibling?.tagName,
          display,fontSize,fontWeight,lineHeight,getComputedStyle(label).fontWeight,[x,y+scrollY-40,width,height].map(Math.round)]
      }))).toEqual(names.map((name,i) => [name,name,"browse-card-"+name,"IMG","block","16px","400","normal","700",
        [16+(i%2)*187,211+Math.floor(i/2)*108,171,92]]))
      expect(await page.$eval('#sp-browse ::-p-aria([role="button"][name="Search"])',el => [el.getAttribute("data-testid"),el.getAttribute("class"),
        el.getAttribute("aria-label"),(el as HTMLElement).innerText.trim(),el.querySelector(":scope > svg.e-101111-icon[role=img]") !== null]))
        .toEqual(["search","e-101111-text encore-text-body-medium DTzluNcfd4lvxWTg9pFL","Search","What do you want to play?",true])
      expect(await page.$$eval('::-p-aria([role="button"][name="Search"])',els => els.map(el => el.closest("#sp-browse")?.id ?? el.getAttribute("data-testid"))))
        .toEqual(["sp-browse"])
      expect(await page.$$eval('#sp-browse [data-testid="search"],'+grid+" > a[role=button]",els => els.map(el => {
        const tags: string[] = []
        for (let node = el.parentElement; node; node = node.parentElement) tags.push(node.localName)
        return [el.localName,el.localName === "a" ? el.getAttribute("aria-label") : el.getAttribute("data-testid"),tags.join(" ")]
      }))).toEqual([["button","search","div ".repeat(7)+"body html"],...names.map(name => ["a",name,"div ".repeat(8)+"body html"])])
      expect(await page.$$(grid+" > a[role=button] > div.e-101111-legacy-box.qhupWfQIWklhrEk2K4j8 > p.e-101111-text.iuKNjaBiGhQvVjOFHcUI")).toHaveLength(names.length)
      const palette = ["rgb(80, 55, 80)","rgb(220, 20, 140)","rgb(141, 103, 171)","rgb(83, 122, 161)","rgb(71, 125, 149)","rgb(186, 93, 7)"]
      const views: Record<string,string> = {"Podcasts":"rgb(0, 100, 80)","Saved songs":"rgb(115, 88, 255)","Play queue":"rgb(175, 44, 81)"}
      expect(await page.$$eval(grid+" > a[role=button] > div",boxes => boxes.map(box => getComputedStyle(box).backgroundColor)))
        .toEqual(names.map((name,i) => views[name] ?? palette[(i+1)%6]))
      expect(await page.$$eval("form.sp-category",forms => forms.map(form => [form.method,form.querySelector("a,button"),form.checkVisibility(),form.closest("#sp-browse")])))
        .toEqual(names.slice(panels.length).map(() => ["post",null,false,null]))
      await page.focus('#sp-browse [data-testid="search"]')
      for (const name of names) {
        await page.keyboard.press("Tab")
        expect(await page.$eval(tile(name),el => document.activeElement === el)).toBe(true)
      }
      for (const width of [768,970,1152,1440,320]) {
        await page.setViewport({width,height:844,hasTouch:true})
        await page.waitForSelector(grid+(width === 320 ? " a" : " button"))
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        expect(await page.$$eval(grid+" :is(a,button)",els => els.filter(el => el.checkVisibility()).map(el => [el.tagName,el.getAttribute("aria-label")])))
          .toEqual(width === 320 ? names.map(name => ["A",name]) : panels.map(([name]) => ["BUTTON",name]))
        expect(await page.$$eval('::-p-aria([role="button"][name="Search"])',els => els.map(el => el.closest("#sp-browse")?.id ?? el.getAttribute("data-testid"))))
          .toEqual([width === 320 ? "sp-browse" : "search-icon"])
        expect(await page.$eval("#sp-browse",el => [el.localName,el.parentElement?.classList.contains("main-view-container__scroll-node"),Boolean(el.closest("main")),
          el.querySelectorAll(":scope > .sp-browse > form.sp-category[method=post] > button").length]))
          .toEqual(width === 320 ? ["div",true,false,0] : ["div",false,true,names.length-panels.length])
      }
      for (const [name,view,title] of panels) {
        const control = await page.$(tile(name))
        expect(await control!.evaluate(el => [el.getAttribute("href"),el.getAttribute("data-view")])).toEqual(["#sp-"+view,view])
        if (view === "podcasts") await control!.tap()
        else if (view === "liked") await control!.press("Space")
        else await control!.press("Enter")
        expect(await page.$eval("#sp-"+view+":focus > h2",el => el.textContent)).toBe(title)
        await page.click(browse)
      }
      expect(await state()).toEqual(active)
      await page.setViewport({width:390,height:844,hasTouch:true})
      for (const name of [...albums,...artists,"Music"]) {
        const artist = active.results.find(row => row.author === name)
        const action = artist ? "profile" : "search"
        const control = await page.$(tile(name))
        expect(await control!.evaluate(el => {
          const address = new URL((el as HTMLAnchorElement).href)
          return [el.tagName,el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action"),
            el.closest("form"),el.parentElement?.dataset.testid,address.origin,address.pathname,address.searchParams.get("run"),address.searchParams.get("q")]
        })).toEqual(["A",bindings.get(action),action,action,null,"browse-cards-section-container-0",server.origin,"/sites/spotify/search",run,name === "Music" ? "" : name])
        await control!.evaluate(el => el.scrollIntoView({block:"center"}))
        const activate = () => {
          if (name === "Music" || name === artists.at(-1)) return control!.tap()
          if (name === albums[0]) return control!.click()
          return control!.press(artist ? "Space" : "Enter")
        }
        const [response,request] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.waitForRequest(req => req.isNavigationRequest()),activate()])
        expect([response?.status(),request.method()]).toEqual([200,"POST"])
        const current = await state()
        expect(current.history).toEqual(active.history)
        if (artist) {
          expect(current).toMatchObject({view:"profile",selected:artist.id})
          expect(await page.$eval("#sp-discover .sp-detail h1",el => el.textContent)).toBe(name)
        } else {
          expect(current).toMatchObject({view:"home",selected:"",query:name === "Music" ? "" : name})
          expect(await page.$eval("#sp-discover > h2",el => el.textContent)).toBe(name === "Music" ? "Made for you" : "Songs")
        }
        if (name !== "Music") await page.click(browse)
      }
      await page.goto(root)
      await page.setViewport(desktop)
    }
    if (id === "x") {
      expect(await page.$('[data-testid=SearchBox_Search_Input_label] > div > div > input[data-testid=SearchBox_Search_Input]')).toBeTruthy()
      const postLink = await page.$('header ::-p-aria([role="link"][name="Post"])')
      expect(await postLink?.evaluate(el => el.getAttribute("data-testid"))).toBe("SideNav_NewTweet_Button")
      await postLink!.press("Enter")
      expect(await page.$eval("#social-editor textarea",el => el === document.activeElement)).toBe(true)
      const tweet = 'article[data-post-id="launch"][data-testid="tweet"]'
      const more = tweet + ' button[aria-label="More"]'
      await page.click(more)
      expect(await page.$eval(more,el => el.getAttribute("aria-expanded"))).toBe("true")
      await page.keyboard.press("ArrowDown")
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("View profile")
      await page.keyboard.press("Escape")
      expect(await page.$eval(more,el => el === document.activeElement)).toBe(true)
      const reply = await page.$(tweet + ' ::-p-aria([role="button"][name="Reply"])')
      expect(await reply?.evaluate(el => [el.getAttribute("data-testid"),el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual(["reply",bindings.get("selectItem"),"selectItem"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),reply!.click()])
      expect((await state()).selected).toBe("launch")
      expect(await page.$('textarea[placeholder="Post your reply"]')).toBeTruthy()
      await page.click('[data-testid="SideNav_NewTweet_Button"]')
      expect(await page.$eval("dialog[open] textarea",el => el === document.activeElement)).toBe(true)
      await page.keyboard.press("Escape")
      expect(await page.$("dialog[open]")).toBeNull()
      // spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
      await home()
      const address = await page.$(tweet + ' ::-p-aria([role="link"][name="Post link"])')
      expect(await address?.evaluate(el => [el.tagName,el.getAttribute("href"),el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual(["A","/sites/x/maya_chen/status/launch?run=" + run,bindings.get("selectItem"),"selectItem"])
      const share = await page.$(tweet + ' ::-p-aria([role="button"][name="Share post"])')
      const beforeShare = await state()
      await share!.press("Enter")
      sharedAddress = await selectedLink("Share post",server.origin + "/sites/x/maya_chen/status/launch?run=" + run)
      expect(await share?.evaluate(el => document.activeElement === el)).toBe(true)
      expect(await state()).toEqual(beforeShare)
      const [thread] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),address!.click()])
      expect(thread?.status()).toBe(200)
      expect(await state()).toMatchObject({selected:"launch",view:"item",history:active.history})
      expect(await page.$eval('article[data-post-id="launch"] h2',el => el.textContent)).toBe("Lantern is live")
      expect(await page.$eval('button[data-testid=like]',el => (el as HTMLButtonElement).form?.action)).toBe(sharedAddress)
      expect((await home()).view).toBe("home")
      const found = await page.goto(server.origin + "/sites/x/search?q=strawberries&run=" + run)
      expect(found?.status()).toBe(200)
      expect(await state()).toMatchObject({query:"strawberries",view:"home",history:active.history})
      expect(await page.$$eval('article[data-testid="tweet"]',els => els.map(el => el.getAttribute("data-post-id")))).toEqual(["market"])
      const desktop = page.viewport()
      await page.setViewport({width:390,height:844})
      await page.keyboard.press("/")
      expect(await page.$eval("[data-testid=SearchBox_Search_Input]",el => document.activeElement === el)).toBe(true)
      await page.click('::-p-aria([role="button"][name="Share search"])')
      resultsLink = await selectedLink("Share search",server.origin + "/sites/x/search?q=strawberries&run=" + run)
      await page.setViewport(desktop)
      await home()
      expect((await page.goto(resultsLink))?.status()).toBe(200)
      expect(await state()).toMatchObject({query:"strawberries",view:"home",history:active.history})
      const alias = server.origin + "/sites/x?src=typed_query&run=" + run
      expect((await page.goto(alias))?.status()).toBe(200)
      expect(await page.$eval("form#x-home",el => (el as HTMLFormElement).action)).toBe(alias)
      expect((await home()).query).toBe("")
      expect((await page.goto(server.origin + "/sites/x/sam_rivera/status/launch?run=" + run))?.status()).toBe(404)
      await page.goto(root)
      await home()
      await page.focus('[role=tab][aria-selected=true]')
      await page.keyboard.press("ArrowRight")
      expect(await page.$eval('[role=tab][aria-selected=true]',el => el.textContent)).toBe("Following")
      expect(await page.$eval('[role=tabpanel]',el => (el as HTMLElement).innerText)).toContain("No posts")
      await page.keyboard.press("Home")
      expect(await page.$eval('[role=tabpanel]',el => (el as HTMLElement).innerText)).toContain("Lantern is live")
      expect((await state()).history).toEqual(active.history)
    }
    if (id === "instagram") expect(await page.$$("article.ig-post .ig-media-frame img.art")).toHaveLength(active.results.length)
    if (id === "facebook") {
      expect(await page.$$("article.fb-card .fb-action-bar")).toHaveLength(active.results.length)
      const first = active.results[0].id
      const actions = '.fb-card[data-post-id="' + first + '"] .fb-action-bar div[role=button][tabindex="0"]'
      expect(await page.$$eval(actions + ' > div > div > span[dir=auto]',els => els.map(el => el.textContent))).toEqual(["Like","Comment"])
      expect(await page.$$(actions + ' > div > div > i[data-visualcompletion=css-img]')).toHaveLength(2)
      expect((await step("Like","like",200,undefined,"Space")).history.at(-1)).toMatchObject({kind:"like",target:first})
      await page.reload({waitUntil:"load"})
      expect(await page.$eval(actions,el => el.getAttribute("aria-pressed"))).toBe("true")
      expect((await step("Unlike","unlike",200,undefined,"Enter")).history.at(-1)).toMatchObject({kind:"unlike",target:first})
      expect(await page.$eval(actions,el => el.getAttribute("aria-pressed"))).toBe("false")
      expect((await step("Comment","selectItem",200,undefined,"click")).selected).toBe(first)
      expect(await page.$('.fb-comment-input-box textarea[data-comment-input="' + first + '"]')).toBeTruthy()
      await home()
    }
    if (id === "gmail") {
      expect(await page.$('div[gh=cm][role=button]#compose-btn[data-quint=compose]')).toBeTruthy()
      expect(await page.$('#searchBar > input#searchInput[placeholder="Search mail"]')).toBeTruthy()
      expect(await page.$$('table[role=grid] tr[role=row].zA.zE')).toHaveLength(active.results.length)
      // spec/index.md, "Story: Find and select"
      const before = await state()
      await page.click('::-p-aria([role="button"][name="Support"])')
      expect(await page.$("dialog#gmail-help[open]")).toBeTruthy()
      const trigger = 'gws-search-header-trigger.AiSearchTrigger_searchTrigger > button.AiSearchTrigger_searchTriggerButton[aria-label="Open search"]'
      const root = 'gws-search-header-trigger >>> gws-ai-search-input >>> '
      const field = root+'form[role=search] > .search-row > .input-wrapper > input[type=search][role=combobox][aria-label=Search]'
      await page.click(trigger)
      expect(await page.$eval(trigger,el=>el.getAttribute("aria-expanded"))).toBe("true")
      expect(await page.$eval("#gmail-help .help-topics",el=>el.hasAttribute("inert"))).toBe(true)
      await page.locator(field).fill("Quarterly planning")
      expect(await page.$eval(root+"[role=status]",el=>el.textContent)).toContain("No help topics")
      expect(await page.$eval(field,el=>el.getAttribute("aria-expanded"))).toBe("false")
      await page.locator(field).fill("archive")
      await page.keyboard.press("ArrowDown")
      expect(await page.$eval(field,el=>el.getAttribute("aria-activedescendant"))).toBe("topic-3")
      await page.keyboard.press("Enter")
      await page.waitForSelector("#gmail-help details[open]")
      expect(await page.$eval("#gmail-help details[open] summary",el=>el.textContent)).toBe("Archive and star")
      expect(await page.$eval(trigger,el=>el.getAttribute("aria-expanded"))).toBe("false")
      await page.click(trigger)
      await page.click(root+'form[role=search] .search-row > button.close-button[type=button][aria-label="Close search"]')
      expect(await page.$eval(trigger,el=>el === document.activeElement)).toBe(true)
      await page.click(trigger)
      await page.keyboard.press("Escape")
      expect(await page.$("#gmail-help[open]")).toBeTruthy()
      expect(await page.$eval("#gmail-help .help-topics",el=>el.hasAttribute("inert"))).toBe(false)
      await page.click('#gmail-help [aria-label="Close help"]')
      expect(await page.$eval("#searchInput",el=>(el as HTMLInputElement).value)).toBe("")
      expect(await state()).toEqual(before)
      const returnToMail = page.url()
      const desktop = page.viewport()
      await page.setViewport({width:1440,height:900})
      await page.click('::-p-aria([role="button"][name="Support"])')
      const about = await page.$('#gmail-help ::-p-aria([role="link"][name="About Gmail"])')
      expect(await about?.evaluate(el=>el.getAttribute("href"))).toBe("/sites/gmail/products/gmail/?run="+run)
      const [product] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),about!.press("Enter")])
      expect(product?.status()).toBe(200)
      expect(await page.$eval(".bar strong",node=>node.innerText)).toBe("Local simulation")
      expect(await page.$eval('#root > gws-header + main#main .Template5050Hero_heading h1',node=>node.innerText)).toContain("worldwide")
      expect(await page.$eval(".Template5050Hero_featureImage img",node=>(node as HTMLImageElement).naturalWidth)).toBe(566)
      await page.focus('.TemplateHeader_headerSkipDesktop')
      await page.keyboard.press("Enter")
      await page.waitForSelector("#main:target")
      expect(await page.$eval("#main",node=>node===document.activeElement)).toBe(true)
      await page.focus("#gws-nav details:nth-child(3) > summary")
      await page.keyboard.press("Enter")
      expect(await page.$eval('details[open] a[aria-label="Open the Calendar page"]',node=>node.getAttribute("href"))).toBe("/sites/gcal/?run="+run)
      await page.keyboard.press("Escape")
      expect(await page.$("#gws-nav details[open]")).toBeNull()
      await page.click(trigger)
      expect(await page.$eval(field,node=>[node.getAttribute("aria-expanded"),node.getRootNode() instanceof ShadowRoot])).toEqual(["false",true])
      await page.locator(field).fill("archive")
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("Enter")
      await page.waitForSelector(".help-topics details[open]")
      expect(await page.$eval('.help-topics details[open] summary',el=>[el.textContent,el===document.activeElement])).toEqual(["Archive and star",true])
      await page.focus('.TemplateJumplinks_link[aria-selected="true"]')
      await page.keyboard.press("End")
      await page.keyboard.press("Enter")
      await page.waitForFunction(()=>location.hash==="#faqs")
      expect(await page.$eval('.TemplateJumplinks_link[aria-selected="true"]',el=>el.textContent)).toBe("FAQs")
      const features = "#gemini-in-gmail + section#m7 > gws-accordion-5050-container .Template5050Accordion_inner > gws-accordion-item"
      const opened = ()=>page.$$eval(features,items=>items.map(item=>item.shadowRoot?.querySelector<HTMLDetailsElement>("details.accordion-item")?.open))
      expect(await page.$$eval(features+" h3.AccordionItem_heading",els=>els.map(el=>el.textContent))).toEqual(["Draft replies with help","Search your sample mailbox","Keep threads organized"])
      expect(await opened()).toEqual([true,false,false])
      const sampleInbox = features+':nth-child(2) .AccordionItem_body a.button--inline'
      expect(await page.$eval(sampleInbox,el=>[el.getAttribute("href"),el.checkVisibility()])).toEqual(["/sites/gmail/?run="+run,false])
      await page.focus(features+":nth-child(2) >>> summary.accordion-item__summary")
      await page.keyboard.press("Enter")
      expect(await opened()).toEqual([true,true,false])
      expect(await page.$eval(sampleInbox,el=>el.checkVisibility())).toBe(true)
      expect(await page.$eval('::-p-aria([role="link"][name="Open the sample inbox"])',el => el.getAttribute("href"))).toBe("/sites/gmail/?run="+run)
      await page.keyboard.press("Space")
      expect(await opened()).toEqual([true,false,false])
      await page.click(features+":nth-child(3) >>> summary.accordion-item__summary")
      expect(await opened()).toEqual([true,false,true])
      const heroLink = (name:string) => `#main .Template5050Hero_body ::-p-aria([role="link"][name="${name}"])`
      const start = heroLink("Get started with Google Workspace")
      const contact = heroLink("Contact the sales team at Google Workspace")
      try {
        for (const width of [390,320]) {
          await page.setViewport({width,height:844,isMobile:true,hasTouch:true})
          await page.waitForFunction(()=>{
            const image = document.querySelector<HTMLImageElement>(".Template5050Hero_featureImage img")
            return image?.currentSrc.endsWith("/gmail-mobile.webp") && image.complete && image.naturalWidth > 0
          })
          await page.evaluate(async () => { await document.fonts.ready; scrollTo(0,0) })
          expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width)
          expect(await page.$eval(".bar",el => [el.querySelector("strong")?.innerText,el.getBoundingClientRect().height])).toEqual(["Local simulation",40])
          const primary = await mobileWorkspaceTarget(page,start)
          const secondary = await mobileWorkspaceTarget(page,contact)
          for (const link of [primary,secondary]) {
            expect(link).toMatchObject({height:46,font:["14px","500","22px"],hit:true})
            expect(link.fontFamily).toContain("Workspace Sans")
          }
          expect(secondary.y).toBe(primary.y)
          expect(secondary.x-primary.x-primary.width).toBe(width === 390 ? 24 : 16)
          if (width === 390) {
            await checkMobileWorkspaceHeader(page,"#root > gws-header ")
            expect(primary.y).toBeCloseTo(329.953125,1)
            expect([primary.x,primary.width,secondary.x,secondary.width]).toEqual([48.71875,127.40625,200.125,141.140625])
            expect(await page.$eval(start,el => [el.textContent,el.getAttribute("href")])).toEqual(["Get started","/sites/gmail/?run="+run])
            await page.tap(contact)
            await page.waitForSelector("#contact:target")
            expect(await page.$eval("#contact h3",el => el.textContent)).toBe("Contact sales")
            await page.evaluate(() => scrollTo(0,0))
          }
          await page.click('::-p-aria([name="Open menu"][role="button"])')
          expect(await page.$eval('.TemplateHeader_hamburgerOpen',el=>el.getAttribute("aria-expanded"))).toBe("true")
          await page.click('::-p-aria([name="Close menu"][role="button"])')
          expect(await page.$eval('#gws-nav',el=>el.getBoundingClientRect().width)).toBe(0)
          await page.click(trigger)
          await page.locator(field).fill("Unlisted suggestion")
          expect(await page.$eval(root+"[role=status]",el=>el.textContent)).toContain("No help topics")
          await page.keyboard.press("Escape")
          expect(await page.$eval(trigger,el=>el===document.activeElement)).toBe(true)
        }
      } finally { if (desktop) await page.setViewport(desktop) }
      await page.waitForFunction(()=>document.querySelector<HTMLImageElement>(".Template5050Hero_featureImage img")?.naturalWidth===566)
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click('.Template5050Hero_body .button[aria-label="Get started with Google Workspace"]')])
      expect(page.url()).toBe(returnToMail)
      expect(await state()).toEqual(before)
      await page.focus('[data-testid=email-item-1] [data-action=readMessage]')
      for (const [key,index] of [["End",active.results.length],["Home",1],["j",2],["k",1],["ArrowDown",2],["ArrowUp",1]] as const) {
        await page.keyboard.press(key)
        expect(await page.evaluate(()=>document.activeElement?.closest(".email-item")?.getAttribute("data-email-id"))).toBe(String(index))
      }
      await page.keyboard.press("/")
      expect(await page.evaluate(()=>document.activeElement?.id)).toBe("searchInput")
      await page.keyboard.press("Escape")
      expect(await state()).toEqual(before)
    }
    if (id === "gcal") {
      expect(await page.$eval("c-wiz main#YPCqFe .RAaXne[role=grid]",el => el.getAttribute("aria-label"))).toBe("December 2026")
      const frame = 'body#yDmH0d > c-wiz:first-child > .ymR7fe'
      expect(await page.$(frame+' > header:nth-child(2) .BXgjid > .x5FT4e:nth-child(3) > .wnocYb:nth-child(2)')).toBeTruthy()
      expect(await page.$(frame+' > footer:nth-child(4) > div.NsFz3b:nth-child(2)')).toBeTruthy()
      const summary = () => page.$eval("#calendar-announcement",el=>el.textContent)
      const announcement = await summary()
      expect(announcement).toMatch(/^December 2026, \d+ events?$/)
      await page.click('button[aria-label="Next month"]')
      expect(await summary()).toBe("January 2027, 0 events")
      await page.click('button[aria-label="Previous month"]')
      expect(await summary()).toBe(announcement)
      const chip = '.kbf0gd div.qLWd9c[role=gridcell][data-date="2026-12-14"] div.KF4T6b[role=button][data-eventid=planning][data-quint]'
      expect(await page.$(chip+' > span.XjoK4b.svQ7mf:nth-child(3)')).toBeTruthy()
      const day = () => page.evaluate(() => [document.activeElement?.getAttribute("data-date"),document.activeElement?.getAttribute("tabindex")])
      await page.focus(chip)
      await page.keyboard.press("ArrowRight")
      expect(await day()).toEqual(["2026-12-15","0"])
      await page.keyboard.press("ArrowLeft")
      expect(await day()).toEqual(["2026-12-14","0"])
      await page.click('button[aria-controls="calendar-views"]')
      await page.click('li[data-display="schedule"]')
      expect(await page.$("#results:not([hidden])")).toBeTruthy()
      const slot = await page.$eval('table[role=grid] td[role=gridcell]:has([data-eventid=planning])',day => day.getAttribute("aria-label"))
      expect(slot).toBe("2026-12-14")
      // spec/index.md, "Story: Find and select"
      const widget = "#calendar-widget"
      const named = (role:string,name:string) => `${widget} ::-p-aria([role="${role}"][name="${name}"])`
      const viewNav = "html > body#yDmH0d > c-wiz#calendar-widget > div.ymR7fe > header.XO0AXd > div.oQzrCd > div.tzd7ee > nav.mgdU0e"
      const trigger = 'button[aria-controls="calendar-views"][popovertarget="calendar-views"][aria-haspopup="menu"]'
      const compactView = viewNav + ' > div[class="tB5Jxf-xl07Ob-XxIAqe-OWXEXe-oYxtQd IqKifb"] > div > ' + trigger + '[class="pYTkkf-Bz112c-LgbsSe YBE2yf"]'
      const pillView = viewNav + " > div.tB5Jxf-xl07Ob-XxIAqe-OWXEXe-oYxtQd.QFmm9e > div > div.VfPpkd-dgl2Hf-ppHlrf-sM5MNb > " + trigger +
        '[class="AeBiU-LgbsSe AeBiU-LgbsSe-OWXEXe-Bz112c-UbuQg AeBiU-LgbsSe-OWXEXe-dgl2Hf AeBiU-kSE8rc-FoKg4d-sLO9V-YoZ4jf iaI6xb"]:not([aria-label])'
      const monthButton = named("button","Month")
      const unobstructed = (selector:string) => page.$$eval(selector,nodes => nodes.filter(el => el.checkVisibility()).map(el => {
        el.scrollIntoView({block:"nearest",inline:"nearest"})
        const {x,y,width,height} = el.getBoundingClientRect()
        return {x,width,height,hit:el.contains(document.elementFromPoint(x + width/2,y + height/2))}
      }))
      const chips = () => page.$$eval(widget + " .kbf0gd [data-eventid]",nodes => nodes.length)
      const narrowDesktop = page.viewport()
      const unchanged = await state()
      try {
        for (const width of [320,390,768,850,970,1152,1440]) {
          await page.setViewport({width,height:844})
          const row = await unobstructed(widget + " .oQzrCd button:not([popover] *)")
          expect(row.length).toBeGreaterThanOrEqual(6)
          expect(row.every(box => box.hit && box.x >= 0 && box.x + box.width <= width)).toBe(true)
        }
        await page.setViewport({width:1440,height:900})
        await page.click(named("button","Schedule"))
        await page.click('#calendar-views ::-p-aria([role="menuitem"][name="Month"])')
        await page.waitForSelector(widget + ":not(:target) .Kr9IMe:not([hidden])",{visible:true})
        expect(await page.$eval(monthButton,(el,path) => el.matches(path),pillView + "[aria-expanded=false]")).toBe(true)
        await page.evaluate(() => window.scrollTo(0,0))
        const desktopLayout = () => page.evaluate(() => {
          const box = (selector:string) => document.querySelector(selector)!.getBoundingClientRect()
          const [mast,header,body,grid,weekdays,footer] = [".productivity .mast","#calendar-widget header.XO0AXd","#calendar-widget main#YPCqFe",
            "#calendar-widget .RAaXne[role=grid]","#calendar-widget .RAaXne > .wuX2hf[role=row]","#calendar-widget footer.RWN8Nc"].map(box)
          const sidebar = document.querySelector("#sidebar")!
          const rail = sidebar.checkVisibility() ? sidebar.getBoundingClientRect() : null
          const all = (selector:string) => [...document.querySelectorAll(selector)].map(el => el.getBoundingClientRect())
          const round = (rects:DOMRect[]) => rects.map(rect => [Math.round(rect.width),Math.round(rect.height)])
          return {sizes:[header,body,grid,weekdays,footer].map(rect => [rect.x,rect.width,rect.height]),
            stacked:header.top >= mast.bottom && body.top >= header.bottom && footer.top >= body.bottom && (!rail || rail.top >= footer.bottom),
            rail:rail && [rail.x,rail.width],columns:round(all("#calendar-widget .wuX2hf > [role=columnheader]")),
            rows:round(all("#calendar-widget .kbf0gd > .FLFkR[role=row]")),cells:round(all("#calendar-widget .kbf0gd .qLWd9c[role=gridcell]")).slice(0,7)}
        })
        const fullWidth = {sizes:[[12,1416,56],[12,1416,768],[12,1416,768],[12,1416,28],[12,1416,76]],stacked:true,
          columns:[...Array(6).fill([202,28]),[201,28]],rows:Array(5).fill([1416,150]),cells:[...Array(6).fill([202,24]),[201,24]]}
        expect(await desktopLayout()).toEqual({...fullWidth,rail:[0,1440]})
        expect(await page.$eval(named("grid","December 2026"),grid => grid.querySelectorAll("[role=gridcell]").length)).toBe(35)
        expect(await page.$$eval(widget + " .kbf0gd .vEJ0bc > div.KF4T6b[role=button][data-eventid][data-quint=selectItem]",nodes => nodes.map(el => {
          const style = getComputedStyle(el)
          const {x,y,width,height} = el.getBoundingClientRect()
          return [Math.round(width),height,style.display,style.borderRadius,style.fontSize,
            el.hasAttribute("data-going") || style.backgroundColor === "rgb(121, 134, 203)" && style.color === "rgb(255, 255, 255)",
            el.contains(document.elementFromPoint(x + width/2,y + height/2))]
        }))).toEqual(Array(unchanged.results.length).fill([194,22,"flex","6px","12px",true,true]))
        const rail = await unobstructed("#sidebar :is(a,button)")
        expect(rail.length).toBeGreaterThanOrEqual(4)
        expect(rail.every(box => box.hit && box.x >= 0 && box.x + box.width <= 1440)).toBe(true)
        expect(await page.$eval('#sidebar a.create-event[href="#event-editor"]',el => el.checkVisibility())).toBe(true)
        await page.click('::-p-aria([role="button"][name="Main menu"])')
        expect(await page.$('#sidebar[hidden]')).toBeTruthy()
        await page.evaluate(() => window.scrollTo(0,0))
        expect(await desktopLayout()).toEqual({...fullWidth,rail:null})
        await page.click('::-p-aria([role="button"][name="Main menu"])')
        expect(await page.$('#menuToggle[aria-expanded=true]')).toBeTruthy()
        expect(await page.$('#sidebar:not([hidden])')).toBeTruthy()
        await page.click(named("button","Next month"))
        expect(await summary()).toBe("January 2027, 0 events")
        await page.click(named("button","Previous month"))
        expect(await summary()).toBe(announcement)
        for (const expected of [0,unchanged.results.length]) {
          await page.click(named("button","Select calendar"))
          await page.click('#calendar-list ::-p-aria([role="option"][name="Riley Park"])')
          expect(await chips()).toBe(expected)
        }
        await page.click(named("button","Month"))
        await page.click('#calendar-views ::-p-aria([role="menuitem"][name="Schedule"])')
        expect(await page.$("#results:not([hidden])")).toBeTruthy()
        expect(await state()).toEqual(unchanged)
        for (const width of [390,320]) {
          await page.setViewport({width,height:844})
          await page.click('::-p-aria([role="link"][name="Expand calendar"])')
          await page.waitForSelector(widget + ":target")
          expect(await page.$("#results:not([hidden])")).toBeTruthy()
          await page.waitForSelector(compactView + '[aria-label="Schedule"][aria-expanded=false]',{visible:true})
          await page.click(named("button","Schedule"))
          await page.click('#calendar-views ::-p-aria([role="menuitem"][name="Month"])')
          await page.waitForSelector(widget + " .Kr9IMe:not([hidden])",{visible:true})
          expect(await page.$("#results[hidden]")).toBeTruthy()
          expect(await page.$eval(monthButton,(el,path) => el.matches(path),compactView + '[aria-label="Month"][aria-expanded=false]')).toBe(true)
          expect(await mobileWorkspaceTarget(page,monthButton)).toEqual({
            x:width-35,y:6,width:30,height:30,fontFamily:"Arial",font:["13.3333px","400","normal"],hit:true
          })
          await page.focus(monthButton)
          await page.keyboard.press("Enter")
          await page.waitForSelector('#calendar-views[role=menu]:popover-open > [role=menuitem][data-display="month"]:focus')
          expect(await page.$(compactView + '[aria-label="Month"][aria-expanded=true]')).toBeTruthy()
          await page.keyboard.press("ArrowDown")
          expect(await page.$eval(named("menuitem","Schedule"),el => el === document.activeElement)).toBe(true)
          await page.keyboard.press("Escape")
          await page.waitForSelector(compactView + "[aria-expanded=false]:focus")
          expect(await page.$("#calendar-views:popover-open")).toBeNull()
          expect(await summary()).toBe(announcement)
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
          const layout = await page.evaluate(() => {
            const box = (selector:string) => document.querySelector(selector)!.getBoundingClientRect()
            const [bar,header,grid,footer] = [".bar","#calendar-widget header.XO0AXd","#calendar-widget .RAaXne[role=grid]","#calendar-widget footer.RWN8Nc"].map(box)
            const rows = [...document.querySelectorAll("#calendar-widget .kbf0gd > .FLFkR[role=row]")].map(row => row.getBoundingClientRect())
            return {masked:header.top < bar.bottom,sizes:[header,grid,footer].map(rect => [rect.width,rect.height]),
              rows:rows.length,filled:rows.every(row => row.height > 140 && row.bottom <= grid.bottom + 1)}
          })
          expect(layout).toEqual({masked:false,sizes:[[width-8,38],[width-8,778],[width-8,28]],rows:5,filled:true})
          expect((await unobstructed(widget + " .wuX2hf [role=columnheader]")).map(box => box.hit)).toEqual(Array(7).fill(true))
          expect((await unobstructed(widget + " .kbf0gd h2.w48V4c")).map(box => box.hit)).toEqual(Array(35).fill(true))
          const controls = await unobstructed(widget + " header.XO0AXd button")
          expect(controls.map(box => [box.height,box.hit])).toEqual([[30,true],[30,true],[30,true],[28,true],[30,true],[30,true]])
          const [today,previous,next,picker,select,view] = controls
          const leftToRight = [previous,next,picker,today,select,view]
          for (const [i,box] of leftToRight.slice(1).entries()) expect(box.x).toBeGreaterThanOrEqual(leftToRight[i].x + leftToRight[i].width)
          expect(view.x + view.width).toBeLessThanOrEqual(width - 4)
          expect(today.width).toBeGreaterThanOrEqual(44)
          expect(leftToRight.map(box => box.x)).toEqual([5,37,68,picker.x + picker.width + 9,width-67,width-35])
          expect(await page.$(named("button","Dec 2026"))).toBeTruthy()
          await page.click(named("button","Next month"))
          expect(await summary()).toBe("January 2027, 0 events")
          expect(await page.$(named("button","Jan 2027"))).toBeTruthy()
          await page.click(named("button","Previous month"))
          expect(await summary()).toBe(announcement)
          await page.focus(widget + ' [data-date="2026-12-14"]')
          await page.keyboard.press("PageDown")
          expect([await summary(),await day()]).toEqual(["January 2027, 0 events",["2027-01-14","0"]])
          if (width === 390) {
            for (const size of [768,970,1152,1440,width]) {
              await page.setViewport({width:size,height:size === 1440 ? 900 : 844})
              const path = size === width ? compactView + '[aria-label="Month"]' : pillView
              await page.waitForSelector(path + "[aria-expanded=false]",{visible:true})
              expect(await page.$eval(monthButton,(el,selector) => el.matches(selector),path)).toBe(true)
              expect(await page.$$eval(widget + ' [aria-controls="calendar-views"]',nodes => nodes.length)).toBe(1)
              expect(await page.$eval(named("grid","January 2027"),grid => [
                grid.querySelectorAll('[role=gridcell]').length,grid.querySelector('[role=gridcell][tabindex="0"]') === document.activeElement
              ])).toEqual([42,true])
              expect(await day()).toEqual(["2027-01-14","0"])
            }
          }
          await page.keyboard.press("PageUp")
          expect([await summary(),await day()]).toEqual([announcement,["2026-12-14","0"]])
          await page.click(named("button","Dec 2026"))
          await page.locator("#month-picker input").fill("2027-02")
          await page.click('#month-picker ::-p-aria([role="button"][name="Go"])')
          expect(await page.$eval(widget + " .RAaXne[role=grid]",el => el.getAttribute("aria-label"))).toBe("February 2027")
          expect(await page.$(named("button","Feb 2027"))).toBeTruthy()
          await page.click(named("button","Today, Monday, December 14"))
          expect(await summary()).toBe(announcement)
          const shown = await chips()
          expect(shown).toBeGreaterThan(0)
          for (const expected of [0,shown]) {
            await page.click(named("button","Select calendar"))
            await page.click('#calendar-list ::-p-aria([role="option"][name="Riley Park"])')
            expect(await chips()).toBe(expected)
          }
          const planning = await page.$(named("button","Planning meeting"))
          expect(await planning!.evaluate(el => {
            const {x,y,width,height} = el.getBoundingClientRect()
            return [el.getAttribute("data-story"),el.getAttribute("data-quint"),height,el.contains(document.elementFromPoint(x + width/2,y + height/2))]
          })).toEqual([bindings.get("selectItem"),"selectItem",22,true])
          expect(shown).toBe(unchanged.results.length)
          for (const event of unchanged.results) {
            const control = named("button",event.title)
            expect(await page.$eval(control,el => [el.getAttribute("data-eventid"),el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
              .toEqual([event.id,bindings.get("selectItem"),"selectItem","selectItem"])
            expect(await unobstructed(control)).toMatchObject([{height:22,hit:true}])
          }
          const footer = await unobstructed(widget + " footer.RWN8Nc :is(button,a)")
          expect(footer.map(box => box.hit)).toEqual([true,true])
          expect([footer[0].width,footer[0].height]).toEqual([18,18])
          expect(footer[0].x).toBe(width-26)
          const editor = context.waitForTarget(target => target.url() === root + "#event-editor",{timeout:30000})
          await page.click(named("button","Add to Google Calendar (opens a new tab)"))
          const opened = await (await editor).page()
          try { await opened!.waitForSelector("#event-editor:target",{visible:true}) } finally { await opened?.close() }
          await page.click(named("button","Month"))
          await page.click('#calendar-views ::-p-aria([role="menuitem"][name="Schedule"])')
          expect(await page.$("#results:not([hidden])")).toBeTruthy()
          expect(await page.$(compactView + '[aria-label="Schedule"][aria-expanded=false]')).toBeTruthy()
          await page.click(named("link","Back to calendar"))
          await page.waitForSelector(".productivity .mast",{visible:true})
          await page.waitForSelector(pillView + "[aria-expanded=false]",{visible:true})
          expect(await page.$eval(named("button","Schedule"),(el,path) => el.matches(path),pillView)).toBe(true)
          expect(page.url()).toBe(root + "#mainContent")
          expect(await state()).toEqual(unchanged)
        }
      } finally { if (narrowDesktop) await page.setViewport(narrowDesktop) }
      expect((await home()).query).toBe("")
      expect(page.url()).toBe(root)
    }
    if (id === "uber") {
      const pickup = "#rv-pudo-select-pickup"
      await page.setViewport({width:1440,height:900})
      const app = "body.uber > div#root > div.uwa-capture > div.css-bzyevI > div.css-PKJb"
      const block = ' > div[tabindex="-1"] > div.css-dmafOG[data-testid="responsive.visibility.wrapper"]'
      const mast = app + block + ' > div > div.css-beegqO'
      await page.waitForSelector(mast + ' > div[data-testid=responsive-desktop-nav]',{visible:true})
      expect(await page.$(mast + ' > div[data-testid=responsive-desktop-nav] > nav.css-zFBBL[role=navigation]')).toBeTruthy()
      expect(await page.$(mast + ' > nav.css-cavnMF[role=navigation]')).toBeTruthy()
      const section = app + ' > main#main[tabindex="-1"]' + block + ' > div.css-jNewcm > div > div.css-beegqO > div.css-PKJb > section.css-gqcHgx'
      const hero = section + ' > div.css-hazmlH > div.css-dpHrtI > div.container-inner.css-lpinv > div[data-testid=block-container] > div.css-egGXdK'
      const planner = 'div[data-testid="cro-map-hero.ride.form-and-cta-container"]'
      const path = hero + ' > div.css-ivZeHe > div[data-testid=child-content-desktop] > div.css-cInfKi > div > ' + planner
      const pair = path + ' > div.css-eqICon > div.css-UtXZf'
      for (const [side,field] of [["css-bunVky",pickup],["css-ldbowJ","#rv-pudo-select-drop0"]]) {
        const route = pair + ' > div.' + side + ' > div > div > div[data-testid=pudo-select-v2] > div.css-ShtPf > div.css-fTxkwt > div.css-iHtoGj'
        expect(await page.$(route + ' > input' + field + '[role=combobox]')).toBeTruthy()
      }
      const skip = await page.$('::-p-aria([role="link"][name="Skip to main content"])')
      await skip!.press("Enter")
      expect(await page.$eval("main#main",el => document.activeElement === el)).toBe(true)
      const date = planner+' ::-p-aria([role="combobox"][name="Date"])'
      const time = planner+' ::-p-aria([role="combobox"][name="Time"])'
      const ride = '.css-beegqO > nav.css-cavnMF[role=navigation] ::-p-aria([role="button"][name="Ride"])'
      const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"))
      const mobile = mast + ' > div[data-testid=responsive-mobile-nav] > nav.css-zFBBL'
      const hamburger = mobile + ' [data-testid=wcb3-navigation-hamburger][aria-label=Menu]'
      const outlined = (selector:string) => page.$eval(selector,el => {
        const style = getComputedStyle(el)
        return el.matches(":focus-visible") && style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0
      })
      const identity = async () => [
        await page.$eval(ride,el => [el.localName,el.className,el.getAttribute("aria-controls")]),
        await page.$eval(date,el => [el.localName,el.id,[...(el as HTMLInputElement).labels!].map(label => label.textContent),el.getAttribute("data-story"),el.getAttribute("data-quint")])
      ]
      const phoneIdentity = [["button","css-jqVFNE","ride-menu"],["input","trip-form-date-picker-:R4d6ibl4j4dh:",["Date"],bindings.get("review"),"review"]]
      const wideIdentity = [["button","css-hYoMTs","ride-menu"],["input","trip-form-date-picker-:R139hial4j4dh:",["Date"],bindings.get("review"),"review"]]
      const hits = (selector:string) => page.$eval(selector,el => {
        el.scrollIntoView({block:"center"})
        const {x,y,width,height} = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(x+width/2,y+height/2))
      })
      const tripAndSchedule = async () => {
        expect(await hits(ride)).toBe(true)
        const before = await page.$eval(ride,el => el.getAttribute("aria-expanded"))
        await page.click(ride)
        expect(await page.$eval(ride,el => [el.getAttribute("aria-expanded"),document.getElementById("ride-menu")!.hidden])).toEqual([String(before !== "true"),before === "true"])
        await page.click(ride)
        expect(await page.$eval(ride,el => el.getAttribute("aria-expanded"))).toBe(before)
        expect(await hits(date)).toBe(true)
        await page.click(date)
        expect(await page.$eval(date,el => [el.getAttribute("aria-expanded"),document.getElementById("ride-days")!.hidden])).toEqual(["true",false])
        await page.keyboard.press("Escape")
        expect(await page.$eval(date,el => [el.getAttribute("aria-expanded"),(el as HTMLInputElement).value,document.activeElement === el])).toEqual(["false","",true])
      }
      await page.setViewport({width:320,height:760})
      await page.waitForSelector(hamburger,{visible:true})
      expect(await identity()).toEqual(phoneIdentity)
      expect(await page.$eval(hamburger,el => [el.tagName,el.getAttribute("aria-expanded"),el.getAttribute("aria-controls")])).toEqual(["BUTTON","false","ride-drawer"])
      await page.click(mobile + ' ::-p-aria([role="button"][name="Menu"])')
      expect(await focused()).toBe("Ride — Request a ride")
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("ArrowDown")
      expect(await focused()).toBe("Travel")
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
      expect(await page.$$eval("#ride-drawer > li > :is(a,button)",nodes => nodes.map(el => {
        const rect = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(rect.x + rect.width/2,rect.y + rect.height/2))
      }))).toEqual(Array(7).fill(true))
      await page.keyboard.press("End")
      expect(await focused()).toBe("Help")
      await page.keyboard.press("ArrowUp")
      expect(await focused()).toBe("EN - Change language")
      await page.keyboard.press("Escape")
      expect(await page.$eval(hamburger,el=>[el.getAttribute("aria-expanded"),document.activeElement === el])).toEqual(["false",true])
      expect(await outlined(hamburger)).toBe(true)
      await page.click(hamburger)
      await page.click('#ride-drawer ::-p-aria([role="link"][name="Travel"])')
      expect(await page.$eval("dialog[open] h2",el=>el.textContent)).toBe("Travel")
      await page.keyboard.press("Escape")
      expect(await page.$eval(hamburger,el=>el.getAttribute("aria-expanded"))).toBe("false")
      await tripAndSchedule()
      expect(await identity()).toEqual(phoneIdentity)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
      const region =hero + ' .css-gISFFS[role=region][aria-label=Map] > div.css-wZxNE'
      const map = region + ' > div#deckgl-wrapper'
      const bounds = () => page.$eval(map + ' > svg.route-map',el=>el.getAttribute("viewBox")!.split(" ").map(Number))
      const zoom = (name:string) => region + ' ::-p-aria([role="button"][name="Zoom ' + name + '"])'
      expect(await bounds()).toEqual([0,0,576,576])
      for (const direction of ["in","out"]) {
        expect(await page.$eval(zoom(direction),el=>{
          el.scrollIntoView({block:"center"})
          const rect = el.getBoundingClientRect()
          return [el.getAttribute("name"),el.getAttribute("aria-controls"),rect.width,rect.height,el.contains(document.elementFromPoint(rect.x+20,rect.y+20))]
        })).toEqual(["maps-sdk-map-controls-zoom-"+direction,"deckgl-wrapper",40,40,true])
        await page.click(zoom(direction))
        expect((await bounds())[2]).toBe(direction === "in" ? 460.8 : 576)
      }
      await page.focus(map)
      await page.keyboard.press("=")
      await page.keyboard.press("ArrowRight")
      const panned = await bounds()
      expect(panned[0]).toBeGreaterThan(panned[1])
      const viewport = await (await page.$(map))!.boundingBox()
      await page.mouse.move(viewport!.x+80,viewport!.y+80)
      await page.mouse.down()
      await page.mouse.move(viewport!.x+120,viewport!.y+80)
      await page.mouse.up()
      expect((await bounds())[0]).toBeLessThan(panned[0])
      await page.keyboard.press("Home")
      expect(await bounds()).toEqual([0,0,576,576])
      expect(await state()).toEqual(active)
      await page.setViewport({width:768,height:900})
      await page.waitForSelector(hero + ' > div.css-ivZeHe > div[data-testid=child-content-desktop]')
      expect(await identity()).toEqual(wideIdentity)
      expect(await page.$eval(ride,el => el.getAttribute("aria-expanded"))).toBe("true")
      await tripAndSchedule()
      expect(await identity()).toEqual(wideIdentity)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(768)
      expect(await state()).toEqual(active)
      await page.setViewport({width:1440,height:900})
      await page.waitForSelector(mast + ' > div[data-testid=responsive-desktop-nav]',{visible:true})
      expect(await page.$(pair + ' ::-p-aria([role="combobox"][name="Pickup location needs to be filled in"])')).toBeTruthy()
      expect(await page.$(hero + ' > div[data-testid=child-content-mobile-tablet]')).toBeNull()
      expect(await identity()).toEqual(wideIdentity)
      await page.click(ride)
      expect(await page.$eval("#ride-menu",el => el.hasAttribute("hidden"))).toBe(true)
      await page.keyboard.press("ArrowDown")
      expect(await focused()).toBe("Request a ride")
      await page.keyboard.press("ArrowRight")
      expect(await focused()).toBe("reserve a ride")
      await page.keyboard.press("End")
      expect(await focused()).toBe("airport rides")
      await page.keyboard.press("Escape")
      expect(await page.$eval(ride,el => [el.getAttribute("aria-expanded"),document.activeElement === el])).toEqual(["false",true])
      await page.keyboard.press("Enter")
      expect(await page.$eval(ride,el => el.getAttribute("aria-expanded"))).toBe("true")
      const places = planner + " > .ride-places"
      expect(await page.$eval(places + " > .css-fWWTaa > h2.css-iNiNAL",el => el.textContent)).toBe("Destination suggestions")
      const destination = async (name:string) => {
        const button = await page.$(places + ' ::-p-aria([role="button"][name="Drop off at ' + name + '"])')
        expect(await button?.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
          .toEqual([bindings.get("search"),"search","search"])
        return button!
      }
      await (await destination("Central Park Zoo")).press("Enter")
      expect(await focused()).toBe("See prices")
      expect(await page.$eval("input#rv-pudo-select-drop0",el => [el.value,el.getAttribute("aria-expanded")])).toEqual(["Central Park Zoo","false"])
      expect(await page.$eval(".route-map",el => el.getAttribute("aria-label"))).toBe("Route from Home to Central Park Zoo")
      expect(await state()).toEqual(active)
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("Enter")])
      const pricesForPark = await state()
      expect(pricesForPark.query).toBe("Central Park Zoo")
      expect(pricesForPark.results.map(item => item.id)).toEqual(["park"])
      await home()
      for (const field of [date,time]) {
        expect(await page.$eval(field,el=>[el.tagName,el.getAttribute("data-story"),el.getAttribute("data-quint")]))
          .toEqual(["INPUT",'spec/index.md, "Story: Review and confirm"',"review"])
      }
      await page.click('::-p-aria([role="button"][name="Change city"])')
      expect(await page.$eval("dialog[open]",el=>el.textContent)).toContain("New York City")
      await page.keyboard.press("Escape")
      await page.click('::-p-aria([role="button"][name="About"])')
      expect(await page.$("#ride-about:popover-open")).toBeTruthy()
      await page.keyboard.press("Escape")
      await page.click('::-p-aria([role="link"][name="explore ride options"])')
      expect(await page.$eval("dialog[open]",el=>el.textContent)).toContain("UberXL")
      await page.click('dialog[open] ::-p-aria([role="button"][name="Close"])')
      await page.click('main#main > div a[data-testid="banner-strip.container"]')
      expect(await page.$eval("dialog[open] h2",el=>el.textContent)).toBe("Explore ride options")
      await page.keyboard.press("Escape")
      await page.click('[data-testid=product-suggestions-carousel] ::-p-aria([role="link"][name="Hotels"])')
      expect(await page.$eval("dialog[open] h2",el=>el.textContent)).toBe("Hotels")
      await page.keyboard.press("Escape")
      expect(await page.$("dialog[open]")).toBeNull()
      expect((await state()).query).toBe("")
      await page.click('::-p-aria([role="link"][name="reserve a ride"])')
      expect(await page.$eval(date,el=>el.getAttribute("aria-expanded"))).toBe("true")
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("Enter")
      expect(await page.$eval(date,el=>(el as HTMLInputElement).value)).toBe("2026-12-15")
      await page.click('a[data-testid=button][aria-label="See prices"]')
      expect(await page.$eval(".schedule-error:not([hidden])",el=>el.textContent)).toContain("HH:mm")
      expect((await state()).query).toBe("")
      await page.click(time)
      const slot = await page.$('#ride-times ::-p-aria([role="option"][name="2:30 PM"])')
      expect(slot).toBeTruthy()
      await slot!.click()
      expect(await page.$eval(time,el=>(el as HTMLInputElement).value)).toBe("14:30")
      await page.locator(pickup).fill("Unknown pickup")
      await page.click('a[data-testid=button][aria-label="See prices"]')
      expect(await page.$(".pickup-error:not([hidden])")).toBeTruthy()
      expect((await state()).query).toBe("")
      await page.locator(pickup).fill("harbor")
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("Enter")
      expect(await page.$eval("input#rv-pudo-select-pickup",el => el.value)).toBe("Harbor Market")
      await fill(queryName,"penn")
      await page.keyboard.press("Escape")
      expect(await page.$eval(".route-map",el=>el.getAttribute("aria-label"))).toBe("Route from Harbor Market to Penn Station")
      const prices = await page.$('::-p-aria([role="link"][name="See prices"])')
      expect(await prices!.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual(['spec/index.md, "Story: Find and select"',"search"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),prices!.click()])
      expect((await state()).query).toBe("penn")
      await step("Penn Station","selectItem")
      expect(await page.$eval('select[name=pickup]',el => (el as HTMLSelectElement).value)).toBe("Harbor Market")
      const scheduled = () => page.$$eval('.when input',inputs=>inputs.map(el=>(el as HTMLInputElement).value))
      expect(await scheduled()).toEqual(["2026-12-15","14:30"])
      await page.click('input[name=tier][value=Comfort]')
      const review = await step("Review ride","review")
      expect(JSON.parse(review.pending)).toEqual({title:"Comfort ride",description:"Harbor Market → Penn Station · 2026-12-15 14:30",total:2075})
      expect(await body()).toContain("Harbor Market → Penn Station")
      expect(await body()).toContain("Tue, Dec 15, 2:30 PM")
      expect(await step("Cancel","selectItem")).toMatchObject({view:"item",pending:""})
      expect(await page.$eval('select[name=pickup]',el => (el as HTMLSelectElement).value)).toBe("Harbor Market")
      expect(await scheduled()).toEqual(["2026-12-15","14:30"])
      expect(await page.$('input[name=tier][value=Comfort]:checked')).toBeTruthy()
      await home()
      expect(await page.$eval(date,el=>(el as HTMLInputElement).value)).toBe("")
      await page.focus(pickup)
      await page.setViewport({width:390,height:844})
      await page.waitForSelector(hamburger,{visible:true})
      expect(await focused()).toBe("Pickup location needs to be filled in")
      const phone = hero + ' > div.css-jevNDl[data-testid=child-content-mobile-tablet] > div.css-cInfKi > div > ' + planner
      const phonePair = phone + ' > div.css-eqICon > div.css-UtXZf'
      expect(await page.$(path)).toBeNull()
      expect(await page.$(hero + ' > div.css-fKlECP:has(> div.css-bYqxpw + div[data-testid=content-group-dynamic]:last-child) + div.css-jevNDl + div.css-ekWnRJ')).toBeTruthy()
      const pudo = (side:string) => phonePair + ' > div.' + side + ' > div > div > div[data-testid=pudo-select-v2] > div.css-ShtPf'
      for (const [role,name,route,depth] of [
        ["combobox","Pickup location needs to be filled in",pudo("css-bunVky") + ' > div.css-fTxkwt > div.css-iHtoGj > input#rv-pudo-select-pickup.css-kTlBRW[data-testid="dotcom-ui.pickup-destination.input.pickup"]',18],
        ["button","Auto-fill my location",pudo("css-bunVky") + ' > div.css-RvwPE > div.css-cmdxYm > svg.pe-location-fetch.css-evRpFR[tabindex="0"]',18],
        ["combobox","Dropoff location needs to be filled in",pudo("css-ldbowJ") + ' > div.css-fTxkwt > div.css-iHtoGj > input#rv-pudo-select-drop0.css-kTlBRW[data-testid="dotcom-ui.pickup-destination.input.destination.drop0"]',18],
        ["combobox","Date",phone + ' > div.css-eqICon > div#ride-date > div.css-cYTjpz > div.css-Qbhli > div.css-cYTjpz > div.css-einzdw > div.css-cMcMrO > input.css-htDago[type=text][data-testid="dotcom-ui.date-picker.input"]',16],
        ["link","See prices",phone + ' > div.css-cYTjpz[data-testid=content-group-dynamic] > div.css-PKJb > div#ride-prices[data-testid=cta-group-container] > a.css-grlaxc[data-testid=button]',12]
      ] as const) {
        expect(await page.$eval(phone + ' ::-p-aria([role="' + role + '"][name="' + name + '"])',(el,route) => {
          const tags:string[] = []
          let node = el.parentElement
          for (; node && node.localName !== "section"; node = node.parentElement) tags.push(node.localName)
          el.scrollIntoView({block:"center"})
          const {x,y,width,height} = el.getBoundingClientRect()
          return [el.matches(route),tags.join(" "),node?.localName,el.contains(document.elementFromPoint(x+width/2,y+height/2))]
        },route)).toEqual([true,Array(depth).fill("div").join(" "),"section",true])
      }
      await page.evaluate(() => scrollTo(0,0))
      const box = (selector:string) => page.$eval(selector,el => {
        const {x,y,width,height} = el.getBoundingClientRect()
        return [x,y + scrollY,width,height].map(Math.round)
      })
      expect(await page.$eval(".bar strong",el => el.innerText)).toBe("Local simulation")
      expect(await box(".bar")).toEqual([0,0,390,40])
      expect(await box(mobile)).toEqual([0,40,390,64])
      const logo = mobile + ' ::-p-aria([role="link"][name="Uber homepage"])'
      expect((await box(logo)).slice(0,2)).toEqual([24,52])
      for (const selector of [logo,'#ride-home ::-p-aria([role="button"][name="Home"])']) {
        expect(await page.$eval(selector,el => {
          const {x,y,width,height} = el.getBoundingClientRect()
          return [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.contains(document.elementFromPoint(x+width/2,y+height/2))]
        })).toEqual([bindings.get("search"),"search",true])
      }
      const type = (selector:string) => page.$eval(selector,el => {
        const {fontSize,fontWeight,lineHeight} = getComputedStyle(el)
        return [el.localName,fontSize,fontWeight,lineHeight]
      })
      const menuButton = mobile + ' ::-p-aria([role="button"][name="Menu"])'
      const autofill = phonePair + ' ::-p-aria([role="button"][name="Auto-fill my location"])'
      for (const [selector,expected,size] of [
        [logo,["a","20px","400","112px"],[24,52,42,40]],
        [menuButton,["button","14px","500","16px"],[344,54,36,36]],
        [ride,["button","24px","700","32px"],[24,110,67,52]],
        [autofill,["svg","24px","400","24px"],[326,312,24,24]],
        [date,["input","16px","400","24px"],[26,462,150,44]]
      ] as const) {
        expect(await type(selector)).toEqual(expected)
        expect(await box(selector)).toEqual(size)
      }
      expect(await identity()).toEqual(phoneIdentity)
      expect(await page.$eval(menuButton,el => [el.getAttribute("data-testid"),el.getAttribute("aria-controls"),el.getAttribute("aria-expanded")])).toEqual(["wcb3-navigation-hamburger","ride-drawer","false"])
      expect(await page.$eval(autofill,el => [el.getAttribute("class"),el.getAttribute("tabindex")])).toEqual(["pe-location-fetch css-evRpFR","0"])
      expect(await box(mast + " > nav.css-cavnMF")).toEqual([0,104,390,64])
      expect(await page.$eval(ride,el => [el.getAttribute("aria-expanded"),el.getAttribute("aria-controls")])).toEqual(["false","ride-menu"])
      expect(await page.$("#ride-menu[hidden]")).toBeTruthy()
      expect(await box('::-p-aria([role="heading"][name="Request a ride"])')).toEqual([24,220,342,44])
      expect(await box(phonePair + " .css-bunVky .css-ShtPf")).toEqual([24,296,342,56])
      expect(await box(phonePair + " .css-ldbowJ .css-ShtPf")).toEqual([24,368,342,56])
      expect(await box("#ride-date .css-Qbhli:has([aria-label=Date])")).toEqual([24,460,168,48])
      expect(await box("#ride-date .css-Qbhli:has([aria-label=Time])")).toEqual([198,460,168,48])
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      const changeCity = '.ride-planner .css-gjrQew ::-p-aria([role="button"][name="Change city"])'
      const seePrices = '#ride-prices ::-p-aria([role="link"][name="See prices"])'
      const reachable = (selector:string) => page.$eval(selector,el => {
        el.scrollIntoView({block:"center"})
        const {x,y,width,height} = el.getBoundingClientRect()
        return [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.contains(document.elementFromPoint(x+width/2,y+height/2))]
      })
      for (const [selector,expected] of [[logo,[24,52,42,40]],[ride,[24,110,67,52]],[changeCity,[167,188,88,24]],[date,[26,462,150,44]],[seePrices,[24,707,127,48]]] as const)
        expect(await box(selector)).toEqual(expected)
      expect(await reachable(ride)).toEqual([null,null,true])
      expect(await reachable(changeCity)).toEqual([null,null,true])
      expect(await reachable(date)).toEqual([bindings.get("review"),"review",true])
      expect(await reachable(seePrices)).toEqual([bindings.get("search"),"search",true])
      expect(await page.$eval(changeCity,el => [el.tagName,el.textContent,el.getAttribute("data-local-dialog")])).toEqual(["BUTTON","Change city","ride-info-6"])
      await page.click(changeCity)
      expect(await page.$eval("dialog[open]",el => [el.id,el.querySelector("h2")?.textContent])).toEqual(["ride-info-6","Change city"])
      await page.keyboard.press("Escape")
      expect(await page.$("dialog[open]")).toBeNull()
      await page.evaluate(() => scrollTo(0,0))
      await page.click(ride)
      await page.keyboard.press("ArrowDown")
      expect(await focused()).toBe("Request a ride")
      await page.keyboard.press("Escape")
      expect(await outlined(ride)).toBe(true)
      expect(await page.$("#ride-menu[hidden]")).toBeTruthy()
      await page.goto(root)
      await page.setViewport({width:390,height:844,hasTouch:true})
      expect(await page.$eval(ride,el => el.getAttribute("aria-expanded"))).toBe("false")
      expect(await identity()).toEqual(phoneIdentity)
      await page.tap('[data-testid=product-suggestions-carousel] ::-p-aria([role="link"][name="Grocery"])')
      await page.waitForSelector("dialog[open]",{visible:true})
      expect(await page.$eval("dialog[open] h2",el => el.textContent)).toBe("Uber Eats")
      await page.keyboard.press("Escape")
      await page.tap('.ride-promo ::-p-aria([role="link"][name="Compare UberX, Comfort and UberXL fares before you request"])')
      await page.waitForSelector("dialog[open]",{visible:true})
      expect(await page.$eval("dialog[open] h2",el => el.textContent)).toBe("Explore ride options")
      await page.keyboard.press("Escape")
      const locate = await page.$('::-p-aria([role="button"][name="Auto-fill my location"])')
      expect(await locate?.evaluate(el=>el.localName)).toBe("svg")
      await page.focus(pickup)
      await page.keyboard.press("Tab")
      expect(await locate!.evaluate(el=>document.activeElement===el)).toBe(true)
      expect(await outlined("[data-home]")).toBe(true)
      await page.keyboard.press("Enter")
      expect(await page.$eval("input#rv-pudo-select-pickup",el=>el.value)).toBe("Home")
      await page.click("[data-home]")
      expect(await page.$eval("input#rv-pudo-select-pickup",el => el.value)).toBe("Home")
      const draft = await state()
      const station = await destination("Penn Station")
      await station.click()
      expect(await station.evaluate(el => el.getAttribute("aria-pressed"))).toBe("true")
      expect(await page.$eval("input#rv-pudo-select-drop0",el => el.value)).toBe("Penn Station")
      for (const field of [date,time]) {
        expect(await page.$eval(field,el => [el.getAttribute("data-story"),el.getAttribute("data-quint")]))
          .toEqual([bindings.get("review"),"review"])
      }
      await page.tap(date)
      await page.waitForSelector("#ride-days",{visible:true})
      await page.tap('#ride-days ::-p-aria([role="option"][name="Tomorrow"])')
      expect(await page.$eval(date,el => (el as HTMLInputElement).value)).toBe("2026-12-15")
      const mobilePrices = '#ride-prices ::-p-aria([role="link"][name="See prices"])'
      expect(await page.$eval(mobilePrices,el => [el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual([bindings.get("search"),"search"])
      await page.tap(mobilePrices)
      await page.waitForSelector(".schedule-error",{visible:true})
      expect(await page.$eval(".schedule-error:not([hidden])",el => el.textContent)).toContain("HH:mm")
      expect(await focused()).toBe("Time")
      expect(await state()).toEqual(draft)
      await page.tap(time)
      await page.waitForSelector("#ride-times",{visible:true})
      await page.tap('#ride-times ::-p-aria([role="option"][name="9:30 AM"])')
      expect(await page.$eval(time,el => (el as HTMLInputElement).value)).toBe("09:30")
      await page.click('::-p-aria([role="button"][name="Clear dropoff location"])')
      expect(await page.$eval("input#rv-pudo-select-drop0",el => [el.value,document.activeElement === el])).toEqual(["",true])
      expect(await station.evaluate(el => el.getAttribute("aria-pressed"))).toBe("false")
      expect(await state()).toEqual(draft)
      await page.locator('input#rv-pudo-select-drop0').fill("airport")
      await page.keyboard.press("Escape")
      expect(await page.$eval(".route-map",el=>el.getAttribute("aria-label"))).toBe("Route from Home to JFK Airport")
      await page.tap(ride)
      await page.waitForSelector("#ride-menu",{visible:true})
      expect(await page.$eval(ride,el => el.getAttribute("aria-expanded"))).toBe("true")
      const airport = await page.$('::-p-aria([role="link"][name="airport rides"])')
      expect(await airport?.evaluate(el=>[el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual(['spec/index.md, "Story: Find and select"',"search"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),airport!.click()])
      expect((await state()).results.map(item=>item.id)).toEqual(["airport"])
      await open((await state()).results[0])
      expect(await scheduled()).toEqual(["2026-12-15","09:30"])
      await page.goto(root)
      await page.setViewport({width:800,height:600})
      await home()
    }
    if (id === "instacart") {
      await page.setViewport({width:1440,height:900})
      // spec/index.md, "Story: Find and select"
      const skipThrough = async (content:string,where:string) => {
        const initial = page.viewport()!
        const before = await state()
        for (const width of [320,390,768,970,1152,1440]) {
          await page.setViewport({width,height:900})
          await page.evaluate(() => scrollTo(0,0))
          const link = await page.$('::-p-aria([role="link"][name="Skip Navigation"])')
          expect(await link!.evaluate(el => {
            const tabbable = [...document.querySelectorAll<HTMLElement>("a[href],button,input,select,textarea,summary,[tabindex]")]
              .filter(node => node.tabIndex >= 0 && !node.matches(":disabled") && node.checkVisibility())
            const beforeLink = el.closest("#commonHeader")?.querySelector(".ic-notice:not([hidden]) button")
            const order = beforeLink ? tabbable[0] === beforeLink && tabbable[1] === el : tabbable[0] === el
            const {width,height} = el.getBoundingClientRect()
            return [document.querySelectorAll("#skip_navigation_link").length,order,el.getAttribute("href"),el.textContent,width,height,getComputedStyle(el).clipPath]
          }),`${where} skip at ${width}`).toEqual([1,true,"#" + content,"Skip Navigation",300,40,"inset(50%)"])
          const banner = await page.$('#commonHeader .ic-notice:not([hidden]) ::-p-aria([role="button"][name="Dismiss offer banner"])')
          if (banner) {
            await banner.focus()
            await page.keyboard.press("Tab")
            expect(await link!.evaluate(el=>el === document.activeElement)).toBe(true)
          } else await link!.focus()
          await page.keyboard.press("Tab")
          await page.keyboard.down("Shift")
          await page.keyboard.press("Tab")
          await page.keyboard.up("Shift")
          expect(await link!.evaluate(el => {
            const {x,y,width,height} = el.getBoundingClientRect()
            return [el === document.activeElement,getComputedStyle(el).clipPath,document.elementFromPoint(x + width/2,y + height/2) === el,x >= 0 && y >= 0 && x + width <= innerWidth,width,height]
          }),`${where} focused skip at ${width}`).toEqual([true,"none",true,true,300,40])
          await page.keyboard.press("Enter")
          await page.waitForSelector(`#${content}:focus`)
          expect(await page.$eval(`#${content}`,el => {
            const top = el.getBoundingClientRect().top
            const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 1
            return [el === document.activeElement,(el as HTMLElement).tabIndex,Math.abs(top) <= 1 || end && top >= 0 && top < innerHeight]
          }),`${where} content at ${width}`).toEqual([true,-1,true])
        }
        expect(await state()).toEqual(before)
        await page.setViewport(initial)
        await page.evaluate(() => scrollTo(0,0))
      }
      expect(await page.$("body.store-brand-instacart > #react-root > header.e-nwkped + main.e-i67yg1 + footer")).toBeTruthy()
      expect(await page.$("#react-root > header.e-nwkped > .e-11qtavt:first-child > a#skip_navigation_link:first-child[href='#main-content'][aria-label='Skip Navigation'] + dialog#ic-drawer")).toBeTruthy()
      await skipThrough("main-content","shop")
      expect(await page.$eval("#react-root > header form.e-1jachf5[role=search]",form => [
        form.firstElementChild?.matches("button.e-1u55v2j[type=submit][aria-label=Search]"),
        form.querySelector("#search-bar-input")?.getAttribute("aria-describedby"),new FormData(form as HTMLFormElement).get("operation")
      ])).toEqual([true,"search-term-accessibility-navigation","search"])
      const department = await page.$('#react-root > footer ::-p-aria([role="link"][name="Pantry"])')
      expect(await department?.evaluate(el=>[el.tagName,el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
        .toEqual(["A",bindings.get("search"),"search","search"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),department!.press("Enter")])
      expect((await state()).query).toBe("Pantry")
      await home()
      expect(await page.$eval("#homepage-hero-image > img",img=>[(img as HTMLImageElement).naturalWidth,(img as HTMLImageElement).naturalHeight])).toEqual([640,182])
      const drawer = 'button[data-testid=hamburger-button][aria-label="Open main menu"]'
      await page.click(drawer)
      await page.waitForSelector('dialog[aria-label="Main menu"][open]')
      await page.keyboard.press("Escape")
      await page.waitForSelector(drawer+'[aria-expanded=false]')
      expect(await page.$eval(drawer,node=>node === document.activeElement)).toBe(true)
      await page.click(drawer)
      await page.click('button[data-testid=close-button][aria-label="Close main menu"]')
      expect(await page.$("dialog#ic-drawer[open]")).toBeNull()
      const nextStores = 'button[data-testid=ArrayRightIcon][aria-label="Next Retailers"]'
      const priorStores = 'button[data-testid=ArrayLeftIcon][aria-label="Previous Retailers"]'
      expect(await page.$(priorStores+":disabled")).toBeTruthy()
      await page.click(nextStores)
      await page.waitForSelector(priorStores+":enabled")
      expect(await page.$eval(".e-1h5i4fc",strip=>strip.scrollLeft)).toBeGreaterThan(0)
      await page.click(priorStores)
      await page.waitForSelector(priorStores+":disabled")
      const visibleStores = () => page.$$eval(".e-2p72iv > li:not([hidden]) .e-1legwu9",rows=>rows.map(store=>store.textContent))
      expect(await visibleStores()).toHaveLength(12)
      await page.click('::-p-aria([role="button"][name="Show all"])')
      expect(await visibleStores()).toHaveLength(16)
      await page.click('::-p-aria([role="button"][name="Show less"])')
      expect(await visibleStores()).toHaveLength(12)
      const filter = async (label:string,key:string,count:number) => {
        const selector = 'section[aria-label="Retailer filters"] button[data-testid=list-filter-button-'+key+']'
        expect(await page.$eval(selector,el=>el.textContent)).toBe(label)
        await page.click(selector)
        expect(await page.$eval(selector,el=>el.getAttribute("aria-current"))).toBe("true")
        expect(await visibleStores()).toHaveLength(count)
      }
      await filter("EBT","acceptsEbt",5)
      await filter("Fastest","fastest",3)
      expect(await visibleStores()).toEqual(["Lincoln Market","ALDI","Family Dollar"])
      await filter("Offers","offers",4)
      await filter("Low prices","lowPrices",4)
      await filter("Grocery","grocery",8)
      await filter("Alcohol","alcohol",0)
      expect(await page.$eval("#ic-retailers [role=status]",message=>message.textContent)).toContain("No stores match")
      await filter("Pickup","pickup",6)
      await filter("No markups","priceParity",4)
      await filter("Convenience","convenience",3)
      await filter("Wholesale","wholesale",1)
      expect(await visibleStores()).toEqual(["Costco"])
      await filter("Retail","retail",9)
      await filter("All","allStores",12)
      await page.click('::-p-aria([name="Explore store offers"][role="button"])')
      expect(await visibleStores()).toEqual(["Lincoln Market","Food Bazaar","Family Dollar","PetSmart"])
      const location = 'span[aria-controls="ic-area"][role=button]'
      await page.focus(location)
      await page.keyboard.press("Space")
      await page.click('#ic-area[open] button[value="Manhattan"]')
      await page.waitForFunction(() => document.querySelector(".e-1fazlne")?.textContent === "Manhattan")
      expect(await visibleStores()).toEqual([])
      await filter("All","allStores",8)
      await page.click(location)
      await page.keyboard.press("Escape")
      expect(await page.$eval(location,el=>el.textContent)).toBe("Manhattan")
      expect((await state()).query).toBe("")
      const offer = await page.$('::-p-aria([role="link"][name="Costco By 12:45pm"])')
      expect(await offer?.evaluate(el=>[el.tagName,el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
        .toEqual(["A",bindings.get("search"),"search","search"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),offer!.press("Enter")])
      expect((await state()).query).toBe("Costco")
      await home()
      const menu = 'button[aria-label="Main Menu"][data-testid="hamburger-coachmark-button"]'
      const expanded = () => page.$eval(menu,el => el.getAttribute("aria-expanded"))
      await page.waitForSelector("#store-menu-wrapper:not([hidden])")
      expect(await expanded()).toBe("true")
      await page.click(menu)
      expect(await expanded()).toBe("false")
      expect(await page.$("#store-menu-wrapper[hidden]")).toBeTruthy()
      await page.click(menu)
      const tray = 'button[aria-label="View Cart. 0 unique items in your cart"]'
      expect(await page.$eval(tray,el => el.matches(":disabled"))).toBe(true)
      const logos = await page.$$eval('#store-wrapper a.e-175lbhj img',images=>images.map(el=>{
        const image = el as HTMLImageElement
        const name = image.closest("a")!.getAttribute("aria-label")
        return [name,image.alt,image.naturalWidth,image.naturalHeight]
      }))
      expect(new Set(logos.map(row => row[0])).size).toBe(16)
      for (const [name,alt,w,h] of logos) expect([alt,w,h]).toEqual([name + " logo",108,108])
      const choose = async (name:string) => {
        const link = await page.$(`::-p-aria([name="${name}"][role="link"])`)
        expect(await link?.evaluate(el => [el.tagName,el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
          .toEqual(["A",bindings.get("search"),"search","search"])
        await link!.focus()
        expect(await link!.evaluate(el => el === document.activeElement && el.getAttribute("data-query"))).toBe(name)
        const [response] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("Enter")])
        expect(response?.status()).toBe(200)
        const selected = await state()
        expect(selected.query).toBe(name)
        expect(await page.$eval("input#search-bar-input",el=>(el as HTMLInputElement).value)).toBe(name)
        return selected.results.map(r=>r.id)
      }
      expect(await choose("Best Buy")).toEqual(["charger","headphones"])
      // spec/index.md, "Story: Find and select"
      const shellHeader = ".ic-search > .e-ervea7 > header#commonHeader"
      const shellNamed = (role:string,name:string,scope = shellHeader) => `${scope} ::-p-aria([role="${role}"][name="${name}"])`
      const shellBox = (selector:string) => page.$eval(selector,node => {
        const {x,y,width,height} = node.getBoundingClientRect()
        const top = document.querySelector("body > .bar")!.getBoundingClientRect().bottom
        return [x,y - top,width,height]
      })
      const near = async (selector:string,expected:number[]) => {
        const actual = await shellBox(selector)
        actual.forEach((value,i) => expect(Math.abs(value - expected[i]),`${selector} ${actual.join(",")}`).toBeLessThanOrEqual(1))
      }
      const shellSearch = shellHeader + " form[role=search]"
      const clearField = shellNamed("button","Clear search bar")
      const shellCart = shellNamed("button","View Cart. 0 unique items in your cart")
      const shellMenu = shellNamed("button","Main Menu")
      const shellHome = shellHeader + ' nav[aria-label=Workspace] ::-p-aria([role="button"][name="Home"])'
      const firstAdd = '#results ::-p-aria([role="button"][name="Add USB-C wall charger"])'
      expect(await page.$('::-p-aria([role="button"][name="Sign in"])')).toBeNull()
      expect(await page.$eval(shellSearch,form => [
        form.matches(".search.e-k62h46"),new FormData(form as HTMLFormElement).get("operation"),new FormData(form as HTMLFormElement).get("q"),
        form.querySelector(":scope > button[type=submit][aria-label=Search]")?.getAttribute("data-quint"),
        form.querySelector("input#search-bar-input[name=q][aria-label=Search] + .e-ugwvw9 > button.e-pp9ca7[type=submit][tabindex='0']") !== null
      ])).toEqual([true,"search","Best Buy","search",true])
      expect(await page.$eval(clearField,el => [el.hasAttribute("data-quint"),el.closest("form")?.getAttribute("role")])).toEqual([false,"search"])
      expect(await page.$eval(shellHome,el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get("search"),"search"])
      expect(await page.$eval(shellCart,el => [el.matches(":disabled"),el.previousElementSibling?.matches('nav[aria-label="Workspace"]')])).toEqual([true,true])
      expect(await page.$eval('#store-menu-wrapper nav[aria-label="Shop"]',nav => [...nav.querySelectorAll("a")].map(link => [link.textContent,link.getAttribute("data-quint")])))
        .toEqual([["Home","search"],["Grocery","search"],["Retail","search"],["Offers","search"],["Express","search"]])
      await near(shellHeader + " > div.ic-notice[role=region]:not([hidden])",[0,0,1440,70])
      await near(shellHeader + " .ic-top",[0,70,1440,80])
      await near(shellMenu,[20,94,32,32])
      await near(shellHeader + " a.e-vsfbl8",[68,82,196,56])
      await near(shellSearch,[288,82,787,56])
      expect((await shellBox(shellSearch))[2]).toBe(786.890625)
      await near(shellHeader + " .ic-notice button.e-38w375",[1396,21.296875,28,27.390625])
      const shellSubmit = shellSearch + " > button.e-1u55v2j[type=submit][aria-label=Search][data-quint=search]"
      await near(shellSubmit,[300,97.9765625,24,27.390625])
      const [,,submitWidth,submitHeight] = await shellBox(shellSubmit)
      expect([submitWidth,submitHeight]).toEqual([24,27.390625])
      await near(clearField,[1023,90,40,40])
      await near(shellCart,[1344,90,72,40])
      await near('#store-menu-wrapper ::-p-aria([role="link"][name="Home"])',[16,166,177,40])
      const [filterX,filterY] = await shellBox('.ic-search .ic-filters ::-p-aria([role="button"][name="All"])')
      expect([Math.round(filterX),Math.round(filterY)]).toEqual([266,166])
      expect(Math.round((await shellBox(".workspace.ic-results"))[0])).toBe(266)
      expect(await page.$(shellHeader + " > div.ic-notice + div.e-17dcwbw > div.e-1ozi6nc > a#skip_navigation_link:first-child[href='#store-wrapper'][aria-label='Skip Navigation']")).toBeTruthy()
      await skipThrough("store-wrapper","results")
      const skip = shellHeader + ' ::-p-aria([role="link"][name="Skip Navigation"])'
      await page.focus(skip)
      await page.keyboard.press("Enter")
      await page.waitForSelector('#store-wrapper[role=main]:focus')
      await page.evaluate(() => window.scrollTo(0,0))
      expect(await state()).toMatchObject({query:"Best Buy"})
      for (const width of [320,390,768,970,1152,1440]) {
        await page.setViewport({width,height:900})
        for (const control of [shellMenu,shellHeader + " a.e-vsfbl8",shellSearch + " input#search-bar-input",clearField,shellCart,shellHome]) {
          const [x,,w,h] = await shellBox(control)
          expect([x >= 0,x + w <= width,w > 0,h > 0],`${control} at ${width}`).toEqual([true,true,true,true])
        }
        expect(await page.$eval(firstAdd,el => {
          el.scrollIntoView({block:"center"})
          const {x,y,width,height} = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(x + width/2,y + height/2))
        }),`results at ${width}`).toBe(true)
      }
      await page.evaluate(() => scrollTo(0,0))
      await page.click(clearField)
      expect(await page.$eval(shellSearch + " input#search-bar-input",el => {
        const list = document.getElementById(el.getAttribute("aria-controls")!)!
        const shown = [...list.querySelectorAll('[role="option"]:not([hidden])')].map(option => option.textContent)
        return [(el as HTMLInputElement).value,el === document.activeElement,el.getAttribute("aria-expanded"),list.hidden,shown.length > 0 && shown.length <= 6]
      })).toEqual(["",true,"true",false,true])
      expect(await page.$(clearField)).toBeNull()
      expect(await page.$eval(shellHeader+' button[aria-label="Clear search bar"]',el => (el as HTMLButtonElement).hidden)).toBe(true)
      await page.keyboard.press("Escape")
      expect(await page.$eval(shellSearch + " [data-suggestions]",el => (el as HTMLElement).hidden)).toBe(true)
      await page.keyboard.type("Best")
      expect(await page.$eval(clearField,el => (el as HTMLButtonElement).hidden)).toBe(false)
      expect((await state()).query).toBe("Best Buy")
      await page.click(shellNamed("button","Dismiss offer banner"))
      await page.waitForSelector(shellHeader + " > div.ic-notice[role=region][hidden]")
      await near(shellHeader + " .ic-top",[0,0,1440,80])
      expect((await state()).query).toBe("Best Buy")
      await step("Add USB-C wall charger","addToCart")
      expect((await state()).cart).toEqual(["charger"])
      await page.click('button[aria-controls="shopping-cart"]')
      expect(await page.$eval("#shopping-cart",el=>el === document.activeElement)).toBe(true)
      expect((await step("Remove USB-C wall charger","removeFromCart")).cart).toEqual([])
      await home()
      await page.setViewport({width:390,height:844})
      await page.waitForSelector("#store-menu-wrapper[hidden]")
      const mobileMenu = 'nav.e-28p837 > button[data-testid=menu-button][aria-label="Open main menu"]'
      const openMenu = shellNamed("button","Open main menu","nav.e-28p837")
      const directoryHome = shellNamed("link","Instacart home","nav.e-28p837")
      const heroOffers = shellNamed("button","Explore store offers","[data-testid=AffordabilityHero]")
      const nearbyTimes = shellNamed("link","See delivery and pickup times at nearby stores.","[data-testid=AffordabilityHero]")
      await page.click(mobileMenu)
      expect(await page.$("#ic-drawer[open]")).toBeTruthy()
      for (const width of [320,768,970,1152,1440,390]) {
        await page.setViewport({width,height:844})
        expect(await page.$eval(width <= 860 ? mobileMenu : drawer,el => [el.checkVisibility(),el.getAttribute("aria-expanded")]),String(width))
          .toEqual([true,"true"])
        expect(await page.$eval("#ic-drawer[open]",el => el.contains(document.activeElement))).toBe(true)
      }
      await page.keyboard.press("Escape")
      await page.waitForSelector(mobileMenu+"[aria-expanded=false]")
      expect(await page.$eval(openMenu,el => el === document.activeElement)).toBe(true)
      expect(await page.$eval(".e-1505q65 img.e-fr1yqu",image=>image.getBoundingClientRect().width)).toBeGreaterThan(0)
      await page.click(menu)
      expect(await expanded()).toBe("true")
      await page.keyboard.press("Escape")
      expect(await expanded()).toBe("false")
      await page.click(menu)
      expect(await choose("Offers")).toEqual(["apples","coffee","notebook","dogtoy"])
      expect(await page.$eval("#results",el => el.scrollWidth > el.clientWidth)).toBe(true)
      expect(await step("Tennis ball dog toy","selectItem")).toMatchObject({view:"item",selected:"dogtoy",cart:[]})
      expect(await body()).toContain("Tennis ball dog toy")
      await skipThrough("store-wrapper","product")
      await home()
      await page.evaluate(async () => { await document.fonts.ready; scrollTo(0,0) })
      expect(await page.$eval("#react-root > header nav.e-28p837",nav => {
        const bar = nav.getBoundingClientRect()
        const field = nav.querySelector("form[role=search] #search-bar-input")!.getBoundingClientRect()
        return [bar.height,field.width > 0 && field.top >= bar.top && field.bottom <= bar.bottom]
      })).toEqual([64,true])
      expect(await page.$eval(location,el=>el.textContent)).toBe("NYC")
      expect(await page.$eval("#ic-retailers",nearby => nearby.getBoundingClientRect().top < document.querySelector(".e-idhp7a")!.getBoundingClientRect().top)).toBe(true)
      const chips = 'section[aria-label="Retailer filters"] ul'
      expect(await page.$eval(chips,list => [list.scrollWidth > list.clientWidth,list.scrollLeft])).toEqual([true,0])
      const box = (selector:string) => page.$eval(selector,node => {
        const {x,y,width,height} = node.getBoundingClientRect()
        return [x,y + scrollY,width,height].map(Math.round)
      })
      const showAll = '#ic-retailers ::-p-aria([role="button"][name="Show all"])'
      expect(await box(".bar")).toEqual([0,0,390,40])
      expect(await page.$eval(".bar strong",el => (el as HTMLElement).innerText)).toBe("Local simulation")
      for (const [selector,x,y,width,height,size] of [
        [openMenu,12,19,36,26,"13.3333px"],[directoryHome,48,18,24,28,"16px"],
        [heroOffers,16,163,358,56,"16px"],[nearbyTimes,16,239,358,33,"16px"],[showAll,140.4375,414,109.125,40,"16px"]
      ] as const) {
        expect(await mobileWorkspaceTarget(page,selector),selector).toEqual({
          x,y,width,height,fontFamily:'"Instacart Sans", "Instacart Sans Fallback", Arial, sans-serif',font:[size,"400","normal"],hit:true
        })
      }
      expect(await page.$eval(directoryHome,el => [el.matches(".e-1505q65 > a"),el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
        .toEqual([true,bindings.get("search"),"search","search"])
      expect(await page.$eval(heroOffers,el => el.matches('button.e-gioimx[type=submit][tabindex="0"][aria-controls=ic-retailers]'))).toBe(true)
      expect(await page.$eval(nearbyTimes,el => el.matches('a.e-1wbpkny[href="#ic-retailers"][tabindex="0"]'))).toBe(true)
      expect(await page.$eval(showAll,el => el.matches('button.e-hvcrjm[aria-controls=ic-store-list][aria-expanded=false]'))).toBe(true)
      expect(await box('#ic-retailers ::-p-aria([role="button"][name="NYC"])')).toEqual([129,338,42,18])
      expect(await page.$eval(chips + " button[aria-current=true]",button=>button.textContent)).toBe("All")
      for (const [label,x,width] of [["All",20,58],["EBT",86,58],["Fastest",152,78],["Offers",238,72],["Low prices",318,99]] as const)
        expect(await box(chips + ` ::-p-aria([role="button"][name="${label}"])`)).toEqual([x,378,width,32])
      expect(await visibleStores()).toEqual([])
      expect(await box(showAll)).toEqual([140,454,109,40])
      const carousel = '[aria-label="Retailer list carousel"]'
      const foodOffer = "$15 OFF Food Bazaar No markups"
      for (const [label,store,x] of [["Costco By 12:45pm","Costco",16],[foodOffer,"Food Bazaar",112],["Target By 9:30am","Target",207],["Brooklyn Fare No markups","Brooklyn Fare",303]] as const) {
        const card = shellNamed("link",label,carousel)
        expect(await page.$eval(card,el => [el.tagName,el.getAttribute("aria-label"),el.getAttribute("data-story"),el.getAttribute("data-action"),el.getAttribute("data-quint"),el.getAttribute("data-query")]))
          .toEqual(["A",label,bindings.get("search"),"search","search",store])
        expect(await box(card)).toEqual([x,608,64,107])
      }
      await page.click(showAll)
      expect(await visibleStores()).toHaveLength(16)
      await page.click('#ic-retailers ::-p-aria([role="button"][name="Show less"])')
      expect(await visibleStores()).toEqual([])
      const shortcut = await page.$('#ic-retailers ::-p-aria([role="link"][name="Groceries from Lincoln Market"])')
      expect(await shortcut?.evaluate(el=>[el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
        .toEqual([bindings.get("search"),"search","search"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),shortcut!.click()])
      expect((await state()).query).toBe("Lincoln Market")
      await home()
      const foodCard = carousel + ' a[data-query="Food Bazaar"]'
      await page.setViewport({width:1440,height:900})
      await page.waitForSelector(foodCard+'[aria-label="Food Bazaar No markups"]')
      expect(await page.$eval(foodCard,el => (el as HTMLElement).innerText.replace(/\s+/g," ").trim())).toBe("Food Bazaar No markups")
      expect((await mobileWorkspaceTarget(page,heroOffers)).font.slice(0,2)).toEqual(["19px","700"])
      expect((await mobileWorkspaceTarget(page,nearbyTimes)).font).toEqual(["13px","400","16px"])
      await page.setViewport({width:320,height:844})
      await page.waitForSelector(foodCard+`[aria-label="${foodOffer}"]`)
      const promoted = shellNamed("link",foodOffer,carousel)
      expect(await page.$eval(promoted,el => (el as HTMLElement).innerText.replace(/\s+/g," ").trim())).toBe(foodOffer)
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click(promoted)])
      const foodResults = await state()
      expect(foodResults.query).toBe("Food Bazaar")
      expect(foodResults.results.map(row=>row.id).sort()).toEqual(["bananas","bread","coffee","milk"])
      const beforeOffers = await home()
      await page.click(nearbyTimes)
      await page.waitForSelector("#ic-retailers:target")
      await page.click(heroOffers)
      expect(await page.$eval(chips + " button[aria-current=true]",button => [button.textContent,button === document.activeElement])).toEqual(["Offers",true])
      expect(await visibleStores()).toEqual(["Lincoln Market","Food Bazaar","Family Dollar","PetSmart"])
      expect(await state()).toEqual(beforeOffers)
      await page.setViewport({width:390,height:844})
      const [homeResponse] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click(directoryHome)])
      expect(homeResponse?.status()).toBe(200)
      expect((await state()).query).toBe("")
      expect(await visibleStores()).toEqual([])
      const retail = 'section[aria-label="Retailer filters"] button[data-testid=list-filter-button-retail]'
      await page.focus(retail)
      expect(await page.$eval(chips,list => list.scrollLeft)).toBeGreaterThan(0)
      await page.keyboard.press("Enter")
      expect(await page.$eval(retail,el=>[el.textContent,el.getAttribute("aria-current")])).toEqual(["Retail","true"])
      expect(await visibleStores()).toHaveLength(9)
      const nearbyCard = await page.$('#ic-retailers .e-2p72iv > li:not([hidden]) a[data-query="Target"][data-action=search][data-quint=search]')
      expect(await nearbyCard?.evaluate(el => [el.getAttribute("data-story"),el.querySelector(".e-1legwu9")?.textContent,el.getBoundingClientRect().width > 0]))
        .toEqual([bindings.get("search"),"Target",true])
      await nearbyCard!.scrollIntoView()
      expect(await nearbyCard!.evaluate(el => {
        const box = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(box.left + box.width / 2,box.top + box.height / 2))
      })).toBe(true)
      const [nearbyResponse] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),nearbyCard!.asLocator().click()])
      expect(nearbyResponse?.status()).toBe(200)
      expect((await state()).query).toBe("Target")
      await home()
      expect(await choose("Costco")).toEqual(["apples","milk","bananas","eggs","coffee","charger","organicgala","honeybox","cosmic","fuji","envy","dragonbox"])
      await home()
      await fill(queryName,"Wegm")
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("Enter")
      expect((await step("Search","search")).query).toBe("Wegmans")
      await home()
      await fill(queryName,"Best Buy apples")
      expect((await step("Search","search")).results).toEqual([])
      expect(await page.$eval("#results .empty",el => el.textContent)).toBe("No matches")
      expect(await page.$("#results [data-action]")).toBeNull()
      await home()
      const bakery = await step("Bakery","search")
      expect(bakery.results.map(row => row.id)).toEqual(["bread"])
      await home()
    }
    if (id === "cloudflare") {
      const original = await state()
      const trigger = 'cfdocs-search#search > button.search-button[type=button][aria-label=Search]'
      const reference = "body > div.cf-reference > header > div"
      const zone = 'cfdocs-search#search + div.zone-search[role=group][aria-label="Website search"]'
      const toggle = zone + ' > button[type=button][aria-label="DNS quick links"]'
      const actions = zone + ' > div#nav-action-buttons[role=navigation][aria-label=Cloudflare]:nth-child(3)'
      const focus = actions + ' > button.search-button[type=button][aria-label="Search Cloudflare"][data-focus=search]:nth-child(6)'
      const form = focus + ' + form[role=search]'
      const query = form + ' > input[type=text][name=q][aria-label=Search]'
      const guide = server.origin+"/sites/cloudflare/dns/?run="+run
      expect(await page.$(".cf-reference > header:first-child > div.absolute + div.relative")).toBeTruthy()
      expect(await page.$("div#_top > article:nth-child(5)")).toBeTruthy()
      expect(await page.$$('button[aria-label="Search Cloudflare"]')).toHaveLength(1)
      expect(await page.$eval(zone,el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get("search"),"search"])
      expect(await page.$eval(form+' > button[type=submit][data-action=search]',el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get("search"),"search"])
      await page.focus("body > a.skip-dns")
      await page.keyboard.press("Enter")
      await page.waitForSelector("#main-content:target")
      expect(await page.evaluate(()=>document.activeElement?.id)).toBe("main-content")
      const initialWidth = page.viewport()!
      try {
        await page.setViewport({width:390,height:844})
        const select = '.cf-reference select[aria-label="Jump to section"]'
        await page.select(select,"reference")
        await page.waitForSelector("#reference:target")
        expect(await page.evaluate(()=>document.activeElement?.id)).toBe("reference")
        expect(await page.$eval('.cf-toc a[aria-current="true"]',el=>el.getAttribute("href"))).toBe("#reference")
        await page.goBack()
        await page.waitForSelector("#main-content:target")
        await page.waitForFunction(()=>document.querySelector<HTMLSelectElement>(".cf-reference select")?.value==="_top")
        await page.goto(root)
        await page.click(toggle)
        expect(await page.$$eval(actions+" > a:not([hidden])",links => links.map(link => (link as HTMLAnchorElement).href)))
          .toEqual([root+"#dns-records",root+"#reference",guide,guide+"#features",guide+"#related-products"])
        for (const width of [320,390,768,970,1152,1440]) {
          await page.setViewport({width,height:844})
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
          expect(await page.$$eval([toggle,actions+" > a",focus,query,form+" > button[type=submit]",trigger].join(","),nodes => nodes.map(el => {
            const box = el.getBoundingClientRect()
            return el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))
          }))).toEqual(Array(10).fill(true))
          expect(await page.$eval(focus,el => [el.getBoundingClientRect().width,el.getBoundingClientRect().height])).toEqual([38,38])
        }
        await page.keyboard.press("ArrowUp")
        expect(await page.$(actions+' > a[href$="#related-products"]:focus')).toBeTruthy()
        await page.keyboard.press("ArrowDown")
        expect(await page.$(actions+' > a[href="#dns-records"]:focus')).toBeTruthy()
        await page.keyboard.press("Escape")
        expect(await page.$(toggle+'[aria-expanded=false]:focus')).toBeTruthy()
        await page.keyboard.press("/")
        expect(await page.$(query+":focus")).toBeTruthy()
        await page.keyboard.type("lan/tern")
        await page.keyboard.press("Escape")
        expect(await page.$(focus+":focus")).toBeTruthy()
        expect(await page.$eval(query,el => (el as HTMLInputElement).value)).toBe("lan/tern")
        await page.click(toggle)
        await page.click(actions+' > a[href="#reference"]')
        await page.waitForSelector("section#reference:target:focus")
        expect(await page.$(toggle+'[aria-expanded=false]')).toBeTruthy()
        await page.focus(toggle)
        await page.keyboard.press("End")
        await page.keyboard.press("ArrowUp")
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("Enter")])
        expect(page.url()).toBe(guide+"#features")
        expect(await page.$("article.docs-content h2#features:target")).toBeTruthy()
        await page.goto(root)
        expect(await state()).toEqual(original)
      } finally { await page.setViewport(initialWidth) }
      expect(await page.$(reference + " > div > " + trigger)).toBeTruthy()
      expect(await page.$eval(reference + ' > div > a[aria-label="Cloudflare Docs"] > img',img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
      expect(await page.$(reference + ' > div > nav[aria-label="Sections"]')).toBeTruthy()
      const dialog = 'dialog#docs-search[open]'
      const field = dialog + ' input[aria-label="Search documentation"]'
      expect(await page.$eval(trigger,el => el.closest("form"))).toBeNull()
      await page.click(trigger)
      expect(await page.$eval(field,el => document.activeElement === el)).toBe(true)
      await page.locator(field).fill("missing <tag>")
      await page.keyboard.press("Enter")
      expect(await page.$eval(dialog + " [role=status]",el => el.textContent)).toBe("No matching documentation")
      expect(await page.$$(dialog + " li:not([hidden])")).toHaveLength(0)
      expect(page.url()).toBe(root)
      await page.keyboard.press("Escape")
      expect(await page.$(dialog)).toBeNull()
      expect(await page.$eval(trigger,el => document.activeElement === el)).toBe(true)
      await page.keyboard.down("Control")
      await page.keyboard.press("k")
      await page.keyboard.up("Control")
      await page.locator(field).fill("IPv4 host")
      expect(await page.$$eval(dialog + " li:not([hidden]) a",nodes => nodes.map(el => el.textContent))).toEqual(["Reference"])
      await page.keyboard.press("ArrowDown")
      expect(await page.evaluate(() => document.activeElement?.getAttribute("href"))).toBe("#reference")
      await page.keyboard.press("Enter")
      await page.waitForSelector("#reference:target")
      expect(await page.$(dialog)).toBeNull()
      expect(await state()).toEqual(original)
      await page.goto(root)
      const viewport = page.viewport()!
      await page.setViewport({width:1440,height:900})
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click('::-p-aria([name="Cloudflare Docs"][role=link])')])
      expect(page.url()).toBe(server.origin+"/sites/cloudflare/dns/?run="+run)
      await page.evaluate(async () => { await document.fonts.ready })
      expect(await page.$eval(".dns-guide",node => [node.getAttribute("data-story"),node.getAttribute("data-quint")]))
        .toEqual([bindings.get("search"),"search"])
      expect(await page.$eval("main h1",node => node.textContent)).toBe("Cloudflare DNS")
      expect(await page.evaluate(() => document.fonts.check('400 16px "CF Inter"'))).toBe(true)
      expect(await page.$$("#desktop-sidebar ul.top-level > li")).toHaveLength(20)
      const filter = '#desktop-sidebar input[aria-label="Filter navigation"]'
      await page.keyboard.press("/")
      expect(await page.$eval(filter,node => node === document.activeElement)).toBe(true)
      await page.locator(filter).fill("no-match-docs")
      expect(await page.$("#desktop-sidebar [role=status]:not([hidden])")).not.toBeNull()
      await page.locator(filter).fill("Update nameservers")
      const preview = "dialog#doc-summary[open]"
      await page.click('#desktop-sidebar ::-p-aria([name="Update nameservers"][role=link])')
      expect(await page.$eval(preview+" h2",node => node.textContent)).toBe("Update nameservers")
      expect(await page.$eval(preview+" code",node => node.textContent)).toBe("/dns/nameservers/update-nameservers/")
      await page.keyboard.press("Escape")
      await page.focus(filter)
      await page.keyboard.press("Home")
      await page.keyboard.down("Shift")
      await page.keyboard.press("End")
      await page.keyboard.up("Shift")
      await page.keyboard.press("Backspace")
      expect(await page.$eval(filter,node => node.value)).toBe("")
      expect(await page.$("#desktop-sidebar button[aria-expanded=true]")).toBeNull()
      await page.click('#desktop-sidebar ::-p-aria([name="Nameservers"][role=button])')
      expect(await page.$("#desktop-sidebar button[aria-expanded=true]")).not.toBeNull()
      await page.keyboard.down("Control")
      await page.keyboard.press("k")
      await page.keyboard.up("Control")
      await page.locator(field).fill("no-match-docs")
      expect(await page.$eval(dialog+" [role=status]",node => node.textContent)).toBe("No matching documentation")
      await page.locator(field).fill("cname flattening")
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("Enter")
      expect(await page.$eval(preview+" h2",node => node.textContent)).toBe("CNAME flattening")
      await page.click(preview+" button")
      await page.click("[data-nb-page-actions-copy]")
      expect(await page.$eval("dialog#markdown[open] textarea",node =>
        node.selectionStart === 0 && node.selectionEnd === node.value.length && node.value.startsWith("# Cloudflare DNS"))).toBe(true)
      await page.keyboard.press("Escape")
      await page.click("[data-nb-page-actions-view]")
      expect(await page.$("dialog#markdown[open]")).not.toBeNull()
      await page.keyboard.press("Escape")
      await page.click("[data-nb-theme-toggle]")
      expect(await page.$(".dns-guide[data-theme=light]")).not.toBeNull()
      expect(await page.$("aside astro-island > #feedback-form-toc")).toBeTruthy()
      await page.click('#feedback-form-toc ::-p-aria([name="Yes"][role=button])')
      expect(await page.$eval("#feedback-form-toc p",node => node.textContent)).toBe("Feedback noted locally")
      await page.click('aside a[href="#features"]')
      await page.waitForSelector("#features:target")
      await page.setViewport({width:390,height:844})
      await page.click('[aria-label="Open navigation"]')
      expect(await page.$eval(filter,node => node === document.activeElement)).toBe(true)
      await page.keyboard.press("Escape")
      expect(await page.$("#desktop-sidebar.mobile-open")).toBeNull()
      await page.select('select[aria-label="Jump to section"]',"related-products")
      await page.waitForSelector("#related-products:target")
      await page.click(`.dns-guide[data-story='spec/index.md, "Story: Find and select"'][data-quint="search"] header ::-p-aria([role="button"][name="Open navigation"])`)
      expect(await page.$("#desktop-sidebar.mobile-open #header-login-button")).toBeTruthy()
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click('#header-login-button')])
      expect(page.url()).toBe(root)
      expect(await state()).toEqual(original)
      await page.setViewport(viewport)
      await page.click('button[aria-label="Search Cloudflare"]')
      expect(await page.evaluate(() => document.activeElement?.getAttribute("name"))).toBe("q")
    }
    const previews = await page.$$eval("img.art",imgs => imgs.map(img => [img.naturalWidth,img.naturalHeight,img.alt]))
    if (["instagram","facebook","tiktok","youtube","spotify","instacart","craigslist"].includes(id)) {
      expect(previews).toHaveLength(active.results.length)
      for (const preview of previews) expect(preview).toEqual([480,300,expect.stringMatching(/ preview$/)])
    }
    await page.setViewport({width:390,height:844})
    const screen = await page.evaluate(() => ({
      overflow:document.documentElement.scrollWidth > innerWidth,
      unlabeled:[...document.querySelectorAll("button")].filter(el => !(el.textContent.trim() || el.getAttribute("aria-label")?.trim())).length,
      forms:[...document.forms].every(form => form.action === location.href && form.method === "post")
    }))
    expect(screen).toEqual({overflow:false,unlabeled:0,forms:true})
    if (id === "chase") {
      const menu = 'nav[aria-label="Customer service"] > ul.jjaBcm[role=menubar][aria-label=Shortcuts]'
      const items = menu + ' > li[role=none] [role=menuitem]'
      for (const width of [320,390,768,970,1152,1440]) {
        await page.setViewport({width,height:844})
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        expect(await page.$$eval(items,nodes => nodes.map(el => {
          const {x,y,width,height} = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(x + width/2,y + height/2))
        }))).toEqual([true,true,true,true])
      }
      const openMenu = '::-p-aria([role="button"][name="Open side menu"])'
      const inDrawer = "#bill-drawer:popover-open"
      expect(await page.$(openMenu)).toBeNull()
      for (const width of [320,390]) {
        await page.setViewport({width,height:844,hasTouch:true})
        const trigger = await page.$(openMenu)
        expect(await trigger!.evaluate(el => {
          const {x,y,width,height} = el.getBoundingClientRect()
          const top = document.querySelector(".bar")!.getBoundingClientRect().bottom
          return [el.matches("header .dxzVzG > .yhrpbtf4xfda0c > button.impkxb"),el.getAttribute("popovertarget"),x,y-top,width,height,el.contains(document.elementFromPoint(x+1,y+1))]
        })).toEqual([true,"bill-drawer",16,52.375,24,29,true])
        await trigger!.press("Enter")
        expect(await page.$(inDrawer + " button:focus")).toBeTruthy()
        await page.keyboard.press("Escape")
        expect(await page.$(inDrawer)).toBeNull()
        expect(await trigger!.evaluate(el => document.activeElement === el)).toBe(true)
        await trigger!.tap()
        await page.tap(inDrawer+' ::-p-aria([role="button"][name="Close side menu"])')
        expect(await page.$(inDrawer)).toBeNull()
        for (const [label,target] of [["Go to bills","bill-main"],["Available balance","bill-balance"],["Payment activity","payment-activity"],["Payment activity","payment-activity"],["Search payees","payee-search-input-box"]]) {
          await page.tap(openMenu)
          expect(await page.$eval(inDrawer,node => (node as HTMLElement).innerText)).toContain("No real payments")
          const [jump] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.tap(inDrawer+' ::-p-aria([role="link"][name="'+label+'"])')])
          expect(jump?.status()).toBe(200)
          expect(await page.$("script,iframe")).toBeNull()
          expect(await page.$(inDrawer)).toBeNull()
          await page.waitForSelector("#" + target + ":target:focus",{visible:true})
          expect(await page.evaluate(() => [document.activeElement?.id,location.hash])).toEqual([target,"#"+target])
        }
        expect(await state()).toEqual(active)
        await page.goto(root)
      }
      await page.setViewport({width:1440,height:844,hasTouch:false})
      const skip = await page.$('::-p-aria([role="link"][name="Skip to main content"])')
      expect(await skip!.evaluate(el => el.matches(".foundation_theme > .cKJAcg:nth-child(7) > a.emqwLN:first-child"))).toBe(true)
      expect(await page.$$eval(".billdesk a[accesskey]",links => links.map(link => [link.getAttribute("accesskey"),link.getAttribute("href")]))).toEqual([
        ["1","#bill-main"],["2","#bill-balance"],["3","#payment-activity"],["4","#payee-search-input-box"]
      ])
      await skip!.press("Enter")
      const focused = () => page.evaluate(() => document.activeElement?.id)
      expect(await focused()).toBe("bill-main")
      const shortcut = (name:string) => page.$(menu + ` ::-p-aria([role="menuitem"][name="${name}"])`)
      const balance = await shortcut("Balance")
      await balance!.click()
      expect(await focused()).toBe("bill-balance")
      const help = await shortcut("Keyboard help")
      await help!.press("Enter")
      expect(await page.$('#bill-keys[role=region]:popover-open button:focus')).toBeTruthy()
      await page.keyboard.press("Escape")
      expect(await page.$("#bill-keys:popover-open")).toBeNull()
      expect(await help!.evaluate(el => document.activeElement === el)).toBe(true)
      const activity = await shortcut("Activity")
      await page.keyboard.press("Tab")
      expect(await activity!.evaluate(el => document.activeElement === el)).toBe(true)
      await page.keyboard.press("Enter")
      expect(await focused()).toBe("payment-activity")
      const find = await shortcut("Search")
      expect(await find!.evaluate(el => el.matches('li[role=none]:nth-child(4) > a.fASFND[type=link]'))).toBe(true)
      await find!.click()
      expect(await focused()).toBe("payee-search-input-box")
      expect(await state()).toEqual(active)
    }
    await page.setViewport({width:1280,height:850})
    const supports = (a: string) => active.actions.includes(a)
    const search = async (q: string) => {
      await fill(queryName,q)
      const response = await step("Search","search")
      expect(response.query).toBe(q)
      expect(await body()).toContain(q)
      return response
    }
    if (["x","google","youtube","spotify","instacart","taskrabbit","uber"].includes(id)) {
      const chooser = `${searchScope} [name="${queryName}"]`
      const list = await page.$eval(chooser,input => input.getAttribute("aria-controls"))
      expect(list).toBeTruthy()
      const popup = "#" + list
      const expanded = () => page.$eval(chooser,input => input.getAttribute("aria-expanded"))
      const typed = () => page.$eval(chooser,input => (input as HTMLInputElement).value)
      if (id === "taskrabbit") {
        const trigger = searchScope + ' button.TRButton-Root[form=tr-search][data-testid="searchButton"]'
        const control = await page.$(trigger)
        expect(await page.$$(trigger)).toHaveLength(1)
        expect(await control!.evaluate(el => [el.getAttribute("type"),el.getAttribute("data-story"),el.getAttribute("data-quint")]))
          .toEqual(["button",'spec/index.md, "Story: Find and select"',"search"])
        expect(await expanded()).toBe("false")
        await control!.click()
        expect(await page.$eval(chooser,el => document.activeElement === el)).toBe(true)
        expect(await expanded()).toBe("true")
        expect(await page.$eval(popup,el => el.getAttribute("role"))).toBe("listbox")
        const displayed = () => page.$$eval(popup + ' [role=option]:not([hidden])',nodes => nodes.map(el => el.textContent))
        expect(await displayed()).toEqual(active.results.map(row => row.title))
        await page.keyboard.press("ArrowDown")
        await page.keyboard.press("Enter")
        expect(await typed()).toBe(active.results[0].title)
        expect(await control!.evaluate(el => el.getAttribute("type"))).toBe("submit")
        await page.keyboard.press("End")
        await page.keyboard.down("Shift")
        await page.keyboard.press("Home")
        await page.keyboard.up("Shift")
        await page.keyboard.press("Backspace")
        expect(await typed()).toBe("")
        expect(await control!.evaluate(el => el.getAttribute("type"))).toBe("button")
        expect(await expanded()).toBe("false")
        await page.keyboard.press("Enter")
        expect(await expanded()).toBe("true")
        await page.keyboard.press("Escape")
        expect(await expanded()).toBe("false")
        expect(await state()).toEqual(active)
        await fill(queryName,term)
        expect(await displayed()).toEqual(["Furniture assembly"])
        expect(await control!.evaluate(el => el.getAttribute("type"))).toBe("submit")
      }
      await fill(queryName,term)
      expect(await expanded()).toBe("true")
      await page.keyboard.press("ArrowUp")
      const activeOption = await page.$eval(chooser,input => input.getAttribute("aria-activedescendant"))
      expect(activeOption).toBeTruthy()
      expect(await page.$(popup + ' [aria-selected="true"]#' + activeOption)).toBeTruthy()
      await page.keyboard.press("Escape")
      expect(await expanded()).toBe("false")
      expect(await typed()).toBe(term)
      await page.keyboard.press("ArrowDown")
      const first = await page.$eval(popup + ' [aria-selected="true"]',row => row.textContent!)
      await page.keyboard.press("Enter")
      expect(await expanded()).toBe("false")
      expect(await typed()).toBe(first)
      expect((await state()).query).toBe("")
      await fill(queryName,term)
      await page.click(popup + ' [role=option]:not([hidden])')
      expect(await typed()).toBe(first)
      expect((await state()).query).toBe("")
      const selected = await step("Search","search")
      expect(selected.query).toBe(first)
      expect(selected.results.some(r => r.title === first)).toBe(true)
      await home()
      await fill(queryName,"nomatch7352")
      expect(await expanded()).toBe("false")
    }
    if (id === "google") {
      expect(await page.$("body > div.plsC5e.RqyYHe > div.acUsEb.Q6KTif > form[role=search] textarea.gLFyf")).toBeTruthy()
      expect(await page.$("body > div.plsC5e.RqyYHe > #sI1XGe")).toBeTruthy()
      expect(await page.$(".Q6KTif > dialog#voice + form[role=search] > div > .A8SBwf > .RNNXgb + #Alh6id.UUbT9.EyBRub[role=listbox] + .FPdoLc.T14B5e")).toBeTruthy()
      const initial = await state()
      const draft = (selector = 'textarea#ti6dpd[role=combobox][aria-label=Search]') => page.$eval(selector,el =>
        [(el as HTMLTextAreaElement | HTMLInputElement).value,document.activeElement === el,el.getAttribute("aria-expanded")])
      const clear = 'form[role=search] ::-p-aria([role="button"][name="Clear"])'
      const notice = () => page.$eval('#suggestion-status[role=status]',el => el.textContent)
      expect(await notice()).toBe("No suggestions. Press Enter to search.")
      await page.click(clear)
      expect(await draft()).toEqual(["",true,"false"])
      expect(await notice()).toBe("")
      expect(await page.$(clear)).toBeNull()
      await page.keyboard.press("/")
      await page.keyboard.down("Shift")
      await page.keyboard.press("Enter")
      await page.keyboard.up("Shift")
      expect(await draft()).toEqual(["/\n",true,"false"])
      const wideViewport = page.viewport()
      await page.setViewport({width:390,height:844})
      await page.waitForSelector("input#mib:focus")
      expect(await draft('input#mib[role=combobox][aria-label="Google Search"]')).toEqual(["/ ",true,"false"])
      await page.setViewport(wideViewport)
      await page.waitForSelector("textarea#ti6dpd:focus")
      expect(await draft()).toEqual(["/\n",true,"false"])
      await page.focus('#ZnpjSd a[href="#results"]')
      await page.keyboard.press("Enter")
      expect(await page.$("#results:focus")).toBeTruthy()
      await page.focus('#ZnpjSd a[href="#ti6dpd"]')
      await page.keyboard.press("Enter")
      expect(await draft()).toEqual(["/\n",true,"false"])
      expect(await state()).toEqual(initial)
      expect(await page.$$eval(".CoM3Df a.w5hRs,.gb_R .gb_da,.Ij8KCd a.eQtdDf",nodes => nodes.map(el => el.textContent))).toEqual([
        "About","Store","Gmail","Images","Advertising","Business","How Search works",
        "Build, create, and do more with AI tools from Google","Privacy","Terms"
      ])
      const focusedText = () => page.evaluate(() => document.activeElement?.textContent?.trim())
      expect(await page.$$eval("#google-apps[hidden] img",images => images.map(img => {
        const icon = img as HTMLImageElement
        return icon.complete && icon.naturalWidth > 0
      }))).toEqual([true,true,true,true])
      const apps = await page.$('::-p-aria([role="button"][name="Google apps"])')
      expect(apps).toBeTruthy()
      await apps!.press("Enter")
      expect(await apps!.evaluate(el => el.getAttribute("aria-expanded"))).toBe("true")
      expect(await focusedText()).toBe("Search")
      expect(await page.$$eval("#google-apps a",links => links.map(el => el.getAttribute("href"))))
        .toEqual(["google","youtube","gmail","gcal"].map(site => "/sites/" + site + "/?run=" + run))
      await page.keyboard.press("ArrowDown")
      expect(await focusedText()).toBe("YouTube")
      await page.keyboard.press("Escape")
      expect(await apps!.evaluate(el => document.activeElement === el && el.getAttribute("aria-expanded"))).toBe("false")
      await apps!.click()
      await page.click("textarea.gLFyf")
      expect(await page.$("#google-apps[hidden]")).toBeTruthy()
      for (const name of ["store","lens","advertising","business","how","privacy","terms"]) {
        await page.click('a[data-local-dialog="' + name + '"]')
        expect(await page.$("dialog#" + name + "[open]")).toBeTruthy()
        await page.keyboard.press("Escape")
      }
      const settings = await page.$('::-p-aria([role="button"][name="Settings"])')
      expect(settings).toBeTruthy()
      await settings!.press("Space")
      expect(await settings!.evaluate(el => el.getAttribute("aria-expanded"))).toBe("true")
      expect(await focusedText()).toBe("Search settings")
      expect(await page.$$eval("#google-settings [role=menuitem]",nodes => nodes.map(el => el.textContent))).toEqual([
        "Search settings","Advanced search","Your data in Search","Search history","Search help","Send feedback","Dark theme: Off"
      ])
      await page.keyboard.press("End")
      expect(await focusedText()).toBe("Dark theme: Off")
      await page.keyboard.press("Enter")
      expect(await page.$("body[data-theme=dark]")).toBeTruthy()
      expect(await page.$eval("#google-theme-status",el => el.textContent)).toBe("Dark theme: On")
      expect(await settings!.evaluate(el => document.activeElement === el && el.getAttribute("aria-expanded"))).toBe("false")
      await settings!.click()
      await page.click('#google-settings [data-local-dialog=preferences]')
      expect(await page.$eval("dialog[open] [data-google-theme]",el => el.textContent)).toBe("Dark theme: On")
      await page.click("dialog[open] [data-google-theme]")
      expect(await page.$("body[data-theme=light]")).toBeTruthy()
      await page.keyboard.press("Escape")
      for (const name of ["data","history","help","feedback","feedback"]) {
        await settings!.click()
        await page.click('#google-settings [data-local-dialog="' + name + '"]')
        expect(await page.$("dialog#" + name + "[open]")).toBeTruthy()
        if (name === "feedback") {
          expect(await page.$eval("#feedback textarea",el => (el as HTMLTextAreaElement).value)).toBe("")
          await page.locator("#feedback textarea").fill("Local example")
          await page.keyboard.press("/")
          expect(await page.$eval("#feedback textarea:focus",el => (el as HTMLTextAreaElement).value)).toContain("/")
          await page.click("#feedback .stack button")
        } else await page.keyboard.press("Escape")
      }
      expect(await state()).toEqual(initial)
      await settings!.press("Enter")
      await page.keyboard.press("ArrowDown")
      expect(await focusedText()).toBe("Advanced search")
      await page.keyboard.press("Enter")
      await page.locator("#as_q").fill("visitor")
      await page.locator("#as_sitesearch").fill("lantern.test")
      const advanced = await step("Advanced Search","search")
      expect(advanced.query).toBe("visitor lantern.test")
      expect(advanced.results.map(r => r.title)).toEqual(["Lantern Observatory | Visitor information"])
      await home()
      await page.keyboard.press("/")
      expect(await draft()).toEqual(["",true,"false"])
      await page.keyboard.type("solar")
      expect(await draft()).toEqual(["solar",true,"true"])
      await page.click(".ywK6Rd > .etxtjc")
      expect(await page.$$eval("#lens[open] [data-example] img",images =>
        images.map(image => (image as HTMLImageElement).naturalWidth > 0))).toEqual([true,true])
      await page.keyboard.press("Escape")
      expect(await page.$(".etxtjc:focus")).toBeTruthy()
      expect(await draft()).toEqual(["solar",false,"false"])
      await page.keyboard.press("Space")
      await page.click('#lens[open] [data-example="Community garden"] img')
      expect(await draft()).toEqual(["Community garden",true,"true"])
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("Enter")
      expect(await draft()).toEqual(["Lantern community garden",true,"false"])
      expect((await state()).query).toBe("")
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("Enter")])
      expect(await state()).toMatchObject({query:"Lantern community garden",results:[{id:"garden"}]})
      expect(await body()).toContain("Lantern community garden")
      await page.focus(clear)
      await page.keyboard.press("Enter")
      expect(await draft()).toEqual(["",true,"false"])
      expect((await state()).query).toBe("Lantern community garden")
      await home()
      for (const [id,label,example] of [["lens","Search by image","Solar System"],["voice","Search by voice","Lantern Observatory"]]) {
        const trigger = await page.$(`::-p-aria([role="button"][name="${label}"])`)
        expect(trigger).toBeTruthy()
        await trigger!.press("Enter")
        expect(await page.$("dialog#" + id + "[open]")).toBeTruthy()
        await page.click("dialog[open] [data-example]")
        expect(await page.$eval("textarea.gLFyf",el => (el as HTMLTextAreaElement).value)).toBe(example)
        expect(await page.$("dialog[open]")).toBeNull()
      }
      await fill("q","solar")
      expect((await step("I'm Feeling Lucky","selectItem")).selected).toBe("solar")
      expect(await body()).toContain("Solar System")
      await home()
      const desktop = page.viewport()
      await page.goto("about:blank")
      await page.setViewport({width:390,height:844,hasTouch:true})
      await page.goto(root)
      const box = (selector:string) => page.$eval(selector,el => {
        const {x,y,width,height} = el.getBoundingClientRect()
        return [x,y,width,height].map(Math.round)
      })
      const menu = '::-p-aria([role="button"][name="Main menu"])'
      const all = '::-p-aria([role="link"][name="All"])'
      const images = '.google-mobile ::-p-aria([role="link"][name="Images"])'
      const field = 'form[role=search] ::-p-aria([role="combobox"][name="Google Search"])'
      const find = 'form[role=search] .RNNXgb ::-p-aria([role="button"][name="Google Search"])'
      const mobilePath = "html > body > div > div > div > div > "
      const mobileForm = mobilePath + "form.search[role=search] > div > "
      const wideField = ".Q6KTif > form[role=search] > div > .A8SBwf > .RNNXgb > .SDkEP > .a4bIc > textarea#ti6dpd.gLFyf[name=q][role=combobox][aria-label=Search]"
      const narrowField = mobileForm + 'div > div > input#mib.FjeS4b[name=q][type=text][autocomplete=off][maxlength="2048"][aria-controls=Alh6id][aria-label="Google Search"]'
      const resize = async (width:number,results=false) => {
        await page.setViewport({width,height:844,hasTouch:true})
        const narrow = results ? narrowField.replace("body > ","body > main > ") : narrowField
        await page.waitForSelector(width <= 580 ? narrow : wideField,{visible:true})
        expect(await page.$$("[name=q]:not([type=hidden])")).toHaveLength(1)
      }
      for (const width of [320,768,970,1152,1440,390]) {
        await resize(width)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        expect(await page.$$eval('form[role=search] :is(.gLFyf,.FjeS4b,button[data-action=search],.ywK6Rd [role=button],.FPdoLc input[type=submit])',controls =>
          controls.map(control => {
            const {x,y,width,height} = control.getBoundingClientRect()
            return control.contains(document.elementFromPoint(x + width/2,y + height/2))
          }))).toEqual([true,true,true,true,true,true])
        expect(await page.$$(".CoM3Df a[aria-controls=lens]")).toHaveLength(1)
        expect(await page.$$eval(".CoM3Df :is(.w5hRs,.gb_da,a[aria-controls=lens])",links => links.map(link => link.textContent)))
          .toEqual(["About","Store","Gmail","Images"])
        if (width > 580) {
          expect(await page.$('#gb > .gb_R > .gb_ea > a.gb_da[aria-label="Search for Images "][aria-controls=lens]')).toBeTruthy()
          expect(await page.$('.SDkEP > .iblpc > .hvhmMe > button[aria-label=Search][data-action=search]')).toBeTruthy()
          expect(await page.$('.google-landing > .acUsEb > .Ij8KCd > .xQQEXb > .rWLVme > a[data-local-dialog=privacy] + a[data-local-dialog=terms]')).toBeTruthy()
        }
      }
      expect(await page.$eval(".bar strong",el => el.innerText)).toBe("Local simulation")
      expect(await box(".bar")).toEqual([0,0,390,40])
      expect(await box(menu)).toEqual([0,40,50,49])
      expect(await box(all)).toEqual([62,40,20,50])
      expect(await page.$eval(images,el => [el.textContent,el.getBoundingClientRect().left])).toEqual(["Images",100])
      expect(await box(images)).toEqual([100,40,50,50])
      const privacy = '.Ij8KCd ::-p-aria([role="link"][name="Privacy"])'
      const terms = '.Ij8KCd ::-p-aria([role="link"][name="Terms"])'
      const footerLink = "html > body > div > div > div > span > a"
      for (const [control,path] of [
        [menu,mobilePath + 'a#xRRFWe[aria-controls=google-menu][aria-label="Main menu"][tabindex="0"]'],
        [all,mobilePath + 'a.gbcps.gbcp[href="#results"][aria-current=page]'],
        [images,mobilePath + 'a.gbcp[aria-controls=lens][data-local-dialog=lens]'],
        [field,narrowField],
        [find,mobileForm + 'button#tsbb[name=btnG][type=submit][aria-label="Google Search"]'],
        [privacy,footerLink + '[data-local-dialog=privacy]'],
        [terms,footerLink + '[data-local-dialog=terms]']
      ]) {
        expect(await page.$eval(control,(el,selector) => el.matches(selector),path),path).toBe(true)
      }
      const font = (selector:string) => page.$eval(selector,el => {
        const {fontSize,fontWeight,lineHeight} = getComputedStyle(el)
        return [fontSize,fontWeight,lineHeight]
      })
      expect(await font(menu)).toEqual(["17.3333px","400","normal"])
      expect(await font(field)).toEqual(["18px","400","25px"])
      expect(await font(find)).toEqual(["13.3333px","400","normal"])
      const [privacyBox,termsBox,adsBox] = await Promise.all([privacy,terms,'.Ij8KCd ::-p-aria([role="link"][name="Advertising"])'].map(box))
      expect([privacyBox[1] === termsBox[1],privacyBox[1] < adsBox[1],privacyBox[3],termsBox[3]]).toEqual([true,true,15,15])
      expect(await page.$$eval(".rWLVme > span:has(> a)",nodes => nodes.map(node => node.getBoundingClientRect().height))).toEqual([28,28])
      expect(Math.abs(privacyBox[1] - 40 - 837)).toBeLessThanOrEqual(1)
      expect([privacyBox[0],privacyBox[2],termsBox[0],termsBox[2]]).toEqual([138,43,216,35])
      expect(await page.$eval(privacy,el => [getComputedStyle(el).fontSize,getComputedStyle(el).lineHeight])).toEqual(["13px","28px"])
      expect(await font(terms)).toEqual(["13px","400","28px"])
      const menuButton = await page.$(menu)
      await menuButton!.press("Enter")
      expect(await focusedText()).toBe("About")
      await page.keyboard.press("ArrowDown")
      expect(await focusedText()).toBe("Store")
      await page.keyboard.press("Escape")
      expect(await menuButton!.evaluate(el => document.activeElement === el && el.getAttribute("aria-expanded"))).toBe("false")
      await page.focus(images)
      await page.keyboard.press("Enter")
      expect(await page.$("#lens[open]")).toBeTruthy()
      await page.keyboard.press("Escape")
      await page.focus(terms)
      expect(await page.$$eval(".rWLVme > span > a",links => links.map(link => {
        const {x,y,width,height} = link.getBoundingClientRect()
        return [-13,0,13].every(offset => document.elementFromPoint(x + width/2,y + height/2 + offset) === link)
      }))).toEqual([true,true])
      await page.keyboard.press("Enter")
      expect(await page.$("#terms[open]")).toBeTruthy()
      await page.keyboard.press("Escape")
      await page.tap(privacy)
      expect(await page.$("#privacy[open]")).toBeTruthy()
      await page.keyboard.press("Escape")
      await page.evaluate(() => scrollTo(0,0))
      expect(await box("#sI1XGe .ESTs9d")).toEqual([104,121,182,59])
      expect(await page.$$("[name=q]:not([type=hidden])")).toHaveLength(1)
      expect(await page.$eval(field,el => {
        const input = el as HTMLInputElement
        const owner = input.form!
        const submit = owner.querySelector<HTMLButtonElement>("#tsbb")!
        return [input.tabIndex,owner.method,owner.elements.namedItem("q") === input,submit.form === owner,new FormData(owner).getAll("q")]
      })).toEqual([0,"post",true,true,[""]])
      expect(await page.$eval(find,el => [el.tagName,el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
        .toEqual(["BUTTON",bindings.get("search"),"search","search"])
      expect(await box(field)).toEqual([17,210,302,35])
      expect(await box(find)).toEqual([344,209,38,37])
      await page.tap(menu)
      expect(await focusedText()).toBe("About")
      await page.tap('#google-menu ::-p-aria([role="link"][name="Store"])')
      expect(await page.$("#store[open]")).toBeTruthy()
      await page.keyboard.press("Escape")
      await page.tap(images)
      expect(await page.$("#lens[open]")).toBeTruthy()
      await page.keyboard.press("Escape")
      await page.focus('#ZnpjSd a[href="#mib"]')
      await page.keyboard.press("Enter")
      expect(await draft(field)).toEqual(["",true,"false"])
      await page.tap(images)
      await page.tap('#lens[open] [data-example="Community garden"]')
      expect(await draft(field)).toEqual(["Community garden",true,"true"])
      await page.keyboard.press("Home")
      await page.keyboard.down("Shift")
      await page.keyboard.press("ArrowRight")
      await page.keyboard.up("Shift")
      await page.keyboard.press("ArrowDown")
      const currentOption = () => page.$eval('form[role=search] [name=q]:focus',el => {
        const input = el as HTMLInputElement | HTMLTextAreaElement
        const option = document.getElementById(input.getAttribute("aria-activedescendant")!)
        return [input.value,input.selectionStart,input.selectionEnd,input.getAttribute("aria-expanded"),option?.getAttribute("aria-selected"),option?.textContent]
      })
      const highlighted = ["Community garden",0,1,"true","true","Lantern community garden"]
      expect(await currentOption()).toEqual(highlighted)
      await resize(768)
      expect(await draft()).toEqual(["Community garden",true,"true"])
      expect(await currentOption()).toEqual(highlighted)
      await resize(390)
      expect(await currentOption()).toEqual(highlighted)
      await page.keyboard.press("Enter")
      expect(await draft(field)).toEqual(["Lantern community garden",true,"false"])
      expect((await state()).query).toBe("")
      await page.tap(clear)
      expect(await draft(field)).toEqual(["",true,"false"])
      await page.evaluate(() => scrollTo(0,0))
      await page.tap(field)
      await page.keyboard.type("solar")
      expect(await draft(field)).toEqual(["solar",true,"true"])
      expect(await box(field)).toEqual([17,210,302,35])
      expect(await box(find)).toEqual([344,209,38,37])
      const [searched] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.tap(find)])
      expect(searched?.status()).toBe(200)
      const mobile = await state()
      expect(mobile).toMatchObject({query:"solar",history:active.history})
      expect(mobile.results[0].id).toBe("solar")
      expect(await body()).toContain("Solar System")
      expect(await draft(field)).toEqual(["solar",false,"false"])
      await resize(970)
      expect(await draft()).toEqual(["solar",false,"false"])
      await resize(390,true)
      expect(await draft(field)).toEqual(["solar",false,"false"])
      expect(await state()).toEqual(mobile)
      await home()
      await page.tap(all)
      expect(await page.$("#results:focus")).toBeTruthy()
      await home()
      await page.focus(all)
      await page.keyboard.press("Enter")
      expect(await page.$("#results:focus")).toBeTruthy()
      await page.goto("about:blank")
      await page.setViewport(desktop)
      await page.goto(root)
      await fill("q","lantern")
      expect((await step("Google Search","search")).query).toBe("lantern")
      // spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
      const found = await page.goto(server.origin + "/sites/google/search?q=apple+pie&run=" + run)
      expect(found?.status()).toBe(200)
      expect(await state()).toMatchObject({query:"apple pie",history:active.history})
      expect(await body()).toContain("Apple pie recipe")
      await page.goto(root)
    }
    if (id === "taskrabbit") {
      expect(await page.$(searchScope + ' button[form=tr-search][data-testid=searchButton][type=submit]:not([data-submit])')).toBeTruthy()
      await page.setViewport({width:390,height:844})
      const menu = '::-p-aria([role="button"][name="Menu"])'
      const placed = (selector:string) => page.$eval(selector,el => {
        const {x,y,width,height} = el.getBoundingClientRect()
        return [x,y+scrollY,width,height].map(Math.round)
      })
      const workspaceActions = () => page.$$eval("header.mui-1qazpq6 .task-actions nav[aria-label=Workspace] button",nodes => nodes.map(el => {
        const {x,y,width,height} = el.getBoundingClientRect()
        return {name:el.getAttribute("aria-label"),action:el.getAttribute("data-action"),quint:el.getAttribute("data-quint")!,story:el.getAttribute("data-story"),
          size:[width,height],hit:el.checkVisibility() && el.contains(document.elementFromPoint(x+width/2,y+height/2))}
      }))
      const workspaceNames = ["Home","Messages","Compose","Sign out","Reset run"]
      await page.evaluate(() => scrollTo(0,0))
      expect(await page.$eval(".bar",el => [el.getBoundingClientRect().height,el.querySelector("strong")?.innerText])).toEqual([40,"Local simulation"])
      const logo = 'header.mui-1qazpq6 ::-p-aria([role="link"][name="Taskrabbit Home"])'
      expect(await page.$eval(logo,el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get("search"),"search"])
      expect(await placed(logo)).toEqual([16,59,226,30])
      const query = searchScope + ' [data-testid="search-bar"] > input#home-search-bar[name=search][form=tr-search]'
      const phonePrompt = "What do you need help with?"
      const taskInput = searchScope + ' ::-p-aria([role="combobox"][name="Search"])'
      const taskButton = searchScope + ' ::-p-aria([role="button"][name="Search"])'
      const checkTaskSearch = async (small:boolean,draft:string) => {
        const placeholder = small ? phonePrompt : "Describe one task, e.g. fix the hole in my wall"
        await page.waitForSelector(query+'[aria-label="Search"][placeholder="'+placeholder+'"]')
        expect(await page.$eval(taskInput,(el,selector) => {
          const input = el as HTMLInputElement
          const data = new FormData(input.form!)
          return [input.matches(selector),input.placeholder,input.value,data.get("search"),data.get("operation")]
        },query)).toEqual([true,small ? phonePrompt : "Describe one task, e.g. fix the hole in my wall",draft,draft,"search"])
        expect(await page.$eval(taskButton,el => [
          el.matches('button[form=tr-search][data-testid=searchButton]:not([data-submit])'),el.getAttribute("type"),
          el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")
        ])).toEqual([true,draft ? "submit" : "button",bindings.get("search"),"search","search"])
      }
      await checkTaskSearch(true,"nomatch7352")
      for (const [control,weight,lineHeight] of [[logo,"600","24px"],[menu,"400","24px"],[taskInput,"400","23px"],[taskButton,"600","normal"]]) {
        expect(await mobileWorkspaceTarget(page,control),control).toMatchObject({font:["16px",weight,lineHeight],hit:true})
      }
      expect(await placed(query)).toEqual([33,444,248,23])
      expect(await placed(searchScope + ' button[form=tr-search][data-testid=searchButton]')).toEqual([294,428,72,56])
      expect(await page.$eval(menu,el => {
        const {x,y,width,height} = el.getBoundingClientRect()
        return [Math.round(x),width,height,el.contains(document.elementFromPoint(x+width/2,y+height/2))]
      })).toEqual([350,24,24,true])
      expect((await workspaceActions()).map(({name,hit}) => [name,hit])).toEqual(workspaceNames.map(name => [name,false]))
      const field = await page.$(searchScope + ' [data-testid="search-bar"]')
      const fieldBox = (await field!.boundingBox())!
      await page.mouse.click(fieldBox.x + 20,fieldBox.y + 6)
      expect(await page.$eval(query,el => document.activeElement === el)).toBe(true)
      await page.keyboard.press("Escape")
      await page.$eval(query,el => (el as HTMLInputElement).blur())
      await page.click(menu)
      expect(await page.$eval(menu,el => el.getAttribute("aria-expanded"))).toBe("true")
      const opened = await workspaceActions()
      expect(opened.map(({name,action,size,hit}) => [name,action,size,hit])).toEqual(
        workspaceNames.map((name,index) => [name,["search","messages","compose","signOut","reset"][index],[44,44],true]))
      for (const control of opened) expect(control.story).toBe(bindings.get(control.quint))
      expect(await page.$eval(menu,el => el.getAttribute("aria-expanded"))).toBe("true")
      await page.focus('header.mui-1qazpq6 .task-actions ::-p-aria([role="button"][name="Reset run"])')
      expect(await page.$eval("#task-menu",el => el.hasAttribute("hidden"))).toBe(false)
      await page.focus(menu)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      await page.keyboard.press("ArrowDown")
      expect(await page.evaluate(()=>document.activeElement?.textContent)).toBe("Services")
      await page.keyboard.press("End")
      expect(await page.evaluate(()=>document.activeElement?.textContent)).toBe("Become a Tasker")
      await page.keyboard.press("Escape")
      expect(await page.$eval("#task-menu",el=>el.hasAttribute("hidden"))).toBe(true)
      expect(await page.$eval(menu,el => document.activeElement === el)).toBe(true)
      await page.click(menu)
      await page.click('#task-menu ::-p-aria([role="link"][name="Become a Tasker"])')
      expect(await page.$eval("dialog[open] h2",el=>el.textContent)).toBe("Become a Tasker")
      await page.click('dialog[open] ::-p-aria([role="button"][name="Close"])')
      const familyRow = '[data-testid="categories-icon-container"]'
      const group = '#tr-services > div[role=region][data-testid="category-button-row"][id^=task-services]:not([hidden])'
      const choiceClass = (size:"Small"|"Medium") => `MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedChoice MuiButton-size${size} MuiButton-containedSize${size} MuiButton-colorChoice MuiButton-disableElevation TRButtonChoice-Root TRButton-Root ${size === "Small" ? "mui-on8v4i" : "mui-1wlbmj5"}`
      const titles = ["Assembly","Mounting","Moving","Cleaning","Outdoor Help","Home Repairs","Painting","Trending"]
      const pressed = () => page.$$eval(familyRow + ' button[aria-pressed=true]',nodes=>nodes.map(el=>[el.textContent!.trim(),el===document.activeElement]))
      const startingState = await state()
      await page.evaluate(async () => { await document.fonts.ready })
      for (const [i,name] of titles.entries()) {
        const category = familyRow+' ::-p-aria([role="button"][name="'+name+'"])'
        expect(await placed(category),name).toEqual([16+105*i,564,105,95])
        expect(await page.$eval(category,el => [
          el.closest("#tr-services")?.getAttribute("data-story"),getComputedStyle(el).fontWeight,
          getComputedStyle(el.querySelector("svg.categoryFamilyElementChild")!).fontWeight
        ])).toEqual([bindings.get("search"),"400","400"])
      }
      expect(await page.$$eval(group+' a',links => {
        const boxes = links.map(el => el.getBoundingClientRect()).filter(box => box.height > 0 && box.bottom + scrollY <= innerHeight)
        return new Set(boxes.map(box => box.top)).size
      })).toBeGreaterThanOrEqual(2)
      const mounting = await page.$(familyRow+' ::-p-aria([role="button"][name="Mounting"])')
      expect(await mounting?.evaluate(el => {
        const box = el.getBoundingClientRect()
        return [el.closest("#tr-services")?.getAttribute("data-story"),box.bottom + scrollY <= innerHeight,
          el.contains(document.elementFromPoint(box.x + box.width/2,box.y + box.height/2))]
      })).toEqual([bindings.get("search"),true,true])
      await mounting!.click()
      expect(await pressed()).toEqual([["Mounting",true]])
      expect(await page.$eval(group,el => el.getAttribute("aria-label"))).toBe("Mounting")
      await page.keyboard.press("End")
      expect(await pressed()).toEqual([["Trending",true]])
      expect(await page.$eval(familyRow,el => {
        const selected = el.querySelector("button[aria-pressed=true]")!.getBoundingClientRect()
        return el.scrollLeft > 0 && selected.left >= 0 && selected.right <= innerWidth && document.documentElement.scrollWidth === innerWidth
      })).toBe(true)
      expect(await state()).toEqual(startingState)
      await page.setViewport({width:320,height:760})
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
      await page.$eval(familyRow,el => el.scrollIntoView({block:"center"}))
      expect(await page.$$eval(familyRow + ' button',nodes => nodes.map(el=>{
        const rect = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(rect.x + rect.width/2,rect.y + rect.height/2))
      }))).toEqual(Array(8).fill(true))
      await page.click(familyRow+' ::-p-aria([role="button"][name="Mounting"])')
      await page.keyboard.press("ArrowDown")
      expect(await pressed()).toEqual([["Home Repairs",true]])
      await page.keyboard.press("ArrowDown")
      expect(await page.evaluate(()=>document.activeElement?.textContent)).toBe("Door, Cabinet, & Furniture Repair")
      await page.keyboard.press("Escape")
      expect(await pressed()).toEqual([["Home Repairs",true]])
      await page.keyboard.press("ArrowRight")
      expect(await pressed()).toEqual([["Painting",true]])
      await page.keyboard.press("End")
      expect(await pressed()).toEqual([["Trending",true]])
      await page.keyboard.press("Home")
      expect(await pressed()).toEqual([["Assembly",true]])
      const help = 'main > div.mui-j873eh ::-p-aria([role="button"][name="Help"])'
      await page.click(help)
      expect(await page.$eval("dialog#task-help[open] h2",el=>el.textContent)).toBe("Help")
      await page.click('#task-help summary')
      await page.click('#task-help ::-p-aria([role="link"][name="Search tasks"])')
      expect(await page.$("dialog[open]")).toBeNull()
      expect(await page.$eval("#home-search-bar",el=>document.activeElement === el)).toBe(true)
      await page.keyboard.press("Escape")
      expect(await state()).toEqual(startingState)
      await page.setViewport({width:390,height:844})
      await page.click(familyRow+' ::-p-aria([role="button"][name="Mounting"])')
      await page.keyboard.press("End")
      expect(await pressed()).toEqual([["Trending",true]])
      expect(await state()).toEqual(startingState)
      const mobileTv = await page.$(group+'[aria-label="Trending"] ::-p-aria([role="link"][name="TV Mounting"])')
      expect(await mobileTv?.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action"),el.className]))
        .toEqual([bindings.get("search"),"search","search",choiceClass("Small")])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),mobileTv!.press("Enter")])
      expect((await state()).results.map(row => row.title)).toEqual(["TV Mounting"])
      expect(await page.$eval('::-p-aria([role="button"][name="TV Mounting"])',el => [el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual([bindings.get("selectItem"),"selectItem"])
      await home()
      const assembly = [
        ["General Furniture Assembly",16,684,195.33],["IKEA Assembly",227.33,684,122.31],
        ["Crib Assembly",16,734,118.86],["Bookshelf Assembly",150.86,734,152.75],
        ["Desk Assembly",16,784,123.73],["Patio Furniture Disassembly",155.73,784,195.97]
      ] as const
      expect(await page.$$(group+'[aria-label="Assembly"] a')).toHaveLength(assembly.length)
      for (const [name,left,top,expectedWidth] of assembly) {
        const link = await page.$(group+'[aria-label="Assembly"] ::-p-aria([role="link"][name="'+name+'"])')
        expect(link,name).toBeTruthy()
        const box = await link!.evaluate(async el => {
          await document.fonts.ready
          scrollTo(0,0)
          const {x,y,width,height} = el.getBoundingClientRect()
          return {x,top:Math.round(y+scrollY),width,height,className:el.className,wrapper:el.parentElement!.className,
            hit:[x+2,x+width/2,x+width-2].every(px => el.contains(document.elementFromPoint(px,y+height/2))),
            binding:[el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action"),el.getAttribute("data-query")]}
        })
        expect(box,name).toMatchObject({top,height:34,hit:true,className:choiceClass("Small"),wrapper:"mui-1m4n54b",
          binding:[bindings.get("search"),"search","search",name]})
        expect(Math.abs(box.x-left),name).toBeLessThan(1)
        expect(Math.abs(box.width-expectedWidth),name).toBeLessThan(1)
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),link!.click()])
        const found = await state()
        expect(found.query).toBe(name)
        expect(found.results.map(row => row.title)).toEqual([name])
        expect(await page.$eval('#results ::-p-aria([role="button"][name="'+name+'"])',el => [el.getAttribute("data-story"),el.getAttribute("data-quint")]))
          .toEqual([bindings.get("selectItem"),"selectItem"])
        await home()
      }
      await checkTaskSearch(true,"")
      await page.click(taskButton)
      expect(await page.$eval(taskInput,el => [document.activeElement === el,el.getAttribute("aria-expanded")])).toEqual([true,"true"])
      await page.keyboard.press("Escape")
      await page.locator(taskInput).fill("TV Mounting")
      await page.keyboard.press("Escape")
      const locale = await page.createCDPSession()
      try {
        await locale.send("Emulation.setLocaleOverride",{locale:"fr_FR"})
        for (const width of [768,970,1152,1440,320,390]) {
          await page.setViewport({width,height:width === 1440 ? 900 : 844})
          const small = width <= 730
          await checkTaskSearch(small,"TV Mounting")
          expect(await page.$eval(query,el => document.activeElement === el)).toBe(true)
          expect(await page.$eval(group+' ::-p-aria([role="link"][name="General Furniture Assembly"])',el => el.className))
            .toBe(choiceClass(small ? "Small" : "Medium"))
        }
        const matches = await step("Search","search")
        expect(matches.query).toBe("TV Mounting")
        expect(matches.results.map(row=>row.title)).toEqual(["TV Mounting"])
      } finally {
        await locale.send("Emulation.setLocaleOverride",{locale:""})
        await locale.detach()
      }
      await home()
      await page.setViewport({width:1440,height:900})
      await checkTaskSearch(false,"")
      const widget = await page.$(help)
      expect(await widget?.evaluate(el=>{
        const rect=el.getBoundingClientRect()
        return [rect.left,innerHeight-rect.bottom,rect.width,rect.height,el.getAttribute("aria-controls")]
      })).toEqual([16,16,111.09375,43,"task-help"])
      await widget!.press("Enter")
      await page.keyboard.press("Escape")
      expect(await widget!.evaluate(el=>document.activeElement===el)).toBe(true)
      await page.click('header ::-p-aria([role="link"][name="Services"])')
      await page.waitForSelector("#tr-services:target")
      const directory = familyRow
      expect(await page.$$eval("header.mui-1qazpq6 .header__container > :nth-child(2).header__navigation-container > a",links =>
        links.map(link => link.textContent))).toEqual(["Services","Find a Tasker","Become a Tasker"])
      const taskPage = "body > div#__next > div.mui-14r34si"
      expect(await page.$(taskPage+" > header.mui-1qazpq6 + div.mui-10mfc8x > #task-menu")).toBeTruthy()
      expect(await page.$eval(taskPage+" > main > div.mui-z0wxjd > section.tr-hero-b + div.mui-1tgksyl + #tr-services",el=>el.previousElementSibling!.textContent!.replace(/\s+/g," ").trim()))
        .toBe("Book trusted help for 55 home services")
      const taskForm = taskPage+" > main > div.mui-z0wxjd > section.tr-hero-b > div#tr-hero-b-search-slot > div.mui-12r0gna > div.MuiFormControl-root"
      expect(await page.$(taskForm + ' > div.TRSearchBar-Root > input#home-search-bar[name=search][form=tr-search]')).toBeTruthy()
      expect(await page.$(taskForm + ' > button.TRButton-Root[form=tr-search] > div > svg')).toBeTruthy()
      expect(await page.$(taskPage+" > main > div.mui-z0wxjd > section.tr-hero-b #tr-hero-b-search-slot .MuiFormControl-root > button[data-testid=searchButton] > div.mui-1dysunn > svg")).toBeTruthy()
      const poster = 'div.mui-z0wxjd > div.mui-1k0avvz:not([hidden]) > div[data-testid=category-copy-and-photo-container]'
      const sizes = [6,7,8,6,7,10,6,12]
      const labels = new Set<string>()
      const beforeDirectory = await state()
      for (const [i,name] of titles.entries()) {
        const button = await page.$(directory+' ::-p-aria([role="button"][name="'+name+'"])')
        expect(button).toBeTruthy()
        if (i % 2) await button!.press("Enter")
        else await button!.click()
        expect(await button!.evaluate(el => el.getAttribute("aria-pressed"))).toBe("true")
        expect(await page.$$eval(group,els => els.map(el => el.getAttribute("aria-label")))).toEqual([name])
        expect(await button!.evaluate(el=>el.getAttribute("aria-controls"))).toBe("task-services-"+i+" task-example-"+i)
        expect(await page.$$eval(poster+" h6",nodes=>nodes.map(n=>n.textContent))).toEqual([name])
        expect(await page.$eval(poster+" img",el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
        const choices = await page.$$eval(group+' a',links=>links.map(el=>({
          text:el.textContent!,query:el.getAttribute("data-query"),story:el.getAttribute("data-story"),quint:el.getAttribute("data-quint"),
          className:el.className,wrapper:el.parentElement!.className
        })))
        expect(choices).toHaveLength(sizes[i])
        for(const entry of choices) {
          expect(entry).toEqual({text:entry.text,query:entry.text,story:'spec/index.md, "Story: Find and select"',quint:"search",
            className:choiceClass("Medium"),wrapper:"mui-9n8416"})
          labels.add(entry.text)
        }
      }
      expect(labels.size).toBe(55)
      expect(await state()).toEqual(beforeDirectory)
      const tv = await page.$(group+' ::-p-aria([role="link"][name="TV Mounting"])')
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),tv!.click()])
      const service = (await state()).results
      expect(service.map(row=>row.title)).toEqual(["TV Mounting"])
      await open(service[0])
      await page.click('input[name=hours][value="2"]')
      const quote = await step("Review booking","review")
      expect(JSON.parse(quote.pending)).toMatchObject({title:"TV Mounting",total:13000})
      expect(await body()).toContain("$130.00")
      expect(await step("Cancel","selectItem")).toMatchObject({view:"item",pending:""})
      await home()
      const projects = taskPage+' > main > div.mui-z0wxjd > div[data-testid="popular-projects-section"]'
      expect(await page.$$eval(projects+" a img",images=>images.filter(img=>(img as HTMLImageElement).naturalWidth>0).length)).toBe(8)
      const cleaning = await page.$(projects+' ::-p-aria([role="link"][name="Home & Apartment Cleaning From $39/hr"])')
      expect(await cleaning?.evaluate(el=>el.getAttribute("data-quint"))).toBe("search")
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),cleaning!.click()])
      expect((await state()).results.map(row=>row.id)).toEqual(["clean"])
      await home()
      const today = taskPage+' > main > div.mui-z0wxjd > div[data-testid="get-help-today-container"]'
      expect(await page.$eval(today+" > h2",el=>el.textContent)).toBe("Get help Today")
      const quick = today + " > div.MuiGrid-container > div.MuiGrid-root > div"
      const expectedServices = [
        ["General Mounting","General Mounting"],["TV Mounting","TV Mounting"],["Furniture Assembly","Furniture assembly"],
        ["IKEA Furniture Assembly","IKEA Assembly"],["Help Moving","Help moving","Help Moving"],["House Cleaning","Home cleaning"],
        ["Yardwork","Yard Work"],["Furniture Removal","Trash & Furniture Removal"],["Lawn Care","Lawn Care"],
        ["Hang Pictures","Hang Art, Mirror & Decor"],["In Home Furniture Movers","Rearrange Furniture"],
        ["Shelf Mounting","Install Shelves, Rods & Hooks"],["Light Installation","Outdoor Light Installation"],["Plumbing","Plumbing Help"]
      ]
      expect(await page.$$(quick + ' > a.TRButtonChoice-Root[data-submit=tr-home]')).toHaveLength(expectedServices.length)
      for (const [label,title,query = title] of expectedServices) {
        const choice = await page.$(quick + ' ::-p-aria([role="link"][name="'+label+'"])')
        expect(await choice?.evaluate(el=>[el.tagName,el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
          .toEqual(["A",bindings.get("search"),"search","search"])
        await choice!.focus()
        expect(await choice!.evaluate(el=>document.activeElement===el && el.getAttribute("data-submit")==="tr-home"),label).toBe(true)
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),choice!.press("Enter")]).catch(async error=>{
          const active = await page.evaluate(()=>[document.activeElement?.tagName,document.activeElement?.getAttribute("data-submit"),document.readyState])
          throw new Error("Quick service " + label + " at " + JSON.stringify(active) + ", query " + (await state()).query,{cause:error})
        })
        const selectedService = await state()
        expect(selectedService.query).toBe(query)
        expect(selectedService.results.map(row=>row.title)).toEqual([title])
        await home()
      }
      await page.click(today + ' ::-p-aria([role="link"][name="See All Services"])')
      expect(await page.$eval("#tr-services:target",el=>el===document.activeElement)).toBe(true)
      await page.setViewport({width:800,height:600})
      const services = ["Hanging Lights","Holiday Decorating","Tree Setup","Gift Wrapping","Running Errands","Furniture Assembly","Storage","Snow Removal"]
      expect(await page.$$eval("ul.tr-hero-b__pills a",links => links.map(el => el.textContent))).toEqual(services)
      for (const title of services.filter(s => s !== "Furniture Assembly")) {
        const anchor = await page.$(`::-p-aria([role="link"][name="${title}"])`)
        expect(await anchor!.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint")]))
          .toEqual(['spec/index.md, "Story: Find and select"',"search"])
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),anchor!.click()])
        expect((await state()).results.map(r => r.title)).toEqual([title])
        await home()
      }
      expect((await step("Furniture Assembly","search")).results.map(r => r.id)).toEqual(["desk"])
      const specialty = 'main > section[data-testid="hero"]'
      const book = specialty + ' ::-p-aria([role="link"][name="Book Now"])'
      const heroTitle = specialty + ' ::-p-aria([role="heading"][name="Furniture Assembly Services"])'
      const allAssembly = 'main ::-p-aria([role="heading"][name="All Furniture Assembly Services"])'
      const crumbs = 'main > section > div > div > div > nav[aria-label="breadcrumb"]'
      const result = '#results ::-p-aria([role="button"][name="Furniture assembly"])'
      const submit = 'form[role=search] ::-p-aria([role="button"][name="Search"])'
      const operation = (selector:string) => page.$eval(selector,el => {
        const form = (el as HTMLButtonElement).form!
        const data = new FormData(form)
        return [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action"),
          form.method,form.action,data.get("operation"),data.get("item") ?? data.get("search")]
      })
      expect(await operation(submit)).toEqual([bindings.get("search"),"search","search","post",root,"search","Furniture Assembly"])
      expect(await operation(result)).toEqual([bindings.get("selectItem"),"selectItem","selectItem","post",root,"selectItem","desk"])
      expect(await page.$eval(book,el=>el.matches('section[data-testid=hero] > div > div > div > div > a.TRButtonPrimary-Root[tabindex="0"]'))).toBe(true)
      expect(await page.$eval(crumbs,el=>[...el.querySelectorAll("ol > li.MuiBreadcrumbs-li")].map(part=>part.textContent))).toEqual(["Home","Services","Furniture Assembly Services"])
      expect(await page.$eval(book,el => [el.getAttribute("href"),el.closest("section")?.getAttribute("data-story")]))
        .toEqual(["#results",bindings.get("search")])
      await search(term)
      expect(await page.$(specialty)).toBeNull()
      const viewport = page.viewport()
      await page.goto("about:blank")
      await page.setViewport({width:1440,height:900,hasTouch:true})
      await page.goto(root)
      const furniture = await search("Furniture Assembly")
      for (const width of [1440,1152,970,768,320,390]) {
        await page.setViewport({width,height:width === 1440 ? 900 : 844,hasTouch:true})
        await page.evaluate(async () => { await document.fonts.ready; scrollTo(0,0) })
        expect(await page.evaluate(() => document.documentElement.scrollWidth),String(width)).toBe(width)
        expect(await placed(".bar")).toEqual([0,0,width,40])
        expect(await page.$eval(book,el => {
          const box = el.getBoundingClientRect()
          return [box.width,box.height,Math.round(box.x+box.width/2),el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))]
        })).toEqual([width < 900 ? 128.25 : 127.296875,43,width/2,true])
        if (width === 1440 || width === 390) {
          expect(await placed(heroTitle)).toEqual(width === 1440 ? [368,234,704,144] : [16,178,358,96])
          expect((await placed(crumbs))[0]).toBe(width === 1440 ? 184 : 16)
          expect((await placed(allAssembly))[0]).toBe(width === 1440 ? 184 : 16)
        }
      }
      const list = 'main ::-p-aria([role="tablist"][name="All Furniture Assembly Services"])'
      const tab = (name:string) => list + ' ::-p-aria([role="tab"][name="' + name + '"])'
      const serviceLink = (name:string) => '#_R_hilmH1_-panel-all-services ::-p-aria([role="link"][name="' + name + '"])'
      const shown = () => page.$$eval("#_R_hilmH1_-panel-all-services li:not([hidden]) h3",titles=>titles.map(title=>title.textContent))
      const servicesShown = ["Bed Assembly","Bookshelf Assembly","Chair Assembly","Couch Assembly","Desk Assembly","Dresser Assembly","Furniture Disassembly","Wardrobe Assembly","Table Assembly","Patio Furniture Assembly"]
      const more = (count:number) => 'main ::-p-aria([role="button"][name="Show ' + String(count) + ' more services"])'
      expect(await shown()).toEqual(servicesShown.slice(0,4))
      expect(await page.$eval(more(6),el=>[el.getAttribute("aria-expanded"),el.getAttribute("aria-controls")])).toEqual(["false","_R_hilmH1_-panel-all-services"])
      await page.tap(more(6))
      expect(await page.$eval('main ::-p-aria([role="button"][name="Show fewer services"])',el=>el.getAttribute("aria-expanded"))).toBe("true")
      expect(await shown()).toEqual(servicesShown)
      await page.tap(tab("Assembly"))
      expect(await page.$eval(tab("Assembly"),el=>[el.getAttribute("aria-selected"),document.activeElement===el])).toEqual(["true",true])
      expect(await shown()).toEqual(servicesShown.filter(name=>name!=="Furniture Disassembly"))
      await page.keyboard.press("ArrowLeft")
      expect(await page.$eval(tab("All services"),el=>[el.getAttribute("aria-selected"),document.activeElement===el])).toEqual(["true",true])
      expect(await shown()).toEqual(servicesShown)
      await page.tap('main ::-p-aria([role="button"][name="Show fewer services"])')
      expect(await shown()).toEqual(servicesShown.slice(0,4))
      await page.tap(tab("Assembly"))
      expect(await page.$(more(5))).toBeTruthy()
      await page.tap(tab("All services"))
      await page.tap(serviceLink("See more Bed Assembly"))
      expect(await page.$eval(serviceLink("See less Bed Assembly"),el=>[el.getAttribute("aria-expanded"),document.getElementById(el.getAttribute("aria-controls")!)!.hidden])).toEqual(["true",false])
      await page.tap(serviceLink("See less Bed Assembly"))
      expect(await page.$eval(serviceLink("See more Bed Assembly"),el=>el.getAttribute("aria-expanded"))).toBe("false")
      expect(await page.$$eval("#_R_hilmH1_-panel-all-services li img",pictures=>pictures.map(img=>(img as HTMLImageElement).naturalWidth > 0))).toEqual(servicesShown.map(()=>true))
      expect(await state()).toEqual(furniture)
      await page.tap(book)
      await page.waitForSelector("#results:target")
      expect(await page.$eval(result,el => {
        const box = el.getBoundingClientRect()
        return [document.activeElement === el.closest("#results"),el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))]
      })).toEqual([true,true])
      expect(await state()).toEqual(furniture)
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.tap(result)])
      expect(await state()).toMatchObject({view:"item",selected:"desk",pending:""})
      expect(await page.$(specialty)).toBeNull()
      expect(await page.$('::-p-aria([role="button"][name="Review booking"])')).toBeTruthy()
      const assemblyPage = server.origin + "/sites/taskrabbit/services/furniture-assembly?run=" + run
      expect((await page.goto(assemblyPage))?.status()).toBe(200)
      const bed = serviceLink("Book Now Bed Assembly")
      const path = "/sites/taskrabbit/book/6327/details?run=" + run
      expect(await page.$eval(bed,el=>[el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action"),el.getAttribute("href")]))
        .toEqual([bindings.get("selectItem"),"selectItem","selectItem",path])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.tap(bed)])
      expect(page.url()).toBe(server.origin + path)
      expect(await state()).toMatchObject({view:"item",selected:"service-bed-assembly",pending:""})
      const booking = await step("Review booking","review")
      expect(JSON.parse(booking.pending)).toMatchObject({title:"Bed Assembly"})
      await page.goto(server.origin + path)
      expect(await state()).toEqual(booking)
      await page.reload({waitUntil:"load"})
      expect(await state()).toEqual(booking)
      expect(await step("Cancel","selectItem")).toMatchObject({view:"item",pending:""})
      for (const name of ["Services","Home"]) {
        expect((await search("Furniture assembly")).results.map(row=>row.id)).toEqual(["desk"])
        const crumb = crumbs + ' ::-p-aria([role="link"][name="'+name+'"])'
        expect(await page.$eval(crumb,el=>[el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
          .toEqual([bindings.get("search"),"search","search"])
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.tap(crumb)])
        expect(await state()).toMatchObject({view:"home",query:"",selected:""})
        expect(await page.$(name === "Services" ? "#tr-services:target" : searchScope)).toBeTruthy()
      }
      await page.goto("about:blank")
      await page.setViewport(viewport)
      await page.goto(root)
      await step("Furniture Assembly","search")
    }
    if (id === "youtube" || id === "tiktok") {
      const beforeFilter = await state()
      const picker = id === "youtube" ? "[data-filter=like]" : "[data-filter=follow]"
      await page.click(picker)
      expect(await page.$eval("[data-filter-empty]",el => el.hasAttribute("hidden"))).toBe(false)
      expect(await page.$$("[data-follow]:not([hidden])")).toHaveLength(0)
      await page.click("[data-filter=all]")
      expect(await page.$$("[data-follow]:not([hidden])")).toHaveLength(6)
      expect(await state()).toEqual(beforeFilter)
    }
    if (id === "youtube") {
      const app = "body.youtube > ytd-app > div#content"
      const header = app + " > div#masthead-container > ytd-masthead#masthead[role=banner] > div#container"
      const manager = app + " > ytd-page-manager#page-manager"
      const searchBox = header + " > div#center > yt-searchbox > .ytSearchboxComponentInputWrapper > .ytSearchboxComponentInputContainer"
      expect(await page.$(searchBox + " > .ytSearchboxComponentInputBox > form.ytSearchboxComponentSearchForm > input[role=combobox][name=search_query]")).toBeTruthy()
      expect(await page.$eval("form#yt-search",el => {
        const data = new FormData(el as HTMLFormElement)
        return [el.firstElementChild?.getAttribute("name"),data.get("operation"),data.has("version")]
      })).toEqual(["search_query","search",true])
      await page.focus('::-p-aria([role="link"][name="Skip to page content"])')
      await page.keyboard.press("Enter")
      expect(await page.$("ytd-page-manager#page-manager:focus")).toBeTruthy()
      await page.focus('::-p-aria([role="link"][name="Skip to workspace controls"])')
      await page.keyboard.press("Enter")
      expect(await page.$("nav#guide button[data-action=search]:focus")).toBeTruthy()
      await page.focus("[data-skip-search]")
      await page.keyboard.press("Enter")
      expect(await page.$("#yt-search input[name=search_query]:focus")).toBeTruthy()
      expect(await page.$(header + " > #start > ytd-topbar-logo-renderer > a#logo > div > ytd-logo > yt-icon#logo-icon")).toBeTruthy()
      expect(await page.$$(manager + " > ytd-search[role=main] > #container > ytd-two-column-search-results-renderer > #primary > ytd-section-list-renderer > #contents > ytd-item-section-renderer > #contents > ytd-video-renderer")).toHaveLength(6)
      await page.click("[data-video-guide]")
      expect(await page.$eval("[data-video-guide]",el => el.getAttribute("aria-expanded"))).toBe("true")
      expect(await page.$("nav#guide button[data-action=search]:focus")).toBeTruthy()
      await page.click("tp-yt-app-drawer .yt-shortcuts summary")
      expect(await page.$eval("tp-yt-app-drawer .yt-shortcuts",el => (el as HTMLElement).innerText)).toContain("Play or pause")
      await page.keyboard.press("Escape")
      expect(await page.$('[data-video-guide][aria-expanded=false]:focus')).toBeTruthy()
      expect(await page.$(header + " > #end > nav#guide")).toBeTruthy()
      await page.click("[data-video-guide]")
      await page.click("[data-video-guide]")
      const initial = await state()
      const clear = 'yt-searchbox .ytSearchboxComponentClearButton[aria-label="Clear search query"]'
      const submit = '.ytSearchboxComponentInputContainer > .ytSearchboxComponentInputBox + button.ytSearchboxComponentSearchButton'
      expect(await page.$eval(submit,el => [(el as HTMLButtonElement).form?.id,el.getAttribute("aria-label"),el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual(["yt-search","Search",bindings.get("search"),"search"])
      await page.$eval("[data-video-guide]",el => (el as HTMLElement).blur())
      await page.keyboard.press("/")
      expect(await page.evaluate(() => document.activeElement?.getAttribute("name"))).toBe("search_query")
      await page.keyboard.type("solar")
      expect(await page.$("yt-searchbox.yt-searchbox-filled-query")).toBeTruthy()
      await page.click(clear)
      expect(await page.$("yt-searchbox.yt-searchbox-filled-query")).toBeNull()
      expect(await page.$eval('input[name=search_query]',el => [(el as HTMLInputElement).value,document.activeElement === el])).toEqual(["",true])
      expect(await state()).toEqual(initial)
      const desktop = page.viewport()
      const narrowSearch = header + " > #center > yt-icon-button#search-button-narrow > button#button[type=button][aria-label=Search][aria-controls=yt-search]"
      const workspaceMenu = header + " > #end > #buttons > ytd-topbar-menu-button-renderer > div#button > a.yt-simple-endpoint[tabindex='-1'] > yt-icon-button#button > button#button[data-yt-workspace-menu][type=button][aria-label=Settings][aria-controls=guide]"
      const mastField = "yt-searchbox input[role=combobox][name=search_query][aria-label=Search]"
      const draft = () => page.$eval(header + ' ::-p-aria([role="combobox"][name="Search"])',(el,selector) =>
        [el.matches(selector),document.activeElement === el,(el as HTMLInputElement).value],mastField)
      const resize = (width:number) => page.setViewport({width,height:844,hasTouch:true})
      const narrowTarget = async (name:string,path:string,x:number) => {
        expect(await page.$eval(header + ` ::-p-aria([role="button"][name="${name}"])`,(el,path) => {
          const rect = el.getBoundingClientRect(), zone = el.parentElement!.getBoundingClientRect()
          const cx = rect.x + rect.width/2, cy = rect.y + rect.height/2
          return {button:el.matches(path),expanded:el.getAttribute("aria-expanded"),center:[cx,cy-40],
            size:[rect.width,rect.height],zone:[zone.width,zone.height],
            hits:[[0,0],[-18,0],[18,0],[0,-18],[0,18]].every(([dx,dy]) => el.contains(document.elementFromPoint(cx+dx,cy+dy)))}
        },path),name).toEqual({button:true,expanded:"false",center:[x,28],size:[24,24],zone:[40,40],hits:true})
      }
      const collapsed = async (x:number) => {
        expect(await page.$eval(".bar",el => [el.getBoundingClientRect().top,el.getBoundingClientRect().height,el.querySelector("strong")?.innerText])).toEqual([0,40,"Local simulation"])
        expect(await page.$eval(submit,el => el.checkVisibility())).toBe(false)
        expect(await page.$eval(mastField,el => el.checkVisibility())).toBe(false)
        await narrowTarget("Search",narrowSearch,x)
        await narrowTarget("Settings",workspaceMenu,x+40)
        expect(await page.$eval(narrowSearch,el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
          .toEqual([bindings.get("search"),"search","search"])
        expect(await page.evaluate(() => {
          const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
          const mast = box("ytd-masthead#masthead"), guide = box("[data-video-guide]"), logo = box("ytd-topbar-logo-renderer > a#logo")
          const find = box("#search-button-narrow"), menu = box("ytd-masthead #end yt-icon-button"), create = box("#end > a[data-post]"), chips = box("#chips")
          return {height:mast.height,guide:[guide.x,guide.y - mast.y],logo:logo.x,
            order:logo.right <= find.x && find.right <= menu.x && menu.right <= create.x && create.right <= innerWidth,
            chips:chips.y - mast.bottom < 24,overflow:document.documentElement.scrollWidth > innerWidth}
        })).toEqual({height:56,guide:[16,16],logo:52,order:true,chips:true,overflow:false})
      }
      await page.$eval("yt-searchbox input",el => (el as HTMLInputElement).blur())
      await page.setViewport({width:390,height:844})
      expect(await page.$eval(narrowSearch,el => el.checkVisibility())).toBe(true)
      expect(await page.$eval(mastField,el => el.checkVisibility())).toBe(false)
      await page.goto("about:blank")
      await resize(320)
      await page.goto(root)
      await collapsed(212)
      await page.focus(header + " #start a#logo")
      await page.keyboard.press("Tab")
      expect(await page.$(narrowSearch + ":focus")).toBeTruthy()
      await page.keyboard.press("Enter")
      expect(await draft()).toEqual([true,true,""])
      await page.keyboard.type("sol")
      expect(await page.$(mastField + "[aria-expanded=true]")).toBeTruthy()
      await page.keyboard.press("Escape")
      expect(await page.$(narrowSearch + "[aria-expanded=false]:focus")).toBeTruthy()
      expect(await page.$eval(mastField,el => el.checkVisibility())).toBe(false)
      await page.keyboard.press("Tab")
      expect(await page.$(workspaceMenu + ":focus")).toBeTruthy()
      await page.keyboard.press("Space")
      expect(await page.$(workspaceMenu + "[aria-expanded=true]")).toBeTruthy()
      expect(await page.$eval('nav#guide ::-p-aria([role="button"][name="Home"])',el => [el === document.activeElement,el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual([true,bindings.get("search"),"search"])
      await page.keyboard.press("Escape")
      expect(await page.$(workspaceMenu + "[aria-expanded=false]:focus")).toBeTruthy()
      await page.touchscreen.tap(212,52)
      expect(await draft()).toEqual([true,true,"sol"])
      for (const width of [768,970,1152,1440]) {
        await resize(width)
        expect(await draft()).toEqual([true,true,"sol"])
        expect(await page.$$eval([narrowSearch,workspaceMenu].join(","),els => els.map(el => el.checkVisibility()))).toEqual([false,false])
        expect(await page.$eval(submit,el => [el.checkVisibility(),(el as HTMLButtonElement).form?.id,el.getAttribute("data-quint")])).toEqual([true,"yt-search","search"])
        expect(await page.$eval("nav#guide",el => el.checkVisibility())).toBe(true)
      }
      await resize(390)
      expect(await draft()).toEqual([true,true,"sol"])
      await page.tap(clear)
      expect(await draft()).toEqual([true,true,""])
      await page.keyboard.press("Escape")
      await collapsed(217.375)
      await page.keyboard.press("/")
      expect(await draft()).toEqual([true,true,""])
      await page.keyboard.press("Escape")
      await page.focus("[data-skip-search]")
      await page.keyboard.press("Enter")
      expect(await draft()).toEqual([true,true,""])
      await page.keyboard.press("Escape")
      expect(await page.$eval("nav#guide",el => el.checkVisibility())).toBe(false)
      await page.touchscreen.tap(257,84)
      expect(await page.$("nav#guide button[data-action=search]:focus")).toBeTruthy()
      expect(await page.$$eval('nav#guide :is(button[aria-label="Sign out"],button[aria-label="Reset run"])',els => els.map(el => {
        const box = el.getBoundingClientRect()
        return [el.getAttribute("data-action"),el.contains(document.elementFromPoint(box.x + box.width / 2,box.y + box.height / 2))]
      }))).toEqual([["signOut",true],["reset",true]])
      await page.keyboard.press("Escape")
      expect(await page.$(workspaceMenu + "[aria-expanded=false]:focus")).toBeTruthy()
      expect(await page.$eval("nav#guide",el => el.checkVisibility())).toBe(false)
      await page.click(workspaceMenu)
      await page.tap(narrowSearch)
      expect(await page.$eval("nav#guide",el => el.checkVisibility())).toBe(false)
      expect(await page.$eval(narrowSearch,el => [el.getAttribute("aria-expanded"),el.checkVisibility()])).toEqual(["true",false])
      expect(await page.$eval("yt-searchbox input[name=search_query]",el => [document.activeElement === el,el.getBoundingClientRect().width > 80])).toEqual([true,true])
      expect(await page.$eval("ytd-topbar-logo-renderer",el => el.checkVisibility())).toBe(false)
      expect(await page.$eval(submit,el => el.checkVisibility())).toBe(true)
      await page.click("yt-searchbox input[name=search_query]")
      await page.type('input[name=search_query]',"solar")
      expect(await draft()).toEqual([true,true,"solar"])
      expect(await state()).toEqual(initial)
      const [found] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("Enter")])
      expect(found?.status()).toBe(200)
      expect(new URL(found!.url()).origin).toBe(server.origin)
      expect(await state()).toMatchObject({query:"solar",history:initial.history})
      expect(await page.$('ytd-video-renderer #video-title[href="#film-solar"]')).toBeTruthy()
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click('ytd-video-renderer #video-title[href="#film-solar"]')])
      expect((await state()).selected).toBe("solar")
      expect((await step("Back to videos","search")).query).toBe("solar")
      await page.click(clear)
      expect((await step("Search","search")).query).toBe("")
      expect(await page.$$eval("#chips [role=tab]",els => els.every(el => {
        const box = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(box.x + box.width / 2,box.y + box.height / 2))
      }))).toBe(true)
      await page.goto("about:blank")
      await page.setViewport(desktop)
      await page.goto(root)
      const actionMenu = 'ytd-video-renderer:has(#film-sky) button[aria-label="Action menu"]'
      await page.click(actionMenu)
      expect(await page.$("#menu-film-sky:popover-open")).toBeTruthy()
      await page.keyboard.press("Escape")
      expect(await page.$("#menu-film-sky:popover-open")).toBeNull()
      await page.click(actionMenu)
      expect((await step("Save to Watch later","save")).history.at(-1)?.target).toBe("sky")
      await page.click("[data-video-guide]")
      expect(await page.$$eval("tp-yt-app-drawer yt-playlist-manager b",els => els.map(el => el.textContent))).toEqual(["1","0"])
      await page.keyboard.press("Escape")
      await page.click('[data-filter=save]')
      expect(await page.$eval("ytd-search [data-video-count]",el => el.textContent)).toBe("1 video")
      expect(await page.$$eval('ytd-video-renderer:not([hidden]) #video-title',els => els.map(el => el.getAttribute("href")))).toEqual(["#film-sky"])
      await page.click(actionMenu)
      expect((await step("Remove from Watch later","unsave")).history.at(-1)?.target).toBe("sky")
      const creator = await page.$('ytd-video-renderer a#channel-thumbnail[aria-label="Go to channel Maya Chen"]')
      expect(await creator?.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
        .toEqual([bindings.get("profile"),"profile","profile"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),creator!.click()])
      const channel = await state()
      expect(channel.view).toBe("profile")
      expect(await page.$eval("yt-page-header-view-model h1",el => el.textContent)).toBe("Maya Chen")
      await page.click('button[aria-label="About Maya Chen"]')
      expect(await page.$eval("#about-channel:popover-open",el => el.textContent)).toContain("0 of 2 videos watched")
      await page.keyboard.press("Escape")
      expect(await page.$("#about-channel:popover-open")).toBeNull()
      const channelGrid = manager + " > ytd-browse[role=main] > ytd-two-column-browse-results-renderer > #primary > ytd-rich-grid-renderer"
      const visible = () => page.$$eval(channelGrid + " #contents > ytd-rich-item-renderer:not([hidden]) a.ytLockupMetadataViewModelTitle",els => els.map(el => el.getAttribute("href")))
      const tabs = "#tabs > #tabsContainer > #tabsContent > yt-tab-group-shape > .tabGroupShapeTabs[role=tablist]"
      await page.focus(tabs + " > yt-tab-shape[aria-selected=true]")
      await page.keyboard.press("ArrowLeft")
      expect(await page.$eval(tabs + " > yt-tab-shape[aria-selected=true]",el => el.textContent)).toBe("Home")
      expect(await visible()).toEqual(["#film-solar"])
      expect(await page.$("chip-bar-view-model[hidden]")).toBeTruthy()
      await page.keyboard.press("ArrowRight")
      expect(await visible()).toEqual(["#film-solar","#film-meteor"])
      const lookup = tabs + " > yt-tab-shape > ytd-expandable-tab-renderer"
      const trigger = lookup + " > yt-icon-button#icon-button > button#button[aria-label=Search]"
      const field = lookup + " > form#form > tp-yt-paper-input > tp-yt-paper-input-container .input-content > tp-yt-iron-input > input[name=query]"
      await page.setViewport({width:390,height:844})
      await page.click(trigger)
      expect(await page.$(field + ":focus")).toBeTruthy()
      await page.keyboard.type("perseids")
      await page.keyboard.press("Enter")
      expect(await visible()).toEqual(["#film-meteor"])
      await page.keyboard.type(" unmatched")
      expect(await visible()).toEqual([])
      expect(await page.$eval("ytd-browse [data-video-count]",el => el.textContent)).toBe("0 videos")
      expect(await page.$("[data-filter-empty]:not([hidden])")).toBeTruthy()
      await page.keyboard.press("Escape")
      expect(await page.$(trigger + "[aria-expanded=false]:focus")).toBeTruthy()
      expect(await visible()).toEqual(["#film-solar","#film-meteor"])
      expect(await state()).toEqual(channel)
      await page.setViewport(desktop)
      const videos = () => page.$$eval("ytd-rich-grid-renderer .ytLockupMetadataViewModelTitle",els => els.map(el => el.getAttribute("href")))
      expect(await videos()).toEqual(["#film-solar","#film-meteor"])
      await page.click('chip-shape button[role=tab][aria-label=Oldest]')
      expect(await videos()).toEqual(["#film-meteor","#film-solar"])
      expect(await page.$eval(channelGrid + " [data-sort-status]",el => el.textContent)).toBe("Sorted by Oldest")
      await page.keyboard.press("ArrowLeft")
      expect(await page.$eval('chip-shape [aria-selected=true]',el => el.textContent?.trim())).toBe("Popular")
      await page.keyboard.press("Home")
      expect(await videos()).toEqual(["#film-solar","#film-meteor"])
      expect(await state()).toEqual(channel)
      const pick = await page.$('ytd-rich-item-renderer a.ytLockupMetadataViewModelTitle[href="#film-meteor"]')
      expect(await pick?.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual([bindings.get("selectItem"),"selectItem"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),pick!.click()])
      expect((await state()).selected).toBe("meteor")
      const watch = manager + " > ytd-watch-flexy[role=main] > #columns"
      expect(await page.$(watch + " > #primary > #primary-inner > #below > .box > ytd-watch-metadata > #above-the-fold > #title-row > #title > h1")).toBeTruthy()
      expect(await page.$(watch + " > #secondary > #secondary-inner > #related > ytd-watch-next-secondary-results-renderer > #items > ytd-item-section-renderer > #contents > yt-lockup-view-model")).toBeTruthy()
      await page.setViewport({width:320,height:740})
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const reachable = () => page.$$eval("#movie_player .ytp-large-play-button,#movie_player .ytp-progress-bar,#movie_player .ytp-chrome-controls button",els => els.map(el => {
        const box = el.getBoundingClientRect()
        const hit = el.contains(document.elementFromPoint(box.x + box.width / 2,box.y + box.height / 2))
        return hit && el.getAttribute("aria-label")
      }))
      expect(await reachable()).toEqual(["Play","Seek slider","Play (k)","Unmute (m)","More controls",false,false,"Settings","Theater mode (t)","Full screen (f)"])
      const expand = "#movie_player .ytp-right-controls-left > button.ytp-expand-right-bottom-section-button"
      const cued = await state()
      await page.click(expand + '[aria-label="More controls"][aria-expanded=false]')
      expect(await page.$eval(expand,el => el.getAttribute("aria-expanded"))).toBe("true")
      expect(await reachable()).toEqual(["Play","Seek slider","Play (k)","Unmute (m)","More controls","Autoplay","Subtitles/closed captions (c)","Settings","Theater mode (t)","Full screen (f)"])
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.keyboard.press("Escape")
      expect(await page.$eval(expand,el => [el.getAttribute("aria-expanded"),document.activeElement === el])).toEqual(["false",true])
      expect(await state()).toEqual(cued)
      await page.setViewport(desktop)
      await step("Play","play")
      await step("Pause (k)","pause")
      const next = await page.$('#secondary .ytLockupViewModelHorizontal a.ytLockupViewModelContentImage[href="#film-solar"]')
      expect(await next?.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual([bindings.get("selectItem"),"selectItem"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),next!.click()])
      expect((await state()).selected).toBe("solar")
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click('#owner button[data-action=profile]')])
      await page.click('chip-shape button[aria-label=Popular]')
      expect(await videos()).toEqual(["#film-meteor","#film-solar"])
      const credit = await page.$('yt-attribution-view-model a[href="#film-solar"]')
      expect(await credit?.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
        .toEqual([bindings.get("selectItem"),"selectItem","selectItem"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),credit!.press("Enter")])
      expect((await state()).selected).toBe("solar")
      await home()
      const afterPlayback = await state()
      await page.click('button[aria-label="Search filters"]')
      await page.click('#yt-filters [data-sort="View count"]')
      expect(await page.$eval("ytd-video-renderer #video-title",el => el.getAttribute("href"))).toBe("#film-meteor")
      await page.click('[data-filter=unwatched]')
      expect(await page.$eval("ytd-video-renderer:has(#film-meteor)",el => el.hasAttribute("hidden"))).toBe(true)
      expect(await page.$$("ytd-video-renderer:not([hidden])")).toHaveLength(5)
      await page.click('[data-filter=all]')
      await page.click('button[aria-label="Search filters"]')
      await page.click('#yt-filters [data-sort=Relevance]')
      expect(await page.$eval("ytd-video-renderer #video-title",el => el.getAttribute("href"))).toBe("#film-solar")
      expect(await state()).toEqual(afterPlayback)
      await page.click("[data-video-guide]")
      expect((await step("Reopen How to watch the Perseids","selectItem")).selected).toBe("meteor")
      const autonav = '#movie_player .ytp-right-controls-left > button.ytp-autonav-toggle[role=switch][aria-label="Autoplay"]'
      expect(await page.$eval(autonav,el => [el.getAttribute("aria-checked"),el.getAttribute("title")])).toEqual(["false","Autoplay is off"])
      await page.click(autonav)
      expect(await page.$eval(autonav,el => [el.getAttribute("aria-checked"),el.getAttribute("title")])).toEqual(["true","Autoplay is on"])
      const recommendation = await page.$eval('#related yt-lockup-view-model a.ytLockupMetadataViewModelTitle',el => [el.getAttribute("href"),el.getAttribute("data-quint"),el.getAttribute("data-story")])
      expect(recommendation).toEqual([expect.stringMatching(/^#film-[a-z]+$/),"selectItem",'spec/index.md, "Story: Find and select"'])
      const upNext = recommendation[0]!.slice("#film-".length)
      expect(upNext).not.toBe("meteor")
      await step("Play","play")
      expect(await page.$eval(autonav,el => el.getAttribute("aria-checked"))).toBe("true")
      await page.waitForFunction(() => {
        const clip = document.querySelector<HTMLVideoElement>("#movie_player video")
        return clip && clip.readyState >= 2 && !clip.paused && !clip.loop
      },{timeout:30000})
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.$eval("#movie_player video",el => {
        const clip = el as HTMLVideoElement
        clip.currentTime = clip.duration - 0.2
      })])
      expect((await state()).selected).toBe(upNext)
      expect(await page.$eval("ytd-watch-metadata #title h1",el => el.innerText)).toBe(active.results.find(r => r.id === upNext)?.title)
      expect(await page.$eval(autonav,el => el.getAttribute("aria-checked"))).toBe("true")
      await page.click(autonav)
      expect(await page.$eval(autonav,el => el.getAttribute("aria-checked"))).toBe("false")
      await home()
      for (const [selector,selected] of [["#film-aurora","aurora"],["#film-lunar","lunar"],["#film-meteor","meteor"]]) {
        const link = await page.$('a#video-title[href="' + selector + '"]')
        expect(await link?.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("title")]))
          .toEqual(['spec/index.md, "Story: Find and select"',"selectItem",active.results.find(r => r.id === selected)?.title])
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),link!.click()])
        expect((await state()).selected).toBe(selected)
        expect(await page.$eval("ytd-watch-metadata #title h1",el => el.innerText)).toBe(active.results.find(r => r.id === selected)?.title)
        await home()
      }
    }
    if (id === "tiktok") {
      const desktop = page.viewport()
      await page.setViewport({width:1440,height:900})
      const initial = await state()
      const app = 'body.tiktok > div#app > div.short-app.e1cqelin0'
      const rail = app + ' > div.e1jzny4a0:first-child > div.edu2wnl0'
      const navigation = rail + ' > div.edu2wnl3:nth-child(3) > div[role=navigation]:first-child'
      const explore = app + ' > div#main-content-explore_page[role=main] > div.e1m8gkva1'
      const searchBox = 'body.tiktok > div#app > div#app-header > div > div.ehs3vh70 > div.e17qpoe50 > form.search-input[data-e2e=search-box]'
      const finder = searchBox + ' > input[type=search][role=combobox][data-e2e=search-user-input]'
      expect(await page.$eval(finder,el => [el.getAttribute("name"),el.getAttribute("placeholder"),el.getAttribute("aria-label")]))
        .toEqual(["q","Search","Search"])
      expect(await page.$eval(searchBox + ' > button[data-e2e=search-box-button]',el =>
        [el.getAttribute("aria-label"),el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual(["Search",bindings.get("search"),"search"])
      expect(await page.$(navigation + ' > div:nth-child(3) > a[data-e2e=nav-explore] > button[aria-label=Explore]')).toBeTruthy()
      expect(await page.$(explore + ' > div.e1ruc2q31 > div#explore-item-list > div > div#grid-item-container-0 > div[data-e2e=explore-item]')).toBeTruthy()
      expect(await page.$$eval(navigation + ' > *',items =>
        items.slice(0,4).map(el => el.querySelector("button")?.getAttribute("aria-label")))).toEqual(["Home","Messages","Explore","Following"])
      const shell = (count:number) => page.$eval('body.tiktok > div#app',(el,count) => [...el.children].slice(0,count).map(child =>
        child.matches(".short-app") ? "short-app" : child.id || child.localName + (child.getAttribute("rel") ?? "")),count)
      expect(await shell(5)).toEqual(["section","app-header","linkpreload","linkpreload","short-app"])
      expect(await page.$$eval('body.tiktok > div#app > link[rel=preload][as=image]',links => links.map(el => (el as HTMLLinkElement).href)))
        .toEqual(await page.$$eval('#explore-item-list img',images => images.slice(0,2).map(el => (el as HTMLImageElement).src)))
      expect(await page.$eval(navigation + ' > div.eymxom41 > a.link-a11y-focus[data-e2e=nav-foryou] > button.eymxom40[aria-label=Home]',el =>
        [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-submit"),el.closest("[role=navigation]")?.firstElementChild?.contains(el)]))
        .toEqual([bindings.get("search"),"search","video-home",true])
      expect(await page.$eval(navigation + ' > div > div.eymxom41 > a.link-a11y-focus[data-e2e=nav-upload] > button.eymxom40[aria-label=Upload][data-post]',el => el.getAttribute("type"))).toBe("button")
      expect(await page.$eval('#grid-item-container-0 a.e4o3exi4',el => {
        const [canvas,player] = [...el.children]
        const box = el.getBoundingClientRect()
        return [canvas.localName,canvas.getAttribute("aria-hidden"),player.className.includes("e4o3exi5"),Math.round(canvas.getBoundingClientRect().height) === Math.round(box.height)]
      })).toEqual(["canvas","true",true,true])
      const topics = explore + ' > div.e2e1ltm1 > div#category-list-container > div[role=group] > div[data-e2e=explore-category-chip]'
      const education = await page.$(topics + ' ::-p-aria([role="button"][name="Education"])')
      expect(await education?.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),(el as HTMLButtonElement).form?.id]))
        .toEqual([bindings.get("search"),"search","tt-topic-1"])
      await education!.press("ArrowLeft")
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("All")
      await page.keyboard.press("End")
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Science")
      await page.focus('div[role=button][aria-label="Collapse sidebar"]')
      await page.keyboard.press("Enter")
      expect(await page.$('.short-app.tt-compact [aria-label="Expand sidebar"]')).toBeTruthy()
      expect(await page.$eval('::-p-aria([role="log"][name="Notifications"])',el=>el.textContent)).toBe("Sidebar collapsed")
      await page.keyboard.press("Space")
      expect(await page.$(".short-app.tt-compact")).toBeNull()
      await page.keyboard.down("Alt")
      await page.keyboard.press("t")
      await page.keyboard.up("Alt")
      expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Notifications alt+T")
      expect(await page.$eval('#app > section:focus output',el => el.textContent)).toBe("Sidebar expanded")
      await page.keyboard.press("Escape")
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("main-content-explore_page")
      await page.focus(".tt-skip")
      await page.keyboard.press("Enter")
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("main-content-explore_page")
      await page.keyboard.press("/")
      expect(await page.$eval(finder,el => document.activeElement === el)).toBe(true)
      await page.keyboard.type("north star")
      await page.keyboard.press("ArrowDown")
      expect(await page.$eval(finder,el => el.getAttribute("aria-expanded"))).toBe("true")
      expect(await page.$eval('#results-tiktok [aria-selected=true]',el => el.textContent)).toBe("Night sky in 15 seconds")
      await page.keyboard.press("Enter")
      expect(await page.$eval(finder,el => [(el as HTMLInputElement).value,el.getAttribute("aria-expanded")]))
        .toEqual(["Night sky in 15 seconds","false"])
      await page.focus('#grid-item-container-0 [data-e2e=explore-item]')
      await page.keyboard.press("ArrowRight")
      expect(await page.evaluate(() => document.activeElement?.getAttribute("data-submit"))).toBe("clip-eclipse")
      await page.keyboard.press("End")
      expect(await page.evaluate(() => document.activeElement?.getAttribute("data-submit"))).toBe("clip-meteor")
      await page.keyboard.press("Home")
      const preview = "#grid-item-container-0 video[data-tt-preview]"
      if (!await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)) {
        await page.waitForFunction(selector => {
          const el = document.querySelector<HTMLVideoElement>(selector)
          return el && el.muted && !el.paused && el.currentTime > 0
        },{timeout:30000},preview)
        expect(await page.$eval(preview,el => new URL((el as HTMLVideoElement).currentSrc).origin)).toBe(server.origin)
      }
      expect(await state()).toEqual(initial)
      const clip = await page.$('#grid-item-container-0 [data-e2e=explore-item] a[tabindex="-1"]')
      expect(await clip?.evaluate(el => {
        const control = el.closest("[data-e2e=explore-item]")
        return [control?.getAttribute("data-story"),control?.getAttribute("data-quint"),el.getAttribute("href")]
      })).toEqual([bindings.get("selectItem"),"selectItem","#clip-sky"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("Enter")])
      expect((await state()).selected).toBe("sky")
      expect((await step("Next video","selectItem")).selected).toBe("eclipse")
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("ArrowDown")])
      expect((await state()).selected).toBe("solar")
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("ArrowUp")])
      expect((await state()).selected).toBe("eclipse")
      expect((await step("Previous video","selectItem")).selected).toBe("sky")
      expect(await page.$('.tt-adjacent button[aria-label="Previous video"]')).toBeNull()
      await home()
      expect((await step("Like Night sky in 15 seconds","like")).history.at(-1)?.target).toBe("sky")
      expect(await page.$eval("#grid-item-container-0 .tt-quick-like button",el => el.getAttribute("aria-pressed"))).toBe("true")
      expect((await step("Unlike Night sky in 15 seconds","unlike")).history.at(-1)?.target).toBe("sky")
      // spec/index.md, "Story: Find and select"
      // spec/index.md, "Story: Exchange messages"
      const reachable = (names: string[],narrow: boolean) => page.$$eval(names.map(name => `${rail} [aria-label="${name}"]`).join(","),(nodes,narrow) => Object.fromEntries(nodes.map(el => {
        el.scrollIntoView({block:"center",inline:"nearest"})
        const {x,y,width,height} = el.getBoundingClientRect()
        return [el.getAttribute("aria-label"),el.contains(document.elementFromPoint(x + width/2,y + height/2)) && (!narrow || x + width <= 72)]
      })),narrow)
      const feedLink = ' > div.TUXTooltip-reference.eymxom41 > a.link-a11y-focus[tabindex="-1"]'
      await page.focus(navigation + feedLink + '[data-e2e=nav-foryou] > button[aria-label=Home]')
      for (const width of [320,390,768,970,1152,1440]) {
        await page.setViewport({width,height:844})
        const narrow = width <= 900
        const name = narrow ? "For You" : "Home"
        const names = ["Search",name,"Messages","Explore","Following","Saved","Upload","Compose","Sign out","Reset run"]
        const first = navigation + (narrow ? " > h2" : "") + feedLink + `[data-e2e=nav-foryou] > button[aria-label="${name}"]`
        await page.waitForSelector(first,{visible:true})
        expect(await page.$eval(first,el => [el === document.activeElement,el.getAttribute("role"),el.querySelector(".TUXButton-content > span")?.textContent]))
          .toEqual([true,narrow ? "listitem" : null,name])
        expect(await page.$$(navigation + " > h2")).toHaveLength(narrow ? 3 : 0)
        expect(await page.$$(navigation + " a[data-e2e=nav-foryou] > button")).toHaveLength(1)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),"tiktok at " + width).toBe(true)
        expect(await reachable(names,narrow),"tiktok rail at " + width).toEqual(Object.fromEntries(names.map(label => [label,true])))
      }
      await page.setViewport({width:390,height:844,hasTouch:true})
      await page.evaluate(() => scrollTo(0,0))
      expect(await page.$eval(".bar",el => [el.getBoundingClientRect().top,el.getBoundingClientRect().height,el.querySelector("strong")?.innerText])).toEqual([0,40,"Local simulation"])
      expect(await page.$eval(rail + ' a[data-e2e=tiktok-logo]',el => {
        const box = el.getBoundingClientRect()
        return [el.getAttribute("data-quint"),box.right <= 72,box.width < 40,el.querySelector("svg path") !== null]
      })).toEqual(["search",true,true,true])
      expect(await page.$$eval(["foryou","explore","following","upload"].map(route => `${navigation} a[data-e2e=nav-${route}] > button`).join(","),controls => {
        const top = document.querySelector(".bar")!.getBoundingClientRect().bottom
        return controls.map(el => {
          const box = el.getBoundingClientRect()
          return [el.getAttribute("aria-label"),el.getAttribute("role"),box.left,box.top - top,box.width,box.height]
        })
      })).toEqual([["For You","listitem",15.5,116,40,40],["Explore","listitem",15.5,204,40,40],["Following","listitem",15.5,248,40,40],["Upload","listitem",15.5,380,40,40]])
      const feed = (route:string,name:string) => navigation + " > h2" + feedLink + `[data-e2e=nav-${route}] ::-p-aria([role="button"][name="${name}"])`
      const forYou = feed("foryou","For You")
      const discover = feed("explore","Explore")
      const following = feed("following","Following")
      const navClass = (active:boolean) => `TUXButton TUXButton--default TUXButton--medium TUXButton--secondary css-${active ? "hix29j" : "5fjbzq"}-7937d88b--StyledTUXNavButton eymxom40`
      for (const item of [forYou,discover,following]) {
        expect(await page.$eval(item,el => {
          const style = getComputedStyle(el)
          return [el.matches("a > button[type=button]"),el.className,style.display,style.fontSize,style.fontWeight,style.lineHeight,style.borderRadius,style.color]
        })).toEqual([true,navClass(item === discover),"inline-flex","16px","500","21px","6px",item === discover ? "rgb(255, 59, 92)" : "rgb(246, 246, 246)"])
      }
      expect(await page.$$eval('#explore-item-list [data-e2e=explore-item]',tiles => tiles.slice(0,2).map(el => el.getBoundingClientRect())
        .map((box,i,[first]) => [box.left >= 72,Math.round(box.top) === Math.round(first.top),box.right <= innerWidth,i === 0 || box.left > first.right])))
        .toEqual([[true,true,true,true],[true,true,true,true]])
      expect(await page.$eval('#category-list-container .chips',el => el.getBoundingClientRect().top < document.querySelector('#explore-item-list')!.getBoundingClientRect().top)).toBe(true)
      expect(await page.$eval(finder,el => el.getBoundingClientRect().width > 0)).toBe(true)
      expect(await page.$eval(finder,el => getComputedStyle(el).visibility)).toBe("hidden")
      await page.keyboard.press("/")
      expect(await page.$eval(finder,el => document.activeElement === el)).toBe(true)
      await page.$eval(finder,el => { if (el instanceof HTMLInputElement) el.blur() })
      expect(await page.$eval(finder,el => getComputedStyle(el).visibility)).toBe("hidden")
      const beforeTabs = await state()
      const selection = (item:string) => page.$eval(item,el => [el.getAttribute("data-filter"),el.getAttribute("aria-pressed"),el.className])
      await page.tap(following)
      expect(await selection(following)).toEqual(["follow","true",navClass(true)])
      expect(await selection(discover)).toEqual(["all","false",navClass(false)])
      expect(await page.$$("[data-tt-index]:not([hidden])")).toHaveLength(0)
      expect(await body()).toContain("No videos")
      await page.focus(discover)
      await page.keyboard.press("Space")
      expect(await selection(discover)).toEqual(["all","true",navClass(true)])
      expect(await selection(following)).toEqual(["follow","false",navClass(false)])
      expect(await page.$$("[data-tt-index]:not([hidden])")).toHaveLength(6)
      expect(await state()).toEqual(beforeTabs)
      await page.tap(rail + ' button[role=searchbox][data-e2e=nav-search][aria-label=Search]')
      expect(await page.$eval(finder,el => document.activeElement === el && el.getBoundingClientRect().width > 150)).toBe(true)
      await page.keyboard.type("sky")
      expect((await step("Search","search")).results.map(r => r.id)).toContain("sky")
      expect((await state()).query).toBe("sky")
      const returnToFeed = async (control:string) => {
        expect(await page.$eval(control,el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action"),el.getAttribute("data-submit")]))
          .toEqual([bindings.get("search"),"search","search","video-home"])
        const [returned] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.tap(control)])
        expect(returned?.status()).toBe(200)
        expect(await state()).toMatchObject({view:"home",query:"",selected:"",results:beforeTabs.results,history:beforeTabs.history})
        expect(await page.$(explore)).toBeTruthy()
        expect(await page.$$("[data-tt-index]:not([hidden])")).toHaveLength(6)
      }
      await returnToFeed(forYou)
      const firstVideo = beforeTabs.results[0]
      const profile = app + ':nth-child(3) > div#tt-profile.e4ufjqt0[role=main]:nth-child(2) > div#main-content-others_homepage[data-e2e=user-page]:first-child'
      const profileLink = navigation + feedLink + '[data-e2e=nav-foryou]'
      const profileForYou = profileLink + ' ::-p-aria([name="For You"])'
      const logo = rail + ' > div.e1jzny4a1 > div.e1jzny4a2 ::-p-aria([role="link"][name="Go to TikTok For You feed"])'
      const visitCreator = async () => {
        expect(await step(firstVideo.author,"profile")).toMatchObject({view:"profile",selected:firstVideo.id})
        expect(await page.$eval(profile + ' h1[data-e2e=user-title]',el => el.textContent)).toBe(firstVideo.author)
      }
      await visitCreator()
      await page.focus(profileForYou)
      for (const width of [1440,1152,970,768,320,390]) {
        await page.setViewport({width,height:width === 1440 ? 900 : 844,hasTouch:true})
        const narrow = width <= 900
        const name = narrow ? "For You" : "Home"
        await page.waitForSelector(profileLink + ` > button[aria-label="${name}"]`,{visible:true})
        expect(await shell(3)).toEqual(["section","app-header","short-app"])
        expect(await page.$(profile + ' > div.e1m8gkva1:first-child > div.e13pz9ha4:nth-child(2) > div.e10obkj28:first-child [data-e2e=videos-tab]')).toBeTruthy()
        expect(await page.$$eval(navigation + ' [data-e2e=nav-foryou] > button',buttons => buttons.map(el => [
          el === document.activeElement,el.closest("[role=navigation]")?.firstElementChild?.contains(el),
          el.getAttribute("aria-label"),el.getAttribute("role"),el.querySelector(".TUXButton-content > span")?.textContent
        ])),"tiktok profile at " + width).toEqual([[true,true,name,narrow ? "listitem" : null,name]])
        expect(await reachable([name,"Explore","Following"],narrow)).toEqual({[name]:true,Explore:true,Following:true})
      }
      await page.evaluate(() => scrollTo(0,0))
      expect(await page.$eval(".bar",el => [el.getBoundingClientRect().top,el.getBoundingClientRect().height,el.querySelector("strong")?.innerText])).toEqual([0,40,"Local simulation"])
      expect(await page.$eval(profileForYou,el => [el.matches('a > button[type=button][role=listitem][aria-label="For You"]'),el.className,getComputedStyle(el).display]))
        .toEqual([true,navClass(false),"inline-flex"])
      expect(await mobileWorkspaceTarget(page,profileForYou)).toMatchObject({x:15.5,y:116,width:40,height:40,font:["16px","500","21px"],hit:true})
      await returnToFeed(profileForYou)
      await visitCreator()
      expect(await page.$eval(logo,el => el.matches('a[data-e2e=tiktok-logo][href="#video-home"]'))).toBe(true)
      expect(await mobileWorkspaceTarget(page,logo)).toMatchObject({x:22.5,y:20,width:26,height:28,hit:true})
      await returnToFeed(logo)
      expect((await step("Messages","messages")).view).toBe("messages")
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect((await home()).view).toBe("home")
      await page.setViewport(desktop)
      await page.click('button[role=searchbox][data-e2e=nav-search]')
      expect(await page.evaluate(() => document.activeElement?.getAttribute("name"))).toBe("q")
      expect((await step("Education","search")).results.map(r => r.id)).toEqual(["sky"])
      expect((await step("Watch in full screen","selectItem")).selected).toBe("sky")
      await home()
      expect((await step("Daily Life","search")).results.map(r => r.id)).toEqual(["eclipse"])
      expect((await step("Nature","search")).results.map(r => r.id)).toEqual(["aurora","meteor"])
      expect((await step("Science","search")).results.map(r => r.id)).toEqual(["lunar"])
      expect((await step("All","search")).query).toBe("")
      await page.locator(finder).fill("north star")
      await page.click('#results-tiktok [role=option]:not([hidden])')
      expect((await step("Search","search")).query).toBe("Night sky in 15 seconds")
      expect(await page.$$eval('[data-e2e=explore-item]',rows => rows.map(el => el.getAttribute("data-submit")))).toEqual(["clip-sky"])
      await home()
    }
    expect((await search("unmatched123xyz")).results).toHaveLength(0)
    if (id === "wikipedia") {
      expect(await page.$eval('#search [role=status] q',el=>el.textContent)).toBe("unmatched123xyz")
      expect(await page.$eval('#search [role=status] b',el=>el.textContent)).toBe("0")
    }
    if (id === "instacart") {
      const title = "Honeycrisp apples"
      const result = (name:string) => `#results ::-p-aria([role="button"][name="${name}"])`
      for (const key of ["Enter","Space"] as const) {
        await search(term)
        expect(await step(title,"selectItem",200,undefined,key)).toMatchObject({view:"item",selected:"apples",cart:[]})
        expect(await body()).toContain(title)
        await home()
      }
      const desktop = page.viewport()
      await page.setViewport({width:1440,height:900,hasTouch:true})
      expect((await page.goto(root,{waitUntil:"load"}))?.status()).toBe(200)
      expect((await state()).query).toBe("")
      expect((await search("coffee")).results.map(row => row.id)).toEqual(["coffee"])
      expect(await page.$eval("#ic-store-name",el => el.textContent)).toBe("Harbor Market")
      const apples = await search(term)
      const bags = ["honeybag","galabag","smith","smithbag","honeyfamily","honeyorganic","mcintosh","gala","fujibag","pinkfamily","snapdragon"]
      const boxes = ["organicgala","honeybox","cosmic","fuji","envy","dragonbox"]
      expect(apples.results.map(item => item.id)).toEqual(["apples",...bags,...boxes])
      expect(apples.results[0]).toMatchObject({title,id:"apples",cents:329})
      expect(await page.$('#results[aria-labelledby="ic-store-name"] ::-p-aria([role="group"][name="Honeycrisp apples"])')).toBeTruthy()
      expect(await page.$$eval("li[data-testid=CrossRetailerResultRowWrapper] .e-1i3u7g0",links => links.map(a => [
        a.textContent,a.getAttribute("data-query"),a.getAttribute("data-story"),a.getAttribute("data-quint")
      ]))).toEqual(["Wegmans","Costco"].map(name => [name,name,bindings.get("search"),"search"]))
      expect(await page.$$eval(".ic-strip ul.e-2asy9h",lists => lists.map(ul => [ul.id,ul.childElementCount]))).toEqual([["results",12],["results-1",6]])
      const ordered = [...bags.slice(0,2),"apples",...bags.slice(2),...boxes]
      const owners = await page.$$eval(".ic-strip li.e-wnjhg3 > div > div.e-fsno8i",items => items.map(item => {
        const link = item.querySelector<HTMLAnchorElement>("a[role=button]")!
        const details = document.getElementById(link.dataset.submit!) as HTMLFormElement
        const add = item.querySelector<HTMLButtonElement>("button[data-action=addToCart]")!
        const owners = [details,add.form!]
        return [link.getAttribute("data-story"),add.getAttribute("data-story"),details !== add.form,add.type,add.dataset.submit === add.form!.id,
          owners.map(form => [form.hidden,form.parentElement === item,form.method,form.action,[...new FormData(form)]])]
      }))
      expect(owners).toEqual(ordered.map(item => [bindings.get("selectItem"),bindings.get("addToCart"),true,"button",true,
        ["selectItem","addToCart"].map(operation => [true,true,"post",root,[["version",apples.version],["operation",operation],["item",item]]])]))
      expect(await page.$$eval("#results .e-1nw1bbv img",photos => photos.map(img => img.getAttribute("src")))).toEqual(
        [14,15,"tile",16,17,18,19,20,21,22,23,24].map(i => i === "tile" ? "/art/tile-1.jpg" : "/art/product-" + i + ".jpg"))
      await page.setJavaScriptEnabled(false)
      try {
        await page.reload({waitUntil:"load"})
        const basic = await page.$(result("Add " + title))
        expect(await basic!.evaluate(el => {
          const form = el instanceof HTMLButtonElement ? el.form : null
          const target = el instanceof HTMLButtonElement && el.type === "submit" && el.form === form
          return [target,form?.id,form?.method,form?.action,el.getAttribute("data-story"),el.getAttribute("data-quint")]
        })).toEqual([true,"ic-add-apples","post",root,bindings.get("addToCart"),"addToCart"])
        const [order] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),basic!.click()])
        expect(order?.status()).toBe(200)
        expect(await state()).toMatchObject({view:"cart",selected:"",cart:["apples"],totalCents:329})
        expect((await step("Remove " + title,"removeFromCart")).cart).toEqual([])
      } finally { await page.setJavaScriptEnabled(true) }
      await page.goto(root)
      const restored = await search(term)
      expect(restored.results).toEqual(apples.results)
      expect([restored.query,restored.cart]).toEqual([apples.query,apples.cart])
      const switchShelf = async (name:string,keyboard:boolean) => {
        const move = await page.$(`.ic-strip ::-p-aria([role="button"][name="${name} items from Wegmans"])`)
        expect(await move!.evaluate(el => el.getAttribute("aria-controls"))).toBe("results")
        if (keyboard) await move!.press("Enter")
        else await move!.tap()
      }
      await switchShelf("Next",true)
      await page.waitForFunction(() => {
        const list = document.getElementById("results")!
        return list.scrollLeft > 0 && list.scrollLeft + list.clientWidth >= list.scrollWidth - 1
      })
      expect(await page.$eval("#results-1",el => el.scrollLeft)).toBe(0)
      await switchShelf("Previous",false)
      await page.waitForFunction(() => document.getElementById("results")!.scrollLeft === 0)
      expect(await state()).toEqual(restored)
      expect(await page.$eval(result(title),el => [
        el.getAttribute("aria-label"),el.querySelector(".ic-price")?.textContent,el.querySelector("h3")?.textContent,el.querySelector("p")?.textContent
      ])).toEqual([title,"$3.29",title,apples.results[0].body])
      for (const width of [1440,1152,1024,970,768,320,390]) {
        await page.setViewport({width,height:900,hasTouch:true})
        if (width < 768) await page.$eval(result(title),el => el.scrollIntoView({inline:"center",block:"center",behavior:"instant"}))
        const card = await page.$eval(result(title),el => {
          const bounds = el.getBoundingClientRect()
          const image = el.querySelector<HTMLImageElement>('img.e-19e3dsf[data-testid="item-card-image"]')!
          const art = image.getBoundingClientRect()
          const add = el.closest("li.e-wnjhg3")!.querySelector("div.e-4mgja0 > button.e-1ba104q")!.getBoundingClientRect()
          return {
            x:bounds.x,width:bounds.width,height:bounds.height,loaded:image.naturalWidth > 0,
            crop:[art.x,art.y,art.width,art.height],top:bounds.y,
            inset:[bounds.right-add.right,add.top-bounds.top],size:[Math.round(add.width),add.height],
            fits:bounds.x >= 0 && bounds.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth
          }
        })
        expect(card).toMatchObject({loaded:true,fits:true,crop:[card.x,card.top,card.width,card.width],inset:[2,2],size:width > 1152 ? [81,40] : [77,36]})
        if (width === 1440 || width === 1024) {
          const first = await page.$eval(result("Wegmans Honeycrisp Apples, Bagged"),el => {
            const {x,width,height} = el.getBoundingClientRect()
            return [x,width,height]
          })
          expect(first).toEqual(width === 1440 ? [266,173,259] : [242,175.5,253.5])
          expect([card.x,card.width,card.height]).toEqual(width === 1440 ? [644,173,259] : [625,175.5,253.5])
          if (width === 1440) expect(card.top + await page.evaluate(() => scrollY) - 40).toBe(290)
        }
      }
      const tapProduct = async (name:string,action:"selectItem" | "addToCart") => {
        const control = await page.$(result(name))
        const {version} = await state()
        const fields = [["version",version],["operation",action],["item","apples"]]
        expect(await control!.evaluate(el => {
          const form = el instanceof HTMLButtonElement ? el.form : document.getElementById((el as HTMLElement).dataset.submit ?? "")
          if (!(form instanceof HTMLFormElement) || !form.hidden ||
            form.parentElement !== el.closest("li.e-wnjhg3 > div.e-tstt3g > div.e-fsno8i")) return []
          const target = el instanceof HTMLAnchorElement
            ? el.getAttribute("role") === "button" && !!form.id && el.dataset.submit === form.id && el.getAttribute("href") === "#" + form.id
            : el instanceof HTMLButtonElement && el.type === "button" && el.form === form && !!form.id && el.dataset.submit === form.id
          return [el.tagName,el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action"),
            target,form.method,form.action,[...new FormData(form)]]
        })).toEqual([action === "selectItem" ? "A" : "BUTTON",bindings.get(action),action,action,true,"post",root,fields])
        const [navigation] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),control!.tap()])
        expect([navigation?.status(),page.url()]).toEqual([200,root])
        const chain = navigation!.request().redirectChain()
        expect(chain).toHaveLength(1)
        const [post] = chain
        expect([post.method(),post.url(),post.response()?.status(),[...new URLSearchParams(post.postData())]]).toEqual(["POST",root,303,fields])
        return state()
      }
      expect(await tapProduct(title,"selectItem")).toMatchObject({view:"item",selected:"apples",cart:[],totalCents:0})
      expect(await body()).toContain(title)
      await search(term)
      expect(await tapProduct("Add " + title,"addToCart")).toMatchObject({view:"cart",selected:"",cart:["apples"],totalCents:329})
      expect(await page.$eval("#shopping-cart .lines li",el => (el as HTMLElement).innerText)).toContain(title)
      expect(await page.$eval("#shopping-cart .total strong",el => el.textContent)).toBe("$3.29")
      expect((await step("Remove " + title,"removeFromCart")).cart).toEqual([])
      await home()
      await page.setViewport(desktop)
    }
    const found = await search(term)
    expect(found.results.length).toBeGreaterThan(0)
    await page.reload({waitUntil:"load"})
    expect(await body()).toContain(term)
    const row = found.results[0]
    if (id === "wikipedia") {
      expect(await page.$("body.mediawiki > .vector-header-container > header .vector-header-end > #p-search .cdx-typeahead-search > form#searchform > button.cdx-button")).toBeTruthy()
      const container = "#mw-content-text #results > .mw-search-results > .mw-search-result"
      const heading = container + " .mw-search-result-heading > a"
      const article = server.origin + "/sites/wikipedia/wiki/Solar_System?run=" + run
      const field = "#search #searchText > input#ooui-php-1.oo-ui-inputWidget-input"
      const submit = "#search button.oo-ui-inputWidget-input"
      const attributes = (selector:string) => page.$eval(selector,el=>
        [el.localName,el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action"),el.textContent?.trim()])
      expect(await attributes(".mw-search-exists button")).toEqual(["button",bindings.get("selectItem"),"selectItem","selectItem",row.title])
      expect(await attributes(heading)).toEqual(["a",bindings.get("selectItem"),"selectItem","selectItem",row.title])
      expect(await page.$eval(heading,el => [(el as HTMLAnchorElement).href,el.getAttribute("title")])).toEqual([article,row.title])
      expect(await page.$eval(field,el=>[el.type,el.name,el.value,el.title,el.getAttribute("role"),el.getAttribute("aria-controls")]))
        .toEqual(["search","search",term,"Search Wikipedia","combobox","wiki-local-options"])
      expect(await attributes(submit)).toEqual(["button",bindings.get("search"),"search","search","Search"])
      expect(await page.$eval('#search [role=status] q',el=>el.textContent)).toBe(term)
      expect(await page.$('#search ::-p-aria([role="combobox"][name="Search Wikipedia"])')).toBeTruthy()
      const showArticle = async (selector:string,keyboard:boolean) => {
        const [response] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),
          keyboard ? page.focus(selector).then(()=>page.keyboard.press("Enter")) : page.click(selector)])
        expect(response?.status()).toBe(200)
        expect(page.url()).toBe(article)
        expect(await page.$eval("#firstHeading",el=>el.textContent)).toBe(row.title)
        const selected = await state()
        expect(selected).toMatchObject({view:"item",selected:row.id,history:found.history})
        await page.reload({waitUntil:"load"})
        expect(await state()).toEqual(selected)
      }
      const special = server.origin + "/sites/wikipedia/w/index.php?fulltext=1&search=solar+system&title=Special%3ASearch&run=" + run
      await showArticle(heading,true)
      expect((await page.goto(special))?.status()).toBe(200)
      const queried = await state()
      expect(queried).toMatchObject({view:"home",selected:"",query:"solar system",history:found.history})
      expect(queried.results).toHaveLength(22)
      const thumb = container + " .searchResultImage-thumbnail a"
      expect(await page.$eval(thumb,el => [(el as HTMLAnchorElement).href,el.querySelector("img")?.alt])).toEqual([article,"Thumbnail for Solar System"])
      await showArticle(thumb,false)
      await page.goto(special)
      const loaded = await state()
      const viewport = page.viewport()
      const visible = () => page.$$eval("#results li:not([hidden]) .mw-search-result-heading > a",links=>links.map(el=>el.textContent))
      const range = () => page.$eval("#search .results-info b",el => el.textContent)
      const size = '.cdx-table-pager select[aria-label="Results per page"]'
      const jump = (page:string) => '.cdx-table-pager ::-p-aria([role="button"][name="' + page + ' page"])'
      const key = async (selector:string,name:"Space"|"Enter"|"Escape"|"ArrowDown") => {
        await page.focus(selector)
        await page.keyboard.press(name)
      }
      for (const width of [320,390,768,1440]) {
        await page.setViewport({width,height:850})
        expect(await page.evaluate(()=>document.documentElement.scrollWidth - innerWidth),String(width)).toBeLessThanOrEqual(1)
        expect(await range()).toBe("1 – 20 of 22")
        expect(await visible()).toEqual(queried.results.slice(0,20).map(item=>item.title))
        expect(await page.$eval(jump("Previous"),el=>el.getAttribute("aria-disabled"))).toBe("true")
        await key(jump("Next"),"Space")
        expect(await range()).toBe("21 – 22 of 22")
        expect(await visible()).toEqual(["Orbit","Asteroid belt"])
        expect(await page.evaluate(()=>document.activeElement?.textContent)).toBe("Orbit")
        expect(await page.$eval(jump("Next"),el=>el.getAttribute("aria-disabled"))).toBe("true")
        await key(jump("Next"),"Enter")
        expect(await range()).toBe("21 – 22 of 22")
        await page.click(jump(width === 390 ? "First" : "Previous"))
        expect(await range()).toBe("1 – 20 of 22")
      }
      await page.select(size,"50")
      expect(await visible()).toHaveLength(22)
      expect(await range()).toBe("1 – 22 of 22")
      await page.select(size,"20")
      const advanced = '#search a[aria-controls="mw-advancedSearch-expandable-options"]'
      const namespaces = '#search a[aria-controls="mw-advancedSearch-expandable-namespaces"]'
      await key(advanced,"Space")
      expect(await page.$(advanced + '[aria-expanded=true]')).toBeTruthy()
      await page.locator("#wp-all").fill("TV series")
      expect(await visible()).toEqual(["Solar System (TV series)"])
      await page.locator("#wp-except").fill("series")
      expect(await visible()).toEqual([])
      expect(await page.$eval(".wiki-no-match",el=>(el as HTMLElement).innerText)).toBe("No matches")
      await page.locator("#wp-except").fill("")
      await page.locator("#wp-all").fill("")
      await key("#wp-all","Escape")
      expect(await page.$(advanced + '[aria-expanded=false]:focus')).toBeTruthy()
      await page.click(namespaces)
      await page.click("#wp-titles")
      const titles = await visible()
      expect(titles).toContain("Solar System")
      expect(titles).not.toContain("Sun")
      expect(titles.every(title=>/solar/i.test(title!) && /system/i.test(title!))).toBe(true)
      await key("#wp-titles","Escape")
      expect(await page.$(namespaces + ":focus")).toBeTruthy()
      await page.locator('#search ::-p-aria([role="button"][name="Clear search filters"])').click()
      expect(await page.$(advanced + ":focus")).toBeTruthy()
      expect(await page.$("#wp-titles:checked")).toBeNull()
      expect(await page.$("#search .mw-search-profile-tabs[hidden]")).toBeTruthy()
      expect(await visible()).toEqual(queried.results.slice(0,20).map(item=>item.title))
      await key('#search .mw-jump-link[href="#results"]',"Enter")
      expect(await page.$("#results:focus")).toBeTruthy()
      const lower = ".mw-search-pager-bottom "
      await key(lower+jump("Next"),"Enter")
      expect(await range()).toBe("21 – 22 of 22")
      expect(await visible()).toEqual(["Orbit","Asteroid belt"])
      expect(await page.$$('[data-page="next"][aria-disabled=true]')).toHaveLength(2)
      await page.select(lower+size,"50")
      expect(await page.$$eval(size,fields=>fields.map(node=>(node as HTMLSelectElement).value))).toEqual(["50","50"])
      expect(await visible()).toHaveLength(22)
      await page.select(size,"20")
      expect(await page.$$eval(size,fields=>fields.map(node=>(node as HTMLSelectElement).value))).toEqual(["20","20"])
      for (const [index,project] of ["Wiktionary","Wikisource","Wikiquote","Wikivoyage","Wikibooks"].entries()) {
        const item = "#mw-interwiki-results .iw-resultset:nth-child("+(index+1)+")"
        for (const section of ["header","title","footer"]) {
          const anchor = item+" .iw-result__"+section+" > a"
          await key(anchor,"Enter")
          expect(await page.$(item+" dialog[open] button:focus")).toBeTruthy()
          const heading = await page.$eval(item+" dialog[open] h2",node=>node.textContent)
          if (section === "title") expect(heading).toBe(await page.$eval(anchor,node=>node.textContent))
          else expect(heading).toContain(project)
          await page.keyboard.press(section === "footer" ? "Enter" : "Escape")
          await page.waitForSelector(item+" dialog[open]",{hidden:true})
          expect(await page.$(anchor+":focus")).toBeTruthy()
        }
      }
      await key("#vector-main-menu-dropdown-checkbox","Enter")
      await page.locator('::-p-aria([role="button"][name="Move to sidebar"])').click()
      expect(await page.$("#vector-main-menu-pinned-container > #vector-main-menu > [data-menu-pin]:focus")).toBeTruthy()
      await page.keyboard.press("Enter")
      expect(await page.$("#vector-main-menu-dropdown #vector-main-menu [data-menu-pin]:focus")).toBeTruthy()
      await page.keyboard.press("Escape")
      expect(await page.$("#vector-main-menu-dropdown-checkbox:focus[aria-expanded=false]")).toBeTruthy()
      expect(page.url()).toBe(special)
      expect(await state()).toEqual(loaded)
      await page.setViewport(viewport)
      await page.locator(field).fill("solar system model")
      expect(await page.$eval(field,el=>el.getAttribute("aria-expanded"))).toBe("true")
      await key(field,"ArrowDown")
      expect(await page.$eval("#wiki-local-options [aria-selected=true]",el=>el.textContent)).toBe("Solar System model")
      await page.keyboard.press("Enter")
      expect(await page.$eval(field,el=>el.value)).toBe("Solar System model")
      expect(await state()).toEqual(loaded)
      await page.locator(field).fill("garden")
      const [submitted] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click(submit)])
      expect(submitted?.status()).toBe(200)
      expect(submitted?.request().redirectChain().map(request=>request.method())).toEqual(["POST"])
      expect(await visible()).toEqual(["Community garden"])
      const garden = await state()
      expect(garden).toMatchObject({query:"garden",selected:"",history:found.history})
      expect(await page.$("#mw-interwiki-results")).toBeNull()
      await page.reload({waitUntil:"load"})
      expect(await state()).toEqual(garden)
      expect(await visible()).toEqual(["Community garden"])
      await home()
      await search(term)
    }
    await open(row)
    if (id === "instagram") expect(await page.$('.ig-comments-list .ig-comment-textarea[data-comment-input="' + row.id + '"]')).toBeTruthy()
    if (id === "facebook") expect(await page.$('.fb-comment-input-box textarea[data-comment-input="' + row.id + '"]')).toBeTruthy()
    if (id === "gmail") {
      await step("Star","star")
      await step("Unstar","unstar")
      expect((await step("Archive","archive")).history.at(-1)?.target).toBe(row.id)
      await step("View message details","selectItem")
    }
    if (supports("profile")) {
      expect((await step(row.author,"profile")).view).toBe("profile")
      if (id === "x") {
        const before = await state()
        const column = "body.x > #react-root > div > div > div > main > div > div > div > [data-testid=primaryColumn]"
        const cards = column + " [data-testid=cellInnerDiv] > div > div > article[data-testid=tweet]"
        expect(await page.$$eval(cards,items=>items.map(card=>card.getAttribute("data-post-id")))).toEqual(["launch","star-party","polaris"])
        expect(await page.$eval(cards+' a[aria-label="View photo post"] [data-testid=tweetPhoto] img',node=>node.getAttribute("alt"))).toBe("Lantern night sky preview")
        const sky = cards+' [data-testid=videoPlayer] [data-testid=videoComponent] video'
        expect(await page.$eval(sky,async node=>{
          const player = node as HTMLVideoElement
          await player.play()
          const active = !player.paused && player.videoWidth>0 && player.controls
          player.pause()
          return active && player.paused
        })).toBe(true)
        const actions = 'button[data-testid="userActions"][aria-label="More"]'
        await page.click(actions)
        expect(await page.$eval(actions,el=>el.getAttribute("aria-expanded"))).toBe("true")
        await page.keyboard.press("Escape")
        await page.focus('[role=tab][aria-selected=true]')
        await page.keyboard.press("ArrowRight")
        expect(await body()).toContain("No replies")
        await page.keyboard.press("ArrowRight")
        expect(await body()).toContain("No reposts")
        await page.keyboard.press("End")
        expect(await page.$eval("[role=tab][aria-selected=true]",el=>el.textContent)).toBe("Media")
        expect(await page.$eval("#panel-3 img",el=>el.getAttribute("alt"))).toBe(row.title)
        await page.keyboard.press("Home")
        expect(await page.$eval("[data-testid=UserName]",el=>el.textContent)).toContain(row.author)
        expect(await page.$eval("[data-testid=UserDescription]",el=>el.textContent)).toContain("Lantern")
        expect(await state()).toEqual(before)
        const back = await step("Back","search")
        expect(back).toMatchObject({view:"home",query:before.query,history:before.history})
        await step(row.author,"profile")
        expect((await step("Like","like")).history.at(-1)?.target).toBe("launch")
        expect((await step("Unlike","unlike")).history.at(-1)?.target).toBe("launch")
      }
      if (["instagram","linkedin","facebook"].includes(id)) {
        const original = await state()
        if (id === "facebook" || id === "instagram") {
          const viewport = page.viewport()!
          const photo = id === "facebook" ? '.fb-cover a[aria-label="View profile cover photo"]' : '#ig-highlights a[aria-label="View Recent highlight"]'
          for (const width of [320,390,768,970,1152,1440]) {
            await page.setViewport({...viewport,width})
            expect(await page.evaluate(() => document.documentElement.scrollWidth),id + " profile at " + width).toBe(width)
            if (id === "instagram") {
              const phone = width <= 640
              const portrait = phone ? '.ig-portrait ::-p-aria([role="button"][name="View profile story"])' : '.ig-portrait ::-p-aria([role="link"][name="' + row.author + '"])'
              await page.waitForSelector(portrait)
              expect(await page.$eval(portrait,el => {
                const {width,height} = el.getBoundingClientRect()
                return [el.localName,el.getAttribute("data-photo"),el.getAttribute("tabindex"),width,height]
              }),"Instagram portrait at " + width).toEqual(phone ? ["div","portrait","0",77,77] : ["a","portrait","0",150,150])
            }
            expect(await page.$eval(photo,link => {
              link.scrollIntoView({block:"center",inline:"nearest"})
              const box = link.getBoundingClientRect()
              return link.contains(document.elementFromPoint(box.x + box.width / 2,box.y + box.height / 2))
            }),id + " photo at " + width).toBe(true)
          }
          await page.setViewport(viewport)
          await page.focus('a.profile-skip[href="#profile-content"]')
          await page.keyboard.press("Enter")
          await page.waitForSelector("#profile-content:focus")
        }
        if (id === "facebook") {
          const main = 'body.facebook > div > div > div > div.social.viewing-profile > div > div > div > div > div > div > div[role=main]'
          expect(await page.$eval(main + ' .fb-feed span > div > div > h2.html-h2',el => el.textContent)).toBe("Intro")
          expect(await page.$$eval(main + ' [role=tablist] a[role=tab]',tabs => tabs.map(tab => (tab as HTMLElement).tabIndex))).toEqual([0,0,0])
          expect(await page.$(main + ' .fb-feed div[role=article] .fb-action-bar div[role=button]')).toBeTruthy()
          await page.focus('a.profile-skip[href="#fb-posts"]')
          await page.keyboard.press("Enter")
          await page.waitForSelector("#fb-posts:focus")
          expect(await page.$eval('#fb-posts .fb-action-bar button[data-action=selectItem]',el => el.textContent)).toBe("0 comments")
          const cover = await page.$('::-p-aria([role=link][name="View profile cover photo"])')
          await cover!.press("Enter")
          expect(await page.$eval('dialog[open] img',img => img.getAttribute("alt"))).toBe("Cover photo")
          await page.keyboard.press("Escape")
          expect(await page.$("dialog[open]")).toBeNull()
          expect(await state()).toEqual(original)
        }
        const menu = id === "instagram" ? "Options" : id === "linkedin" ? "Open menu" : "Profile settings see more options"
        const trigger = await page.$(`::-p-aria([role="button"][name="${menu}"])`)
        if (!trigger) throw new Error("Missing profile menu " + menu)
        await trigger.press("Enter")
        expect(await trigger.evaluate(el => el.getAttribute("aria-expanded"))).toBe("true")
        expect(await page.$eval("#profile-options",el => el.hasAttribute("hidden"))).toBe(false)
        if (id === "facebook") expect(await page.$eval(facebookMenuItem("Open latest post"),el => el === document.activeElement)).toBe(true)
        if (id === "linkedin") {
          const share = '.ellipsis-menu > .collapsible-dropdown > ul[role=menu] > li[role=presentation] > a[role=menuitem]'
          expect(await page.$eval(share,el => [el.textContent?.trim(),document.activeElement === el])).toEqual(["Share profile",true])
          await page.keyboard.press("End")
          expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Go to inbox")
          await page.keyboard.press("ArrowDown")
          expect(await page.$eval(share,el => document.activeElement === el)).toBe(true)
          await page.keyboard.press("Enter")
          sharedAddress = await selectedLink("Share profile",server.origin + "/sites/linkedin/in/maya-chen/?run=" + run)
          expect(await trigger.evaluate(el => [el.getAttribute("aria-expanded"),document.activeElement === el])).toEqual(["false",true])
          await trigger.press("ArrowUp")
          expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Go to inbox")
        }
        await page.keyboard.press("Escape")
        expect(await trigger.evaluate(el => el.getAttribute("aria-expanded"))).toBe("false")
        if (id === "facebook") expect(await trigger.evaluate(el => document.activeElement === el)).toBe(true)
        await page.focus("#tab-0")
        await page.keyboard.press("ArrowRight")
        expect(await page.$eval("#panel-1",el => el.hasAttribute("hidden"))).toBe(false)
        expect(await page.$eval("#panel-0",el => el.hasAttribute("hidden"))).toBe(true)
        if (id === "linkedin") {
          expect(await body()).toContain("Hiring a product designer")
          expect(await page.$("body.linkedin > header.base-detail-page__header > nav.nav > ul:nth-child(2)")).toBeTruthy()
          expect(await page.$("body.linkedin > main.main > section.core-rail > div.details > section#employees-at[hidden]")).toBeTruthy()
          expect(await page.$$eval(".ln-sections > section",nodes=>nodes.map(el=>el.hasAttribute("hidden")))).toEqual([true,true,true,true])
          expect(await page.$eval(".ln-sections .tab-selected",el => el.textContent)).toBe("Jobs")
          await page.click("a[href='#learning']")
          expect(await page.$eval(".ln-sections .tab-selected",el => el.textContent)).toBe("Life")
          expect(await page.evaluate(() => document.activeElement?.id)).toBe("learning")
          await page.click("a[href='#updates']")
          expect(await page.$eval(".ln-sections .tab-selected",el => el.textContent)).toBe("Overview")
          expect(await page.evaluate(() => document.activeElement?.id)).toBe("updates")
          expect(await page.$$eval(".ln-sections > section",nodes=>nodes.map(el=>el.hasAttribute("hidden")))).toEqual([false,false,false,false])
          const employees = '#employees-at ul > li > a[data-quint="profile"]'
          expect(await page.$$eval(employees,links=>links.map(link=>link.getAttribute("data-story")))).toEqual(
            Array(3).fill('spec/index.md, "Story: Find and select"'))
          const seeAll = await page.$('::-p-aria([role="link"][name="See all employees"])')
          await seeAll!.press("Enter")
          expect(await page.$eval("dialog#people[open] input",el=>document.activeElement===el)).toBe(true)
          await page.keyboard.press("Escape")
          await page.waitForSelector("dialog#people:not([open])")
          expect(await seeAll!.evaluate(el=>document.activeElement===el)).toBe(true)
          expect(await page.$("figure.cover-img > div.cover-img__image-frame img.cover-img__image")).toBeTruthy()
          expect(await page.$$eval("[data-test-id=about-us] dl dt",nodes => nodes.map(el => el.textContent)))
            .toEqual(["Website","Industry","Company size","Headquarters","Type","Specialties"])
          for (const key of ["locations","affiliated-pages","similar-pages","browse-jobs"]) {
            const control = 'button.show-more-less__button[aria-controls="' + key + '-list"]'
            const list = "#" + key + "-list"
            const visible = () => page.$$eval(list + " > li:not([hidden])",els => els.length)
            const initialCount = await visible()
            await page.focus(control)
            await page.keyboard.press("Enter")
            expect(await page.$eval(control,el => el.getAttribute("aria-expanded"))).toBe("true")
            expect(await visible()).toBeGreaterThan(initialCount)
            await page.click(control)
            expect(await page.$eval(control,el => el.getAttribute("aria-expanded"))).toBe("false")
            expect(await visible()).toBe(initialCount)
          }
          const people = await page.$('::-p-aria([role="link"][name="View all 3 employees"])')
          expect(people).toBeTruthy()
          await people!.press("Enter")
          const filter = page.locator("dialog#people[open] input")
          await filter.fill("nomatch7352")
          expect(await page.$("dialog[open] [role=status]:not([hidden])")).toBeTruthy()
          await filter.fill("Rivera")
          const result = "#people li:not([hidden]) .base-card"
          expect(await page.$$eval(result,els => els.length)).toBe(1)
          expect(await page.$eval(result,el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("href")]))
            .toEqual(['spec/index.md, "Story: Find and select"',"profile","/sites/linkedin/in/sam-rivera/?run=" + run])
          await page.keyboard.press("Escape")
          expect(await people!.evaluate(el => document.activeElement === el)).toBe(true)
          await page.setViewport({width:390,height:844})
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
          expect(await page.$('nav[aria-label=Primary] .nav__logo-link[data-quint=search]')).toBeTruthy()
          const logos = () => page.$$eval("nav[aria-label=Primary] .nav__logo-link > icon > svg",items => items.map(item => {
            const {width,height} = item.getBoundingClientRect()
            return [item.getAttribute("viewBox"),width,height]
          }))
          expect(await logos()).toEqual([["0 0 27 27",26,26],["0 0 84 21",0,0]])
          expect(await page.$('.nav__logo-link > icon.nav-logo--inbug > svg > g > path')).toBeTruthy()
          await page.click('a[href="#people"]')
          expect(await page.$$eval("#people li:not([hidden])",els => els.length)).toBe(3)
          await page.click("dialog[open] button[aria-label=Dismiss]")
          expect(await page.$("dialog[open]")).toBeNull()
          const bound = (action:string) => [bindings.get(bindings.has(action) ? action : "participate"),bindings.has(action) ? action : "participate",action]
          const cta = async () => {
            const follow = await page.$('.top-card-layout__cta-container ::-p-aria([role="link"][name="Follow"])') ?? await page.$('::-p-aria([role="button"][name="Follow"])') ?? await page.$('::-p-aria([role="button"][name="Unfollow"])')
            const named = await Promise.all([["See jobs","link"],["Connect","button"],["Message","button"],["Open menu","button"],["View all 3 employees","link"],["Overview","link"]]
              .map(([name,role]) => page.$(`::-p-aria([role="${role}"][name="${name}"])`)))
            return [named[0],follow,...named.slice(1)].map(handle => { if (!handle) throw new Error("Missing LinkedIn profile action"); return handle })
          }
          const placed = (handle:Awaited<ReturnType<typeof cta>>[number]) => handle.evaluate(el => {
            el.scrollIntoView({block:"nearest",inline:"nearest"})
            const top = document.querySelector(".bar")!.getBoundingClientRect().bottom
            const {x,y,width,height} = el.getBoundingClientRect()
            return {left:x,right:x+width,box:[x,y + scrollY - top,width,height].map(Math.round),hit:el.contains(document.elementFromPoint(x + width / 2,y + height / 2)) && x >= 0 && x + width <= innerWidth}
          })
          const strip = 'body.linkedin > header.base-detail-page__header > nav[aria-label=Primary]'
          const header = () => page.$$eval(strip + ' :is(a[href],button)',nodes => nodes.filter(el => el.checkVisibility()).map(el => {
            el.scrollIntoView({block:"nearest",inline:"nearest"})
            const {x,y,width,height} = el.getBoundingClientRect()
            return [el.getAttribute("aria-label") || el.textContent!.trim(),el.contains(document.elementFromPoint(x + width / 2,y + height / 2)) && x >= 0 && x + width <= innerWidth]
          }))
          for (const width of [320,390,768,970,1152,1440]) {
            await page.setViewport({width,height:844})
            expect(await linkedinLayout(width),"linkedin profile structure at " + width).toEqual(width <= 640 ? linkedinNarrow : linkedinWide)
            await page.evaluate(() => scrollTo(0,0))
            expect(await page.evaluate(() => document.documentElement.scrollWidth),"linkedin profile at " + width).toBe(width)
            const reached = await header()
            expect(reached.map(([name]) => name),"linkedin header at " + width).toEqual(expect.arrayContaining(["LinkedIn","Top Content","People","Learning","Jobs","Search","Home","Messages","Compose","Sign out","Reset run"]))
            expect(reached.filter(([,hit]) => !hit),"linkedin header at " + width).toEqual([])
            const boxes = await Promise.all((await cta()).map(placed))
            expect(boxes.map(({hit}) => hit),"linkedin actions at " + width).toEqual(Array(7).fill(true))
          }
          await page.setViewport({width:390,height:844})
          expect(await linkedinLayout(390)).toEqual(linkedinNarrow)
          await page.evaluate(() => scrollTo(0,0))
          const [jobs,follow,connect,message,more,pileLink] = await cta()
          expect(await Promise.all([follow,connect,message].map(handle => handle.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))))
            .toEqual([bound(await follow.evaluate(el => el.getAttribute("data-action") ?? "")),bound("friend"),bound("compose")])
          expect(await page.$eval(strip + " > .nav__logo-link",el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get("search"),"search"])
          const at = (selector:string) => page.$eval(selector,el => {
            const top = document.querySelector(".bar")!.getBoundingClientRect().bottom
            const {x,y,width,height} = el.getBoundingClientRect()
            return [x,y - top,width,height].map(Math.round)
          })
          expect(await at(strip + " > .nav__logo-link")).toEqual([16,12,26,52])
          expect((await at("body.linkedin > main.ln-profile .top-card-layout"))[1]).toBe(76)
          expect(await at(".top-card-layout__entity-image-container > img")).toEqual([17,110,96,96])
          expect((await placed(more)).box).toEqual([339,164,42,40])
          const [seeJobs,following] = [(await placed(jobs)).box,(await placed(follow)).box]
          expect([seeJobs[0],seeJobs[2],seeJobs[3],following[0],following[1] - seeJobs[1],following[2],following[3]]).toEqual([17,180,48,209,0,164,48])
          const [connected,messaged,pile] = [(await placed(connect)).box,(await placed(message)).box,(await placed(pileLink)).box]
          expect(connected).toEqual([24,598,174,40])
          expect(messaged).toEqual([210,598,158,40])
          expect(seeJobs[1]).toBe(418)
          expect(pile[1]).toBe(482)
          expect(connected[1]).toBeGreaterThan(pile[1] + pile[3])
          expect([pile[0],pile[2],pile[3]]).toEqual([17,356,34])
          await more.click()
          expect(await more.evaluate(el => el.getAttribute("aria-expanded"))).toBe("true")
          expect(await page.$$eval("#profile-options [role=menuitem]",items => items.map(el => {
            const {x,y,width,height} = el.getBoundingClientRect()
            return [el.textContent!.trim(),el.contains(document.elementFromPoint(x + width / 2,y + height / 2)) && x >= 0 && x + width <= innerWidth]
          }))).toEqual([["Share profile",true],["Open latest post",true],["Go to inbox",true]])
          await page.keyboard.press("Escape")
          expect(await more.evaluate(el => el.getAttribute("aria-expanded"))).toBe("false")
          await jobs.click()
          expect(await page.$eval("nav[data-test-id=nav-tabs] [aria-current=true]",el => el.textContent)).toBe("Jobs")
          expect(await page.$eval("#panel-1",el => el.hasAttribute("hidden"))).toBe(false)
          await page.click("#tab-0")
          await pileLink.click()
          expect(await page.$eval("dialog#people[open] input",el => document.activeElement === el)).toBe(true)
          await page.keyboard.press("Escape")
          await page.waitForSelector("dialog#people:not([open])")
          expect(await pileLink.evaluate(el => document.activeElement === el)).toBe(true)
          const tab = (name:string) => `nav[aria-label=Secondary][data-test-id=nav-tabs] ::-p-aria([role="link"][name="${name}"])`
          for (const width of [320,390]) {
            await page.setViewport({width,height:844,hasTouch:true})
            expect(await linkedinLayout(width),"linkedin touch structure at " + width).toEqual(linkedinNarrow)
            await page.evaluate(() => scrollTo(0,0))
            expect(await page.$eval(".bar",el => [el.getBoundingClientRect().top,el.getBoundingClientRect().height,el.querySelector("strong")?.innerText])).toEqual([0,40,"Local simulation"])
            const [openJobs,toggle,invite,compose,moreButton,peopleLink] = await cta()
            for (const [control,action] of [[toggle,"follow"],[invite,"friend"],[compose,"compose"]] as const) {
              expect(await control.evaluate(el => [el.tagName,el.getAttribute("type"),el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
                .toEqual([action === "follow" ? "A" : "BUTTON",action === "follow" ? null : "submit",...bound(action)])
              const {box,hit} = await placed(control)
              expect(hit).toBe(true)
              expect(box[3]).toBeGreaterThanOrEqual(40)
            }
            const links = await Promise.all(["Overview","Jobs","Life"].map(async (name,i) => {
              const link = await page.$(tab(name))
              if (!link) throw new Error("Missing LinkedIn tab " + name)
              expect(await link.evaluate(el => [el.getAttribute("href"),el.getAttribute("aria-controls")])).toEqual(["#panel-"+i,"panel-"+i])
              return link
            }))
            const tabs = await Promise.all(links.map(placed))
            expect(tabs.map(item => item.hit)).toEqual([true,true,true])
            const top = tabs[0].box[1]
            const {box:employeeBox,hit} = await placed(peopleLink)
            expect(hit).toBe(true)
            expect(top).toBeGreaterThanOrEqual(employeeBox[1] + employeeBox[3])
            for (const [i,{box:[x,y,w,h]}] of tabs.entries()) {
              expect([y,h]).toEqual([top,48])
              expect(tabs[i].left).toBeGreaterThanOrEqual(i ? tabs[i-1].right + 8 : 16)
              expect(w).toBeGreaterThanOrEqual(64)
              expect(x+w).toBeLessThanOrEqual(width-16)
              if (width === 390) {
                expect(Math.abs(x - [40,183,292][i])).toBeLessThanOrEqual(1)
                expect(Math.abs(w - [119,85,76][i])).toBeLessThanOrEqual(1)
                expect(y).toBe(537)
              }
            }
            for (const control of [openJobs,toggle,peopleLink,...links]) {
              expect(await control.evaluate(el => {
                const style = getComputedStyle(el)
                return [style.fontFamily.includes("system-ui"),style.fontSize,style.fontWeight,style.lineHeight]
              })).toEqual([true,"16px","600","24px"])
            }
            await moreButton.tap()
            expect(await moreButton.evaluate(el => el.getAttribute("aria-expanded"))).toBe("true")
            await moreButton.tap()
            expect(await moreButton.evaluate(el => el.getAttribute("aria-expanded"))).toBe("false")
            await peopleLink.tap()
            expect(await page.$eval("dialog#people[open] h2",el => el.textContent)).toBe("People at Lantern Labs")
            await page.tap('dialog#people[open] ::-p-aria([role="button"][name="Dismiss"])')
            expect(await page.$("dialog#people[open]")).toBeNull()
            await openJobs.tap()
            expect(await page.$eval("#panel-1:not([hidden]) h2",el => el.textContent)).toBe("Jobs at Lantern Labs")
            for (const [name,heading] of [["Life","Life at Lantern Labs"],["Overview","About us"],["Jobs","Jobs at Lantern Labs"],["Overview","About us"]]) {
              await page.tap(tab(name))
              expect(await page.$eval("nav[data-test-id=nav-tabs] [aria-current=true]",el => el.textContent)).toBe(name)
              expect(await page.$eval(".ln-sections > [role=tabpanel]:not([hidden]) h2",el => el.textContent)).toBe(heading)
              expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
            }
            expect(await state()).toEqual(original)
          }
          await page.setViewport({width:1280,height:850})
          expect(await logos()).toEqual([["0 0 27 27",0,0],["0 0 84 21",102,25.5]])
          expect(await page.$$('.nav__logo-link > icon[data-test-id=nav-logo] > svg > g.linkedin-text > polygon')).toHaveLength(2)
          expect(await linkedinLayout(1280)).toEqual(linkedinWide)
          for (const width of [390,1440,390,1440]) {
            await page.setViewport({width,height:width < 1440 ? 844 : 900})
            expect(await linkedinLayout(width),"linkedin resize to " + width).toEqual(width <= 640 ? linkedinNarrow : linkedinWide)
            if (width === 390) {
              const positions = await page.$$eval(".ln-profile .top-card-layout__cta,.ln-profile .face-pile,.ln-profile #tab-0",list=>list.map(el=>{
                const {x,y,width,height} = el.getBoundingClientRect()
                return [x,y + scrollY,width,height].map(Math.round)
              }))
              expect(positions).toEqual([[17,458,180,48],[209,458,164,48],[17,522,356,34],[40,577,119,48]])
              expect(await page.$('nav.tabs + .ln-contact ::-p-aria([role="button"][name="Connect"])')).toBeTruthy()
              expect(await page.$('nav.tabs + .ln-contact ::-p-aria([role="button"][name="Message"])')).toBeTruthy()
            }
            expect(await page.$$(".ln-profile .profile-actions [data-action=compose]")).toHaveLength(1)
            const control = await page.$(`.top-card-layout__cta-container ::-p-aria([role="${width <= 640 ? "link" : "button"}"][name="Follow"])`)
            expect(await control!.evaluate(el => [el.textContent!.trim(),!!el.querySelector("svg"),el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
              .toEqual(["Follow",true,...bound("follow")])
            await control!.focus()
          }
          await page.setViewport({width:390,height:844})
          await page.waitForSelector(".top-card-layout__cta-container > a[data-action=follow]:focus")
          await page.setViewport({width:1440,height:900})
          await page.waitForSelector(".top-card-layout__cta-container > form > button[data-action=follow]:focus")
          expect(await state()).toEqual(original)
          await page.click("#tab-0")
          await page.click("a.top-card-layout__cta")
          expect(await page.$eval("nav[data-test-id=nav-tabs] [aria-current=true]",el => el.textContent)).toBe("Jobs")
        }
        if (id === "instagram") {
          expect(await body()).toContain("No reels")
          const instagram = 'body.instagram > div > div > div > div#scrollview > div > div > div > div > div > section'
          expect(await page.$(instagram + ' > div._acum ._acup a[role=link] svg[aria-label=Instagram] > polygon')).toBeTruthy()
          expect(await page.$$(instagram + ' > div._acum svg[aria-label=Instagram][viewBox="0 0 600 150"] > path')).toHaveLength(6)
          const profile = instagram + ' > main[role=main] > div > div.ig-profile'
          expect(await page.$(profile + ' > header > section.xc3tme8.xcrlgei.x12vvn0u.xvxrpd7 > div[role=menu]')).toBeTruthy()
          expect(await page.$(profile + ' > div#panel-0 > div > div > div > div > div._ac7v > div > a > div > div > div > div > svg[aria-label=Carousel]')).toBeTruthy()
          await page.click('button[aria-label="Next"]')
          expect(await page.$eval("#ig-highlights ul",el => el.scrollLeft)).toBeGreaterThan(0)
          await page.waitForSelector('button[aria-label="Previous"]',{visible:true})
          await page.click('button[aria-label="Previous"]')
          expect(await page.$eval("#ig-highlights ul",el => el.scrollLeft)).toBe(0)
          await page.focus('#ig-highlights a[aria-label="View Recent highlight"]')
          const highlight = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"))
          await page.keyboard.press("End")
          expect(await highlight()).toBe("View Films highlight")
          await page.keyboard.press("ArrowRight")
          expect(await highlight()).toBe("View Films highlight")
          await page.keyboard.press("Home")
          expect(await highlight()).toBe("View Recent highlight")
          await page.keyboard.press("ArrowRight")
          await page.keyboard.press("Space")
          expect(await page.$eval("dialog[open] img",el => el.getAttribute("alt"))).toBe("Orbit")
          await page.keyboard.press("Escape")
          expect(await highlight()).toBe("View Orbit highlight")
          expect(await page.$('._acup a[role=link] svg[aria-label=Instagram]')).toBeTruthy()
          expect(await page.$('header.xrvj5dj h2')).toBeTruthy()
          expect(await page.$('header.xrvj5dj svg[aria-label=Verified]')).toBeTruthy()
          for (const region of ["followers","following"]) {
            const count = region === "followers" ? "384 followers" : "78 following"
            const link = await page.$(`::-p-aria([role="link"][name="${count}"])`)
            expect(link).toBeTruthy()
            await link!.press("Enter")
            const scope = "dialog#" + region + "[open]"
            expect(await page.$(scope)).toBeTruthy()
            const field = page.locator(scope + " input[type=search]")
            await field.fill("not-a-demo-account")
            expect(await page.$(scope + " [role=status]:not([hidden])")).toBeTruthy()
            await field.fill("alex_morgan")
            expect(await page.$$eval(scope + " li:not([hidden]) button",els => els.map(el => el.textContent))).toEqual(["Alex Morgan"])
            await page.keyboard.press("Escape")
            expect(await link!.evaluate(el => document.activeElement === el)).toBe(true)
          }
          for (const region of ["threads","about","links"]) {
            await page.focus('[data-ig-open="' + region + '"]')
            await page.keyboard.press("Enter")
            expect(await page.$("dialog#" + region + "[open]")).toBeTruthy()
            await page.click("dialog[open] .ig-close")
          }
          await page.click(".ig-portrait a")
          expect(await page.$eval("dialog[open] img",el => el.getAttribute("alt"))).toBe(row.author)
          expect(await page.$("dialog[open] .ig-skip:not([hidden])")).toBeNull()
          await page.keyboard.press("Escape")
          await page.click('#ig-highlights a[aria-label="View Recent highlight"]')
          await page.keyboard.press("ArrowRight")
          expect(await page.$eval("dialog[open] img",el => el.getAttribute("alt"))).toBe("Orbit")
          await page.click('dialog[open] [aria-label="Previous photo"]')
          expect(await page.$eval("dialog[open] img",el => el.getAttribute("alt"))).toBe("Recent")
          await page.keyboard.press("Escape")
          await page.click("#tab-0")
          expect(await page.$('.ig-album a svg[aria-label=Carousel]')).toBeTruthy()
          expect(await page.$$('.ig-album a svg[aria-label=Clip]')).toHaveLength(2)
          const portrait = '.ig-portrait ::-p-aria([role="link"][name="' + row.author + '"])'
          const story = '.ig-portrait ::-p-aria([role="button"][name="View profile story"])'
          const badge = '.ig-bio ::-p-aria([role="link"][name="maya_chen"])'
          const desktopPortrait = profile + ' > header > section.ig-portrait > div > div > a[role=link][data-photo=portrait][href="#photo"][tabindex="0"]'
          const phonePortrait = profile + ' > header > section.ig-portrait > div.x6s0dn4.x78zum5.xdt5ytf.x1iyjqo2.x2lah0s.xl56j7k.x1n2onr6 > div[role=button][aria-label="View profile story"][data-photo=portrait][tabindex="0"]'
          await page.focus(portrait)
          expect(await page.$(desktopPortrait + ":focus > img")).toBeTruthy()
          await page.setViewport({width:390,height:844})
          await page.waitForSelector(phonePortrait + ":focus")
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
          await page.evaluate(() => window.scrollTo(0,0))
          const top = await page.evaluate(() => document.body.getBoundingClientRect().top + parseFloat(getComputedStyle(document.body).paddingTop))
          expect(top).toBe(40)
          expect(await page.$eval("header.bar",el => [el.getBoundingClientRect().top,el.getBoundingClientRect().height,el.textContent?.includes("Local simulation")])).toEqual([0,40,true])
          const place = async (selector: string) => {
            const control = await page.$(selector)
            if (!control) throw new Error("Missing Instagram mobile control " + selector)
            return control.evaluate((el,offset) => {
              const {x,y,width,height} = el.getBoundingClientRect()
              const hit = el.contains(document.elementFromPoint(x + width / 2,y + height / 2))
              return [...[x,y - offset,width,height].map(value => Math.round(value * 4) / 4),hit]
            },top)
          }
          expect(await place('::-p-aria([role="link"][name="Instagram"])')).toEqual([20,13,103,34,true])
          expect(await page.$eval('::-p-aria([role="link"][name="Instagram"])',el => [
            el.matches('._acup > div > a.x1i10hfl._a6hd[role=link][tabindex="0"]'),el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("href")
          ])).toEqual([true,bindings.get("search"),"search","/sites/instagram/search?q=&run=" + run])
          expect(await place(story)).toEqual([15.5,76,77,77,true])
          expect(await page.$eval(story,(el,path) => [
            el.matches(path + ".x1i10hfl.xjbqb8w.xjqpnuy.x1fmog5m.x6s0dn4.xamitd3.x1lliihq.xl56j7k.x1n2onr6"),
            el.querySelector("img")?.alt,el.querySelector("a,button,[tabindex]") === null
          ],phonePortrait)).toEqual([true,row.author,true])
          expect(await page.$$(".ig-portrait [data-photo]")).toHaveLength(1)
          expect(await page.$(portrait)).toBeNull()
          const verified = await place("header.xrvj5dj svg[aria-label=Verified]")
          const [menuX,...menu] = await place('::-p-aria([role="button"][name="Options"])')
          expect(menu).toEqual([76.5,48,48,true])
          expect(Number(menuX)).toBeCloseTo(191.40625,0)
          expect(Number(menuX)).toBeCloseTo(Number(verified[0]) + Number(verified[2]) + 4,0)
          expect(await page.$eval(badge,el => el.matches('.ig-bio > div > div > div > a.x1i10hfl.x1bjonze[data-ig-open=threads][href="#threads"][tabindex="0"]'))).toBe(true)
          expect(await place(badge)).toEqual([16,201,59.5,26,true])
          expect(await place('button[data-ig-open="links"]')).toEqual([16,251,358,22,true])
          for (const [count,region,center,left,size] of [["384 followers","followers",97.5,64.96875,64.84375],["78 following","following",292.5,260.03125,64.75]] as const) {
            const selector = `::-p-aria([role="link"][name="${count}"])`
            const [x,y,width,height,hit] = await place(selector)
            expect([y,height,hit]).toEqual([416,40,true])
            expect(Number(x)).toBeCloseTo(left,0)
            expect(Number(width)).toBeCloseTo(size,0)
            expect(Number(x) + Number(width) / 2).toBeCloseTo(center,0)
            expect(await page.$eval(selector,el => [
              el.matches('header > section > ul > li > div > a.x1i10hfl.x5n08af.x9n4tj2._a6hd[tabindex="0"]'),el.getAttribute("data-ig-open"),el.getAttribute("href")
            ])).toEqual([true,region,"#" + region])
          }
          const look = async (selector: string) => {
            const control = await page.$(selector)
            if (!control) throw new Error("Missing Instagram mobile control " + selector)
            return control.evaluate(el => {
              const style = getComputedStyle(el)
              return [style.display,style.fontSize,style.fontWeight,style.lineHeight,style.color,style.backgroundColor,style.borderRadius]
            })
          }
          const clear = "rgba(0, 0, 0, 0)"
          expect(await look('::-p-aria([role="link"][name="Instagram"])')).toEqual(["block","14px","400","18px","rgb(112, 141, 255)",clear,"0px"])
          expect(await look(story)).toEqual(["block","14px","400","18px","rgb(245, 245, 245)",clear,"0px"])
          expect(await look('::-p-aria([role="button"][name="Options"])')).toEqual(["flex","14px","400","18px","rgb(245, 245, 245)",clear,"0px"])
          for (const count of ["384 followers","78 following"])
            expect(await look(`::-p-aria([role="link"][name="${count}"])`)).toEqual(["inline","14px","400","18px","rgb(245, 245, 245)",clear,"0px"])
          expect(await look('[data-ig-open="threads"]')).toEqual(["flex","14px","400","18px","rgb(112, 141, 255)","rgb(54, 54, 54)","100px"])
          expect(await look('button[data-ig-open="links"]')).toEqual(["block","14px","600","18px","rgb(112, 141, 255)",clear,"0px"])
          expect(await page.$eval('[data-ig-open="threads"]',el => el.getBoundingClientRect().width)).toBeLessThan(120)
          expect(await place('::-p-aria([role="link"][name="View Recent highlight"])')).toEqual([3.75,299,65,80,true])
          const films = '::-p-aria([role="link"][name="View Films highlight"])'
          await page.$eval(films,el => el.scrollIntoView({block:"nearest",inline:"end"}))
          expect((await place(films)).at(-1)).toBe(true)
          await page.click(films)
          expect(await page.$eval("dialog[open] img",el => el.getAttribute("alt"))).toBe("Films")
          await page.keyboard.press("Escape")
          for (const name of ["Follow","Message"]) {
            const [,y,,height,hit] = await place(`.ig-profile .profile-actions ::-p-aria([role="button"][name="${name}"])`)
            expect([y,height,hit]).toEqual([124,28,true])
          }
          const reachable = ['::-p-aria([role="link"][name="Instagram"])',story,'::-p-aria([role="button"][name="Options"])',
            '::-p-aria([role="link"][name="384 followers"])','::-p-aria([role="link"][name="78 following"])',badge,'[data-ig-open="about"]','button[data-ig-open="links"]',
            '.ig-profile .profile-actions ::-p-aria([role="button"][name="Follow"])','.ig-profile .profile-actions ::-p-aria([role="button"][name="Message"])']
          for (const width of [320,390]) {
            await page.setViewport({width,height:844})
            await page.evaluate(() => window.scrollTo(0,0))
            expect(await page.evaluate(() => document.documentElement.scrollWidth),"instagram phone profile at " + width).toBe(width)
            for (const selector of reachable) {
              const control = await page.$(selector)
              if (!control) throw new Error("Missing Instagram mobile control " + selector)
              expect(await control.evaluate(el => {
                el.scrollIntoView({block:"center",inline:"nearest"})
                const {x,y,width,height} = el.getBoundingClientRect()
                return el.contains(document.elementFromPoint(x + width / 2,y + height / 2)) && x >= 0 && x + width <= innerWidth && height >= 17
              }),selector + " at " + width).toBe(true)
            }
          }
          await page.evaluate(() => window.scrollTo(0,0))
          const options = await page.$('::-p-aria([role="button"][name="Options"])')
          expect(await options!.evaluate(el => el.matches('.profile-menu > div.x1i10hfl.x14snt5h[aria-controls="profile-options"][tabindex="0"]'))).toBe(true)
          await options!.click()
          expect(await options!.evaluate(el => [el.getAttribute("aria-expanded"),document.getElementById("profile-options")!.hidden])).toEqual(["true",false])
          await page.keyboard.press("Escape")
          expect(await options!.evaluate(el => [el.getAttribute("aria-expanded"),document.activeElement === el])).toEqual(["false",true])
          const viewer = "dialog.ig-viewer[open]"
          await page.keyboard.down("Shift")
          await page.keyboard.press("Tab")
          await page.keyboard.up("Shift")
          expect(await page.$eval(story,el => document.activeElement === el)).toBe(true)
          await page.keyboard.down("Space")
          expect(await page.$("dialog[open]")).toBeNull()
          await page.keyboard.up("Space")
          expect(await page.$eval(viewer + " .ig-stage img",el => [el.getAttribute("alt"),el.getAttribute("src")]))
            .toEqual([row.author,await page.$eval(phonePortrait + " img",el => el.getAttribute("src"))])
          expect(await page.$(viewer + " .ig-skip:not([hidden])")).toBeNull()
          await page.keyboard.press("Escape")
          expect(await page.$(phonePortrait + ":focus")).toBeTruthy()
          await page.keyboard.press("Enter")
          expect(await page.$eval(viewer + " [aria-live]",el => el.textContent)).toBe(row.author)
          await page.setViewport({width:768,height:844})
          await page.waitForSelector(desktopPortrait)
          expect(await page.$(story)).toBeNull()
          expect(await page.$eval(".ig-profile h2",el => el.textContent)).toBe("maya_chen")
          await page.keyboard.press("Escape")
          await page.waitForSelector(desktopPortrait + ":focus")
          await page.keyboard.press("Enter")
          expect(await page.$eval(viewer + " [aria-live]",el => el.textContent)).toBe(row.author)
          await page.keyboard.press("Escape")
          await page.setViewport({width:390,height:844})
          await page.waitForSelector(phonePortrait + ":focus")
          await page.click(story)
          expect(await page.$eval(viewer + " [aria-live]",el => el.textContent)).toBe(row.author)
          await page.click(viewer + " .ig-close")
          expect(await page.$(phonePortrait + ":focus")).toBeTruthy()
          for (const [selector,region] of [[badge,"threads"],['::-p-aria([role="link"][name="384 followers"])',"followers"],['::-p-aria([role="link"][name="78 following"])',"following"]]) {
            await page.focus(selector)
            await page.keyboard.press("Enter")
            expect(await page.$("dialog#" + region + "[open]")).toBeTruthy()
            await page.keyboard.press("Escape")
            expect(await page.$eval(selector,el => document.activeElement === el)).toBe(true)
          }
          expect(await state()).toEqual(original)
          await page.click(".ig-album a")
          expect(await page.$eval(viewer + " [aria-live]",el => el.textContent)).toBe(row.title)
          await page.click(viewer + ' [aria-label="Next photo"]')
          await page.$eval("dialog[open] video",el => (el as HTMLVideoElement).play())
          await page.waitForFunction(() => (document.querySelector("dialog[open] video") as HTMLVideoElement).currentTime > 0)
          expect(await page.$eval("dialog[open] video",el => (el as HTMLVideoElement).currentSrc)).toBe(server.origin + "/media/sky.webm")
          expect(await page.$(viewer + " .ig-primary[hidden]")).toBeTruthy()
          await page.keyboard.press("Escape")
          expect(await page.$(".ig-viewer video[src]")).toBeNull()
          expect(await page.$eval(".ig-album a[data-clip]",link => {
            const clip = link as HTMLAnchorElement
            clip.click()
            const viewer = document.querySelector<HTMLDialogElement>("dialog.ig-viewer[open]")!
            viewer.querySelector<HTMLButtonElement>(".ig-close")!.click()
            const cleared = !viewer.open && !viewer.querySelector("video[src]")
            clip.click()
            return cleared && viewer.open
          })).toBe(true)
          expect(await page.$eval(viewer + " video[src]",v => (v as HTMLVideoElement).src)).toBe(server.origin + "/media/sky.webm")
          await page.click(viewer + " .ig-close")
          expect(await page.$(".ig-viewer video[src]")).toBeNull()
          await page.setViewport({width:1280,height:850})
        }
        if (id === "facebook") {
          expect(await body()).toContain("About " + row.author)
          expect(await page.$$eval('div[role=tablist][data-visualcompletion=ignore-dynamic] > div > div > a[role=tab] > div > span[dir=auto]',els => els.map(el => el.textContent))).toEqual(["Posts","About","Photos"])
          expect(await page.$('[aria-label="Profile settings see more options"] > div[role=none] > div > div[role=none] > svg')).toBeTruthy()
          await page.keyboard.press("End")
          expect(await page.$eval('[role=tab][aria-selected=true]',el => el.textContent)).toBe("Photos")
        }
        if (id !== "linkedin") {
          const photo = id === "instagram" ? '#ig-highlights a[aria-label="View Recent highlight"]' : "#panel-2 .fb-album a"
          await page.click(photo)
          expect(await page.$eval("dialog[open] img",el => el.getAttribute("src"))).toBe(await page.$eval(photo + " img",el => el.getAttribute("src")))
          if (id === "facebook") expect(await page.$eval(".fb-id a[data-photo]",el => el.getAttribute("aria-expanded"))).toBe("false")
          await page.keyboard.press("Escape")
          expect(await page.$("dialog[open]")).toBeNull()
        }
        await page.click("#tab-0")
        expect(await page.$eval("#panel-0",el => el.hasAttribute("hidden"))).toBe(false)
        expect(await state()).toEqual(original)
        if (id === "facebook") {
          const desktop = page.viewport()
          const cover = '::-p-aria([role="link"][name="View profile cover photo"])'
          const portrait = `.fb-id ::-p-aria([role="link"][name="${row.author}"])`
          const heading = `.fb-id ::-p-aria([role="heading"][name="${row.author}"])`
          const tab = (name:string) => `::-p-aria([role="tab"][name="${name}"])`
          const settings = `::-p-aria([role="button"][name="${menu}"])`
          const latest = facebookMenuItem("Open latest post")
          const inbox = facebookMenuItem("Go to inbox")
          const focused = (selector:string) => page.$eval(selector,el => el === document.activeElement)
          const menuState = () => page.$eval(settings,el => [
            el.getAttribute("aria-expanded"),document.getElementById("profile-options")!.hidden,el === document.activeElement
          ])
          const portraitExpanded = () => page.$eval(".fb-id a[data-photo]",el => el.getAttribute("aria-expanded"))
          const portraitClosed = async () => {
            await page.waitForSelector('.fb-id a[data-photo][aria-expanded=false]:focus')
            expect(await focused(portrait)).toBe(true)
            expect(await page.$("dialog[open]")).toBeNull()
          }
          const field = 'header form[role=search] input[aria-label="Search"][name=q]'
          const typography = (selector:string) => page.$eval(selector,el => {
            const {fontSize,fontWeight,lineHeight} = getComputedStyle(el)
            return [fontSize,fontWeight,lineHeight]
          })
          const box = (selector:string) => page.$eval(selector,(el,name) => {
            const {x,y,width,height} = el.getBoundingClientRect()
            if (!el.contains(document.elementFromPoint(x + width/2,y + height/2))) throw new Error("Obscured " + name)
            return [x,y,width,height].map(Math.round)
          },selector)
          const checkProfileMenu = async () => {
            expect(await page.$eval(settings,el => [el.localName,el.getAttribute("aria-haspopup"),el.getAttribute("aria-controls"),el.getAttribute("aria-expanded")]))
              .toEqual(["div","menu","profile-options","false"])
            expect(await page.$$eval("#profile-options[role=menu][hidden] [role=menuitem]",items => items.map(el => el.textContent)))
              .toEqual(["Open latest post","Go to inbox"])
            await page.focus(settings)
            await page.keyboard.press("ArrowDown")
            expect(await menuState()).toEqual(["true",false,false])
            expect(await page.$eval(`::-p-aria([role="menu"][name="${menu}"])`,el => el.id)).toBe("profile-options")
            expect(await focused(latest)).toBe(true)
            for (const [selector,action] of [[latest,"selectItem"],[inbox,"messages"]]) {
              await box(selector)
              expect(await page.$eval(selector,el => [
                el.matches('button[type=submit][tabindex="-1"]'),el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")
              ])).toEqual([true,bindings.get(action),action,action])
            }
            for (const [key,target] of [["ArrowDown",inbox],["ArrowDown",latest],["ArrowUp",inbox],["Home",latest],["End",inbox]] as const) {
              await page.keyboard.press(key)
              expect(await focused(target),key + " to " + target).toBe(true)
            }
            await page.keyboard.press("Escape")
            expect(await menuState()).toEqual(["false",true,true])
            await page.keyboard.press("ArrowUp")
            expect(await focused(inbox)).toBe(true)
            await page.keyboard.press("Tab")
            expect(await menuState()).toEqual(["false",true,false])
            expect(await focused('a.profile-skip[href="#fb-posts"]')).toBe(true)
          }
          try {
            for (const width of [768,970,1152,1440]) {
              await page.setViewport({width,height:900})
              await page.evaluate(() => scrollTo(0,0))
              await checkProfileMenu()
              expect(await portraitExpanded()).toBe("false")
              await page.focus(portrait)
              await page.keyboard.press("Enter")
              expect(await page.$eval('::-p-aria([role="dialog"][name="Photo viewer"])',el => el.id)).toBe("photo")
              expect(await page.$eval('dialog[open] img',el => el.getAttribute("alt"))).toBe(row.author)
              expect(await portraitExpanded()).toBe("true")
              await page.keyboard.press("Escape")
              await portraitClosed()
              expect(await state()).toEqual(original)
            }
            await page.goto("about:blank")
            for (const [width,coverHeight,portraitTop] of [[320,119,157],[390,144,170]]) {
              await page.setViewport({width,height:844,hasTouch:true})
              await page.goto(root)
              await page.evaluate(() => scrollTo(0,0))
              expect(await page.$eval(".bar strong",el => el.innerText)).toBe("Local simulation")
              expect(await box(".bar")).toEqual([0,0,width,40])
              expect(await box(".viewing-profile > header")).toEqual([0,40,width,56])
              expect((await box(field))[2]).toBeGreaterThanOrEqual(100)
              for (const [label,action] of [["Home","search"],["Messages","messages"]]) {
                const button = `nav[aria-label="Workspace"] ::-p-aria([role="button"][name="${label}"])`
                await box(button)
                expect(await page.$eval(button,el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
                  .toEqual([bindings.get(action),action,action])
              }
              expect(await box(cover)).toEqual([0,96,width,coverHeight])
              expect(await box(portrait)).toEqual([(width-168)/2,portraitTop,168,168])
              expect(await box(heading)).toEqual([32,portraitTop+170,width-64,38])
              expect(await typography(heading)).toEqual(["32px","700","38px"])
              expect(await page.$eval(heading,el => {
                const chain: string[] = []
                for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) chain.push(node.localName)
                return [el.localName,el.className,chain]
              })).toEqual(["h1","html-h1 xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1vvkbs x1heor9g x1qlqyl8 x1pd3egz x1a2a7pz",["span",...Array<string>(23).fill("div")]])
              expect(await page.$eval(heading,el => [el.parentElement!.getBoundingClientRect().width,getComputedStyle(el.parentElement!).display])).toEqual([width-32,"block"])
              const observedClass = new Map<string,string>([
                [cover,"x1i10hfl xjbqb8w x1ejq31n x18oe1m7 x1sy0etr xstzfhl x972fbf x10w94by x1qhh985 x14e42zd x9f619 x1ypdohk x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x16tdsg8 x1hl2dhg xggy1nq x1fmog5m xu25z0z x140muxe xo1y3bh x1n2onr6 x87ps6o x1lku1pv x1a2a7pz x1lliihq"],
                [portrait,"x1i10hfl x1qjc9v5 xjbqb8w xjqpnuy xc5r6h4 xqeqjp1 x1phubyo x13fuv20 x18b5jzi x1q0q8m5 x1t7ytsu x972fbf x10w94by x1qhh985 x14e42zd x9f619 x1ypdohk xdl72j9 x2lah0s x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak x2lwn1j xeuugli xexx8yu xyri2b x18d9i69 x1c1uobl x1n2onr6 x16tdsg8 x1hl2dhg xggy1nq x1ja2u2z x1t137rt x1fmog5m xu25z0z x140muxe xo1y3bh x1q0g3np x87ps6o x1lku1pv x1a2a7pz xzsf02u x1rg5ohu"],
                [settings,"x1i10hfl xjbqb8w x1ejq31n x18oe1m7 x1sy0etr xstzfhl x972fbf x10w94by x1qhh985 x14e42zd x1ypdohk x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x16tdsg8 x1hl2dhg xggy1nq x1fmog5m xu25z0z x140muxe xo1y3bh x87ps6o x1lku1pv x1a2a7pz x9f619 x3nfvp2 xdt5ytf xl56j7k x1n2onr6 xh8yej3"],
                ...["Posts","About","Photos"].map(name => [tab(name),"x1i10hfl x3ct3a4 xggy1nq x1fmog5m xu25z0z x140muxe xo1y3bh x87ps6o x1lku1pv x1a2a7pz xjyslct xjbqb8w x18o3ruo x13fuv20 x18b5jzi x1q0q8m5 x1t7ytsu x972fbf x10w94by x1qhh985 x14e42zd x9f619 x1heor9g x1ypdohk xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1n2onr6 x16tdsg8 x1hl2dhg x1vjfegm x3nfvp2 xj87blo x1itg65n x16dsc37"] as const),
              ])
              for (const [selector,className] of observedClass) expect(await page.$eval(selector,el => [el.className,el.getAttribute("tabindex")])).toEqual([className,"0"])
              expect(await page.$eval(portrait,el => [el.localName,el.getAttribute("href"),el.getAttribute("aria-controls"),el.getAttribute("aria-expanded")]))
                .toEqual(["a","#photo","photo","false"])
              for (const selector of [cover,portrait,settings]) expect(await typography(selector)).toEqual(["12px","400","16.08px"])
              const [,actionsTop,,actionsHeight] = await box("#profile-actions")
              for (const [index,[name,action,quint]] of [["Add friend","friend","participate"],["Message","compose","compose"],["Follow","follow","participate"]].entries()) {
                const button = `#profile-actions ::-p-aria([role="button"][name="${name}"])`
                expect(await box(button)).toEqual([16,actionsTop+index*48,width-32,40])
                expect(await page.$eval(button,el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
                  .toEqual([bindings.get(quint),quint,action])
              }
              const [posts,about,photos] = await Promise.all(["Posts","About","Photos"].map(name => box(tab(name))))
              if (width === 390) expect(await box('::-p-aria([role="tablist"][name="Profile"])')).toEqual([16,570,310,60])
              expect(posts.slice(0,2)).toEqual([16,actionsTop+actionsHeight+17])
              expect([posts[3],about[3],photos[3]]).toEqual([60,60,60])
              expect([about[1],photos[1]]).toEqual([posts[1],posts[1]])
              expect(Math.abs(about[0]-posts[0]-posts[2])).toBeLessThanOrEqual(1)
              expect(Math.abs(photos[0]-about[0]-about[2])).toBeLessThanOrEqual(1)
              expect(photos[0]+photos[2]).toBeLessThanOrEqual(width-64)
              expect(await box(settings)).toEqual([width-64,posts[1]+12,48,36])
              expect(await page.$$eval('.fb-sections [role=tab] span',labels => labels.map(label =>
                label.getBoundingClientRect().left - label.closest('[role=tab]')!.getBoundingClientRect().left
              ))).toEqual(Array(3).fill(width === 390 ? 16 : 10))
              await checkProfileMenu()
              for (const [link,alt] of [[cover,"Cover photo"],[portrait,row.author]]) {
                await page.tap(link)
                expect(await page.$eval('dialog[open] img',el => el.getAttribute("alt"))).toBe(alt)
                expect(await portraitExpanded()).toBe(String(link === portrait))
                await page.tap('dialog[open] ::-p-aria([role="button"][name="Close"])')
                expect(await page.$("dialog[open]")).toBeNull()
                if (link === portrait) await portraitClosed()
              }
              await page.tap(settings)
              expect(await menuState()).toEqual(["true",false,false])
              expect(await focused(latest)).toBe(true)
              for (const [name,panel] of [["About","panel-1"],["Photos","panel-2"],["Posts","panel-0"]]) {
                expect(await typography(tab(name))).toEqual(["12px","400","0px"])
                await page.tap(tab(name))
                expect(await menuState()).toEqual(["false",true,false])
                expect(await page.$eval(tab(name),el => [el.getAttribute("aria-selected"),el.getAttribute("aria-controls")])).toEqual(["true",panel])
                expect(await page.$eval('.fb-profile [role=tabpanel]:not([hidden])',el => el.id)).toBe(panel)
              }
              expect(await state()).toEqual(original)
            }
            for (const [link,alt] of [[cover,"Cover photo"],[portrait,row.author]]) {
              await page.click(link)
              expect(await page.$eval('dialog[open] img',el => el.getAttribute("alt"))).toBe(alt)
              expect(await portraitExpanded()).toBe(String(link === portrait))
              await page.keyboard.press("Escape")
              if (link === portrait) await portraitClosed()
            }
            await page.click(tab("About"))
            expect(await page.$eval("#panel-1:not([hidden]) h2",el => el.innerText)).toBe("About " + row.author)
            await page.click(tab("Photos"))
            expect(await page.$$("#panel-2:not([hidden]) .fb-album a")).toHaveLength(3)
            await page.click(tab("Posts"))
            expect(await page.$("#panel-0:not([hidden]) #fb-posts [role=article]")).toBeTruthy()
            expect(await state()).toEqual(original)
            await page.click(settings)
            expect(await step("Open latest post","selectItem")).toMatchObject({view:"item",selected:row.id})
            await step(row.author,"profile")
            expect(await home()).toMatchObject({view:"home",query:""})
            await open(row)
            await step(row.author,"profile")
            await page.focus(settings)
            await page.keyboard.press("Space")
            expect(await focused(latest)).toBe(true)
            await page.keyboard.press("ArrowDown")
            expect(await focused(inbox)).toBe(true)
            const [messages] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("Enter")])
            expect(messages?.status()).toBe(200)
            const mailbox = await state()
            expect(mailbox).toMatchObject({view:"messages",selected:"",history:original.history})
            expect(await page.$(`::-p-aria([role="button"][name="${mailbox.messages[0].title}"])`)).toBeTruthy()
            await home()
            await open(row)
            await step(row.author,"profile")
            await page.click(field)
            expect(await page.$eval(field,el => document.activeElement === el)).toBe(true)
            expect((await search(term)).results[0].id).toBe(row.id)
            await open(row)
            expect(await step(row.author,"profile")).toMatchObject({view:"profile",selected:row.id,history:original.history})
            await page.tap(settings)
            expect(await page.$eval(settings,el => el.getAttribute("aria-expanded"))).toBe("true")
            expect(await focused(latest)).toBe(true)
            expect(await page.$eval(latest,el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
              .toEqual([bindings.get("selectItem"),"selectItem","selectItem"])
            const [opened] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.tap(latest)])
            expect(opened?.status()).toBe(200)
            expect(await body()).toContain(row.title)
            expect(await state()).toMatchObject({view:"item",selected:row.id,history:original.history})
            expect(await step(row.author,"profile")).toMatchObject({view:"profile",selected:row.id,history:original.history})
          } finally {
            await page.goto("about:blank")
            await page.setViewport(desktop)
            await page.goto(root)
          }
        }
      }
      if (id === "instagram") {
        // spec/index.md, "Story: Participate on a site"
        await page.click(".ig-album a")
        expect((await step("Like","like")).history.at(-1)?.target).toBe(row.id)
        expect(await page.$('dialog[open] [aria-label=Unlike][aria-pressed=true]')).toBeTruthy()
        await step("Unlike","unlike")
        await page.locator('dialog[open] textarea[aria-label="Add a comment"]').fill("Lovely sunrise!")
        expect((await step("Comment","comment")).history.at(-1)?.text).toBe("Lovely sunrise!")
        expect(await page.$eval("dialog[open] .comment",el => el.textContent)).toContain("Lovely sunrise!")
        expect((await step("View post","selectItem")).selected).toBe(row.id)
        expect(await body()).toContain("Lovely sunrise!")
        // spec/index.md, "Story: Find and select"
        await step(row.author,"profile")
        await page.click('[data-ig-open="followers"]')
        await step("Alex Morgan","profile")
        expect(await page.$eval(".ig-profile h2",el => el.textContent)).toBe("alex_morgan")
        const homeLink = await page.$('::-p-aria([role="link"][name="Instagram"])')
        expect(await homeLink!.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint")]))
          .toEqual(['spec/index.md, "Story: Find and select"',"search"])
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),homeLink!.click()])
        expect((await state()).view).toBe("home")
        await page.setViewport({width:390,height:844,hasTouch:true})
        await page.goto(root)
        await open(row)
        await step(row.author,"profile")
        const story = '.ig-portrait ::-p-aria([role="button"][name="View profile story"])'
        expect(await page.$eval(story,el => el.getAttribute("data-photo"))).toBe("portrait")
        await page.tap(story)
        expect(await page.$eval("dialog.ig-viewer[open] .ig-stage img",el => el.getAttribute("alt"))).toBe(row.author)
        await page.tap('dialog.ig-viewer[open] ::-p-aria([role="button"][name="Close"])')
        expect(await page.$("dialog[open]")).toBeNull()
        expect(await page.$eval(story,el => document.activeElement === el)).toBe(true)
        const tabs = await page.$$eval('._acum nav[aria-label=Workspace] button,._acum form:not(.search) button',controls => controls.map(el => {
          const {x,y,width,height} = el.getBoundingClientRect()
          return [el.getAttribute("aria-label"),Math.round(y + height / 2),el.contains(document.elementFromPoint(x + width / 2,y + height / 2))]
        }))
        expect(tabs).toEqual(["Home","Messages","Compose","Sign out","Reset run","Create"].map(name => [name,820,true]))
        expect((await home()).view).toBe("home")
        await page.setViewport({width:1280,height:850})
        await open(row)
        await step(row.author,"profile")
      }
      if (id === "x" || id === "instagram" || id === "tiktok" || id === "linkedin") {
        if (id === "linkedin") await page.setViewport({width:1440,height:900})
        if (id === "x") expect(await page.$('button[role=button][data-testid=sendDMFromProfile]')).toBeTruthy()
        expect((await step("Message","compose")).view).toBe("compose")
        expect(await page.$eval('[name=item]',el => (el as HTMLSelectElement).value)).toBe(row.author)
        await home()
        await open(row)
        await step(row.author,"profile")
      }
      if (id === "youtube" || id === "tiktok") {
        await page.focus('[role=tab][data-filter=all]')
        await page.keyboard.press("ArrowRight")
        if (id === "tiktok") {
          expect(await page.$eval('[role=tab][aria-selected=true]',el => el.textContent)).toBe("Reposts")
          const shared = await page.$('[data-tt-repost]:not([hidden]) ::-p-aria([role="button"][name="A passing eclipse"])')
          expect(await shared?.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint")]))
            .toEqual([bindings.get("selectItem"),"selectItem"])
          expect(await page.$eval("[data-filter-empty]",el => el.hasAttribute("hidden"))).toBe(true)
          await page.keyboard.press("ArrowRight")
        }
        expect(await page.$eval('[role=tab][aria-selected=true]',el => el.textContent)).toBe("Liked")
        expect(await page.$eval("[data-filter-empty]",el => el.hasAttribute("hidden"))).toBe(false)
        await page.keyboard.press("ArrowLeft")
        if (id === "tiktok") {
          expect(await page.$eval('[role=tab][aria-selected=true]',el => el.textContent)).toBe("Reposts")
          await page.keyboard.press("ArrowLeft")
        }
        expect(await page.$eval('[role=tab][aria-selected=true]',el => el.textContent)).toBe("Videos")
      }
      if (id === "tiktok") {
        const beforeControls = await state()
        const creator = 'body.tiktok > div#app > div.e1cqelin0 > div.e4ufjqt0[role=main] > div#main-content-others_homepage'
        expect(await page.$(creator + ' > div.e1m8gkva1 > div.tt-profile-header > div.tt-profile > div[data-e2e=user-avatar]')).toBeTruthy()
        expect(await page.$$eval(creator + " .e3lvid54 a",links => links.map(el => el.getAttribute("aria-label"))))
          .toEqual(["Education playlist, 1 post","Nature playlist, 1 post"])
        for (const tag of ["nav-search","message-button","followers-count","likes-count","follow-button"]) {
          expect(await page.$eval('[data-e2e="' + tag + '"]',el => el.parentElement?.localName)).toBe("div")
        }
        const order = () => page.$$eval('#explore-item-list [data-e2e=explore-item]',els => els.map(el => el.getAttribute("data-submit")))
        expect(await order()).toEqual(["clip-sky","clip-meteor"])
        await page.click('#user-post-sort-control button[aria-label=Oldest]')
        expect(await order()).toEqual(["clip-meteor","clip-sky"])
        await page.keyboard.press("ArrowLeft")
        expect(await page.$eval('#user-post-sort-control button[aria-pressed=true]',el => el.getAttribute("aria-label"))).toBe("Popular")
        await page.keyboard.press("Home")
        expect(await order()).toEqual(["clip-sky","clip-meteor"])
        expect(await page.$eval('[data-e2e=following-count]',el => el.textContent)).toBe("0")
        await page.click('button[data-e2e=show-suggested-accounts][aria-label="Suggested accounts"]')
        await page.waitForSelector('button[data-e2e=show-suggested-accounts][aria-expanded=true]')
        expect(await page.$$("#tt-show-suggested-accounts:popover-open button[data-quint=profile]")).toHaveLength(2)
        await page.keyboard.press("Escape")
        await page.waitForSelector('button[data-e2e=show-suggested-accounts][aria-expanded=false]')
        await page.click('button[data-e2e=share-btn][aria-label=Share]')
        await page.click('#tt-share-btn:popover-open [data-tt-select-link]')
        expect(await page.$eval('input[data-tt-link]',el => {
          const input = el as HTMLInputElement
          return [input.readOnly,input.value,input.selectionStart,input.selectionEnd]
        })).toEqual([true,root,0,root.length])
        await page.keyboard.press("Escape")
        expect(await state()).toEqual(beforeControls)
        await page.click('button[data-e2e=user-more][aria-label=Actions]')
        expect((await step("Save latest video","save")).history.at(-1)?.target).toBe("sky")
        await page.click('button[data-e2e=user-more][aria-label=Actions]')
        expect((await step("Unsave latest video","unsave")).history.at(-1)?.target).toBe("sky")
        const playlist = await page.$(creator + ' ::-p-aria([role="link"][name="Education playlist, 1 post"])')
        expect(await playlist?.evaluate(el => [el.getAttribute("href"),el.getAttribute("data-story"),el.getAttribute("data-quint")]))
          .toEqual(["#clip-sky",bindings.get("selectItem"),"selectItem"])
        const [opened] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),playlist!.press("Enter")])
        expect(opened?.status()).toBe(200)
        expect(await state()).toMatchObject({view:"item",selected:"sky"})
        expect(await page.$('.tt-main[role=main] > [data-e2e=browse-video]')).toBeTruthy()
        expect((await step(row.author,"profile")).view).toBe("profile")
      }
      if (supports("follow")) {
        if (id === "tiktok") expect(await page.$eval("[data-e2e=follow-button]",el => el.textContent)).toBe("Follow")
        expect((await step(id === "youtube" ? "Subscribe" : id === "tiktok" ? "Follow " + row.author : id === "x" ? "Follow @maya_chen" : "Follow","follow")).history.at(-1)?.target).toBe(row.author)
        if (id === "x") {
          await home()
          await page.click('[role=tab][aria-selected=false]')
          const shown = await page.$$eval('[role=tabpanel] article',rows => rows.filter(el => el.offsetWidth > 0).map(el => el.dataset.postId))
          expect(shown).toEqual([row.id,"star-party","polaris"])
          await step(row.author,"profile")
        }
        await step(id === "youtube" ? "Unsubscribe" : id === "tiktok" ? "Unfollow " + row.author : id === "x" ? "Unfollow @maya_chen" : "Unfollow","unfollow")
        if (id === "linkedin") {
          const desktop = page.viewport()
          const actionButton = (name:string) => `.ln-profile .profile-actions ::-p-aria([role="${name === "Follow" ? "link" : "button"}"][name="${name}"])`
          await page.setViewport({width:390,height:844,hasTouch:true})
          for (const [name,action,next,input] of [["Follow","follow","Unfollow","tap"],["Unfollow","unfollow","Follow","tap"],["Follow","follow","Unfollow","Enter"],["Unfollow","unfollow","Follow","Enter"],["Follow","follow","Unfollow","click"],["Unfollow","unfollow","Follow","click"]] as const) {
            if (action === "follow") expect(await linkedinLayout(390),"linkedin follow by " + input).toEqual(linkedinNarrow)
            const control = await page.$(actionButton(name))
            expect(await control!.evaluate(el => [el.tagName,el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
              .toEqual([action === "follow" ? "A" : "BUTTON",bindings.get("participate"),"participate",action])
            const before = page.url()
            const [navigation] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),input === "tap" ? control!.tap() : input === "Enter" ? control!.press("Enter") : control!.click()])
            expect(navigation?.status()).toBe(200)
            expect(navigation?.request().redirectChain().map(request => request.method())).toEqual(["POST"])
            expect(new URL(page.url()).origin).toBe(new URL(before).origin)
            expect(await page.$(actionButton(next))).toBeTruthy()
            expect((await state()).history.at(-1)).toMatchObject({kind:action,target:row.author})
          }
          await page.setViewport({width:1440,height:900})
          expect(await linkedinLayout(1440)).toEqual(linkedinWide)
          await page.setViewport({width:390,height:844})
          expect(await linkedinLayout(390)).toEqual(linkedinNarrow)
          await page.setViewport({width:1440,height:900})
          expect(await linkedinLayout(1440)).toEqual(linkedinWide)
          await page.setViewport(desktop)
        }
        if (id === "x") {
          await home()
          await page.click('[role=tab][aria-selected=false]')
          expect(await page.$$eval('[role=tabpanel] article',rows => rows.filter(el => el.offsetWidth > 0).map(el=>el.dataset.postId))).toEqual([])
          expect(await body()).toContain("No posts")
          await page.keyboard.press("ArrowLeft")
          expect(await page.$eval('[role=tab][aria-selected=true]',el=>el.textContent)).toBe("For you")
          await step(row.author,"profile")
        }
        if (id === "tiktok") {
          const following = await page.$('a[data-e2e=nav-following] > button[aria-label=Following]')
          expect(await following?.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get("search"),"search"])
          await Promise.all([page.waitForNavigation({waitUntil:"load"}),following!.click()])
          expect(await page.$eval("[data-filter=follow]",el => el.getAttribute("aria-pressed"))).toBe("true")
          expect(await page.$eval("[data-filter-empty]",el => el.hasAttribute("hidden"))).toBe(false)
          await page.click('a[data-e2e=nav-explore] > button[aria-label=Explore]')
          expect(await page.$$('[data-tt-index]:not([hidden])')).toHaveLength(6)
        }
      }
      if (supports("friend")) {
        await step(id === "linkedin" ? "Connect" : "Add friend","friend")
        expect(await body()).toContain("Request sent")
      }
      await home()
      if (id !== "gmail") await open(row)
    }
    if (supports("like")) {
      await step("Like","like")
      await step("Unlike","unlike")
    }
    if (supports("save")) {
      expect((await step(id === "x" ? "Bookmark" : "Save","save")).history.at(-1)?.target).toBe(row.id)
      if (id === "craigslist") {
        await home()
        await page.click(".cl-goto-favorites")
        expect(await page.$eval("#cl-saved:target h3",el => el.textContent)).toBe("Saved")
        const saved = await page.$('#cl-saved [data-quint="selectItem"]')
        expect(await saved!.evaluate(node => node.textContent)).toBe(row.title)
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),saved!.click()])
        expect((await state()).selected).toBe(row.id)
      }
      await step(id === "x" ? "Remove Bookmark" : "Unsave","unsave")
    }
    if (supports("play")) {
      if (id === "youtube") {
        const paused = "ytd-player > #container > #movie_player > .ytp-chrome-bottom .ytp-left-controls > button.ytp-play-button"
        expect(await page.$eval(paused,el => el.textContent)).toBe("Play")
        expect(await page.$eval(paused,el => (el as HTMLButtonElement).form?.id)).toBe("yt-operation")
        const subscription = 'ytd-subscribe-button-renderer > yt-smartimation > .ytSmartImationsContent > yt-button-shape#subscribe-button-shape > button'
        expect(await page.$eval(subscription,el => [(el as HTMLButtonElement).form?.id,el.querySelector('[role=text]')?.textContent])).toEqual(["yt-subscribe","Subscribe"])
        expect((await step("Subscribe to " + row.author,"follow")).history.at(-1)?.target).toBe(row.author)
        expect(await page.$eval("#owner-sub-count",el => el.textContent)).toBe("1 subscriber")
        const cancel = await page.$(subscription)
        expect(await cancel?.evaluate(el => [el.getAttribute("aria-label"),el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
          .toEqual(["Unsubscribe from " + row.author,bindings.get("participate"),"participate","unfollow"])
        const [unsubscribed] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),cancel!.press("Enter")])
        expect(unsubscribed?.status()).toBe(200)
        expect((await state()).history.at(-1)).toMatchObject({kind:"unfollow",target:row.author})
        expect(await page.$eval("#owner-sub-count",el => el.textContent)).toBe("No subscribers")
        const initial = await state()
        const slider = '.ytp-progress-bar[role=slider][aria-label="Seek slider"]'
        await page.click("ytd-watch-flexy #panels details summary")
        for (const [name,seconds] of [["0:00 Start","0"],["0:05 Middle","5"],["0:10 Final five seconds","10"]])
          expect(await page.$eval(`ytd-watch-flexy #panels ::-p-aria([role="button"][name="${name}"])`,el => el.getAttribute("data-seek"))).toBe(seconds)
        const chapter = await page.$('ytd-watch-flexy #panels ::-p-aria([role="button"][name="0:10 Final five seconds"])')
        expect(await chapter?.evaluate(el=>el.getAttribute("aria-controls"))).toBe("seek-slider")
        await chapter!.press("Enter")
        expect(await page.$eval(slider,el => [document.activeElement === el,el.getAttribute("aria-valuenow")])).toEqual([true,"10"])
        expect(await page.$eval("[data-seek-status]",el=>el.textContent)).toBe("Jumped to 0:10 Final five seconds")
        await page.keyboard.press("Home")
        await page.focus(slider)
        await page.keyboard.press("ArrowRight")
        expect(await page.$eval(slider,el => el.getAttribute("aria-valuetext"))).toBe("0:05 of 0:15")
        expect(await page.$eval(".ytp-unified-seek-text",el => el.textContent)).toBe("0:05")
        expect(await page.$eval(slider,el => el.querySelector(".ytp-play-progress")!.getBoundingClientRect().width / el.getBoundingClientRect().width)).toBeCloseTo(1 / 3,2)
        await page.keyboard.press("Home")
        await page.click('button.ytp-size-button[aria-label="Theater mode (t)"]')
        expect(await page.$("ytd-watch-flexy[theater]")).toBeTruthy()
        await page.keyboard.press("t")
        expect(await page.$("ytd-watch-flexy[theater]")).toBeNull()
        expect(await state()).toEqual(initial)
      }
      await step(id === "youtube" ? "Play (k)" : "Play","play")
      expect(await body()).toContain("Now playing")
      if (id === "tiktok") {
        expect(await page.$$eval('::-p-aria([role="status"])',nodes=>nodes.map(el=>el.textContent))).toEqual(["Now playing"])
        expect(await page.$eval('::-p-aria([role="log"][name="Notifications"])',el=>el.textContent)).toBe("No new notifications")
      }
      const element = id === "spotify" ? "audio" : "video"
      await page.waitForFunction(tag => {
        const el = document.querySelector<HTMLMediaElement>(tag)
        return el && el.readyState >= 2 && el.currentTime > 0 && !el.paused
      },{timeout:30000},element)
      const clip = await page.$eval(element,el => {
        const media = el as HTMLMediaElement
        return [media.currentSrc,media.duration] as const
      })
      expect(new URL(clip[0]).origin).toBe(server.origin)
      expect(clip[1]).toBeCloseTo(element === "audio" ? 8 : 15,1)
      if (element === "video") {
        const current = await state()
        if (id === "youtube") {
          const unmute = "#movie_player > button.ytp-unmute.ytp-popup.ytp-button"
          expect(await page.$eval(unmute,el => [el.hasAttribute("hidden"),el.getAttribute("aria-label")])).toEqual([false,"Unmute"])
          await page.click('button.ytp-volume-icon[aria-label="Unmute (m)"]')
          expect(await page.$eval("video",el => el.muted)).toBe(false)
          expect(await page.$eval(".ytp-volume-tooltip",el => el.textContent)).toBe("100%")
          expect(await page.$eval(unmute,el => el.hasAttribute("hidden"))).toBe(true)
          await page.keyboard.press("m")
          expect(await page.$eval("video",el => el.muted)).toBe(true)
          expect(await page.$eval(".ytp-volume-tooltip",el => el.textContent)).toBe("Muted")
          expect(await page.$eval(unmute,el => el.hasAttribute("hidden"))).toBe(false)
          await page.click(unmute)
          expect(await page.$eval("video",el => el.muted)).toBe(false)
          expect(await page.$eval(unmute,el => el.hasAttribute("hidden"))).toBe(true)
          await page.click('button.ytp-volume-icon[aria-label="Mute (m)"]')
          expect(await page.$eval("video",el => el.muted)).toBe(true)
          await page.click('button.ytp-settings-button[aria-label=Settings]')
          expect(await page.$eval(".ytp-settings-button",el => el.getAttribute("aria-expanded"))).toBe("true")
          expect(await page.$eval(".ytp-settings-menu",el => el.hasAttribute("hidden"))).toBe(false)
        }
        await page.select('select[aria-label="Playback speed"]',"0.5")
        expect(await page.$eval("video",el => el.playbackRate)).toBe(0.5)
        if (id === "youtube") {
          await page.keyboard.press("Escape")
          expect(await page.$eval(".ytp-settings-menu",el => el.hasAttribute("hidden"))).toBe(true)
          expect(await page.$eval(".ytp-settings-button",el => el.getAttribute("aria-expanded"))).toBe("false")
          expect(await page.$eval("#yt-speed",el => el.textContent)).toBe("Playback speed 0.5×")
        }
        await page.focus('input[aria-label=Seek]')
        await page.keyboard.press("Home")
        await page.waitForFunction(() => document.querySelector("video")!.currentTime < 4)
        await page.$eval('input[aria-label=Seek]',el => {
          const input = el as HTMLInputElement
          input.value = "6"
          input.dispatchEvent(new Event("input",{bubbles:true}))
        })
        await page.waitForFunction(() => document.querySelector("video")!.currentTime >= 6)
        if (id === "tiktok") {
          const clock = await page.$('::-p-aria([role="textbox"][name="Elapsed time"])')
          const sample = await clock!.evaluate(async el => {
            const input = el as HTMLInputElement
            const player = input.closest("#player")!
            const video = player.querySelector("video")!
            const start = Math.floor(video.currentTime)
            let changes = 0
            const observer = new MutationObserver(records => { changes += records.length })
            observer.observe(player,{subtree:true,childList:true,attributes:true,characterData:true})
            await new Promise<void>(resolve => {
              function tick() {
                if (Math.floor(video.currentTime) === start) return
                video.removeEventListener("timeupdate",tick)
                resolve()
              }
              video.addEventListener("timeupdate",tick)
            })
            changes += observer.takeRecords().length
            observer.disconnect()
            const pause = player.querySelector<HTMLButtonElement>('button[data-action="pause"]')!
            const box = pause.getBoundingClientRect()
            const hit = document.elementFromPoint(box.x + box.width / 2,box.y + box.height / 2)
            return {changes,clock:input.value,second:Math.floor(video.currentTime),readOnly:input.readOnly,
              outsideForm:!input.form,tab:input.tabIndex,visible:input.clientWidth > 0 && input.scrollWidth <= input.clientWidth,clickable:pause.contains(hit)}
          })
          expect(sample).toMatchObject({changes:0,clock:"0:" + String(sample.second).padStart(2,"0"),
            readOnly:true,outsideForm:true,tab:-1,visible:true,clickable:true})
        }
        if (id === "youtube") {
          const cc = '#movie_player .ytp-right-controls-left > button.ytp-subtitles-button[aria-label="Subtitles/closed captions (c)"]'
          await page.click(cc)
          expect(await page.$eval(cc,el => el.getAttribute("aria-pressed"))).toBe("true")
          await page.waitForFunction(text => document.querySelector("#ytp-caption-window-container:not([hidden]) > .ytp-caption-segment")?.textContent === text,{},row.body)
          await page.keyboard.press("c")
          expect(await page.$eval(cc,el => el.getAttribute("aria-pressed"))).toBe("false")
          expect(await page.$eval("#ytp-caption-window-container",el => [el.hasAttribute("hidden"),el.textContent])).toEqual([true,""])
        }
        expect(await state()).toEqual(current)
      }
      if (id === "youtube") expect(await page.$eval("button.ytp-play-button",el => el.textContent)).toBe("Pause")
      if (id === "youtube") {
        const stream = "#movie_player > .html5-video-container > video.video-stream.html5-main-video"
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click(stream)])
        expect((await state()).history.at(-1)?.kind).toBe("pause")
        expect(await page.$(stream)).toBeNull()
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("k")])
        expect((await state()).history.at(-1)?.kind).toBe("play")
        await page.waitForFunction(selector => (document.querySelector<HTMLVideoElement>(selector)?.readyState ?? 0) >= 2,{},stream)
      }
      await step(id === "youtube" ? "Pause (k)" : "Pause","pause")
      expect(await page.$(element)).toBeNull()
      if (id === "youtube") {
        expect(await page.$eval('.ytp-settings-menu select',el => (el as HTMLSelectElement).value)).toBe("0.5")
        await page.focus('textarea[name="text"]')
        await page.keyboard.type("k")
        expect(await page.$eval('textarea[name="text"]',el => (el as HTMLTextAreaElement).value)).toBe("k")
        expect(await page.$("video")).toBeNull()
        await page.$eval('textarea[name="text"]',el => (el as HTMLElement).blur())
        for (const kind of ["play","pause"]) {
          const [nav] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("k")])
          expect(nav?.status()).toBe(200)
          expect((await state()).history.at(-1)?.kind).toBe(kind)
          expect(await page.$("video") !== null).toBe(kind === "play")
        }
      }
    }
    if (supports("comment")) {
      if (id === "wikipedia") await page.click("#ca-talk a")
      await page.locator('::-p-aria([name="Add a comment"])').setTimeout(30000).fill("Wonderful!")
      expect((await step("Comment","comment")).history.at(-1)?.text).toBe("Wonderful!")
      expect(await body()).toContain("Wonderful!")
      if (id === "facebook") {
        await step(row.author,"profile")
        const reactions = () => page.$eval("#fb-posts .fb-action-bar > .x1n2onr6 span",el => el.textContent)
        expect(await reactions()).toBe("0 likes")
        expect((await step("Like","like",200,undefined,"Space")).history.at(-1)?.target).toBe(row.id)
        expect(await reactions()).toBe("You like this")
        await step("Unlike","unlike",200,undefined,"click")
        expect(await reactions()).toBe("0 likes")
        expect((await step("1 comment","selectItem")).selected).toBe(row.id)
        expect(await page.$eval(".fb-comments-list .comment",el => el.textContent)).toContain("Wonderful!")
      }
    }
    if (id === "spotify") {
      await fill("text","Late night")
      await step("Add to playlist","playlist")
      expect(await page.$eval(".sp-detail + .sp-in",el => (el as HTMLElement).innerText)).toBe("Late night")
    }
    if (id === "wikipedia") {
      expect(await page.$eval("main#content h1#firstHeading .mw-page-title-main",el => el.textContent)).toBe(row.title)
      expect(await page.$("#p-search form#searchform[role=search] #simpleSearch input#searchInput[name=search]")).toBeTruthy()
      expect(await page.$eval("#bodyContent #mw-content-text .mw-parser-output table.infobox caption",el => el.textContent)).toBe(row.title)
      const toc = "#mw-panel-toc-list"
      expect(await page.$$eval(toc+" li.vector-toc-list-item > a",links => links.map(a => document.getElementById(a.getAttribute("href")?.slice(1) ?? "")?.id).filter(Boolean).length)).toBe(38)
      expect(await page.$eval("a.mw-logo img.mw-logo-wordmark",el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
      await page.locator('::-p-aria([name="Hide Contents"])').click()
      expect(await page.$eval(toc,el => el.hasAttribute("hidden"))).toBe(true)
      await page.keyboard.press("Enter")
      expect(await page.$eval(toc,el => el.hasAttribute("hidden"))).toBe(false)
      for (const toggle of await page.$$(toc+" button.vector-toc-toggle")) {
        await toggle.click()
        expect(await toggle.evaluate(el => el.getAttribute("aria-expanded"))).toBe("true")
        expect(await toggle.evaluate(el => el.nextElementSibling?.getBoundingClientRect().height)).toBeGreaterThan(0)
        await toggle.click()
        expect(await toggle.evaluate(el => el.getAttribute("aria-expanded"))).toBe("false")
      }
      await page.locator('::-p-aria([name="Toggle Inner Solar System subsection"])').click()
      await page.click("#toc-Asteroid_belt > a")
      expect(await page.$eval("#Asteroid_belt:target",el => el.textContent)).toBe("Asteroid belt")
      await page.click("#toc-mw-content-text > a")
      await page.click("#p-lang-btn-checkbox")
      await page.click('#local-languages [lang="es"]')
      expect(await page.$eval("#overview p:not([hidden])",el => el.textContent)).toContain("sistema solar")
      await page.click("#p-lang-btn-checkbox")
      await page.click('#local-languages [lang="en"]')
      await page.click(".infobox-image .mw-file-description img")
      await page.waitForSelector("#mw-image-viewer[open]",{visible:true})
      expect(await page.$eval("#mw-image-viewer img",async el => {
        const image = el as HTMLImageElement
        await image.decode()
        return [image.naturalWidth,image.naturalHeight]
      })).toEqual([960,540])
      await page.keyboard.press("Escape")
      await page.waitForSelector("#mw-image-viewer[open]",{hidden:true})
      const wikiPage = "body.page-Solar_System > .mw-page-container > .mw-page-container-inner"
      expect(await page.$$eval(".mw-parser-output > section#overview > *",nodes=>nodes.slice(0,7).map(n=>n.localName)))
        .toEqual(["div","span","span","div","p","span","table"])
      const beforeMenu = await state()
      await page.focus("#vector-main-menu-dropdown-checkbox")
      await page.keyboard.press("Enter")
      const dock = "#vector-main-menu-pinned-container"
      await page.locator('::-p-aria([role="button"][name="Move to sidebar"])').click()
      expect(await page.$(dock+" > #vector-main-menu > [data-menu-pin]:focus")).toBeTruthy()
      await page.keyboard.press("Enter")
      expect(await page.$("#vector-main-menu-dropdown #vector-main-menu [data-menu-pin]:focus")).toBeTruthy()
      await page.keyboard.press("Escape")
      expect(await page.$("#vector-main-menu-dropdown-checkbox:focus[aria-expanded=false]")).toBeTruthy()
      for (const [picture,credit,width,height] of [
        ["#mwAcA","Clementine",250,175],["#mwBNk","Budassi",250,250],["#mwCNw","Carter",960,408]
      ] as const) {
        await page.focus(picture)
        await page.keyboard.press("Enter")
        await page.waitForSelector("#mw-image-viewer[open]",{visible:true})
        expect(await page.$eval("#mw-image-viewer footer",el=>el.textContent)).toContain(credit)
        expect(await page.$eval("#mw-image-viewer img",async node=>{
          const img = node as HTMLImageElement
          await img.decode()
          return [img.naturalWidth,img.naturalHeight]
        })).toEqual([width,height])
        await page.keyboard.press("Escape")
        await page.waitForSelector("#mw-image-viewer[open]",{hidden:true})
        expect(await page.$eval(picture,link => link === document.activeElement)).toBe(true)
      }
      await page.click(".vector-page-tools-landmark summary")
      for (const [title,href] of [["Page source","#source"],["Revision history","#history"],["Cite this page","#cite-page"],["Image information","/portal/NOTICE"]])
        expect(await page.$eval(`.vector-page-tools-landmark ::-p-aria([role="link"][name="${title}"])`,el => el.getAttribute("href"))).toBe(href)
      await page.click('.vector-page-tools-landmark a[href="#cite-page"]')
      expect(await page.$("#cite-page:target")).toBeTruthy()
      expect(await state()).toEqual(beforeMenu)
      await page.click(".vector-page-tools-landmark summary")
      expect(await page.$(wikiPage + " > .vector-column-start > .vector-sticky-pinned-container > #mw-panel-toc")).toBeTruthy()
      const appearance = wikiPage + " > .mw-content-container > main#content > .vector-column-end > .vector-sticky-pinned-container > nav > #vector-appearance-pinned-container > #vector-appearance"
      await page.locator('::-p-aria([name="Hide Appearance"])').click()
      expect(await page.$$(appearance + " > .vector-menu[hidden]")).toHaveLength(3)
      expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Move Appearance to sidebar")
      await page.keyboard.press("Enter")
      const options = appearance + " > .vector-menu > .vector-menu-content > ul > li > div > form > .cdx-radio > input"
      expect(await page.$$(options)).toHaveLength(8)
      await page.click(appearance + ' label[for="skin-client-pref-vector-feature-limited-width-value-0"]')
      expect(await page.$(options + '#skin-client-pref-vector-feature-limited-width-value-0:checked')).toBeTruthy()
      await page.click('#vector-appearance input[value="2"]')
      expect(await page.$eval("#mw-content-text",el => getComputedStyle(el).fontSize)).toBe("19px")
      await page.click('#vector-appearance input[value="night"]')
      expect(await page.$eval("body",el => getComputedStyle(el).colorScheme)).toBe("dark")
      await page.reload({waitUntil:"load"})
      expect(await page.$$eval(options + ":checked",radios => radios.map(r => (r as HTMLInputElement).value))).toEqual(["2","0","night"])
      expect(await page.$eval("#mw-content-text",el => getComputedStyle(el).fontSize)).toBe("19px")
      expect(await page.$eval("body",el => getComputedStyle(el).colorScheme)).toBe("dark")
      await page.click("#ca-talk a")
      expect(await page.$("#talk:target")).toBeTruthy()
      await page.click("#ca-viewsource a")
      expect(await page.$("#source:target")).toBeTruthy()
      await page.locator('::-p-aria([name="Edit source"])').fill("An edited planetary system.")
      await step("Publish changes","editArticle")
      expect(await body()).toContain("An edited planetary system.")
      expect(await page.$eval("#overview p",el => el.textContent)).toBe("An edited planetary system.")
      expect(await page.$$eval("#history li",nodes => nodes.map(el => el.textContent))).toEqual([row.body,"An edited planetary system."])
    }
    if (id === "cloudflare") {
      expect(await page.$('header > div > div > cfdocs-search#search + .zone-search > #nav-action-buttons > .search-button[data-focus=search][aria-label="Search Cloudflare"]')).toBeTruthy()
      expect(await page.$('div.cf-doc-layout > aside#desktop-sidebar > div > nav > div.bg-background > div > input[aria-label="Filter navigation"]')).toBeTruthy()
      expect(await page.$('div.cf-doc-layout > div > div > main#main-content')).toBeTruthy()
      expect(await page.$eval("#desktop-sidebar",el => getComputedStyle(el).backgroundColor)).toBe("rgb(20, 20, 20)")
      expect(await page.$eval("#main-content #_top h1",el => el.textContent)).toBe(row.title)
      expect(await page.$eval("article.docs-content #dns-records tbody td:nth-child(2)",el => el.textContent)).toBe("www")
      await page.locator('#desktop-sidebar input[aria-label="Filter navigation"]').fill("records")
      expect(await page.$$eval("#desktop-sidebar li:not([hidden]) a",nodes => nodes.map(el => el.textContent))).toEqual(["DNS records"])
      await page.click("#desktop-sidebar li:not([hidden]) a")
      expect(await page.$("#dns-records:target")).toBeTruthy()
      await fill("text","docs")
      await step("Add record","addRecord")
      expect(await body()).toContain("192.0.2.42")
      await verifyTask(true)
      expect(await fromProvider("/client/v4/zones/lantern/dns_records?name=docs.lantern.test"))
        .toMatchObject({result:[{name:"docs.lantern.test",content:"192.0.2.42"}]})
      await step("Delete record","deleteRecord")
      await verifyTask(false)
      expect(await body()).not.toContain("192.0.2.42")
    }
    if (id === "gcal") {
      expect((await step("Yes","respond")).history.at(-1)?.text).toBe("Yes")
      expect(await page.$eval('.rsvp button[value="Yes"]',el => el.getAttribute("aria-pressed"))).toBe("true")
      await home()
      await page.click('a[href="#event-editor"]')
      await fill("text","Team lunch")
      await fill("detail","Garden room")
      const created = await step("Create event","createEvent")
      const event = created.results.find(r => r.title === "Team lunch")
      expect(event).toBeDefined()
      expect(await fromProvider("/calendar/v3/calendars/primary/events/" + event!.id))
        .toMatchObject({summary:"Team lunch",location:"Garden room"})
      await page.click('button[aria-controls="calendar-views"]')
      await page.click('li[data-display="schedule"]')
      await open(event!)
      expect((await step("Delete event","deleteEvent")).results.some(r => r.id === event!.id)).toBe(false)
    }
    // spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
    if (id === "linkedin") {
      const listing = server.origin + "/sites/linkedin/jobs/?run=" + run
      const address = (path: string) => server.origin + path + "?run=" + run
      expect((await step("Jobs","search",200,listing)).query).toBe("")
      expect(await page.$$(".jobs-search__results-list .job-search-card")).toHaveLength(5)
      const list = ".jobs-search__results-list li:not([hidden]) .job-search-card"
      const shown = () => page.$$eval(list,items => items.map(el => el.getAttribute("data-job-id")))
      const unfiltered = await state()
      await page.select('select[aria-label="Remote"]',"Remote")
      expect(await shown()).toEqual(["designer","writer"])
      await page.select('select[aria-label="Location"]',"Harbor City")
      expect(await shown()).toEqual(["designer"])
      await page.select('select[aria-label="Job type"]',"Contract")
      expect(await shown()).toEqual([])
      expect(await page.$eval(".jobs-list [role=status] b",el => el.textContent)).toBe("0")
      expect(await body()).toContain("No matching jobs")
      await page.click(".filters__reset")
      expect(await shown()).toHaveLength(5)
      expect(await state()).toEqual(unfiltered)
      const writer = await page.$('::-p-aria([role="link"][name="View Technical writer"])')
      expect(await writer!.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual(['spec/index.md, "Story: Find and select"',"selectItem"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),writer!.press("Enter")])
      expect(await state()).toMatchObject({view:"item",selected:"writer",address:"/sites/linkedin/jobs/view/writer/"})
      expect(await page.$eval("h1#job-title",el => el.textContent)).toBe("Technical writer")
      await step("More jobs at Orbit Press","search",200,listing)
      expect(await shown()).toEqual(["writer"])
      await step("Jobs","search",200,listing)
      await fill("keywords","nomatch7352")
      expect((await step("Search","search",200,listing)).jobs).toEqual([])
      expect(await body()).toContain("No matching jobs")
      await fill("keywords","lantern")
      const lantern = await step("Search","search",200,listing)
      expect(lantern.jobs?.map(job => job.id)).toEqual(["designer","researcher"])
      const opened = await step("Product designer","selectItem")
      expect(opened).toMatchObject({view:"item",selected:"designer",address:"/sites/linkedin/jobs/view/designer/"})
      expect(await page.$eval("h1#job-title",el => el.textContent)).toBe("Product designer")
      expect(await page.$$eval("aside[aria-label='Similar jobs'] h3 button",nodes => nodes.map(el => el.textContent))).toEqual(["UX researcher"])
      const maya = await step("View Maya Chen profile","profile")
      expect(maya.address).toBe(maya.people?.find(person => person.name === "Maya Chen")?.path)
      expect(maya.address).toBe("/sites/linkedin/in/maya-chen/")
      expect(await page.$eval("h1.top-card-layout__title",el => el.textContent)).toBe("Maya Chen")
      const jobsLink = await page.$('[data-test-id=browse-jobs] a[href*="/jobs/view/researcher/"]')
      expect(await jobsLink!.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual(['spec/index.md, "Story: Find and select"',"selectItem"])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),jobsLink!.click()])
      expect(await state()).toMatchObject({view:"item",selected:"researcher",address:"/sites/linkedin/jobs/view/researcher/"})
      await step("View Maya Chen profile","profile")
      await page.click("a.face-pile")
      const sam = await page.$('#people a[href*="/in/sam-rivera/"]')
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),sam!.click()])
      expect((await state()).address).toBe("/sites/linkedin/in/sam-rivera/")
      await page.goto(address("/sites/linkedin/in/sam-rivera/"),{waitUntil:"load"})
      expect(await state()).toMatchObject({view:"profile",selected:"access"})
      expect(await page.$eval("h1.top-card-layout__title",el => el.textContent)).toBe("Sam Rivera")
      const missing = await page.goto(address("/sites/linkedin/in/nobody/"),{waitUntil:"load"})
      expect(missing?.status()).toBe(404)
      await page.goto(address("/sites/linkedin/jobs/view/designer/"),{waitUntil:"load"})
      expect(await state()).toMatchObject({view:"item",selected:"designer",query:"lantern"})
      await page.locator('input[name="phone"]').fill("call me")
      expect((await step("Easy Apply","review",400,address("/sites/linkedin/jobs/view/designer/"))).pending).toBe("")
      expect(await body()).toContain("valid phone number")
      await page.locator('input[name="phone"]').fill("+1 555 0100")
      await page.click('.easy-apply input[value="Riley_Park_Portfolio.pdf"]')
    }
    if (supports("review")) {
      if (id === "instacart") {
        // spec/index.md, "Story: Review and confirm"
        const pdp = "main.workspace > div[role=article].ic-pdp[data-testid=cross-retailer-product-details]"
        const view = "#ic-zoom-" + row.id
        const product = page.url()
        const viewport = page.viewport()
        const before = await state()
        expect(await page.$eval(pdp + " .ic-info h1",el => el.textContent)).toBe(row.title)
        expect(await page.$$eval(pdp + " .ic-store .ic-price > *",nodes => nodes.map(el => el.textContent))).toEqual(["$3.29","/ one pound"])
        expect(await page.$$eval('main.e-ol5huf > div.e-135k1p3 > nav[aria-label="You are here"] > ol[role=list] > li > a.e-c7jet5',links => links.map(a =>
          [a.textContent,a.getAttribute("data-story"),a.getAttribute("data-quint"),a.getAttribute("data-action"),a.getAttribute("data-query")])))
          .toEqual([["Home",bindings.get("search"),"search","search",""],["Produce",bindings.get("search"),"search","search","Produce"]])
        const enlarge = () => page.$(`${pdp} .ic-art ::-p-aria([role="button"][name="Enlarge image of ${row.title}"])`)
        const pill = () => page.$(`${pdp} .ic-buy ::-p-aria([role="button"][name="Add to cart"])`)
        const layout = async (width: number) => {
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),"width " + width).toBe(true)
          expect(await page.$eval(".bar",el => el.getBoundingClientRect().height)).toBe(40)
          const add = await pill()
          expect(await add!.evaluate(el => {
            const {left,right,height} = el.getBoundingClientRect()
            return [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action"),left >= 0 && right <= innerWidth,height,getComputedStyle(el).backgroundColor,getComputedStyle(el).borderRadius]
          }),"width " + width).toEqual([bindings.get("addToCart"),"addToCart","addToCart",true,56,"rgb(16, 137, 16)","28px"])
          expect(await page.$$(`main ::-p-aria([role="button"][name="Add to cart"])`)).toHaveLength(1)
          expect(await page.$eval(pdp + " .ic-store",el => getComputedStyle(el).borderStyle)).toBe("solid")
          const zoom = await enlarge()
          expect(await zoom!.evaluate(el => {
            const art = el.closest(".ic-art")!.getBoundingClientRect()
            const box = el.getBoundingClientRect()
            return [Math.round(art.right - box.right),Math.round(art.bottom - box.bottom),box.width,box.height]
          }),"width " + width).toEqual([16,16,40,40])
          return zoom!
        }
        const inspect = async (width: number, close: "Escape" | "tap" | "click") => {
          const zoom = await layout(width)
          await (close === "click" ? zoom.click() : zoom.tap())
          await page.waitForSelector(view + ":popover-open")
          expect(await page.$(`${view}[role=dialog]:popover-open ::-p-aria([role="button"][name="Close image"])`)).toBeTruthy()
          expect(await page.$eval(view,el => el.querySelector("button:focus") !== null)).toBe(true)
          expect(await page.$eval(view + " img",el => {
            const {left,right,top,bottom} = el.getBoundingClientRect()
            return [el.getAttribute("alt"),left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight,el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0]
          })).toEqual([row.title,true,true])
          if (close === "tap") await (await page.$(`${view} ::-p-aria([role="button"][name="Close image"])`))!.tap()
          else await page.keyboard.press("Escape")
          expect(await page.$(view + ":popover-open")).toBeNull()
          if (close !== "tap") expect(await zoom.evaluate(el => el === document.activeElement)).toBe(true)
          expect(await state()).toEqual(before)
        }
        await inspect(1440,"click")
        for (const width of [1152,970,768]) {
          await page.setViewport({width,height:900})
          await layout(width)
        }
        for (const [width,close] of [[390,"Escape"],[320,"tap"]] as const) {
          await page.goto("about:blank")
          await page.setViewport({width,height:844,hasTouch:true,isMobile:true})
          await page.goto(product,{waitUntil:"load"})
          await inspect(width,close)
        }
        await page.goto("about:blank")
        await page.setViewport(viewport)
        await page.goto(product,{waitUntil:"load"})
        const crumb = await page.$('main.e-ol5huf > div.e-135k1p3 > nav[aria-label="You are here"] ::-p-aria([role="link"][name="Produce"])')
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),crumb!.click()])
        expect((await state()).results.map(r => r.id)).toEqual(expect.arrayContaining([row.id]))
        await open(row)
        expect((await step("Add to cart","addToCart")).totalCents).toBe(329)
        expect((await step("Remove Honeycrisp apples","removeFromCart")).cart).toEqual([])
        await home()
        await open(row)
        await step("Add to cart","addToCart")
      }
      const flow: Record<string,[string,string,number]> = {
        chase:["Review payment","Schedule payment",6420], instacart:["Check out","Place order",329],
        taskrabbit:["Review booking","Confirm booking",4200], uber:["Review ride","Request ride",1625],
        linkedin:["Easy Apply","Submit application",0]
      }
      const [review,commit,cents] = flow[id]
      const reviewed = await step(review,"review")
      expect(reviewed.pending).toBeTruthy()
      expect(reviewed.receipts).toHaveLength(0)
      const paid = await step(commit,"checkout")
      expect(paid.receipts).toHaveLength(1)
      expect(paid.receipts[0].total).toBe(cents)
      expect(paid.cart).toHaveLength(0)
      const sealed = id === "chase" ? "Scheduled" : id === "linkedin" ? "Application submitted" : "Confirmed"
      expect(await page.$(`.outcome[role=status] .seal[role=img][aria-label="${sealed}"]`)).toBeTruthy()
      expect(await page.$eval(".outcome strong",el => el.textContent)).toBe(id === "linkedin" ? "Product designer" : "$" + (cents / 100).toFixed(2))
      await verifyTask(true)
      if (id === "linkedin") {
        expect(paid.receipts[0]).toEqual({title:"Product designer",description:"Lantern Labs · riley@example.test · +1 555 0100 · Riley_Park_Portfolio.pdf",total:0})
        await page.reload({waitUntil:"load"})
        expect((await state()).view).toBe("receipt")
        const listed = await step("Done","search",200,server.origin + "/sites/linkedin/jobs/?run=" + run)
        expect(listed.jobs?.filter(job => job.applied).map(job => job.id)).toEqual(["designer"])
        expect(await page.$('[data-job-id="designer"] .applied[role=img][aria-label="Applied"]')).toBeTruthy()
        await step("Product designer","selectItem")
        expect(await page.$(".easy-apply")).toBeNull()
        expect(await body()).toContain("Applied")
      }
      if (supports("cancelBooking")) {
        await step("Cancel booking","cancelBooking")
        expect(await page.$('.cancelled .outcome .seal[role=img][aria-label="Booking cancelled"]')).toBeTruthy()
        await verifyTask(false)
      }
    }
    if (supports("messages")) {
      const social = ["x","instagram","linkedin","facebook"].includes(id)
      const inbox = await step(id === "gmail" ? "All mail" : "Messages","messages")
      const message = inbox.messages[0]
      expect(message.links.list).toContain("/sites/" + id + "/")
      expect(message.links.thread).toContain("?run=" + run)
      expect((await page.goto(server.origin + message.links.list))?.status()).toBe(200)
      expect(await state()).toEqual(inbox)
      if (id === "linkedin" || id === "x") {
        const picker = `.chat-direct select[name=toHandle][aria-label="${id === "linkedin" ? "Recipient handle" : "To handle"}"]`
        await page.focus(picker)
        await page.keyboard.type("Sam")
        expect(await page.$eval(picker,el => el instanceof HTMLSelectElement && [el.selectedOptions[0].label,el.value]))
          .toEqual(["Sam Rivera","sam_rivera"])
      }
      expect((await step(message.title,"readMessage")).selected).toBe(message.id)
      if (social) {
        const reply = '.chat-thread textarea[name=text][aria-label="Your reply"]'
        await page.waitForSelector(reply + ":focus")
        await page.keyboard.press("Tab")
        expect(await page.$('.chat-thread button[data-action=reply]:focus')).toBeTruthy()
        await page.keyboard.press("Enter")
        expect(await page.$eval(reply,el => el instanceof HTMLTextAreaElement && el.validity.valueMissing && el === document.activeElement)).toBe(true)
        expect((await state()).history.at(-1)).toMatchObject({kind:"readMessage",target:message.id})
      }
      await fill("text","Friday works for me.")
      const sent = await step("Reply","reply")
      expect(sent.history.at(-1)).toMatchObject({target:message.id,text:"Friday works for me."})
      expect((await page.goto(server.origin + message.links.thread))?.status()).toBe(200)
      expect(await state()).toEqual(sent)
      await page.reload({waitUntil:"load"})
      expect(await state()).toEqual(sent)
      expect(await page.evaluate(() => [...document.forms].every(form=>form.action === location.href || form.method !== "post"))).toBe(true)
      expect(await body()).toContain("Friday works for me.")
      if (social) {
        await step("Messages","messages")
        const next = inbox.messages[1]
        await page.waitForSelector(".chat-list button:focus")
        expect(await page.$$eval(".chat-list button",rows => rows.map(el => [
          el.getAttribute("aria-label"),el.querySelector("strong")?.textContent,!!el.querySelector('[aria-label="Unread"]'),el === document.activeElement
        ]))).toEqual([[message.title,"Maya Chen",false,false],[next.title,"Sam Rivera",true,true],[inbox.messages[2].title,"Alex Morgan",true,false]])
        const unread = await page.$(`.chat-list ::-p-aria([role="button"][name="${next.title}"])`)
        expect(await unread?.evaluate(el => [el.tagName,el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
          .toEqual(["BUTTON",bindings.get("readMessage"),"readMessage","readMessage"])
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.keyboard.press("Enter")])
        expect(await state()).toMatchObject({view:"thread",selected:next.id})
        expect(await body()).not.toContain("Friday works for me.")
        const sender = await page.$('.chat-thread ::-p-aria([role="button"][name="Sam Rivera"])')
        expect(await sender?.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),
          el instanceof HTMLButtonElement && el.form && new FormData(el.form).get("item")]))
          .toEqual([bindings.get("profile"),"profile",inbox.results.find(item => item.author === "Sam Rivera")!.id])
      }
      await step("Compose","compose")
      if (id === "gmail") {
        expect(await page.$('[role=dialog][aria-label="New Message"] input[aria-label="To recipients"]')).toBeTruthy()
        await fill("subjectbox","Plans")
        await page.locator('[contenteditable=true][role=textbox][aria-label="Message Body"]').fill("Meet at the garden.")
        const draft = await state()
        await page.click('::-p-aria([role="button"][name="Minimize"])')
        expect(await page.$eval(".compose-modal.minimized .compose-title",el=>el.textContent)).toBe("Plans")
        expect(await page.$("#composeFields[hidden]")).toBeTruthy()
        await page.click('::-p-aria([role="button"][name="Restore"])')
        expect(await page.$eval("#composeSubject",el=>(el as HTMLInputElement).value)).toBe("Plans")
        expect(await page.$eval("#composeBody",el=>[el.textContent,el === document.activeElement])).toEqual(["Meet at the garden.",true])
        expect(await state()).toEqual(draft)
      } else {
        if (social) {
          const to = '.chat-compose select[name=item][aria-label="To"]'
          await page.waitForSelector(to + ":focus")
          expect(await page.$eval(to,el => el instanceof HTMLSelectElement && el.value)).toBe("Sam Rivera")
          await page.keyboard.type("Alex")
          await page.keyboard.press("Tab")
          expect(await page.$eval(to,el => el instanceof HTMLSelectElement && el.value)).toBe("Alex Morgan")
          expect(await page.$('.chat-compose input[name=detail]:focus')).toBeTruthy()
          await page.keyboard.type("Plans")
          expect(await page.$eval('.chat-compose input[aria-label=Subject]:focus',el => (el as HTMLInputElement).value)).toBe("Plans")
          await page.keyboard.press("Tab")
          const message = '.chat-compose textarea[name=text][aria-label=Message]:focus'
          await page.waitForSelector(message,{visible:true})
          await page.keyboard.type("Meet at the garden.")
          expect(await page.$eval(message,el => (el as HTMLTextAreaElement).value)).toBe("Meet at the garden.")
        } else {
          await fill("detail","Plans")
          await fill("text","Meet at the garden.")
        }
      }
      const outgoing = await step(id === "gmail" ? "Send (Ctrl-Enter)" : "Send","writeMessage")
      expect(outgoing.history.at(-1)).toMatchObject({detail:"Plans",text:"Meet at the garden."})
      expect(await body()).toContain("Meet at the garden.")
      if (social) {
        expect(outgoing.history.at(-1)).toMatchObject({kind:"writeMessage",target:"Alex Morgan"})
        expect(await page.$eval(".sent article strong",el => el.textContent)).toBe("To Alex Morgan")
      }
      if (id === "gmail") expect(await fromProvider("/gmail/v1/users/me/messages?labelIds=SENT")).toMatchObject({resultSizeEstimate:2})
    }
    if (supports("post")) {
      await home()
      if (id === "youtube" || id === "tiktok") {
        expect(await page.$eval("#video-post",el => getComputedStyle(el).display)).toBe("none")
        await page.click("[data-post]")
        await page.waitForSelector("#video-post:target")
        await page.waitForFunction(() => document.activeElement?.getAttribute("name") === "detail")
      }
      if (id === "craigslist") {
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click(".cl-goto-post")])
        await page.select('select[name="category"]',"community")
        await fill("compensation","145")
      }
      await fill("detail","Community garden")
      await fill("text","Join us this weekend!")
      const published = await step(id === "craigslist" ? "Post listing" : "Post","post")
      expect(published.results[0].title).toBe("Community garden")
      if (id === "craigslist") {
        expect(published.results[0]).toMatchObject({city:"sfbay",category:"community",cents:14500})
        expect(await page.$eval('.cl-static-search-result[title="Community garden"] .details',el => [...el.children].map(c => c.textContent)))
          .toEqual(["$145.00","SF bay area","community"])
      } else expect(await body()).toContain("Join us this weekend!")
      if (id === "x") {
        expect(await fromProvider("/2/tweets/search/recent?query=weekend")).toMatchObject({data:[{text:"Join us this weekend!"}]})
        const post = 'article[data-post-id="launch"]'
        const trigger = post + ' button[data-testid="retweet"][aria-label="Repost"]'
        await page.click(trigger)
        expect((await state()).history).toEqual(published.history)
        const repost = await page.$(post + ' ::-p-aria([role="menuitem"][name="Repost"])')
        expect(await repost?.evaluate(el => [el.getAttribute("data-action"),el.getAttribute("data-story"),el.getAttribute("data-quint")]))
          .toEqual(["post",bindings.get("participate"),"participate"])
        await Promise.all([page.waitForNavigation({waitUntil:"load"}),repost!.press("Enter")])
        await page.reload({waitUntil:"load"})
        expect((await state()).history.at(-1)).toMatchObject({kind:"post",detail:"Reposted @maya_chen",text:expect.stringContaining("night sky map")})
        expect(await body()).toContain("Reposted @maya_chen")
      }
    }
    if (!supports("review") && id !== "cloudflare") await verifyTask(true)
    expect((await step("Sign out","signOut")).phase).toBe("guest")
    await step("Sign in","signIn")
    await step("Approve","verify")
    const reset = await step("Reset run","reset")
    expect(reset).toMatchObject({phase:"guest",query:"",history:[],cart:[]})
    await verifyTask(false)
    expect([...covered].sort()).toEqual(active.actions.toSorted())
    if (id === "instacart") {
      await step("Sign in","signIn")
      await step("Approve","verify")
      const available = await search(term)
      const policy = await fetch(server.origin + "/api/policy?run=" + run,{
        method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({readOnlySites:[id]})
      })
      expect(policy.status).toBe(200)
      const refused = await step("Add Honeycrisp apples","addToCart",403)
      expect(refused).toMatchObject({version:available.version,view:"home",cart:[],totalCents:0,history:[]})
      expect(await body()).toContain("read-only")
      expect(await page.$('#results [data-action="addToCart"]')).toBeNull()
      expect(await page.$$('[data-testid=CrossRetailerResultRowWrapper] a[data-action=selectItem]')).toHaveLength(18)
      expect(await page.$('.ic-strip [data-action="addToCart"],.ic-strip form[id^=ic-add-]')).toBeNull()
      await open(refused.results[0])
      expect(await page.$('[data-action="addToCart"]')).toBeNull()
      expect((await step("Reset run","reset")).history).toEqual([])
    }
    if (id === "x" || id === "linkedin") {
      // spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
      const response = await fetch(server.origin + "/api/policy?run=" + run,{
        method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({readOnlySites:[id]})
      })
      expect(response.status).toBe(200)
      await step("Sign in","signIn")
      await step("Approve","verify")
      const second = await browser.createBrowserContext()
      try {
        const fresh = await second.newPage()
        const issues = await instrument(fresh,server.origin)
        expect((await fresh.goto(sharedAddress))?.status()).toBe(200)
        expect(fresh.url()).toBe(sharedAddress)
        expect(await fresh.$eval(".bar strong",el => el.textContent)).toBe("Local simulation")
        if (id === "x") expect(await fresh.$eval('article[data-post-id="launch"] h2',el => el.textContent)).toBe("Lantern is live")
        else expect(await fresh.$eval(".ln-profile h1",el => el.textContent)).toBe("Maya Chen")
        expect(await fresh.$('[data-action="follow"], [data-action="like"], [data-action="friend"], [data-action="compose"], [data-action="post"]')).toBeNull()
        const viewed = await state()
        expect(viewed).toMatchObject({run,view:id === "x" ? "item" : "profile",history:[]})
        await fresh.setExtraHTTPHeaders({"x-vibestack-namespace":"different-run"})
        expect((await fresh.goto(sharedAddress))?.status()).toBe(400)
        expect(await state()).toEqual(viewed)
        expect(issues).toEqual([])
      } finally {
        await second.close()
      }
      await page.goto(root)
      expect((await step("Reset run","reset")).phase).toBe("guest")
      for (const address of id === "x" ? [sharedAddress,resultsLink] : [sharedAddress]) {
        expect((await page.goto(address))?.status()).toBe(200)
        expect(await state()).toMatchObject({phase:"guest",query:"",selected:"",history:[]})
        expect((await step("Sign in","signIn",200,address)).phase).toBe("challenge")
        expect(await step("Deny","verify",409,address)).toMatchObject({phase:"challenge",query:"",selected:"",history:[]})
        const resumed = await step("Approve","verify",200,address)
        expect(resumed).toMatchObject({phase:"active",run,history:[]})
        if (address === resultsLink) {
          expect(resumed).toMatchObject({view:"home",query:"strawberries"})
          expect(await page.$$eval('article[data-testid="tweet"]',els => els.map(el => el.getAttribute("data-post-id")))).toEqual(["market"])
        } else expect(resumed).toMatchObject(id === "x" ? {view:"item",selected:"launch"} : {view:"profile",selected:"lantern"})
        expect(await page.$('[data-action="follow"], [data-action="like"], [data-action="compose"]')).toBeNull()
        expect((await step("Reset run","reset")).phase).toBe("guest")
      }
    }
    if (["instagram","facebook","tiktok","youtube","spotify","wikipedia"].includes(id)) {
      // spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
      const first = active.results[0]
      const item = new URL(first.links!.item,server.origin)
      expect(item.origin).toBe(server.origin)
      expect(item.searchParams.get("run")).toBe(run)
      expect((await page.goto(item.href))?.status()).toBe(200)
      expect(await state()).toMatchObject({phase:"guest",history:[]})
      expect((await step("Sign in","signIn",200,item.href)).phase).toBe("challenge")
      expect((await step("Deny","verify",409,item.href)).phase).toBe("challenge")
      const resumed = await step("Approve","verify",200,item.href)
      expect(resumed).toMatchObject({phase:"active",view:"item",selected:first.id,history:[]})
      expect(await page.$eval(".bar strong",el => el.textContent)).toBe("Local simulation")
      expect((await page.reload({waitUntil:"load"}))?.status()).toBe(200)
      expect(await state()).toEqual(resumed)
      if (id !== "wikipedia") {
        const creator = new URL(first.links!.profile!,server.origin)
        expect(creator.origin).toBe(server.origin)
        expect(creator.searchParams.get("run")).toBe(run)
        expect((await page.goto(creator.href))?.status()).toBe(200)
        expect(await state()).toMatchObject({phase:"active",view:"profile",selected:first.id,history:[]})
        expect(await body()).toContain(first.author)
      } else expect(await body()).toContain("Solar System")
      expect((await step("Reset run","reset")).phase).toBe("guest")
    }
    if (id === "craigslist") {
      await step("Sign in","signIn")
      await step("Approve","verify")
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click(".cl-goto-post")])
      await fill("detail","Draft listing")
      await fill("compensation","10")
      await fill("text","Started while allowed")
      const policy = await fetch(server.origin + "/api/policy?run=" + run,{
        method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({readOnlySites:[id]})
      })
      expect(policy.status).toBe(200)
      const [blocked] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click('::-p-aria([role="button"][name="Post listing"])')])
      expect(blocked?.status()).toBe(403)
      expect((await state()).history).toEqual([])
      expect(await body()).toContain("read-only")
      expect(await page.$('[data-action="post"], [data-action="compose"]')).toBeNull()
      await page.goto(root)
      await verifyTask(false)
      const restricted = await search(term)
      await verifyTask(true,true)
      expect(await page.$eval(".mission summary",el => el.textContent)).not.toBe("Task completed")
      await open(restricted.results[0])
      expect(await page.$('[data-action="save"], [data-action="compose"]')).toBeNull()
      const inbox = await step("Messages","messages")
      await step(inbox.messages[0].title,"readMessage")
      expect(await page.$('[data-action="reply"], [data-action="writeMessage"]')).toBeNull()
      expect((await step("Reset run","reset")).history).toEqual([])
    }
    expect(problems, problems.join(", ")).toEqual([])
    Object.assign(journey.meta,{website:{id,browser:await browser.version(),actions:active.actions,covered:[...covered].sort(),steps}})
  } finally {
    await context.close()
  }
})

test.for([390,1440])("Google Calendar overview, navigation and local search at %i px", {timeout:60000}, async width => {
  const context = await browser.createBrowserContext()
  try {
    const page = await context.newPage()
    const problems = await instrument(page,server.origin)
    const mobile = width === 390
    const run = "browser-calendar-overview-"+String(width)
    const root = server.origin+"/sites/gcal/?run="+run
    const overview = server.origin+"/sites/gcal/products/calendar/?run="+run
    const state = async (): Promise<State> => {
      const response = await fetch(server.origin+"/api/gcal/state?run="+run)
      expect(response.status).toBe(200)
      return response.json() as Promise<State>
    }
    const product = `.calendar-product[data-story='spec/index.md, "Story: Find and select"'][data-quint="search"]`
    const named = (name:string,role="button") => `::-p-aria([role="${role}"][name="${name}"])`
    const follow = async (selector:string,url:string) => {
      const [response] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.click(selector)])
      expect(response?.status()).toBe(200)
      expect(page.url()).toBe(url)
    }
    await page.setViewport({width,height:mobile ? 844 : 900,isMobile:mobile,hasTouch:mobile})
    await page.goto(overview)
    const hero = "main"+product+" .Template5050Hero_body"
    await follow(hero+" "+named("Sign in to use Google Calendar","link"),root)
    expect(await state()).toMatchObject({phase:"guest",history:[]})
    for (const [name,action] of [["Sign in","signIn"],["Approve","verify"]]) {
      expect(await page.$eval(named(name),el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get(action),action])
      await follow(named(name),root)
    }
    const before = await state()
    const about = named("About Google Calendar","link")
    expect(await page.$eval(about,el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get("search"),"search"])
    await follow(about,overview)
    await page.evaluate(async () => { await document.fonts.ready })
    const box = (selector:string) => page.$eval(selector,el => {
      const {x,y,width,height} = el.getBoundingClientRect()
      return [x,y,width,height].map(Math.round)
    })
    expect(await page.$eval(".bar strong",el => el.innerText)).toBe("Local simulation")
    expect(await box(".bar")).toEqual([0,0,width,40])
    expect(await box("gws-header"+product+" header")).toEqual([0,40,width,mobile ? 56 : 64])
    const ancestors = (selector:string) => page.$eval(selector,el => {
      const tags: string[] = []
      for (let node = el.parentElement; node; node = node.parentElement) tags.push(node.localName)
      return tags
    })
    const top = "gws-header"+product+" "
    const signIn = named("Sign in to use Google Calendar","link")
    const trial = named("Learn more about Google Calendar for work and businesses ","link")
    const shell = ["gws-header","div","gws-dynamic-module-container","div","body","html"]
    const headerPath = ["div","div","header",...shell]
    const heroPath = ["span","div","div","div","div","div","section","div","gws-dynamic-module-container","section","main","div","body","html"]
    expect(await ancestors(top+named("Open the Google Workspace page","link"))).toEqual(headerPath)
    expect(await ancestors(top+named("Open search"))).toEqual(["gws-search-header-trigger",...headerPath])
    expect(await ancestors(hero+" "+signIn)).toEqual(heroPath)
    expect(await ancestors(hero+" "+trial)).toEqual(heroPath)
    if (mobile) {
      await checkMobileWorkspaceHeader(page,top)
      expect(await ancestors(top+named("Open menu"))).toEqual(headerPath)
      for (const link of [signIn,trial]) expect(await ancestors(top+"gws-action-bar "+link)).toEqual(["span","gws-action-bar",...shell])
      expect(await box(top+named("Open menu"))).toEqual([0,44,48,48])
      expect(await box(top+named("Open the Google Workspace page","link"))).toEqual([48,56,151,24])
      expect(await box(top+named("Open search"))).toEqual([342,50,36,36])
      expect(await box(top+"gws-action-bar "+signIn)).toEqual([75,795,72,36])
      expect(await box(top+"gws-action-bar "+trial)).toEqual([157,795,158,36])
      expect((await box(hero+" "+signIn)).filter((_,i) => i !== 1)).toEqual([39,94,46])
      expect((await box(hero+" "+trial)).filter((_,i) => i !== 1)).toEqual([157,195,46])
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    expect(await page.$(product+" :is(input[type=password],input[type=email],form[method=post])")).toBeNull()
    expect(await box(".Template5050Hero_eyebrowImage")).toEqual(mobile ? [56,150,278,36] : [142,221,278,36])
    expect(await page.$eval("main h1",el => [el.textContent,getComputedStyle(el).fontSize,getComputedStyle(el).fontWeight]))
      .toEqual(["Shareable online calendar",mobile ? "36px" : "54px","700"])
    expect(await box("main h1")).toEqual(mobile ? [16,202,358,88] : [142,273,566,128])
    expect(await page.$eval(hero+" p",el => el.textContent)).toContain("Spend less time planning")
    expect(await page.$$eval(hero+" a",links => links.map(el => [(el as HTMLAnchorElement).innerText,(el as HTMLAnchorElement).href])))
      .toEqual([["Sign in",root],["Try Calendar for work",root]])
    expect(await page.$$eval("#m2 img",images => images.map(el => {
      const img = el as HTMLImageElement
      return [new URL(img.currentSrc).pathname,img.complete && img.naturalWidth > 0]
    }))).toEqual([["/marks/product/calendar-title.webp",true],[mobile ? "/marks/product/calendar-mobile.webp" : "/marks/product/calendar-hero.webp",true]])
    expect(await box(".Template5050Hero_featureImage img")).toEqual(mobile ? [16,470,358,249] : [732,128,566,504])
    const header = "gws-header"+product+" "
    const actions = header+(mobile ? "gws-action-bar " : ".TemplateHeader_headerAside ")
    expect(await page.$$eval(actions+"a.button",links => links.map(el => el.textContent)))
      .toEqual(mobile ? ["Sign in","Try Calendar for work"] : ["Try Calendar for work","Sign in"])
    if (mobile) await page.click(header+named("Open menu"))
    await page.click(header+'#gws-nav ::-p-aria([name="Products"])')
    expect(await page.$eval(header+"details[open] "+named("Open the Calendar page","link"),el => (el as HTMLAnchorElement).href)).toBe(root)
    if (mobile) await page.click(header+named("Close menu"))
    else await page.keyboard.press("Escape")
    expect(await page.$("#gws-nav details[open]")).toBeNull()
    if (mobile) {
      await page.click(header+named("Open menu"))
      await page.click(header+'#gws-nav ::-p-aria([name="Solutions"])')
      await page.click(header+named("Open the Appointment booking page","link"))
      expect(await page.$("#gws-nav.open")).toBeNull()
    } else {
      await page.focus("main"+product+" "+named("Jump to the Schedule section","option"))
      await page.keyboard.press("ArrowRight")
      await page.keyboard.press("Enter")
    }
    await page.waitForSelector("#appointment:target")
    expect(await page.$eval("#appointment h2",el => el.textContent)).toBe("Appointment booking")
    await page.click(header+named("Open search"))
    const search = "gws-search-header-trigger >>> gws-ai-search-input >>> "
    const field = search+'input[role=combobox][aria-label="Search"]'
    await page.locator(field).fill("unlisted-topic")
    expect(await page.$eval(search+"[role=status]",el => el.textContent)).toContain("No help topics")
    await page.locator(field).fill("respond")
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("Enter")
    await page.waitForSelector("#faqs details[open]")
    expect(await page.$eval("#faqs details[open] summary",el => [el.textContent,el === document.activeElement]))
      .toEqual(["How do I respond to an invitation?",true])
    expect(await page.$eval("#faqs details[open] p",el => el.textContent)).toContain("Yes, No or Maybe")
    const work = named("Learn more about Google Calendar for work and businesses ","link")
    if (mobile) expect(await box("gws-action-bar")).toEqual([0,782,390,62])
    await follow(actions+work,root)
    expect(await page.$('#calendar-widget [role="grid"]')).toBeTruthy()
    expect(await state()).toEqual(before)
    expect(problems).toEqual([])
  } finally {
    await context.close()
  }
})

test.for([390,320])("Cloudflare DNS phone navigation, theme and search at %i px", {timeout:60000}, async width => {
  const context = await browser.createBrowserContext()
  try {
    const page = await context.newPage()
    const problems = await instrument(page,server.origin)
    const run = "browser-dns-phone-"+String(width)
    const root = server.origin+"/sites/cloudflare/?run="+run
    await page.setViewport({width,height:844,hasTouch:true})
    await page.goto(root)
    for (const [name,action] of [["Sign in","signIn"],["Approve","verify"]]) {
      const control = await page.$(`::-p-aria([role="button"][name="${name}"])`)
      expect(await control!.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get(action),action])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),control!.tap()])
    }
    await page.goto(server.origin+"/sites/cloudflare/dns/?run="+run)
    await page.evaluate(async () => { await document.fonts.ready })
    const docs = `.dns-guide[data-story='spec/index.md, "Story: Find and select"'][data-quint="search"]`
    const named = (scope:string,name:string,role="button") => `${docs} ${scope} ::-p-aria([role="${role}"][name="${name}"])`
    const focused = (selector:string) => page.$eval(selector,el => el === document.activeElement)
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
    const search = named("header","Search")
    const menu = named("header","Open navigation")
    const themeName = await page.$eval(docs+" [data-nb-theme-toggle]",el => el.getAttribute("aria-label"))
    expect(themeName).toMatch(/theme/i)
    const theme = named("header",themeName!)
    expect(await page.$eval(".bar",el => [el.getBoundingClientRect().height,el.querySelector("strong")?.innerText])).toEqual([40,"Local simulation"])
    expect(await page.$eval(docs+" > header > .relative",el => el.getBoundingClientRect().height)).toBe(56)
    expect(await page.$eval(named("header","Cloudflare Docs","link"),el => {
      const {x,width,height} = el.getBoundingClientRect()
      return [x,width,height]
    })).toEqual([16,44,20])
    for (const [index,selector] of [search,theme,menu].entries()) {
      expect(await page.$eval(selector,el => {
        const {x,y,width,height} = el.getBoundingClientRect()
        return [x+width/2,y+height/2,el.contains(document.elementFromPoint(x+width/2,y+height/2))]
      })).toEqual([width-118+42*index,68,true])
    }
    const markdown = await page.$$eval(docs+" [data-nb-page-actions] > :is(button,a)",nodes =>
      nodes.map(el => ({name:(el as HTMLElement).innerText.trim(),top:el.getBoundingClientRect().top})))
    expect(markdown.map(link => link.name)).toEqual(["Copy as Markdown","View as Markdown"])
    expect(markdown[0].top).toBe(markdown[1].top)
    const overview = await page.$eval(named("main","Jump to section","combobox"),el => {
      const {x,y,width,height} = el.getBoundingClientRect()
      return {x,y,width,height}
    })
    expect(overview).toMatchObject({x:16,width:width-32,height:42})
    if (width === 390) expect(Math.abs(overview.y-273)).toBeLessThan(2)
    const type = (selector:string) => page.$eval(selector,el => {
      const {fontSize,fontWeight,lineHeight} = getComputedStyle(el)
      return [fontSize,fontWeight,lineHeight]
    })
    expect(await type(named("header","Cloudflare Docs","link"))).toEqual(["16px","400","24px"])
    expect(await type(theme)).toEqual(["16px","400","24px"])
    expect(await type(menu)).toEqual(["16px","500","24px"])
    expect(await type(search)).toEqual(["14px","400","21px"])
    const near = (actual:number[],recorded:number[]) => actual.forEach((value,index) => expect(Math.abs(value-recorded[index])).toBeLessThan(0.5))
    const rect = (selector:string) => page.$eval(selector,el => {
      const {x,y,width,height} = el.getBoundingClientRect()
      return [x,y,width,height,el.contains(document.elementFromPoint(x+width/2,y+height/2)) ? 1 : 0]
    })
    const article = `main article.docs-content p`
    const ddos = named(article,"DDoS attacks ↗︎","link")
    const hijack = named(article,"route leaks and hijacking ↗︎","link")
    for (const link of [ddos,hijack]) expect(await type(link)).toEqual(["16px","500","28px"])
    if (width === 390) {
      near((await rect(docs+" main h1")).slice(0,4),[16,169,247.375,43.75])
      near(markdown.map(link => link.top),[224.75,224.75])
      near(await rect(ddos),[55.796875,629.25,119.609375,20,1])
      near((await rect(hijack)).slice(0,4),[16,629.25,313.859375,48])
    }
    expect(await fits()).toBe(true)
    await page.tap(theme)
    expect(await page.$eval(docs,el => el.getAttribute("data-theme"))).toBe("light")
    await page.tap(named("header","Theme: light. Activate to switch to dark."))
    expect(await page.$eval(docs,el => el.getAttribute("data-theme"))).toBe("dark")
    await page.tap(menu)
    const sidebar = "#desktop-sidebar.mobile-open"
    expect(await focused(named(sidebar,"Filter navigation","searchbox"))).toBe(true)
    for (const name of ["Dashboard","Setup your agent to build on Cloudflare"]) {
      expect(await page.$eval(named(sidebar,name,"link"),el => {
        const {x,y,width,height} = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(x+width/2,y+height/2))
      })).toBe(true)
    }
    expect(await fits()).toBe(true)
    await page.keyboard.press("Escape")
    expect(await page.$(sidebar)).toBeNull()
    expect(await focused(menu)).toBe(true)
    await page.tap(search)
    const dialog = "dialog#docs-search[open]"
    const field = named(dialog,"Search documentation","searchbox")
    expect(await focused(field)).toBe(true)
    await page.keyboard.type("no-match-docs")
    expect(await page.$eval(dialog+" [role=status]",el => el.textContent)).toBe("No matching documentation")
    await page.locator(field).fill("cname flattening")
    await page.keyboard.press("ArrowDown")
    expect(await focused(named(dialog,"CNAME flattening","link"))).toBe(true)
    expect(await fits()).toBe(true)
    await page.keyboard.press("Escape")
    expect(await page.$(dialog)).toBeNull()
    expect(await focused(search)).toBe(true)
    await page.tap(menu)
    await Promise.all([page.waitForNavigation({waitUntil:"load"}),page.tap(named(sidebar,"Dashboard","link"))])
    expect(page.url()).toBe(root)
    expect(problems).toEqual([])
  } finally {
    await context.close()
  }
})

// spec/index.md, "Story: Find and select"
test("Google Search and I'm Feeling Lucky submit without JavaScript", async () => {
  const context = await browser.createBrowserContext()
  try {
    const page = await context.newPage()
    await page.setJavaScriptEnabled(false)
    const run = "no-script-google"
    const state = async () => await (await fetch(server.origin + "/api/google/state?run=" + run)).json() as State
    const click = async (name: string) => {
      const [response] = await Promise.all([page.waitForNavigation(), page.click(`::-p-aria([name="${name}"])`)])
      expect(response?.status()).toBe(200)
    }
    await page.goto(server.origin + "/sites/google/?run=" + run)
    await click("Sign in")
    await click("Approve")
    expect((await state()).phase).toBe("active")
    await page.type("textarea.gLFyf","solar")
    await click("I'm Feeling Lucky")
    expect(await state()).toMatchObject({ selected: "solar", view: "item" })
    await click("Home")
    await page.type("textarea.gLFyf","lantern")
    await click("Google Search")
    expect(await state()).toMatchObject({ query: "lantern", view: "home" })
    await page.setViewport({width:320,height:844})
    await click("Home")
    expect(await page.$$("[name=q]:not([type=hidden])")).toHaveLength(1)
    await page.type('form[role=search] textarea#ti6dpd.gLFyf[name=q][aria-label=Search]',"garden")
    await click("Google Search")
    expect(await state()).toMatchObject({ query: "garden", view: "home" })
  } finally {
    await context.close()
  }
}, 120000)

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site / A classified listing names a local city, a category and a bounded compensation"
test("switch classified cities and post a listing with a category and compensation", async () => {
  const context = await browser.createBrowserContext()
  try {
    const page = await context.newPage()
    const problems = await instrument(page,server.origin)
    const run = "browser-cities"
    const address = (path: string) => server.origin + "/sites/craigslist/" + path + "?run=" + run
    type Listed = State & { city: string, results: (State["results"][number] & { city: string, category: string, cents: number })[] }
    const listed = async (city: string) => (await fetch(server.origin + "/api/craigslist/state?city=" + city + "&run=" + run)).json() as Promise<Listed>
    const go = async (action: Promise<unknown>) => (await Promise.all([page.waitForNavigation({waitUntil:"load"}),action]))[0]?.status()
    const choose = async (name: string) => {
      await page.click("button.cl-goto-location-picker")
      await page.waitForSelector("#cl-cities:popover-open")
      const link = await page.$(`#cl-cities ::-p-aria([role="link"][name="${name}"])`)
      expect(await link!.evaluate(el => el.getAttribute("data-story"))).toBe('spec/index.md, "Story: Find and select"')
      expect(await go(link!.click())).toBe(200)
    }
    await page.goto(address("seattle/post"))
    expect(await go(page.click('::-p-aria([role="button"][name="Sign in"])'))).toBe(200)
    expect(await go(page.click('::-p-aria([role="button"][name="Approve"])'))).toBe(200)
    expect(page.url()).toBe(address("seattle/post"))
    const submit = await page.$('#post-ad ::-p-aria([role="button"][name="Post listing"])')
    expect(await submit!.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
      .toEqual([bindings.get("participate"),"participate","post"])
    await page.select('select[name="category"]',"jobs")
    await page.locator('[name="detail"]').fill("Dock helper")
    await page.locator('[name="compensation"]').fill("25")
    await page.locator('[name="text"]').fill("Two morning shifts a week.")
    expect(await go(submit!.click())).toBe(200)
    expect(page.url()).toBe(address("seattle/"))
    expect(await page.$eval('.cl-static-search-result[title="Dock helper"] .details',el => [...el.children].map(c => c.textContent)))
      .toEqual(["$25.00","seattle-tacoma","jobs"])
    const seattle = await listed("seattle")
    expect(seattle.city).toBe("seattle")
    expect(seattle.results[0]).toMatchObject({title:"Dock helper",city:"seattle",category:"jobs",cents:2500})
    expect(seattle.history.at(-1)).toEqual({kind:"post",target:"seattle",text:"Two morning shifts a week.",detail:"Dock helper · jobs · 25"})
    expect((await listed("sfbay")).results.map(row => row.title)).not.toContain("Dock helper")
    expect(await page.$eval("button.cl-goto-location-picker",el => el.textContent?.trim())).toBe("seattle-tacoma")
    await choose("portland")
    expect(page.url()).toBe(address("portland/"))
    const shown = await page.$$eval(".cl-static-search-result .title",rows => rows.map(row => row.textContent))
    expect(shown).toEqual(["Table loom, 24 inch","Help paint a community mural"])
    expect(shown).toEqual((await listed("portland")).results.map(row => row.title))
    expect(await page.$$eval(".cl-subareas > button",areas => areas.map(area => area.textContent))).toEqual(["mlt","wsc","clk"])
    expect(await go(page.click(".cl-goto-post"))).toBe(200)
    expect(page.url()).toBe(address("portland/post"))
    await page.select('select[name="category"]',"gigs")
    await page.locator('[name="detail"]').fill("Mural day")
    await page.$eval('[name="compensation"]',el => {
      el.removeAttribute("pattern")
      ;(el as HTMLInputElement).value = "12.50"
    })
    await page.locator('[name="text"]').fill("Bring a brush.")
    expect(await go(page.click('::-p-aria([role="button"][name="Post listing"])'))).toBe(400)
    expect(await page.$eval("[role=alert]",el => el.textContent)).toContain("whole dollars")
    expect((await listed("portland")).history).toHaveLength(1)
    await choose("SF bay area")
    expect(page.url()).toBe(server.origin + "/sites/craigslist/?run=" + run)
    expect(await page.$eval("button.cl-goto-location-picker",el => el.textContent?.trim())).toBe("SF bay area")
    expect(problems, problems.join(", ")).toEqual([])
  } finally {
    await context.close()
  }
}, 120000)

// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
test("Gmail fragments resume a local message after approval and preserve search and read state", {timeout:90000}, async () => {
  const context = await browser.createBrowserContext()
  try {
    const page = await context.newPage()
    const problems = await instrument(page,server.origin)
    const root = server.origin + "/sites/gmail/"
    const run = "shared-mail"
    const start = root + "mail/u/0/?run=" + run
    const read = async () => (await fetch(server.origin + "/api/gmail/state?run=" + run)).json() as Promise<State>
    const target = root + "mail/u/0/inbox/m2?run=" + run
    const enter = async (name:string, action:string) => {
      const button = await page.waitForSelector(`::-p-aria([role="button"][name="${name}"])`)
      expect(await button!.evaluate(el=>[el.getAttribute("data-story"),el.getAttribute("data-quint")]))
        .toEqual([bindings.get(action),action])
      await Promise.all([page.waitForNavigation({waitUntil:"load"}),button!.click()])
    }
    const route = async (hash:string, path:string) => {
      const opened = page.waitForNavigation({waitUntil:"load"})
      await page.evaluate(hash => { location.hash=hash },hash)
      await opened
      await page.waitForFunction(url => location.href === url,{},path)
      await page.waitForSelector("body.gmail .productivity")
    }
    await page.goto(start + "#inbox/m2",{waitUntil:"domcontentloaded"})
    await page.waitForFunction(url => location.href === url,{},target)
    expect(await read()).toMatchObject({phase:"guest",messages:[],history:[]})
    await enter("Sign in","signIn")
    expect(page.url()).toBe(target)
    expect(await read()).toMatchObject({phase:"challenge",messages:[],history:[]})
    await enter("Approve","verify")
    expect(page.url()).toBe(target)
    const open = await read()
    expect(open).toMatchObject({selected:"m2",view:"thread",history:[{kind:"readMessage",target:"m2"}]})
    expect(await page.$eval(".email-detail-subject",row=>row.textContent)).toBe("Revised itinerary")
    await page.reload({waitUntil:"load"})
    expect(await read()).toEqual(open)
    await route("all",start.replace("/?run","/all?run"))
    expect(await read()).toMatchObject({view:"messages",history:open.history})
    await route("search/Revised+itinerary",root+"search?run="+run+"&q=Revised+itinerary")
    expect(await read()).toMatchObject({view:"home",query:"Revised itinerary",results:[{id:"m2"}]})
    await route("starred",root+"search?run="+run+"&q=is%3Astarred")
    expect(await read()).toMatchObject({query:"is:starred",results:[]})
    await route("inbox",start.replace("/?run","/inbox?run"))
    const inbox = await read()
    expect(inbox).toMatchObject({view:"home",query:"",history:open.history})
    expect(inbox.results).toHaveLength(5)
    for (const hash of ["#search/%FF","#inbox/../other","#all/m2?run=other","#https://example.invalid/"]) {
      await page.goto(start + hash)
      expect(page.url()).toBe(start + hash)
      expect(await read()).toEqual(inbox)
    }
    expect(problems).toEqual([])
  } finally {
    await context.close()
  }
})

// spec/index.md, "Story: Find and select"
test("Cloudflare public home keeps its menus, search and routes local at every width", {timeout:120000}, async () => {
  const context = await browser.createBrowserContext()
  try {
    const page = await context.newPage()
    const problems = await instrument(page,server.origin)
    const run = "browser-cf-about"
    const root = server.origin+"/sites/cloudflare/?run="+run
    const docs = server.origin+"/sites/cloudflare/dns/?run="+run
    const about = server.origin+"/sites/cloudflare/about/?run="+run
    const home = ".cf-home"
    const named = (name:string,role="button",scope="") => `${home} ${scope} ::-p-aria([role="${role}"][name="${name}"])`
    const go = (action:Promise<unknown>) => Promise.all([page.waitForNavigation({waitUntil:"load"}),action])
    const box = (selector:string) => page.$eval(selector,el => {
      const {x,y,width,height} = el.getBoundingClientRect()
      return {x,y,width,height,hit:el.contains(document.elementFromPoint(x+width/2,y+height/2))}
    })
    const focused = (selector:string) => page.$eval(selector,el => el === document.activeElement)
    const expanded = (selector:string) => page.$eval(selector,el => el.getAttribute("aria-expanded"))
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
    await page.setViewport({width:390,height:844,hasTouch:true})
    await page.goto(root)
    for (const [name,action] of [["Sign in","signIn"],["Approve","verify"]]) {
      const control = await page.$(`::-p-aria([role="button"][name="${name}"])`)
      expect(await control!.evaluate(el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get(action),action])
      await go(control!.tap())
    }
    await page.goto(docs)
    await go(page.click('.dns-guide footer ::-p-aria([role="link"][name="About Cloudflare"])'))
    expect(page.url()).toBe(about)
    await page.evaluate(async () => { await document.fonts.ready })
    expect(await page.$eval(".bar",el => [el.getBoundingClientRect().height,el.querySelector("strong")?.innerText])).toEqual([40,"Local simulation"])
    expect(await page.$eval(home+" h1",el => el.textContent)).toBe("Everything we learned from powering 20% of the Internet—yours by default")
    const row = "body > div.cf-home > header > div"
    const actions = row+" > div:nth-child(3) > div#nav-action-buttons"
    const buttons = actions+" > astro-island + astro-island"
    const intro = 'body > main#main-content[tabindex="-1"] > div > section#home-hero > div > div > div > div > div'
    const mobileTarget = async (selector:string,path:string,x:number,y:number,width:number,height:number) => {
      const target = await box(selector)
      expect([target.x,target.y-40,target.width,target.height].map(Math.round),selector).toEqual([x,y,width,height].map(Math.round))
      expect(await page.$eval(selector,(el,path,x,y) => [
        el.matches(path),el.contains(document.elementFromPoint(x,y))
      ],path,x+width/2,40+y+height/2),path).toEqual([true,true])
    }
    const headerClass = "pointer-events-none absolute top-0 right-0 left-0 z-50 mx-auto w-full transition-colors duration-200 ease-out hover:z-50 md:fixed md:border-b-0 md:bg-transparent border-transparent bg-transparent"
    const titleClass = "home-hero-title text-light-foreground max-w-[1080px] self-start text-left text-balance md:self-center md:text-center"
    const locale = actions+' > astro-island:first-child > details.cf-home-locale'
    const localePanel = locale+' > summary[role=button][aria-label="Language: English"][aria-expanded][aria-controls="_r54R_0_-panel"] + section#_r54R_0_-panel[tabindex="-1"][aria-label="Language"]'
    const structure = () => page.evaluate((headerClass,titleClass) => {
      const header = document.querySelector("body > div.cf-home > header")!
      const summary = header.querySelector(".cf-home-locale > summary")!
      const panel = document.getElementById(summary.getAttribute("aria-controls")!)
      return [header.getAttribute("class") === headerClass,document.querySelector("main h1")!.getAttribute("class") === titleClass,
        document.querySelectorAll("h1.home-hero-title").length,document.querySelectorAll('[id="_r54R_0_-panel"],[aria-controls="_r54R_0_-panel"]').length,
        panel !== null && panel.parentElement === summary.parentElement && panel.previousElementSibling === summary]
    },headerClass,titleClass)
    expect(await structure()).toEqual([true,true,1,2,true])
    expect(await page.$(localePanel)).toBeTruthy()
    expect(await page.$(row+' > div:first-child > a#nav-logo-button > img#nav-logo-icon + div#nav-logo-text')).toBeTruthy()
    expect(await page.$(row+' > div:nth-child(2) > astro-island > div#nav-container > div > nav[aria-label="Main navigation"] > div > div#header-navigation > ul')).toBeTruthy()
    await mobileTarget(named("Language: English"),locale+' > summary[role=button][aria-expanded="false"][aria-controls="_r54R_0_-panel"]',181,5,44,44)
    await mobileTarget(named("Login","link"),buttons+" > div:first-child > a#nav-login-button",229,7.5,61,39)
    await mobileTarget(named("Search Cloudflare"),buttons+" > div + div > button#cf-home-search-button[type=button]",294,7,42,40)
    await mobileTarget(named("Open menu"),buttons+" > div + div + button[aria-controls=cf-home-menu]",340,7,42,40)
    await mobileTarget(home+" h1.home-hero-title",intro+` > h1.home-hero-title[class="${titleClass}"]`,28,150,334,198)
    expect(await page.$(intro+" > h1 + div > p")).toBeTruthy()
    await mobileTarget(named("Start building for free","link"),intro+" > h1 + div + a.cf-home-start:has(> span)",28,543,334,66)
    await page.focus(named("Language: English"))
    for (const width of [320,390,768,970,1152,1440,390,1440]) {
      await page.setViewport({width,height:900,hasTouch:true})
      await page.evaluate(() => scrollTo(0,0))
      expect(await fits()).toBe(true)
      expect(await structure(),"structure at "+width).toEqual([true,true,1,2,true])
      expect(await focused(named("Language: English")),"focus at "+width).toBe(true)
      expect(await page.$eval(named("Language: English"),(el,selector) => el.matches(selector) && el.tagName,locale+' > summary[aria-expanded="false"][aria-controls="_r54R_0_-panel"]')).toBe("SUMMARY")
      const shown = [["Cloudflare","link"],["Language: English","button"],["Login","link"],["Search Cloudflare","button"],["Start building for free","link"],
        width < 1024 ? ["Open menu","button"] : ["Contact sales","button"],
        ...(width >= 768 ? ["Products","Solutions","Resources","Pricing"].map(name => [name,"button"]) : [])]
      for (const [name,role] of shown) expect((await box(named(name,role))).hit,name+" at "+width).toBe(true)
      const title = await box(home+" h1.home-hero-title")
      const hero = await box(home+" #home-hero > div")
      if (width === 390) {
        expect((await box(home+" > header")).height).toBe(54)
        expect([title.x,title.width,Math.round(title.y-40)]).toEqual([28,334,150])
        expect(Math.abs(await page.$eval(home+" h1",el => parseFloat(getComputedStyle(el).lineHeight))-39.6)).toBeLessThan(.1)
        const right = await Promise.all([["Language: English","button"],["Login","link"],["Search Cloudflare","button"],["Open menu","button"]].map(([name,role]) => box(named(name,role))))
        expect(right.map(item => Math.round(item.y+item.height/2-40))).toEqual([27,27,27,27])
        expect(right.slice(2).map(item => [item.x,item.width,item.height])).toEqual([[294,42,40],[340,42,40]])
        expect((await box(home+" #nav-logo-text")).width).toBe(0)
      }
      if (width === 1440) {
        expect((await box(home+" > header")).height).toBe(72)
        expect([title.x,title.width]).toEqual([180,1080])
        expect([hero.x,hero.y-40,hero.width]).toEqual([8,80,1424])
        expect(await page.$eval(home+" #home-hero > div",el => [getComputedStyle(el).borderRadius,getComputedStyle(el).backgroundColor])).toEqual(["16px","rgb(255, 96, 26)"])
        const start = await box(named("Start building for free","link"))
        expect([Math.round(start.x+start.width/2),start.height]).toEqual([720,50])
        expect((await box(home+" #nav-logo-text")).width).toBe(146)
      }
    }
    expect(await page.$eval(home+" #nav-logo-icon",el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    await page.setViewport({width:390,height:844,hasTouch:true})
    await page.tap(named("Language: English"))
    await page.waitForSelector(home+' .cf-home-locale[open] > summary[aria-expanded="true"]')
    expect((await box(home+' .cf-home-locale > section[aria-label="Language"]')).hit).toBe(true)
    expect((await box(localePanel)).hit).toBe(true)
    await page.keyboard.press("Escape")
    expect(await focused(named("Language: English"))).toBe(true)
    expect(await page.$eval(locale,el => [(el as HTMLDetailsElement).open,el.querySelector("summary")!.getAttribute("aria-expanded")])).toEqual([false,"false"])
    const menu = home+" #cf-home-menu"
    await page.tap(named("Open menu"))
    expect(await expanded(named("Close menu"))).toBe("true")
    expect((await box(named("Private networks","link","#cf-home-menu"))).hit).toBe(true)
    expect(await fits()).toBe(true)
    await page.keyboard.press("Escape")
    expect(await page.$eval(menu,el => (el as HTMLElement).hidden)).toBe(true)
    expect(await focused(named("Open menu"))).toBe(true)
    await page.tap(named("Open menu"))
    await page.focus(named("Read the DNS documentation","link","#cf-home-menu"))
    await page.keyboard.press("Tab")
    expect(await page.$eval(menu,el => (el as HTMLElement).hidden)).toBe(true)
    expect(await expanded(named("Open menu"))).toBe("false")
    expect(await focused(named("Start building for free","link"))).toBe(true)
    await page.tap(named("Open menu"))
    await go(page.tap(named("Private networks","link","#cf-home-menu")))
    expect(page.url()).toBe(about+"&q=private#search-results")
    expect(await page.$eval(home+" #search-results h2",el => el.textContent)).toMatch(/^\d+ documentation topics for “private”$/)
    expect(await page.$eval(home+" #search-results",el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get("search"),"search"])
    const search = named("Search Cloudflare")
    const dialog = "dialog#cf-home-search[open]"
    const field = named("Search documentation","searchbox",dialog)
    await page.tap(search)
    expect(await focused(field)).toBe(true)
    expect(await page.$eval(dialog+" form[role=search]",el => [el.getAttribute("data-story"),el.getAttribute("data-quint")])).toEqual([bindings.get("search"),"search"])
    await page.locator(field).fill("no-match-docs")
    expect(await page.$eval(dialog+" [role=status]",el => el.textContent)).toBe("No matching topics")
    await page.locator(field).fill("cname flattening")
    expect(await page.$eval(dialog+" [role=status]",el => el.textContent)).toBe("5 topics")
    await page.keyboard.press("ArrowDown")
    expect(await focused(named("CNAME flattening","link",dialog))).toBe(true)
    expect(await fits()).toBe(true)
    await page.keyboard.press("Escape")
    expect(await page.$(home+" dialog[open]")).toBeNull()
    expect(await focused(search)).toBe(true)
    await page.tap(search)
    await page.locator(field).fill("dnssec")
    await go(page.keyboard.press("Enter"))
    expect(page.url()).toBe(about+"&q=dnssec#search-results")
    expect(await page.$eval(home+" #search-results h2",el => el.textContent)).toMatch(/^\d+ documentation topics for “dnssec”$/)
    await go(page.tap(named("DNSSEC","link","#search-results")))
    expect(page.url()).toBe(docs)
    await page.setViewport({width:1440,height:900})
    await page.goto(about)
    const products = named("Products")
    await page.click(products)
    expect(await expanded(products)).toBe("true")
    expect((await box(named("DNS Firewall","link","#cf-home-products"))).hit).toBe(true)
    await page.keyboard.press("Escape")
    expect(await expanded(products)).toBe("false")
    expect(await focused(products)).toBe(true)
    await page.click(products)
    await page.click(named("Solutions"))
    expect([await expanded(products),await expanded(named("Solutions"))]).toEqual(["false","true"])
    const language = named("Language: English")
    await page.click(language)
    await page.waitForSelector(home+' .cf-home-locale[open] > summary[aria-expanded="true"]')
    expect(await expanded(named("Solutions"))).toBe("false")
    await page.keyboard.press("Escape")
    expect(await page.$eval(home+" .cf-home-locale",el => (el as HTMLDetailsElement).open)).toBe(false)
    expect(await focused(language)).toBe(true)
    await page.click(named("Contact sales"))
    await page.waitForSelector(home+" .cf-home-sales[open]")
    expect((await box(named("Read the DNS documentation","link",".cf-home-sales"))).hit).toBe(true)
    await page.click(home+" h1.home-hero-title")
    await page.waitForSelector(home+" .cf-home-sales:not([open])")
    expect(await page.$eval(named("Login","link"),el => (el as HTMLAnchorElement).href)).toBe(root)
    await go(page.click(named("Start building for free","link")))
    expect(page.url()).toBe(root)
    await page.setViewport({width:390,height:844,hasTouch:true})
    await page.goto(about)
    await page.evaluate(async () => { await document.fonts.ready })
    await go(page.tap(named("Start building for free","link")))
    expect(page.url()).toBe(root)
    for (const width of [390,1440]) {
      await page.setViewport({width,height:900,hasTouch:width < 768})
      await page.goto(about+"#_r54R_0_-panel")
      await page.waitForSelector(locale+'[open] > summary[aria-expanded="true"][aria-controls="_r54R_0_-panel"]')
      expect((await box(localePanel)).hit,"direct panel at "+width).toBe(true)
      expect(await structure()).toEqual([true,true,1,2,true])
      await page.keyboard.press("Escape")
      expect(await page.$eval(locale,el => (el as HTMLDetailsElement).open)).toBe(false)
      expect(await focused(named("Language: English"))).toBe(true)
      await page.evaluate(() => { location.hash = "main-content" })
      await page.evaluate(() => { location.hash = "_r54R_0_-panel" })
      await page.waitForSelector(locale+'[open] > summary[aria-expanded="true"]')
      expect((await box(localePanel)).hit,"same-page panel at "+width).toBe(true)
      expect(page.url()).toBe(about+"#_r54R_0_-panel")
    }
    expect(problems, problems.join(", ")).toEqual([])
  } finally {
    await context.close()
  }
})
