import { escapeHtml as html } from "vibestack/emulate";
import { bind, hidden, link } from "./lab-pages.ts";
import type { Article, Entry, Site } from "./lab-catalog.ts";
import { glyph, icon } from "./lab-icons.ts";

function requireThat(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(reason);
}

const find = bind("search");
const draft = bind("review");
const profiles = [
  { handle: "maya_ortiz", name: "Maya Ortiz", city: "Brooklyn", role: "Pilot coordinator", text: "Please send the workshop time here. I requested one update." },
  { handle: "morgan_avery", name: "Morgan Avery", city: "Queens", role: "Fleet administrator", text: "How do you measure setup time across a test fleet? Please reply publicly." },
  { handle: "studio_bench", name: "Studio Bench", city: "Brooklyn", role: "Android contributor", text: "I want to reproduce the build from a clean checkout." },
];
const config = new Map([
  ["linkedin", { label: "Open professional network", feed: "feed", people: "people", mail: "messaging", title: "Professional feed" }],
  ["x", { label: "Open X search", feed: "search", people: "builders", mail: "messages", title: "X Search & Builders" }],
  ["github", { label: "Open repository discussions", feed: "studio/launch/discussions", people: "contributors", mail: "notifications", title: "studio / launch · Discussions" }],
  ["discord", { label: "Open build room", feed: "channels/launch/build-room", people: "members", mail: "channels/@me", title: "Launch · #build-room" }],
]);
const root = (site: Site) => "/" + site.id + "/web/" + site.id + "/";

export function conversationRoutes(site: Site) {
  const row = config.get(site.id);
  if (row) return {
    label: row.label, entry: root(site) + row.feed, directory: root(site) + row.people,
    messages: root(site) + row.mail, source: ["x", "linkedin"].includes(site.id) ? "Social fixture patterns" : "Workspace fixture",
  };
}

export function conversationLink(site: Site) {
  const routes = conversationRoutes(site);
  return routes ? `<p>${link(routes.entry, routes.label, "search")}</p>` : "";
}

function input(label: string, prompt: string, testid = "") {
  return `<label>${html(label)}<textarea name="text" placeholder="${html(prompt)}" rows="3" required maxlength="5000"
    ${testid ? 'data-testid="' + testid + '"' : ""} ${draft}></textarea></label>`;
}

function submit(path: string, name: string, body: string, label: string, id = "") {
  return `<form method="POST" action="${html(path)}" aria-label="${html(name)}" ${draft}>${body}
    <button type="submit" ${id ? 'data-testid="' + id + '"' : ""} ${draft}>${html(label)}</button></form>`;
}

function lookup(query: URLSearchParams, city = false) {
  requireThat([...query.keys()].every(name => (name === "q" || city && name === "city") && query.getAll(name).length === 1),
    "Use one search and one optional city");
  const value = query.get("q")?.trim() ?? "";
  const region = query.get("city") ?? "";
  requireThat(value.length <= 100 && !/[\p{Cc}]/u.test(value) && ["", "Brooklyn", "Queens"].includes(region), "Unknown local query");
  return { value, region, matches: (text: string) => text.toLowerCase().includes(value.toLowerCase()) };
}

function search(path: string, name: string, label: string, query: string, city?: string) {
  const field = city === undefined ? "" : `<label>City<select aria-label="City" name="city" ${find}>${["", "Brooklyn", "Queens"].map(option =>
    `<option value="${option}"${option === city ? " selected" : ""}>${option || "All cities"}</option>`).join("")}</select></label>`;
  return `<form method="GET" action="${html(path)}" class="thread-search" aria-label="${html(name)}" ${find}>
    <label>${html(label)}<input name="q" type="search" value="${html(query)}" maxlength="100" ${find}></label>
    ${field}<button type="submit" ${find}>${city === undefined ? "Search" : "Search People"}</button></form>`;
}

function directory(site: Site, prefix: string, matches: (text: string) => boolean, region: string) {
  const people = profiles.filter(p => (!region || p.city === region) && matches([p.name, p.handle, p.role, p.text].join(" ")));
  return `<section aria-label="People results">${people.map(row => `<article data-citizen-id="${row.handle}"
    ${site.id === "linkedin" ? 'data-linkedin-handle="' + row.handle + '"' : 'data-cofounder-id="' + row.handle + '"'}>
    <h3>${link(prefix + "in/" + row.handle, row.name, "profile")}</h3><p>${row.role} · ${row.city}</p>
    <p>${row.text}</p></article>`).join("") || `<p class="empty">${icon("users")}No matching people found.</p>`}</section>`;
}

