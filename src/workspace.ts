import { apply, decodeEvent, initial, type Entry, type Event, type Session } from "../gen/index.store.ts"
import { committed, showsList, shows, showsSearch } from "../gen/index.ts"
import { assemblyTasks, headlines, type Item, type Site } from "./catalog.ts"
import { stockLabels } from "./stores.ts"
import { city, listing, listingEntry } from "./classifieds.ts"

export class Refusal extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}
export type Fields = Record<string, string>
export type Workspace = { state: Session, version: string }

export const fresh = (): Workspace => ({ state: initial, version: "0" })
export const money = (cents: number) => "$" + (cents / 100).toFixed(2)
export const latest = (s: Session, target: string, ...kinds: string[]) =>
  s.history.findLast(e => e.target === target && kinds.includes(e.kind))
export const marked = (s: Session, target: string, kind: string) =>
  latest(s, target, kind, "un" + kind)?.kind === kind
export const receipts = (s: Session) => s.history.filter(e => e.kind === "checkout")
export const balance = (s: Session) => 25000 - receipts(s).reduce((v, entry) => v + quote(entry).total, 0)

type Quote = { title: string, description: string, total: number }
export const quote = (entry: Entry) => JSON.parse(entry.text) as Quote

// spec/index.md, "Story: Find and select"
export function records(site: Site, state: Session): Item[] {
  const additions = state.history.flatMap((e, i) => {
    const id = "local-" + i
    const author = "You"
    const cents = 0
    if (e.kind === "post" && site.id === "craigslist") {
      const ad = listing(e)
      return [{ id, title: ad.title, author, body: [city(ad.city)?.name ?? ad.city, e.text, ad.category].join(" · "), cents: ad.dollars * 100, city: ad.city, category: ad.category }]
    }
    if (e.kind === "post") return [{ id, title: e.detail || e.text.slice(0, 48), author, body: e.text, cents }]
    if (e.kind === "createEvent") return [{ id, title: e.text, author, body: e.detail, cents }]
    return []
  })
  return [...additions.reverse(), ...site.items]
    .filter(r => !latest(state, r.id, "deleteEvent"))
    .map(r => ({ ...r, body: latest(state, r.id, "editArticle")?.text ?? r.body }))
}

// spec/index.md, "Story: Find and select"
export const mailAddress = (author: string) => author.toLowerCase().replaceAll(" ",".") + "@example.test"
export const handle = (author: string) => author.toLowerCase().replaceAll(" ","_")
export const authorHandle = (author: string) => handle(author === "You" ? "Riley Park" : author)
export const slug = (author: string) => handle(author).replaceAll("_","-")

// spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
export const jobs = (site: Site) => site.jobs ?? []
export const jobOf = (site: Site, id: string) => jobs(site).find(job => job.id === id)
export const people = (site: Site) => [...new Set(site.items.map(row => row.author))].map(name =>
  ({ handle: slug(name), name, headline: headlines[name] ?? "", path: `${site.path}in/${slug(name)}/` }))
export const jobResults = (site: Site, s: Session) =>
  jobs(site).filter(job => matching(s.query,[job.title,job.author,job.body]))
export const wikiPath = (row: Item) => "wiki/" + row.title.replaceAll(" ","_")
function rowPaths(site: Site, row: Item): {item?:string, profile?:string} {
  const user = authorHandle(row.author)
  switch (site.id) {
    case "x": return {item:`${user}/status/${row.id}`,profile:user}
    case "tiktok": return {item:`@${user}/video/${row.id}`,profile:"@"+user}
    case "instagram": return {item:"p/"+row.id+"/",profile:user+"/"}
    case "facebook": return {item:`${user}/posts/${row.id}`,profile:user}
    case "youtube": return {item:"watch?v="+row.id,profile:"@"+user}
    case "spotify": return {item:"track/"+row.id,profile:"artist/"+user}
    case "wikipedia": return {item:wikiPath(row)}
    case "taskrabbit": {
      const task = assemblyTasks.find(([name]) => name === row.title)
      return task ? {item:`book/${task[1]}/details`} : {}
    }
    default: return {}
  }
}

