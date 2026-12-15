import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { esc, glyph, icon, tip } from "./ui.ts"
import { citySwitcher, cityPath, cities, directory, phoneDirectory, type RegionGroup, type City, type Section } from "./classifieds.ts"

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
  const symbol = name === "youtube-find" ? `<span class="ytIconWrapperHost"><span class="yt-icon-shape ytSpecIconShapeHost"><div>${graphic(name)}</div></span></span>` : name === "taskrabbit-find" ? `<div class="mui-1dysunn">${graphic(name)}</div>` : graphic(name)
  const text = '<span class="only-at">Search</span>'
  const content = name === "instacart-find" || name === "taskrabbit-find" ? symbol + text : text + symbol
  return button.replace("Search</button>",() => content + "</button>")
}

// spec/index.md, "Story: Find and select"
export function googleControls(input: string, control: string, select: string) {
  const split = control.indexOf("<input")
  const find = control.slice(0,split).replace("Search</button>",() =>
    `<span class="Ty0Rrc z1asCe">${graphic("google-find")}</span></button>`)
  const submit = control.slice(split)
  const lucky = select.replace('<button type="submit"',`<input id="gbqfbb" class="RNmpXc" type="submit" role="button" tabindex="0" value="I'm Feeling Lucky" name="btnI" aria-label="I'm Feeling Lucky" aria-describedby="lucky-help" data-first-match=""`)
    .replace("Lucky</button>","")
  const tools = `<div class="dRYYxd">
    <button type="button" class="icon-btn google-clear" hidden${tip("Clear")}>${icon("close")}</button>
    <div class="ywK6Rd">
      <span id="voice-hint" role="tooltip">Use a sample phrase</span>
      <div class="fzj3ad" role="button" tabindex="0" data-local-dialog="voice" aria-label="Search by voice" aria-haspopup="dialog" aria-controls="voice" aria-describedby="voice-hint">${graphic("google-voice")}</div>
      <span id="lens-hint" role="tooltip">Choose a sample image</span>
      <div class="etxtjc" role="button" tabindex="0" data-local-dialog="lens" aria-label="Search by image" aria-haspopup="dialog" aria-controls="lens" aria-describedby="lens-hint">${graphic("google-image")}</div>
    </div></div>`
  const query = input.replace('<div class="SDkEP">',() => `<div class="SDkEP"><div class="iblpc"><div class="hvhmMe">${find}</div></div>`)
    .replace('<div class="svBvU"></div>', `<span class="sr-only" role="status" id="suggestion-status"></span>
      <div class="svBvU" id="query-help">Use the arrow keys to browse suggestions. Enter accepts a suggestion. Escape closes the list.</div>`)
    .replace("<textarea ",'<textarea placeholder="" enterkeyhint="search" aria-keyshortcuts="/" aria-describedby="query-help" ')
    .replace("</textarea></div>",() => "</textarea></div>" + tools)
    .replace('data-suggestions=""','class="UUbT9 EyBRub" data-suggestions=""')
  return `<div><div class="A8SBwf">
    <span hidden id="lucky-help">Open the first match, or the first local page if nothing matches.</span>
    ${query}<div class="FPdoLc T14B5e"><center>${submit}${lucky}</center></div></div></div>`
}