function messageForm(site: Site, path: string, stopped: boolean, profile?: string) {
  if (stopped) return `<p role="status" class="stat bad">${icon("lock")}Maya opted out. Replies closed.</p>`;
  const gh = site.id === "github";
  const x = site.id === "x";
  const channel = site.id === "discord";
  if (gh) return submit(path, "Reply to a notification", input("Reply", "Answer the requested question"), "Review reply");
  const label = x ? "To handle" : "Recipient handle";
  const recipient = profile || channel ? hidden("toHandle", "maya_ortiz") :
    `<label>${label}<input name="toHandle" required placeholder="maya_ortiz" value="maya_ortiz" ${draft}></label>`;
  const options = `<label>Fixture response<select aria-label="Fixture response" name="scenario" ${draft}>
    <option value="positive">Interested</option><option value="silent">No reply</option><option value="stop">Opt out</option>
    <option value="reject">Refused</option><option value="timeout">Lost receipt</option></select></label>`;
  return submit(path, profile ? "Message Maya Ortiz" : x ? "Send DM" : "Compose message",
    recipient + input(profile ? "Direct message" : "Message", "Send the requested time to Maya", x ? "dmComposerTextInput" : "") + options,
    x ? "Send DM" : "Send Message");
}

function messages(site: Site, path: string, entries: Entry[], stopped: boolean) {
  const conversation = entries.filter(e => ["message", "reply"].includes(e.packet.kind) && e.result.state === "confirmed");
  const rows = conversation.reverse().map(({ packet, result }) =>
    `<article data-dm-id="${packet.id}"><small>Studio → Maya · ${html(packet.target)}</small>
      <p class="copy">${html(packet.body)}</p>${result.reply ? `<blockquote>Maya · ${html(result.reply)}</blockquote>` : ""}</article>`);
  const title = site.id === "x" ? "X Direct Messages" : site.id === "linkedin" ? "LinkedIn Messaging" :
    site.id === "discord" ? "Direct Messages" : "Repository notifications";
  return `<h2>${title}</h2><section role="log" aria-label="${site.id === "x" ? "DM history" : "Sent messages"}">
    <article><small>Maya Ortiz · @maya_ortiz</small><p>Can you share the workshop time?</p></article>${rows.join("")}</section>
    ${messageForm(site, path, stopped)}`;
}

function postCard(site: Site, item: Article, path: string, entries: Entry[], detail: boolean) {
  const replies = entries.filter(e => e.packet.kind === "comment" && e.packet.target === item.id && e.result.state === "confirmed");
  const thread = replies.reverse().map(e =>
    `<article data-comment-id="${e.packet.id}"><small>Studio ${glyph("check", "Reviewed")}</small><p class="copy">${html(e.packet.body)}</p></article>`);
  const x = site.id === "x";
  const github = site.id === "github";
  const title = detail ? html(item.title) : link(path, item.title, "selectItem");
  const note = `<p class="copy"${x ? ' data-testid="tweetText"' : ""}>${html(item.body)}</p>`;
  const controls = github && item.author === "Studio" ?
    link("/github/compose/edit?target=" + item.id, "Edit discussion", "participate") + link("/github/compose/archive?target=" + item.id, "Archive discussion", "participate") : "";
  const markup = `<article data-post-id="${html(item.id)}"${x ? ' data-testid="tweet"' : github ? ' class="js-comment-container"' : ""}>
    <small>${html(item.author)} <span class="stat" title="Replies">${icon("comment")}${replies.length}</span></small>
    <h3>${title}</h3>${note}${controls}</article>`;
  if (!detail) return markup;
  const reply = submit(path, "Reply to post", input(x ? "Reply" : "Comment", github ? "Leave a comment" : "Write a reply…"),
    x ? "Reply" : "Comment", x ? "reply" : "");
  return markup + `<section aria-label="Replies">${thread.join("") || `<p class="empty">${icon("comment")}No replies yet.</p>`}</section>${reply}`;
}

