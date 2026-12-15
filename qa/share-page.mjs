import { esc } from "../src/ui.vibe"
import { hash, mark, style } from "./report-ui.mjs"

const css = style + `
a{color:#00604c;text-decoration-thickness:1px;text-underline-offset:3px}
a:focus-visible{outline-offset:4px}
header{background:#102638}
header p{max-width:66ch}
header nav,article nav,footer nav,.links{display:flex;flex-wrap:wrap;gap:7px 18px;align-items:center}
header nav{margin-top:20px}
header nav a{color:#bcf7df}
h2,h3{letter-spacing:-.025em;line-height:1.27}
h2{font-size:22px;margin:28px 0 12px}
h3{font-size:18px;margin:0}
p{margin:7px 0}
pre{background:#f2f6f9;padding:10px 14px;border-radius:7px;line-height:1.5;overflow:auto;margin:10px 0}
code{overflow-wrap:anywhere}
pre code{color:#153651;line-height:1.7;font-size:13px}
.packages,.get-started{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.packages article,.get-started,article.site,.services{background:white;border:1px solid var(--line);border-radius:12px}
.packages article{padding:18px;display:grid;gap:8px}
.packages p,.get-started p{font-size:14px;color:var(--muted);margin:0}
.get-started{padding:14px 18px;margin-top:12px;gap:12px 26px}
.packages .links{margin-top:6px}
.primary{background:#087459;color:white;border-radius:7px;padding:9px 13px;font-size:14px;font-weight:650;text-decoration:none}
.primary:hover{background:#045540}
.links a{overflow-wrap:anywhere}
.links span{margin-left:auto;font-size:13px;color:var(--muted)}
nav.reports{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
nav.reports a{background:#e6f4ef;padding:14px;border:1px solid #bee0d2;border-radius:11px;font-size:15px;font-weight:670}
nav.reports span{display:block;color:#41576c;font-size:13px;font-weight:400;margin-top:6px}
.filters{margin-bottom:6px}
.filters label:first-child{max-width:520px}
.filters input{width:100%}
output{margin:9px 0 14px}
#sites{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.site{display:flex;flex-direction:column;min-width:0;overflow:hidden}
.site figure{background:#f1f4f8;margin:0;border-bottom:1px solid var(--line);position:relative}
.site img.shot{object-fit:cover;object-position:top;aspect-ratio:16/8;width:100%;height:auto;display:block}
.site .phone{position:absolute;right:10px;bottom:9px;width:18%;aspect-ratio:390/844;border:2px solid #273749;border-radius:6px;background:white;box-shadow:0 3px 12px #00122228}
.site .phone img{display:block;width:100%;border-radius:4px}
.site .body{padding:15px;display:flex;flex-direction:column;gap:10px;flex:1}
.site h3{display:flex;align-items:center;gap:11px}
#x h3 .brand{background:#101416;padding:5px;border-radius:6px}
.site nav{font-size:14px;gap:3px 13px}
.site nav a{line-height:26px}
.site p{font-size:13px;color:var(--muted);margin:0}
.site details{margin:auto 0 0;border:none}
.site summary{padding:5px 0;font-weight:600;font-size:14px;justify-content:space-between}
.site details code{line-height:1.55;margin:5px 0}
.site footer{margin:0}
.site footer a{font-size:14px;font-weight:620}
.services{padding:0 15px}
.services details{margin:0;border:none;border-bottom:1px solid #e7edf1;border-radius:0}
.services details:last-child{border:none}
.services summary{padding:11px 0;min-width:0;gap:8px}
.services summary strong{overflow-wrap:anywhere}
.services summary span{min-width:0;font:12px/1.5 ui-monospace,monospace;color:var(--muted);overflow-wrap:anywhere}
.services summary:after{flex-shrink:0}
.services p{font-size:13px;color:var(--muted)}
:target{scroll-margin-top:12px}
article:target,.services details:target{outline:2px solid #22886f}
[hidden]{display:none!important}
@media(max-width:940px){#sites,nav.reports{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:660px){
  .packages,.get-started,#sites{grid-template-columns:minmax(0,1fr)}
  .get-started>div,.get-started,.packages article{min-width:0}
  .packages .links{gap:10px}
  .filters{grid-template-columns:minmax(0,1fr) auto}
  .filters label:first-child,.filters button{grid-column:auto}
  nav.reports{gap:8px}
  nav.reports a{padding:11px}
  .services summary span{display:none}
}
`

