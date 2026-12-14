import { readFileSync } from "node:fs"
import type { Site } from "./catalog.ts"
import { directoryMark } from "./marks.vibe"
import { code, developerPage, heading, serviceCatalog, stats, upstream, type Tool } from "./registry.ts"
import { apiRoutes } from "./bridge.ts"
import { taskFor } from "./tasks.ts"
import { empty, esc, glyph, icon, iconLink, tip, type IconName } from "./ui.ts"
import type { Workspace } from "./workspace.ts"

type Surface = { id: string, url: string, publicPage?: string, scope: string }
type PublicControl = { slot: string, stage:string, source?:string, capture?:string, node?:number, selector: string, adapter?: { selector: string, reason: string } }
type Observation = { id: string, url: string, at: string, httpStatus?: number, elements: number, controls: number, field?: unknown }

function evidence<T>(name: string): T {
  return JSON.parse(readFileSync(new URL("../research/" + name + ".json",import.meta.url),"utf8"))
}
const surfaces = evidence<{sites: Surface[]}>("public-surfaces").sites
const observations = evidence<Observation[]>("observations")
const profiles = evidence<{captures:Record<string,Capture>, fields:Record<string,unknown>, controls:Record<string,PublicControl[]>}>("profiles")

type ControlPath = {
  node: number, par: number, tag: string, ordinal: number, attributes: Record<string,string>,
  size?: number[], label?: string, publicName?: string, visible: boolean
}
type Capture = {site:string,url:string,at:string,browser:string,viewport:number[],nodes:number,sha256:string,screen:string}
type SourcePaths = {sha256:string,records:ControlPath[],observed:number[][]}
const paths = evidence<Record<string,SourcePaths>>("control-paths")

type TouchSample = {
  site:string, key:string, view:string,
  capture:{url:string,at:string,browser:string,screen:{width:number,height:number}},
  controls:{
    node:number,selector:string,localName?:string,localTag?:string,caption?:string,
    observed:{tag:string,name:string,parents:string[],box:number[],attrs:Record<string,string>}
  }[]
}
const touch = evidence<{cases:TouchSample[]}>("touch").cases
const products: Record<string,string> = {gmail:"products/gmail/",gcal:"products/calendar/",cloudflare:"about/"}
const productPath = (site: Site) => products[site.id] ? site.path + products[site.id] : undefined
const productLink = (title: string,path: string | undefined,run: string) =>
  path ? iconLink(path+"?run="+run,"Open local "+title+" overview","home") : ""

function publicData(site: Site) {
  const publicPage = surfaces.find(ref => ref.id === site.id)!
  const visit = observations.find(ref => ref.id === site.id)!
  const controls = profiles.controls[site.id] ?? []
  const captures = Object.entries(profiles.captures).filter(([,data]) => data.site === site.id)
    .map(([key,data]) => ({key,...data,...paths[key]}))
  return {
    id:site.id,title:site.title,publicPage,visit,controls,fieldOverride:profiles.fields[site.id],captures,
    touch:touch.filter(sample => sample.site === site.id),overviewPath:productPath(site),
    localPath:site.path,wholePageParity:"unverified"
  }
}

// spec/index.md, "Story: Find and select"
export function references(sites: Site[], filter: string | null) {
  const pages = sites.filter(site => !filter || site.id === filter).map(publicData)
  return {version:1,sites:pages}
}

function chain(nodes: ControlPath[], index: number) {
  const map = new Map(nodes.map(record => [record.node,record]))
  const lineage: string[] = []
  for (let current = map.get(index); current; current = map.get(current.par)) {
    const name = current.attributes.id ? "#" + current.attributes.id : ""
    lineage.push(current.tag === "#open-shadow-root" ? "#shadow-root (open)" : current.tag + name)
  }
  return esc(lineage.reverse().join(" › "))
}