// spec/index.md, "Story: Exchange messages"
function messagePath(site: Site, id = "") {
  switch (site.id) {
    case "linkedin": return id ? `messaging/thread/${id}/` : "messaging/"
    case "instagram": return id ? `direct/t/${id}/` : "direct/inbox/"
    case "facebook": return id ? `messages/t/${id}` : "messages/"
    case "gmail": return id ? `mail/u/0/inbox/${id}` : "mail/u/0/all"
    default: return id ? `messages/${id}` : "messages"
  }
}

function linkedMessage(site: Site, row: Item, run: string) {
  const url = (id?: string) => site.path + messagePath(site,id) + "?run=" + run
  return {...row,links:{list:url(),thread:url(row.id)}}
}

function linkedResult(site: Site, row: Item, run: string) {
  const {item,profile} = rowPaths(site,row)
  const url = (path:string) => site.path + path + (path.includes("?") ? "&" : "?") + "run=" + run
  return item ? {...row,links:{item:url(item),...(profile ? {profile:url(profile)} : {})}} : row
}

export function address(site: Site, s: Session, sub: string, query = ""): { sub: string, event?: Event } {
  const parts = sub.split("/").filter(Boolean)
  if (!parts.length) return { sub: "" }
  const canonical = parts.join("/") + "/"
  const active = s.phase === "Active"
  // spec/index.md, "Story: Exchange messages"
  if (site.messages.length) {
    const same = (path: string) => (path.endsWith("/") ? path : path + "/") === canonical
    if (same(messagePath(site)) || (site.id === "x" && same("i/chat"))) {
      return {sub:"", ...(active && s.view !== "messages" ? {event:{type:"messages"}} : {})}
    }
    const message = site.messages.find(row => same(messagePath(site,row.id)) ||
      (site.id === "x" && same("i/chat/" + row.id)))
    if (message) {
      return {sub:"", ...(active && !shows(s,message.id,"thread") ? {event:{type:"readMessage",refId:message.id}} : {})}
    }
    if (site.id === "gmail" && same("mail/u/0/inbox"))
      return {sub:"", ...(active && !showsSearch(s,"") ? {event:{type:"search",q:""}} : {})}
    if (site.id === "gmail" && same("mail/u/0")) return {sub:""}
  }
  if (site.id === "wikipedia" && canonical === "wiki/Main_Page/")
    return {sub:active ? "wiki/Main_Page" : "", ...(active && !showsSearch(s,"") ? {event:{type:"search",q:""}} : {})}
  if (site.id === "taskrabbit" && canonical === "services/furniture-assembly/") {
    const q = "Furniture Assembly"
    return {sub:"", ...(active && !showsSearch(s,q) ? {event:{type:"search",q}} : {})}
  }
  if (canonical === "search/" || site.id === "youtube" && canonical === "results/" ||
    site.id === "wikipedia" && (canonical === "w/index.php/" || canonical === "wiki/Special:Search/")) {
    const q = query.trim()
    if (q.length > 1600 || q.includes("\u0000")) throw new Refusal("Invalid field length.")
    return { sub: "", ...(active && !showsSearch(s,q) ? { event: { type: "search", q } } : {}) }
  }
  const target = site.id === "youtube" && canonical === "watch/" ? "watch?v=" + query : parts.join("/")
  const rows = records(site,s)
  const matches = (path?: string) => path?.replace(/\/$/,"") === target
  const post = rows.find(row => matches(rowPaths(site,row).item))
  if (post) return { sub: "", ...(active && !shows(s,post.id,"item") ? { event: { type: "selectItem", refId: post.id } } : {}) }
  const creator = rows.find(row => matches(rowPaths(site,row).profile))
  if (creator) {
    const open = rows.some(row => row.author === creator.author && shows(s,row.id,"profile"))
    return { sub: "", ...(active && !open ? { event: { type: "profile", refId: creator.id } } : {}) }
  }
  if (jobs(site).length && canonical === "jobs/") return { sub: canonical, ...(active && !showsList(s) ? { event: { type: "search", q: s.query } } : {}) }
  const job = jobs(site).length && parts.length === 3 && parts[0] === "jobs" && parts[1] === "view" ? jobOf(site,parts[2]) : undefined
  if (job) return { sub: canonical, ...(active && !shows(s,job.id,"item") ? { event: { type: "selectItem", refId: job.id } } : {}) }
  const person = jobs(site).length && parts.length === 2 && parts[0] === "in"
    ? site.items.find(row => slug(row.author) === parts[1].replaceAll("_","-")) : undefined
  if (!person) throw new Refusal("Unknown page.", 404)
  const open = records(site,s).find(row => row.id === s.selected && row.author === person.author)
  return { sub: `in/${slug(person.author)}/`, ...(active && !(open && shows(s,open.id,"profile")) ? { event: { type: "profile", refId: person.id } } : {}) }
}
export function location(site: Site, before: Session, after: Session, sub: string, f: Fields) {
  if (!jobs(site).length) return ""
  if (before.phase !== "Active" && after.phase !== "Active") return sub
  const person = after.view === "profile" ? records(site,after).find(row => row.id === after.selected) : undefined
  if (person && person.author !== "You") return `in/${slug(person.author)}/`
  const job = jobOf(site,after.selected)
  if (job && shows(after,job.id,"item")) return `jobs/view/${job.id}/`
  if (f.action === "search" && f.keywords !== undefined) return "jobs/"
  if (before.phase !== "Active" && after.phase === "Active") return sub
  return ""
}

