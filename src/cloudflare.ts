import { readFileSync } from "node:fs"
import { esc } from "./ui.ts"

const folder = new URL("../emulators/cloudflare/",import.meta.url)
const read = (file: string) => readFileSync(new URL(file,folder),"utf8")
const shell = read("dns.html")
const brand = shell.match(/<a aria-label="Cloudflare Docs"[^>]*>[\s\S]*?<\/a>/)?.[0]
if (!brand) throw new Error("Missing documentation home link")
export const docsBrand = brand.replace('href="/?run=__RUN__"','href="/sites/cloudflare/dns/?run=__RUN__"')
const mobile = shell.match(/<div class="border-border bg-background\/95 [^>]*><nav data-nb-mobile-toc=[\s\S]*?role="none"><\/div>/)?.[0]
if (!mobile) throw new Error("Missing documentation table of contents")
const jump = mobile
export function docsSections(sections:string[][]) {
  const options = sections.map(([id,label])=>`<option value="${esc(id)}">${esc(label)}</option>`).join("")
  return jump.replace(/<option value="features">[\s\S]*?(?=<\/select>)/,()=>options)
}
const topics = JSON.parse(read("topics.json")) as Record<string,[path:string,title:string,description:string]>
const text = read("overview.txt").trim()
const assets = new Map(["logo.svg","inter.woff2","mono.woff2"].map(name => [
  "/sites/cloudflare/dns/"+name,
  {type:name.endsWith(".svg") ? "image/svg+xml" : "font/woff2",body:readFileSync(new URL(name,folder))}
]))

export function docsAsset(path: string) {
  return assets.get(path)
}

const anchors = [["_top","Cloudflare DNS"],["features","Features"],["related-products","Related products"]]
const options = anchors.map(([id,label]) => `<li><a href="#${id}">${label}</a></li>`)
for (const [id,[path,title,description]] of Object.entries(topics)) {
  const local = path.startsWith("/dns/") ? path : ""
  options.push(`<li id="${esc(id)}" data-path="${esc(path)}"><a href="#${esc(id)}">${esc(title)}</a>${local ? `<code>${esc(local)}</code>` : ""}<p>${esc(description)}</p></li>`)
}
const search = `<dialog id="docs-search" aria-label="Search documentation">
  <div><input type="search" aria-label="Search documentation" placeholder="Search documentation..." autocomplete="off" maxlength="150">
    <button type="button" data-doc-close aria-label="Close search">Esc</button></div>
  <p role="status"></p><ul>${options.join("")}</ul>
</dialog>`

// spec/index.md, "Story: Find and select"
export function dnsOverview(run: string) {
  const dashboard = "/sites/cloudflare/?run="+run
  return `<a class="skip-docs" href="#main-content">Skip to content</a>
  <div class="dns-guide" data-story='spec/index.md, "Story: Find and select"' data-quint="search">
  ${shell.replaceAll("__RUN__",run).replace("__SEARCH__",() => search)}
  <dialog id="doc-summary" aria-labelledby="summary-title">
    <div><h2 id="summary-title"></h2><button data-doc-close type="button" aria-label="Close preview">Esc</button></div>
    <code></code><p></p><a href="${dashboard}">Open dashboard</a>
  </dialog>
  <dialog id="markdown" aria-label="Page as Markdown">
    <div><h2>Cloudflare DNS</h2><button data-doc-close type="button" aria-label="Close Markdown">Esc</button></div>
    <textarea readonly rows="18" aria-label="Page as Markdown">${esc(text)}</textarea>
  </dialog>
  <footer>Adapted from Cloudflare Docs · developers.cloudflare.com/dns/ · CC BY 4.0 · Local navigation and summaries · <a href="/sites/cloudflare/about/?run=${run}">About Cloudflare</a></footer>
  </div><script src="/controls.js" defer></script>`
}

type Topic = [path:string,title:string,description:string]
const lettering = brand.match(/<svg viewBox="0 0 719 59" fill="none" role="img" aria-label="Cloudflare" class="[^"]*"[\s\S]*?<\/svg>/)?.[0]
if (!lettering) throw new Error("Missing Cloudflare wordmark")
const wordmark = lettering.replace(/ role="img" aria-label="Cloudflare" class="[^"]*"/,' aria-hidden="true" focusable="false" class="cf-home-wordmark"')
const library = (Object.values(topics) as Topic[]).filter(([path,title]) => path.startsWith("/") && !title.includes("↗"))
const glyph = (body: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`
const chevron = glyph('<path d="m7 10 5 5 5-5"/>')
const globe = glyph('<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>')
const magnifier = glyph('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>')
const bars = glyph('<path d="M4 8h16M4 16h16"/>')
const searchable = (topic: Topic) => topic.join(" ").toLowerCase()

// spec/index.md, "Story: Find and select"
export function cloudflareHome(run: string, query: string) {
  const own = "/sites/cloudflare/about/?run="+run
  const dashboard = "/sites/cloudflare/?run="+run
  const docs = "/sites/cloudflare/dns/?run="+run
  const find = (term: string) => esc(own+"&q="+encodeURIComponent(term)+"#search-results")
  const story = `data-story='spec/index.md, "Story: Find and select"' data-quint="search"`
  const menus: [string,[string,string,string][]][] = [
    ["Products",[["DNS","Authoritative DNS documentation for the sample zones",docs],["Dashboard","Add and edit records in this run",dashboard],
      ["DNS Firewall","Cache and shield upstream nameservers",find("firewall")],["Registrar","Domain registrations and renewals",find("registrar")]]],
    ["Solutions",[["Private networks","Proxy public hostnames to private origins",find("private")],["Email records","MX, SPF, DKIM and DMARC setup",find("email")],
      ["Enterprise DNS","Foundation DNS and advanced nameservers",find("foundation")]]],
    ["Resources",[["Documentation","The Cloudflare DNS overview",docs],["Get started","Set up Cloudflare DNS for a domain",find("get started")],
      ["Troubleshooting","Fix common DNS issues",find("troubleshoot")],["Changelog","Recent DNS updates",find("changelog")]]]
  ]
  const links = (entries: [string,string,string][]) => `<ul class="cf-home-links">${entries.map(([label,note,href]) =>
    `<li><a href="${href}">${label}</a><p>${note}</p></li>`).join("")}</ul>`
  const pricing = `<p>Plans and payments are not part of this offline simulation. The sample zones in this run are ready to use at no cost.</p><a href="${dashboard}">Open dashboard</a>`
  const sales = `<p>Sales conversations are not part of this offline simulation, and no contact details are collected here.</p><a href="${docs}" aria-label="Read the DNS documentation">Read the DNS documentation</a>`
  const row = (topic: Topic) => `<li data-search="${esc(searchable(topic))}"><a href="${docs}">${esc(topic[1])}</a><code>${esc(topic[0])}</code><p>${esc(topic[2])}</p></li>`
  const asked = query.trim()
  const terms = asked.toLowerCase().split(/\s+/)
  const found = asked ? library.filter(topic => terms.every(term => searchable(topic).includes(term))) : []
  const results = asked ? `<section id="search-results" class="cf-home-results" tabindex="-1" aria-labelledby="search-results-title" ${story}>
      <h2 id="search-results-title">${found.length} documentation ${found.length === 1 ? "topic" : "topics"} for “${esc(asked)}”</h2>
      ${found.length ? `<ul class="cf-home-topics">${found.slice(0,24).map(row).join("")}</ul>${found.length > 24 ? "<p>Showing the first 24. Add a word to narrow the list.</p>" : ""}`
        : "<p>No local documentation matches. Try DNSSEC, nameservers or proxy.</p>"}
    </section>` : ""
  return `<div class="cf-home">
  <a class="cf-home-skip" href="#main-content">Skip to content</a>
  <header class="pointer-events-none absolute top-0 right-0 left-0 z-50 mx-auto w-full transition-colors duration-200 ease-out hover:z-50 md:fixed md:border-b-0 md:bg-transparent border-transparent bg-transparent">
    <div class="cf-home-header">
      <div class="cf-home-brand">
        <a id="nav-logo-button" href="${own}" aria-label="Cloudflare"><img id="nav-logo-icon" src="/sites/cloudflare/dns/logo.svg" alt="" width="57" height="26"><div id="nav-logo-text">${wordmark}</div></a>
      </div>
      <div class="cf-home-navigation"><astro-island><div id="nav-container"><div>
        <nav aria-label="Main navigation"><div><div id="header-navigation"><ul>
          ${menus.map(([name,entries]) => `<li><button type="button" aria-expanded="false" aria-controls="cf-home-${name.toLowerCase()}">${name}${chevron}</button>
            <div id="cf-home-${name.toLowerCase()}" class="cf-home-panel" tabindex="-1" hidden>${links(entries)}</div></li>`).join("")}
          <li><button type="button" aria-expanded="false" aria-controls="cf-home-pricing">Pricing</button><div id="cf-home-pricing" class="cf-home-panel cf-home-note" tabindex="-1" hidden>${pricing}</div></li>
        </ul></div></div></nav>
      </div></div></astro-island></div>
      <div class="cf-home-actions"><div id="nav-action-buttons">
        <astro-island>
          <details class="cf-home-locale"><summary role="button" aria-label="Language: English" aria-expanded="false" aria-controls="_r54R_0_-panel">${globe}</summary>
            <section id="_r54R_0_-panel" tabindex="-1" aria-label="Language"><small>Language</small><p>English (United States)</p><p>This offline copy is available in English only.</p></section></details>
        </astro-island>
        <astro-island>
          <div class="cf-home-account">
            <a id="nav-login-button" href="${dashboard}">Login</a>
            <details class="cf-home-sales"><summary id="nav-contact-sales-button" role="button" aria-expanded="false">Contact sales</summary>
              <section tabindex="-1" aria-label="Contact sales" class="cf-home-note">${sales}</section></details>
          </div>
          <div><button type="button" id="cf-home-search-button" aria-label="Search Cloudflare" aria-haspopup="dialog">${magnifier}</button></div>
          <button type="button" class="cf-home-menu-button" aria-label="Open menu" aria-expanded="false" aria-controls="cf-home-menu">${bars}</button>
        </astro-island>
      </div></div>
    </div>
    <div id="cf-home-menu" class="cf-home-menu" tabindex="-1" hidden>
      ${menus.map(([name,entries]) => `<h2>${name}</h2>${links(entries)}`).join("")}
      <h2>Pricing</h2><div class="cf-home-note">${pricing}</div>
      <h2>Contact sales</h2><div class="cf-home-note">${sales}</div>
    </div>
  </header>
  <dialog id="cf-home-search" aria-label="Search Cloudflare">
    <form role="search" action="/sites/cloudflare/about/#search-results" method="get" ${story}>
      <input type="hidden" name="run" value="${run}">
      <div>${magnifier}<input type="search" name="q" aria-label="Search documentation" placeholder="Search documentation topics" value="${esc(asked)}" autocomplete="off" maxlength="100" required>
        <button type="submit">Search</button><button type="button" data-cf-close aria-label="Close search">Esc</button></div>
      <p role="status"></p>
      <ul class="cf-home-topics">${library.map(row).join("")}</ul>
    </form>
  </dialog>
</div>
<main class="cf-home" id="main-content" tabindex="-1">
  <div>
    <section id="home-hero"><div>
      <div class="cf-home-frame">
        <div class="cf-home-stage">
          <div class="cf-home-content">
            <div class="cf-home-intro">
              <h1 class="home-hero-title text-light-foreground max-w-[1080px] self-start text-left text-balance md:self-center md:text-center">Everything we learned from powering 20% of the Internet—yours by default</h1>
              <div><p>One platform for your apps, agents, and workforce.<br>Secure your sites and manage DNS from one dashboard.</p></div>
              <a class="cf-home-start" href="${dashboard}"><span>Start building for free</span></a>
            </div>
          </div>
        </div>
      </div>
    </div></section>
    ${results}
  </div>
</main>
<div class="cf-home">
  <footer>Local simulation · <a href="${docs}">DNS documentation</a></footer>
</div><script src="/controls.js" defer></script>`
}
