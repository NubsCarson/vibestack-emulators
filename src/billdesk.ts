import type { Item, Site } from "./catalog.ts"
import { balance, byId, money, quote, receipts, type Workspace } from "./workspace.ts"
import { directoryMark } from "./marks.vibe"
import { empty, facts, field, glyph, icon, iconize, moment, outcome, withIcon, type IconName } from "./ui.ts"

type BillControls = {
  esc(value: string): string
  button(action: string, label: string, item: string): string
  form(action: string, label: string, fields?: string, style?: string): string
  area(): string
  search: string
  flash: string
  query: string
  nav: string
  run: string
  section?: string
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
  const paying = !["messages","thread","compose"].includes(state.view)
  const search = c.search.replace('<input type="text"', '<input id="payee-search-input-box" aria-describedby="payee-search-tip" type="text"')

  function bill(item: Item) {
    const [kind,due] = item.body.split(" · due ")
    const status = scheduled(item) ? glyph("check","Scheduled","scheduled") : ""
    const open = identify(button("selectItem",item.title,item.id),"payee-accordion-" + item.id)
    return `<li>${drawing(item.id)}<div>${open}<p>${esc(kind)}</p></div><div class="bill-amount">${money(item.cents)}${status}
      ${due ? `<small title="Due">${icon("calendar")}${esc(due)}</small>` : ""}</div></li>`
  }

  function bills() {
    return `<section aria-labelledby="due-title"><h2 id="due-title">December bills</h2>
      ${c.query}<div id="paybills-accordion-wrap"><ul id="results">${c.matches.map(bill).join("")}</ul>
      ${c.matches.length ? "" : empty()}</div></section>`
  }

  function schedule(item: Item) {
    const entry = scheduled(item)
    const date = field("calendar","Date",`<input name="date" id="sendOn_${esc(item.id)}" type="date" required min="2026-12-14" value="2026-12-18">`)
    const action = entry ? `<p role="status" class="paid">${glyph("check","Payment scheduled")}${moment(quote(entry).description.split(" · ").at(-1) ?? "")}</p>`
      : identify(withIcon(form("review","Review payment",date,"stack"),"Review payment","arrow"),"paybills-next-btn")
    return `<section class="chbp-payee-form"><div class="payee">${drawing(item.id)}<div><h2>${esc(item.title)}</h2><p>${esc(item.body)}</p></div>
      <strong class="due-amount" id="amount_${esc(item.id)}">${money(item.cents)}</strong></div>${action}</section>`
  }

  function summary() {
    const paid = state.view === "receipt"
    const invoice = paid ? quote(orders.at(-1)!) : JSON.parse(state.pending) as ReturnType<typeof quote>
    const [source,date] = invoice.description.split(" · ")
    const payee = site.items.find(item => item.title === invoice.title)
    const detail = facts([["card",source,""],["calendar","Date",date ?? ""]],paid ? "chbp-confirm-detail-grid" : "chbp-review-grid")
    const amount = `<strong class="due-amount" id="verify-total-amount">${money(invoice.total)}</strong>`
    if (paid) return `<section class="chbp-confirm-wrap">${outcome("check","Scheduled",amount)}
      <h2>${esc(invoice.title)}</h2>${detail}${withIcon(home("Done","close-confirmation-btn"),"Done","check")}</section>`
    const cancel = identify(iconize(form("search","Cancel",'<input type="hidden" name="q" value="">'),"Cancel","close"),"verify-cancel-all-btn")
    return `<section class="chbp-review-wrap">${cancel}<div class="payee">${drawing(payee?.id ?? "desk")}<h2>${esc(invoice.title)}</h2>${amount}</div>${detail}
      <div class="chbp-review-actions">${identify(withIcon(form("checkout","Schedule payment"),"Schedule payment","check"),"schedule-payment-btn")}
        ${identify(withIcon(button("selectItem","Change date",state.selected),"Change date","calendar"),"verify-back-btn")}</div></section>`
  }

  function view() {
    if (!paying) return `<section class="bill-messages">${c.area()}</section>`
    if (state.view === "item") return schedule(byId(site.items,state.selected))
    if (state.view === "review" || state.view === "receipt") return summary()
    return bills()
  }

  const activity = orders.map(entry => {
    const item = quote(entry)
    return `<li>${glyph("check","Scheduled")}<div><strong>${esc(item.title)}</strong><p>${moment(item.description.split(" · ").at(-1) ?? "")}</p></div><b>${money(item.total)}</b></li>`
  }).reverse().join("")
  const available = money(balance(state))
  const link = "lnvp3221vfdbab1 yr1870d1vfdbab0 wmlgtr01vfdbab5 i9bsq6a1vfdbab3 b9jg6a71vfdbab7 p1ri28c1d6nc7e0"
  const menuLink = link + " xpins-click chaseanalytics-track-link"
  const text = "m9t2tcqqocxgw1 in0v7ilqocxgw0"
  const help = `<span hidden id="bill-main-tip">Jump past the workspace and search controls.</span>
    <span hidden id="payee-search-tip">Search by name or service. Submit an empty search to show all bills.</span>
    <div class="sc-34e763e5-0 kWPazL" role="region" popover id="bill-keys" aria-labelledby="bill-keys-title">
      <h2 id="bill-keys-title">Keyboard help</h2>
      <p>Use Tab or Shift + Tab to move between shortcuts. Press Enter to follow a link and Escape to close help.</p>
      <p>To jump directly, hold your browser’s access key modifier and press a number.</p>
      <ol><li>Main content</li><li>Balance</li><li>Payment activity</li><li>Search payees</li></ol>
      <button type="button" popovertarget="bill-keys" popovertargetaction="hide" autofocus>Close help</button>
    </div>
    <div hidden id="bill-balance-tip">${available} available in this simulation.</div>
    <div hidden id="payment-activity-tip">${orders.length} ${orders.length === 1 ? "payment" : "payments"} scheduled in this run.</div>
    <div hidden id="bill-search-tip">Focus the payee search field. Press Enter there to search.</div>`
  const skip = `<a href="#bill-main" accesskey="1" aria-describedby="bill-main-tip" class="${link} sc-bfab4226-0 emqwLN"><span class="${text} flim57lqocxgwv e7uso8a5bp7pe0"><span>Skip to main content</span></span></a>`
  const jump = (id: string, key: string, label: string) => `<li role="none"><a role="menuitem" href="#${id}" accesskey="${key}" aria-describedby="${id}-tip" class="${menuLink} sc-bf5a55d1-0 jJkhdO">
    <span class="${text} e7uso8a5bp7pe0"><span><span class="${text} l8j6k6oqocxgwq e7uso8a5bp7pe0">${label}</span></span></span>
  </a></li>`
  const destination = (id: string) => site.path + "?run=" + esc(c.run) + (c.section === id ? "" : "&amp;section=" + id) + "#" + id
  const side = `<div><div class="tieminl4xfda00 m50scbp4xfda01x sc-64cfc15b-2 dxzVzG xgmd2gc4xfda06 q2mp3vb4xfda02 uo86kne4xfda01 ps7ajg4xfda03">
    <div class="tieminl4xfda00 n9kkc3j4xfda0t yhrpbtf4xfda0c yl4npak4xfda05">
      <button class="sc-8f287652-0 impkxb xpins-click chaseanalytics-track-link" type="button" aria-label="Open side menu" aria-controls="bill-drawer" popovertarget="bill-drawer">${icon("menu")}</button>
      <span class="bill-notice">Synthetic bills · No real payments</span>
    </div>
  </div></div>`
  const shortcut = `<ul class="sc-bf5a55d1-4 jjaBcm" role="menubar" aria-label="Shortcuts">
    ${jump("bill-balance","2","Balance")}
    <li role="none"><div class="sc-bf5a55d1-1 jwfPKn" role="none">
      <button type="button" role="menuitem" popovertarget="bill-keys" aria-label="Keyboard help" title="Keyboard help">
        ${icon("help")}Help
      </button>
    </div></li>
    ${jump("payment-activity","3","Activity")}
    <li role="none"><a role="menuitem" type="link" href="#payee-search-input-box" accesskey="4" aria-label="Search" title="Search" aria-describedby="bill-search-tip"
      class="${menuLink} sc-bf5a55d1-2 fASFND">
      <span class="${text} e7uso8a5bp7pe0"><span>${icon("search")}<span class="dhi13f614ff9w40 sr-only">Search</span></span></span>
    </a></li></ul>`
  return `<div class="foundation_theme cpo_light_semantic_theme">${help}<div class="sc-d7d7e3cb-0 cKJAcg billdesk">${skip}
    <header class="sc-3f9fbb01-0 eQsmup">
      <div class="tieminl4xfda00 m50scbp4xfda01x sc-cbfb06c2-0 dnYstR xgmd2gc4xfda06 q2mp3vb4xfda02 uo86kne4xfda01"><div class="sc-cbfb06c2-1 ehcUmE">
        <div class="tieminl4xfda00 m50scbp4xfda01x xgmd2gc4xfda06 q2mp3vb4xfda02 uo86kne4xfda01 ps7ajg4xfda03">
          <div class="tieminl4xfda00 m50scbp4xfda01x yl4npak4xfda05"><div class="sc-3f9fbb01-1 kuVRvk">
            <div class="tieminl4xfda00 m50scbp4xfda01x xgmd2gc4xfda06 q2mp3vb4xfda02 uo86kne4xfda01 ps7ajg4xfda03">
              <div class="tieminl4xfda00 rm88kbb4xfda013 yl4npak4xfda05">${directoryMark(site.id)}<h1>${esc(site.title)}</h1></div>
              <div class="tieminl4xfda00 rm88kbb4xfda013 yl4npak4xfda05">
                <nav class="sc-bf5a55d1-3 kTJISB" aria-label="Customer service">${shortcut}</nav>
              </div>${c.nav}
            </div>
          </div>${side}</div>
        </div>
      </div></div>
    </header>
    <nav id="bill-drawer" popover aria-label="Bill shortcuts">
      <button type="button" popovertarget="bill-drawer" popovertargetaction="hide" autofocus>${icon("close")}Close side menu</button>
      <h2>Local simulation</h2><p>Synthetic bills · No real payments</p>
      <a href="${destination("bill-main")}">Go to bills</a>
      <a href="${destination("payee-search-input-box")}">${icon("search")}Search payees</a>
      <a href="${destination("bill-balance")}">Available balance</a>
      <a href="${destination("payment-activity")}">Payment activity</a>
    </nav>
    <main>${c.flash}<div class="bill-tools">${home("Pay bills","tab-schedule-payment").replace("<button ",() => paying ? '<button aria-current="page" ' : "<button ")}<a id="tab-payment-activity" href="#payment-activity">Payment activity</a>${search}</div>
    <div class="bill-layout"><div class="bill-main" id="bill-main" tabindex="-1">${view()}</div>
      <aside aria-label="Balance"><div class="bill-balance" id="bill-balance" role="group" aria-labelledby="balance-label activity-available-balance" tabindex="-1"><span id="balance-label">Available balance</span><strong id="activity-available-balance">${available}</strong>
        <div><span title="Bills left">${icon("list")}${remaining.length}</span><b title="Left to pay">${money(total)}</b></div></div>
        <section id="payment-activity" aria-labelledby="activity-title" tabindex="-1"><h2 id="activity-title">Payment activity</h2>
        ${activity ? `<ul>${activity}</ul>` : empty("No payments","clock")}</section></aside>
    </div></main></div></div>`
}