export function mailLabels(s: Session, id: string) {
  const labels: string[] = []
  if (!latest(s,id,"archive")) labels.push("INBOX")
  if (!latest(s,id,"readMessage")) labels.push("UNREAD")
  if (marked(s,id,"star")) labels.push("STARRED")
  return labels
}

type MailText = { from: string, to?: string, subject: string, text: string, labels: string[] }

export function mailFilter(query: string) {
  const terms = (query.toLowerCase().match(/(?:"[^"]*"|[^"\s])+/g) ?? []).map(term => term.replaceAll('"',""))
  return ({from,to = "riley@example.test",subject,text,labels}: MailText) => {
    const sender = from.toLowerCase()
    const senderName = sender.split("@")[0].replaceAll("."," ")
    const all = [sender,senderName,to,subject,text].join(" ").toLowerCase()
    return terms.every(term => {
      const [key,...rest] = term.split(":")
      const value = rest.join(":")
      if (value && key === "from") return sender.includes(value) || senderName.includes(value)
      if (value && key === "to") return to.toLowerCase().includes(value)
      if (value && key === "subject") return subject.toLowerCase().includes(value)
      if (term === "is:read") return !labels.includes("UNREAD")
      if (term === "in:archive") return !labels.includes("INBOX") && !labels.includes("SENT")
      if (term === "in:all") return true
      if (value && ["is","in","label"].includes(key)) return labels.includes(value.toUpperCase())
      return all.includes(term)
    })
  }
}

// spec/index.md, "Story: Find and select"
export function matching(query: string, fields: string[]) {
  const text = fields.join(" ").toLowerCase()
  return query.toLowerCase().split(/\s+/).every(term => text.includes(term))
}

export function results(site: Site, state: Session, place = "sfbay") {
  const mail = site.id === "gmail" ? mailFilter(state.query) : undefined
  const exactTask = site.id === "taskrabbit" && state.query ? site.items.find(row => row.title.toLowerCase() === state.query.toLowerCase()) : undefined
  if (exactTask) return [exactTask]
  return records(site, state).filter(r => {
    if (site.id === "taskrabbit" && r.category && !state.query) return false
    if (site.id === "gmail" && !state.query && latest(state, r.id, "archive")) return false
    if (site.id === "craigslist" && r.city !== place) return false
    const detail = state.history.filter(e => e.target === r.id).map(e => e.text + " " + e.detail)
    if (mail) return mail({from:mailAddress(r.author),subject:r.title,text:[r.body,...detail].join(" "),labels:mailLabels(state,r.id)})
    const stock = site.id === "instacart" ? stockLabels(r.id) : ""
    return matching(state.query, [r.title, r.body, r.author, stock, r.category ?? "", ...detail])
  })
}