const script = `
const input = document.querySelector("#filter")
const count = document.querySelector("#count")
const cards = [...document.querySelectorAll("[data-find]")]
function filter() {
  const terms = input.value.toLowerCase().split(/\\s+/).filter(Boolean)
  let sites = 0
  let services = 0
  for (const el of cards) {
    el.hidden = !terms.every(term=>el.dataset.find.includes(term))
    if (!el.hidden) el.classList.contains("site") ? sites++ : services++
  }
  document.getElementById("site-list").hidden = !sites
  document.getElementById("api-list").hidden = !services
  count.textContent = sites || services ? sites+(sites===1?" website":" websites")+" · "+services+(services===1?" API service":" API services") : "No matches. Try a website, action or service name."
}
document.querySelector(".filters").hidden = false
document.querySelector("#clear").addEventListener("click",()=>{input.value="";filter();input.focus()})
input.addEventListener("input",filter)
filter()
function jump() {
  const target = document.getElementById(location.hash.slice(1))
  if (!target) return
  if (target.hidden || target.closest("[hidden]")) {
    input.value=""
    filter()
  }
  if (target.tagName==="DETAILS") target.open=true
  target.scrollIntoView({block:"start"})
}
window.addEventListener("hashchange",jump)
jump()
`

const words = (...values) => esc(values.flat().join(" ").toLowerCase())
const command = text => `<pre tabindex="0"><code>${esc(text)}</code></pre>`
const local = "http://127.0.0.1:4319"

function site({ id,title,path,actions,steps,desktop,mobile,visible,home,practice }) {
  const href = "gallery/index.html#" + id
  return `<article class="site" id="${id}" data-find="${words(id,title,actions,steps.map(step=>step.control))}">
    <figure><a href="${href}" aria-label="View ${esc(title)} screenshots">
      <img class="shot" src="gallery/${home[0]}" loading="lazy" alt="" width="1440" height="900">
      <span class="phone"><img src="gallery/${home[1]}" loading="lazy" alt=""></span></a></figure>
    <div class="body">
    <h3>${mark(id)}${esc(title)}</h3>
    <nav aria-label="${esc(title)} evidence">
      <a href="${href}">${visible} views</a>
      <a href="browser.html#${id}">${steps.length} steps</a>
      <a href="fidelity.html#${id}">${desktop} desktop</a>
      ${mobile.map(row => `<a href="touch.html#${row.key}">${row.count} mobile${mobile.length > 1 ? " · "+esc(row.view) : ""}</a>`).join("")}
    </nav>
    <details><summary>${actions.length} tested actions</summary>
      <code>${esc(actions.join(" · "))}</code>
      <p>Read-only practice</p><code>${esc(practice.read.join(" → "))}</code>
      <p>Local practice</p><code>${esc(practice.local.join(" → "))}</code>
    </details>
    <footer><a href="${local}${esc(path)}?run=shared" rel="noreferrer">Open local ${esc(title)} ↗</a></footer>
    </div></article>`
}

function service({service,baseUrlEnv,startCommand,port,kind,full,environment}) {
  return `<details id="api-${service}" data-find="${words(service,Object.keys(environment),kind,startCommand)}">
    <summary><strong>${esc(service)}</strong><span>${esc(baseUrlEnv)}</span><span>${port}</span></summary>
    <p>${full?"Full package":"Both packages"} · ${esc(kind)}</p>
    ${command("PORT="+port+" "+startCommand)}<p>Point the calling application at this service</p>
    ${command(Object.entries(environment).map(([key,value]) => key+"="+value).join("\n"))}
    </details>`
}

