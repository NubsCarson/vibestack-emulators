import type { Item, Site } from "./catalog.ts"
import { workspaceMark } from "./marks.vibe"
import { mailAddress, mailLabels, type Workspace } from "./workspace.ts"
import { esc, glyph, icon, iconize, tip, type IconName } from "./ui.ts"

const iconOnly = (control: string, label: string, name: IconName, attrs: string) =>
  control.replace("<button ",() => `<button ${attrs}${tip(label)} `).replace(">" + label + "</button>",() => ">" + icon(name) + "</button>")

// spec/index.md, "Story: Find and select"
export function productivitySearch(mail: boolean, field: string, submit: string) {
  const action = iconOnly(submit,"Search","search",'class="search-icon"')
  const close = `<button type="button" class="close-button"${tip("Close search")}>${icon("close")}</button>`
  if (!mail) return action + field + close
  const options = `<button type="button" class="search-options-btn" data-testid="search-options-btn" id="searchOptionsBtn" aria-controls="searchTips" aria-expanded="false"${tip("Show search options")} popovertarget="searchTips">${icon("filter")}</button>`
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
  run:string, site: Site, state: Workspace["state"], matches: Item[], search: string, home: string,
  body: string, overlay: string, flash: string,
  form(action: string, label: string, fields?: string, style?: string): string,
  hidden(name: string, value: string): string
}

// spec/index.md, "Story: Find and select"
function mailSearchOptions(form:Layout["form"],hidden:Layout["hidden"]) {
  const rows = [
    ["From","From","from"],["To","To","to"],["Subject","Subject","subject"],["HasWords","Has words","has-words"]
  ].map(([id,label,test]) => `<div class="search-options-row"><label for="search${id}">${label}</label>
      <input type="text" class="form-input" id="search${id}" placeholder="" data-testid="search-${test}" autocomplete="off" maxlength="320"></div>`)
  const choices = ["is:unread","is:starred","in:inbox","in:archive"].map(tag =>
    `<button type="button" data-operator="${tag}" aria-pressed="false"><code>${tag}</code></button>`)
  const fields = `${hidden("q","")}${rows.join("")}<div class="mail-operators">${choices.join("")}</div>
    <div class="search-options-actions"><button type="button" class="btn btn-text" popovertarget="searchTips" popovertargetaction="hide">Close</button>`
  const options = form("search","Search",fields,"mail-search-options")
    .replace('<button type="submit"', '<button type="submit" class="btn btn-primary" id="searchOptionsSearchBtn"')
    .replace("</form>","</div></form>")
  return `<section id="searchTips" popover aria-label="Search options">
    <div class="search-options-panel" id="searchOptionsPanel" data-testid="search-options-panel">${options}</div></section>`
}

const helpTopics = [
  ["Find messages","Select Show search options beside Search mail. Enter a sender, recipient or subject. Choose is:unread for unread messages, then select Search."],
  ["Read and reply","Open a subject to read its conversation. Use Your reply below the last message and choose Reply. Back to inbox returns to your messages."],
  ["Write an email","Choose Compose, then enter a local recipient and a subject. Type in Message Body. Send or Ctrl-Enter records the message in this run only."],
  ["Archive and star","Archive removes a thread from Inbox. You can still find it in Archived or All mail. Choose a star beside a subject to include it in Starred."],
  ["Keyboard shortcuts","Use / to focus search. In the message list, J and K move between subjects. Enter opens the focused message. In a conversation, R focuses the reply field."]
]