function need(value: string | undefined, name: string) {
  if (!value?.trim()) throw new Refusal(`Please enter ${name}.`)
  return value.trim()
}
function choice(value: string, options: string[]) {
  if (!options.includes(value)) throw new Refusal("Choose one of the available options.")
  return value
}
function localDate(input: string) {
  const date = new Date(input + "T12:00:00Z")
  if (!/^\d{4}-\d\d-\d\d$/.test(input) || !Number.isFinite(+date) || date.toISOString().slice(0,10) !== input)
    throw new Refusal("Choose a valid date.")
  return input
}
function time(input: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input)) throw new Refusal("Choose a valid time.")
  return input
}
export function byId(items: Item[], id: string) {
  const row = items.find(r => r.id === id)
  if (!row) throw new Refusal("Choose an available result.", 404)
  return row
}
export const recipients = (site: Site) => [...new Set([...site.messages, ...site.items]
  .filter(r => site.messages.includes(r) || site.actions.includes("profile") || site.id === "craigslist")
  .map(r => r.author))]

// spec/index.md, "Story: Exchange messages"
function recipient(site: Site, value: string) {
  const names = recipients(site)
  const key = need(value,"a local recipient").toLowerCase()
  if (site.id === "gmail") return names.find(name => mailAddress(name) === key) ?? choice(value,names)
  if (site.id === "linkedin" || site.id === "x") {
    const alias = key.replace(/^@/,"").replaceAll("-","_")
    return names.find(name => handle(name) === alias) ?? choice(value,names)
  }
  return choice(value,names)
}

// spec/index.md, "Story: Review and confirm"
export const basket = (site: Site, s: Session) => s.cart.map(id => byId(site.items, id))
export const cartTotal = (site: Site, s: Session) => basket(site, s).reduce((v, r) => v + r.cents, 0)
export const windows = ["Today 4–6 pm", "Today 6–8 pm", "Tomorrow 9–11 am"]
export const routes = ["Home", "Lantern Observatory", "Harbor Market"]
export const tiers = ["UberX", "Comfort", "UberXL"]
export const rideToday = "2026-12-14"
export const emails = ["riley@example.test"]
export const resumes = ["Riley_Park_Resume.pdf", "Riley_Park_Portfolio.pdf"]
function prepare(site: Site, s: Session, f: Fields): Quote {
  if (site.id === "instacart") {
    const slot = choice(f.slot, windows)
    return { title: "Grocery delivery", description: basket(site, s).map(r => r.title).join(", ") + " · " + slot, total: cartTotal(site, s) }
  }
  if (site.id === "linkedin") {
    const job = byId(jobs(site), s.selected)
    if (committed(s, job.id)) throw new Refusal("Already applied.", 409)
    const phone = need(f.phone, "a phone number")
    if (!/^\+?[0-9][0-9 ().-]{6,19}$/.test(phone)) throw new Refusal("Enter a valid phone number.")
    return { title: job.title, description: [job.author, choice(f.email, emails), phone, choice(f.resume, resumes)].join(" · "), total: 0 }
  }
  const selected = byId(site.items, s.selected)
  if (site.id === "uber") {
    const tier = choice(f.tier, tiers)
    const route = choice(f.pickup, routes) + " → " + selected.title
    const date = f.date || f.time ? localDate(f.date) : ""
    if (date && date < rideToday) throw new Refusal("Choose today or a later pickup day.")
    return { title: tier + " ride", description: date ? route + " · " + date + " " + time(f.time) : route,
      total: selected.cents + [0, 450, 950][tiers.indexOf(tier)] }
  }
  if (site.id === "taskrabbit") {
    const hours = Number(choice(f.hours, ["1", "2", "3", "4"]))
    return { title: selected.title, description: `${selected.author} · ${localDate(f.date)} ${time(f.time)} · ${hours} hr`, total: selected.cents * hours }
  }
  if (site.id !== "chase") throw new Refusal("No checkout available.")
  if (committed(s, selected.id)) throw new Refusal("Bill already scheduled.", 409)
  const date = localDate(f.date)
  if (date < "2026-12-14") throw new Refusal("Choose today or a later day.")
  if (selected.cents > balance(s)) throw new Refusal("Insufficient balance.")
  return { title: selected.title, description: "Demo checking · " + date, total: selected.cents }
}

