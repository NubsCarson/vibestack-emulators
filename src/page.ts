import { readFileSync } from "node:fs"
import { renderPortal } from "../emulators/wikipedia/portal.mjs"
import { music } from "./music.ts"
import { directoryMark } from "./marks.vibe"
import { illustration } from "./illustrations.ts"
import { cities, city, cityPath, citySwitcher, postLink, postingFields } from "./classifieds.ts"
import { classifiedDirectory, googleControls, googleLayout, googleSource, searchIcon } from "./search.ts"
import { taskMarket, assemblyServices, rides, groceries, groceryDirectory, groceryImage, retailerResults } from "./market.ts"
import { stores } from "./stores.ts"
import { videoLayout } from "./video.ts"
import { article, dnsDocs, wikiMain, wikiResults } from "./reference.ts"
import { calendarWidget } from "./calendar.ts"
import { taskFor } from "./tasks.ts"
import { agentPrompt } from "./prompt.ts"
import { billDesk } from "./billdesk.ts"
import { social, socialSite } from "./social.ts"
import { conversations } from "./conversations.ts"
import { mailContact, mailDetails, productivity, productivitySearch } from "./productivity.ts"
import { surfaces, type Site, type Item } from "./catalog.ts"
import { records, byId, wikiPath, results, recipients, marked, latest, playing, money, basket, cartTotal, windows, routes, tiers, rideToday, quote, receipts, dnsRecords, type Workspace } from "./workspace.ts"
import { esc, icon, tip, glyph, iconize, withIcon, empty as nothing, count, field as labelled, choice, facts, outcome, type IconName } from "./ui.ts"

