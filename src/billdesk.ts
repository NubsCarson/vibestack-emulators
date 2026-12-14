import type { Item, Site } from "./catalog.ts"
import { balance, byId, money, quote, receipts, type Workspace } from "./workspace.ts"
import { glyph, icon, iconize, withIcon, type IconName } from "./ui.ts"

type BillControls = {
  esc(value: string): string
  button(action: string, label: string, item: string): string
  form(action: string, label: string, fields?: string, style?: string): string
  area(): string
  search: string
  query: string
  nav: string
  matches: Item[]
}

const drawings: Record<string,IconName> = { power:"bolt", fiber:"wifi", water:"drop" }
const drawing = (id: string) => `<span class="bill-icon ${drawings[id] ? id : "desk"}">${icon(drawings[id] ?? "receipt")}</span>`

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Review and confirm"
export function billDesk(site: Site, state: Workspace["state"], c: BillControls) {
  const {esc,button,form} = c
  const orders = receipts(state)
  const scheduled = (item: Item) => orders.find(entry => entry.target === item.id)
  const remaining = site.items.filter(item => !scheduled(item))
  const total = remaining.reduce((sum,item) => sum + item.cents,0)
  const identify = (html: string, id: string) => html.replace("<button ",() => `<button id="${esc(id)}" `)
  const home = (name: string, id: string) => identify(form("search",name,'<input type="hidden" name="q" value="">'),id)
  const search = c.search.replace('<input type="text"', '<input id="payee-search-input-box" type="text"')

  function bill(item: Item) {
    const [kind,due] = item.body.split(" · due ")
    const status = scheduled(item) ? glyph("check","Scheduled","glyph scheduled") : ""
    const open = identify(button("selectItem",item.title,item.id),"payee-accordion-" + item.id)
    return `<li>${drawing(item.id)}<div>${open}<p>${esc(kind)}</p></div><div class="bill-amount">${money(item.cents)}${status}
      ${due ? `<small title="Due">${icon("calendar")}${esc(due)}</small>` : ""}</div></li>`
  }

  function bills() {
    return `<section aria-labelledby="due-title"><h2 id="due-title">December bills</h2>
      ${c.query}<div id="paybills-accordion-wrap"><ul id="results">${c.matches.map(bill).join("")}</ul>
      ${c.matches.length ? "" : `<p class="empty">${icon("search")}No matches</p>`}</div></section>`
  }

  function schedule(item: Item) {
    const entry = scheduled(item)
    const date = `<label class="field" title="Date">${icon("calendar")}<span class="sr-only">Date</span><input name="date" id="sendOn_${esc(item.id)}" type="date" required min="2026-12-14" value="2026-12-18"></label>`
    const action = entry ? `<p role="status" class="paid">${icon("check")}<span class="sr-only">Payment scheduled</span>${esc(quote(entry).description)}</p>`
      : identify(withIcon(form("review","Review payment",date,"stack"),"Review payment","arrow"),"paybills-next-btn")
    return `<section class="chbp-payee-form"><div class="payee">${drawing(item.id)}<div><h2>${esc(item.title)}</h2><p>${esc(item.body)}</p></div>
      <strong class="due-amount" id="amount_${esc(item.id)}">${money(item.cents)}</strong></div>${action}</section>`
  }

  function summary() {
    const paid = state.view === "receipt"
    const invoice = paid ? quote(orders.at(-1)!) : JSON.parse(state.pending) as ReturnType<typeof quote>
    const [source,date] = invoice.description.split(" · ")
    const payee = site.items.find(item => item.title === invoice.title)
    const detail = `<ul class="facts ${paid ? "chbp-confirm-detail-grid" : "chbp-review-grid"}"><li title="From">${icon("card")}${esc(source)}</li>
      <li title="Date">${icon("calendar")}${esc(date ?? "")}</li></ul>`
    const amount = `<strong class="due-amount" id="verify-total-amount">${money(invoice.total)}</strong>`
    if (paid) return `<section class="chbp-confirm-wrap"><p role="status" class="outcome">${glyph("check","Receipt #" + orders.length,"glyph seal")}${amount}</p>
      <h2>${esc(invoice.title)}</h2>${detail}${withIcon(home("Done","close-confirmation-btn"),"Done","check")}</section>`
    const cancel = identify(iconize(form("search","Cancel",'<input type="hidden" name="q" value="">'),"Cancel","close"),"verify-cancel-all-btn")
    return `<section class="chbp-review-wrap">${cancel}<div class="payee">${drawing(payee?.id ?? "desk")}<h2>${esc(invoice.title)}</h2>${amount}</div>${detail}
      <div class="chbp-review-actions">${identify(withIcon(form("checkout","Schedule payment"),"Schedule payment","check"),"schedule-payment-btn")}
        ${identify(withIcon(button("selectItem","Change date",state.selected),"Change date","calendar"),"verify-back-btn")}</div></section>`
  }

  function view() {
    if (["messages","thread","compose"].includes(state.view)) return `<section class="demo-note">${c.area()}</section>`
    if (state.view === "item") return schedule(byId(site.items,state.selected))
    if (state.view === "review" || state.view === "receipt") return summary()
    return bills()
  }

  const activity = orders.map(entry => {
    const item = quote(entry)
    return `<li>${glyph("check","Scheduled")}<div><strong>${esc(item.title)}</strong><p>${esc(item.description.split(" · ").at(-1) ?? "")}</p></div><b>${money(item.total)}</b></li>`
  }).reverse().join("")
  const skip = `<div class="foundation_theme cpo_light_semantic_theme"><div class="sc-d7d7e3cb-0 cKJAcg">
    <a href="#practice-bills" class="lnvp3221vfdbab1 yr1870d1vfdbab0 wmlgtr01vfdbab5 i9bsq6a1vfdbab3 b9jg6a71vfdbab7 p1ri28c1d6nc7e0 sc-bfab4226-0 emqwLN">Skip to main content</a>
  </div></div>`
  const shortcut = `<ul class="sc-bf5a55d1-4 jjaBcm" role="menubar" aria-label="Shortcuts">
    <li role="none"><a role="menuitem" type="link" href="#payee-search-input-box" aria-label="Search"
      class="lnvp3221vfdbab1 yr1870d1vfdbab0 wmlgtr01vfdbab5 i9bsq6a1vfdbab3 b9jg6a71vfdbab7 p1ri28c1d6nc7e0 xpins-click chaseanalytics-track-link sc-bf5a55d1-2 fASFND">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M15 15l6 6"/></svg>
    </a></li></ul>`
  return `<div class="billdesk">${skip}
    <header>${drawing("desk")}<h1>Bill desk</h1>${shortcut}${c.nav}</header>
    <div class="bill-tools">${home("Pay bills","tab-schedule-payment")}<a id="tab-payment-activity" href="#payment-activity">Payment activity</a>${search}</div>
    <div class="bill-layout"><div class="bill-main" id="practice-bills" tabindex="-1">${view()}</div>
      <aside aria-label="Balance"><div class="bill-balance"><span>Available balance</span><strong id="activity-available-balance">${money(balance(state))}</strong>
        <div><span title="Bills left">${icon("list")}${remaining.length}</span><b title="Left to pay">${money(total)}</b></div></div>
        <section id="payment-activity" tabindex="-1"><h2>Payment activity</h2>
        ${activity ? `<ul>${activity}</ul>` : `<p class="empty">${icon("clock")}No payments</p>`}</section></aside>
    </div></div>`
}
