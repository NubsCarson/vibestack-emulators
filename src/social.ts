import type { Item, Site } from "./catalog.ts"
import { handle, latest, marked, type Workspace } from "./workspace.ts"

type SocialControls = {
  esc(value: string): string
  button(action: string, label: string, item: string): string
  form(action: string, label: string, fields?: string, style?: string): string
  toggle(row: Item, kind: string, label: string, undo: string, target?: string): string
  thumbnail(row: Item): string
  person(row: Item): string
  socialTools(row: Item): string
  area(): string
  all: Item[], matches: Item[], query: string, search: string, nav: string
  chat: {direct(): string, sent(): string}
}

const paths = {
  Home:"M3 10 12 3l9 7v11h-6v-7H9v7H3z",
  Messages:"M3 5h18v14H3zM3 6l9 7 9-7",
  Compose:"m16 4 4 4m-1-6 3 3-12 12-5 2 2-5zM12 4H3v17h17v-9",
  "Sign out":"M10 3H4v18h6M9 12h12l-5-5m5 5-5 5",
  "Reset run":"M3 4v6h6M3 10a9 9 0 1 1 1 7",
  Like:"M12 21 4 13C-2 6 7 0 12 7c5-7 14-1 8 6Z",
  Thumb:"M3 10h4v11H3zM7 11l5-6 1-3q4 1 2 7h5a2 2 0 0 1 2 2l-2 8q0 2-3 2H7",
  Comment:"M20 17V8a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v5a5 5 0 0 0 5 5h1l1 4 5-4h1a5 5 0 0 0 4-1Z",
  Save:"M5 3h14v18l-7-5-7 5Z",
  Search:"M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0Zm-2 6 6 6",
  Create:"M4 4h16v16H4zM8 12h8m-4-4v8"
}

