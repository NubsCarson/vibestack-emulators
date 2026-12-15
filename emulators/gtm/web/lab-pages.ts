import { readFileSync } from "node:fs";
import { escapeHtml as html } from "vibestack/emulate";
import { inboxFor, labStory, usd, type Article, type Attachment, type Entry, type Packet, type Site } from "./lab-catalog.ts";
import { activeVersion, detailPath, feedCard } from "./lab-feed.ts";
import { eventCard, mailFolder } from "./lab-listings.ts";
import { glyph, icon, tip, type LabIcon } from "./lab-icons.ts";

export const labStyles = readFileSync(new URL("./lab.css", import.meta.url), "utf8");
const enter = 'spec/index.md, "Story: Enter a simulation"';
const find = 'spec/index.md, "Story: Find and select"';
const exchange = 'spec/index.md, "Story: Exchange messages"';
const confirm = 'spec/index.md, "Story: Review and confirm"';
const stories: Record<string, string> = {
  signIn: enter, verify: enter, signOut: enter, search: find, selectItem: find, profile: find,
  messages: exchange, compose: exchange, review: confirm, checkout: confirm,
};
export const bind = (action: string) => `data-story="${html(stories[action] ?? labStory)}" data-quint="${action}"`;
const marks: Readonly<Record<string, LabIcon>> = {
  "Use fixture account": "signIn", "Approve test challenge": "check", "Allow local access": "check", "Deny": "close",
  "All sites": "back", "Sign out": "signOut", "Review fixture": "eye", "Cancel": "close", "Search": "search",
  "Pay with test balance": "card", "Simulate decline": "alert", "Refund test purchase": "reset", "Look up receipt": "search",
  "Confirm creator publication": "check", "Comment": "comment", "Reply": "comment", "Reply to Maya": "comment",
  "Reply to comment": "comment", "Edit item": "compose", "Publish post": "compose", "Publish video": "video",
  "Submit test email": "send", "Share Reel": "video", "Post comment": "comment", "Send message": "send", "Send reply": "send",
  "Save draft": "compose", "Submit for review": "upload", "Place test ad": "tag", "Save record": "list",
  "Generate preview": "image", "Match person": "users", "Save changes": "check", "Archive item": "archive",
  "Like": "heart", "Save": "bookmark", "Reserve a place": "calendar", "Cancel my place": "close",
};
const lead = (text: string) => (marks[text] ? icon(marks[text]) : "") + html(text);
const secondary = new Set(["Deny", "Cancel", "Simulate decline"]);
const button = (text: string, action: string) => text === "Sign out"
  ? `<button type="submit" class="icon-btn"${tip(text)} ${bind(action)}>${icon("signOut")}</button>`
  : `<button type="submit"${secondary.has(text) ? ' class="secondary"' : ""} ${bind(action)}>${lead(text)}</button>`;
export const link = (path: string, text: string, action: string) =>
  `<a class="pill" href="${html(path)}" ${bind(action)}>${lead(text)}</a>`;
const iconLink = (path: string, text: string, name: LabIcon, action: string) =>
  `<a class="icon-btn" href="${html(path)}"${tip(text)} ${bind(action)}>${icon(name)}</a>`;
export const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${html(value)}">`;

export function form(site: Site, route: string, label: string, action: string, fields = "") {
  return `<form method="post" action="/${site.id}/${route}">${fields}${button(label, action)}</form>`;
}

type PageBindings<T extends Entry> = {
  actions: Readonly<Record<string, string>>;
  documentPage: (title: string, content: string) => string;
  charged: (entry: T) => number;
  paid: (site: Site, kind: string) => boolean;
  billing: (site: Site) => boolean;
  outcome: (entry: T) => string;
  pinAlt: string;
};