// spec/index.md, "Story: Find and select"
function workspaceSearch(title:string,topics = helpTopics) {
  const symbol = (name:"search"|"close") => icon(name).replace(' class="icon"',"")
  const options = topics.map(([title],i) =>
    `<div id="topic-${i}" role="option" aria-selected="false">${esc(title)}</div>`)
  return `<gws-search-header-trigger class="AiSearchTrigger_searchTrigger">
      <button class="AiSearchTrigger_searchTriggerButton" aria-label="Open search" aria-expanded="false" title="${title}">${symbol("search")}</button>
      <template shadowrootmode="open"><slot></slot><div class="search-backdrop" hidden></div>
        <div class="search-overlay" hidden><div class="search-container"><gws-ai-search-input>
          <template shadowrootmode="open"><div class="wrapper"><div class="shadow"></div><div class="container"><div class="container-inner">
            <form role="search"><div class="search-row">${icon("search").replace('class="icon"','class="sparkle-icon"')}
              <div class="input-wrapper"><input type="search" role="combobox" aria-label="Search" autocomplete="off" aria-expanded="false" aria-autocomplete="list" aria-controls="search-listbox" placeholder="${title}"></div>
              <button class="close-button" type="button" aria-label="Close search">${symbol("close")}</button>
            </div></form>
            <div class="suggestions" role="listbox" aria-label="Popular suggestions" id="search-listbox" hidden>
              <div class="suggestions-label">Popular suggestions</div>${options.join("")}
            </div><div class="sr-only" role="status"></div>
          </div></div></div></div></template>
        </gws-ai-search-input></div></div>
      </template>
    </gws-search-header-trigger>`
}

function answers(topics = helpTopics) {
  return topics.map(([title,answer,id]) => `<details><summary>${esc(title)}</summary><p${id ? ` id="${id}"` : ""}>${esc(answer)}</p></details>`).join("")
}

function mailHelp(run:string) {
  return `<dialog id="gmail-help" aria-labelledby="gmail-help-title" closedby="any">
    <header><h2 id="gmail-help-title">Gmail Help</h2>
      <div class="TemplateHeader_headerAside TemplateHeader_headerAsideWithSearch">${workspaceSearch("Search help")}</div>
      <button type="button" aria-label="Close help">${icon("close")}</button>
    </header>
    <div class="help-topics">${answers()}</div>
    <a href="/sites/gmail/products/gmail/?run=${run}">About Gmail</a>
  </dialog>`
}

// spec/index.md, "Story: Find and select"
const jumpLinks = [
  ["gemini-in-gmail","Gemini in Gmail","Navigate to the Gemini in Gmail section of the page"],
  ["business","Grow your business","Navigate to the Grow your business section of the page"],
  ["security","Security","Navigate to the Security section of the page"],
  ["plans","Compare plans","Navigate to the Plans section of the page"],
  ["customers","Customers","Jump to the customers section of the page"],
  ["faqs","FAQs","Navigate to the FAQs section of the page"]
]

const geminiFeatures = [
  ["Draft replies with help","Suggested drafts in the illustration are a preview. In this simulation you open a sample conversation and write each reply yourself."],
  ["Search your sample mailbox","Show search options beside Search mail filters by sender, subject or is:unread across the synthetic messages."],
  ["Keep threads organized","Archive finished threads and star the ones to revisit. Every change stays in this run."]
]

// spec/index.md, "Story: Find and select"
function geminiAccordion(inbox:string) {
  const items = geminiFeatures.map(([title,body],i) => `<gws-accordion-item><div slot="heading"><h3 class="Text_container Text_subheading Text_weight AccordionItem_heading">${esc(title)}</h3></div>
    <div slot="body"><div class="Text_container Text_body Text_lg AccordionItem_body"><p>${esc(body)}${i === 1 ? ` <span class="gws-button"><a class="button button--inline" href="${inbox}" aria-label="Open the sample inbox"><span class="button__content">Open the sample inbox</span></a></span>` : ""}</p></div></div>
    <template shadowrootmode="open"><link rel="stylesheet" href="/styles.css"><details class="accordion-item"${i ? "" : " open"}><summary class=" item item-header accordion-item__summary "><slot name="heading"></slot></summary>
      <div class="accordion-item__tab"><div class="item body"><slot name="body"></slot></div></div></details></template></gws-accordion-item>`)
  return `<section id="m7"><gws-accordion-5050-container><div class="Grid_grid Template5050Accordion_container">
    <div class="Grid_column"><div class="Template5050Accordion_column"><div class="Template5050Accordion_inner">${items.join("")}</div></div></div>
    <div class="Grid_column Template5050Accordion_featuredImage"><div class="Template5050Accordion_column"><div><picture><img class="Template5050Accordion_laptopImage" src="/marks/product/gmail-assist.webp" width="684" height="500" alt="An example of writing assistance in Gmail"></picture></div></div></div>
  </div></gws-accordion-5050-container></section>`
}

