// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site"
import { expect, test } from "vitest"
import puppeteer from "puppeteer-core"
import { startTwins } from "../src/server.ts"

test("Spotify plays the selected preview, browses the queue and reopens a saved playlist", async () => {
  const server = await startTwins({port:0})
  const browser = await puppeteer.launch({
    ...(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:"chrome" as const}),
    timeout:90000, args:["--mute-audio"]
  })
  try {
    const page = await browser.newPage()
    const root = server.origin+"/sites/spotify/?run=music"
    const errors: string[] = []
    const clips = new Set<string>()
    page.on("pageerror",error => errors.push(String(error)))
    page.on("request",req => {
      const url = new URL(req.url())
      if (url.origin !== server.origin && url.protocol !== "data:") errors.push(url.origin)
      if (url.pathname.startsWith("/media/")) clips.add(url.pathname)
    })
    const state = async () => (await fetch(server.origin+"/api/spotify/state?run=music")).json() as Promise<{
      version:string, query:string, history:{kind:string,target:string,text:string}[]
    }>
    const find = async (name:string) => {
      const el = await page.$('::-p-aria([role="button"][name="'+name+'"])')
      if (!el) throw new Error("Missing control "+name)
      return el
    }
    const submit = async (name:string,action:string) => {
      const el = await find(name)
      const story = ["signIn","verify","reset"].includes(action) ? "Enter a simulation"
        : ["search","profile","selectItem"].includes(action) ? "Find and select" : "Participate on a site"
      expect(await el.evaluate(node => [node.tagName,node.getAttribute("data-story"),node.getAttribute("data-quint"),node.getAttribute("data-action")]))
        .toEqual(["BUTTON",'spec/index.md, "Story: '+story+'"',story === "Participate on a site" ? "participate" : action,action])
      const [navigation] = await Promise.all([page.waitForNavigation({waitUntil:"load"}),el.click()])
      expect(navigation?.status()).toBe(200)
      expect(page.url()).toBe(root)
      return state()
    }
    const layout = async (width:number) => {
      await page.setViewport({width,height:854})
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
    await page.goto(root)
    await submit("Sign in","signIn")
    await submit("Approve","verify")
    await layout(1280)
    expect(await page.$eval('form[role=search] .v7y8KylpRn9udNgOgj0r input[data-testid="search-input"]',
      el => [el.getAttribute("aria-label"),el.getBoundingClientRect().width,el.getBoundingClientRect().height])).toEqual(["What do you want to play?",474,48])
    const snapshot = await state()
    const skip = await page.$('::-p-aria([role="link"][name="Skip to main content"])')
    expect(skip).toBeTruthy()
    await skip!.press("Enter")
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("results")
    await page.goto(root)
    const search = '[data-testid="search-input"]'
    const clear = '[data-testid="clear-button"]'
    await page.locator(search).fill("Moonlit")
    expect(await page.$eval(search,node => node.getAttribute("aria-expanded"))).toBe("true")
    await (await find("Clear search field")).click()
    expect(await page.$eval(clear,node => node.hasAttribute("hidden"))).toBe(true)
    expect(await page.$eval(search,node => [(node as HTMLInputElement).value,document.activeElement === node,node.getAttribute("aria-expanded")]))
      .toEqual(["",true,"false"])
    await (await find("Browse")).press("Enter")
    expect(await page.$eval("#sp-browse",node => document.activeElement === node)).toBe(true)
    expect(await page.$$eval('#sp-browse [role=row]',rows => rows.map(row => row.getAttribute("data-song"))))
      .toEqual(["moon","summer","blue"])
    await (await find("Saved songs")).click()
    expect(await page.$eval("#sp-liked .empty",node => node.textContent)).toBe("No liked songs")
    const podcasts = await page.$('::-p-aria([role="link"][name="Browse podcasts"])')
    expect(podcasts).toBeTruthy()
    await podcasts!.press("Enter")
    expect(await page.$eval("#sp-podcasts",node => document.activeElement === node)).toBe(true)
    await page.click("#sp-podcasts summary")
    expect(await page.$eval("#sp-podcasts details[open]",node => node.textContent)).toContain("Maya Chen")
    expect(await page.$eval('#sp-podcasts details[open] button[data-action=play]',node => node.getAttribute("aria-label"))).toBe("Play Moonlit Avenue")
    await (await find("All")).click()
    await (await find("Create playlist")).click()
    expect(await page.$("#new-playlist[open]")).toBeTruthy()
    await page.keyboard.press("Escape")
    await page.waitForSelector("#new-playlist[open]",{hidden:true})
    expect(await state()).toEqual(snapshot)
    for (const title of ["Moonlit Avenue","Summer Drive","Harbor Blues"]) await find("Play "+title)
    await (await find("Songs")).click()
    await (await find("Moonlit Avenue")).focus()
    await page.keyboard.press("ArrowDown")
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Summer Drive")
    await (await find("All")).click()
    const started = await submit("Play Moonlit Avenue","play")
    expect(started.history.at(-1)?.target).toBe("moon")
    await (await find("Show Now Playing view")).press("Enter")
    expect(await page.$eval("#sp-now-panel:not([hidden]) .sp-track button",node => node.textContent)).toBe("Moonlit Avenue")
    await (await find("Hide Now Playing view")).click()
    expect(await page.$eval("#sp-now-panel",node => node.hasAttribute("hidden"))).toBe(true)
    expect(await state()).toEqual(started)
    await page.waitForFunction(() => {
      const audio = document.querySelector("audio")
      const input = document.querySelector<HTMLInputElement>('[aria-label="Playback position"]')
      return audio && input && !audio.paused && audio.currentTime > 0 && input.valueAsNumber > 0
    })
    expect(await page.$eval("audio",el => [new URL(el.currentSrc).pathname,Math.round(el.duration),el.muted])).toEqual(["/media/moon.ogg",8,true])
    await page.$eval('input[aria-label="Playback position"]',node => {
      const slider = node as HTMLInputElement
      slider.value = "3"
      slider.dispatchEvent(new Event("input",{bubbles:true}))
    })
    await page.waitForFunction(() => document.querySelector("audio")!.currentTime >= 3)
    await (await find("Unmute")).click()
    expect(await page.$eval("audio",el => el.muted)).toBe(false)
    await (await find("Mute")).click()
    expect(await page.$eval("audio",el => el.muted)).toBe(true)
    expect((await submit("Pause Moonlit Avenue","pause")).history.at(-1)?.target).toBe("moon")
    expect(await page.$("audio")).toBeNull()
    expect((await submit("Next","play")).history.at(-1)?.target).toBe("summer")
    await page.waitForSelector('audio[src="/media/summer.ogg"]')
    await (await find("Queue")).click()
    expect(await page.$eval('[role=grid][aria-label="Play queue"] [role=row]',el => el.getAttribute("data-song"))).toBe("summer")
    expect((await submit("Previous","play")).history.at(-1)?.target).toBe("moon")
    expect((await submit("Next","play")).history.at(-1)?.target).toBe("summer")
    expect((await submit("Next","play")).history.at(-1)?.target).toBe("blue")
    await page.waitForSelector('audio[src="/media/blue.ogg"]')
    await layout(390)
    await submit("Pause","pause")
    await (await find("Create")).click()
    await page.locator('dialog[open] input[name="text"]').fill("Road & rain")
    await page.select('dialog[open] select[name="item"]',"blue")
    const created = await submit("Create playlist","playlist")
    expect(created.history.at(-1)).toMatchObject({target:"blue",text:"Road & rain"})
    await page.reload({waitUntil:"load"})
    expect((await submit("Open playlist Road & rain","search")).query).toBe("Road & rain")
    expect(await page.$$eval('[role=grid][aria-label="Playlist songs"] [role=row]',rows => rows.map(row => row.getAttribute("data-song")))).toEqual(["blue"])
    await submit("Harbor Blues","selectItem")
    await submit("Save","save")
    await (await find("Liked Songs")).click()
    expect(await page.$eval('[role=grid][aria-label="Liked Songs"] [role=row]',row => row.getAttribute("data-song"))).toBe("blue")
    await submit("Home","search")
    for (const width of [320,390,740,768,1024,1440]) await layout(width)
    await layout(390)
    await (await find("Browse")).click()
    await (await find("Podcasts")).click()
    await page.click("#sp-podcasts summary")
    expect((await submit("Play Moonlit Avenue","play")).history.at(-1)?.target).toBe("moon")
    await page.waitForSelector('audio[src="/media/moon.ogg"]')
    await (await find("Show Now Playing view")).click()
    await layout(320)
    await (await find("Hide Now Playing view")).click()
    expect(clips).toEqual(new Set(["/media/moon.ogg","/media/summer.ogg","/media/blue.ogg"]))
    expect(errors).toEqual([])
    expect((await submit("Reset run","reset")).history).toEqual([])
  } finally {
    await browser.close()
    await server.close()
  }
},300000)