export function sharePage({ instant,sites,services,archives,tests,actions,frames,desktop,mobile,source }) {
  const stats = [["Websites",sites.length],["API services",services.length],["Site and action pairs",actions],["Synthetic views",frames]]
  const reports = [["gallery/index","Gallery",frames+" desktop and phone views"],["browser","Browser journeys",tests+" passing tests"],
    ["fidelity","Desktop controls",desktop.recorded+" public DOM paths"],["touch","Mobile controls",mobile.geometry+" of "+mobile.checks+" within 1 CSS pixel"]]
  return `<!doctype html>
  <html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file: data:; style-src 'sha256-${hash(css)}'; script-src 'sha256-${hash(script)}'; base-uri 'none'; form-action 'none'">
  <title>Website and API emulators · Vibestack</title><style>${css}</style></head>
  <body><header><div>
  <div class="brandline"><b>V</b> Vibestack · Local simulations <time datetime="${instant}">${instant.slice(0,16).replace("T"," ")} UTC</time></div>
  <h1>Website and API emulators</h1>
  <p>Explore the offline screenshots and test results, or run the interactive websites on your computer. All accounts, verification prompts, purchases and messages use local test data.</p>
  <nav><a href="#start">Get started</a><a href="#checks">Test reports</a><a href="#explore">Find a website or API</a><a href="#api-list">API commands</a></nav>
  </div></header>
  <main><dl class="metrics">${stats.map(([label,n])=>`<div><dt>${label}</dt><dd>${n}</dd></div>`).join("")}</dl>
  <h2 id="start">Run a local copy</h2>
  <div class="packages">${archives.map(({name,full,size,services})=>`<article><h3>${full?"Full package":"Website package"}</h3>
    <p>${sites.length} websites and ${services} APIs${full?", including the go-to-market services.":" for browser and app tests."}</p>
    <div class="links"><a class="primary" href="${name}" download>Download ${full?"full":"websites"}</a><a href="${name}.sha256">SHA-256</a><span>${(size/1048576).toFixed(1)} MiB</span></div></article>`).join("")}</div>
  <section class="get-started"><div><h3>1. Start the server</h3>
    <p>Extract either archive in a new directory. Run from that directory with Node 26 or later. The server needs no install or model.</p>
    ${command("node src/cli.ts")}
    <nav class="links"><a href="${local}/?run=shared" rel="noreferrer">Open the local directory ↗</a><a href="${local}/guide?run=shared" rel="noreferrer">Agent setup ↗</a></nav></div>
    <div><h3>2. Connect a browser agent</h3>
    <p>In a second terminal, use the extracted directory to list tasks. You can pass these URLs and instructions to a browser agent.</p>
    ${command("node qa/consumer.mjs --run shared --tasks --json")}
    <p>With Chrome and pnpm installed, run Puppeteer in a separate session that resets after the checks.</p>${command("pnpm install\npnpm twins --browse --run shared")}</div></section>
  <h2 id="checks">Test reports</h2>
  <nav class="reports" aria-label="Test reports">${reports.map(([path,title,note])=>`<a href="${path}.html">${title}<span>${note}</span></a>`).join("")}</nav>
  <p class="meta">Public DOM measurements cover selected controls. Complete visual or signed-in equivalence remains unverified. Only the launch links require a running server.</p>
  <h2 id="explore">Explore</h2>
  <div class="filters" hidden><label>Find a website, action or API<input id="filter" type="search" placeholder="Try checkout, Gmail or Redis" autocomplete="off"></label><button type="button" id="clear">Clear search</button></div>
  <output id="count" for="filter"></output>
  <section id="site-list"><h2>Websites</h2><div id="sites">${sites.map(site).join("")}</div></section>
  <section id="api-list"><h2>API commands</h2>
    <p>Start a service in the extracted directory. Each one listens on its own loopback port.</p>
    <div class="services">${services.map(service).join("")}</div>
  </section>
  <footer><nav><a href="catalog.json">Machine-readable catalog</a><a href="SHA256SUMS">Verify files</a></nav>
    <span>Build inputs · SHA-256</span><code>${source}</code></footer>
  </main><script>${script}</script></body></html>`
}
