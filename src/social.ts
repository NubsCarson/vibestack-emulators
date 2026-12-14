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

  function publicProfile(row: Item) {
    const name = esc(row.author)
    const role = row.author === "Maya Chen" ? "Design lead" : row.author === "Sam Rivera" ? "Product engineer" : "Community builder"
    const contactRows = site.items.filter(item => item.author !== row.author)
    const authored = all.filter(item => item.author === row.author)
    const postList = authored.map(item => post(item)).join("")
    const friend = marked(s,row.author,"friend") ? '<span role="status">Request sent</span>' : button("friend",linked ? "Connect" : "Add friend",row.id)
    const follow = c.toggle(row,"follow","Follow","Unfollow",row.author)
    const message = form("compose","Message")
    const portrait = (author: string) => "data:image/svg+xml;base64," + Buffer.from(avatar(author)
      .replace("<svg ",'<svg xmlns="http://www.w3.org/2000/svg" ')).toString("base64")
    const followers = (row.author === "Maya Chen" ? 384 : row.author === "Sam Rivera" ? 182 : 276) + Number(followed(row))
    const links = contactRows.map(item => contact(item)).join("")
    const menuLabel = fb ? "Profile settings see more options" : linked ? "Open menu" : "Options"
    const ellipsis = `<svg class="x1lliihq x1n2onr6 x5n08af" role="img" aria-label="Options" viewBox="0 0 32 32" fill="currentColor"><circle cx="8" cy="16" r="2"/><circle cx="16" cy="16" r="2"/><circle cx="24" cy="16" r="2"/></svg>`
    const more = `<div class="profile-menu"><${linked ? 'button type="button" class="ellipsis-menu__trigger collapsible-dropdown__button"' : 'div role="button"'} aria-label="${menuLabel}" aria-expanded="false" aria-controls="profile-options" tabindex="0">${ellipsis}</${linked ? "button" : "div"}>
      <div id="profile-options" hidden>${button("selectItem","Open latest post",row.id)}${form("messages","Go to inbox")}</div></div>`
    const shell = (content: string) => `<div class="social viewing-profile"><header role="banner">${brand}${search}${nav}</header>${content}</div>`
    const tabs = (labels: string[]) => labels.map((label,i) =>
      `<a role="tab" id="tab-${i}" href="#panel-${i}" aria-selected="${!i}" tabindex="${i ? "-1" : "0"}" aria-controls="panel-${i}">${label}</a>`).join("")
    const panel = (i: number, html: string) => `<div id="panel-${i}" role="tabpanel" aria-labelledby="tab-${i}"${i ? " hidden" : ""}>${html}</div>`
    const dialog = `<dialog aria-label="Photo viewer"><button type="button" aria-label="Close">×</button><img alt=""><p></p></dialog>`
    if (fb) {
      const cover = row.id === "club" ? "garden" : row.id === "movie" ? "moon" : "sunrise"
      const gallery = [cover,row.id,"sky"].map((id,i) => `<a href="#photo" data-photo role="link" tabindex="0"><img src="/previews/${id}.svg" alt="${["Cover photo",esc(row.title),"Night sky"][i]}"></a>`).join("")
      return shell(`<div class="fb-profile">
        <div class="fb-intro"><a href="#photo" role="link" tabindex="0" aria-label="View profile cover photo" data-photo><img src="/previews/${cover}.svg" alt="Cover photo"></a>
          <div class="fb-id x1jx94hy x1c9tyrk xeusxvb x1pahc9y x1ertn4p x1iorvi4 x11lfxj5 xjkvuk6 x135b78x x1n2onr6"><a href="#photo" role="link" tabindex="0" aria-label="${name}" data-photo><img src="${portrait(row.author)}" alt="${name}"></a>
          <div><h1 class="html-h1 xdj266r x14z9mp xat24cr x1lziwak">${name}</h1><p><strong>${followers}</strong> followers · <strong>78</strong> following</p>
          <div class="profile-actions">${friend}${message}${follow}</div></div></div>
          <div class="fb-sections"><div class="x1itg65n x6ikm8r x10wlt62 x1n2onr6 xh8yej3 x1ja2u2z x1a2a7pz" role="tablist" aria-label="Profile"><div class="x1ey2m1c x9f619 xtijo5x x1o0tod x10l6tqk x13vifvy"><div class="x1n2onr6 x16dsc37 x192njpj x1x4j4od xyhpeqk x2lwn1j x6ikm8r x10wlt62 x3nfvp2"></div>${tabs(["Posts","About","Photos"])}</div></div>${more}</div></div>
        ${panel(0,`<div class="fb-feed"><div><section><h2 class="html-h2 xdj266r x14z9mp xat24cr x1lziwak">Intro</h2><p>Community events and favorite places around the bay.</p>
          <ul><li><strong>Profile</strong> · ${role}</li><li>Lives in Harbor City</li></ul></section>
          <section><h2>Photos</h2><div class="fb-album">${gallery}</div></section></div><div class="x1a2a7pz" role="article">${postList}</div></div>`)}
        ${panel(1,`<section><h2>About ${name}</h2><p>${role} at Lantern Labs · Harbor City</p><h3>Friends</h3>${links}</section>`)}
        ${panel(2,`<section><h2>Photos</h2><div class="fb-album">${gallery}</div></section>`)}${dialog}</div>`)
    }
    if (ig) {
      const highlights = [[row.id, "Recent"],["solar","Orbit"],["garden","Garden"],["prints","Prints"],["sky","Sky"],["picnic","Weekends"],["moon","Night"],["club","Flowers"],["movie","Films"]]
      const icons = ["M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18","M3 6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zM3 9h18M8 3l4 6m3-6 4 6M10 12l5 3-5 3Z","M3 5h6l3-3 3 3h6v16H3zM6 21a6 5 0 0 1 12 0m-6-7a3 3 0 1 0-.1 0Z"]
      const glyphs = ["Posts","Reels","Tagged"].map((label,i) => `<a href="#panel-${i}" id="tab-${i}" role="link" tabindex="0" aria-controls="panel-${i}" aria-current="${!i}" aria-label="${label}">
        <svg class="x1lliihq x1n2onr6 ${i ? "x1cp0k07" : "xyb1xck"}" role="img" aria-label="${label}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none"><path d="${icons[i]}"/></svg></a>`).join("")
      const gallery = [row.id,"sky","garden","moon","prints","club"].map((id,i) => {
        const label = i ? "Photo " + (i + 1) : esc(row.title)
        return `<a role="link" tabindex="0" aria-label="${label}" href="${i ? "#photo" : "#latest-post"}"${i ? " data-photo" : ""}><div class="_aagu"><div class="_aagv"><img class="x5yr21d xu96u03 x10l6tqk x13vifvy x87ps6o xh8yej3" src="/previews/${id}.svg" alt="${label}"></div></div></a>`
      }).join("")
      return shell(`<div class="ig-profile"><header class="xrvj5dj xl463y0 x1ec4g5p xdj266r xwy3nlu xh8yej3">
        <section class="ig-portrait"><a href="#photo" data-photo role="link" tabindex="0"><img class="xpdipgo x972fbf x10w94by x1qhh985 x14e42zd xk390pu x5yr21d xdj266r x14z9mp xat24cr x1lziwak xl1xv1r xexx8yu xyri2b x18d9i69 x1c1uobl x11njtxf xh8yej3" src="${portrait(row.author)}" alt="${name}"></a></section>
        <section class="x1xdureb x1agbcgv xieb3on x1lhsz42 xr1yuqi x6ikm8r x10wlt62 x1jfgfrl"><h2>${esc(handle(row.author))}</h2>${more}</section>
        <ul class="x78zum5 x1q0g3np xieb3on"><li><strong>${followers}</strong> followers</li><li><strong>78</strong> following</li></ul>
        <section class="ig-bio"><strong>${name}</strong><p>${esc(row.body)}</p><div class="profile-actions">${follow}${message}</div></section>
        <section class="ig-highlights"><div role="menu" aria-label="Story highlights"><ul>${highlights.map(([id,label]) =>
          `<li role="none"><a href="#photo" data-photo role="link" tabindex="0" aria-label="View ${label} highlight"><img class="xz74otr x15mokao x1ga7v0g x16uus16 xbiv7yw" src="/previews/${id}.svg" alt="${label}">${label}</a></li>`).join("")}</ul>
          <button type="button" aria-label="Previous" tabindex="-1" hidden>‹</button><button class="_a9_u _afxw _al46 _aahj _al47" type="button" aria-label="Next" tabindex="-1">›</button></div></section>
        </header><div class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x78zum5 x124el2t x1q0q8m5 x1co6499 x17zd0t2 xl56j7k" role="tablist" aria-label="Profile">${glyphs}</div>
        ${panel(0,`<div class="ig-album">${gallery}</div><section id="latest-post">${postList}</section>`)}
        ${panel(1,"<p>No reels yet.</p>")}${panel(2,"<p>No tagged posts yet.</p>")}${dialog}</div>`)
    }
    const sections = ["Overview","Jobs","Life"].map((label,i) => `<li class="tab flex"><a class="tab__link tab-md hover:no-underline" href="#panel-${i}" id="tab-${i}" aria-controls="panel-${i}" aria-current="${!i}">${label}</a></li>`).join("")
    const side = (title: string,items: Item[]) => `<section class="aside-section-container mb-4"><h2 class="aside-section-container__title section-title">${title}</h2><ul class="show-more-less__list">${items.map(item =>
      `<li><img class="inline-block relative hue-web-entity__image w-6 h-6 lazy-loaded" alt="" src="${portrait(item.author)}"><div>${button("profile",item.author,item.id)}
        <p class="base-aside-card__subtitle font-sans">${subline(item.author)}</p><p class="base-aside-card__second-subtitle font-sans">Harbor City</p></div></li>`).join("")}</ul></section>`
    const job = site.items.find(item => item.id === "lantern")
    return shell(`<div class="ln-profile"><section class="core-rail mx-auto"><section class="top-card-layout container-lined overflow-hidden">
      <div class="cover-img__image-frame relative w-full overflow-hidden"><div class="cover-img__image-position absolute"><img src="/previews/sky.svg" class="cover-img__image relative w-full h-full object-cover" alt="Night sky"></div></div>
      <div class="top-card-layout__card relative p-2"><div class="top-card-layout__entity-image-container flex"><img src="${portrait(row.author)}" alt="${name}"></div>${more}
      <h1 class="top-card-layout__title font-sans">${name}</h1><h2 class="top-card-layout__headline break-words font-sans">${role} at Lantern Labs</h2>
      <h3 class="top-card-layout__first-subline font-sans">Harbor City · ${followers} followers</h3>
      <h4 class="top-card-layout__second-subline font-sans">${esc(row.body)}</h4>
      <div class="top-card-layout__cta-container flex flex-wrap profile-actions"><a class="top-card-layout__cta mt-2 ml-1.5 h-auto" href="#panel-1">See jobs</a>${follow}${friend}${message}</div></div>
      </section><div class="ln-sections"><nav aria-label="Secondary" data-test-id="nav-tabs" class="tabs mt-3 babybear:mt-0.5"><ul class="tabs__list">${sections}</ul></nav>
      ${panel(0,`<section class="core-section-container core-section-container--with-border" data-test-id="about-us"><h2 class="core-section-container__title section-title">About us</h2>
        <p>Our team at Lantern Labs builds accessible tools for exploring the night sky. We work across time zones and share new research, events and open roles here.</p></section>${postList}`)}
      ${panel(1,job ? post(job) : "No current openings.")}
      ${panel(2,`<h2>Life at Lantern Labs</h2><p>Weekly coffee meetups and design reviews bring our remote team together.</p>${links}`)}</div></section>
      <section class="right-rail">${side("Affiliated pages",contactRows.slice(0,1))}${side("Similar pages",contactRows.slice(1))}</section></div>`)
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

  if (!x && s.view === "profile" && selected && site.items.some(item => item.id === selected.id)) return publicProfile(selected)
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