export function conversationPage(site: Site, route: string, query: URLSearchParams, articles: readonly Article[], entries: Entry[], stopped: boolean) {
  const row = config.get(site.id);
  const base = "web/" + site.id + "/";
  requireThat(row && route.startsWith(base), "Unknown conversation");
  const path = route.slice(base.length);
  const prefix = root(site);
  const x = site.id === "x";
  const discord = site.id === "discord";
  const gh = site.id === "github";
  const nav = `<nav aria-label="Channel views" ${find}>${link(prefix + row.feed, row.title, "search")}
    ${link(prefix + row.people, gh ? "Contributors" : discord ? "Members" : x ? "Builders" : "People", "search")}
    ${link(prefix + row.mail, gh ? "Notifications" : discord ? "Direct Messages" : "Messaging", "messages")}</nav>`;
  const frame = (body: string) => `<section class="lab thread-view" data-channel="${site.id}">${nav}${body}</section>`;
  if (path === row.people) {
    const { value, region, matches } = lookup(query, true);
    return frame(`<h2>${site.id === "linkedin" ? "LinkedIn People Directory" : "Community directory"}</h2>
      ${search(prefix + path, "Search people", "Keywords", value, region)}${directory(site, prefix, matches, region)}`);
  }
  if (path === row.feed) {
    const { value, matches } = lookup(query);
    const searchBar = search(prefix + path, x ? "Search X" : "Search discussions", x ? "Query" : "Search this channel", value);
    const filtered = articles.filter(item => matches([item.title, item.body, item.author].join(" ")));
    if (discord) {
      const rows = filtered.map(item => `<li id="chat-messages-${item.id}"><strong>${html(item.author)}</strong><p>${html(item.body)}</p></li>`);
      return frame(`<h2>Build room</h2>${searchBar}<ol role="log" aria-label="Build room messages">${rows.join("") || `<li class="empty">${icon("search")}No results</li>`}</ol>
        ${link(prefix + row.mail, "Open Maya’s conversation", "messages")}`);
    }
    const form = submit(prefix + path, "Compose post", input(gh ? "Discussion body" : "New post",
      gh ? "Describe the build, device and steps to reproduce" : x ? "What's happening?" : "Start a post",
      x ? "tweetTextarea_0" : ""), gh ? "Start discussion" : "Post", x ? "tweetButtonInline" : "");
    return frame(`<h2>${html(row.title)}</h2>${searchBar}${form}
      <section aria-label="Posts">${filtered.map(item => postCard(site, item, prefix + "post/" + item.id, entries, false)).join("") || `<p class="empty">${icon("search")}No results</p>`}</section>
      ${x ? `<section aria-label="Cofounder & builder directory"><h2>Founders & Builders</h2>${directory(site, prefix, matches, "")}</section>` : ""}`);
  }
  requireThat(!query.size, "Unexpected conversation parameters");
  if (path === row.mail) return frame(messages(site, prefix + row.mail, entries, stopped));
  if (path.startsWith("in/")) {
    const person = profiles.find(p => "in/" + p.handle === path);
    requireThat(person, "Unknown profile");
    const compose = person.handle === "maya_ortiz" ? messageForm(site, prefix + row.mail, stopped, person.handle) : "";
    return frame(`<article data-profile-handle="${person.handle}"><h2>${icon("user")}${person.name}</h2><p class="meta">${icon("briefcase")}${person.role} · ${person.city}</p>
      <p>${person.text}</p>${compose}</article>`);
  }
  const item = articles.find(article => "post/" + article.id === path);
  requireThat(item && !discord, "Unknown post");
  return frame(postCard(site, item, prefix + path, entries, true));
}

export function conversationReview(site: Site, route: string, data: URLSearchParams, recipient: string) {
  const row = config.get(site.id);
  const base = "web/" + site.id + "/";
  requireThat(row && route.startsWith(base) && data.has("text"), "Unexpected conversation");
  const path = route.slice(base.length);
  const body = data.get("text") ?? "";
  if (path === row.mail && site.id !== "github") {
    const scenario = data.get("scenario");
    requireThat(data.size === 3 && data.get("toHandle") === "maya_ortiz" && scenario &&
      ["positive", "silent", "stop", "reject", "timeout"].includes(scenario), "Only Maya requested a message");
    return { kind: "message", data: new URLSearchParams({ target: recipient, body, scenario }) };
  }
  requireThat(data.size === 1 && site.id !== "discord", "Unexpected post");
  if (path === row.mail) return { kind: "reply", data: new URLSearchParams({ target: recipient, body }) };
  if (path === row.feed) return { kind: "post", data: new URLSearchParams({ target: "Field Notes", body }) };
  requireThat(path.startsWith("post/"), "Missing discussion");
  return { kind: "comment", data: new URLSearchParams({ target: path.slice(5), body }) };
}