const calendarBinding = `data-story='spec/index.md, "Story: Find and select"' data-quint="search"`

const workspaceLink = (title:string,href:string,name:string,size = "") =>
  `<span class="gws-button"><a class="button${size}" href="${href}" aria-label="${name}"><span class="button__content">${title}</span></a></span>`

function workspaceHeader(run:string,actions:string,calendar?:{ bar:string, topics:string[][] }) {
  const menu = (title:string,items:string[][]) => `<details class="TemplateHeader_headerNavGroup" name="products">
    <summary class="TemplateHeader_headerNavGroupButton${title === "Products" ? " --active" : ""}">${title}</summary>
    <div>${items.map(([label,path])=>`<a class="TemplateHeader_navItem" href="${path}" aria-label="Open the ${label} page">${label}</a>`).join("")}</div></details>`
  const header = `<gws-header${calendar ? ` class="calendar-product" ${calendarBinding}` : ""}><header class="TemplateHeader_header">
    <div class="TemplateHeader_headerContent TemplateHeader_headerDesktopNav">
      <div class="TemplateHeader_hamburgerWrapper">
        <button type="button" class="TemplateHeader_hamburgerButton TemplateHeader_hamburgerOpen" aria-label="Open menu" aria-expanded="false" aria-controls="gws-nav">${icon("menu")}</button>
        <button type="button" class="TemplateHeader_hamburgerButton TemplateHeader_hamburgerClose" aria-label="Close menu" aria-controls="gws-nav" hidden>${icon("close")}</button>
      </div>
      <div class="TemplateHeader_headerLogos"><a class="TemplateHeader_headerLogo" aria-label="Open the Google Workspace page" href="#main">
        <img width="191" height="24" alt="Google Workspace" src="/marks/product/workspace.svg"></a></div>
      <nav id="gws-nav" class="TemplateHeader_headerNav" aria-label="Main navigation">
        <a class="TemplateHeader_headerSkipDesktop" href="#main">Skip to main content</a>
        ${menu("Solutions",calendar ? [["Overview","#main"],["Schedule","#schedule"],["Appointment booking","#appointment"]] : [["Overview","#main"],["Small Business","#business"],["Work Safer","#security"]])}
        ${menu("Products",[["Gmail","/sites/gmail/?run="+run],["Calendar","/sites/gcal/?run="+run],["Google Search","/sites/google/?run="+run]])}
        ${menu("Industries",calendar ? [["Retail","#organize"],["Professional services","#collaborate"]] : [["Retail","#business"],["Professional services","#customers"]])}
        <div class="TemplateHeader_headerNavGroup"><a class="TemplateHeader_headerNavGroupButton" href="${calendar ? "#ai" : "#gemini-in-gmail"}" aria-label="Open the AI page">AI</a></div>
        <div class="TemplateHeader_headerNavGroup"><a class="TemplateHeader_headerNavGroupButton" href="#plans" aria-label="Open the Pricing page">Pricing</a></div>
        ${menu("Resources",calendar ? [["Organize","#organize"],["Collaborate","#collaborate"],["Productivity","#productivity"],["FAQs","#faqs"]] : [["Security and trust","#security"],["Customer stories","#customers"],["FAQs","#faqs"]])}
      </nav>
      <div class="TemplateHeader_headerAside TemplateHeader_headerAsideWithSearch">
        ${workspaceSearch("Search",calendar?.topics)}
        ${actions}
      </div>
    </div>
  </header>${calendar?.bar ?? ""}</gws-header>`
  return calendar ? `<gws-dynamic-module-container><div class="TemplateHeader_dynamicFallbackModule">${header}</div></gws-dynamic-module-container>` : header
}