function googleHeader(nav: string, run: string, store: string, home: boolean) {
  const apps = [["google","Search","png"],["youtube","YouTube","png"],["gmail","Gmail","svg"],["gcal","Calendar","svg"]]
  const tiles = apps.map(([site,title,extension]) => `<a href="/sites/${site}/?run=${run}"><img src="/marks/${site}.${extension}" alt="">${title}</a>`)
  const dots = [6,12,18].map(y => [6,12,18].map(x => `<circle cx="${x}" cy="${y}" r="1.8"/>`).join("")).join("")
  const compact = home ? `<div class="google-mobile">
    <button type="button" aria-label="Main menu" aria-expanded="false" aria-controls="google-menu" data-google-popup>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24"><path stroke="currentColor" stroke-width="2" d="M3 6h18M3 12h18M3 18h18"/></svg>
    </button>
    <div id="google-menu" class="google-popup" role="group" aria-label="Main menu" hidden>
      <a href="/guide?run=${run}">About</a>
      <a href="#store" data-local-dialog="store">Store</a>
      <a href="/sites/gmail/?run=${run}">Gmail</a>
    </div>
    <a href="#results" aria-current="page">All</a>
  </div>` : ""
  return `<div class="acUsEb Qi40Vc CoM3Df" role="navigation" aria-label="Google services">
    ${store}
    <a class="w5hRs" href="/guide?run=${run}">About</a><a class="w5hRs" href="#store" data-local-dialog="store">Store</a>
    <div class="AorTac"><div><header class="gb_y gb_2d" id="gb" role="none">
      <div class="gb_R gb_fa gb_dg gb_kg">
        <div class="gb_ea gb_fa"><a class="gb_da" aria-label="Gmail " href="/sites/gmail/?run=${run}">Gmail</a></div>
        <div class="gb_ea gb_fa"><a class="gb_da" aria-label="Search for Images " href="#lens" data-local-dialog="lens" aria-haspopup="dialog" aria-controls="lens">Images</a></div>
      </div>
      <div class="gb_L gb_Td gb_fa" id="gbwa"><div class="gb_D">
        <a class="gb_C" aria-label="Google apps" aria-expanded="false" role="button" tabindex="0" aria-controls="google-apps" data-google-popup>
          <svg class="gb_H" aria-hidden="true" viewBox="0 0 24 24">${dots}</svg></a>
        <div id="google-apps" class="google-popup" role="group" aria-label="Google apps" hidden>${tiles.join("")}</div>
      </div></div>${nav}
    </header>${compact}</div></div></div>`
}

function googleFooter(run: string, settings: string) {
  const link = (id: string, label: string) => `<a class="eQtdDf" href="#${id}" data-local-dialog="${id}">${label}</a>`
  const item = (content: string) => `<g-menu-item class="EpPYLd GZnQqe" role="none"><div class="YpcDnf OSrXXb HG1dvd" role="none">${content}</div></g-menu-item>`
  const entries = [["preferences","Search settings"],["advanced","Advanced search"],["data","Your data in Search"],["history","Search history"],["help","Search help"]]
  const menu = entries.map(([key,name]) => item(`<a role="menuitem" tabindex="-1" href="#${key}" data-local-dialog="${key}">${name}</a>`))
  return `<div class="acUsEb"><div class="Ij8KCd" role="contentinfo" aria-labelledby="google-footer">
    <h2 class="sr-only" id="google-footer">Search links and settings</h2>
    <div class="g55egf xQQEXb">
    <div class="g55egf osh6F">${link("advertising","Advertising")}${link("business","Business")}${link("how","How Search works")}</div>
    <div class="g55egf Z849od"><a class="eQtdDf" href="/guide?run=${run}#apps"><span class="ozYJF">Build, create, and do more with AI tools from Google</span></a></div>
    <div class="g55egf rWLVme">${link("privacy","Privacy")}${link("terms","Terms")}
      <span><span class="sr-only" id="google-theme-status" role="status">Dark theme: Off</span>
        <span><span id="settings-help" hidden>Use the arrow keys to move through the menu and Escape to close it.</span>
        <g-popup>
        <div class="CcNe6e" aria-expanded="false" aria-haspopup="true" role="button" tabindex="0" aria-controls="google-settings" aria-describedby="settings-help" data-google-popup><div class="JQmN7b eQtdDf" aria-controls="google-settings" aria-haspopup="true">Settings</div></div>
        <div class="UjBGL pkWBse iRQHZe google-popup" id="google-settings" hidden>
          <g-menu class="EfFKwc yTik0 PBn44e iQXTJe wplJBd" role="menu" aria-label="Settings" tabindex="-1">
            ${menu.join("")}${item('<span role="menuitem" tabindex="-1" data-local-dialog="feedback">Send feedback</span>')}
            <g-menu-item class="EpPYLd GZnQqe LGiluc" role="separator"></g-menu-item>
            ${item('<div class="y0fQ9c" id="YUIDDb" role="menuitem" tabindex="-1" data-google-theme>Dark theme: Off</div>')}
          </g-menu>
        </div>
      </g-popup></span></span>
    </div></div><div>${settings}</div></div></div>`
}