const buttons = new Map(readFileSync(new URL("./buttons.html", import.meta.url),"utf8").trim().split(/\r?\n/)
  .map(markup => [markup.match(/data-quint="([^"]+)"/)![1], markup]))

const attrs = (fields: Record<string,string>) => Object.entries(fields)
  .map(([key,value]) => `${key}="${esc(value)}"`).join(" ")
const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${esc(value)}">`
const input = (label: string, name: string, type = "text", value = "", required = true) =>
  `<label>${label}<input name="${name}" type="${type}"${required ? " required" : ""} maxlength="160" value="${esc(value)}"></label>`
const textArea = (label: string, text = "") => `<label>${label}<textarea name="text" required maxlength="1500" rows="3">${esc(text)}</textarea></label>`
const actionId = (item: string) => hidden("item", item)
export const documentPage = (title: string, run: string, content: string | ((bar: string) => string), id = "directory", task = "", bodyId = "") => {
  const bar = `<header class="bar"><a href="/?run=${run}"${tip("All websites")}><b>V</b></a><strong title="Synthetic data only · Nothing leaves this run">${icon("shield")}Local simulation</strong>${id === "directory" ? "" : `<code title="Run ${run}">${run}</code>`}${task}</header>`
  const body = typeof content === "string" ? bar + content : content(bar)
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)} · Local simulation</title><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/styles.css"></head>
  <body${bodyId ? ` id="${bodyId}"` : ""} class="${id === "instacart" ? "instacart store-brand-instacart" : id}">${id === "gmail-product" ? '<div id="root" class="base_main">' : ""}${body}${id === "gmail-product" ? "</div>" : ""}</body></html>`
}

const categories: Record<string,IconName> = { Marketplace:"tag", Social:"users", Media:"play", Services:"briefcase", Knowledge:"book", Productivity:"calendar" }

// spec/index.md, "Story: Enter a simulation"
export function directory(run: string, origin: string, available: Site[], current: (id:string) => Workspace) {
  const tools = ([["/guide?run=" + run,"Setup and coverage","book"],["/registry?run=" + run,"API servers and sources","server"],
    ["/references?run=" + run,"Public references","code"]] as const)
    .map(([href,label,name]) => `<a href="${href}">${icon(name)}${label}</a>`).join("")
  const sources = ([["/api/tasks?run=" + run,"Agent tasks","target"],["/api/catalog?run=" + run,"JSON catalog","braces"],
    ["/api/upstream","Source index JSON","list"],["/marks/index.json","Public sources and asset hashes","image"]] as const)
    .map(([href,label,name]) => `<a href="${href}" aria-label="${esc(label)}">${icon(name)}${label}</a>`).join("")
  const cards = available.map(site => {
    const task = taskFor(site,run,current(site.id).state)
    const url = origin + task.startPath
    const stateUrl = origin + site.apiPath + "/state?run=" + run
    const prompt = agentPrompt(origin,url,task,site.readOnly)
    const file = {version:1,origin,run,id:site.id,url,stateUrl,prompt,requiresConfirmation:task.requiresConfirmation,readOnly:!!site.readOnly}
    const taskId = "task-"+site.id
    const outcome = task.completed ? "Completed" : site.readOnly ? "Research" : "Agent task"
    const taskName = "Agent task for " + site.title
    const area = site.category.toLowerCase()
    return `<div class="service-card cat-${area}" data-directory-site="${esc([site.title,site.id,site.category,...site.actions].join(" "))}">
      <a class="tile ${site.id} cat-${area}" href="${task.startPath}" aria-label="${esc(site.title)}">
        ${directoryMark(site.id)}<h2>${esc(site.title)}</h2>
        <span class="tile-meta">${glyph(categories[site.category] ?? "globe",site.category)}${site.readOnly ? glyph("eye","Read-only") : ""}</span></a>
      <button type="button" class="task-open${task.completed ? " done" : ""}" aria-label="${esc(taskName)}" aria-haspopup="dialog" aria-controls="${taskId}" data-local-dialog="${taskId}">
        ${icon(task.completed ? "check" : "target")}${outcome}</button>
      <dialog class="task-brief" id="${taskId}" aria-labelledby="${taskId}-title">
        <div class="brief-head">${directoryMark(site.id)}<h2 id="${taskId}-title">${esc(taskName)}</h2>
          <button type="button" class="icon-btn" data-close-dialog=""${tip("Close task")}>${icon("close")}</button></div>
        <p class="brief-status">${site.readOnly ? icon("eye")+"Read-only" : task.requiresConfirmation ? icon("lock")+"Approval required for the final action" : icon("shield")+"Local simulation"}
          ${task.completed ? "<strong>Completed</strong>" : ""}</p>
        <p>${esc(task.instruction)}</p>
        <label>Browser agent prompt<textarea readonly spellcheck="false" rows="6">${esc(prompt)}</textarea></label>
        <p class="brief-note">Links work on this machine while the simulator runs. The task file includes the prompt and local links. Run activity stays here.</p>
        <div class="brief-tools">
          <button type="button" data-copy-prompt>${icon("link")}Copy prompt</button>
          <a download="${site.id}-task.json" href="data:application/json;charset=utf-8,${esc(encodeURIComponent(JSON.stringify(file,null,2)))}">${icon("file")}Save JSON</a>
          <a href="${task.startPath}">${icon("external")}Open site</a>
          <a href="${esc(stateUrl)}">${icon("braces")}Inspect state</a>
        </div>
        <span role="status"></span>
      </dialog>
    </div>`
  }).join("")
  return documentPage("Website directory", run, `<main>
    <header class="welcome"><div><p>Vibestack emulators</p><h1>Websites</h1></div>
      <form class="run" action="/"><label for="workspace-run">Run</label><input id="workspace-run" required name="run" value="${run}" pattern="[a-zA-Z0-9_\\-]{1,64}"${tip("Run name")}><button class="icon-btn"${tip("Open run")}>${icon("arrow")}</button></form></header>
    <nav class="directory-tools" aria-label="Developer tools">${tools}
      <details><summary>${icon("braces")}JSON</summary><div>${sources}</div></details>
    </nav>
    <div class="directory-filter"><label>${icon("search")}<input type="search" placeholder="Filter by site, category or action" aria-label="Filter websites" aria-controls="sites" autocomplete="off"></label>
      <span role="status">${available.length} websites</span></div>
    <nav class="cards" aria-label="Simulations" id="sites">${cards}</nav>
    <p class="empty" hidden>No matching websites. <button type="button" data-clear-filter>Clear filter</button></p>
    <p class="brief-note">A run shares practice data between the browser and API on this machine. Use a new run name for a fresh start.</p>
  </main><script src="/controls.js" defer></script>`)
}

export function page(site: Site, run: string, w: Workspace, error = "", place: { city: string, posting: boolean, sub?: string, resume?: string, section?: string } = { city:"sfbay", posting:false }) {
  const s = w.state
  const supports = (action: string) => site.actions.includes(action)
  const here = city(place.city) ?? cities[0]
  const url = place.resume ? esc(place.resume) : (place.sub ? site.path + place.sub : cityPath(site.path, here.id, place.posting)) + "?run=" + run
  const landing = !s.query && s.view === "home" && !place.posting
  const searchOwner = !landing ? "" : site.id === "uber" ? "ride-search" : site.id === "taskrabbit" ? "tr-search" : ""
  function localControl(action: string, label: string) {
    const template = buttons.get(action) ?? buttons.get("participate")!
    const control = template.replace("{action}", action).replace("{label}", () => esc(label))
    const observed = (extra: string) => control.replace('<button type="submit"',() => '<button ' + extra)
    if (site.id === "gmail" && (action === "compose" && label === "Compose" || action === "writeMessage")) {
      const identity = action === "compose" ? 'gh="cm" id="compose-btn" data-testid="compose-btn"' : 'id="composeSendBtn" data-testid="compose-send" aria-label="Send (Ctrl-Enter)"'
      return control.replace('<button type="submit"',`<div role="button" tabindex="0" ${identity} data-submit=""`).replace("</button>","</div>")
    }
    if (site.id === "gmail" && action === "reply") return observed('type="submit" data-testid="reply-btn"')
    if (action === "search" && label === "Search") {
      if (site.id === "craigslist") return observed('type="submit" aria-label="Search"')
      if (site.id === "youtube") return observed('type="submit" form="yt-search" class="ytSearchboxComponentSearchButton" title="Search" aria-label="Search"')
      if (site.id === "taskrabbit") return observed('type="' + (s.query.trim() ? "submit" : "button") + '" tabindex="0" class="MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedPrimary MuiButton-sizeMedium MuiButton-containedSizeMedium MuiButton-colorPrimary MuiButton-disableElevation TRButton-Root mui-zbcbvi" data-testid="searchButton"')
      if (site.id === "wikipedia") return observed('type="submit" class="cdx-button cdx-search-input__end-button"')
      if (site.id === "instacart") return observed('type="submit" class="e-1u55v2j" aria-label="Search"')
      if (site.id === "google") {
        const native = control.replace('<button type="submit"', '<input type="submit" role="button" name="btnK" value="Google Search" aria-label="Google Search" class="gNO89b" tabindex="0" data-submit=""').replace("Search</button>", "")
        return observed('type="submit" aria-label="Search"') + native
      }
    }
    if (site.id === "x") {
      const ids: Record<string,string> = { like:"like",unlike:"unlike",save:"bookmark",unsave:"removeBookmark",comment:"reply" }
      const id = action === "compose" && label === "Message" ? "sendDMFromProfile" : ids[action]
      if (id) return observed(`${action === "comment" ? 'type="submit"' : 'type="button" data-submit=""'} role="button" class="css-g5y9jx r-1777fci r-bt1l66 r-bztko3 r-lrvibr r-1loqt21 r-1ny4l3l" data-testid="${id}" aria-label="${esc(label)}"`)
    }
    if (site.id === "tiktok" && action === "compose" && label === "Message")
      return observed('type="button" class="tux-button__element__ZBq38f_v1_8_0" data-e2e="message-button" data-testid="tux-web-button" data-submit=""')
    if (site.id === "linkedin" && action === "follow") return observed('type="button" aria-label="Follow" data-submit=""')
    if (site.id === "instagram" && action === "compose" && label === "Message")
      return control.replace('<button type="submit"','<div role="button" tabindex="0" data-submit=""').replace("</button>","</div>")
    if (site.id === "spotify" && action === "search" && label === "Search")
      return observed('type="submit" data-testid="search-icon" aria-label="Search" tabindex="-1"')
    if (site.id === "spotify" && action === "search" && label === "Home") return observed('type="submit" data-testid="home-button" aria-label="Home"')
    return control
  }
  function form(action: string, label: string, fields = "", style = "inline") {
    if (!supports(action)) return ""
    const control = localControl(action,label)
    const formAttrs = style === "search" ? surfaces[site.id]?.form : undefined
    const youtube = style === "search" && site.id === "youtube"
    const grocerySearch = style === "search" && site.id === "instacart" && landing
    const classes = [youtube || grocerySearch ? "" : style,formAttrs?.class].filter(Boolean).join(" ")
    const identity = youtube ? 'id="yt-search"' : formAttrs?.id ? `id="${esc(formAttrs.id)}"` : formAttrs?.["aria-label"] ? `aria-label="${esc(formAttrs["aria-label"])}"` : ""
    const submit = style === "search" && ["instacart","taskrabbit"].includes(site.id)
      ? searchIcon(control,site.id + "-find") : control
    const state = hidden("version",w.version) + hidden("operation",action)
    if (grocerySearch) return `<form method="post" action="${url}" class="${classes}" ${identity} role="search">${submit}
      <p id="search-term-accessibility-navigation" role="presentation">Use the up and down arrow keys to review suggestions, then press Enter to choose one.</p>
      <p role="presentation">${state}</p>${fields}</form>`
    const content = youtube ? fields : style === "search" && ["gmail","gcal"].includes(site.id)
      ? productivitySearch(site.id === "gmail", fields, control) : style !== "search" ? fields + control : site.id === "spotify"
      ? '<div class="e-101111-form-input-icon__icon e-101111-form-input-icon__icon--leading">' + control + "</div>" + fields : site.id === "google"
      ? googleControls(fields,control,localControl("selectItem","Lucky")) : site.id === "instacart"
        ? submit + fields : site.id === "taskrabbit"
          ? fields.replace("</div></div></div>",() => "</div>" + submit + "</div></div>") : fields + submit
    if (style === "search" && searchOwner) {
      const region = site.id === "uber" ? 'class="css-ldbowJ search"' : 'id="tr-hero-b-search-slot" class="tr-hero-b__search search"'
      const owner = `<form id="${searchOwner}" method="post" action="${url}" hidden>${state}</form>`
      return `<div ${region} role="search">${content.replace("<button ",`<button id="${searchOwner}-submit" form="${searchOwner}" `)}${owner}</div>`
    }
    const searchFirst = style === "search" && (site.id === "wikipedia" || site.id === "google" || site.id === "x" && s.view === "profile")
    return `<form method="post" action="${url}" class="${classes}" ${identity} ${style === "search" ? 'role="search"' : ""}>
      ${searchFirst ? content + state : state + content}</form>`
  }
  const button = (action: string, label: string, item: string) => form(action, label, actionId(item))
  const mission = taskFor(site, run, s)
  const progress = mission.completed ? site.readOnly ? "Research complete" : "Task completed" : "Practice task"
  const task = `<details class="mission${mission.completed ? " done" : ""}"><summary title="${esc(mission.instruction)}">${icon(mission.completed ? "check" : "target")}<span class="sr-only">${progress}</span></summary>
    <p>${mission.requiresConfirmation ? glyph("lock","Ask for confirmation before committing the action.") : ""}<span>${esc(mission.instruction)}</span></p></details>`
  const flash = error ? `<p role="alert">${icon("alert")}${esc(error)}</p>` : ""
  const controls = site.id === "gmail" || s.phase === "Active" && ["facebook","craigslist","instagram","linkedin","x","taskrabbit","tiktok","google","cloudflare","gcal","youtube","spotify","instacart","uber","wikipedia"].includes(site.id)
    ? '<script src="/controls.js" defer></script>' : ""
  const siteFirst = (body: string) => (bar: string) => body + controls + bar
  const shell = (body: string, alert = flash) => documentPage(site.title, run, `${controls}<main>${alert}${body}</main>`, site.id, task)
  const heading = `<h1>${site.title}</h1>${site.readOnly ? glyph("eye","Read-only") : ""}`
  const reset = iconize(form("reset","Reset run"),"Reset run","restore")
  if (s.phase === "Guest") return shell(`<section class="login">${reset}${heading}<div class="persona"><span class="initials" aria-hidden="true">RP</span><span><strong>Riley Park</strong><small>riley@example.test</small></span></div>
    ${flash}${withIcon(form("signIn","Sign in"),"Sign in","signIn")}</section>`,"")
  if (s.phase === "Challenge") {
    const decide = (approved: boolean, label: string, name: IconName) => withIcon(localControl("verify",label),label,name)
      .replace('<button type="submit"',() => `<button type="submit" name="approved" value="${approved}"${approved ? "" : ' class="secondary"'}`)
    return shell(`<section class="login challenge">${iconize(form("signOut","Cancel"),"Cancel","back")}${heading}<span class="device">${icon("phone")}</span><h2>Two-step verification</h2>
    ${flash}<form method="post" action="${url}" class="decide">${hidden("version",w.version)}${hidden("operation","verify")}${decide(false,"Deny","close")}${decide(true,"Approve","check")}</form></section>`,"")
  }

  // spec/index.md, "Story: Find and select"
  const surface = surfaces[site.id]
  const suggestions = surface?.attrs["aria-controls"] ?? (surface?.attrs.role === "combobox" ? "results-" + site.id : "")
  const field = {
    ...(suggestions ? {"aria-controls":suggestions,"aria-expanded":"false"} : {}),
    ...(surface?.tag === "textarea" ? {} : {type:["gmail","gcal"].includes(site.id) ? "search" : "text"}),
    ...(surface ? surface.attrs : {placeholder:site.prompt}),
    ...(site.id === "instacart" && landing ? {"aria-describedby":"search-term-accessibility-navigation"} : {}),
    ...(searchOwner ? {form:searchOwner} : {}),
    name:site.search.field,"aria-label":site.search.label
  }
  let inputMarkup = surface?.tag === "textarea"
    ? `<textarea ${attrs(field)}>${esc(s.query)}</textarea>`
    : `<input ${attrs(field)} value="${esc(s.query)}">`
  if (site.id === "wikipedia") inputMarkup += '<span class="cdx-text-input__icon cdx-text-input__start-icon"></span>'
  if (site.id === "google") inputMarkup = '<div class="svBvU"></div>' + inputMarkup
  if (site.id === "uber") inputMarkup += '<div class="css-fPCXf"></div>'
  for (const wrapper of surface?.wrappers ?? []) {
    inputMarkup = `<div ${attrs(wrapper)}>${inputMarkup}</div>`
    if (site.id === "uber" && wrapper.class === "css-iHtoGj") {
      inputMarkup += '<label for="rv-pudo-select-drop0" data-testid="dotcom-ui.pickup-destination.placeholder.destination.drop0" class="css-haBitS">Enter destination</label>'
    }
  }
  if (site.id === "x" && s.view === "profile") {
    const query = inputMarkup.replace('data-testid="SearchBox_Search_Input_label">',() => `data-testid="SearchBox_Search_Input_label"><span class="sr-only">Search query</span>`)
    inputMarkup = `<div class="x-search-input"><div><div><div>${query}</div></div></div></div>`
  }
  if (site.id === "uber") {
    inputMarkup = `<div><label class="css-hGwzUd" for="rv-pudo-select-drop0"><p class="css-bCQvnA">Dropoff location</p></label><div><div data-testid="pudo-select-v2" class="css-gpyJyz">${inputMarkup}</div></div></div>`
    if (!searchOwner) inputMarkup = `<div class="css-ldbowJ">${inputMarkup}</div>`
  }
  if (suggestions) {
    const rows = records(site,s)
    const options = (site.id === "taskrabbit" || site.id === "instacart" ? rows : rows.slice(0,24)).map((row,i) => {
      const words = [row.title,row.author,row.body.slice(0,160)].join(" ")
      return `<div id="suggestion-${i}" role="option" aria-selected="false"${site.id === "taskrabbit" && row.category ? ' data-specialty=""' : ""} data-value="${esc(row.id)}" data-search="${esc(words)}">${esc(row.title)}</div>`
    })
    if (site.id === "instacart") {
      options.unshift(...stores.map((store,i) => `<div id="suggestion-store-${i}" role="option" aria-selected="false" data-value="store-${store.logo.split(".")[0]}" data-search="${esc(store.name)}">${esc(store.name)}</div>`))
    }
    inputMarkup += `<div id="${esc(suggestions)}" data-suggestions="" role="listbox" aria-label="Suggestions" hidden>${options.join("")}</div>`
  }
  const searchForm = form("search","Search",inputMarkup,"search")
  const search = site.id === "cloudflare"
    ? '<button type="button" class="search-button" aria-label="Search Cloudflare" data-focus="search" title="Search Cloudflare"><span class="search-placeholder">Search Cloudflare</span></button>' + searchForm : searchForm
  const home = form("search",site.id === "gmail" ? "Inbox" : "Home", hidden("q",""))
  const opener = site.id === "tiktok" ? '<button type="button" role="searchbox" aria-label="Search" data-e2e="nav-search" data-focus="search">Search</button>' : ""
  const mailbox = site.id === "gmail" ? "All mail" : "Messages"
  const nav = `<nav aria-label="Workspace">${opener}${iconize(home,site.id === "gmail" ? "Inbox" : "Home",site.id === "gmail" ? "inbox" : "home")}${iconize(form("messages",mailbox),mailbox,"messages")}
    ${iconize(form("compose","Compose"),"Compose","compose")}${iconize(form("signOut","Sign out"),"Sign out","signOut")}${reset}</nav>`
  const mainPage = site.id === "wikipedia" && place.sub === "wiki/Main_Page"
  const portal = !mainPage && site.id === "wikipedia" && !s.query && s.view === "home"
    ? renderPortal({ actionUrl:url,version:w.version,buttonHtml:buttons.get("search")!.replace("{action}","search").replace("{label}","Search") }) : ""
  const assembly = site.id === "taskrabbit" && s.view === "home" && s.query.trim().toLowerCase() === "furniture assembly"
  const storefront = site.id === "instacart" && !landing && (s.view === "home" || s.view === "item")
  const mast = storefront ? "" : site.id === "google" ? googleLayout(nav,search,form,landing,run)
    : site.id === "taskrabbit" ? landing || assembly ? "" : taskMarket(nav,search,"")
    : site.id === "uber" ? landing ? "" : rides(nav,search,localControl,site.items)
    : site.id === "instacart" ? groceries(nav,search,landing,s.cart,form,s.view === "cart" || s.view === "home",s.query)
    : site.id === "craigslist" && landing ? classifiedDirectory(nav,search,supports("post"),form,localControl,run,site.path,here)
    : `<section class="mast">${portal ? "" : heading + (site.id === "craigslist" ? `<div class="cl-city">${citySwitcher(site.path,here,run)}${supports("post") ? postLink(site.path,here,run) : ""}</div>` : "") + search}${nav}</section>${portal}`
  const matches = results(site,s,here.id)
  const query = s.query ? count(s.query,matches.length) : ""
  const has = (kind: string, id: string) => marked(s, id, kind)
  const all = records(site,s)
  const pick = (id: string) => all.find(r => r.id === id)
  const person = (row: Item) => supports("profile") && row.author !== "You"
    ? button("profile",row.author,row.id) : esc(row.author === "You" ? "Riley Park" : row.author)
  const toggle = (row: Item, kind: string, label: string, undo: string, target = row.id) =>
    has(kind,target) ? button("un" + kind,undo,row.id) : button(kind,label,row.id)
  const stamp = (row: Item) => site.id === "google" ? googleSource(row.author) : `<div class="byline">${person(row)}${row.cents ? `<strong>${money(row.cents)}${site.id === "taskrabbit" ? "/hr" : ""}</strong>` : ""}</div>`
  function media(row: Item) {
    if (!supports("play")) return ""
    const id = row.author === "You" ? "solar" : row.id
    return `<section class="player" aria-label="Media player">${playing(s) === row.id
      ? `<span role="status" class="sr-only">Now playing</span>${iconize(button("pause","Pause",row.id),"Pause","pause")}<video autoplay muted loop playsinline aria-label="Local video preview" src="/media/${id}.webm"></video>`
      : iconize(button("play","Play",row.id),"Play","play")}</section>`
  }
  const empty = nothing()
  function thumbnail(row: Item) {
    if (site.id === "instacart" && !landing) return groceryImage(row,s.view === "item")
    const src = illustration(site,row)
    return src ? `<img class="art" src="${src}" width="480" height="300" alt="${esc(row.title)} preview">` : ""
  }
  if (site.id === "spotify") return documentPage(site.title,run,controls+music({
    state:s,tracks:all,results:matches,search,home,query,form,thumbnail,esc,readOnly:Boolean(site.readOnly),flash
  }),site.id,task)
  function card(row: Item) {
    const thumb = thumbnail(row)
    const add = site.id === "instacart" ? iconize(button("addToCart","Add " + row.title,row.id),"Add " + row.title,"plus",{caption:"Add"}) : ""
    const select = button("selectItem",row.title,row.id)
    if (site.id === "instacart" && s.view === "home" && s.query) {
      const ref = "ic-item-" + esc(row.id)
      const title = esc(row.title)
      const description = blurb(row)
      const department = esc(row.author)
      const weight = row.body.split(" · ").at(-1) ?? ""
      const perPound = ({smith:289,honeyorganic:459,mcintosh:229,gala:229} as Record<string,number>)[row.id]
      const label = perPound ? money(perPound) + " / lb" : row.title.endsWith(" lbs") ? "" : /\blb\b/.test(row.body) ? esc(row.body.split(" · ")[0]) : description
      const unit = perPound ? "About " + esc(weight) + " each" : label === description && !/\blb\b/.test(row.body) ? department : ""
      const pack = (label ? `<p class="e-1r6exdz">${label}</p>` : "") + (unit ? `<span class="byline e-1baulvz">${unit}</span>` : "")
      const deal = ["fujibag","organicgala"].includes(row.id) ? '<span class="ic-deal">Great price</span>' : ""
      const flag = ["honeybag","organicgala"].includes(row.id)
        ? '<ul class="e-1hxtexo"><li class="e-104cusr"><span class="e-120u9c6"><span class="e-1oxoecq">Best seller</span></span></li></ul>' : ""
      const amount = money(row.cents)
      const [dollars,cents] = amount.slice(1).split(".")
      const price = `<div class="e-1uk1gs8"><div class="e-m67vuy"><div class="e-1f177aj"><div class="e-k9rjc2">
        <span class="screen-reader-only sr-only">Current price: ${amount}${perPound ? " each (estimated)" : ""}</span>
        <span class="e-fwblty" aria-hidden="true"><strong class="ic-price"><sup>$</sup>${dollars}<sup><span class="sr-only">.</span>${cents}</sup></strong>${perPound ? " each (est.)" : ""}</span>
      </div></div></div>${deal}</div>`
      const owner = (id:string,operation:string) => `<form hidden id="${id}" method="post" action="${url}">${hidden("version",w.version)}${hidden("operation",operation)}${actionId(row.id)}</form>`
      const art = `<div class="e-jmbq56"><div class="e-1m0du6a"><div class="e-ec1gba">${thumb.replace('class="art"','class="e-19e3dsf"')}</div></div></div>`
      const item = localControl("selectItem",row.title)
        .replace('<button type="submit"',() => `<a class="e-1nw1bbv" role="button" href="#${ref}" data-submit="${ref}" aria-label="${title}" aria-description="${amount} · ${description} · ${department}"`)
        .replace(">" + title + "</button>",() => `>${art}${flag}${price}<div class="e-11lv6mj"><div class="e-1tu59u4"><div class="e-1tu59u4"><h3 class="e-1gh06cz">${title}</h3></div></div>${pack}</div></a>`)
      const order = "ic-add-" + esc(row.id)
      const addLabel = "Add " + (row.id !== "apples" && row.author === "Produce" ? "1 ct " : "") + row.title
      const put = iconize(localControl("addToCart",addLabel),addLabel,"plus",{caption:"Add",attrs:`class="e-1ba104q" form="${order}"`})
      const basket = supports("addToCart") ? `<div class="e-4mgja0">${put}</div>${owner(order,"addToCart")}` : ""
      return `<li class="e-wnjhg3"><div class="e-tstt3g" role="group" aria-label="${title}"><div class="e-fsno8i">
        ${item}${owner(ref,"selectItem")}${basket}
      </div></div></li>`
    }
    return `<article>${thumb}${stamp(row)}<h3>${select}</h3><p>${blurb(row)}</p>${add}</article>`
  }
  // spec/index.md, "Story: Review and confirm"
  function blurb(row: Item) {
    const parts = row.body.split(" · ")
    const badge = (name: IconName, label: string, text: string) => `<span class="badge">${glyph(name,label)}${esc(text)}</span>`
    if (site.id === "taskrabbit" && parts.length === 3)
      return badge("star","Rating",parts[0].split(" ")[0]) + badge("check","Tasks completed",parts[1].split(" ")[0]) + esc(parts[2])
    if (site.id === "uber" && parts.length === 2) return badge("clock","Trip time",parts[1]) + esc(parts[0])
    return esc(row.body)
  }

  // spec/index.md, "Story: Exchange messages"
  const chat = conversations(site,s,{esc,form,button})
  function messages() {
    if (site.id !== "gmail") return chat.inbox()
    return `<h2>All mail</h2>${chat.mailbox(site.messages,empty)}${chat.direct()}${chat.sent()}`
  }
  function thread() {
    const row = byId(site.messages, s.selected)
    if (site.id !== "gmail") return chat.conversation(row,person(row))
    const replies = s.history.filter(e => e.kind === "reply" && e.target === row.id)
    const starred = has("star",row.id)
    const actions = iconize(button("selectItem","View message details",row.id),"View message details","info")
      + iconize(toggle(row,"star","Star","Unstar"),starred ? "Unstar" : "Star","star")
      + (has("archive",row.id) ? glyph("archive","Archived") : iconize(button("archive","Archive",row.id),"Archive","archive"))
    const sent = replies.map(e => `<div class="email-message-card sent"><div class="email-message-header"><span class="avatar" aria-hidden="true">RP</span>
      <div class="email-message-meta"><div class="email-message-sender">You</div><div class="email-message-body"><p>${esc(e.text)}</p></div></div></div></div>`).join("")
    const composer = withIcon(form("reply","Reply",`<label><span class="sr-only">Your reply</span><textarea name="text" required maxlength="1500" rows="3"></textarea></label>`,"stack"),"Reply","send")
    return chat.mailThread(row,person(row),actions,sent,composer)
  }
  function compose() {
    const author = pick(s.selected)?.author ?? site.messages.find(r => r.id === s.selected)?.author
    const options = recipients(site).sort((a,b) => Number(b === author) - Number(a === author))
    return site.id === "gmail" ? chat.draft(options) : chat.newMessage(options)
  }

  // spec/index.md, "Story: Participate on a site"
  function profile(row: Item) {
    const subscribe = site.id === "youtube"
    return `<article><h2>${esc(row.author)}</h2><p>${blurb(row)}</p>
      <div class="tools">${toggle(row,"follow",subscribe ? "Subscribe" : "Follow",subscribe ? "Unsubscribe" : "Unfollow",row.author)}
      ${has("friend",row.author) ? `<span role="status">${icon("check")}Request sent</span>` : button("friend",site.id === "linkedin" ? "Connect" : "Add friend",row.id)}
      ${withIcon(form("compose","Message"),"Message","messages")}</div></article>
      <section class="feed">${all.filter(r => r.author === row.author).map(card).join("")}</section>`
  }
  function reaction(row: Item, kind: "like" | "save", label: string, undo: string, name: IconName) {
    const on = has(kind,row.id)
    const markup = toggle(row,kind,label,undo)
    if (site.id === "wikipedia") return markup
    const decorated = (site.id === "tiktok" ? iconize : withIcon)(markup,on ? undo : label,name)
    return on ? decorated.replace(icon(name),() => icon(name,true)) : decorated
  }
  function socialTools(row: Item) {
    const comments = s.history.filter(e => e.kind === "comment" && e.target === row.id)
    return `<div class="tools">${reaction(row,"like","Like","Unlike",site.id === "youtube" ? "like" : "heart")}${reaction(row,"save","Save","Unsave","bookmark")}
      ${site.id === "craigslist" ? form("compose","Reply to listing") : ""}</div>
      ${form("editArticle","Publish changes",actionId(row.id) + textArea("Edit source", row.body),"stack")}
      ${supports("comment") ? `<h3>${site.id === "wikipedia" ? "Talk" : "Comments"}</h3>` : ""}
      ${comments.map(e => `<blockquote>${esc(e.text)}</blockquote>`).join("")}
      ${form("comment","Comment",actionId(row.id) + textArea("Add a comment"),"stack")}`
  }
  function dns(row: Item) {
    const rows = dnsRecords(s,row.id)
    const record = (name: string, address: string, action: string) =>
      `<tr><td><span class="dns-type">A</span></td><td>${esc(name)}</td><td><code>${esc(address)}</code></td><td>${action}</td></tr>`
    return `<h3>DNS records</h3><div class="scroll"><table class="dns-records"><thead><tr><th>Type</th><th>Name</th><th>Content</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${record("www",row.body.split(" · ").at(-1) ?? "",glyph("lock","Initial record"))}
      ${rows.map(r => record(r.name,r.address,iconize(button("deleteRecord","Delete record",r.id),"Delete record","trash"))).join("")}</tbody></table></div>
      ${withIcon(form("addRecord","Add record",actionId(row.id) + input("Name","text") + input("IPv4 address","detail","text","192.0.2.42"),"stack"),"Add record","plus")}`
  }
  // spec/index.md, "Story: Find and select"
  function calendar() {
    const sorted = [...matches].sort((a,b) => a.body.localeCompare(b.body))
    function monthGrid(month: string) {
      const start = new Date(month + "-01T00:00:00Z")
      const days = new Date(+start)
      days.setUTCMonth(days.getUTCMonth()+1,0)
      const label = start.toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"})
      const weeks = Math.ceil((start.getUTCDay() + days.getUTCDate()) / 7)
      function cell(day: number) {
        if (day < 1 || day > days.getUTCDate()) return '<td role="gridcell" class="outside"></td>'
        const stamp = month + "-" + String(day).padStart(2,"0")
        const entries = sorted.filter(item => item.body.startsWith(stamp + " "))
        return `<td role="gridcell" class="${entries.length ? "booked" : "free"}" aria-label="${stamp}">
          <time datetime="${stamp}">${day}</time>${entries.map(entry => {
            const going = attendance(entry)
            return `<div data-eventid="${esc(entry.id)}"${going ? ` data-going="${esc(going)}"` : ""}><time>${esc(entry.body.slice(11,16))}</time>
              ${button("selectItem",entry.title,entry.id)}${going ? answer(going) : ""}</div>`
          }).join("")}</td>`
      }
      return `<table role="grid" aria-label="${label}"><caption>${label}</caption>
        <thead><tr role="row">${["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(d => `<th role="columnheader">${d}</th>`).join("")}</tr></thead>
        <tbody>${Array.from({length:weeks},(_,i) => `<tr role="row">${Array.from({length:7},(_,j) => cell(i*7 + j + 1 - start.getUTCDay())).join("")}</tr>`).join("")}</tbody></table>`
    }
    const months = [...new Set(sorted.map(r => r.body.slice(0,7)))]
    const agenda = `<section id="results" aria-label="Schedule">${months.map(monthGrid).join("") || empty}</section>`
    return calendarWidget({query:flash + query,agenda,canAdd:supports("createEvent")})
  }
  // spec/index.md, "Story: Participate on a site"
  const answers: Record<string,IconName> = { Yes:"check", No:"close", Maybe:"help" }
  const answer = (text: string) => glyph(answers[text] ?? "info","Going: " + text,"going")
  const attendance = (row: Item) => latest(s,row.id,"respond")?.text ?? (row.author === "You" ? "Yes" : "")
  function eventEditor() {
    const close = `<a class="icon-btn" href="#"${tip("Close")}>${icon("close")}</a>`
    const fields = `<label><span class="sr-only">Event title</span><input name="text" required maxlength="160" placeholder="Add title"></label>
      <div class="when">${labelled("calendar","Date",'<input name="date" type="date" required value="2026-12-18">')}${labelled("clock","Start time",'<input name="time" type="time" required value="13:00">')}</div>
      ${labelled("pin","Location",'<input name="detail" required maxlength="160" placeholder="Add location">')}`
    return withIcon(form("createEvent","Create event",fields,"stack"),"Create event","plus")
      .replace("<form ",() => `<form id="event-editor" aria-label="Create event" `).replace(/<form [^>]*>/,open => open + close)
  }
  function eventDetail(row: Item) {
    const [when = "",place = ""] = row.body.split(" · ")
    const day = new Date(when.slice(0,10) + "T00:00:00Z").toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric",timeZone:"UTC"})
    const going = attendance(row)
    const rsvp = Object.entries(answers).map(([text,name]) => withIcon(localControl("respond",text),text,name)
      .replace('<button type="submit"',() => `<button type="submit" name="text" value="${text}" class="secondary" aria-pressed="${going === text}"`)).join("")
    const reply = supports("respond")
      ? `<form method="post" action="${url}" class="rsvp" role="group" aria-label="Going?">${hidden("version",w.version)}${hidden("operation","respond")}${actionId(row.id)}${rsvp}</form>` : ""
    return `<article class="detail event"${going ? ` data-going="${esc(going)}"` : ""}><h2>${esc(row.title)}</h2>
      <ul class="facts"><li>${icon("clock")}${esc(day)} · ${esc(when.slice(11))}</li><li>${icon("pin")}${esc(place)}</li><li>${icon("user")}${esc(row.author)}</li></ul>
      ${reply}${iconize(button("deleteEvent","Delete event",row.id),"Delete event","trash")}</article>`
  }

  // spec/index.md, "Story: Review and confirm"
  const lineItem = (r: Item, extra = "") => `<li>${illustration(site,r) ? `<img class="thumb" src="${illustration(site,r)}" width="48" height="48" alt="">` : ""}<span>${esc(r.title)}</span><b>${money(r.cents)}</b>${extra}</li>`
  const total = (label: string, cents: number) => `<p class="total"><span>${label}</span><strong>${money(cents)}</strong></p>`
  function cart() {
    const rows = basket(site,s)
    const lines = rows.map((r,i) => lineItem(r,iconize(form("removeFromCart","Remove " + r.title,hidden("position",String(i))),"Remove " + r.title,"trash"))).join("")
    return `<article id="shopping-cart" class="order"><h2>${icon("cart")}Cart<b class="tally" title="Items">${s.cart.length}</b></h2>
      ${rows.length ? `<ul class="lines">${lines}</ul>${total("Subtotal",cartTotal(site,s))}
      ${withIcon(form("review","Check out",choice("clock","Delivery window","slot",windows.map(w => [w,w])),"stack"),"Check out","card")}`
        : nothing("Your cart is empty","cart")}</article>`
  }
  function booking(row: Item) {
    if (site.id === "instacart") return withIcon(button("addToCart","Add to cart",row.id),"Add to cart","plus")
    if (site.id === "uber") return withIcon(form("review","Review ride",labelled("pin","Pickup",`<select name="pickup" required>${routes.map(v => `<option>${esc(v)}</option>`).join("")}</select>`)
      + choice("users","Ride type","tier",tiers.map(t => [t,t]))
      + `<div class="when">${labelled("calendar","Pickup date",`<input name="date" type="date" min="${rideToday}">`)}
        ${labelled("clock","Pickup time",'<input name="time" type="time">')}</div>
        <span class="hint">For an immediate pickup, leave both fields empty.</span>`,"stack"),"Review ride","arrow")
    if (site.id === "taskrabbit") return withIcon(form("review","Review booking",`<div class="when">${labelled("calendar","Date",'<input name="date" type="date" required value="2026-12-18">')}
      ${labelled("clock","Start time",'<input name="time" type="time" required value="13:00">')}</div>${choice("clock","Hours","hours",["1","2","3","4"].map(h => [h,h + " hr"]))}`,"stack"),"Review booking","calendar")
    return ""
  }
  function summary() {
    const paid = s.view === "receipt"
    const orders = receipts(s)
    const details = paid ? quote(orders.at(-1)!) : JSON.parse(s.pending) as ReturnType<typeof quote>
    const label: Record<string,string> = { instacart:"Place order", uber:"Request ride", taskrabbit:"Confirm booking" }
    const symbols: Record<string,[IconName,string][]> = { instacart:[["cart","Items"],["clock","Delivery window"]], uber:[["map","Route"],["clock","Pickup time"]],
      taskrabbit:[["user","Tasker"],["calendar","Date"],["clock","Hours"]] }
    const cancelled = paid && !!latest(s,String(orders.length),"cancelBooking")
    const itemized = !paid && site.id === "instacart"
    const parts = details.description.split(" · ").map((part,i) => [...symbols[site.id]?.[i] ?? ["info","Details"],part] as [IconName,string,string])
    const lines = itemized ? `<ul class="lines">${basket(site,s).map(r => lineItem(r)).join("")}</ul>` : ""
    const body = `<h2>${esc(details.title)}</h2>${lines}${facts(parts.slice(itemized ? 1 : 0))}`
    const cancel = site.id === "instacart" ? form("search","Cancel",hidden("q","")) : button("selectItem","Cancel",s.selected)
    if (!paid) return `<article class="order">${iconize(cancel,"Cancel","close")}${body}${total("Total",details.total)}
      ${withIcon(form("checkout",label[site.id]),label[site.id],"check")}</article>`
    const undo = cancelled ? "" : withIcon(form("cancelBooking","Cancel booking"),"Cancel booking","close").replace('<button type="submit"','<button type="submit" class="secondary"')
    const seal = outcome(cancelled ? "close" : "check",cancelled ? "Booking cancelled" : "Confirmed",`<strong>${money(details.total)}</strong>`)
    return `<article class="order receipt${cancelled ? " cancelled" : ""}">${seal}${body}
      <div class="decide">${undo}${withIcon(form("search","Done",hidden("q","")),"Done","check")}</div></article>`
  }
  function detail(row: Item) {
    if (site.id === "instacart") {
      const art = thumbnail(row)
      const view = esc("ic-zoom-" + row.id)
      const unit = row.body.split(" · ").find(part => /\b(?:pound|gallon|dozen|bunch|\d[\d.]* ?(?:fl oz|oz|lb|in|sheets))\b/i.test(part))
      const crumb = (name: string, query: string) => `<li class="e-18biwo"><a class="e-c7jet5" href="#ic-browse" data-submit="ic-browse" data-story='spec/index.md, "Story: Find and select"' data-quint="search" data-action="search" data-query="${esc(query)}">${esc(name)}</a></li>`
      const zoom = art ? `<button type="button" class="e-tgohl1" data-testid="item_image_zoom" popovertarget="${view}" aria-haspopup="dialog"${tip("Enlarge image of " + row.title)}>${icon("search")}</button>
        <div popover id="${view}" class="ic-zoom-view" role="dialog" aria-label="${esc(row.title)} image">
          <button type="button" popovertarget="${view}" popovertargetaction="hide" autofocus${tip("Close image")}>${icon("close")}</button>${art.replace(/alt="[^"]*"/,() => `alt="${esc(row.title)}"`)}</div>` : ""
      return `<div class="e-135k1p3"><nav class="ic-crumbs" aria-label="You are here"><ol role="list" class="e-c1fw57">${crumb("Home","")}${row.author ? crumb(row.author,row.author) : ""}<li><span aria-current="page">${esc(row.title)}</span></li></ol></nav></div>
        <div role="article" class="detail ic-pdp e-1f1h5qs" data-testid="cross-retailer-product-details">
        <div class="ic-picture"><div class="ic-art e-xbzgrh"><div class="e-1c6vscd"><div class="e-76rf0"><div class="ic-image-zoomer">${art}</div>${zoom}</div></div></div></div>
        <div class="e-mqe964"><div class="ic-info e-1qm1lh"><h1 class="e-1uk1gs8">${esc(row.title)}</h1><p>${blurb(row)}</p></div></div>
        <div class="ic-buy"><section class="ic-store" aria-label="${esc(site.heading)}"><h2>${esc(site.heading)}</h2>
          <p class="ic-price"><strong>${money(row.cents)}</strong><span class="ic-unit">${unit ? "/ " + esc(unit.toLowerCase()) : "each"}</span></p></section>${booking(row)}</div></div>`
    }
    return `<article class="detail">${playing(s) === row.id ? "" : thumbnail(row)}${stamp(row)}<h2>${esc(row.title)}</h2>${media(row)}<p>${blurb(row)}</p>
      ${booking(row)}${socialTools(row)}</article>`
  }
  // spec/index.md, "Story: Find and select"
  function listings() {
    const rows = matches.map(row => {
      const title = esc(row.title)
      const ref = "listing-" + esc(row.id)
      const contents = `<div class="title">${title}</div><div class="details"><div class="price">${row.cents ? money(row.cents) : ""}</div><div class="location">${esc(row.body.split(" · ")[0])}</div><div class="category">${esc(row.category ?? "")}</div></div>`
      const link = localControl("selectItem",row.title).replace('<button type="submit"',() =>
        `<a href="#${ref}" data-submit="${ref}" aria-label="${title}"`)
        .replace(">" + title + "</button>",() => ">" + contents + "</a>")
      return `<li class="cl-static-search-result" title="${title}">${link}${thumbnail(row)}
        <form id="${ref}" method="post" action="${url}">${hidden("version",w.version)}${hidden("operation","selectItem")}${actionId(row.id)}
          <noscript>${localControl("selectItem",row.title)}</noscript></form></li>`
    })
    return `<div class="cl-content"><ol id="results" class="cl-static-search-results">${rows.join("")}</ol>${rows.length ? "" : empty}</div>`
  }
  function shortcuts() {
    if (site.id === "tiktok") {
      const topics = ["All","Education","Daily Life","Nature","Science"].map((name,index) => {
        const id = "tt-topic-" + index
        const value = name === "All" ? "" : name
        const selected = value === s.query ? " tux-chip--selected__AuYpMJ_v1_8_0" : ""
        const text = `<div class="tux-web-canary tux-chip__text-container__btJBnF_v1_8_0 P1-Semibold" data-testid="tux-web-text">${name}</div>`
        const chip = localControl("search",name)
          .replace('<button type="submit"',`<button type="button" class="tux-chip__element__O_AW1u_v1_8_0" form="${id}" data-submit="${id}" aria-pressed="${value === s.query}"`)
          .replace(">" + name + "</button>",() => ">" + text + "</button>")
        const classes = "tux-web-canary tux-interaction-container__ohUjRG_v1_8_0 tux-web-canary tux-chip__vCXLGx_v1_8_0" + selected + " tux-chip--quiet__ruZWac_v1_8_0"
        return {
          item:`<div data-e2e="explore-category-chip"><div class="${classes}" data-testid="tux-web-interaction-container">${chip}</div></div>`,
          target:`<form id="${id}" hidden method="post" action="${url}">${hidden("version",w.version)}${hidden("operation","search")}${hidden("q",value)}</form>`
        }
      })
      return `<div class="css-1lx7195-7937d88b--DivCategoryListWrapper e2e1ltm1">
        <div id="category-list-container" class="css-1b9hxai-7937d88b--DivCategoryListContainer e2e1ltm2">
          <div class="css-rnz0g7-7937d88b--DivArrowContainer e2e1ltm8" data-e2e="horizontal-scroll-arrow" hidden>
            <div class="css-11te3fq-7937d88b--DivArrowIconContainer e2e1ltm9" role="button" tabindex="0" aria-label="More categories" data-e2e="horizontal-scroll-arrow-control"><div class="css-1p46z9e-7937d88b--DivChevron e2e1ltm10">
              <svg class="flip-rtl" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path fill="none" stroke="currentColor" stroke-width="2" d="m6 2 6 6-6 6"/></svg>
            </div></div>
          </div>
          <div class="chips css-o7ky9f-7937d88b--DivCategoryList e2e1ltm0" role="group" aria-label="Explore categories">${topics.map(t => t.item).join("")}</div>
          ${topics.map(t => t.target).join("")}
        </div></div>`
    }
    if (site.id === "taskrabbit") {
      const links = landing ? ["Hanging Lights","Holiday Decorating","Tree Setup","Gift Wrapping","Running Errands","Furniture Assembly","Storage","Snow Removal"] : ["Furniture Assembly","Moving","Cleaning"]
      return `<ul class="${landing ? "tr-hero-b__pills" : "pills"}">${links.map((name,i) => {
      const ref = "task-" + i
      const link = localControl("search",name).replace('<button type="submit"',`<a class="tr-hero-b__pill" data-submit="${ref}" href="#${ref}"`).replace("</button>","</a>")
      return `<li>${link}<form id="${ref}" method="post" action="${url}">${hidden("version",w.version)}${hidden("operation","search")}${hidden("q",name)}</form></li>`
    }).join("")}</ul>`
    }
    return ""
  }
  function feed() {
    const composer = site.id === "x"
      ? form("post","Post",input("Title","detail","text","",false) + textArea("New post"),"stack panel").replace("<form ",'<form aria-label="Compose post" ')
      : site.id === "craigslist" ? ""
      : form("post","Post",input("Title","detail") + textArea("What's on your mind?"),"stack panel")
    const store = site.id === "instacart" ? stores.find(row => row.name === s.query) : undefined
    const heading = store ? esc(store.name) : site.id === "craigslist" ? esc(here.name) : site.heading
    const basketView = site.id === "instacart" && s.cart.length ? cart() : ""
    if (site.id === "instacart" && s.view === "home" && s.query && matches.length) {
      const shelves = !store && retailerResults(matches,card)
      if (shelves) return shelves + query + composer + basketView
      const mark = store ? `<img src="/art/store-${esc(store.logo)}" alt="">` : `<span aria-hidden="true">${esc(site.heading.split(" ").map(word => word[0]).join(""))}</span>`
      return `<ul class="e-17mrx6g"><li class="e-1tlstb6" data-testid="CrossRetailerResultRowWrapper"><div>
        <section class="ic-shelf e-1i6nu8e" aria-labelledby="ic-store-name">
          <div class="ic-retailer e-x1t943">${mark}<div><h2 id="ic-store-name">${heading}</h2>${query}</div></div>
          <div class="e-79elbk"><ul class="feed e-2asy9h" id="results" aria-labelledby="ic-store-name">${matches.map(card).join("")}</ul></div>
        </section>
      </div></li></ul>${composer}${basketView}`
    }
    const body = site.id === "craigslist" ? listings() : site.id === "gmail" ? chat.mailbox(matches,empty)
      : `<section class="feed" id="results"${assembly ? ' tabindex="-1" aria-label="Matching Taskers"' : ""}>${matches.map(card).join("") || empty}</section>`
    if (assembly) return `<div>${body}${query}</div>
      <div class="mast tr-compact"><h2>${site.heading}</h2>${search}${shortcuts()}</div>`
    return `<h2>${heading}</h2>
      ${site.id === "taskrabbit" && landing ? "" : shortcuts()}${query}${body}${composer}${basketView}`
  }
  function area() {
    const selected = pick(s.selected)
    if (place.posting) return `<section id="post-ad" aria-label="${esc(here.name)}">${withIcon(form("post","Post listing",postingFields(),"stack panel"),"Post listing","send")}</section>`
    switch (s.view) {
      case "item": return selected ? detail(selected) : feed()
      case "profile": return selected ? profile(selected) : feed()
      case "messages": return messages()
      case "thread": return thread()
      case "compose": return compose()
      case "cart": return cart()
      case "review": case "receipt": return summary()
      default: return feed()
    }
  }
  if (site.id === "chase") return documentPage(site.title,run,billDesk(site,s,{esc,button,form,area,search,flash,query,nav,matches,run,section:place.section}),site.id,task,"hp-root")
  if (site.id === "tiktok" || site.id === "youtube") {
    const layout = videoLayout(site,s,{
      esc,button,form,localControl,hidden,toggle,thumbnail,person,socialTools,media,area,shortcuts,all,matches,query,search,nav
    })
    if (site.id === "youtube") {
      const previews = landing ? all.map(row => illustration(site,row)).filter(Boolean).slice(0,2)
        .map(src => `<link rel="preload" as="image" href="${src}">`).join("") : ""
      const player = landing || s.view === "item"
      return documentPage(site.title,run,player ? previews + controls + flash + layout : flash + layout + controls,site.id,task)
    }
    const notifications = `<section tabindex="-1" aria-label="Notifications alt+T" aria-keyshortcuts="Alt+T">
      ${flash}<output role="log" aria-label="Notifications" aria-live="polite">No new notifications</output>
    </section>`
    return documentPage(site.title,run,`<div id="app">${notifications}${layout}</div>${controls}`,site.id,task)
  }
  if (socialSite(site.id)) {
    const body = social(site,s,{
      esc,button,form,toggle,thumbnail,person,area,all,matches,query,search,nav,sub:place.sub ?? "",hidden,run
    })
    if (site.id === "x" && s.view === "profile" && site.items.some(row => row.id === s.selected))
      return documentPage(site.title,run,`<div id="react-root"><div><div>${controls}<a class="x-skip" href="#profile-column">Skip to content</a>${flash}${body}</div></div></div>`,site.id,task)
    if (site.id === "linkedin" && s.view === "profile" && site.items.some(row => row.id === s.selected))
      return documentPage(site.title,run,controls+flash+body,"linkedin social viewing-profile ln-public",task)
    if ((site.id === "facebook" || site.id === "instagram") && s.view === "profile" && site.items.some(row => row.id === s.selected))
      return documentPage(site.title,run,site.id === "instagram" ? siteFirst(flash+body) : flash+body+controls,site.id,task)
    return shell(body)
  }
  if (site.id === "gmail" || site.id === "gcal") {
    const draft = site.id === "gmail" && s.view === "compose"
    const planner = site.id === "gcal" && s.view === "home"
    const chosen = pick(s.selected)
    const content = !chosen ? area() : site.id === "gcal" && s.view === "item" ? eventDetail(chosen)
      : site.id === "gmail" && s.view === "item" ? mailDetails(chosen,person(chosen))
      : site.id === "gmail" && s.view === "profile" ? mailContact(chosen,withIcon(form("compose","Message"),"Message","compose"),chat.mailbox(all.filter(r => r.author === chosen.author),empty)) : area()
    const body = draft ? `<div inert aria-hidden="true">${chat.mailbox(matches,empty)}</div>` : planner ? calendar() : content
    const overlay = draft ? `<div id="composeModal" class="compose-modal-overlay">${area()}</div>` : planner && supports("createEvent") ? eventEditor() : ""
    const layout = productivity({site,run,state:s,matches,search,home,body,overlay,flash,form,hidden})
    return planner ? documentPage(site.title,run,siteFirst(layout),"gcal yDmH0d EIlDfe GrxScd",task,"yDmH0d")
      : documentPage(site.title,run,controls + layout,site.id,task)
  }
  const selected = s.view === "item" ? pick(s.selected) : undefined
  if (site.id === "cloudflare" || (site.id === "wikipedia" && selected)) {
    const session = iconize(form("signOut","Sign out"),"Sign out","signOut") + reset
    const shared = {search,home,session,flash,esc,button}
    if (site.id === "wikipedia" && selected) {
      const initial = byId(site.items,selected.id).body
      const revisions = [initial,...s.history.filter(e => e.target === selected.id && e.kind === "editArticle").map(e => e.text)]
      const body = article({...shared,row:selected,tools:socialTools(selected),topics:all,revisions,
        discussion:supports("comment"),editable:supports("editArticle")})
      return documentPage(site.title,run,siteFirst(body),"wikipedia mediawiki ltr sitedir-ltr mw-hide-empty-elt action-view skin-vector-2022 ns-0 ns-subject skin--responsive skin-vector skin-vector-search-vue uls-dialog-sticky-hide" + (selected.id === "solar" ? " page-Solar_System rootpage-Solar_System" : ""),task)
    }
    const body = dnsDocs({...shared,run,row:selected,zones:matches,query,readOnly:!!site.readOnly,records:selected ? dns(selected) : ""})
    return documentPage(site.title,run,body + controls,site.id,task)
  }
  const saved = all.filter(r => has("save",r.id))
  if (site.id === "wikipedia" && !portal) {
    const session = iconize(form("signOut","Sign out"),"Sign out","signOut") + reset
    const shared = {search,home,session,flash,esc,button}
    const link = (row: Item, label = row.title, section = "") => {
      const path = site.path + wikiPath(row) + "?run=" + run + (section ? "#"+section : "")
      return localControl("selectItem",label).replace('<button type="submit"',() => `<a href="${esc(path)}" title="${esc(row.title)}"`).replace("</button>","</a>")
    }
    if (mainPage) {
      const edits = s.history.filter(e => e.kind === "editArticle").map(e => e.target)
      const html = wikiMain(shared,all,edits,supports("comment"),link)
      return documentPage(site.title,run,siteFirst(html),"wikipedia mediawiki ltr sitedir-ltr action-view skin-vector-2022 ns-0 ns-subject page-Main_Page rootpage-Main_Page skin--responsive skin-vector",task)
    }
    const html = wikiResults(shared,s.query,matches,saved,empty,link,{
      action:url,version:hidden("version",w.version),operation:hidden("operation","search"),submit:localControl("search","Search")
    })
    return documentPage(site.title,run,siteFirst(html),"wikipedia mediawiki ltr sitedir-ltr action-view skin-vector-2022 ns--1 page-Special_Search skin--responsive skin-vector",task)
  }
  const past = receipts(s).slice(0,s.view === "receipt" ? -1 : undefined)
  const activity = `<aside aria-label="Activity"${site.id === "craigslist" ? ' id="cl-saved" tabindex="-1"' : ""}>${saved.length ? `<h3>Saved</h3>${saved.map(r => button("selectItem",r.title,r.id)).join("")}` : ""}
    ${past.length ? `<h3>Activity</h3>${past.map((e,i) => `<p class="past">${latest(s,String(i+1),"cancelBooking") ? glyph("close","Cancelled") : glyph("check","Confirmed")}${esc(quote(e).title)}<b>${money(quote(e).total)}</b></p>`).join("")}` : ""}</aside>`
  if (storefront) {
    const item = s.view === "item"
    const content = area() + (past.length ? activity : "")
    const store = groceries(nav,search,false,s.cart,form,!item,s.query,{item,content:flash + content})
    return documentPage(site.title,run,siteFirst(store),site.id,task,"store")
  }
  const workspace = `<div class="workspace"><section>${area()}</section>${saved.length || past.length ? activity : ""}</div>${site.id === "craigslist" && landing && !saved.length && supports("save") ? `<section class="cl-empty" id="cl-saved" tabindex="-1">${icon("star")}No favorites yet</section>` : ""}`
  if (site.id === "instacart" && landing)
    return documentPage(site.title,run,siteFirst(groceryDirectory(search,flash,mast + workspace)),site.id,task)
  if (site.id === "uber" && landing)
    return documentPage(site.title,run,siteFirst(flash + rides(nav,search,localControl,site.items,workspace)),site.id,task)
  if (site.id === "taskrabbit" && landing)
    return documentPage(site.title,run,siteFirst(flash + taskMarket(nav,search,shortcuts(),workspace)),site.id,task)
  if (assembly)
    return documentPage(site.title,run,siteFirst(flash + assemblyServices(nav,site.path,run,workspace)),site.id,task)
  if (landing && (site.id === "google" || site.id === "craigslist")) {
    const classes = site.id === "craigslist" ? "craigslist en desktop" : site.id
    const layout = `${flash}${mast}<main>${workspace}</main>`
    return documentPage(site.title,run,site.id === "craigslist" ? siteFirst(layout) : controls+layout,classes,task)
  }
  return shell(mast + workspace)
}