const figure = (name: IconName, label: string, value: string | number) => `<span class="figure">${glyph(name,label)}${esc(String(value))}</span>`
function visited({publicPage,scope}: Surface, visit: Observation) {
  const example = publicPage && publicPage !== visit.url
    ? `<p class="meta">Public example <code>${esc(publicPage)}</code></p>`
    : ""
  const status = visit.httpStatus ?? 0
  return `<p class="meta">Anonymous visit <code>${esc(visit.url)}</code>${figure("clock","Visited",visit.at.slice(0,10))}
    <b class="http ${status >= 200 && status < 300 ? "ok" : "warn"}" title="HTTP status">${status || "—"}</b>
    ${figure("code","Elements",visit.elements ?? 0)}${figure("target","Visible controls",visit.controls ?? 0)}</p>${example}<p class="meta">${esc(scope)}</p>`
}
const adapted = (control: PublicControl) => control.adapter
  ? `<p class="meta adapted">${glyph("alert",control.adapter.reason)}<code>${esc(control.adapter.selector)}</code></p>` : ""

function showControl(control: PublicControl, captures: ReturnType<typeof publicData>["captures"]) {
  const capture = captures.find(s => s.key === control.capture)
  const target = capture?.records.find(s => s.node === control.node)
  const observed = target && capture ? `<p class="meta">${figure("image","Capture",capture.key)}${figure("list","Node",target.node)}${figure("grid","Size in px",target.size?.map(n => Math.round(n * 100) / 100).join(" × ") ?? "")}</p>
    <p class="dom-path">${chain(capture.records,target.node)}</p>
    ${code(JSON.stringify({tag:target.tag,...target.attributes},null,2))}
    <p class="meta">${figure("globe","Source",capture.url)}${figure("clock","Captured",capture.at.slice(0,10))}${figure("eye","Browser",capture.browser)}</p>`
    : `<p class="meta">${glyph("alert","Archived path unavailable")}${esc(control.source ?? "Public observation")}</p>`
  return `<details class="selector"><summary>${esc(control.slot)}${control.adapter ? glyph("alert","Adapted selector") : ""}</summary>
    <p><code>${esc(control.selector)}</code></p>${adapted(control)}${observed}</details>`
}

function phoneSamples(sample: TouchSample) {
  const {key,controls,capture:{url,at,browser,screen}} = sample
  const rows = controls.map(({node,observed,selector,localName,localTag,caption}) => {
    const [x,y,w,h] = observed.box
    const label = caption || observed.name || localName || observed.tag
    const path = [...observed.parents].reverse().concat(observed.tag).join(" › ")
    const local = localTag || localName !== undefined ? `<p class="meta adapted">${glyph("alert","Local tag or name differs")}<code>${esc(localTag ?? observed.tag)} ${esc(localName ?? observed.name)}</code></p>` : ""
    return `<details class="selector"><summary>${esc(label)}</summary>
      <p class="meta">${figure("list","Node",node)}${figure("grid","Size in px",w+" × "+h)}${figure("target","Left and top in px",x+", "+y)}</p>
      <p class="dom-path">${esc(path)}</p>${code(JSON.stringify(observed.attrs,null,2))}
      <p class="meta">${glyph("code","Local selector")}<code>${esc(selector)}</code></p>${local}</details>`
  })
  return `<details class="selector touch-sample" id="touch-${esc(key)}">
    <summary>${icon("phone")}${screen.width} × ${screen.height} · ${esc(key)} · ${controls.length} measurements</summary>
    <p class="meta"><code>${esc(url)}</code>${figure("clock","Captured",at.slice(0,10))}${figure("eye","Browser",browser)}</p>
    ${rows.join("")}</details>`
}

const stageIcons: Record<string,IconName> = { home:"home", search:"search", results:"list", item:"bookmark", profile:"user", play:"play" }

