import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

type Graphic = { key: string, file: string, sha256: string }
const base = new URL("../emulators/controls/",import.meta.url)
const icons = new Map<string,string>()
const files = JSON.parse(readFileSync(new URL("index.json",base),"utf8")) as Graphic[]
for (const {key,file,sha256} of files) {
  if (!/^[a-z]+-[0-9]+\.svg$/.test(file) || icons.has(key)) throw new Error("Invalid graphic entry.")
  const svg = readFileSync(new URL(file,base),"utf8")
  if (createHash("sha256").update(svg).digest("hex") !== sha256 || /<\/?(?!svg\b|path\b|g\b|rect\b|circle\b|title\b|ellipse\b|polygon\b|line\b|polyline\b)[a-z]|\s(?:on\w+|src|href|style|xlink:href)=|url\(/i.test(svg))
    throw new Error("Unexpected content in " + file)
  icons.set(key,svg)
}

export function graphic(key: string) {
  const svg = icons.get(key)
  if (!svg) throw new Error("Missing graphic " + key)
  return svg
}

type Form = (action: string,label: string,fields?: string,style?: string) => string
type Control = (action: string,label: string) => string

// spec/index.md, "Story: Find and select"
export function searchIcon(button: string, name: string) {
  const symbol = name === "youtube-find" ? `<span class="ytIconWrapperHost"><span class="yt-icon-shape ytSpecIconShapeHost"><div>${graphic(name)}</div></span></span>` : graphic(name)
  return button.replace("Search</button>",() => `<span class="only-at">Search</span>${symbol}</button>`)
}

export function googleControls(input: string, control: string, select: string) {
  const icon = searchIcon(control.slice(0,control.indexOf("<input")),"google-find")
  const submit = control.slice(control.indexOf("<input"))
  const lucky = select.replace('<button type="submit"',`<input id="gbqfbb" class="RNmpXc" type="submit" role="button" tabindex="0" value="I'm Feeling Lucky" name="btnI" aria-label="I'm Feeling Lucky" data-first-match=""`)
    .replace("Lucky</button>","")
  const tools = `<div class="dRYYxd"><div class="ywK6Rd">
    <div class="fzj3ad" role="button" tabindex="0" data-local-dialog="voice" aria-label="Search by voice">${graphic("google-voice")}</div>
    <div class="etxtjc" role="button" tabindex="0" data-local-dialog="lens" aria-label="Search by image">${graphic("google-image")}</div>
    </div></div>`
  const query = input.replace('<div class="SDkEP">',() => `<div class="SDkEP"><span class="Ty0Rrc z1asCe">${icon}</span>`)
    .replace("</textarea></div>",() => "</textarea></div>" + tools)
  return `<div class="A8SBwf">${query}<div class="FPdoLc T14B5e"><center>${submit}${lucky}</center></div></div>`
}

export function googleLayout(nav: string, search: string, form: Form, home: boolean, run: string) {
  const dialog = (id: string,title: string,words: string,note: string) =>
    `<dialog id="${id}" aria-label="${title}"><h2>${title}</h2><p>${note}</p>
      <button type="button" data-example="${words}">Use “${words}”</button>
      <button type="button" data-close-dialog="">Cancel</button></dialog>`
  const go = form("selectItem","Open first matching result",'<input type="hidden" name="item">',"first-hit")
  const brand = `<h1 id="sI1XGe" class="acUsEb lGdWHf L2xtTc sI1XGe"><span class="naW5gc uZekje">${graphic("google")}</span></h1>`
  const top = `<div class="acUsEb Qi40Vc CoM3Df" role="navigation">
    <a href="/guide?run=${run}" class="w5hRs">About</a>
    <a href="/sites/gmail/?run=${run}" class="gb_X">Gmail</a>${nav}</div>`
  return `<section class="mast plsC5e RqyYHe ${home ? "google-landing" : "google-results"}">
    ${top}${brand}${search}<div hidden>${go}</div></section>
    ${dialog("voice","Search by voice","Lantern Observatory","Practice with a sample transcript. The microphone stays off.")}
    ${dialog("lens","Search by image","Solar System","Practice with the planets example. No file is uploaded.")}`
}

export function classifiedDirectory(nav: string, search: string, post: boolean, form: Form, control: Control) {
  const group = (label: string, links: string[][]) => `<div class="cl-link-table">
    <h2>${label}</h2><div class="link-container"><div class="column">
    ${links.map(([title,word]) => {
      const id = "cl-" + title.replaceAll(" ","-")
      const item = control("search",title)
        .replace('<button type="submit"',`<a href="#${id}" data-submit="${id}" class="cl-app-anchor text-only" tabindex="0"`)
        .replace("</button>","</a>")
      const target = form("search",title,`<input type="hidden" name="q" value="${word}">`)
        .replace("<form ",`<form hidden id="${id}" `)
      return item + target
    }).join("")}</div></div></div>`
  return `<section class="cl-desktop-homepage mast">
    <div class="content">
      <div class="left">
        <div class="logo-post-group">
          <h1>☮ craigslist</h1>
          ${post ? '<a class="cl-app-anchor cl-goto-post" tabindex="0" data-focus="listing" href="#post-ad">post an ad</a>' : '<p>Read-only research</p>'}
        </div>${search}</div>
      <div class="center">
        <div class="cl-homepage-top-banner"><div class="location">SF bay area</div>${nav}</div>
        <div class="cl-groups">
          ${group("📚 for sale",[["bikes","bicycle"],["furniture","desk"],["sporting","camp"],["all for sale",""]])}
          ${group("🛠 by condition",[["with lights","lights"],["two drawers","drawers"],["used once","used once"]])}
        </div></div>
      <div class="right">${group("nearby cl",[["mission","mission"],["richmond","richmond"],["sunset","sunset"]])}</div>
    </div>
  </section>`
}
