import { headlines, type Item, type Site } from "./catalog.ts"
import { avatar, socialSite } from "./social.ts"
import { glyph, icon, tip, withIcon } from "./ui.ts"
import { handle, latest, mailAddress, marked, recipients, type Workspace } from "./workspace.ts"

type Controls = {
  esc(value: string): string
  form(action: string, label: string, fields?: string, style?: string): string
  button(action: string, label: string, item: string): string
}

// spec/index.md, "Story: Exchange messages"
export function conversations(site: Site, s: Workspace["state"], {esc,form,button}: Controls) {
  const social = socialSite(site.id)
  const professional = site.id === "linkedin" || site.id === "x"
  const number = (row: Item) => site.messages.findIndex(m => m.id === row.id) + 1
  const send = (control: string, label: string) => control.replace(">" + esc(label) + "</button>",() =>
    ` class="send"${tip(label)}>${icon("send")}</button>`)

  // spec/index.md, "Story: Participate on a site"
  function star(row: Item) {
    const active = marked(s,row.id,"star")
    const label = (active ? "Unstar " : "Star ") + row.title
    const control = button(active ? "unstar" : "star",label,row.id)
    if (!control) return glyph("star",active ? "Starred" : "Not starred")
    return control.replace("<button ", () => `<button class="email-star${active ? " starred" : ""}" data-email-id="${number(row)}" data-testid="email-star-${number(row)}" aria-pressed="${active}"${tip(label)} `)
      .replace(">" + esc(label) + "</button>",() => `>${icon("star",active)}</button>`)
  }

  function mailbox(rows: Item[], empty: string) {
    return `<section class="mailbox" aria-label="Message list">
      ${rows.length ? `<div class="mailbar" title="Messages">1–${rows.length} of ${rows.length}</div>` : ""}
      <div class="scroll"><table class="F cf zt" role="grid" id="results" aria-label="Messages"><tbody class="email-list">
      ${rows.map(r => {
        const read = !!latest(s,r.id,"readMessage")
        const open = button("readMessage",r.title,r.id)
          .replace("<button ",() => `<button aria-keyshortcuts="ArrowUp ArrowDown Home End j k o" aria-label="${esc(r.title)}" `)
          .replace(">" + esc(r.title) + "</button>",() => `><span class="email-subject-text">${esc(r.title)}</span><span class="y2 email-snippet"> – ${esc(r.body)}</span></button>`)
        return `<tr class="zA email-item ${read ? "yO" : "zE unread"}" role="row" data-thread-id="${esc(r.id)}" data-email-id="${number(r)}" data-testid="email-item-${number(r)}">
          <td class="apU" role="gridcell">${star(r)}</td>
          <td class="yX xY email-sender" role="gridcell"><div class="yW"><span class="bA4" email="${esc(mailAddress(r.author))}">${esc(r.author)}</span></div></td>
          <td class="xY a4W" role="gridcell"><div class="xS"><div class="xT"><div class="y6 email-content">${open}</div></div></div></td>
          <td class="xW" role="gridcell">${read ? "" : `<i class="dot" role="img"${tip("Unread")}></i>`}${latest(s,r.id,"archive") ? glyph("archive","Archived") : ""}</td>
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
    return `<article class="compose compose-modal" data-testid="compose-modal" role="dialog" aria-label="New Message"><div class="compose-header"><h2 class="compose-title">New Message</h2>
      <div class="compose-header-actions"><button type="button" class="compose-minimize" data-testid="compose-minimize" aria-label="Minimize" aria-expanded="true" aria-controls="composeFields">–</button></div></div>
      <div id="composeFields">${form("writeMessage","Send",address + editor,"stack")}${form("messages","Discard draft").replace(">Discard draft</button>",() => ` class="icon-btn"${tip("Discard draft")}>${icon("trash")}</button>`)}</div></article>`
  }

  function recipientField(names: string[], byHandle = false) {
    const label = byHandle && site.id === "linkedin" ? "Recipient" : "To"
    const choices = names.map(name => `<option${byHandle ? ` value="${esc(handle(name))}"` : ""}>${esc(name)}</option>`)
    const focus = social && !byHandle ? " autofocus" : ""
    return `<label class="chat-to">${social ? label : icon("user")}<select name="${byHandle ? "toHandle" : "item"}" aria-label="${label}${byHandle ? " handle" : ""}" required${focus}>${choices.join("")}</select></label>`
  }

  function direct() {
    if (!professional || !site.actions.includes("writeMessage")) return ""
    const linkedin = site.id === "linkedin"
    const label = linkedin ? "Send Message" : "Send DM"
    const fields = `${recipientField(recipients(site),true)}
      <textarea name="text" rows="1" maxlength="1500" required aria-label="Message" placeholder="Message"></textarea>`
    return send(form("writeMessage",label,fields,"chat-reply chat-direct"),label)
      .replace("<form ",`<form aria-label="${linkedin ? "Compose message" : "Send DM"}" autocomplete="off" `)
  }

  function sent() {
    const history = s.history.flatMap((e,i) => e.kind === "writeMessage"
      ? [`<article${professional ? ` data-dm-id="sent-${i}"` : ""}${site.id === "gmail" ? ` id="sent/sent-${i}"` : ""}><strong>To ${esc(e.target)}</strong>${e.detail ? `<h3>${esc(e.detail)}</h3>` : ""}<p>${esc(e.text)}</p></article>`] : [])
    const receipt = site.id === "gmail" && s.history.at(-1)?.kind === "writeMessage"
      ? `<div id="toast-host"><div class="toast" role="alert" data-sent-toast="1" data-sent-thread-id="sent-${s.history.length-1}"><span class="bAq">Message sent</span> <a id="link_vsm" href="#sent/sent-${s.history.length-1}">View message</a></div></div>` : ""
    const section = history.length ? `<section aria-label="${site.id === "x" ? "DM history" : "Sent messages"}" class="sent"><h2>${icon("send")}Sent</h2>${history.reverse().join("")}</section>` : ""
    return receipt + section
  }

  function identity(name: string) {
    const detail = site.id === "linkedin" ? headlines[name] : site.id === "facebook" ? "" : "@" + handle(name)
    return detail ? `<small>${esc(detail)}</small>` : ""
  }

  function inbox() {
    const focus = social && (site.messages.find(row => !latest(s,row.id,"readMessage")) ?? site.messages[0])
    const rows = site.messages.map(row => {
      const unread = !latest(s,row.id,"readMessage")
      const dot = unread ? `<i class="dot" role="img"${tip("Unread")}></i>` : ""
      const open = button("readMessage",row.title,row.id)
      const name = `<strong>${esc(row.author)}</strong>`
      const preview = `<small>${esc(row.body)}</small>`
      const person = "sender-" + esc(row.id)
      const content = social ? open.replace(">" + esc(row.title) + "</button>",() =>
        ` aria-label="${esc(row.title)}" aria-describedby="${person}"${row === focus ? " autofocus" : ""}>${avatar(row.author)}
          <span><span id="${person}">${name} ${identity(row.author)}${dot}</span>
          ${esc(row.title)}${preview}</span></button>`)
        : `${avatar(row.author)}<div>${name}${open}${preview}</div>${dot}`
      return `<li class="chat-item${unread ? " unread" : ""}">${content}</li>`
    })
    return `<section class="chats" aria-label="Conversations"><h2>Messages</h2><ul class="chat-list">${rows.join("")}</ul>${direct()}</section>${sent()}`
  }

  function conversation(row: Item, sender: string) {
    const profile = social && site.items.find(item => item.author === row.author)
    const link = profile && button("profile",row.author,profile.id)
    const contact = social ? (link || esc(row.author)) + identity(row.author) : sender
    const replies = s.history.filter(e => e.kind === "reply" && e.target === row.id)
    const focus = social ? ' autofocus autocomplete="off" aria-describedby="chat-contact"' : ""
    const field = `<textarea name="text" aria-label="Your reply" placeholder="Message" required maxlength="1500" rows="1"${focus}></textarea>`
    return `<article class="chat-thread"><header>${avatar(row.author)}<div${social ? ' id="chat-contact"' : ""}><h2>${esc(row.title)}</h2>${contact}</div></header>
      <div class="bubbles"><p class="in">${esc(row.body)}</p>${replies.map(e => `<p class="out">${esc(e.text)}</p>`).join("")}</div>
      ${send(form("reply","Reply",field,"chat-reply"),"Reply")}</article>`
  }

  function newMessage(options: string[]) {
    const fields = `${recipientField(options)}
      <input name="detail" aria-label="Subject" placeholder="Subject" maxlength="160">
      <textarea name="text" aria-label="Message" placeholder="Message" required maxlength="1500" rows="4"></textarea>`
    const editor = form("writeMessage","Send",fields,"stack")
    const compose = social ? editor.replace("<form ",'<form aria-label="New message" autocomplete="off" ') : editor
    return `<article class="chat-compose"><h2>New message</h2>${withIcon(compose,"Send","send")}</article>`
  }
  return {mailbox,mailThread,draft,direct,sent,inbox,conversation,newMessage}
}
