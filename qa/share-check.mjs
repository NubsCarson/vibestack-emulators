// spec/index.md, "Story: Find and select"
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import puppeteer from "puppeteer-core"
import { startTwins } from "../src/server.vibe"
import { closeBrowser } from "./close-browser.ts"

export async function checkLibrary(folder,catalog) {
  const listing = pathToFileURL(join(folder,"index.html"))
  const prefix = new URL("./",listing).href
  const server = await startTwins({port:0})
  let browser
  try {
    browser = await puppeteer.launch({...(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:"chrome"}),timeout:150000,protocolTimeout:120000})
    const page = await browser.newPage()
    page.setDefaultTimeout(90000)
    const errors = []
    page.on("pageerror",error => errors.push(error.message))
    page.on("requestfailed",request => errors.push(request.url()))
    await page.setRequestInterception(true)
    page.on("request",request => {
      if (request.url().startsWith(prefix) || request.url().startsWith("data:")) return request.continue()
      errors.push("Outgoing request")
      return request.abort()
    })
    await page.goto(listing.href)
    const urls = await page.$$eval("a",items=>items.map(a=>a.href))
    const index = new Map()
    const serverLinks = new Set()
    for (const href of urls) {
      const url = new URL(href)
      if (url.protocol==="http:") {
        assert.equal(url.origin,"http://127.0.0.1:4319")
        assert.equal(url.search,"?run=shared")
        serverLinks.add(url.pathname)
        continue
      }
      assert.ok(href.startsWith(prefix),href)
      assert.ok(existsSync(fileURLToPath(url)),url.pathname)
      if (url.hash) {
        const targets = index.get(url.pathname) ?? []
        targets.push(url.hash.slice(1))
        index.set(url.pathname,targets)
      }
    }
    const paths = ["/","/guide",...catalog.sites.map(row=>row.path)]
    assert.deepEqual([...serverLinks].sort(),paths.sort())
    for (const path of serverLinks) {
      const response = await fetch(server.origin+path+"?run=shared",{redirect:"error",signal:AbortSignal.timeout(20000)})
      assert.equal(response.status,200,path)
      await response.body.cancel()
    }
    const query = '::-p-aria([role="searchbox"][name="Find a website, action or API"])'
    const clear = '::-p-aria([role="button"][name="Clear search"])'
    const present = () => page.$$eval("#sites > article:not([hidden])",nodes=>nodes.map(node=>node.id))
    for (const width of [320,390,768,1440]) {
      await page.setViewport({width,height:844})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      assert.equal((await present()).length,catalog.sites.length)
      assert.equal((await page.$$(".services details:not([hidden])")).length,catalog.services.length)
      await page.locator(query).fill("instacart checkout")
      assert.deepEqual(await present(),["instacart"])
      assert.equal(await page.$eval("#count",node=>node.textContent),"1 website · 0 API services")
      await page.locator(query).fill("redis-rest")
      assert.equal(await page.$eval("#count",node=>node.textContent),"0 websites · 1 API service")
      await page.locator(query).fill("no service called this")
      assert.equal((await present()).length,0)
      assert.match(await page.$eval("#count",node=>node.textContent),/No matches/)
      await page.locator(query).fill("redis")
      const command = "#api-redis-rest"
      await page.click(command+" summary")
      assert.match(await page.$eval(command+"[open] pre",node=>node.innerText),/PORT=\d+ node emulators\/providers\.ts redis-rest/)
      await page.click(command+" summary")
      await page.click(clear)
      assert.equal((await present()).length,catalog.sites.length)
    }
    await page.evaluate(async()=>{
      const images = Array.from(document.images)
      for (const img of images) img.loading="eager"
      await Promise.all(images.map(img=>img.decode()))
    })
    for (const [path,targets] of index) {
      const group = new URL(listing)
      group.pathname = path
      group.hash = targets[0]
      await page.goto(group.href)
      const missing = await page.evaluate(ids=>ids.filter(id=>!document.getElementById(id)),targets)
      assert.deepEqual(missing,[])
      if (/(?:browser|fidelity|touch)\.html$/.test(path)) {
        assert.equal(await page.evaluate(()=>document.querySelector(":target")?.open),true,path)
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),1440)
      }
    }
    assert.deepEqual(errors,[])
  } finally {
    await closeBrowser(browser)
    await server.close()
  }
}
