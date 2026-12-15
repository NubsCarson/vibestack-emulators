import type { Item, Site } from "./catalog.ts"
import { workspaceMark } from "./marks.ts"
import { mailAddress, mailLabels, type Workspace } from "./workspace.ts"
import { esc, glyph, icon, iconize, tip, type IconName } from "./ui.ts"

const iconOnly = (control: string, label: string, name: IconName, attrs: string) =>
  control.replace("<button ",() => `<button ${attrs}${tip(label)} `).replace(">" + label + "</button>",() => ">" + icon(name) + "</button>")

// spec/index.md, "Story: Find and select"
export function productivitySearch(mail: boolean, field: string, submit: string) {
  const action = iconOnly(submit,"Search","search",'class="search-icon"')
  const close = `<button type="button" class="close-button"${tip("Close search")}>${icon("close")}</button>`
  if (!mail) return action + field + close
  const options = `<button type="button" class="search-options-btn" data-testid="search-options-btn" id="searchOptionsBtn"${tip("Show search options")} popovertarget="searchTips">${icon("filter")}</button>`
  return field.replace(/<input [^>]+>/,input => `${action}<div id="searchBar" class="search-bar input-wrapper" data-testid="search-bar">${input}</div>${close}${options}`)
}

const initials = (name: string) => name.split(" ").map(part => part[0]).join("").slice(0,2)

// spec/index.md, "Story: Exchange messages"
export function mailDetails(row: Item, sender: string) {
  return `<article class="email-detail details"><h2 class="email-detail-subject">${esc(row.title)}</h2>
    <ul class="facts"><li>${icon("user")}${sender}<span>${esc(mailAddress(row.author))}</span></li><li>${icon("inbox")}riley@example.test</li></ul>
    <p>${esc(row.body)}</p></article>`
}

// spec/index.md, "Story: Exchange messages"
export function mailContact(row: Item, message: string, threads: string) {
  return `<article class="contact"><span class="avatar" aria-hidden="true">${esc(initials(row.author))}</span>
    <div><h2>${esc(row.author)}</h2><p>${esc(mailAddress(row.author))}</p></div>${message}</article>${threads}`
}

type Layout = {
  site: Site, state: Workspace["state"], matches: Item[], search: string, home: string,
  body: string, overlay: string, flash: string,
  form(action: string, label: string, fields?: string, style?: string): string,
  hidden(name: string, value: string): string
}

// spec/index.md, "Story: Find and select"
function monthPreview(rows: Item[], filter: (query: string, label: string) => string) {
  const dates = new Set(rows.map(r => r.body.slice(0,10)))
  const month = [...dates].sort()[0]?.slice(0,7)
  if (!month) return ""
  const first = new Date(month + "-01T00:00:00Z")
  const last = new Date(+first)
  last.setUTCMonth(last.getUTCMonth()+1,0)
  const label = first.toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"})
  const days = Array.from({length:last.getUTCDate()},(_,i) => {
    const day = String(i+1)
    const date = month + "-" + day.padStart(2,"0")
    return dates.has(date)
      ? filter(date,day).replace("<button ",() => `<button${tip("Events on " + date)} `)
      : `<span>${day}</span>`
  })
  return `<section class="month-preview" aria-label="Dates with events"><h3>${label}</h3>
    <div>${["S","M","T","W","T","F","S"].map(day => `<b>${day}</b>`).join("")}
      ${"<span></span>".repeat(first.getUTCDay())}${days.join("")}</div></section>`
}

// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Find and select"
export function productivity({site,state,matches,search,home,body,overlay,flash,form,hidden}: Layout) {
  const mail = site.id === "gmail"
  const active = state.view === "home"
  const widget = !mail && active
  const query = state.query.toLowerCase()
  const filter = (q: string,label: string) => form("search",label,hidden("q",q))
  function nav(key: string, name: IconName, label: string, html: string, current: boolean, count = 0) {
    const number = count ? `<span aria-hidden="true" class="nav-item-count" data-testid="sidebar-count-${key}">${count}</span>` : ""
    const contents = html.replace(">" + label + "</button>",() =>
      `>${icon(name)}<span class="nav-item-text">${label}</span>${number}</button>`)
    return `<div class="nav-item${current ? " active" : ""}" data-route="${key}" data-testid="sidebar-${key}">${contents}</div>`
  }
  const compose = form("compose","Compose").replace('gh="cm"','gh="cm" class="compose-btn"')
    .replace(">Compose</div>",() => ">" + icon("compose") + "Compose</div>")
  const create = mail ? compose : !site.actions.includes("createEvent") ? "" : active
    ? `<a class="create-event" href="#event-editor">${icon("plus")}Create</a>`
    : filter("","Create").replace(/action="([^"]*)"/,(_,url: string) => `action="${url}#event-editor"`)
      .replace("<button ",() => '<button class="create-event" ').replace(">Create</button>",() => `>${icon("plus")}Create</button>`)
  const unread = site.messages.filter(row => {
    const labels = mailLabels(state,row.id)
    return labels.includes("UNREAD") && labels.includes("INBOX")
  }).length
  const links = mail
    ? nav("inbox","inbox","Inbox",home,active && !query,unread)
      + nav("starred","star","Starred",filter("is:starred","Starred"),active && query === "is:starred")
      + nav("unread","unread","Unread",filter("in:inbox is:unread","Unread"),active && query === "in:inbox is:unread")
      + nav("allmail","messages","All mail",form("messages","All mail"),state.view === "messages")
      + nav("archive","archive","Archived",filter("in:archive","Archived"),active && query === "in:archive")
    : nav("home","home","Home",home,active && !query)
      + nav("today","calendar","Today",filter("2026-12-14","Today"),active && query === "2026-12-14")
  const sidebar = `<nav class="sidebar" id="sidebar" data-testid="sidebar" aria-label="Workspace">
    ${create ? `<div class="compose-btn-wrapper">${create}</div>` : ""}
    <div class="sidebar-nav" id="sidebarNav">${links}</div>
    ${mail ? "" : monthPreview(matches,filter)}</nav>`
  const tips = mail ? `<section id="searchTips" popover aria-label="Search options">
    <code>from:maya.chen@example.test</code><code>subject:"Revised itinerary"</code><code>is:unread</code></section>` : ""
  const mast = `<header class="top-bar mast" id="topBar">
    <div class="top-bar-left"><button type="button" class="menu-toggle icon-btn" id="menuToggle" data-testid="menu-toggle"${tip("Main menu")} aria-controls="sidebar" aria-expanded="true">${icon("menu")}</button>
    <div class="logo" data-testid="${site.id}-logo">${workspaceMark(mail ? "gmail" : "gcal")}<h1 class="logo-text">${mail ? "Gmail" : "Calendar"}</h1>${site.readOnly ? glyph("eye","Read-only") : ""}</div></div>
    ${search}${tips}<div class="top-bar-right">${widget ? `<a class="icon-btn" href="#calendar-widget"${tip("Expand calendar")}>${icon("fullscreen")}</a>` : ""}${iconize(form("reset","Reset run"),"Reset run","reset")}${iconize(form("signOut","Sign out"),"Sign out","signOut")}
      <span class="user-avatar" id="userAvatar" data-testid="user-avatar" title="Riley Park"><span id="userInitials">RP</span></span></div></header>`
  if (widget) return `<div class="productivity" data-view="${state.view}">${mast}${sidebar}${overlay}</div>${body}`
  const list = active || state.view === "messages"
  const back = mail ? "Back to inbox" : "Back to calendar"
  const action = list
    ? iconOnly(state.view === "messages" ? form("messages","Refresh") : filter(state.query,"Refresh"),"Refresh","reset",'class="toolbar-btn icon-btn" data-testid="toolbar-refresh"')
    : iconOnly(filter("",back),back,"back",'class="toolbar-btn icon-btn" data-testid="back-to-list"')
  const toolbar = `<div class="toolbar" id="toolbar"><div class="toolbar-left">${action}</div></div>`
  const skip = mail ? '<nav class="TemplateHeader_headerNav" aria-label="Skip links"><a class="TemplateHeader_headerSkipDesktop" href="#mainContent">Skip to main content</a></nav>' : ""
  return `<div class="productivity" data-view="${state.view}">${skip}${mast}${sidebar}
    <main class="main-content" id="mainContent" tabindex="-1" data-testid="main-content">
    ${toolbar}${flash}<div class="content-wrapper workspace" id="contentWrapper"><section>${body}${overlay}</section></div></main></div>`
}
