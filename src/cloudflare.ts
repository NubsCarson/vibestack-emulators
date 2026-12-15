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
  <footer>Adapted from Cloudflare Docs · developers.cloudflare.com/dns/ · CC BY 4.0 · Local navigation and summaries</footer>
  </div><script src="/controls.js" defer></script>`
}