function icon(name: keyof typeof paths, filled = false) {
  return `<svg class="social-icon" aria-hidden="true" viewBox="0 0 24 24" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
}

function avatar(name: string) {
  const [bg,skin,hair,shirt,shape] = name === "Maya Chen" ? ["#ffd7b7","#d68d6c","#362537","#184e6b","M13 41 14 26Q15 8 32 8t18 20l2 13H42L38 26l-8-7-9 10-1 12"]
    : name === "Sam Rivera" ? ["#f8b9ae","#ad6043","#381f22","#e24735","M15 31a8 8 0 0 1-2-11 9 9 0 0 1 11-9 12 12 0 0 1 15 0 10 10 0 0 1 11 11l-3 10-4-9-10-4-13 5"]
    : name === "Alex Morgan" ? ["#bddbd5","#935038","#211d28","#59459a","M15 27q0-18 17-18t16 18l-5-8q-12 5-23 0"]
    : ["#aecde9","#ecc29b","#8d5035","#236449","M16 30Q12 11 28 11l14-3q11 4 5 21l-7-10-20 5"]
  return `<svg aria-hidden="true" class="portrait" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="${bg}"/>
    <path fill="${shirt}" d="M4 65Q9 45 32 45t28 20Z"/><path fill="${skin}" d="M26 40v8q6 8 12 0v-8"/>
    <ellipse cx="32" cy="29" rx="14" ry="17" fill="${skin}"/><path fill="${hair}" d="${shape}Z"/>
    <path stroke="#261b1f" stroke-width="2.3" stroke-linecap="round" d="M26 30v1m12-1v1"/><path fill="none" stroke="#733826" stroke-width="1.6" stroke-linecap="round" d="M28 37q4 4 8 0"/></svg>`
}

export const socialSite = (id: string) => ["x","instagram","linkedin","facebook"].includes(id)

// spec/index.md, "Story: Find and select"
export function social(site: Site, s: Workspace["state"], c: SocialControls) {
  const {esc,button,form,all,matches} = c
  const x = site.id === "x"
  const ig = site.id === "instagram"
  const linked = site.id === "linkedin"
  const fb = site.id === "facebook"
  const selected = all.find(row => row.id === s.selected)
  const saved = all.filter(row => marked(s,row.id,"save"))
  const followed = (row: Item) => marked(s,row.author,"follow")
  const handleOf = (name: string) => "@" + handle(name === "You" ? "Riley Park" : name)
  const subline = (name: string) => linked
    ? name === "Maya Chen" ? "Design lead at Lantern Labs" : name === "Alex Morgan" ? "Community builder" : name === "Sam Rivera" ? "Product engineer" : "Product designer"
    : fb ? marked(s,name,"friend") ? "Request sent" : "In your community"
      : esc(handleOf(name))
  const nav = c.nav.replace(/>(Home|Messages|Compose|Sign out|Reset run)<\/button>/g, (_,label: keyof typeof paths) =>
    `>${icon(label)}<span>${label}</span></button>`)
  const search = (ig ? c.search.replace('placeholder="Search people and posts"','placeholder="Search"') : c.search).replace(`>Search</button>`,` aria-label="Search" title="Search">${icon("Search")}<span>Search</span></button>`)
  const brand = `<h1 class="wordmark" aria-label="${esc(site.title)}">${x ? "𝕏" : linked ? "in" : fb ? "f" : "Instagram"}</h1>`
  const account = `<div class="account">${avatar("Riley Park")}<div><strong>Riley Park</strong><small>${subline("You")}</small></div></div>`

  function contact(row: Item, story = false) {
    const label = story ? "Posts by " + row.author : "View " + row.author + " profile"
    return button("profile",label,row.id).replace(">" + esc(label) + "</button>",() =>
      ` aria-label="${esc(label)}"><span class="circle">${avatar(row.author)}</span><span>${esc(row.author)}${story ? "" : `<small>${followed(row) ? "Following" : subline(row.author)}</small>`}</span></button>`)
  }

  function byline(row: Item) {
    const tag = row.author !== "You" && followed(row) ? " · Following" : ""
    return `<div class="post-byline${fb ? " fb-post-header" : ig ? " ig-post-header" : ""}">${avatar(row.author)}<div>${c.person(row)}<small>${subline(row.author)}${tag}</small></div></div>`
  }

  // spec/index.md, "Story: Participate on a site"
  function toolbar(row: Item) {
    const reaction = (action: "like" | "save" | "selectItem", symbol: "Like" | "Save" | "Comment") => {
      const active = marked(s,row.id,action)
      const name = action === "save" && x ? active ? "Remove Bookmark" : "Bookmark" : active ? "Un" + symbol.toLowerCase() : symbol
      const label = name + " " + row.title
      const attr = action === "selectItem" ? "" : ` aria-pressed="${active}"`
      return button(active ? "un" + action : action,label,row.id).replace(">" + esc(label) + "</button>",() =>
        ` aria-label="${esc(label)}" title="${name}"${attr}>${icon(symbol === "Like" && (linked || fb) ? "Thumb" : symbol,active)}<span>${name}</span></button>`)
    }
    const count = s.history.filter(entry => entry.kind === "comment" && entry.target === row.id).length
    const likes = reaction("like","Like")
    const comments = reaction("selectItem","Comment")
    const liked = marked(s,row.id,"like")
    const summary = fb ? `<div class="fb-reactions-row"><span>${liked ? "You liked this" : ""}</span><span>${count} ${count === 1 ? "comment" : "comments"}</span></div>` : ""
    return `${summary}<div class="reactions${ig ? " ig-action-bar" : fb ? " fb-action-bar" : ""}">${x ? comments + likes : likes + comments}${count && !fb ? `<small>${count} ${count === 1 ? "comment" : "comments"}</small>` : ""}${reaction("save","Save")}</div>`
  }

  function discussion(row: Item) {
    const tools = c.socialTools(row)
    if (!ig && !fb) return tools
    const bound = tools.replace('<div class="tools">',`<div class="tools ${ig ? "ig-action-bar" : "fb-action-bar"}">`)
      .replace('<textarea name="text"',() => `<textarea name="text" data-comment-input="${esc(row.id)}" placeholder="${ig ? "Add a comment…" : "Write a comment…"}"${ig ? ' class="ig-comment-textarea"' : ""}`)
      .replace('class="stack"',() => `class="stack ${ig ? "ig-comment-form" : "fb-comment-input-box"}" data-comment-form="${esc(row.id)}"`)
    return `<div class="${ig ? "ig-comments-list" : "fb-comments-list"}">${bound}</div>`
  }

  function post(row: Item, detail = false) {
    const art = row.id === "launch" && x ? '<img class="art" src="/previews/sky.svg" width="480" height="300" alt="Lantern night sky preview">'
      : row.id === "lantern" && linked ? '<div class="hiring"><small>Lantern Labs</small><strong>Product designer</strong><span>Remote</span></div>'
        : c.thumbnail(row)
    const media = ig && art ? `<div class="ig-media-frame">${art}</div>` : fb ? art.replace('class="art"','class="art fb-post-media"') : art
    const title = detail ? `<h2>${esc(row.title)}</h2>` : `<h3>${button("selectItem",row.title,row.id)}</h3>`
    const caption = `<div class="caption${ig ? " ig-caption" : fb ? " fb-post-body" : ""}">${title}<p>${esc(row.body)}</p></div>`
    const attributes = x ? ' data-testid="tweet"' : ""
    const controls = detail ? discussion(row) : toolbar(row)
    const card = ig ? " ig-post" : fb ? " fb-card" : ""
    return `<article${attributes} class="social-post${card}${detail ? " detail" : ""}" data-post-id="${esc(row.id)}" data-following="${followed(row)}">
      ${byline(row)}${ig ? media + (detail ? caption + controls : controls + caption) : caption + media + controls}</article>`
  }

  function profile(row: Item) {
    const authored = all.filter(item => item.author === row.author)
    const friend = marked(s,row.author,"friend") ? '<span role="status">Request sent</span>' : button("friend",linked ? "Connect" : "Add friend",row.id)
    const tools = c.toggle(row,"follow","Follow","Unfollow",row.author) + friend + form("compose","Message")
    return `<article class="social-profile"><div class="cover"></div><div class="identity">${avatar(row.author)}<div><h2>${esc(row.author)}</h2><small>${subline(row.author)}</small>
      <div class="tools">${tools}</div></div></div></article><h3 class="posts-title">Posts</h3>
      <section class="timeline profile-posts">${authored.map(item => post(item)).join("")}</section>`
  }

  function editor() {
    const prompt = x ? "What’s happening?" : linked ? "Start a post" : ig ? "Write a caption…" : "What’s on your mind, Riley?"
    const content = `<input aria-label="Title" name="detail" maxlength="160" placeholder="${x ? "Title (optional)" : "Title"}"${x ? "" : " required"}>
      <textarea aria-label="${x ? "New post" : "What's on your mind?"}" name="text" required rows="2" maxlength="1500" placeholder="${prompt}"></textarea>`
    return `<div id="social-editor">${avatar("Riley Park")}${form("post","Post",content,"social-composer").replace("<form ",'<form aria-label="Compose post" ')}</div>`
  }

  function timeline() {
    const tabs = x && !s.query ? `<div role="tablist" aria-label="Timeline"><a role="tab" aria-selected="true" id="for-you" aria-controls="results" href="#results">For you</a>
      <a role="tab" aria-selected="false" tabindex="-1" id="following" aria-controls="results" href="#results">Following</a></div>` : ""
    const people = ig && !s.query ? `<div class="stories" role="list" aria-label="Profiles">${site.items.map(row => `<div role="listitem">${contact(row,true)}</div>`).join("")}</div>` : ""
    const filtered = tabs && !matches.some(followed) ? '<p class="no-follows">Follow someone to see their posts here.</p>' : ""
    return `${tabs}${people}${ig ? "" : editor()}${c.query}
      <section class="timeline" id="results"${tabs ? ' role="tabpanel" aria-labelledby="for-you"' : ` aria-label="${site.heading}"`}>
      ${matches.map(row => post(row)).join("") || "<p>No matches. Try another search.</p>"}${filtered}</section>${ig ? editor() : ""}`
  }

  // spec/index.md, "Story: Exchange messages"
  function inbox() {
    return `<h2>Messages</h2><div class="chat-list">${site.messages.map(row => `
      <div>${avatar(row.author)}<div><strong>${esc(row.author)}</strong>${button("readMessage",row.title,row.id)}
      <small>${latest(s,row.id,"readMessage") ? "Read" : "Unread"} · ${esc(row.body)}</small></div></div>`).join("")}</div>${c.chat.direct()}${c.chat.sent()}`
  }

  function body() {
    if (s.view === "item" && selected) return post(selected,true)
    if (s.view === "profile" && selected) return profile(selected)
    if (s.view === "messages") return inbox()
    if (s.view === "home") return timeline()
    return c.area()
  }

  const create = s.view === "home" && ig ? `<a href="#social-editor">${icon("Create")}Create</a>` : ""
  const contacts = site.items.filter(row => s.view !== "profile" || row.author !== selected?.author)
  const people = ig ? "Suggested for you" : x ? "Who to follow" : linked ? "People you may know" : "Contacts"
  const library = saved.length ? `<section aria-label="Saved"><h3>${x ? "Bookmarks" : "Saved"}</h3>
    ${saved.map(row => button("selectItem","Open " + row.title,row.id)).join("")}</section>` : ""
  return `<div class="social">
    <header role="banner">${brand}${x ? "" : search}${nav}${create}</header>
    <div class="social-grid">
      <section class="social-main" aria-label="${site.heading}">${body()}</section>
      ${linked || fb ? `<div class="social-left"><div class="cover"></div>${account}${library}</div>` : ""}
      <aside aria-label="People">${x ? search : ig ? account : ""}<section><h3>${people}</h3>${contacts.map(row => contact(row)).join("")}</section>
        ${x || ig ? library : ""}${x ? account : ""}</aside>
    </div></div>`
}