export function dnsRecords(s: Session, id: string) {
  return s.history.flatMap((e, i) => e.kind === "addRecord" && e.target === id && !latest(s, "dns-" + i, "deleteRecord")
    ? [{ id: "dns-" + i, name: e.text, address: e.detail }] : [])
}

// spec/index.md, "Story: Participate on a site"
function interaction(site: Site, s: Session, f: Fields): Event {
  const kind = f.action
  const event = (refId: string, text = "", detail = ""): Event => ({ type: "participate", kind, refId, text, detail })
  if (kind === "post" && site.id === "craigslist") {
    const ad = listingEntry(need(f.text, "a posting body"), need(f.detail, "a posting title"), f.city ?? "", f.category ?? "", f.compensation ?? "")
    if (!ad) throw new Refusal("Choose a category and a compensation in whole dollars up to 999999.")
    return event(ad.refId, ad.text, ad.detail)
  }
  if (kind === "post") return event("feed", need(f.text, "post content"), f.detail?.trim() ?? "")
  if (kind === "createEvent") {
    const dateTime = localDate(f.date) + " " + time(f.time)
    if (records(site, s).some(r => r.body.startsWith(dateTime))) throw new Refusal("That time is already booked.", 409)
    return event("calendar", need(f.text, "an event title"), dateTime + " · " + need(f.detail, "a location"))
  }
  if (kind === "cancelBooking") {
    const booking = receipts(s).length
    if (!booking || latest(s, String(booking), kind)) throw new Refusal("No active booking.", 409)
    return event(String(booking))
  }
  if (kind === "deleteRecord") {
    choice(f.item, dnsRecords(s, f.zone ?? s.selected).map(r => r.id))
    return event(f.item)
  }
  const row = byId(records(site, s), f.item)
  if (kind === "addRecord") {
    const name = need(f.text, "a DNS label").toLowerCase()
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name) || !/^192\.0\.2\.([1-9]|[1-9]\d|1\d\d|2[0-4]\d|25[0-4])$/.test(f.detail))
      throw new Refusal("Use a host label and an IPv4 address from 192.0.2.1 to 192.0.2.254.")
    if (name === "www" || dnsRecords(s, row.id).some(r => r.name === name)) throw new Refusal("Record already exists.", 409)
    return event(row.id, name, f.detail)
  }
  if (kind === "respond") return event(row.id, choice(f.text, ["Yes", "No", "Maybe"]))
  if (["comment", "playlist", "editArticle"].includes(kind)) return event(row.id, need(f.text, "text"))
  const target = ["follow", "unfollow", "friend"].includes(kind) ? row.author : row.id
  for (const base of ["follow", "like", "save", "star", "friend", "archive"]) {
    if ((kind === base && marked(s, target, base)) || (kind === "un" + base && !marked(s, target, base)))
      throw new Refusal("This action has already been applied.", 409)
  }
  if (kind === "pause" && playing(s) !== row.id) throw new Refusal("Playback is stopped.", 409)
  return event(target)
}
export function playing(s: Session) {
  const last = s.history.findLast(e => e.kind === "play" || e.kind === "pause")
  return last?.kind === "play" ? last.target : ""
}

// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Exchange messages"
function decode(site: Site, s: Session, f: Fields): Event {
  const type = f.action
  if (!site.actions.includes(type)) {
    if (site.readOnly) throw new Refusal("This site is read-only in this run.", 403)
    throw new Refusal("Unsupported action.", 422)
  }
  if (s.phase !== "Active" && !["reset", "signIn", "verify", "signOut"].includes(type))
    throw new Refusal("Sign in first.", 403)
  switch (type) {
    case "reset": case "signIn": case "signOut": case "messages": case "compose": case "checkout":
      return { type }
    case "verify": return { type, approved: f.approved === "true" }
    case "search": return { type, q: (f.q ?? f.keywords)?.trim() ?? "" }
    case "selectItem": return { type, refId: byId([...records(site, s), ...jobs(site)], f.item).id }
    case "profile": case "addToCart":
      return { type, refId: byId(records(site, s), f.item).id }
    case "removeFromCart": {
      if (!/^\d+$/.test(f.position)) throw new Refusal("Invalid cart position.")
      return { type, position: Number(f.position) }
    }
    case "readMessage": return { type, refId: byId(site.messages, f.item).id }
    case "reply": return { type, text: need(f.text, "a reply") }
    case "writeMessage": return { type, refId: recipient(site,f.item), text: need(f.text, "a message"), detail: f.detail?.trim() ?? "" }
    case "review": return { type, text: JSON.stringify(prepare(site, s, f)), grocery: site.id === "instacart" }
    default: return interaction(site, s, f)
  }
}

export class Workspaces {
  private runs = new Map<string, Workspace>()

  read(key: string) { return this.runs.get(key) ?? fresh() }

  receive(key: string, value: unknown) {
    const decoded = decodeEvent(value)
    return decoded.ok ? this.dispatch(key, decoded.value) : "refused"
  }

  dispatch(key: string, event: Event) {
    const result = apply(this.read(key).state, event)
    if (!result.ok) return "refused"
    if (event.type === "reset") this.runs.delete(key)
    else this.runs.set(key, { state: result.value, version: crypto.randomUUID() })
    return "accepted"
  }

  submit(key: string, site: Site, fields: Fields) {
    const workspace = this.read(key)
    if (fields.version !== undefined && fields.version !== workspace.version)
      throw new Refusal("The page has changed. Refresh and try again.", 409)
    if (!this.runs.has(key) && this.runs.size >= 4096 && fields.action !== "reset") throw new Refusal("Reset an unused run.", 429)
    if (workspace.state.history.length >= 1000 && fields.action !== "reset") throw new Refusal("Reset this run.", 429)
    const event = decode(site, workspace.state, fields)
    if (this.dispatch(key, event) === "refused")
      throw new Refusal(event.type === "verify" ? "Sign-in declined." : "Action unavailable in this state.", 409)
  }
}

export function snapshot(site: Site, run: string, w: Workspace, place = "sfbay") {
  const s = w.state.phase === "Active" ? w.state : { ...w.state, history:[] }
  return { site: site.id, run, version: w.version, ...s, phase: s.phase.toLowerCase(),
    results: s.phase === "Active" ? results(site, s, place).map(row => linkedResult(site,row,run)) : [],
    messages: s.phase === "Active" ? site.messages.map(row => linkedMessage(site,row,run)) : [],
    actions: site.actions, readOnly: site.readOnly, receipts: receipts(s).map(quote),
    ...(site.id === "instacart" ? { totalCents: cartTotal(site, s) } : {}),
    ...(site.id === "chase" ? { balanceCents: balance(s) } : {}),
    ...(jobs(site).length ? { jobs: s.phase === "Active" ? jobResults(site, s).map(job => ({ ...job, path: `${site.path}jobs/view/${job.id}/`, applied: committed(s, job.id) })) : [],
      people: people(site), address: site.path + location(site, s, s, "", {}) } : {}),
    ...(site.id === "craigslist" ? { city: place } : {}) }
}
