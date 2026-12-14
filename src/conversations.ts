import type { Item, Site } from "./catalog.ts"
import { handle, latest, mailAddress, marked, recipients, type Workspace } from "./workspace.ts"

type Controls = {
  esc(value: string): string
  form(action: string, label: string, fields?: string, style?: string): string
  button(action: string, label: string, item: string): string
}

// spec/index.md, "Story: Exchange messages"
export function conversations(site: Site, s: Workspace["state"], {esc,form,button}: Controls) {
  const professional = site.id === "linkedin" || site.id === "x"
  const number = (row: Item) => site.messages.findIndex(m => m.id === row.id) + 1

  // spec/index.md, "Story: Participate on a site"
  function star(row: Item) {
    const active = marked(s,row.id,"star")
    const label = (active ? "Unstar " : "Star ") + row.title
    const symbol = active ? "★" : "☆"
    const control = button(active ? "unstar" : "star",symbol,row.id)
    if (!control) return `<span aria-label="${active ? "Starred" : "Not starred"}">${symbol}</span>`
    return control.replace("<button ", () => `<button class="email-star${active ? " starred" : ""}" data-email-id="${number(row)}" data-testid="email-star-${number(row)}" aria-pressed="${active}" aria-label="${esc(label)}" `)
  }

  function mailbox(rows: Item[], empty: string) {
    return `<section class="mailbox" aria-label="Message list">
      <div class="mailbar">${rows.length} messages</div>
      <div class="scroll"><table class="F cf zt" role="grid" id="results" aria-label="Messages"><tbody class="email-list">
      ${rows.map(r => {
        const read = !!latest(s,r.id,"readMessage")
        const open = button("readMessage",r.title,r.id)
          .replace("<button ",() => `<button aria-label="${esc(r.title)}" `)
          .replace(">" + esc(r.title) + "</button>",() => `><span class="email-subject-text">${esc(r.title)}</span><span class="y2 email-snippet"> – ${esc(r.body)}</span></button>`)
        return `<tr class="zA email-item ${read ? "yO" : "zE unread"}" role="row" data-thread-id="${esc(r.id)}" data-email-id="${number(r)}" data-testid="email-item-${number(r)}">
          <td class="apU" role="gridcell">${star(r)}</td>
          <td class="yX xY email-sender" role="gridcell"><div class="yW"><span class="bA4" email="${esc(mailAddress(r.author))}">${esc(r.author)}</span></div></td>
          <td class="xY a4W" role="gridcell"><div class="xS"><div class="xT"><div class="y6 email-content">${open}</div></div></div></td>
          <td class="xW" role="gridcell">${read ? "Read" : "Unread"}${latest(s,r.id,"archive") ? " · Archived" : ""}</td>
        </tr>`
      }).join("")}</tbody></table></div>${rows.length ? "" : empty}</section>`
  }

  function mailThread(row: Item, sender: string, tools: string, replies: string, reply: string) {
    const id = number(row)
    const initials = row.author.split(" ").map(part => part[0]).join("").slice(0,2)
    return `<article class="email-detail" data-testid="email-detail">
      <div class="email-detail-header"><h2 class="email-detail-subject" data-testid="email-detail-subject">${esc(row.title)}</h2></div>
      <div class="tools">${tools}</div>
      <div class="email-detail-messages" data-testid="email-detail-messages">
        <div class="email-message-card" data-message-id="${id}" data-testid="message-card-${id}">
          <div class="email-message-header">
            <span class="avatar" aria-hidden="true">${esc(initials)}</span>
            <div class="email-message-meta">
              <div class="email-message-sender">${sender} <span>&lt;${esc(mailAddress(row.author))}&gt;</span></div>
              <div class="email-message-info">to me</div>
            </div>
          </div>
          <div class="email-message-body" data-testid="message-body-${id}"><p>${esc(row.body)}</p></div>
        </div>${replies}
      </div>${reply}</article>`
  }

  function draft(options: string[]) {
    const address = `<label>To<span id="recipient-chip"></span><input type="text" id="composeTo" data-testid="compose-to" aria-label="To recipients" list="recipients" name="item" required autocomplete="off" value="${esc(mailAddress(options[0]))}"></label>
      <datalist id="recipients">${options.map(name => `<option value="${esc(mailAddress(name))}" label="${esc(name)}"></option>`).join("")}</datalist>`
    const editor = `<input name="subjectbox" id="composeSubject" data-testid="compose-subject" placeholder="Subject" aria-label="Subject" maxlength="160" required>
      <div id="composeBody" data-testid="compose-body" role="textbox" contenteditable="true" aria-label="Message Body" aria-multiline="true"></div><input type="hidden" name="text" value="">`
    return `<article class="compose compose-modal" data-testid="compose-modal" role="dialog" aria-label="New Message"><h2 class="compose-header">New Message</h2>
      ${form("writeMessage","Send",address + editor,"stack")}
      <p class="note">Choose a local recipient. Type a new name or address to replace the selection.</p>${form("messages","Discard draft")}</article>`
  }

  function direct() {
    if (!professional || !site.actions.includes("writeMessage")) return ""
    const linkedin = site.id === "linkedin"
    const choices = recipients(site).map(name => `<option value="${esc(handle(name))}" label="${esc(name)}"></option>`)
    const fields = `<label>${linkedin ? "Recipient handle" : "To handle"}<input name="toHandle" list="handles" autocomplete="off" placeholder="maya_chen" required></label>
      <datalist id="handles">${choices.join("")}</datalist>
      <label>Message<textarea name="text" rows="3" maxlength="1500" required></textarea></label>`
    return form("writeMessage",linkedin ? "Send Message" : "Send DM",fields,"stack panel")
      .replace("<form ",`<form aria-label="${linkedin ? "Compose message" : "Send DM"}" `)
  }

  function sent() {
    const history = s.history.flatMap((e,i) => e.kind === "writeMessage"
      ? [`<article${professional ? ` data-dm-id="sent-${i}"` : ""}><strong>To ${esc(e.target)}</strong>${e.detail ? `<h3>${esc(e.detail)}</h3>` : ""}<p>${esc(e.text)}</p></article>`] : [])
    const receipt = site.id === "gmail" && s.history.at(-1)?.kind === "writeMessage"
      ? `<div id="toast-host"><div class="toast" role="alert" data-ntwrk-sent-toast="1" data-ntwrk-thread-id="sent-${s.history.length-1}">Message sent</div></div>` : ""
    return `${receipt}<section aria-label="${site.id === "x" ? "DM history" : "Sent messages"}"><h2>Sent</h2>${history.reverse().join("") || "<p>No sent messages.</p>"}</section>`
  }
  return {mailbox,mailThread,draft,direct,sent}
}