// spec/index.md, "Story: Find and select"
export function referencePage(run: string, sites: Site[], filter: string | null) {
  const data = references(sites,filter)
  const filterParam = filter ? "?site=" + encodeURIComponent(filter) : ""
  const records = data.sites.flatMap(site => site.controls)
  const samples = data.sites.flatMap(site => site.captures)
  const phones = data.sites.flatMap(site => site.touch.flatMap(sample => sample.controls))
  const buttons = [{id:"",title:"All sites"},...sites].map(site =>
    `<a href="/references?run=${run}${site.id ? "&amp;site=" + site.id : ""}"${site.id === (filter ?? "") ? ' aria-current="page"' : ""}>${site.id ? directoryMark(site.id) : icon("grid")}${esc(site.title)}</a>`).join("")
  const list = data.sites.map(page => {
    const {id,visit,controls,captures,fieldOverride} = page
    const field = visit.field || fieldOverride ? `<details class="selector"><summary>Search field</summary>
        ${code(JSON.stringify({anonymous:visit.field,profile:fieldOverride},null,2))}</details>` : ""
    const notes = [
      page.id === "gmail" || page.id === "chase" ? glyph("lock","Signed-in screens use local fixtures · Private account screens were not captured") : "",
      captures.some(c => c.records.some(r => r.tag === "#open-shadow-root")) ? glyph("info","Enter each open shadow root before the selector · Local mail keeps these controls in the main document") : ""
    ].join("")
    const stages = [...new Set(controls.map(control => control.stage))]
    const groups = stages.map((stage,index) => (stages.length > 1 ? heading(stageIcons[stage] ?? "list",stage[0].toUpperCase() + stage.slice(1),[],3) : "") +
      (index ? "" : field) + controls.filter(control => control.stage === stage).map(control => showControl(control,captures)).join(""))
    return `<section id="${id}" class="panel"><div class="section-head"><h2>${directoryMark(id)}${esc(page.title)}</h2>${notes}${productLink(page.title,page.overviewPath,run)}${iconLink(page.localPath + "?run=" + run,"Open simulation","external")}</div>
      ${visited(page.publicPage,visit)}
      ${page.touch.map(phoneSamples).join("")}${groups.join("") || field}</section>`
  }).join("")
  const tools: Tool[] = [["/api/references" + filterParam,"Reference data as JSON","braces"],["/guide?run=" + run + "#qa","Verification guide","check"]]
  return developerPage("Public references",run,"references",tools,`
    <nav class="filter" aria-label="Filter websites">${buttons}</nav>
    ${stats([["globe","Sites",data.sites.length],["image","Archived pages",samples.length],
      ["phone","Touch measurements",phones.length],["code","Archived selectors",records.filter(c => c.capture).length],["alert","Adapted selectors",records.filter(c => c.adapter).length]])}
    ${list || empty()}`)
}

const integrations: [string,IconName,string,string][] = [
  ["Node or TypeScript","code",'node "$VIBESTACK_EMULATORS_DIR/qa/consumer.mjs" gmail gcal --run app-demo --browse --json',"Import discoverWebsiteTwins from qa/consumer.mjs to pass readOnlySites"],
  ["Vibestack project","braces","pnpm exec vibestack emulate twins gmail --run app-demo --json","Vibestack 0.5.0 or later can discover the registered websites. Choose one site or omit its name for all sites. Earlier versions can use the Node command."],
  ["Any language","globe",'curl --fail-with-body "$VIBESTACK_TWINS_URL/api/catalog?run=app-demo"',"POST actions to each site’s apiPath/actions with the same run"],
  ["Puppeteer practice","play","pnpm test:practice --read-only\npnpm test:practice --approve-local","Run all 17 missions or append site names. Read-only practice verifies search results. Approval applies only to the temporary simulator. Each run checks the outcome after reloading and resets its data."],
  ["Browser agent prompt","target",'pnpm twins --tasks --json\nnode "$VIBESTACK_EMULATORS_DIR/qa/consumer.mjs" --run app-demo --tasks --json',"One practice task per site · Restrict the agent’s browser to the local origin"]
]

