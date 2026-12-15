import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { closeBrowser } from "../qa/close-browser.ts"
import { startTwins } from "../src/server.ts"

let server: Awaited<ReturnType<typeof startTwins>>
let browser: Browser
let page: Page
let site: string
let scope: string
const errors: string[] = []

beforeAll(async () => {
  server = await startTwins({port:0})
  browser = await puppeteer.launch(process.env.CHROME ? { executablePath:process.env.CHROME } : { channel:"chrome" })
},120000)
afterAll(async () => {
  await closeBrowser(browser)
  await server?.close()
},60000)
beforeEach(async () => {
  errors.length = 0
  scope = "?run=" + crypto.randomUUID()
  page = await browser.newPage()
  page.on("pageerror",error => errors.push(String(error)))
  await page.setRequestInterception(true)
  page.on("request",request => {
    const url = new URL(request.url())
    if (url.origin === server.origin || url.protocol === "data:" && request.resourceType() === "image") return request.continue()
    errors.push(url.origin)
    return request.abort()
  })
},60000)
afterEach(async () => {
  await page.close()
  expect(errors).toEqual([])
},60000)

async function get(path: string) {
  const response = await fetch(server.origin + path + scope)
  expect(response.status).toBe(200)
  return response.json() as Promise<unknown>
}
const state = () => get("/api/" + site + "/state")
const gmail = "/gmail/v1/users/me/messages"
async function queryMail(query: string) {
  const response = await fetch(server.origin + gmail + scope + "&q=" + encodeURIComponent(query))
  expect(response.status).toBe(200)
  return response.json() as Promise<unknown>
}
async function navigate(submit: () => Promise<unknown>, status = 200) {
  const [response] = await Promise.all([page.waitForNavigation({waitUntil:"load"}), submit()])
  expect(response?.status()).toBe(status)
  expect(page.url()).toBe(server.origin + "/sites/" + site + "/" + scope)
}
async function button(name: string, action: string, selector = "*") {
  const story = ["search","selectItem"].includes(action) ? "Find and select"
    : ["review","checkout"].includes(action) ? "Review and confirm"
    : ["signIn","verify"].includes(action) ? "Enter a simulation"
    : ["star","unstar","post"].includes(action) ? "Participate on a site" : "Exchange messages"
  const node = await page.$(`::-p-aria([role="button"][name="${name}"])`)
  if (!node) throw new Error("Missing " + name)
  expect(await node.evaluate((el,selector) => [el.matches(selector),el.getAttribute("data-story"),
    el.getAttribute("data-quint"),el.getAttribute("data-action")], selector))
    .toEqual([true,`spec/index.md, "Story: ${story}"`,story === "Participate on a site" ? "participate" : action,action])
  return node
}
async function activate(name: string, action: string, selector = "*", status = 200) {
  const control = await button(name,action,selector)
  await navigate(() => control.click(),status)
}
// spec/index.md, "Story: Enter a simulation"
async function open(id: string) {
  site = id
  await page.goto(server.origin + "/sites/" + site + "/" + scope)
  expect(await state()).toMatchObject({phase:"guest",history:[]})
  await activate("Sign in","signIn")
  expect(await state()).toMatchObject({phase:"challenge",history:[]})
  await activate("Approve","verify")
  expect(await state()).toMatchObject({phase:"active",history:[]})
  expect(await page.$("input[type=password],input[autocomplete=one-time-code]")).toBeNull()
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
// spec/index.md, "Story: Enter a simulation"
test("The mail inbox filters, reads and stars the same thread in Chromium and the Gmail API", async () => {
  await open("gmail")
  const skip = await page.$('nav.TemplateHeader_headerNav > a.TemplateHeader_headerSkipDesktop')
  await skip!.press("Enter")
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("mainContent")
  const combo = '.search-row .input-wrapper > input#searchInput[aria-controls="search-listbox"]'
  await page.click(combo)
  expect(await page.$eval(combo,node => node.getAttribute("aria-expanded"))).toBe("true")
  const visible = await page.$$eval('#search-listbox:not([hidden]) > [role=option]:not([hidden])',options => options.map(el => el.textContent))
  expect(visible).toContain("Revised itinerary")
  await page.keyboard.press("ArrowDown")
  expect(await page.$eval(combo,node => node.getAttribute("aria-activedescendant"))).toBe("suggestion-0")
  await page.keyboard.press("Escape")
  expect(await page.$eval(combo,node => node.getAttribute("aria-expanded"))).toBe("false")
  expect(await state()).toMatchObject({query:"",history:[]})
  await page.locator(combo).fill("itinerary")
  await page.waitForSelector("#search-listbox [role=option]:not([hidden])",{visible:true})
  await page.click('button.close-button[aria-label="Close search"]')
  expect(await page.$eval(combo,node => (node as HTMLInputElement).value)).toBe("")
  expect(await page.$eval(combo,node => node.getAttribute("aria-expanded"))).toBe("false")
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("searchInput")
  expect(await state()).toMatchObject({query:"",history:[]})
  const query = 'from:sam.rivera@example.test subject:"Revised itinerary" is:unread'
  const search = async (text: string) => {
    await button("Search","search")
    await page.locator("#searchInput[data-testid=search-input]").fill(text)
    await page.focus("#searchInput")
    await navigate(() => page.keyboard.press("Enter"))
    expect(await state()).toMatchObject({query:text})
  }
  await page.click('#searchOptionsBtn[aria-label="Show search options"]')
  const options = '#searchTips:popover-open > #searchOptionsPanel[data-testid="search-options-panel"]'
  const advanced = await page.$(options+' ::-p-aria([role="button"][name="Search"])')
  expect(await advanced?.evaluate(el=>[el.id,el.getAttribute("data-story"),el.getAttribute("data-quint"),el.getAttribute("data-action")]))
    .toEqual(["searchOptionsSearchBtn",'spec/index.md, "Story: Find and select"',"search","search"])
  for (const [test,value] of [["from","Sam Rivera"],["to","riley@example.test"],["subject","Revised itinerary"],["has-words","garden"]]) {
    await page.locator(options+' .search-options-row input[data-testid=search-'+test+']').fill(value)
  }
  await page.click(options+' [data-operator="is:unread"]')
  expect(await page.$eval("#searchHasWords",input=>(input as HTMLInputElement).value)).toBe("garden is:unread")
  const combined = 'from:"Sam Rivera" to:riley@example.test subject:"Revised itinerary" garden is:unread'
  await navigate(() => advanced!.click())
  expect(await state()).toMatchObject({query:combined,results:[{id:"m2"}],history:[]})
  expect(await queryMail(combined)).toMatchObject({messages:[{id:"m2"}]})
  await page.click("#searchOptionsBtn")
  expect(await page.$eval("#searchFrom",el=>(el as HTMLInputElement).value)).toBe("Sam Rivera")
  expect(await page.$eval("#searchSubject",el=>(el as HTMLInputElement).value)).toBe("Revised itinerary")
  expect(await page.$(options+' [data-operator="is:unread"][aria-pressed=true]')).toBeTruthy()
  await page.click(options+' [data-operator="is:unread"]')
  await page.click(options+' .btn-text')
  expect(await page.$eval(combo,input=>(input as HTMLInputElement).value)).toBe(combined)
  expect(await state()).toMatchObject({query:combined,history:[]})
  await search(query)
  expect(await page.$$(".email-item")).toHaveLength(1)
  expect(await queryMail(query)).toMatchObject({messages:[{id:"m2"}]})
  await button("Revised itinerary","readMessage","[data-testid=email-item-2] .email-content button")
  await navigate(() => page.click("[data-testid=email-item-2] .email-content"))
  expect(await page.$eval("[data-testid=email-detail] [data-testid=email-detail-subject]",el => el.textContent)).toBe("Revised itinerary")
  expect(await page.$eval("[data-testid=email-detail-messages] [data-testid=message-card-2] .email-message-sender",el => el.textContent)).toContain("sam.rivera@example.test")
  expect(await page.$eval("[data-testid=message-body-2]",el => el.textContent)).toContain("garden room")
  expect(await queryMail(query)).toMatchObject({messages:[]})
  await page.keyboard.press("r")
  expect(await page.$eval("textarea[name=text]",el=>el === document.activeElement)).toBe(true)
  await page.locator("textarea[name=text]").fill("I will be there.")
  await activate("Reply","reply","[data-testid=reply-btn]")
  expect(await queryMail("in:sent to:sam.rivera@example.test subject:itinerary")).toMatchObject({resultSizeEstimate:1})
  await activate("Back to inbox","search","button[data-testid=back-to-list]")
  await activate("Inbox","search")
  await activate("Star Revised itinerary","star","button[data-testid=email-star-2]")
  await page.reload()
  expect(await page.$("[data-testid=email-star-2].starred[aria-pressed=true]")).toBeTruthy()
  await activate("Starred","search","[data-testid=sidebar-starred] button")
  expect(await state()).toMatchObject({query:"is:starred",results:[{id:"m2"}]})
  await activate("Refresh","search","#toolbar [data-testid=toolbar-refresh]")
  expect(await page.$$(".email-item")).toHaveLength(1)
  expect(await page.$eval(".email-content .email-snippet",el => el.textContent)).toContain("garden room")
  await activate("Unread","search","[data-testid=sidebar-unread] button")
  expect(await page.$$(".email-item")).toHaveLength(4)
  await activate("Archived","search","[data-testid=sidebar-archive] button")
  expect(await page.$$(".email-item")).toHaveLength(0)
  await search("is:starred is:read")
  expect(await queryMail("is:starred is:read")).toMatchObject({messages:[{id:"m2"}]})
  await activate("Unstar Revised itinerary","unstar","button[data-testid=email-star-2]")
  expect(await page.$$(".email-item")).toHaveLength(0)
  expect(await queryMail("is:starred")).toMatchObject({messages:[]})
},120000)

// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
test("Gmail accepts only local recipient chips and reports the persisted Network thread ID", async () => {
  await open("gmail")
  expect(await page.$("#topBar [data-testid=gmail-logo]")).toBeTruthy()
  await page.click("#menuToggle")
  expect(await page.$("#sidebar[hidden]")).toBeTruthy()
  expect(await page.$('#menuToggle[aria-expanded=false]')).toBeTruthy()
  await page.click("#menuToggle")
  await page.click("#searchOptionsBtn")
  expect(await page.$eval("#searchTips:popover-open",el => el.textContent)).toContain("is:unread")
  await page.keyboard.press("Escape")
  expect(await page.$("#searchTips:popover-open")).toBeNull()
  await activate("Compose","compose",'#sidebar .compose-btn-wrapper [gh=cm][data-testid=compose-btn]')
  expect(await page.$("#mainContent [data-testid=compose-modal] .compose-header")).toBeTruthy()
  const to = '[role=dialog] [aria-label="To recipients"]'
  const body = '[role=dialog] [aria-label="Message Body"][contenteditable=true]'
  await page.locator(to).fill("unknown@example.test")
  await page.locator("[name=subjectbox]").fill("Not sent")
  await page.locator(body).fill("No delivery")
  expect(await page.$("[data-hovercard-id]")).toBeNull()
  await activate("Send (Ctrl-Enter)","writeMessage","[data-testid=compose-send]",400)
  expect(await state()).toMatchObject({history:[]})
  expect(await page.$("[data-sent-toast]")).toBeNull()
  await page.locator(to).fill("Maya Chen")
  await page.focus(to)
  await page.keyboard.press("Enter")
  expect(await page.$('[data-hovercard-id="maya.chen@example.test"]')).toBeTruthy()
  await page.click('button[aria-label="Remove maya.chen@example.test"]')
  expect(await page.$("[data-hovercard-id]")).toBeNull()
  await page.locator(to).fill("sam.rivera@example.test")
  await page.focus(to)
  await page.keyboard.press("Tab")
  expect(await page.$('[data-hovercard-id="sam.rivera@example.test"]')).toBeTruthy()
  await page.locator("[name=subjectbox]").fill("Garden")
  await page.locator(body).fill("Local note")
  await button("Send (Ctrl-Enter)","writeMessage")
  await page.focus(body)
  await page.keyboard.down("Control")
  await navigate(() => page.keyboard.press("Enter"))
  await page.keyboard.up("Control")
  const id = await page.$eval('[role=alert][data-sent-toast="1"]',el => el.getAttribute("data-sent-thread-id"))
  expect(id).toBe("sent-0")
  expect(await page.$eval("[role=alert] span.bAq",el => el.textContent)).toBe("Message sent")
  expect(await page.$eval("[role=alert] a#link_vsm",el => el.getAttribute("href"))).toBe("#sent/" + id)
  await page.click("[role=alert] a#link_vsm")
  expect(await page.evaluate(() => decodeURIComponent(location.hash))).toBe("#sent/" + id)
  expect(await page.$eval(`[id="sent/${id}"]`,el => el.textContent)).toContain("Local note")
  expect(await get(gmail + "/" + id)).toMatchObject({threadId:id,snippet:"Local note",payload:{headers:expect.arrayContaining([{name:"To",value:"sam.rivera@example.test"}])}})
  await page.reload()
  expect(await state()).toMatchObject({history:[{target:"Sam Rivera",text:"Local note",detail:"Garden"}]})
},120000)

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Enter a simulation"
test("Calendar preview, Today and the mobile agenda filter the same event grid", async () => {
  await open("gcal")
  await activate("Events on 2026-12-17","search",".month-preview button")
  expect(await state()).toMatchObject({query:"2026-12-17",results:[{id:"club"}]})
  expect(await page.$$('table[role=grid] [data-eventid]')).toHaveLength(1)
  expect(await page.$eval("[data-eventid=club] button",el => el.textContent)).toBe("Book club")
  await activate("Home","search","#sidebar [data-testid=sidebar-home] button")
  expect(await page.$$("[data-eventid]")).toHaveLength(3)
  await page.setViewport({width:390,height:844})
  await activate("Today","search","#sidebar [data-testid=sidebar-today] button")
  expect(await state()).toMatchObject({query:"2026-12-14",results:[{id:"planning"}]})
  expect(await page.$eval("[data-eventid=planning] button",el => el.textContent)).toBe("Planning meeting")
  await page.click('a[href="#event-editor"]')
  expect(await page.$("form#event-editor:target input[name=date]")).toBeTruthy()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
},120000)

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Enter a simulation"
test("The public month widget navigates weeks, filters a calendar and opens the native event record", async () => {
  await page.setViewport({width:1440,height:900,hasTouch:true})
  await open("gcal")
  const widget = "body#yDmH0d.yDmH0d.EIlDfe.GrxScd > c-wiz > div.ymR7fe"
  const grid = widget + " > main#YPCqFe.qYTtoc .gXroOc .RAaXne[role=grid]"
  const viewIcon = widget + " > header.XO0AXd nav.mgdU0e button.iaI6xb > span.AeBiU-kBDsod-Rtc0Jf > span.notranslate > svg.NMm5M"
  expect(await page.$(viewIcon)).toBeTruthy()
  const month = () => page.$eval(grid,el => el.getAttribute("aria-label"))
  const initial = await state()
  await page.click('a[aria-label="Expand calendar"]')
  await page.waitForSelector("#calendar-widget:target")
  expect(await page.$(viewIcon)).toBeTruthy()
  const dims = await page.evaluate(() => ["header.XO0AXd","main#YPCqFe","footer.RWN8Nc"].map(selector => {
    const rect = document.querySelector(selector)!.getBoundingClientRect()
    return [rect.width,rect.height]
  }))
  expect(dims).toEqual([[1416,56],[1416,768],[1416,76]])
  await page.click('button[aria-label="Send feedback to Google"]')
  expect(await page.$eval("#calendar-feedback[open]",el => el.textContent)).toContain("Nothing is sent")
  await page.click("#calendar-feedback button")
  expect(await page.$("#calendar-feedback[open]")).toBeNull()
  const localTab = async (name:string,hash:string,marker:string) => {
    const tab = browser.waitForTarget(target => target.url() === server.origin + "/sites/gcal/" + scope + hash,{timeout:30000})
    await page.click(`button[aria-label="${name}"]`)
    const opened = await (await tab).page()
    try {
      await opened!.waitForSelector(marker,{visible:true})
      expect(await opened!.$eval(".bar strong",el=>el.textContent)).toBe("Local simulation")
      expect(await opened!.evaluate(()=>window.opener === null)).toBe(true)
    } finally { await opened?.close() }
  }
  await page.click('[aria-label="Next month"]')
  await localTab("Print my calendar (shows preview in new window)","#calendar-print-2027-01",'.print-preview [role=grid][aria-label="January 2027"]')
  await page.click('[aria-label="Previous month"]')
  await localTab("Add to Google Calendar (opens a new tab)","#event-editor","#event-editor:target")
  expect(await state()).toEqual(initial)
  const switcher = 'nav.mgdU0e > div.IqKifb > div > button.pYTkkf-Bz112c-LgbsSe.YBE2yf[aria-controls="calendar-views"][popovertarget="calendar-views"][aria-haspopup="menu"]'
  const compact = "#calendar-widget:target " + switcher
  const toolbar = ['[aria-label="Previous month"]','[aria-label="Next month"]',"button.nUt0vb",'[aria-label="Today, Monday, December 14"]','[aria-label="Select calendar"]',switcher]
  const boxes = () => page.evaluate(selectors => {
    const header = document.querySelector("#calendar-widget:target header.XO0AXd")!.getBoundingClientRect()
    return selectors.map(selector => {
      const rect = document.querySelector("#calendar-widget:target header.XO0AXd " + selector)!.getBoundingClientRect()
      return [rect.x,rect.y - header.y,rect.width,rect.height].map(Math.round)
    })
  },toolbar)
  for (const width of [390,320]) {
    await page.setViewport({width,height:844,hasTouch:true})
    await page.waitForSelector(compact + '[aria-label="Month"]',{visible:true})
    expect(await page.$(viewIcon)).toBeNull()
    const display = async (name:string) => {
      const current = name === "Month" ? "Schedule" : "Month"
      const target = await page.$(`#calendar-widget:target nav.mgdU0e ::-p-aria([role="button"][name="${current}"])`)
      expect(await target!.evaluate((node,selector)=>node.matches(selector),compact + "[aria-expanded=false]")).toBe(true)
      await target!.tap()
      await page.waitForSelector(compact + "[aria-expanded=true]")
      await page.tap(`#calendar-views ::-p-aria([role="menuitem"][name="${name}"])`)
      expect(await page.$eval(compact + "[aria-expanded=false]",el => el.getAttribute("aria-label"))).toBe(name)
      expect(await page.$eval("#calendar-widget:target .Kr9IMe",el => el.hasAttribute("hidden"))).toBe(name === "Schedule")
    }
    await display("Schedule")
    await display("Month")
    const [previous,next,picker,today,select,view] = await boxes()
    if (width === 390) {
      expect([previous,next,select,view]).toEqual([[5,6,30,30],[37,6,30,30],[323,6,30,30],[355,6,30,30]])
      expect([picker[0],picker[1],picker[3]]).toEqual([68,7,28])
    }
    expect(today[0]).toBeGreaterThan(picker[0] + picker[2])
    expect(today[0] + today[2]).toBeLessThan(select[0])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    expect(await page.$$eval(toolbar.slice(0,3).map(s => "#calendar-widget:target header.XO0AXd " + s).join(","),els => els.map(el => {
      const style = getComputedStyle(el)
      return [style.fontFamily,style.fontSize,style.fontWeight]
    }))).toEqual(Array(3).fill(["Arial","13.3333px","400"]))
    await page.tap('[aria-label="Next month"]')
    expect(await month()).toBe("January 2027")
    await page.tap('[aria-label="Previous month"]')
    expect(await month()).toBe("December 2026")
    await page.tap("button.nUt0vb")
    await page.locator("#month-picker input").fill("2028-02")
    await page.tap("#month-picker button")
    expect(await month()).toBe("February 2028")
    await page.tap('[aria-label="Today, Monday, December 14"]')
    expect(await month()).toBe("December 2026")
    await page.focus('[aria-label="Today, Monday, December 14"]')
    await page.keyboard.press("Tab")
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Previous month")
    await page.keyboard.press("Enter")
    expect(await month()).toBe("November 2026")
    await page.keyboard.down("Shift")
    await page.keyboard.press("Tab")
    await page.keyboard.up("Shift")
    await page.keyboard.press("Enter")
    expect(await month()).toBe("December 2026")
  }
  await page.setViewport({width:1440,height:900,hasTouch:true})
  await page.waitForSelector("#calendar-widget:target")
  await page.waitForSelector(viewIcon,{visible:true})
  expect(await page.$(compact)).toBeNull()
  expect(await page.$eval("#calendar-widget:target .iaI6xb .AeBiU-vQzf8d",el => el.textContent)).toBe("Month")
  expect(await state()).toEqual(initial)
  await page.click("a.calendar-back")
  await page.waitForSelector(".productivity .mast",{visible:true})
  expect(await page.$$(grid + ' [role="columnheader"]')).toHaveLength(7)
  expect(await page.$$(grid + ' .qLWd9c[role="gridcell"]')).toHaveLength(35)
  expect(await page.$eval(grid + ' .w48V4c.F262Ye',el => el.textContent)).toBe("14")
  await page.focus('[data-date="2026-12-14"]')
  await page.keyboard.press("ArrowDown")
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-date"))).toBe("2026-12-21")
  await page.click('[aria-label="Next month"]')
  expect(await month()).toBe("January 2027")
  await page.click('[aria-label="Previous month"]')
  expect(await month()).toBe("December 2026")
  await page.click("button.nUt0vb")
  await page.locator("#month-picker input").fill("2028-02")
  await page.click("#month-picker button")
  expect(await month()).toBe("February 2028")
  expect(await page.$('[data-date="2028-02-29"]')).toBeTruthy()
  await page.click('[aria-label="Today, Monday, December 14"]')
  expect(await month()).toBe("December 2026")
  for (const expected of [0,3]) {
    await page.click('[aria-label="Select calendar"]')
    await page.click('#calendar-list [role=option]')
    expect(await page.$$("[data-eventid]")).toHaveLength(expected)
  }
  expect(await state()).toMatchObject({history:[],query:""})
  const item = await page.$('::-p-aria([role="button"][name="Planning meeting"])')
  expect(await item?.evaluate(el => [el.matches('div.KF4T6b[tabindex="0"]'),el.getAttribute("data-story"),
    el.getAttribute("data-quint"),el.getAttribute("data-action")]))
    .toEqual([true,'spec/index.md, "Story: Find and select"',"selectItem","selectItem"])
  await navigate(() => item!.press("Enter"))
  expect(await state()).toMatchObject({selected:"planning",view:"item"})
  expect(await page.$eval("article.detail h2",el => el.textContent)).toBe("Planning meeting")
},120000)

// spec/index.md, "Story: Exchange messages"
test.each([["linkedin","Send Message","Compose message"],["x","Send DM","Send DM"]])("An API client can address local %s handles", async (id,send,label) => {
  await open(id)
  await activate("Messages","messages")
  const form = `form[aria-label="${label}"]`
  const submit = (fields: Record<string,string>, redirect: RequestRedirect = "error") => fetch(page.url(),{
    method:"POST",redirect,body:new URLSearchParams({operation:"writeMessage",toHandle:"maya_chen",text:"No second send",...fields})
  })
  expect((await submit({toHandle:"unknown_handle",text:"Garden meeting"})).status).toBe(400)
  expect(await state()).toMatchObject({history:[]})
  expect((await submit({toHandle:id === "x" ? "@maya_chen" : "maya-chen",text:"Garden meeting"},"manual")).status).toBe(303)
  await page.reload()
  await page.select(form + " select[name=toHandle]","maya_chen")
  await page.locator(form + " textarea[name=text]").fill("Garden meeting")
  await activate(send,"writeMessage",form + " button")
  expect(await page.$eval("article[data-dm-id]",el => el.textContent)).toContain("Garden meeting")
  const garden = {kind:"writeMessage",target:"Maya Chen",text:"Garden meeting",detail:""}
  const sent = {history:[garden,garden]}
  expect(await state()).toMatchObject(sent)
  expect((await submit({item:"Sam Rivera"})).status).toBe(400)
  expect((await submit({operation:"selectItem"})).status).toBe(400)
  expect((await fetch(server.origin + "/api/policy" + scope,{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({readOnlySites:[site]})
  })).status).toBe(200)
  await page.reload()
  expect(await page.$("[name=toHandle],[data-action=writeMessage]")).toBeNull()
  expect((await submit({})).status).toBe(403)
  expect(await state()).toMatchObject(sent)
},120000)

// spec/index.md, "Story: Participate on a site"
test("X accepts text-only API posts and still requires a body", async () => {
  await open("x")
  const form = 'form[aria-label="Compose post"]'
  expect(await page.$eval(form,el => (el as HTMLFormElement).checkValidity())).toBe(false)
  const text = "Meeting local builders this weekend."
  await page.locator(form + " textarea[name=text]").fill(text)
  expect(await page.$eval(form,el => (el as HTMLFormElement).checkValidity())).toBe(true)
  await activate("Post","post",form + " button")
  await page.reload()
  expect(await page.$eval("#results",el => el.textContent)).toContain(text)
  expect(await state()).toMatchObject({history:[{kind:"post",text,detail:""}]})
},120000)

// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Review and confirm"
// spec/index.md, "Story: Exchange messages"
test("The bill desk practice keeps payment reviews reversible and messages local", async () => {
  await open("chase")
  const current = async () => page.$eval("#activity-available-balance",el => el.textContent)
  const refuse = async (input: Record<string,string>, status: number) => {
    const before = await state()
    const result = await fetch(server.origin + "/api/chase/actions" + scope,{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(input)
    })
    expect(result.status).toBe(status)
    expect(await state()).toEqual(before)
  }
  expect(await current()).toBe("$250.00")
  expect(await page.$eval(".bar strong",el => el.getAttribute("title"))).toContain("Nothing leaves this run")
  expect(await page.$$("script,iframe,input[type=password],input[autocomplete=one-time-code]")).toHaveLength(0)
  expect(await page.$$("#paybills-accordion-wrap button")).toHaveLength(3)
  const branch = "body#hp-root > div.foundation_theme > div.cKJAcg"
  const skip = await page.$(branch + ' > a[href="#bill-main"]')
  expect(await skip!.evaluate(el => el.textContent)).toBe("Skip to main content")
  await skip!.focus()
  expect(await skip!.evaluate(el => {
    const {x,y,width,height} = el.getBoundingClientRect()
    return width > 50 && height >= 24 && el.contains(document.elementFromPoint(x + width/2,y + height/2))
  })).toBe(true)
  await skip!.press("Enter")
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("bill-main")
  const search = await page.$(branch + ' > header > div > div > div > div > div > div > div > nav[aria-label="Customer service"] > ul[role=menubar] > li[role=none] > a[role=menuitem][aria-label=Search]')
  expect(await search!.evaluate(el => el.getAttribute("href"))).toBe("#payee-search-input-box")
  await search!.press("Enter")
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("payee-search-input-box")
  await page.locator('#payee-search-input-box[aria-label="Search"]').fill("Electric")
  await activate("Search","search")
  expect(await page.$$("#paybills-accordion-wrap button")).toHaveLength(1)
  await activate("Lantern Electric","selectItem","#payee-accordion-power")
  expect(await page.$eval("#amount_power",el => el.textContent)).toBe("$64.20")
  expect(await page.$("#sendOn_power[type=date][name=date]")).toBeTruthy()
  await refuse({action:"review",date:"2026-12-13"},400)
  await refuse({action:"review",date:"2026-12-18",amount:"5"},400)
  await activate("Review payment","review","#paybills-next-btn")
  expect(await page.$eval("#verify-total-amount",el => el.textContent)).toBe("$64.20")
  await activate("Cancel","search","#verify-cancel-all-btn")
  await refuse({action:"checkout"},409)
  expect(await state()).toMatchObject({pending:"",receipts:[],balanceCents:25000})
  await activate("Lantern Electric","selectItem")
  await activate("Review payment","review")
  await activate("Change date","selectItem","#verify-back-btn")
  expect(await state()).toMatchObject({view:"item",pending:"",receipts:[]})
  await page.locator("#sendOn_power").fill("2026-12-19")
  await activate("Review payment","review")
  expect(await page.$eval('.chbp-review-grid time[datetime="2026-12-19"]',el => el.textContent)).toBe("Sat, Dec 19")
  await activate("Schedule payment","checkout","#schedule-payment-btn")
  expect(await state()).toMatchObject({pending:"",balanceCents:18580,receipts:[{
    title:"Lantern Electric",description:"Demo checking · 2026-12-19",total:6420
  }]})
  expect(await current()).toBe("$185.80")
  await refuse({action:"checkout"},409)
  await activate("Done","search","#close-confirmation-btn")
  await page.reload({waitUntil:"load"})
  expect(await page.$$("#payment-activity li")).toHaveLength(1)
  await activate("Lantern Electric","selectItem")
  expect(await page.$("#paybills-next-btn")).toBeNull()
  await refuse({action:"review",date:"2026-12-22"},409)
  await activate("Messages","messages")
  await activate("Payment question","readMessage")
  await page.locator("textarea[name=text]").fill("Please check the demo invoice.")
  await activate("Reply","reply")
  expect(await page.$eval(".bill-messages .out",el => el.textContent)).toContain("Please check the demo invoice.")
  await activate("Compose","compose")
  expect(await page.$$eval("select[name=item] option",options => options.map(el => el.textContent)))
    .toEqual(["Billing team","Demo support"])
  await page.locator("input[name=detail]").fill("Practice question")
  await page.locator("textarea[name=text]").fill("This is a demo note.")
  await activate("Send","writeMessage")
  await page.reload({waitUntil:"load"})
  expect(await page.$eval('[aria-label="Sent messages"] strong',el => el.textContent)).toBe("To Billing team")
  expect(await page.$eval('[aria-label="Sent messages"] p',el => el.textContent)).toBe("This is a demo note.")
  expect(await page.$eval('[aria-label="Conversations"] li:last-child',el => el.textContent)).toContain("Payment question")
  expect(await page.$('[aria-label="Conversations"] li:last-child .dot')).toBeNull()
  expect(await page.$('[aria-label="Conversations"] li:first-child .dot')).toBeTruthy()
  expect(await current()).toBe("$185.80")
  await activate("Pay bills","search","#tab-schedule-payment")
  expect(await page.$$("#payment-activity li")).toHaveLength(1)
},240000)