function workspaceHero(product:"gmail"|"calendar",heading:string,intro:string,actions:string) {
  const calendar = product === "calendar"
  const logo = calendar ? "/marks/product/calendar-title.webp" : "/marks/product/gmail-lockup.webp"
  const mobile = calendar ? "/marks/product/calendar-mobile.webp" : "/marks/product/gmail-mobile.webp"
  const hero = calendar ? "/marks/product/calendar-hero.webp" : "/marks/product/gmail-hero.webp"
  const alt = calendar ? "Google Calendar interface showing a weekly schedule and meeting details." : "Gemini in Gmail suggests a reply to an email."
  const jump = calendar ? "" : `<gws-jump-action-button><a href="#gemini-in-gmail" aria-label="Navigate to the Gemini in Gmail section of the page">${icon("arrow")}</a></gws-jump-action-button>`
  const content = `<div><div class="Grid_grid Template5050Hero_wrapper">
      <div class="Grid_column Template5050Hero_content${calendar ? "" : " Template5050Hero_fixedRightPadding"}">
        <picture><img class="Template5050Hero_eyebrowImage Template5050Hero_productLockupEyebrow" src="${logo}" alt="${calendar ? "Google Calendar logo" : "Gmail product logo lockup"}"></picture>
        <div class="Template5050Hero_heading"><h1 class="Heading_heading heading Heading_size:h1">${heading}</h1></div>
        <div class="Text_container Text_body Text_lg Template5050Hero_body">
          <p>${intro}</p>
          <div class="ButtonGroup_buttonGroup ButtonGroup_buttonGroupHorizontal button-group horizontal">${actions}
          </div>
        </div>
      </div>
      <div class="Grid_column Template5050Hero_featureImage"><picture><source media="(max-width:740px)" srcset="${mobile}" width="358" height="249">
        <source type="image/webp" srcset="${hero}"><img src="${hero}" width="566" height="${calendar ? 504 : 487}" alt="${alt}"></picture></div>
    </div>${jump}</div>`
  return `<section id="m2">${calendar ? `<gws-dynamic-module-container><div class="TemplateDynamicModuleContainer_fallbackModule"><section id="m2-2">${content}</section></div></gws-dynamic-module-container>` : content}</section>`
}

function workspaceJumps(id:string,links:string[][]) {
  const nav = links.map(([key,title,name],i) => `<div class="Text_container Text_body">
    <a class="TemplateJumplinks_link${i ? "" : " active"}" href="#${key}" aria-label="${name}" role="option" aria-selected="${!i}" tabindex="${i ? -1 : 0}"><span>${title}</span></a></div>`)
  return `<section id="${id}"><div class="Container_layout TemplateJumplinks_container TemplateJumplinks_containerDesktop TemplateJumplinks_containerTablet">
      <gws-jumplinks class="TemplateJumplinks_jumplinks jumplinks__static sticky:before">
        <span class="sr-only" id="gws-label">On this page</span>
        <div class="TemplateJumplinks_links" role="listbox" aria-orientation="horizontal" aria-labelledby="gws-label">${nav.join("")}</div>
      </gws-jumplinks>
    </div></section>`
}