const checks: [string,IconName,string,string?][] = [
  ["pnpm test:practice --read-only","target","Read-only practice"],["pnpm test:practice --approve-local","check","Full practice"],
  ["pnpm test:browser","play","Browser journeys","dist/browser.html · dist/browser.json"],["pnpm evidence","code","Archived public DOM"],["pnpm fidelity","target","Public DOM comparisons","dist/fidelity.html · dist/fidelity.json · dist/touch.html · dist/touch.json"],
  ["pnpm share","archive","Offline library · source checkout","dist/share/index.html · dist/share/SHA256SUMS"],
  ["pnpm gallery","image","Gallery","dist/gallery/index.html"],["pnpm check","check","Spec","spec/index.md"],["pnpm lint","list","Lint"],["pnpm platform:test","server","Platform providers"],
  ["pnpm bundle","archive","Websites archive","vibestack-websites.tar.gz"],["pnpm bundle:full","archive","Full archive","vibestack-emulators.tar.gz"],
  ["pnpm reference","globe","Public pages",".cache/public"],["pnpm reference:pages","globe","Public page examples",".cache/public"],
  ["pnpm reference --mobile","phone","Public pages with touch input","390 × 844 · .cache/public"],
  ["pnpm reference:pages --mobile","phone","Public examples with touch input","390 × 844 · .cache/public"]
]

function reference(id: string, run: string) {
  const ref = surfaces.find(row => row.id === id)!
  const page = observations.find(row => row.id === id)!
  const field = page.field || profiles.fields[id]
  const controls = profiles.controls[id] ?? []
  const rows = controls.map(c => `<tr><th scope="row">${esc(c.slot)}</th><td><code>${esc(c.selector)}</code>${adapted(c)}</td></tr>`)
  if (field) rows.unshift(`<tr><th scope="row">Search field</th><td>${glyph("check","Tag, recorded attributes and measured dimensions")}</td></tr>`)
  return `${heading("globe","Public reference",[["/references?run=" + run + "&site=" + id,"Inspect public controls","code"]],3)}
    ${visited(ref,page)}
    ${rows.length ? `<table class="checks"><tbody>${rows.join("")}</tbody></table>` : ""}`
}

const card = (name: IconName, title: string, note: string, body: string, mark: IconName = "info") =>
  `<article>${heading(name,title,[],3,glyph(mark,note))}${body}</article>`
const steps = (rows: [IconName,string][]) => `<ol class="flow">${rows.map(([name,label]) => `<li>${icon(name)}<span>${esc(label)}</span></li>`).join("")}</ol>`

// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
export function guide(run: string, origin: string, sites: Site[], current: (id: string) => Workspace) {
  const device = origin.startsWith("https:")
  const shellOrigin = device ? "http://127.0.0.1:4319" : origin
  const most = Math.max(...sites.map(site => site.actions.length))
  const matrix = sites.map(site => {
    const task = taskFor(site,run,current(site.id).state)
    const n = site.actions.length
    return `<details id="${site.id}"><summary>${directoryMark(site.id)}<strong>${esc(site.title)}</strong>
      <span class="meter"${tip(n + " actions")}><svg viewBox="0 0 ${most} 1" preserveAspectRatio="none" aria-hidden="true"><rect width="${n}" height="1"/></svg><b>${n}</b></span>
      ${glyph(task.completed ? "check" : "target",task.completed ? "Completed" : "Open",task.completed ? "done" : "")}${site.readOnly ? glyph("eye","Read-only") : ""}</summary>
      <p class="meta">${iconLink(task.startPath,"Open " + site.title,"external")}${productLink(site.title,productPath(site),run)}${iconLink(site.apiPath + "/state?run=" + run,"Inspect state","braces")}
        <span>${esc(task.instruction)}</span>${task.requiresConfirmation ? glyph("lock","Ask for confirmation before committing the action.") : ""}</p>
      <p class="meta">${glyph("search","Search field")}<code title="Accessible name">${esc(site.search.label)}</code><code title="HTML name">${esc(site.search.field)}</code></p>
      <div class="verbs">${site.actions.map(a => `<code>${esc(a)}</code>`).join("")}</div>
      ${reference(site.id,run)}</details>`
  })
  const tools: Tool[] = [["#launch","Launch","play"],["#websites","Website actions","grid"],["#apps","App commands","target"],
    ["#practice","App practice","play"],["#http","HTTP examples","braces"],["#qa","Verification","check"],["/registry?run=" + run,"Emulator registry","server"]]
  return developerPage("Using the emulators", run, "guide", tools, `
    <section id="launch" class="panel">${heading("play","Start a run")}
    ${steps([["globe","Directory"],["signIn","Sign in"],["phone","Approve"],["check","Active"],["reset","Reset"]])}
    <p class="meta"><a href="/?run=${run}"><code>${esc(origin)}/?run=${esc(run)}</code></a>${glyph("info","Runs live in memory · A restart clears them · Anyone with local access can read a run")}
      ${glyph("shield","Synthetic data only")}</p>
    <div class="grid">
      ${card("code","Checkout","Node 26 and pnpm",code("pnpm install --frozen-lockfile\npnpm start"))}
      ${card("globe","Embedded browser","Use this separate session for a trusted desktop app that embeds sites in a frame. Replace the first address with its exact loopback origin. Open the printed directory in the app. The frame must allow scripts, forms and the site’s own origin. Only the named run can appear in this app. Other runs, API responses and the normal simulator still refuse framing.",code("pnpm start:frame http://127.0.0.1:5173 demo"))}
      ${card("play","Test in Grace","Serve a compiled Grace desktop web build on the loopback origin below. Use this command with its exact address. Chrome opens Internet, visits each of the 17 sites in the app, completes the local challenge, searches and reopens each result page. The test starts and stops its own simulator.",code("pnpm test:grace http://127.0.0.1:5196"))}
      ${card("phone","Android test browser","Start the HTTPS server with OpenSSL 3 or later. Check the temporary caFile against caFileSha256 for PEM or caSha256 for DER. Trust it only in a disposable debug build. In another terminal, forward the port to your test device and open the reported loopback URL. After the test, remove the mapping and stop the server.",code("pnpm start:device")+code("adb reverse --no-rebind tcp:4479 tcp:4479")+code("adb reverse --remove tcp:4479"))}
      ${card("play","Test in an Android WebView","Set ANDROID_HOME. Install JDK 21, platform and build tools for SDK 36, platform-tools, cmdline-tools/latest, unzip, the Android emulator and the default Android 35 image matching the host CPU. Start the first command here. In another terminal export the certificate and ABI here. Run the matching build command in Alpha or Grace. Return here and substitute the APK path printed by your build. The test verifies the issuer and starts a temporary device. In a fresh read-only run it opens all 17 sites, approves each demo challenge, searches, and checks the selected result in the WebView and in saved state. Add --hold to explore a fresh directory with all sites signed out.",code("PORT=0 node qa/device.mjs > session.json")+code('export TWINS_CERT="$(node qa/android.mjs --certificate session.json)"')+code("export TWINS_ABI=$(node -p 'process.arch === \"arm64\" ? \"arm64-v8a\" : \"x86_64\"')")+code('pnpm android:twins "$TWINS_CERT"')+code('pnpm --filter @repo/app android --abi "$TWINS_ABI" --website-twins "$TWINS_CERT"')+code("pnpm test:android alpha session.json /path/to/alpha-debug.apk\npnpm test:android grace session.json /path/to/grace-debug.apk"))}
      ${card("braces","Vibestack 0.5.0","Run these commands in this checkout to manage the website server. From another project, use the discovery command while the server is running.",code("pnpm exec vibestack emulate start websites\npnpm exec vibestack emulate twins --run " + run + " --json\npnpm exec vibestack emulate stop websites"))}
      ${card("archive","Archive","vibestack-websites.tar.gz omits the ten go-to-market providers · Both need only Node",code("shasum -a 256 -c vibestack-emulators.tar.gz.sha256\nmkdir websites && tar -xzf vibestack-emulators.tar.gz -C websites\ncd websites && node qa/portable.mjs && node src/cli.ts"))}
      ${card("archive","Share the offline library","Run from the source checkout with Node 26, pnpm, Chrome and OpenSSL 3. Send the complete dist/share directory. It contains both archives, hashes, the searchable site and API catalog, and QA reports. Open index.html locally.",code("pnpm share\ncd dist/share && shasum -a 256 -c SHA256SUMS"))}
      ${card("play","Browser journeys","Use Chrome and OpenSSL 3 or later with the checkout or either archive. Open dist/browser.html to filter the recorded steps by site, control, story or response. The JSON includes the controls, bindings and observed states.",code("pnpm install\npnpm test:browser"))}
      ${card("target","Compare public controls","Use Chrome to check the saved public selectors, then inspect their local tags, attributes, dimensions and parent elements in dist/fidelity.html. Use dist/touch.html to compare a 390 × 844 touch viewport, inspect tap points and filter differences. Results cover the listed pages and controls.",code("pnpm evidence\npnpm fidelity"))}
      ${card("check","Smoke test","Needs Chrome and Puppeteer",code("node qa/consumer.mjs gmail --run " + run + " --tasks --json\npnpm twins --browse --run " + run + " --json"))}
    </div></section>
    <section id="websites" class="panel">${heading("grid","Website actions",[["/api/catalog?run=" + run,"JSON catalog","braces"]])}
    ${stats([["globe","Sites",sites.length],["list","Site and action combinations",sites.reduce((n,s) => n + s.actions.length,0)],
      ["check","Completed tasks",sites.filter(site => taskFor(site,run,current(site.id).state).completed).length]])}
    ${matrix.join("")}</section>
    <section id="apps" class="panel">${heading("target","Connect a browser agent",[["/api/tasks?run=" + run,"Task list","list"]])}
    ${device ? "<p>This HTTPS session is for your test browser. Start <code>pnpm start</code> on the host for the CLI examples below. The HTTP server has separate runs.</p>" : ""}
    <div class="grid">
      ${card("settings","Environment","The app may run code from this directory · Use a trusted checkout on the browser’s host",code("export VIBESTACK_EMULATORS_DIR=/absolute/path/to/vibestack-emulators\nexport VIBESTACK_TWINS_URL=" + shellOrigin),"lock")}
      ${integrations.map(([name,iconName,command,note]) => card(iconName,name,note,code(command))).join("")}
    </div></section>
    <section id="practice" class="panel">${heading("target","App browser practice")}
    <p>Use a trusted emulator checkout or archive at <code>a10781f</code> or later for all apps. Alpha, Grace, Eliza and AutoGTM also support <code>68940d2</code>. Set both variables above and run one command in the app’s checkout. The app reads the attached run’s catalog and restrictions. It opens a browser on a fresh local simulator without calling a model and resets the simulator afterward. The attached run stays unchanged.</p>
    <p>Replace <code>gmail</code> to search another site or omit the selection for all sites. Billworld defaults to Chase, Gmail, Google and Spotify. For SlopDotCash and Billworld, run <code>--tasks</code> separately with the practice variable unset.</p>
    <p>To allow each selected task’s final action once on the temporary simulator, change the prefix to <code>VIBESTACK_TWINS_PRACTICE=approve-local</code>. Restricted sites stay read-only. In AutoGTM, Craigslist stays read-only. Keep approvals with the person for any other browser session.</p>
    <p>Read <code>data.practice.results</code> in Alpha, Grace, SlopDotCash and Slop.tech, or <code>practice.results</code> in Eliza, AutoGTM, The Network and Billworld.</p>
    <div class="grid">
      ${card("play","Alpha, Grace and SlopDotCash","Alpha and Grace use their pinned walkthrough engines. SlopDotCash uses Puppeteer and Chrome.",code("VIBESTACK_TWINS_PRACTICE=read-only pnpm -s cli emulate twins gmail --run app-demo --browse --json"))}
      ${card("play","Eliza","Requires Eliza’s OS package with the qa:twins command.",code("VIBESTACK_TWINS_PRACTICE=read-only pnpm -s --filter @elizaos/os qa:twins gmail --run app-demo --browse --json"))}
      ${card("play","AutoGTM","Use a version that reads the trusted checkout. If the app bundles the emulators, check its pinned version.",code('VIBESTACK_TWINS_PRACTICE=read-only pnpm -s gtm twins \'{"sites":["gmail"],"run":"app-demo","browse":true}\''))}
      ${card("play","The Network","Use the app’s Playwright Chromium. Keep --websites and --browse together. The runner prints JSON automatically.",code("VIBESTACK_TWINS_PRACTICE=read-only pnpm -s run test:browser-agents --websites --browse --run app-demo gmail"))}
      ${card("play","Slop.tech","Use Chrome and the emulator package’s Puppeteer Core dependency.",code("VIBESTACK_TWINS_PRACTICE=read-only pnpm -s cli twin websites gmail --run app-demo --browse --json"))}
      ${card("play","Billworld","Keep the separator after twins so npm passes the browser flags to Billworld.",code("VIBESTACK_TWINS_PRACTICE=read-only npm run --silent twins -- gmail --run app-demo --browse --json"))}
    </div></section>
    <section id="http" class="panel">${heading("braces","Use the same data over HTTP")}
    ${stats([["globe","Shared HTTP routes",apiRoutes.length,"/api/providers?run=" + run],["server","Standalone API servers",serviceCatalog.services.length,"/registry?run=" + run + "#servers"],
      ["book","Source references",upstream.entries.length,"/registry?run=" + run + "#sources"]])}
    <table><tbody>
      <tr><th scope="row">${glyph("list","Catalog")}</th><td><a href="/api/catalog?run=${run}"><code>GET /api/catalog</code></a></td></tr>
      <tr><th scope="row">${glyph("user","Run")}</th><td><code>?run=${esc(run)}</code> <code>x-vibestack-namespace: ${esc(run)}</code>${glyph("info","1–64 letters, digits, underscores or hyphens · Omitted: default")}</td></tr>
      <tr><th scope="row">${glyph("external","Result links")}</th><td><code>GET /api/{site}/state?run=${run}</code>${glyph("info","After sign-in, open results[].links.item for an X or Facebook post, Instagram photo, TikTok clip, YouTube video, Spotify track or Wikipedia article. A links.profile address opens the creator. Each address includes the run.")}</td></tr>
      <tr><th scope="row">${glyph("messages","Message links")}</th><td><code>messages[].links.list</code> <code>messages[].links.thread</code>${glyph("info","Open the list or an individual conversation in the same run. Opening a thread marks it read. Reloading an open thread keeps its existing replies. Gmail also accepts #inbox/m2, #starred and #search/Revised+itinerary on mail/u/0/.")}</td></tr>
      <tr><th scope="row">${glyph("lock","Concurrent edits")}</th><td><code>"version"</code> ${icon("arrow")} <code>409</code>${glyph("info","Send the latest state’s version · On 409 reload the state before retrying · A cart change clears the review")}</td></tr>
      <tr><th scope="row">${glyph("eye","Read-only")}</th><td><code>POST /api/policy?run=research {"readOnlySites":["craigslist"]}</code>${glyph("info","Restrictions last for the life of the server and survive resets")}</td></tr>
    </tbody></table>
    ${code(`base=${shellOrigin}/api/gmail
run=mail-example-$$
for data in '{"action":"signIn"}' '{"action":"verify","approved":true}' '{"action":"search","q":"observatory"}' '{"action":"readMessage","item":"m1"}' '{"action":"reply","text":"Friday works for me."}'
do
  curl --fail-with-body --json "$data" "$base/actions?run=$run" || break
done
curl --fail-with-body "$base/state?run=$run"
curl --fail-with-body --json '{}' "$base/reset?run=$run"`)}</section>
    <section id="qa" class="panel">${heading("check","Verify a checkout",[["/references?run=" + run,"Public references","code"],["/api/references","Reference data as JSON","braces"],["/marks/index.json","Directory artwork sources","image"]])}
    <table><tbody>${checks.map(([command,name,label,output]) => `<tr><th scope="row"><code>${esc(command)}</code></th><td>${glyph(name,label)}${output ? ` <code>${esc(output)}</code>` : ""}</td></tr>`).join("")}</tbody></table>
    </section>`)
}
