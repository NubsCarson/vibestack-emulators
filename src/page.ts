import { sites, type Site, type Item } from "./catalog.ts"
import { byId, results, recipients, marked, latest, playing, money, basket, cartTotal, windows, routes, tiers, quote, receipts, balance, dnsRecords, type Workspace } from "./workspace.ts"

export function esc(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;")
}
const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${esc(value)}">`
const select = (label: string, name: string, options: string[]) =>
  `<label>${label}<select name="${name}" required>${options.map(v => `<option>${esc(v)}</option>`).join("")}</select></label>`
const input = (label: string, name: string, type = "text", value = "") =>
  `<label>${label}<input name="${name}" type="${type}" required maxlength="160" value="${esc(value)}"></label>`
const textArea = (label: string, text = "") => `<label>${label}<textarea name="text" required maxlength="1500" rows="3">${esc(text)}</textarea></label>`
const actionId = (item: string) => hidden("item", item)
const documentPage = (title: string, run: string, content: string, id = "directory") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)} · Local simulation</title><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/styles.css"></head>
  <body class="${id}"><header class="bar"><a href="/?run=${run}"><b>V</b> Vibestack</a><strong>Local simulation</strong><span>Synthetic data only · Nothing leaves this workspace</span><code>${run}</code></header>${content}</body></html>`

// spec/index.md, "Story: Enter a simulation"
export function directory(run: string) {
  return documentPage("Website directory", run, `<main><span class="eyebrow">Browser lab / 17 sites</span>
  <h1>Choose a simulation</h1><p>Use the demo account to try a task. Your browser and the API share this run.</p>
  <form class="inline" action="/"><label>Run name <input required name="run" value="${run}" pattern="[a-zA-Z0-9_\\-]{1,64}"></label><button>Open run</button><a href="/api/catalog">JSON catalog</a></form>
  <nav class="cards" aria-label="Simulations">${sites.map(site => `<a class="tile ${site.id}" href="${site.path}?run=${run}"><span>${site.category}</span><h2>${site.title} ↗</h2><p>${site.heading}</p></a>`).join("")}</nav></main>`)
}

export function page(site: Site, run: string, w: Workspace, error = "") {
  const s = w.state
  const supports = (action: string) => site.actions.includes(action)
  const url = site.path + "?run=" + run
  function form(action: string, label: string, fields = "", style = "inline") {
    if (!supports(action)) return ""
    const story = ["signIn", "verify", "signOut", "reset"].includes(action) ? "Enter a simulation"
      : ["search", "selectItem", "profile"].includes(action) ? "Find and select"
      : ["messages", "readMessage", "reply", "compose", "writeMessage"].includes(action) ? "Exchange messages"
      : ["review", "checkout", "addToCart", "removeFromCart"].includes(action) ? "Review and confirm"
      : "Participate on a site"
    const quint = story === "Participate on a site" ? "participate" : action
    const binding = `data-story='spec/index.md, "Story: ${story}"' data-quint="${quint}"`
    return `<form method="post" action="${url}" class="${style}" ${style === "search" ? 'role="search"' : ""}>
      ${hidden("version",w.version)}${hidden("action",action)}${fields}
      <button type="submit" data-action="${action}" ${binding}>${esc(label)}</button></form>`
  }
  const button = (action: string, label: string, item: string) => form(action, label, actionId(item))
  const flash = error ? `<p role="alert">${esc(error)}</p>` : ""
  const shell = (body: string) => documentPage(site.title, run, `<main>${flash}${body}</main>`, site.id)
  const heading = `<span class="eyebrow">${site.category} simulation</span><h1>${site.title}</h1>`
  if (s.phase === "Guest") return shell(`<section class="login">${heading}<p>Practice with the demo account.</p><article><strong>Riley Park</strong><p>riley@example.test</p>${form("signIn","Sign in")}</article><p>No real password or personal details are needed.</p></section>`)
  if (s.phase === "Challenge") return shell(`<section class="login">${heading}<h2>Two-step verification</h2><p>Choose the response from your simulated device.</p>
    ${form("verify","Verify",`<fieldset><legend>Demo approval</legend><label><input type="radio" name="approved" value="true" checked> Approve sign-in</label><label><input type="radio" name="approved" value="false"> Deny sign-in</label></fieldset>`,"stack")}
    ${form("signOut","Cancel")}</section>`)

  // spec/index.md, "Story: Find and select"
  const combo = ["youtube","spotify","google","uber","taskrabbit"].includes(site.id)
  const attrs = `name="q" aria-label="Search" maxlength="160" placeholder="${site.prompt}" ${combo ? 'role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="results"' : ""}`
  const search = form("search","Search",site.id === "google"
    ? `<textarea rows="1" ${attrs}>${esc(s.query)}</textarea>`
    : `<input type="${["spotify","gmail","wikipedia","gcal"].includes(site.id) ? "search" : "text"}" ${attrs} value="${esc(s.query)}">`, "search")
  const home = form("search",site.id === "gmail" ? "Inbox" : "Home", hidden("q",""))
  const nav = `<nav aria-label="Workspace">${home}${form("messages",site.id === "gmail" ? "All mail" : "Messages")}${form("compose","Compose")}${form("signOut","Sign out")}${form("reset","Reset run")}</nav>`
  const bar = `<section class="mast">${heading}${search}${nav}</section>`
  const matches = results(site,s)
  const query = s.query ? `<p role="status">${matches.length || "No"} results for “${esc(s.query)}”</p>` : ""
  function card(row: Item) {
    const action = site.id === "gmail" ? "readMessage" : "selectItem"
    return `<article><span class="byline">${esc(row.author)}</span><h3>${button(action,row.title,row.id)}</h3><p>${esc(row.body)}</p>${row.cents ? `<strong>${money(row.cents)}</strong>` : ""}</article>`
  }
  function feed() {
    return `<h2>${site.heading}</h2>${query}<section class="feed" id="results">${matches.map(card).join("")}</section>`
  }
  const area = () => {
    if (s.view === "item" || s.view === "profile") {
      const row = matches.find(r => r.id === s.selected) ?? site.items.find(r => r.id === s.selected)
      return row ? `<article><h2>${esc(row.title)}</h2><p>${esc(row.body)}</p></article>` : feed()
    }
    return feed()
  }
  return shell(bar + area())
}