export function gmailProduct(run:string) {
  const inbox = "/sites/gmail/?run=" + run
  const start = (size = "") => workspaceLink("Get started",inbox,"Get started with Google Workspace",size)
  const header = workspaceHeader(run,`<div class="TemplateHeader_headerAsideSecondaryButton">${workspaceLink("Admin console","/registry?run="+run,"Visit the admin console "," button--small button--low")}</div>
        ${workspaceLink("Contact sales","#contact","Contact the sales team at Google Workspace"," button--small button--medium")}
        ${start(" button--small")}`)
  const hero = workspaceHero("gmail","#1 email used worldwide","AI-powered, secure, and easy to use email trusted by billions of people and businesses.",`${start()}
            <span class="gws-button breakpoints--mobile"><a class="button button--low" aria-label="Contact the sales team at Google Workspace" href="#contact"><span class="button__content">Contact sales</span></a></span>`)
  const topic = (i:number,body:string) => `<section class="gws-section" id="${jumpLinks[i][0]}">
    <div class="Grid_grid TemplateSectionBreak_grid"><div class="Grid_column TemplateSectionBreak_container"><div class="Text_container Text_body Text_lg TemplateSectionBreak_copyGroup">
      <h2 class="Heading_heading heading Heading_size:h3">${jumpLinks[i][1]}</h2>
    </div></div></div>
    ${body}
  </section>`
  return `${header}
  <main id="main" tabindex="-1">
    <div id="m1"><div class="Spacer_spacer Spacer_filled Spacer_desktop Spacer_tablet Spacer_mobile Spacer_all"></div></div>
    ${hero}
    ${workspaceJumps("m3",jumpLinks)}
    <div class="gws-space"></div>
    ${topic(0,"")}${geminiAccordion(inbox)}
    ${topic(1,`<p>Use the sample calendar to plan a meeting and the inbox to share the agenda.</p><a href="/sites/gcal/?run=${run}">Open Calendar</a>`)}
    ${topic(2,'<p>Use the practice account. Approval and denial both stay on this device. Never enter a real password or verification code.</p>')}
    ${topic(3,`<p>This simulation uses a single local workspace. No plan or payment is required.</p><div id="contact"><h3>Contact sales</h3><p>Practice writing a request to the team from the sample mailbox. Delivery stays in this run.</p>${start()}</div>`)}
    ${topic(4,`<p>Find a sample customer conversation, read the latest message, and write a reply.</p><a href="${inbox}">Open Gmail</a>`)}
    ${topic(5,`<div class="help-topics">${answers()}</div>`)}
  </main><script src="/controls.js" defer></script>`
}

