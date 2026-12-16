// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import puppeteer from "puppeteer-core"
import { startFrameTwins } from "./frame.mjs"
import { discoverWebsiteTwins } from "./consumer.mjs"
import { exerciseWebsite, openWebsiteResult } from "./consumer-browser.mjs"
import { closeBrowser } from "./close-browser.ts"

export async function testEmbeddedBrowser(app) {
  const run = "embedded-" + randomUUID()
  const server = await startFrameTwins(app,run)
  let browser
  try {
    const { origin,directory } = server
    const catalog = await discoverWebsiteTwins({baseUrl:origin,run})
    assert.equal(catalog.sites.length,17)
    browser = await puppeteer.launch({
      ...(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:"chrome"}),
      timeout:150_000,protocolTimeout:150_000,
    })
    const page = await browser.newPage()
    await page.setViewport({width:1280,height:850,deviceScaleFactor:1})
    page.setDefaultTimeout(60_000)
    const errors = []
    page.on("pageerror",e=>errors.push(e.message))
    await page.setBypassServiceWorker(true)
    await page.setRequestInterception(true)
    page.on("request",request=>{
      const url = new URL(request.url())
      if (url.protocol === "data:" || url.protocol === "blob:" || url.origin === origin ||
          url.origin === app && ["GET","HEAD"].includes(request.method())) return request.continue()
      errors.push("Unexpected " + request.method() + " to " + url.origin)
      return request.abort()
    })
    const home = await page.goto(app,{waitUntil:"load"})
    assert.equal(home?.status(),200)
    await page.locator('::-p-aria([role="button"][name="Internet"])').click()
    await page.locator('input[aria-label="Address"]').fill(directory)
    await page.locator('::-p-aria([role="button"][name="Go"])').click()
    const frame = await page.waitForFrame(f => f.parentFrame() === page.mainFrame() && f.url() === directory)
    await frame.waitForSelector(".directory-filter",{visible:true})
    const host = await frame.frameElement()
    assert.equal(await host.evaluate(node => node.title),"Website")
    assert.equal(await host.isVisible(),true)
    async function follow(name,url) {
      const link = await frame.waitForSelector('::-p-aria([role="link"][name="'+name+'"])',{visible:true})
      assert.equal(await link.evaluate(el=>el.href),url)
      const [result] = await Promise.all([frame.waitForNavigation({waitUntil:"load"}),link.click()])
      assert.equal(result?.status(),200)
      assert.equal(frame.url(),url)
      assert.equal(page.url(),app+"/")
      assert.equal(await frame.$eval(".bar strong",el => el.innerText),"Local simulation")
    }
    const verified = []
    for (const site of catalog.sites) {
      try {
        await follow(site.title,site.url)
        const query = await exerciseWebsite(frame,site,run)
        const result = `form[role="search"] [name="${site.search.field}"]`
        assert.equal(await frame.$eval(result,el=>el.value),query)
        await follow("All websites",directory)
        await follow(site.title,site.url)
        assert.equal(await frame.$eval(result,el=>el.value),query)
        await openWebsiteResult(frame,site,run)
        await follow("All websites",directory)
        verified.push(site.id)
      } catch (cause) {
        throw new Error(site.id+" in the embedded browser after "+verified.length+" verified sites",{cause})
      }
    }
    assert.deepEqual(errors,[])
    return {app,run,verified,externalRequests:errors.length}
  } finally {
    try { await closeBrowser(browser) } finally { await server.close() }
  }
}

if (import.meta.main) {
  if (process.argv.length !== 3) throw new Error("Usage: pnpm test:embedded http://127.0.0.1:5196")
  process.stdout.write(JSON.stringify(await testEmbeddedBrowser(process.argv[2]))+"\n")
}