// spec/index.md, "Story: Find and select"
export function googleLayout(nav: string, search: string, form: Form, home: boolean, run: string) {
  const dialog = (id: string,title: string,body: string,art = "") =>
    `<dialog id="${id}"${id === "voice" ? ' class="H8C8bb"' : ""} aria-label="${title}">${art}<h2>${title}</h2>${body}
      <button type="button" data-close-dialog="" class="icon-btn"${tip("Cancel")}>${icon("close")}</button></dialog>`
  const example = (words: string, image = "") => `<button type="button" class="secondary" data-example="${words}">${image ? `<img src="/previews/${image}.svg" width="160" height="100" alt="">` : ""}Use “${words}”</button>`
  const go = form("selectItem","Open first matching result",'<input type="hidden" name="item">',"first-hit")
  const store = dialog("store","Store",`<p>Try shopping with the local demo catalog.</p><a href="/sites/instacart/?run=${run}">Open Instacart</a>`)
  const shortcuts = `<div id="ZnpjSd">
    <a href="#ti6dpd">Skip to search</a>
    ${home ? '<a href="#results">Skip to results</a>' : ""}
    </div>`
  const brand = `<div id="sI1XGe" class="acUsEb lGdWHf L2xtTc sI1XGe">
    ${home ? dialog("how","How Search works","<p>Search matches the title, domain and summary on each local page.</p>" + example("garden")) : ""}
    <div class="naW5gc uZekje" role="heading" aria-level="1"><span class="sr-only">Search with </span>${graphic("google")}</div></div>`
  const lens = dialog("lens","Search by image",`<p>Choose a local image to fill the search box.</p>
    <div class="lens-examples">${example("Solar System","solar")}${example("Community garden","garden")}</div>`,
    '<span class="google-art">' + graphic("google-image") + '</span>')
  const voice = dialog("voice","Search by voice","<p>Try a sample phrase without using a microphone.</p>" + example("Lantern Observatory"),
    '<span class="google-art">' + graphic("google-voice") + '</span>')
  const finder = search.replace('role="search"','role="search" autocomplete="off"')
  const advanced = form("search","Advanced Search",`<input type="hidden" name="q">
    <label>all these words<input id="as_q" type="text" required maxlength="160"></label>
    <label>site or domain<input id="as_sitesearch" type="text" placeholder="lantern.test" maxlength="100"></label>`,"stack")
  return `<div class="plsC5e RqyYHe mast ${home ? "google-landing" : "google-results"}">
    ${home ? dialog("help","Search help","<p>Press / to focus search. Use the arrow keys to choose a suggestion. Press Enter to accept it, then Enter again to search.</p>" + example("visitor")) +
      dialog("history","Search history","<p>This simulation keeps only your current search. There are no earlier searches to show.</p>") : ""}
    ${shortcuts}${googleHeader(nav,run,store,home)}${brand}
    <div class="acUsEb Q6KTif KEY6ib">${lens}${voice}${finder}</div>
    ${home ? `<div class="acUsEb gwogMd">
      ${dialog("advertising","Advertising","<p>This simulation shows only local search results. No ads are placed.</p>")}
      ${dialog("business","Business","<p>Find a sample business by name or domain.</p>" + example("bakery.test"))}
      ${dialog("privacy","Privacy","<p>Your demo query stays in this local run. Reset the run to clear it.</p>")}
      ${dialog("terms","Terms","<p>This is a local website simulation. Use only synthetic data.</p>")}
    </div>` : ""}
    <div hidden>${go}</div>
    ${home ? googleFooter(run,[
      dialog("preferences","Search settings",'<button type="button" data-google-theme>Dark theme: Off</button>'),
      dialog("advanced","Advanced search",advanced),
      dialog("data","Your data in Search",`<p>Local run ${esc(run)}</p><a href="/api/google/state?run=${run}">View the current search state</a>`),
      dialog("feedback","Send feedback",'<div class="stack"><label>Local feedback preview<textarea autocomplete="off" maxlength="500"></textarea></label><p>Nothing is sent or saved.</p><button type="button" data-close-dialog>Discard</button></div>')
    ].join("")) : ""}</div>`
}

