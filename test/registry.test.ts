// spec/index.md, "Story: Find and select"
import { createHash } from "node:crypto"
import { expect, test } from "vitest"
import { startTwins } from "../src/server.ts"
import { glyph } from "../src/ui.ts"

test("the directory and API identify public sources and keep owner checkout lists offline", async () => {
  const server = await startTwins({port:0})
  try {
    expect(await (await fetch(server.origin)).text()).toContain("/api/upstream")
    const path = "/guide?run=sample"
    expect(await (await fetch(server.origin + "/?run=sample")).text()).toContain(path)
    const guide = async () => (await fetch(server.origin + path)).text()
    const initial = await guide()
    expect(initial).toContain(glyph("list","Site and action combinations") + "<b>258</b>")
    expect(initial).toContain("/references?run=sample")
    expect(initial).toContain("pnpm share")
    expect(initial).toContain("dist/share/index.html")
    expect(initial).toContain("dist/share/SHA256SUMS")
    expect(initial).toContain("pnpm gallery")
    expect(initial).toContain("dist/gallery/index.html")
    expect(initial).toContain("dist/browser.html")
    expect(initial).toContain("dist/browser.json")
    expect(initial).toContain("dist/fidelity.html")
    expect(initial).toContain("dist/fidelity.json")
    expect(initial).toContain("dist/touch.html")
    expect(initial).toContain("dist/touch.json")
    expect(initial).toContain("pnpm evidence\npnpm fidelity")
    expect(initial).toContain("base=" + server.origin + "/api/gmail")
    expect(initial).toContain("VIBESTACK_TWINS_URL=" + server.origin)
    const reference =(path: string) => fetch(server.origin + path)
    const page = await (await reference("/references?run=sample&site=facebook")).text()
    expect(page).toContain("/sites/facebook/?run=sample")
    expect(page).toContain("Anonymous visit <code>https://www.facebook.com</code>")
    expect(page).toContain("Public example <code>https://www.facebook.com/NASA/</code>")
    const profile = await (await reference("/references?site=x")).text()
    expect(profile).toMatch(/Anonymous visit <code>https:\/\/x\.com<\/code>[^]*?title="HTTP status">403<\/b>[^]*?Public example <code>https:\/\/x\.com\/NASA<\/code>/)
    expect(profile).not.toContain("Anonymous visit <code>https://x.com/NASA</code>")
    expect(page).toContain(glyph("globe","Sites") + "<b>1</b>")
    expect(page).toContain("div.x1jx94hy.x1c9tyrk")
    expect(page).not.toContain("/sites/youtube/?run=sample")
    const mail = await (await reference("/references?site=gmail")).text()
    expect(mail).toContain("gws-search-header-trigger › #shadow-root (open)")
    expect(mail).toContain("gws-ai-search-input › #shadow-root (open)")
    expect(mail).toContain("main document")
    expect((await reference("/api/references?site=unknown")).status).toBe(404)
    const publicData = await (await reference("/api/references")).json() as {
      sites: {id:string,wholePageParity:string,overviewPath?:string,touch:{site:string,controls:{node:number,selector:string,observed:{attrs:Record<string,string>}}[]}[],captures:{sha256:string,records:{attributes: Record<string,string>}[]}[]}[]
    }
    expect(publicData.sites).toHaveLength(17)
    expect(publicData.sites.every(s => s.wholePageParity === "unverified")).toBe(true)
    const phoneSamples = publicData.sites.flatMap(s => s.touch)
    const checks = phoneSamples.flatMap(s => s.controls)
    expect(checks.length).toBeGreaterThanOrEqual(126)
    expect(publicData.sites.every(s => s.touch.every(t => t.site === s.id))).toBe(true)
    for (const row of checks) {
      expect(row.selector).toBeTruthy()
      expect(Object.keys(row.observed.attrs).some(key => /^(?:src|value|href|style|action|on.*)$/i.test(key))).toBe(false)
    }
    expect(page).toContain('id="touch-fb-public"')
    expect(page).not.toContain('id="touch-ig-public"')
    expect(publicData.sites.flatMap(site => site.overviewPath ?? []).sort()).toEqual([
      "/sites/cloudflare/about/","/sites/gcal/products/calendar/","/sites/gmail/products/gmail/"
    ])
    const captures = publicData.sites.flatMap(s => s.captures)
    expect(captures.length).toBeGreaterThanOrEqual(10)
    for (const capture of captures) {
      expect(capture.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(capture.records.length).toBeGreaterThan(0)
      for (const row of capture.records)
        expect(Object.keys(row.attributes).some(key => /^(?:src|value|href|style|action|on.*)$/i.test(key))).toBe(false)
    }
    expect(initial).toContain("VIBESTACK_EMULATORS_DIR")
    expect(initial).toContain("pnpm twins --tasks --json")
    expect(initial).toContain("pnpm exec vibestack emulate twins gmail --run app-demo --json")
    expect(initial).toContain("qa/consumer.mjs&quot; gmail gcal --run app-demo --browse --json")
    expect(initial).not.toContain("vibestack emulate twins gmail gcal")
    expect(initial).toContain("TRButton-Root[data-testid=searchButton][type=submit]")
    const catalog = (await (await fetch(server.origin + "/api/catalog")).json()) as {sites: {id:string,actions:string[]}[]}
    for (const {id,actions} of catalog.sites) {
      const entry = initial.split(`<details id="${id}">`)[1].split("</details>")[0]
      expect(entry).toContain("/sites/" + id + "/?run=sample")
      expect(entry).toContain("/api/" + id + "/state?run=sample")
      for (const action of actions) expect(entry).toContain(`<code>${action}</code>`)
    }
    expect((await fetch(server.origin + "/api/policy?run=sample",{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({readOnlySites:["craigslist"]})
    })).status).toBe(200)
    const limited = (await guide()).split('<details id="craigslist">')[1].split("</details>")[0]
    expect(limited).toContain(glyph("eye","Read-only"))
    expect(limited).not.toContain("<code>post</code>")
    expect(limited).toContain("Use search for read-only research.")
    const marks = await (await fetch(server.origin + "/marks/index.json")).json() as {id:string,format:string,url:string,sha256:string}[]
    expect(new Set(marks.map(m => m.id)).size).toBe(16)
    for (const mark of marks) {
      const file = await fetch(server.origin + "/marks/" + mark.id + "." + mark.format)
      expect(file.headers.get("content-type")).toMatch(/^image\//)
      expect(file.headers.get("content-security-policy")).toContain("sandbox")
      expect(new URL(mark.url).protocol).toBe("https:")
      expect(createHash("sha256").update(new Uint8Array(await file.arrayBuffer())).digest("hex")).toBe(mark.sha256)
    }
    expect((await fetch(server.origin + "/marks/unknown.svg")).status).toBe(404)
    const response = await fetch(server.origin + "/api/upstream")
    const { projects, entries, sources } = await response.json() as {
      sources: Record<string,string>, projects: { id:string, revision:string }[], entries: { key:string, kind:string, baseUrlEnv:string, files:string[], missing?:string[] }[]
    }
    expect(projects.map(p => p.id)).toEqual(["vibestack"])
    for (const project of projects) {
      expect(project.revision).toMatch(/^[a-f0-9]{40}$/)
      expect(entries.some(e => e.key.startsWith(project.id + "/"))).toBe(true)
    }
    expect(new Set(entries.map(e => e.key)).size).toBe(entries.length)
    for (const entry of entries) {
      expect(entry.missing).toBeUndefined()
      expect(entry.files.length).toBeGreaterThan(0)
      for (const path of entry.files) {
        expect(path).not.toMatch(/(^\/|\.\.|\\|:)/)
        expect(sources[entry.key.split("/")[0] + "/" + path]).toMatch(/^[0-9a-f]{40}$/)
      }
    }
    const query = async (term: string) => (await fetch(server.origin + "/registry?run=sample&q=" + encodeURIComponent(term))).text()
    const registry = await query("vibestack/leaderboard")
    expect(registry).toContain("pnpm provider google")
    expect(registry).toContain("pnpm gtm:provider apollo")
    expect(registry).not.toContain("pnpm provider apollo")
    expect(registry).toContain("node emulators/gtm/service.ts marketing")
    expect(registry).toContain("node emulators/providers.ts google")
    expect(registry).toContain("Restart the server")
    expect(registry).toContain("pnpm platform:provider github")
    expect(registry).toContain("pnpm platform:provider orbio")
    expect(registry).not.toContain("pnpm provider orbio")
    const launch = await (await fetch(server.origin + "/api/emulators")).json() as {
      services: {service:string,startCommand:string,healthPath:string,baseUrlEnv:string}[]
      baseUrlAliases: Record<string,string[]>
      baseUrlPaths: Record<string,Record<string,string>>
    }
    expect(launch.baseUrlAliases).toEqual({
      jev:["TYPESAFE_API_BASE_URL"],
      plc:["BLUESKY_API_BASE_URL"],
      "google-places":["GOOGLE_PLACES_API_URL"],"connectivity-check":["VITE_CONNECTIVITY_CHECK_BASE_URL"],
      google:["VITE_GOOGLE_API_BASE_URL"],grocery:["INSTACART_BASE_URL"],
      "uber-health":["UBER_API_BASE_URL","UBER_AUTH_BASE_URL"],reddit:["REDDIT_URL"],s3:["AWS_ENDPOINT_URL_S3"],kms:["AWS_ENDPOINT_URL_KMS"],video:["RUNWAYML_BASE_URL","KLING_BASE_URL","HEYGEN_BASE_URL"]
    })
    expect(launch.baseUrlPaths.discord).toEqual({DISCORD_API_URL:"/api"})
    expect(launch.baseUrlPaths.railway).toEqual({RAILWAY_GRAPHQL_URL:"/graphql/v2"})
    expect(launch.services.find(row => row.service === "railway")).toMatchObject({
      kind:"http",baseUrlEnv:"RAILWAY_API_BASE_URL",healthPath:"/__control/state"
    })
    expect(launch.services.find(row => row.service === "plc")).toMatchObject({
      kind:"http",baseUrlEnv:"PLC_DIRECTORY_BASE_URL",healthPath:"/__control/state"
    })
    expect(registry).toContain("node emulators/providers.ts railway --json")
    expect(registry).toContain("node emulators/providers.ts plc --json")
    expect(launch.baseUrlPaths.telegram).toEqual({TELEGRAM_BOT_API_URL:"/bot",TELEGRAM_FILE_API_URL:"/file/bot"})
    expect(registry).toContain("node emulators/providers.ts reddit --json")
    expect(registry).toContain("GET /xrpc/app.bsky.feed.getAuthorFeed?actor=operator.example.com&amp;limit=20&amp;filter=posts_no_replies")
    expect(registry).toContain("GET /xrpc/app.bsky.feed.getPostThread?uri=at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3mg5j45h42225&amp;depth=1&amp;parentHeight=0")
    expect(registry).toContain("PUT /client/v4/accounts/99ea3f8964e1e6dfad9059d0a5a369c8/r2/buckets/garden-logs/objects/notes.txt")
    expect(registry.match(/POST \/__control\/clock \{&quot;freeze&quot;:true\}/g)).toHaveLength(3)
    expect(launch.services.find(row => row.service === "google-places")?.baseUrlEnv).toBe("GOOGLE_PLACES_BASE_URL")
    expect(registry).toContain("node emulators/providers.ts google-places --json")
    for (const name of Object.values(launch.baseUrlAliases).flat()) expect(registry).toContain("<code>"+name+"</code>")
    for (const [service,baseUrlEnv] of [["appstore","APPSTORE_API_BASE_URL"],["play","PLAY_API_BASE_URL"]]) {
      expect(launch.services.find(row => row.service === service)).toMatchObject({kind:"http",baseUrlEnv,healthPath:"/__control/state"})
      expect(registry).toContain("node emulators/providers.ts "+service+" --json")
    }
    expect(registry).toContain("POST /v1/reviewSubmissionItems")
    expect(registry).toContain("PUT /androidpublisher/v3/applications/test.example.orbit/edits/{editId}/tracks/internal")
    expect(new Set(launch.services.map(s => s.service)).size).toBe(85)
    const examples = entries.filter(e => e.key.startsWith("vibestack/"))
    expect(examples).toHaveLength(6)
    for (const {key,kind,baseUrlEnv} of examples) {
      const service = key.slice("vibestack/".length)
      expect(launch.services.find(row => row.service === service)).toMatchObject({kind,baseUrlEnv,healthPath:"/__control/state"})
      expect(registry).toContain("node emulators/providers.ts "+service+" --json")
    }
    for (const path of ["world/bill","model/choose","chat/messages","metrics","scores"]) expect(registry).toContain("POST /v1/"+path)
    expect(registry).toContain("POST /webhooks/counter-audit")
    expect(launch.services.find(row => row.service === "webhook-sink")).toMatchObject({
      baseUrlEnv:"WEBHOOK_SINK_URL",startCommand:"node emulators/providers.ts webhook-sink",healthPath:"/__control/state"
    })
    expect(launch.baseUrlPaths["webhook-sink"]).toEqual({SLACK_WEBHOOK_URL:"/slack"})
    expect(registry).toContain("node emulators/providers.ts webhook-sink --json")
    expect(registry).toContain("GET /events?after=0&amp;limit=50")
    expect(launch.services.find(row => row.service === "signal")).toMatchObject({
      baseUrlEnv:"SIGNAL_BRIDGE_URL",startCommand:"node emulators/providers.ts signal",healthPath:"/__control/state"
    })
    expect(registry).toContain("node emulators/providers.ts signal --json")
    expect(registry).toContain("GET /events streams message and read events")
    expect(registry).toContain("GET /messages?thread=river")
    expect(registry).toContain("POST /send {&quot;to&quot;:&quot;river&quot;")
    expect(launch.services.find(row => row.service === "slack")?.baseUrlEnv).toBe("SLACK_BASE_URL")
    expect(launch.baseUrlPaths.slack).toEqual({SLACK_API_URL:"/api/"})
    expect(launch.baseUrlPaths["cloudflare-ai"]).toEqual({CLOUDFLARE_API_BASE_URL:"/client/v4"})
    expect(registry).toContain("node emulators/providers.ts slack --json")
    expect(registry).toContain("GET /api/conversations.history?channel=C01GENERAL")
    expect(launch.services.find(row => row.service === "discovery")?.baseUrlEnv).toBe("DISCOVERY_BASE_URL")
    expect(launch.baseUrlPaths.jev).toEqual({
      CLOUDFLARE_AI_GATEWAY_URL:"/client/v4/accounts/acct-1/ai/run",CLOUDFLARE_AI_BASE_URL:"/client/v4"
    })
    expect(registry).toContain("node emulators/providers.ts jev --json")
    expect(launch.baseUrlPaths.discovery.OBSERVATORY_TILE_URL).toBe("/tiles/{z}/{x}/{y}.png")
    expect(registry).toContain("node emulators/providers.ts discovery --json")
    for (const [name,path] of Object.entries(launch.baseUrlPaths.discovery)) {
      expect(registry).toContain("<code>"+name+"</code>")
      expect(registry).toContain("<code>{origin}"+path+"</code>")
    }
    for (const id of ["radio","connectivity-check","redis-rest","open-meteo","nominatim","met","google-maps"]) {
      expect(registry).toContain("pnpm provider " + id)
      expect(launch.services.find(row => row.service === id)?.startCommand).toBe("node emulators/providers.ts " + id)
    }
    for (const {startCommand,healthPath,baseUrlEnv} of launch.services) {
      expect(registry).toContain(startCommand)
      expect(registry).toContain(healthPath)
      expect(registry).toContain(baseUrlEnv)
    }
    expect(registry).toContain("pnpm upstream vibestack/leaderboard --github --export")
    expect(registry).toContain('pnpm upstream --pack "$HOME/vibestack-sources"')
    expect(registry).toContain("Share a private source pack")
    expect(registry).toContain('pnpm upstream --projects "$HOME/projects.json"')
    expect(registry).toContain('--digest "$INVENTORY_SHA256" --verify')
    expect(registry).toContain('demo/service --from "$HOME/team-pack"')
    expect(registry).toContain('pnpm upstream --from "$HOME/vibestack-sources" --verify')
    expect(registry).toContain('pnpm upstream vibestack/leaderboard --from "$HOME/vibestack-sources" --export')
    expect((await fetch(server.origin + "/inventory.json")).status).toBe(404)
    expect(registry).not.toContain("pnpm upstream vibestack/assistant-model")
    expect(registry).toContain("/?run=sample")
    const empty = await query("<h1>injected</h1>")
    expect(empty).not.toContain("<h1>injected</h1>")
    expect(empty).toContain('title="0 of ' + entries.length + ' entries">0</b>')
  } finally { await server.close() }
})
