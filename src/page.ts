import { readFileSync } from "node:fs"
import { renderPortal } from "../emulators/wikipedia/portal.mjs"
import { illustration } from "./illustrations.ts"
import { taskFor } from "./tasks.ts"
import { sites, surfaces, type Site, type Item } from "./catalog.ts"
import { records, byId, results, recipients, marked, latest, playing, money, basket, cartTotal, windows, routes, tiers, quote, receipts, balance, dnsRecords, type Workspace } from "./workspace.ts"

const buttons = new Map(readFileSync(new URL("./buttons.html", import.meta.url),"utf8").trim().split(/\r?\n/)
  .map(markup => [markup.match(/data-quint="([^"]+)"/)![1], markup]))

export function esc(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;")
}
const attrs = (fields: Record<string,string>) => Object.entries(fields)
  .map(([key,value]) => `${key}="${esc(value)}"`).join(" ")
const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${esc(value)}">`
const select = (label: string, name: string, options: string[]) =>
  `<label>${label}<select name="${name}" required>${options.map(v => `<option>${esc(v)}</option>`).join("")}</select></label>`
const input = (label: string, name: string, type = "text", value = "") =>
  `<label>${label}<input name="${name}" type="${type}" required maxlength="160" value="${esc(value)}"></label>`
const textArea = (label: string, text = "") => `<label>${label}<textarea name="text" required maxlength="1500" rows="3">${esc(text)}</textarea></label>`
const actionId = (item: string) => hidden("item", item)
export const documentPage = (title: string, run: string, content: string, id = "directory") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)} · Local simulation</title><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/styles.css"></head>
  <body class="${id}"><header class="bar"><a href="/?run=${run}"><b>V</b> Vibestack</a><strong>Local simulation</strong><span>Synthetic data only · Nothing leaves this workspace</span><code>${run}</code></header>${content}</body></html>`

// spec/index.md, "Story: Enter a simulation"
export function directory(run: string, available = sites) {
  const teaser: Record<string,string> = {
    craigslist:"Find a listing, contact a seller or post an ad.",
    linkedin:"Search the feed, connect and message a colleague.",
    x:"Explore posts, follow people and join a thread.",
    tiktok:"Play a short video and leave a comment.",
    instagram:"Browse a photo grid, save a post and send a note.",
    facebook:"Find friends and share an update.",
    chase:"Review bills, schedule a payment and read secure mail.",
    youtube:"Watch a video, comment or subscribe to a channel.",
    spotify:"Find a track and add it to a playlist.",
    instacart:"Shop groceries, pick a window and place an order.",
    uber:"Choose a destination, compare rides and request a pickup.",
    taskrabbit:"Compare taskers and book a time.",
    wikipedia:"Find an article, edit the text or join the talk page.",
    google:"Search a local index and save a result.",
    cloudflare:"Inspect a zone and manage its DNS records.",
    gmail:"Search mail, organize a thread and send a reply.",
    gcal:"Find a meeting, respond or create a new event."
  }
  return documentPage("Website directory", run, `<main>
  <div class="welcome"><div><span class="eyebrow">Browser lab · ${sites.length} websites</span>
  <h1>Choose a simulation</h1><p>Share a run across browsers and APIs, or give each agent its own name.</p></div>
  <form class="run" action="/"><label>Run name<input required name="run" value="${run}" pattern="[a-zA-Z0-9_\\-]{1,64}"></label><button>Open run</button></form></div>
  <nav class="directory-tools" aria-label="Developer tools"><a href="/registry?run=${run}">API servers and sources</a>
    <a href="/api/tasks?run=${run}">Agent tasks</a><a href="/api/catalog?run=${run}">JSON catalog</a><a href="/api/upstream">Source index JSON</a></nav>
  <nav class="cards" aria-label="Simulations">${available.map(site => `<a class="tile ${site.id}" href="${site.path}?run=${run}">
    <span>${site.category}</span><h2>${site.title} <span aria-hidden="true">→</span></h2><p>${site.readOnly ? "Search and read only." : teaser[site.id]}</p>
    <small>${site.actions.length} actions</small></a>`).join("")}</nav></main>`)
}

export function page(site: Site, run: string, w: Workspace, error = "") {
  const s = w.state
  const supports = (action: string) => site.actions.includes(action)
  const url = site.path + "?run=" + run
  function localControl(action: string, label: string) {
    const template = buttons.get(action) ?? buttons.get("participate")!
    const control = template.replace("{action}", action).replace("{label}", () => esc(label))
    const observed = (extra: string) => control.replace('<button type="submit"',() => '<button ' + extra)
    if (site.id === "x") {
      const ids: Record<string,string> = { like:"like",save:"bookmark",comment:"reply" }
      const id = label === "Message" ? "sendDMFromProfile" : ids[action]
      if (id) return observed(`type="button" role="button" data-testid="${id}" aria-label="${esc(label)}" data-submit=""`)
    }
    if (site.id === "linkedin" && action === "follow") return observed('type="button" aria-label="Follow" data-submit=""')
    if (site.id === "instagram" && action === "compose" && label === "Message")
      return control.replace('<button type="submit"','<div role="button" tabindex="0" data-submit=""').replace("</button>","</div>")
    if (site.id === "spotify" && label === "Search")
      return observed('type="submit" data-testid="search-icon" aria-label="Search" tabindex="-1"')
    if (site.id === "spotify" && label === "Home") return observed('type="submit" data-testid="home-button" aria-label="Home"')
    return control
  }
  function form(action: string, label: string, fields = "", style = "inline") {
    if (!supports(action)) return ""
    const control = localControl(action,label)
    const formAttrs = style === "search" ? surfaces[site.id]?.form : undefined
    const classes = [style,formAttrs?.class].filter(Boolean).join(" ")
    const identity = formAttrs?.id ? `id="${esc(formAttrs.id)}"` : ""
    return `<form method="post" action="${url}" class="${classes}" ${identity} ${style === "search" ? 'role="search"' : ""}>
      ${hidden("version",w.version)}${hidden("operation",action)}${fields}
      ${control}</form>`
  }
  const button = (action: string, label: string, item: string) => form(action, label, actionId(item))
  const mission = taskFor(site, run, s)
  const completed = site.readOnly ? "✓ Research complete" : "✓ Task completed"
  const exercise = `<details class="mission"><summary>${mission.completed ? completed : "Practice task"}</summary><p>${esc(mission.instruction)}${mission.requiresConfirmation ? " Ask for confirmation before committing the action." : ""}</p></details>`
  const flash = error ? `<p role="alert">${esc(error)}</p>` : ""
  const controls = s.phase === "Active" && ["craigslist","instagram","linkedin","x"].includes(site.id)
    ? '<script src="/controls.js" defer></script>' : ""
  const shell = (body: string) => documentPage(site.title, run, `${controls}<main>${flash}${body}${exercise}</main>`, site.id)
  const heading = `<span class="eyebrow">${site.category} simulation${site.readOnly ? " · Read-only research" : ""}</span><h1>${site.title}</h1>`
  if (s.phase === "Guest") return shell(`<section class="login">${heading}<p>Practice with the demo account.</p><article><strong>Riley Park</strong><p>riley@example.test</p>${form("signIn","Sign in")}</article><p>No real password or personal details are needed.</p></section>`)
  if (s.phase === "Challenge") return shell(`<section class="login">${heading}<h2>Two-step verification</h2><p>Choose the response from your simulated device.</p>
    ${form("verify","Verify",`<fieldset><legend>Demo approval</legend><label><input type="radio" name="approved" value="true" checked> Approve sign-in</label><label><input type="radio" name="approved" value="false"> Deny sign-in</label></fieldset>`,"stack")}
    ${form("signOut","Cancel")}</section>`)

  // spec/index.md, "Story: Find and select"
  const surface = surfaces[site.id]
  const field = {
    ...(surface?.tag === "textarea" ? {} : {type:["gmail","gcal"].includes(site.id) ? "search" : "text"}),
    ...(surface ? surface.attrs : {placeholder:site.prompt}),
    name:site.search.field,"aria-label":site.search.label
  }
  let inputMarkup = surface?.tag === "textarea"
    ? `<textarea ${attrs(field)}>${esc(s.query)}</textarea>`
    : `<input ${attrs(field)} value="${esc(s.query)}">`
  for (const wrapper of surface?.wrappers ?? []) inputMarkup = `<div ${attrs(wrapper)}>${inputMarkup}</div>`
  const suggestions = surface?.attrs["aria-controls"]
  if (suggestions) inputMarkup += `<div id="${esc(suggestions)}" role="listbox" hidden></div>`
  const search = form("search","Search",inputMarkup,"search")
  const home = form("search",site.id === "gmail" ? "Inbox" : "Home", hidden("q",""))
  const nav = `<nav aria-label="Workspace">${home}${form("messages",site.id === "gmail" ? "All mail" : "Messages")}${form("compose","Compose")}${form("signOut","Sign out")}${form("reset","Reset run")}</nav>`
  const portal = site.id === "wikipedia" && !s.query && s.view === "home"
    ? renderPortal({ actionUrl:url,version:w.version,buttonHtml:buttons.get("search")!.replace("{action}","search").replace("{label}","Search") }) : ""
  const bar = `<section class="mast">${portal ? "" : heading + search}${nav}</section>${portal}`
  const matches = results(site,s)
  const query = s.query ? `<p role="status">${matches.length || "No"} results for “${esc(s.query)}”</p>` : ""
  const has = (kind: string, id: string) => marked(s, id, kind)
  const all = records(site,s)
  const pick = (id: string) => all.find(r => r.id === id)
  const person = (row: Item) => supports("profile") && row.author !== "You"
    ? button("profile",row.author,row.id) : esc(row.author)
  const toggle = (row: Item, kind: string, label: string, undo: string, target = row.id) =>
    has(kind,target) ? button("un" + kind,undo,row.id) : button(kind,label,row.id)
  const stamp = (row: Item) => `<div class="byline">${person(row)}${row.cents ? `<strong>${money(row.cents)}${site.id === "taskrabbit" ? "/hr" : ""}</strong>` : ""}</div>`
  function media(row: Item) {
    if (!supports("play")) return ""
    const active = playing(s) === row.id
    const audio = site.id === "spotify"
    const id = row.author === "You" ? "solar" : row.id
    const sample = audio
      ? `<audio autoplay muted loop controls aria-label="Local audio preview" src="/media/${id}.ogg"></audio>`
      : `<video autoplay muted loop playsinline aria-label="Local video preview" src="/media/${id}.webm"></video>`
    return `<section class="player" aria-label="Media player">${active
      ? `<span role="status">Now playing · ${esc(row.title)}</span>${button("pause","Pause",row.id)}${sample}`
      : button("play","Play",row.id)}<small>${audio ? "8 second preview · Starts muted" : "15 second preview · No sound"}</small></section>`
  }
  const empty = `<p>No matches. Try another search.</p>`
  const date = input("Date","date","date","2026-12-18")
  const time = input("Start time","time","time","13:00")
  function thumbnail(row: Item) {
    const src = illustration(site,row)
    return src ? `<img class="art" src="${src}" width="480" height="300" alt="${esc(row.title)} preview">` : ""
  }
  function card(row: Item) {
    const art = thumbnail(row)
    const price = site.id === "instacart" ? button("addToCart","Add " + row.title,row.id) : ""
    return `<article>${art}${stamp(row)}<h3>${button("selectItem",row.title,row.id)}</h3><p>${esc(row.body)}</p>${price}</article>`
  }

  // spec/index.md, "Story: Exchange messages"
  function listMail(rows: Item[]) {
    return `<div class="scroll"><table id="results"><thead><tr><th>From</th><th>Subject</th><th>State</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td>${esc(r.author)}</td><td>${button("readMessage",r.title,r.id)}</td><td>${has("star",r.id) ? "★ " : ""}${latest(s,r.id,"readMessage") ? "Read" : "Unread"}${has("archive",r.id) ? " · Archived" : ""}</td></tr>`).join("")}</tbody></table></div>${rows.length ? "" : empty}`
  }
  function messages() {
    const outbound = s.history.filter(e => e.kind === "writeMessage").reverse()
    return `<h2>${site.id === "gmail" ? "All mail" : "Messages"}</h2>${listMail(site.messages)}
      <h2>Sent</h2>${outbound.map(e => `<article><strong>To ${esc(e.target)}</strong><h3>${esc(e.detail)}</h3><p>${esc(e.text)}</p></article>`).join("") || "<p>No sent messages.</p>"}`
  }
  function thread() {
    const row = byId(site.messages, s.selected)
    const replies = s.history.filter(e => e.kind === "reply" && e.target === row.id)
    return `<article><h2>${esc(row.title)}</h2>${stamp(row)}<p>${esc(row.body)}</p>
      <div class="tools">${site.id === "gmail" ? button("selectItem","View message details",row.id) : ""}${toggle(row,"star","Star","Unstar")}${has("archive",row.id) ? "Archived" : button("archive","Archive",row.id)}</div>
      ${replies.map(e => `<blockquote><strong>You</strong><p>${esc(e.text)}</p></blockquote>`).join("")}
      ${form("reply","Reply",textArea("Your reply"),"stack")}</article>`
  }
  function compose() {
    const author = pick(s.selected)?.author ?? site.messages.find(r => r.id === s.selected)?.author
    const options = recipients(site).sort((a,b) => Number(b === author) - Number(a === author))
    return `<article><h2>New message</h2>${form("writeMessage","Send",select("To","item",options) + input("Subject","detail") + textArea("Message"),"stack")}</article>`
  }

  // spec/index.md, "Story: Participate on a site"
  function profile(row: Item) {
    const subscribe = site.id === "youtube"
    return `<article><span class="eyebrow">${subscribe ? "Channel" : "Profile"}</span><h2>${esc(row.author)}</h2><p>${esc(row.body)}</p>
      <div class="tools">${toggle(row,"follow",subscribe ? "Subscribe" : "Follow",subscribe ? "Unsubscribe" : "Unfollow",row.author)}
      ${has("friend",row.author) ? "Request sent" : button("friend",site.id === "linkedin" ? "Connect" : "Add friend",row.id)}
      ${form("compose","Message")}</div></article>
      <section class="feed">${all.filter(r => r.author === row.author).map(card).join("")}</section>`
  }
  function socialTools(row: Item) {
    const comments = s.history.filter(e => e.kind === "comment" && e.target === row.id)
    const lists = s.history.filter(e => e.kind === "playlist" && e.target === row.id)
    return `<div class="tools">${toggle(row,"like","Like","Unlike")}${toggle(row,"save",site.id === "x" ? "Bookmark" : "Save",site.id === "x" ? "Remove Bookmark" : "Unsave")}
      ${site.id === "craigslist" ? form("compose","Reply to listing") : ""}</div>
      ${lists.map(e => `<p>In playlist · ${esc(e.text)}</p>`).join("")}
      ${form("playlist","Add to playlist",actionId(row.id) + input("Playlist name","text"),"stack")}
      ${form("editArticle","Publish changes",actionId(row.id) + textArea("Edit source", row.body),"stack")}
      ${supports("comment") ? `<h3>${site.id === "wikipedia" ? "Talk" : "Comments"}</h3>` : ""}
      ${comments.map(e => `<blockquote>${esc(e.text)}</blockquote>`).join("")}
      ${form("comment","Comment",actionId(row.id) + textArea("Add a comment"),"stack")}`
  }
  function dns(row: Item) {
    const rows = dnsRecords(s,row.id)
    return `<h3>DNS records</h3><div class="scroll"><table><thead><tr><th>Type</th><th>Name</th><th>Content</th><th>Actions</th></tr></thead>
      <tbody><tr><td>A</td><td>www</td><td>${esc(row.body.split(" · ").at(-1) ?? "")}</td><td>Seed</td></tr>
      ${rows.map(r => `<tr><td>A</td><td>${esc(r.name)}</td><td>${esc(r.address)}</td><td>${button("deleteRecord","Delete record",r.id)}</td></tr>`).join("")}</tbody></table></div>
      ${form("addRecord","Add record",actionId(row.id) + input("Name","text") + input("Demo IPv4 address","detail","text","192.0.2.42"),"stack")}`
  }
  function calendar() {
    return `<div class="scroll"><table id="results"><caption>Agenda · local time</caption><thead><tr><th>When and where</th><th>Event</th><th>Going?</th></tr></thead>
      <tbody>${[...matches].sort((a,b) => a.body.localeCompare(b.body)).map(r => `<tr><td><time>${esc(r.body)}</time></td><td>${button("selectItem",r.title,r.id)}</td><td>${esc(latest(s,r.id,"respond")?.text ?? "No response")}</td></tr>`).join("")}</tbody></table></div>
      ${form("createEvent","Create event",input("Event title","text") + date + time + input("Location","detail"),"stack panel")}`
  }

  // spec/index.md, "Story: Review and confirm"
  function cart() {
    return `<article><h2>Cart (${s.cart.length})</h2>
      ${basket(site,s).map((r,i) => `<div class="line"><span>${esc(r.title)} · ${money(r.cents)}</span>${form("removeFromCart","Remove " + r.title,hidden("position",String(i)))}</div>`).join("")}
      <strong>Subtotal ${money(cartTotal(site,s))}</strong>
      ${s.cart.length ? form("review","Check out",select("Delivery window","slot",windows),"stack") : "<p>Your cart is empty.</p>"}</article>`
  }
  function booking(row: Item) {
    if (site.id === "instacart") return button("addToCart","Add to cart",row.id)
    if (site.id === "uber") return form("review","Review ride",select("Pickup","pickup",routes) + select("Ride type","tier",tiers),"stack")
    if (site.id === "taskrabbit") return form("review","Review booking",date + time + select("Hours","hours",["1","2","3","4"]),"stack")
    if (site.id === "chase") return receipts(s).some(e => e.target === row.id)
      ? "<p>Payment scheduled</p>" : form("review","Review payment",date,"stack")
    return ""
  }
  function summary() {
    const paid = s.view === "receipt"
    const orders = receipts(s)
    const details = paid ? quote(orders.at(-1)!) : JSON.parse(s.pending) as ReturnType<typeof quote>
    const label: Record<string,string> = { instacart:"Place order", uber:"Request ride", taskrabbit:"Confirm booking", chase:"Schedule payment" }
    const cancelled = !!latest(s,String(orders.length),"cancelBooking")
    return `<article><span class="eyebrow">${paid ? "Receipt #" + orders.length : "Review before confirming"}</span>
      <h2>${esc(details.title)}</h2><p>${esc(details.description)}</p><p>Total <strong>${money(details.total)}</strong></p>
      ${paid ? `<p role="status">${cancelled ? "Booking cancelled" : "Confirmed in this simulation"}</p>${cancelled ? "" : form("cancelBooking","Cancel booking")}`
        : `<div class="tools">${form("checkout",label[site.id])}${form("search","Cancel",hidden("q",""))}</div>`}</article>`
  }
  function detail(row: Item) {
    return `<article class="detail">${playing(s) === row.id ? "" : thumbnail(row)}${stamp(row)}<h2>${esc(row.title)}</h2>${media(row)}<p>${esc(row.body)}</p>
      ${booking(row)}${socialTools(row)}${site.id === "cloudflare" ? dns(row) : ""}
      ${form("respond","Save response",actionId(row.id) + select("Going?","text",["Yes","No","Maybe"]),"stack")}
      ${latest(s,row.id,"respond")?.text ?? ""}${button("deleteEvent","Delete event",row.id)}</article>`
  }
  // spec/index.md, "Story: Find and select"
  function listings() {
    const rows = matches.map(row => {
      const title = esc(row.title)
      const ref = "listing-" + esc(row.id)
      const contents = `<div class="title">${title}</div><div class="details"><div class="price">${row.cents ? money(row.cents) : ""}</div><div class="location">${esc(row.body.split(" · ")[0])}</div></div>`
      const link = localControl("selectItem",row.title).replace('<button type="submit"',() =>
        `<a href="#${ref}" data-submit="${ref}" aria-label="${title}"`)
        .replace(">" + title + "</button>",() => ">" + contents + "</a>")
      return `<li class="cl-static-search-result" title="${title}">${link}${thumbnail(row)}
        <form id="${ref}" method="post" action="${url}">${hidden("version",w.version)}${hidden("operation","selectItem")}${actionId(row.id)}
          <noscript>${localControl("selectItem",row.title)}</noscript></form></li>`
    })
    return `<div class="cl-content"><ol id="results" class="cl-static-search-results">${rows.join("")}</ol>${rows.length ? "" : empty}</div>`
  }
  function feed() {
    const composer = form("post",site.id === "craigslist" ? "Post listing" : "Post",input("Title","detail") + textArea("What's on your mind?"),"stack panel")
    const body = site.id === "craigslist" ? listings() : site.id === "gmail" ? listMail(matches) : site.id === "gcal" ? calendar()
      : `<section class="feed" id="results">${matches.map(card).join("") || empty}</section>`
    return `<h2>${site.heading}</h2>${site.id === "chase" ? `<p>Available demo balance · ${money(balance(s))}</p>` : ""}
      ${query}${body}${composer}${site.id === "instacart" && s.cart.length ? cart() : ""}`
  }
  function area() {
    const selected = pick(s.selected)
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
  const saved = all.filter(r => has("save",r.id))
  const past = receipts(s)
  const activity = `<aside aria-label="Activity">${saved.length ? `<h3>Saved</h3>${saved.map(r => button("selectItem",r.title,r.id)).join("")}` : ""}
    ${past.length ? `<h3>Activity</h3>${past.map((e,i) => `<p>${esc(quote(e).title)} · ${money(quote(e).total)}${latest(s,String(i+1),"cancelBooking") ? " · Cancelled" : ""}</p>`).join("")}` : ""}</aside>`
  return shell(bar + `<div class="workspace"><section>${area()}</section>${saved.length || past.length ? activity : ""}</div>`)
}