// spec/index.md, "Story: Find and select"
export function googleSource(domain: string) {
  const name = domain.split(".")[0] ?? domain
  const tone = [...domain].reduce((sum,c) => sum + c.charCodeAt(0),0) % 3
  return `<div class="byline"><span class="favicon" aria-hidden="true" data-tone="${tone}">${esc(name.charAt(0).toUpperCase())}</span>
    <span class="source"><span>${esc(name.charAt(0).toUpperCase() + name.slice(1))}</span><cite>https://${esc(domain)}</cite></span></div>`
}

// spec/index.md, "Story: Find and select"
export function classifiedDirectory(nav: string, search: string, post: boolean, form: Form, control: Control, run:string, base:string, city:City) {
  const holder = form("search","Browse",'<input type="hidden" name="q">')
    .replace("<form ",'<form id="cl-browse" hidden ').replace(control("search","Browse"),"")
  const labels:Record<string,string> = {bikes:"bicycle",furniture:"desk",sporting:"camp", "apts / housing":"housing", "cars + trucks":"autos",
    "software / qa / dba":"software", "food / bev / hosp":"coffee", "farm + garden":"garden", "arts + crafts":"prints", "photo + video":"photo",
    "cds / dvd / vhs":"records", "marketing / pr / ad":"marketing", "event":"events", "creative":"design", "lessons":"classes"}
  function link(name:string,query=name,cls="cl-app-anchor text-only",body='<span class="label">'+esc(name)+'</span>') {
    return control("search",name)
      .replace('<button type="submit"',() => `<a tabindex="0"${cls ? ' class="'+esc(cls)+'"' : ""} href="#results" data-submit="cl-browse" data-query="${esc(query)}"`)
      .replace(">"+esc(name)+"</button>",() => ">"+body+"</a>")
  }
  function group({node,icon,title,heading,links}: Section) {
    const intro = link(title,title,heading,`<span class="emoji">${esc(icon)}</span><span class="label">${esc(title)}</span>`)
    const columns = links.map(items => '<div class="column">'+items.map(text => link(text,labels[text] ?? text)).join("")+'</div>')
    return `<div class="cl-link-table" data-section="${node}">${intro}<div class="link-container">${columns.join("")}</div></div>`
  }
  const index = directory.sections.map((sections,i) => `<div class="${["left","center","right"][i]}">${sections.map(group).join("")}</div>`).join("")
  const sections = directory.sections.flat().map(({node,title,icon}) => ({node,title:title.trim().toLowerCase(),icon}))
  const categories = phoneDirectory.sections.map(([title]) => title)
  const tabs = categories.map((title,i) => {
    const section = sections.find(item => item.title === title)
    if (!section) return ""
    const related = sections.filter(item => !categories.includes(item.title) && (item.title === "resumes" ? "jobs" : "community") === title)
    const nodes = [section,...related].map(item => item.node).join(" ")
    return `<button class="bd-tree-selector-item" type="button" role="tab" id="cl-tab-${i}" aria-controls="cl-category-links" data-sections="${nodes}" data-categories="${esc(JSON.stringify(phoneDirectory.sections[i][1]))}" aria-selected="${title === "jobs"}">
      <span class="icon icom-" aria-hidden="true">${esc(section.icon)}</span><span class="label">${esc(title)}</span></button>`
  }).join("")
  const mark = '<span aria-hidden="true" class="icon icom-"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.8"><circle cx="16" cy="16" r="14.5"/><path d="M16 1v30M5 26l11-11 11 11"/></svg></span>'
  const mobile = `<template id="cl-mobile">
    <header class="cl-header-ng"><div class="cl-left-group">
      ${link("craigslist","","cl-app-anchor icon-only cl-goto-home",mark).replace("<a ",'<a aria-label="craigslist" ')}
    </div></header>
    <div class="bd-tree-selector cl-category-picker" tabindex="-1" data-story='spec/index.md, "Story: Find and select"'>
      <div class="level-section" role="tablist" aria-label="Categories" aria-orientation="vertical">${tabs}</div>
      <div class="level-category" id="cl-category-links" role="tabpanel"></div>
    </div>
    <div class="watermark" aria-hidden="true">craigslist</div>
    <div class="footer" role="contentinfo"></div>
  </template>`
  function region(name:string,subarea = true) {
    return control("search",name).replace('<button type="submit"',() => `<button tabindex="0" class="bd-button text-only${subarea ? " cl-subarea-button" : ""}" type="button" form="cl-browse" data-query="${esc(name)}" data-submit="cl-browse"`)
      .replace(">"+esc(name)+"</button>",() => `><span>${esc(name)}</span></button>`)
  }
  const posting = cityPath(base,city.id,true) + "?run=" + run
  function cityLink(name:string) {
    const place = cities.find(option => option.id === name || option.name === name)
    if (!place) return link(name)
    return `<a tabindex="0" class="cl-app-anchor text-only" href="${esc(cityPath(base,place.id))}?run=${run}" data-city="${esc(place.id)}"
      data-story='spec/index.md, "Story: Find and select"'><span class="label">${esc(name)}</span></a>`
  }
  function place({name,tag,items}: RegionGroup, key:string):string {
    const rows = tag === "div"
      ? items.map((child,index) => place(child,key+"-"+index))
      : items.map(item=>tag === "button" ? region(item,false) : cityLink(item))
    return `<div class="cl-link-expando-group">
      <button type="button" tabindex="0" class="bd-button text-only" aria-expanded="false" aria-controls="${key}"><span>${esc(name)}</span></button>
      <div class="list" id="${key}" hidden>${rows.join("")}</div></div>`
  }
  const guides = [
    ["Use a category or a city to search. Open a listing to read it or reply. Reset the run from the directory to discard your activity.",
      "These are local listings. Never transfer money or exchange verification codes here.",
      "No meeting or delivery is arranged. Use fictional names and locations."],
    ["This local directory follows the public San Francisco Bay Area homepage. The listings and conversations are fixtures.",
      "Select a listing and save it to keep a shortlist in faves.", "Try jobs or gigs to find example opportunities.",
      "Browse US and Canadian cities, states, provinces and worldwide regions in the right column.",
      "This page is served by your local emulator. Open the guide for its status and available actions."]
  ]
  const dialogs = new Map<string,string>()
  function guide(name:string,summary:string,body=`<span class="label">${esc(name)}</span>`,cls="cl-app-anchor text-only") {
    const id = "cl-info-"+dialogs.size
    dialogs.set(id,`<dialog id="${id}" aria-labelledby="${id}-title"><h2 id="${id}-title">${esc(name)}</h2>
      <p>${esc(summary)}</p><a href="/guide?run=${run}#websites">Local guide</a> · <a href="/references?run=${run}&amp;site=craigslist">Sources</a>
      <button type="button" data-close-dialog="">Close</button></dialog>`)
    return `<a tabindex="0" class="${cls}" href="#${id}" data-local-dialog="${id}">${body}</a>`
  }
  const help = directory.guides.map((labels,index) => `<div class="link-group-${index+1}">${labels.map((label,i)=>
    guide(label,guides[index][i])).join("")}</div>`).join("")
  const footer = directory.footer.map((label,index) => {
    if (label === "sitemap") return `<a tabindex="0" class="cl-app-anchor text-only" href="#cl-directory"><span class="label">${esc(label)}</span></a>`
    return guide(label,[guides[0][0],guides[0][2],"The run is local. Use sample data and reset when finished.",
      "Use the demonstration for offline testing only.",guides[1][0],"Open this run in a desktop or mobile browser."][index])
  })
  const charity = guide("craigslist charitable","This is a reference to the public charitable program. Donations are unavailable here.",
    "<span>craigslist charitable</span> <span>🌎🐮🐷🐔🐟</span>","jim-charitable") +
    guide("craig newmark philanthropies","This directory has no connection to the foundation. No personal information or funds can be sent.",
      "<span>craig newmark</span> <span>philanthropies</span>","craig-charitable")
  function ribbon(text:string,cls:string,glyph:string,target:string) {
    return `<a tabindex="0" class="cl-thumb-anchor cl-goto-${cls} unicode-icon" href="${target}">
      <div><span aria-hidden="true" class="icon icom-" data-icon="${glyph}"></span><span class="cl-label">${text}</span></div></a>`
  }
  const mast = `<div class="cl-homepage-top-banner"><div><div class="location">
    ${citySwitcher(base,city,run,`<div class="cl-subareas">${city.areas.map(name=>region(name)).join("")}</div>`)}
    </div><div class="action-buttons">
    ${post ? ribbon("faves","favorites","⭐","#cl-saved")+ribbon("post","post","✍",posting) : ""}
    ${ribbon("acct","account","👤","#cl-account")}</div></div></div>`
  const days = Array.from({length:5},(_,week) => {
    const cells = Array.from({length:7},(_,i) => {
      const day = week*7+i+13
      const number = day > 31 ? day-31 : day
      const label = (day > 31 ? "Jan " : "Dec ")+number
      const item = link("Events on "+label,label,"",String(number)).replace("<a ",`<a aria-label="Events on ${label}" `)
      return day === 13 ? '<td class="disabled">13</td>' : `<td${day === 14 ? ' class="today"' : ""}>${item}</td>`
    })
    return '<tr class="week">'+cells.join("")+'</tr>'
  })
  const calendar = `<div class="calendar">${link("event calendar","events")}<div>
    <table class="cl-date-picker" aria-label="Events in December 2026 and January 2027"><tbody>
    <tr class="day-header">${[..."SMTWTFS"].map(d=>"<th>"+d+"</th>").join("")}</tr>${days.join("")}</tbody></table></div></div>`
  return `<div class="cl-desktop-homepage mast">
    <div class="content">
      <div class="left">
        <div class="logo-post-group">
          <div class="cl-goto-home" role="heading" aria-level="1">${mark}craigslist</div>
          ${post ? `<a tabindex="0" class="cl-app-anchor cl-goto-post" href="${posting}"><span class="icon icom-" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M11 4H2v14h14v-8M6 14l.5-3L16.7.9l2.4 2.4L9 13.5z"/></svg></span><span class="label">post an ad</span></a>` : glyph("eye","Read-only")}
        </div>${search.replace('<div class="bd-posit-box">','<div class="bd-posit-box"><div class="decoration cl-magnifier"><span class="icom-"></span></div>')}${calendar}
        ${help}${charity}<div class="filler"></div>
        <div id="cl-account" tabindex="-1">${nav}</div>
      </div>
      <div class="center">${mast}<div class="categories cl-groups" id="cl-directory" tabindex="-1">${index}</div></div>
      <div class="right"><div class="language-picker bd-combo-box static bd-vStat-valid">
        <div class="bd-posit-box"><button tabindex="0" type="button" class="bd-button en" popovertarget="cl-language"><span class="label">english</span></button></div>
        <span class="icon icom- arrow bd-arrow-down" aria-hidden="true"></span>
        <div id="cl-language" popover>${icon("check")}english</div>
      </div><div class="cl-link-expando-group expanded">
        <button tabindex="0" type="button" class="bd-button text-only" aria-expanded="true" aria-controls="nearby"><span>nearby cl</span></button>
        <div class="list" id="nearby">${city.nearby.map(name=>link(name)).join("")}</div></div>
        ${directory.regions.map((group,index)=>place(group,"cl-places-"+index)).join("")}
      </div>
    </div><div class="spacer"></div><footer class="cl-footer"><div class="link-container">${footer.slice(0,4).join("")}
      <div class="link-container-nowrap">${footer.slice(4).join("")}</div></div>
      <div class="copyright">© 2026 craigslist</div></footer>${holder}${[...dialogs.values()].join("")}${mobile}</div>`
}