export function calendarProduct(run:string) {
  const calendar = "/sites/gcal/?run=" + run
  const signIn = (size = "") => workspaceLink("Sign in",calendar,"Sign in to use Google Calendar",size)
  const work = (size = "") => workspaceLink("Try Calendar for work",calendar,"Learn more about Google Calendar for work and businesses ",size+" button--medium")
  const topics = [
    ["How do I create an event?","Choose Create, add a title, date, time and location, then select Create event to save it in this run."],
    ["How do I find an appointment?","Search for a word from the event title, or switch from Month to Schedule to scan your bookings."],
    ["How do I respond to an invitation?","Open the planning meeting and choose Yes, No or Maybe. You can change your response by choosing again."],
    ["Can I share my calendar?","You can collaborate with others in the same local run. No invitation leaves the simulation."],
    ["Can AI schedule a meeting for me?","This calendar runs offline. Check the month for a free day, then use Create to set a time.","ai"],
    ["What does Calendar cost here?","The sample workspace is free to use in this run.","plans"]
  ]
  const bar = `<gws-action-bar>${signIn(" button--small")}${work(" button--small")}</gws-action-bar>`
  const header = workspaceHeader(run,work(" button--small")+signIn(" button--small"),{bar,topics})
  const hero = workspaceHero("calendar","Shareable online calendar","Spend less time planning and more time doing with a calendar you can share.",signIn()+work())
  const sections = [
    ["schedule","Schedule",`<p>Switch between Month and Schedule to see where a meeting fits.</p><a href="${calendar}">Open Google Calendar</a>`],
    ["appointment","Appointment booking","<p>Pick an open time, then use Create to add a visit and its location to your calendar.</p>"],
    ["organize","Organize","<p>Give each shift or store visit a clear title so you can find it again with Search.</p>"],
    ["collaborate","Collaborate","<p>Open a client meeting to review the details. Your team can see your response in this run.</p>"],
    ["productivity","Productivity","<p>Use the arrow keys to move between dates. Press Page Up or Page Down to move a month at a time.</p>"],
    ["faqs","FAQs",`<div class="help-topics">${answers(topics)}</div>`]
  ]
  const jumps = sections.map(([id,title]) => [id,title,`Jump to the ${title} section`])
  return `${header}
  <main id="main" class="calendar-product" tabindex="-1" ${calendarBinding}>
    ${hero}
    ${workspaceJumps("m4",jumps)}
    ${sections.map(([id,title,body]) => `<section id="${id}" class="gws-section"><h2 class="Heading_heading heading Heading_size:h3">${title}</h2>${body}</section>`).join("")}
  </main><script src="/controls.js" defer></script>`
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
export function productivity({run,site,state,matches,search,home,body,overlay,flash,form,hidden}: Layout) {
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
  const tips = mail ? mailSearchOptions(form,hidden) : ""
  const support = mail ? `<button type="button" class="icon-btn" aria-controls="gmail-help" aria-haspopup="dialog"${tip("Support")}>${icon("help")}</button>`
    : `<a class="icon-btn" href="/sites/gcal/products/calendar/?run=${run}" ${calendarBinding}${tip("About Google Calendar")}>${icon("help")}</a>`
  const mast = `<header class="top-bar mast" id="topBar">
    <div class="top-bar-left"><button type="button" class="menu-toggle icon-btn" id="menuToggle" data-testid="menu-toggle"${tip("Main menu")} aria-controls="sidebar" aria-expanded="true">${icon("menu")}</button>
    <div class="logo" data-testid="${site.id}-logo">${workspaceMark(mail ? "gmail" : "gcal")}<h1 class="logo-text">${mail ? "Gmail" : "Calendar"}</h1>${site.readOnly ? glyph("eye","Read-only") : ""}</div></div>
    ${search}${tips}<div class="top-bar-right">${support}${widget ? `<a class="icon-btn" href="#calendar-widget"${tip("Expand calendar")}>${icon("fullscreen")}</a>` : ""}${iconize(form("reset","Reset run"),"Reset run","reset")}${iconize(form("signOut","Sign out"),"Sign out","signOut")}
      <span class="user-avatar" id="userAvatar" data-testid="user-avatar" title="Riley Park"><span id="userInitials">RP</span></span></div></header>`
  if (widget) return `${body}<div class="productivity" data-view="${state.view}">${mast}${sidebar}${overlay}</div>`
  const list = active || state.view === "messages"
  const back = mail ? "Back to inbox" : "Back to calendar"
  const action = list
    ? iconOnly(state.view === "messages" ? form("messages","Refresh") : filter(state.query,"Refresh"),"Refresh","reset",'class="toolbar-btn icon-btn" data-testid="toolbar-refresh"')
    : iconOnly(filter("",back),back,"back",'class="toolbar-btn icon-btn" data-testid="back-to-list"')
  const toolbar = `<div class="toolbar" id="toolbar"><div class="toolbar-left">${action}</div></div>`
  const skip = mail ? '<nav class="TemplateHeader_headerNav" aria-label="Skip links"><a class="TemplateHeader_headerSkipDesktop" href="#mainContent">Skip to main content</a></nav>' : ""
  return `<div class="productivity" data-view="${state.view}">${skip}${mast}${sidebar}
    <main class="main-content" id="mainContent" tabindex="-1" data-testid="main-content">
    ${toolbar}${flash}<div class="content-wrapper workspace" id="contentWrapper"><section>${body}${overlay}</section></div></main>${mail ? mailHelp(run) : ""}</div>`
}