export function createLabPages<T extends Entry>({
  documentPage, actions, charged, paid, billing, outcome, pinAlt,
}: PageBindings<T>) {
  function accessPage(site: Site, phase: string, refused = false) {
    const [title, mark, step, label, action] = phase === "challenge"
      ? ["Second factor", "phone", "verify", "Approve test challenge", "verify"] as const
      : phase === "consent"
      ? ["App authorization", "shield", "allow", "Allow local access", "verify"] as const
      : ["Sign in to the lab", "signIn", "login", "Use fixture account", "signIn"] as const;
    const proceed = form(site, "access/" + step, label, action);
    const scopes = phase === "consent" ? `<p class="scopes">${glyph("eye", "Read records")}${glyph("compose", "Update records")}</p>` : "";
    return documentPage(title, `<section class="lab narrow sheet access" data-phase="${phase}">
      <h1>${icon(mark)}${title}</h1><p class="site">${html(site.label)}</p>${scopes}${refused ? `<p role="alert">${icon("alert")}Access denied or expired</p>` : ""}
      <div class="row">${phase === "out" ? proceed + `<a class="pill" href="/">${lead("All sites")}</a>` : form(site, "access/deny", "Deny", "verify") + proceed}</div></section>`);
  }

  function workspacePage(site: Site, entries: T[], content: string) {
    const root = "/" + site.id + "/";
    const inbox = site.operations.includes("reply") ? iconLink(root + inboxFor(site), "Inbox", "inbox", "messages") : "";
    const amount = entries.reduce((total, entry) => total + charged(entry), 0);
    const drafts = entries.filter(entry => entry.result.state === "draft").length;
    const list = (items: readonly string[], mark?: LabIcon, label = "") => items.length
      ? `<ul${label ? ` class="metrics" aria-label="${label}"` : ""}>${items.map(item => `<li>${mark ? icon(mark) : ""}${html(item)}</li>`).join("")}</ul>` : "";
    return documentPage(site.label, `<div class="lab ${site.id}"><h1>${html(site.label)}</h1><nav aria-label="Workspace">
      ${iconLink(root + site.home, "Home", "home", "search")}${inbox}${iconLink(root + "activity", "Activity", "list", "search")}
      ${site.operations.includes("save") ? iconLink(root + "saved", "Saved", "bookmark", "search") : ""}
      ${site.section === "Mail" ? `<div class="toolbar"><a class="pill" id="compose-btn" gh="cm" role="button" href="${root}compose/draft" ${bind("compose")}>${icon("compose")}Compose</a>
        <div class="nav-pills">${link(root + "drafts", "Drafts (" + drafts + ")", "messages")} ${link(root + "sent", "Sent", "messages")}</div></div>` : ""}
      ${billing(site) ? iconLink(root + "billing", "Billing", "card", "search") : ""}
      ${form(site, "access/expire", "Sign out", "signOut")}</nav>
      <div class="layout"><section>${content}</section>
      <aside class="brief"><h2>${icon("target")}${html(site.title)}</h2>${list(site.deliverables)}${list(site.metrics, "star", "Measures")}
      <p class="row"><span class="stat" title="Recorded attempts">${icon("list")}${entries.length}<span class="sr-only"> attempts</span></span>
      <output class="stat${amount ? " warn" : ""}" aria-label="Net test spend" title="Net test spend">${icon("card")}${usd(amount)}</output></p></aside></div></div>`);
  }

  function composeLink(site: Site, kind: string, target = "", label = actions[kind]) {
    return link("/" + site.id + "/compose/" + kind + (target ? "?target=" + encodeURIComponent(target) : ""), label,
      ["message", "reply", "send"].includes(kind) ? "compose" : "participate");
  }
  function card(site: Site, item: Article, detail: boolean, entries: T[]) {
    const base = "/" + site.id + "/";
    const href = base + detailPath(site, item);
    const controls = site.operations.includes("comment") ? composeLink(site, "comment", item.id, "Comment") : "";
    const comments = entries.toReversed().filter(entry => entry.packet.kind === "comment" && entry.packet.target === item.id && entry.result.state === "confirmed")
      .map(entry => entry.packet.body);
    const asset = detail ? entries.find(entry => entry.packet.id === item.id)?.packet.asset : undefined;
    const player = asset?.type === "video/mp4" ? showAsset(site, asset) : "";
    if (site.operations.includes("save")) return feedCard(site, item, detail, entries, comments, player);
    const heading = `<h3><a id="title-${html(item.slug)}" href="${href}" ${bind("selectItem")}>${html(item.title)}</a></h3>`;
    const thread = detail ? [...item.comments, ...comments].map(body => `<blockquote>${html(body)}</blockquote>`).join("") : "";
    if (site.operations.includes("rsvp")) return eventCard(site, item, entries, detail, heading, thread + controls);
    const listing = site.id === "craigslist" ? ` data-site="craigslist" data-listing-id="${html(item.id)}"` : "";
    return `<article data-post-id="${html(item.id)}" class="item"${listing}>
      <p class="quiet">${html(item.author)}</p>${player || (item.image ? `<img alt="${html(item.title)}" src="${html(item.image)}">` : "")}
      ${heading}<p class="copy">${html(item.body)}</p>${thread}
      <div class="row">${controls}${site.id === "apollo" ? composeLink(site, "match", item.id) : ""}</div></article>`;
  }

  function searchForm(site: Site, query: string) {
    const name = site.id === "instagram" ? "Search input" : site.id === "facebook" ? "Search Facebook" : "Search";
    const attrs = `name="q" maxlength="100" placeholder="${html(site.prompt)}" ${bind("search")}`;
    const endpoint = `action="/${site.id}/${site.home}"`;
    if (site.id === "research") {
      return `<form role="search" ${endpoint}><label>Search
        <textarea role="combobox" aria-expanded="false" rows="1" ${attrs}>${html(query)}</textarea></label>
        <input role="button" type="submit" value="Search" ${bind("search")}></form>`;
    }
    if (site.id === "youtube") {
      return `<ytd-masthead role="banner"><yt-searchbox role="search">
        <form ${endpoint}><label>Search<input role="combobox" aria-expanded="false" type="text" value="${html(query)}" ${attrs}></label>
        ${button("Search", "search")}</form></yt-searchbox></ytd-masthead>`;
    }
    const kind = site.id === "craigslist" ? 'type="text" role="searchbox"' : 'type="search"';
    return `<form role="search" ${endpoint}><label>${name}
      <input ${kind} value="${html(query)}" ${attrs}></label>${button("Search", "search")}</form>`;
  }

  function feedPage(site: Site, articles: readonly Article[], entries: T[], search: string, detail: boolean) {
    const matching = articles.filter(row => [row.author, row.title, row.body].join(" ").toLowerCase().includes(search.toLowerCase()));
    const tools = site.operations.filter(name => !["research", "reply", "match", "comment", "like", "save", "rsvp", "edit", "archive"].includes(name));
    const cards = matching.map(item => card(site, item, detail, entries)).join("") || `<p role="status" class="empty">${icon("search")}No matching records</p>`;
    const feed = site.id === "youtube" && !detail ? `<ytd-browse page-subtype="home"><ytd-rich-grid-renderer>${cards}</ytd-rich-grid-renderer></ytd-browse>` : cards;
    return `${searchForm(site, search)}
      <nav>${tools.map(name => composeLink(site, name)).join("")}</nav>
      <section role="feed" aria-label="${html(site.label)} feed">${feed}</section>`;
  }

  function showAsset(site: Site, file?: Attachment) {
    if (!file) return "";
    const root = "/" + site.id + "/media/";
    const media = file.type === "image/jpeg"
      ? `<img alt="${html(pinAlt)}" src="${root + file.hash}">`
      : `<video aria-label="Field Notes preview" preload="metadata" controls muted playsinline poster="${root + file.poster}" src="${root + file.hash}"></video>`;
    return `<figure class="attachment" data-digest="${file.hash}">${media}<figcaption>${icon(file.type === "image/jpeg" ? "image" : "video")}${html(file.name)}
      <span>${file.bytes} bytes</span><code title="SHA-256">${file.hash.slice(0, 12)}</code></figcaption></figure>`;
  }

  function composePage(site: Site, kind: string, target: string, asset?: Attachment, prior?: ReturnType<typeof activeVersion>) {
    if (prior) {
      const fields = hidden("target", target) + hidden("version", prior.id) +
        `<label>${kind === "edit" ? "Replacement" : "Reason for archive"}<textarea name="body" required maxlength="5000" ${bind("participate")}>${kind === "edit" ? html(prior.body) : ""}</textarea></label>`;
      return `<article><h2>${icon(kind === "edit" ? "compose" : "archive")}${kind === "edit" ? "Edit item" : "Archive item"}</h2>
        <blockquote title="Current version">${html(prior.body)}</blockquote>${form(site, "review/" + kind, "Review fixture", "review", fields)}</article>`;
    }
    const mail = site.section === "Mail";
    const heading = kind === "comment" ? (site.id === "instagram" ? "Add a comment…" : "Add a comment") :
      kind === "reply" ? "Reply" : kind === "message" || kind === "send" ? "Message" : site.prompt;
    const copy = kind === "clip" ? "Watch the preview of Saturday’s workshop." :
      "The workshop starts at 10 on Saturday." + (mail ? "\n\nField Notes\n100 Example Plaza, Brooklyn NY 11201\nReply STOP to opt out." : "");
    const title = mail || (kind === "post" && ["youtube", "pinterest"].includes(site.id));
    const options = kind === "message" ? ["positive", "stop", "negative", "bounce", "silent", "reject", "timeout"] :
      kind === "send" ? ["silent", "positive", "stop"] : ["silent", "timeout"];
    const field = kind === "match" ? `<p class="stat" title="No personal email or phone enrichment">${icon("card")}1 credit</p>` :
      `<label>${html(heading)}<textarea name="body" ${mail ? 'aria-label="Message Body" role="textbox"' : ""} id="${site.id === "youtube" && kind === "comment" ? "comment-input" : "copy"}" maxlength="5000" required>${html(copy)}</textarea></label>`;
    const destination = mail ? `<label>To<input type="text" name="target" readonly value="${html(target)}" aria-label="To recipients"></label>`
      : hidden("target", target) + (target ? `<p class="stat" title="Destination">${icon("send")}${html(target)}</p>` : "");
    const fields = `${destination}
      ${title ? `<label>${mail ? "Subject" : "Title"}<input name="${mail ? "subjectbox" : "subject"}" maxlength="100" value="Market workshop" required></label>` : ""}
      ${asset ? hidden("asset", asset.hash) + showAsset(site, asset) : ""}
      ${asset && site.id === "pinterest" ? `<p class="stat" title="Board">${icon("bookmark")}Board 501 · Field Notes · ${html(pinAlt)}</p>` : ""}
      ${asset && site.id === "tiktok" ? `<p class="stat" title="Only the video goes to the creator inbox">${icon("video")}Video only</p>` : ""}
      ${kind === "send" ? `<p class="stat ok" title="One pilot email to an opted-in recipient">${icon("check")}Opted in</p>` : ""}
      ${field}${paid(site, kind) ? '<label>Maximum USD cents<input name="amount" value="500" type="number" min="1" max="100000" required></label>' : ""}
      ${kind === "message" || kind === "send" || paid(site, kind) ? `<label>Test response<select name="scenario">
      ${options.map(name => "<option>" + name + "</option>").join("")}</select></label>` : ""}`;
    return `<article ${mail ? 'role="dialog" aria-label="New Message" id="compose-host"' : ""}><h2>${lead(actions[kind])}</h2>${form(site, "review/" + kind, "Review fixture", "review", fields)}</article>`;
  }

  function reviewPage(site: Site, packet: Packet) {
    const amount = packet.amountCents ?? 0;
    const key = hidden("id", packet.id);
    const name = packet.kind === "rsvp" || packet.kind === "like" || packet.kind === "save" ? packet.body : actions[packet.kind];
    return `<article><h2>${icon("eye")}Review · ${html(name)}</h2>
      <p class="row"><span class="stat" title="Destination">${icon("send")}${html(packet.target)}</span>${packet.subject ? `<span class="stat" title="Subject">${html(packet.subject)}</span>` : ""}</p>
      ${showAsset(site, packet.asset)}<p class="copy">${html(packet.body)}</p>
      ${amount ? `<p class="stat warn" title="Test balance">${icon("card")}${usd(amount)}</p>` : ""}
      <div class="row">${form(site, "cancel", "Cancel", "search", key)}
      ${amount ? form(site, "decline", "Simulate decline", "checkout", key) : ""}
      ${form(site, "commit", amount ? "Pay with test balance" : name, "checkout", key)}</div></article>`;
  }

  function resultPage(site: Site, entry: T, entries: T[]) {
    const { packet, result, refunded } = entry;
    const key = hidden("id", packet.id);
    const preview = result.preview ? (result.preview.startsWith("data:image/") ?
      `<img src="${html(result.preview)}" alt="Generated fixture">` : `<video controls src="${html(result.preview)}"></video>`) : "";
    const changeable = site.operations.includes("archive") && ["ad", "post", "record"].includes(packet.kind) && result.state === "confirmed";
    const current = changeable ? activeVersion(entries, packet.id) : undefined;
    const changes = current ? `<nav aria-label="Manage item">
      ${site.operations.includes("edit") ? composeLink(site, "edit", packet.id, "Edit item") : ""}
      ${composeLink(site, "archive", packet.id)}</nav>` : changeable ? `<p class="stat">${icon("archive")}Archived</p>` : "";
    const state = refunded ? "Refunded" : result.state;
    const states: Readonly<Record<string, LabIcon>> = { confirmed: "check", pending: "clock", draft: "compose", uncertain: "alert", rejected: "close", takeover: "lock", Refunded: "reset" };
    const figures = result.metrics ?? result.spend ?? result.reel;
    const metrics = figures ? `<dl class="metric" data-metrics="${html(JSON.stringify(figures))}">${Object.entries(figures).map(([name, value]) =>
      `<div><dt>${html(name)}</dt><dd>${html(typeof value === "object" ? JSON.stringify(value) : String(value))}</dd></div>`).join("")}</dl>` : "";
    return `<article data-id="${html(packet.id)}" data-state="${result.state}"><h2>${lead(actions[packet.kind])}</h2>
      <p role="status" class="state ${refunded ? "draft" : result.state}">${icon(states[state] ?? "alert")}${state} · ${html(result.text)}</p><p class="copy">${html(packet.body)}</p>
      ${site.section === "Mail" ? `<p class="row"><span class="stat" title="Subject">${html(packet.subject ?? "")}</span><span class="stat" title="Recipient">${icon("send")}${html(packet.target)}</span></p>${result.reply ? `<blockquote>${html(result.reply)}</blockquote>` : ""}` : ""}
      ${outcome(entry)}
      ${showAsset(site, packet.asset)}${preview}<output aria-label="Receipt" title="Receipt">${html(result.receipt ?? "")}</output>
      ${metrics}
      ${result.state === "pending" ? form(site, "finish", "Confirm creator publication", "participate", key) : ""}
      ${result.state === "uncertain" && packet.scenario === "timeout" ? form(site, "lookup", "Look up receipt", "participate", key) : ""}
      ${changes}
      ${charged(entry) ? form(site, "refund", "Refund test purchase", "participate", key) : ""}</article>`;
  }

  function inboxPage(site: Site, entries: T[], stopped: boolean) {
    const closed = `<span class="stat bad">${icon("lock")}Replies closed</span>`;
    const rows = entries.flatMap(entry => {
      const { packet, result } = entry;
      const messages = result.reply ? [`<article><p>${html(result.reply)}</p>
        ${packet.scenario === "positive" && !stopped ? composeLink(site, "reply", packet.target, "Reply") : ""}</article>`] : [];
      for (const row of result.comments ?? []) {
        messages.push(`<article data-comment="${html(row.key)}"><p>${html(row.text)}</p>
          ${row.canReply && !row.suppressed ? composeLink(site, "reply", row.key, "Reply to comment") : closed}</article>`);
      }
      if (packet.kind === "reply" && result.state === "confirmed") messages.push(`<article class="outgoing" aria-label="${packet.comment ? "Public reply" : "Direct reply"}"><p>${html(packet.body)}</p></article>`);
      return messages;
    });
    return `<section class="chat" aria-label="Inbox"><h2>${icon("inbox")}Inbox</h2>
      ${site.section === "Mail" ? mailFolder(site, "inbox", entries) : ""}
      <article><p>Maya · Can you share the workshop time?</p>${stopped ? closed : composeLink(site, "reply", "", "Reply to Maya")}</article>${rows.join("")}</section>`;
  }

  return { accessPage, workspacePage, composeLink, feedPage, composePage, reviewPage, resultPage, inboxPage };
}
