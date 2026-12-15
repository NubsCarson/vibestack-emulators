import { headlines, type Item, type Site } from "./catalog.ts"
import { icon, iconize, tip, withIcon, type IconName } from "./ui.ts"
import { instagram, linkedinHeader } from "./marks.ts"
import { authorHandle, handle, jobOf, jobs, marked, slug, type Workspace } from "./workspace.ts"
import { shows } from "../gen/index.ts"
import { jobList, jobsNav, jobsPage, logo } from "./jobs.ts"

type SocialControls = {
  esc(value: string): string
  button(action: string, label: string, item: string): string
  form(action: string, label: string, fields?: string, style?: string): string
  toggle(row: Item, kind: string, label: string, undo: string, target?: string): string
  thumbnail(row: Item): string
  person(row: Item): string
  area(): string
  hidden(name: string, value: string): string
  all: Item[], matches: Item[], query: string, search: string, nav: string, sub: string, run: string
}

export function avatar(name: string) {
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
  const xProfile = x && s.view === "profile" && site.items.some(row => row.id === s.selected)
  const saved = all.filter(row => marked(s,row.id,"save"))
  const followed = (row: Item) => marked(s,row.author,"follow")
  const handleOf = (name: string) => "@" + authorHandle(name)
  const subline = (name: string) => linked ? headlines[name === "You" ? "Riley Park" : name] ?? "" : fb ? "" : esc(handleOf(name))
  const small = (text: string) => text ? `<small>${text}</small>` : ""
  const iconic = (control: string, label: string, name: IconName, extra = "", filled = false, text = "") =>
    control.replace(">" + esc(label) + "</button>",() =>
      `${/<button[^>]*aria-label=/.test(control) ? ` title="${esc(label)}"` : tip(label)}${extra}>${icon(name,filled)}${text}</button>`)
  const requested = `<span role="status" class="requested">${icon("check")}Request sent</span>`
  const writable = site.actions.includes("post")
  const nav = x ? c.nav
    .replace('<nav aria-label="Workspace">','<nav aria-label="Primary" role="navigation">')
    .replace("<form ",`<a role="link" aria-label="Home" data-testid="AppTabBar_Home_Link" class="css-g5y9jx r-6koalj r-eqz5dr r-16y2uox r-1habvwh r-cnw61z r-13qz1uu r-1ny4l3l r-1loqt21" href="#x-home" data-submit="x-home" data-story='spec/index.md, "Story: Find and select"' data-quint="search" data-action="search">${icon("home")}<span>Home</span></a><form hidden id="x-home" `)
    : linked ? c.nav.replace("</form>",() => "</form>" + jobsNav(c)) : c.nav
  const create = !ig ? "" : s.view === "home" ? `<a href="#social-editor"${tip("Create")}>${icon("plus")}<span>Create</span></a>`
    : iconic(form("search","Create",'<input type="hidden" name="q" value="">'),"Create","plus","",false,"<span>Create</span>")
  const search = iconize(ig ? c.search.replace('placeholder="Search people and posts"','placeholder="Search"') : c.search,"Search","search")
  const brand = `<h1 class="wordmark" aria-label="${esc(site.title)}">${x ? '<img src="/marks/x.svg" alt="X" width="30" height="31">' : linked ? "in" : fb ? '<img src="/marks/facebook.ico" alt="Facebook" width="40" height="40">' : "Instagram"}</h1>`
  const account = `<div class="account">${avatar("Riley Park")}<div><strong>Riley Park</strong>${small(subline("You"))}</div></div>`

  function contact(row: Item, story = false) {
    const label = story ? "Posts by " + row.author : "View " + row.author + " profile"
    const state = followed(row) ? icon("check") + "Following" : subline(row.author)
    return button("profile",label,row.id).replace(">" + esc(label) + "</button>",() =>
      `${tip(label)}><span class="circle">${avatar(row.author)}</span><span>${esc(row.author)}${story ? "" : small(state)}</span></button>`)
  }

  const itemClass = "css-g5y9jx r-1777fci r-bt1l66 r-bztko3 r-lrvibr r-1loqt21 r-1ny4l3l"
  const postPath = (row:Item) => `${site.path}${authorHandle(row.author)}/status/${row.id}?run=${c.run}`
  const share = (label:string,path:string) => `<button type="button" class="${itemClass}" role="button" aria-label="Share ${label}" title="Share ${label}" aria-haspopup="dialog" aria-controls="social-link" data-local-address="${esc(path)}">${icon("upload")}</button>`
  const shareDialog = `<dialog id="social-link" aria-labelledby="social-link-title">
    <div><h2 id="social-link-title">Share link</h2><button type="button" aria-label="Close">${icon("close")}</button></div>
    <p id="social-link-help">Copy the selected link to open this local run in another browser.</p>
    <input type="url" aria-label="Local link" aria-describedby="social-link-help" readonly>
    <button type="button" data-select-link>Select link</button>
  </dialog>`
  function menu(identity:string,trigger:string,label:string,items:string) {
    if (!items) return ""
    const choice = items.replaceAll(/<button\b([^>]*)>/g,(_,attributes:string) =>
      `<button role="menuitem"${attributes.replace(' role="button"',"")}>`)
    return `<div class="x-menu"><button type="button" class="${trigger === "userActions" ? "css-g5y9jx r-sdzlij r-1phboty r-rs99b7 r-lrvibr r-6gpygo r-1wron08 r-2yi16 r-1qi8awa r-1loqt21 r-o7ynqc r-6416eg r-1ny4l3l" : itemClass}" role="button" data-testid="${trigger}" aria-label="${label}" aria-haspopup="menu" aria-expanded="false" aria-controls="${identity}">${icon(trigger === "retweet" ? "repost" : "more")}</button>
      <div id="${identity}" role="menu" aria-label="${label}" hidden>${choice}</div></div>`
  }
  function byline(row: Item, detail: boolean) {
    if (x) {
      const name = row.author === "You" ? "Riley Park" : row.author
      const actions = button("selectItem","View post",row.id) + (row.author === "You" ? "" : button("profile","View profile",row.id))
      const address = postPath(row)
      const link = `<a role="link" href="${esc(address)}" data-story='spec/index.md, "Story: Find and select"' data-quint="selectItem"${tip("Post link")}>${icon("link")}</a>`
      if (xProfile) return `<div><div class="post-byline">
        <div><div><div data-testid="User-Name" class="css-g5y9jx r-1wbh5a2 r-dnmrzs r-1ny4l3l r-1awozwy r-18u37iz">${c.person(row)} <small>${subline(name)}</small>${link}</div></div></div>
        <div><div><div><div>${menu("more-" + row.id,"caret","More",actions)}</div></div></div></div>
      </div></div>`
      return `<div class="post-byline"><div data-testid="UserAvatar-Container-${esc(handle(name))}">${avatar(name)}</div>
        <div data-testid="User-Name">${c.person(row)} <small>${subline(name)}</small>${link}</div>${menu("more-" + row.id,"caret","More",actions)}</div>`
    }
    const audience = fb ? `<span class="audience" role="img"${tip("Public")}>${icon("globe")}</span>` : subline(row.author)
    const tag = row.author !== "You" && followed(row) ? `<span class="following" role="img"${tip("Following")}>${icon("check")}</span>` : ""
    return `<div class="post-byline${fb ? " fb-post-header" : ig ? " ig-post-header" : ""}">${avatar(row.author)}<div>${row.author === "You" ? `<strong>${c.person(row)}</strong>` : c.person(row)}<small>${audience}${tag}</small></div>${fb && !detail ? reaction(row,"save") : ""}</div>`
  }

  const fbHover = '<div role="none" data-visualcompletion="ignore" class="x1ey2m1c xtijo5x x1o0tod xg01cxk x47corl x10l6tqk x13vifvy x1ebt8du x19991ni x1dhq9h x1fmog5m xu25z0z x140muxe xo1y3bh"></div>'
  const fbText = "x193iq5w xeuugli x13faqbe x1vvkbs xlh3980 xvmahel x1n0sxbx x1lliihq x1s928wv xhkezso x1gmr53x x1cpjm7i x1fgarty x1943h6x x4zkp8e x3x7a5m x6prxxf xvq8zen x1s688f"

  // spec/index.md, "Story: Participate on a site"
  function reaction(row: Item, action: "like" | "save" | "selectItem", detail = false) {
    const active = action !== "selectItem" && marked(s,row.id,action)
    const name = action === "selectItem" ? "Comment" : action === "save" ? x ? active ? "Remove Bookmark" : "Bookmark" : active ? "Unsave" : "Save" : active ? "Unlike" : "Like"
    const label = x ? action === "selectItem" ? "Reply" : name : detail ? name : name + " " + row.title
    const symbol: IconName = action === "selectItem" ? "comment" : action === "save" ? "bookmark" : linked || fb ? "like" : "heart"
    const count = s.history.filter(entry => entry.kind === "comment" && entry.target === row.id).length
    const tally = action === "selectItem" && count ? `<b>${count}</b>` : ""
    const pressed = action === "selectItem" ? "" : ` aria-pressed="${active}"`
    const submit = button(active ? "un" + action : action,label,row.id)
    if (fb && !detail && action !== "save" && submit) {
      const key = "fb-" + action + "-" + esc(row.id)
      const body = `<div class="x9f619 x1ja2u2z x78zum5 x1n2onr6 x1r8uery x1iyjqo2 xs83m0k xeuugli xl56j7k x6s0dn4 xozqiw3 x1q0g3np xpdmqnj x1g0dm76 x18d9i69 xexx8yu x1lxpwgx x165d6jo x4cne27 xifccgj xn3w4p2 xuxw1ft"><div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x2lah0s x193iq5w xeuugli x11lfxj5 x135b78x x10b6aqq x1yrsyyn">
        <i data-visualcompletion="css-img" class="x15mokao x1ga7v0g x16uus16 xbiv7yw x1b0d499 x1d69dk1">${icon(symbol,active)}</i></div>
        <div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x2lah0s x193iq5w xeuugli x11lfxj5 x135b78x x10b6aqq x1yrsyyn"><span class="${fbText} xi81zsa" dir="auto">${name}</span>${tally}</div></div>`
      const start = submit.indexOf('<button type="submit"')
      const end = submit.indexOf(">",start)
      const binding = submit.slice(start + '<button type="submit"'.length,end)
      const fields = submit.slice(0,start).replace("<form ",() => `<form hidden id="${key}" `)
      return `<div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x193iq5w xeuugli x1r8uery x1iyjqo2 xs83m0k x14vy60q xyiysdx x10b6aqq x1yrsyyn">
        <div role="button" tabindex="0" title="${esc(label)}" aria-label="${name}" data-submit="${key}"${binding}${pressed}>${body}${fbHover}</div>${fields}</form></div>`
    }
    const control = iconic(submit,label,symbol,pressed,active,`<span>${name}</span>${tally}`)
    const result = x && action === "selectItem" ? control.replace('<button type="submit"',`<button type="button" data-submit="" class="${itemClass}" role="button" data-testid="reply"`) : control
    if (!xProfile || !result) return result
    const key = "x-" + action + "-" + esc(row.id)
    const start = result.indexOf("<button ")
    const field = result.slice(0,start).replace("<form ",() => `<form hidden id="${key}" `)
    const trigger = result.slice(start,result.lastIndexOf("</form>")).replace('data-submit=""',() => `data-submit="${key}"`)
    return `<div>${trigger}${field}</form></div>`
  }

  function toolbar(row: Item, detail = false) {
    const like = reaction(row,"like",detail)
    const comment = detail ? "" : reaction(row,"selectItem")
    if (fb && !detail) {
      let summary = ""
      if (s.view === "profile") {
        const count = s.history.filter(entry => entry.kind === "comment" && entry.target === row.id).length
        summary = `<div class="x1n2onr6">
          <div class="x6s0dn4 xi81zsa x78zum5 x6prxxf x13a6bvl xvq8zen xdj266r xat24cr x1c1uobl xyri2b x1diwwjn xbmvrgn x1y1aw1k x18d9i69">
            <span>${marked(s,row.id,"like") ? icon("like",true) + "You like this" : "0 likes"}</span>
            ${button("selectItem",count + (count === 1 ? " comment" : " comments"),row.id)}
          </div></div>`
      }
      return `<div class="fb-action-bar">${summary}<div class="x78zum5 xdj266r x1ys307a xat24cr xyqm7xq x21xpn4 x1iorvi4 xyri2b xjkvuk6 x1c1uobl"><div class="x9f619 x1ja2u2z x78zum5 x1n2onr6 x1r8uery x1iyjqo2 xs83m0k xeuugli x1qughib x1qjc9v5 xozqiw3 x1q0g3np xyri2b x1c1uobl x18d9i69 xexx8yu x11lt19s xe9ewy2 x4cne27 xifccgj">${like}${comment}</div></div></div>`
    }
    const save = reaction(row,"save",detail)
    if (x) {
      const reference = `${handleOf(row.author)}: ${row.body}`.slice(0,1500)
      const fields = `<input type="hidden" name="text" value="${esc(reference)}"><input type="hidden" name="detail" value="Reposted ${esc(handleOf(row.author))}">`
      const repost = row.author === "You" ? "" : menu("retweet-" + row.id,"retweet","Repost",form("post","Repost",fields))
      const send = share("post",postPath(row))
      return `<div class="reactions" role="group">${comment}${repost}${like}${xProfile ? send + save : save + send}</div>`
    }
    return `<div class="reactions${ig ? " ig-action-bar" : fb ? " fb-action-bar" : ""}">${x ? comment + like : like + comment}${save}</div>`
  }

  function discussion(row: Item) {
    const comments = s.history.filter(entry => entry.kind === "comment" && entry.target === row.id)
    const list = comments.map(entry => `<div class="comment">${avatar("Riley Park")}<p><strong>Riley Park</strong>${esc(entry.text)}</p></div>`).join("")
    const prompt = ig ? "Add a comment…" : x ? "Post your reply" : "Write a comment…"
    const field = `<input type="hidden" name="item" value="${esc(row.id)}"><textarea name="text" aria-label="Add a comment" data-comment-input="${esc(row.id)}" placeholder="${prompt}" required maxlength="1500" rows="1"${ig ? ' class="ig-comment-textarea"' : ""}></textarea>`
    const style = "comment-form" + (ig ? " ig-comment-form" : fb ? " fb-comment-input-box" : "")
    const reply = iconic(form("comment","Comment",field,style),"Comment","send").replace("<form ",() => `<form data-comment-form="${esc(row.id)}" `)
    return `${toolbar(row,true)}<div class="comments${ig ? " ig-comments-list" : fb ? " fb-comments-list" : ""}">${list}${avatar("Riley Park")}${reply}</div>`
  }

  const skyVideo = `<video aria-label="Lantern sky animation" ${xProfile ? 'aria-describedby="sky-description"' : ""} src="/media/sky.webm" poster="/previews/sky.svg" playsinline muted controls preload="none"></video>`
  function post(row: Item, detail = false) {
    const art = row.id === "launch" && x ? '<img class="art" src="/previews/sky.svg" width="480" height="300" alt="Lantern night sky preview">'
      : row.id === "lantern" && linked ? button("selectItem","Product designer","designer").replace(">Product designer</button>",() =>
        ' class="hiring"><small>Lantern Labs</small><strong>Product designer</strong><span>Remote</span></button>')
        : c.thumbnail(row)
    const media = x && row.id === "polaris" ? skyVideo : ig && art ? `<div class="ig-media-frame">${art}</div>` : fb ? art.replace('class="art"','class="art fb-post-media"') : art
    const title = detail ? `<h2>${esc(row.title)}</h2>` : `<h3>${button("selectItem",row.title,row.id)}</h3>`
    const caption = `<div${x ? ' data-testid="tweetText" dir="auto"' : ""} class="caption${ig ? " ig-caption" : fb ? " fb-post-body" : ""}">${title}<p>${esc(row.body)}</p></div>`
    const attributes = x ? ' role="article" tabindex="0" data-testid="tweet"' : ""
    const controls = detail ? discussion(row) : toolbar(row)
    if (fb && !detail && s.view === "profile") return `<div class="x1yztbdb x1n2onr6 xh8yej3 x1ja2u2z">
      <div class="x1n2onr6 x1ja2u2z">
      <div>
      <div>
      <div class="social-post fb-card x1a2a7pz" role="article" aria-labelledby="post-${esc(row.id)}" data-post-id="${esc(row.id)}" data-following="${followed(row)}"><div class="x78zum5 xdt5ytf">
      <div class="x9f619 x1n2onr6 x1ja2u2z">
      <div class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x78zum5 x1n2onr6 xh8yej3">
      <div class="x1n2onr6 x1ja2u2z x1jx94hy xw5cjc7 x1dmpuos x1vsv7so xau1kf4 x9f619 xh8yej3 x6ikm8r x10wlt62 xquyuld">
      <div><div class="sr-only" id="post-${esc(row.id)}">Public post by ${esc(row.author)} · ${esc(row.title)}</div>
      <div class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl">
      <div class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl">
      <div class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl">${byline(row,detail)}${caption}${media}
        <div>
      <div class="xabvvm4 xeyy32k x1ia1hqs x1a2w583 x6ikm8r x10wlt62">
      <div>
      <div>${controls}</div></div></div></div></div></div></div></div></div></div></div></div></div></div></div></div></div>`
    const card = ig ? " ig-post" : fb ? " fb-card" : ""
    const classes = x ? "css-g5y9jx r-18u37iz r-1udh08x r-1c4vpko r-1c7gwzm r-o7ynqc r-6416eg r-1ny4l3l r-1loqt21" : `social-post${card}${detail ? " detail" : ""}`
    if (xProfile) {
      const visual = row.id === "launch" ? `<div class="x-photo"><div><div><div><div><div><div><nav aria-label="Post media"><div><span class="sr-only">Photo</span>
          <div><div><div><div><div><div><a role="link" href="${esc(postPath(row))}" aria-label="View photo post" data-story='spec/index.md, "Story: Find and select"' data-quint="selectItem"><div>
            <div data-testid="tweetPhoto" class="css-g5y9jx r-1mlwlqe r-1udh08x r-417010 r-aqfbo4 r-n1ft60 r-gf0ln r-agouwx r-1p0dtai r-1d2f490 r-u8s1d r-zchlnj r-ipm5af">${art}</div>
          </div></a></div></div></div></div></div></div>
        </div></nav></div></div></div></div></div></div></div>` : row.id === "polaris" ? `
          <div class="x-clip"><div><div><div><div><div><div><div><div><div class="x-clip-backdrop" aria-hidden="true"><img src="/previews/sky.svg" alt=""></div><div><div><div data-testid="videoPlayer" class="css-g5y9jx r-1p0dtai r-1d2f490 r-u8s1d r-zchlnj r-ipm5af"><div><span class="sr-only" id="sky-description">Stars pass over a mountain in an animated night sky.</span><div>
            <div data-testid="videoComponent">${skyVideo}</div>
          </div></div></div></div></div></div></div></div></div></div></div></div></div></div>` : media
      const text = `<div class="caption"><div data-testid="tweetText" dir="auto" class="css-146c3p1 r-bcqeeo r-1ttztb7 r-qvutc0 r-37j5jr r-a023e6 r-rjixqe r-16dba41 r-bnwqim">${title}<p>${esc(row.body)}</p></div></div>`
      const pinned = row.id === "launch" ? `<div class="x-pinned">${icon("pin")}Pinned</div>` : `<div class="x-time"><time datetime="${row.id === "polaris" ? "2026-12-10" : "2026-12-12"}">${row.id === "polaris" ? "Dec 10" : "Dec 12"}</time></div>`
      return `<div data-testid="cellInnerDiv" class="css-g5y9jx"><div><div>
        <article${attributes} class="${classes}" data-post-id="${esc(row.id)}" data-following="${followed(row)}"><div><div>
          ${pinned}<div class="x-tweet-row"><div data-testid="UserAvatar-Container-${esc(handle(row.author))}">${avatar(row.author)}</div>
            <div class="x-tweet-body">${byline(row,detail)}${text}${visual}<div class="x-response"><div>${controls}</div></div></div>
          </div>
        </div></div></article>
      </div></div></div>`
    }
    return `<article${attributes} class="${classes}" data-post-id="${esc(row.id)}" data-following="${followed(row)}">
      ${byline(row,detail)}${ig ? media + (detail ? caption + controls : controls + caption) : caption + media + controls}</article>`
  }

  function profile(row: Item) {
    const authored = all.filter(item => item.author === row.author)
    if (x) {
      const username = handle(row.author)
      const screen = esc(handleOf(row.author))
      const following = followed(row)
      const identity = String(20000 + site.items.findIndex(item => item.author === row.author))
      const follow = c.toggle(row,"follow","Follow","Unfollow",row.author)
        .replace('<button type="submit"',`<button type="button" data-submit="" role="button" data-testid="${identity}-${following ? "unfollow" : "follow"}" aria-label="${following ? "Unfollow" : "Follow"} ${screen}"`)
      const message = iconic(form("compose","Message"),"Message","messages")
      const actions = menu("profile-actions","userActions","More",button("selectItem","Open latest post",row.id) + form("messages","Go to inbox"))
      const tabs = ["Posts","Replies","Reposts","Media"]
      const headers = tabs.map((title,i)=>`<div role="presentation"><a role="tab" id="tab-${i}" href="#panel-${i}" class="css-g5y9jx r-1awozwy r-6koalj r-eqz5dr r-16y2uox r-1h3ijdo r-17s6mgv r-s8bhmr r-3pj75a r-o7ynqc r-6416eg r-1ny4l3l r-1loqt21" aria-selected="${!i}" tabindex="${i ? "-1" : "0"}" aria-controls="panel-${i}"${i ? "" : ' aria-haspopup="menu" aria-expanded="false"'}>${title}</a></div>`)
      const recent = authored.map(item => post(item)).join("")
      const media = authored.filter(item => item.id === "launch" || item.id === "polaris").map(item => button("selectItem",item.title,item.id)
        .replace(">" + esc(item.title) + "</button>",() => `><img src="/previews/sky.svg" alt="${esc(item.title)}">${item.id === "polaris" ? icon("play") : ""}</button>`)).join("")
      const panes = [recent,"","",media].map((content,i)=>`<div id="panel-${i}" role="tabpanel" aria-labelledby="tab-${i}"${i ? " hidden" : ""}>${content || `<p class="empty">No ${tabs[i].toLowerCase()}</p>`}</div>`)
      const name = esc(row.author)
      const bio = row.author === "Maya Chen" ? "Building Lantern, a map of the night sky. Here for the stars." : row.author === "Alex Morgan" ? "Farmers markets, city walks and community gardens." : "Book club organizer. Send me your next read."
      const back = `<button type="button" role="button" class="css-g5y9jx r-sdzlij r-1phboty r-rs99b7 r-lrvibr r-2yi16 r-1qi8awa r-1loqt21 r-o7ynqc r-6416eg r-1ny4l3l" data-testid="app-bar-back" aria-label="Back" data-submit="x-back" data-story='spec/index.md, "Story: Find and select"' data-quint="search" data-action="search">${icon("back")}</button>`
      const previous = form("search","Back",c.hidden("q",s.query)).replace("<form ",'<form hidden id="x-back" ')
      return `<div class="x-profile">
        <div class="x-namebar"><div><div><div><div><div><div><div>${back}</div></div></div></div></div></div></div><div><h2>${name}</h2><small>${authored.length} ${authored.length === 1 ? "post" : "posts"}</small></div></div>
        ${previous}
        <div><div><div>
          <div><div class="cover"></div>
            <div class="x-bio">
              <div class="x-actions"><div data-testid="UserAvatar-Container-${esc(username)}">${avatar(row.author)}</div>${actions}${message}${follow}</div>
              <div data-testid="UserName" class="css-g5y9jx r-18u37iz r-1w6e6rj r-6gpygo r-14gqq1x"><strong>${name}</strong><small>${screen}</small></div>
              <div><div><div dir="auto" data-testid="UserDescription" class="css-146c3p1 r-bcqeeo r-1ttztb7 r-qvutc0 r-37j5jr r-a023e6 r-rjixqe r-16dba41">${bio}</div></div></div>
              <div><div dir="ltr" data-testid="UserProfileHeader_Items" class="css-146c3p1 r-bcqeeo r-1ttztb7 r-qvutc0 r-37j5jr r-a023e6 r-16dba41 r-56xrmm">
                <span dir="ltr" role="presentation" data-testid="UserLocation" class="css-1jxf684 r-bcqeeo r-1ttztb7 r-qvutc0 r-poiln3 r-4qtqp9 r-1a11zyx">${icon("pin")}Harbor City</span>
                ${row.author === "Maya Chen" ? `<span>${icon("link")}</span><a class="x-profile-link" data-story='spec/index.md, "Story: Find and select"' data-quint="selectItem" href="${esc(postPath(authored[0]))}">Lantern</a>` : ""}
                <div><a dir="ltr" role="none" data-testid="UserJoinDate" class="css-1jxf684 r-bcqeeo r-1ttztb7 r-qvutc0 r-poiln3 r-4qtqp9 r-1a11zyx r-1loqt21">${icon("calendar")}Joined April 2021</a></div>
              </div></div>
              <div class="x-stats"><b>83</b> Following <b>${384+Number(following)}</b> Followers</div>
            </div>
          </div>
          <div><nav aria-label="Profile timelines"><div><h3 class="sr-only">Profile timelines</h3>
            <div class="css-g5y9jx r-1adg3ll r-16y2uox r-1wbh5a2 r-1pi2tsx" data-testid="ScrollSnap-SwipeableList">
              <div role="tablist" aria-label="Profile timelines" data-testid="ScrollSnap-List" class="css-g5y9jx r-18u37iz r-16y2uox r-1wbh5a2 r-tzz3ar r-1pi2tsx r-buy8e9 r-mfh4gg r-2eszeu r-10m9thr r-lltvgl r-o2224p">${headers.join("")}</div>
            </div>
          </div></nav></div>
          <section aria-label="${name}’s posts"><h2 class="sr-only">Posts by ${name}</h2><div>${panes.join("")}</div></section>
        </div></div></div></div>`
    }
    const friend = marked(s,row.author,"friend") ? requested : button("friend",linked ? "Connect" : "Add friend",row.id)
    const tools = c.toggle(row,"follow","Follow","Unfollow",row.author) + friend + iconic(form("compose","Message"),"Message","messages")
    return `<article class="social-profile"><div class="cover"></div><div class="identity">${avatar(row.author)}<div><h2>${esc(row.author)}</h2>${small(subline(row.author))}
      <div class="tools">${tools}</div></div></div></article><h3 class="posts-title">Posts</h3>
      <section class="timeline profile-posts">${authored.map(item => post(item)).join("")}</section>`
  }

  function publicProfile(row: Item) {
    const name = esc(row.author)
    const role = row.author === "Maya Chen" ? "Design lead" : row.author === "Sam Rivera" ? "Product engineer" : "Community builder"
    const contactRows = site.items.filter(item => item.author !== row.author)
    const authored = all.filter(item => item.author === row.author)
    const postList = authored.map(item => post(item)).join("")
    const friend = marked(s,row.author,"friend") ? requested : withIcon(button("friend",linked ? "Connect" : "Add friend",row.id),linked ? "Connect" : "Add friend","plus")
    const follow = linked ? withIcon(c.toggle(row,"follow","Follow","Unfollow",row.author),"Follow","plus").replace("<form ",'<form id="ln-follow" ') : c.toggle(row,"follow","Follow","Unfollow",row.author)
    const message = fb ? withIcon(form("compose","Message"),"Message","messages") : form("compose","Message")
    const portrait = (author: string) => "data:image/svg+xml;base64," + Buffer.from(avatar(author)
      .replace("<svg ",'<svg xmlns="http://www.w3.org/2000/svg" ')).toString("base64")
    const followers = (row.author === "Maya Chen" ? 384 : row.author === "Sam Rivera" ? 182 : 276) + Number(followed(row))
    const links = contactRows.map(item => contact(item)).join("")
    const menuLabel = fb ? "Profile settings see more options" : linked ? "Open menu" : "Options"
    const ellipsis = fb ? `<div role="none" class="x1ja2u2z x78zum5 x2lah0s x1n2onr6 xl56j7k x6s0dn4 xozqiw3 x1q0g3np x14ldlfn x1b1wa69 xws8118 x5fzff1 x972fbf x10w94by x1qhh985 x14e42zd x9f619 x1qhmfi1 x1r1pt67 x7at6mh xkde5i4"><div class="html-div xdj266r xat24cr xexx8yu xyri2b x18d9i69 x1c1uobl x6s0dn4 x78zum5 xl56j7k x14ayic xwyz465 x1n2onr6 x1e0frkt x1vjfegm"><div role="none" class="x9f619 x1n2onr6 x1ja2u2z x193iq5w xeuugli x6s0dn4 x78zum5 x2lah0s xsqbvy7 xb9jzoj"><svg class="x14rh7hd x1lliihq x1tzjh5l x1k90msu x2h7rmj x1qfuztq" viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.667"/><circle cx="8" cy="8" r="1.667"/><circle cx="13" cy="8" r="1.667"/></svg></div></div>${fbHover}</div>` : instagram.Options
    const choices = button("selectItem","Open latest post",row.id) + form("messages","Go to inbox")
    const menuItems = fb ? choices.replaceAll('<button type="submit"','<button type="submit" role="menuitem" tabindex="-1"') : choices
    const more = `<div class="profile-menu"><${linked ? 'button type="button" class="ellipsis-menu__trigger collapsible-dropdown__button"' : fb ? 'div class="x1i10hfl xjbqb8w x1ejq31n x18oe1m7 x1sy0etr xstzfhl x972fbf x10w94by x1qhh985 x14e42zd x1ypdohk x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x16tdsg8 x1hl2dhg xggy1nq x1fmog5m xu25z0z x140muxe xo1y3bh x87ps6o x1lku1pv x1a2a7pz x9f619 x3nfvp2 xdt5ytf xl56j7k x1n2onr6 xh8yej3" id="profile-options-trigger" role="button" aria-haspopup="menu"' : 'div role="button"'} aria-label="${menuLabel}" aria-expanded="false" aria-controls="profile-options" tabindex="0">${ellipsis}</${linked ? "button" : "div"}>
      <div id="profile-options"${fb ? ' role="menu" aria-labelledby="profile-options-trigger"' : ""} hidden>${menuItems}</div></div>`
    const tabs = (labels: string[]) => labels.map((label,i) =>
      `<a class="x1i10hfl x3ct3a4 xggy1nq x1fmog5m xu25z0z x140muxe xo1y3bh x87ps6o x1lku1pv x1a2a7pz xjyslct xjbqb8w x18o3ruo x13fuv20 x18b5jzi x1q0q8m5 x1t7ytsu x972fbf x10w94by x1qhh985 x14e42zd x9f619 x1heor9g x1ypdohk xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1n2onr6 x16tdsg8 x1hl2dhg x1vjfegm x3nfvp2 xj87blo x1itg65n x16dsc37" role="tab" id="tab-${i}" href="#panel-${i}" aria-selected="${!i}" tabindex="0" aria-controls="panel-${i}"><div class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu x18d9i69 x6s0dn4 x9f619 x78zum5 x2lah0s x1hshjfz x1n2onr6 xng8ra xf7dkkf xv54qhq"><span dir="auto" class="${fbText} ${i ? "xi81zsa" : "x1qq9wsj"}">${label}</span><div class="${i ? "html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl xholzvs x91jh78 xkqq1k2 x1ey2m1c x13np604 xtijo5x x1o0tod x10l6tqk" : "html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x91jh78 xkqq1k2 x1ey2m1c x13np604 xtijo5x x1o0tod x10l6tqk xl8spv7"}"></div></div>${i ? fbHover : ""}</a>`).join("")
    const panel = (i: number, html: string) => `<div id="panel-${i}" role="tabpanel" aria-labelledby="tab-${i}"${i ? " hidden" : ""}>${html}</div>`
    const skip = '<a class="profile-skip" href="#profile-content">Skip to profile</a>'
    if (fb) {
      const dialog = `<dialog id="photo" aria-label="Photo viewer"><button type="button" class="icon-btn"${tip("Close")}>${icon("close")}</button><img src="${portrait(row.author)}" alt="${name}"><p>${name}</p></dialog>`
      const cover = row.id === "club" ? "garden" : row.id === "movie" ? "moon" : "sunrise"
      const gallery = [cover,row.id,"sky"].map((id,i) => `<a href="#photo" data-photo role="link" tabindex="0"><img src="/previews/${id}.svg" alt="${["Cover photo",esc(row.title),"Night sky"][i]}"></a>`).join("")
      const banner = `<div class="x9f619 x1ja2u2z x78zum5 x2lah0s x1n2onr6 xl56j7k x1qjc9v5 xozqiw3 x1q0g3np x1ve1bff">
      <div class="x9f619 x1n2onr6 x1ja2u2z x193iq5w xeuugli x1r8uery x1iyjqo2 xs83m0k x78zum5 xdt5ytf">
      <div class="x5yr21d x1n2onr6 xh8yej3">
      <div class="fb-cover-frame x9f619 x1ja2u2z x78zum5 x2lah0s x1n2onr6 xl56j7k x1qjc9v5 xozqiw3 x1q0g3np">
      <div class="x1ey2m1c x9f619 xtijo5x x1o0tod x6ikm8r x10wlt62 x10l6tqk x13vifvy" aria-hidden="true">
        <img class="xz74otr x1ey2m1c x9f619 x5yr21d xtijo5x x1o0tod x10l6tqk x13vifvy xh8yej3" src="/previews/${cover}.svg" alt="">
      </div>
      <div class="x9f619 x1n2onr6 x1ja2u2z xeuugli x1r8uery x1iyjqo2 xs83m0k x6s0dn4 x78zum5 xdt5ytf xl56j7k x1uyial6">
      <div class="fb-cover x6ikm8r x10wlt62 x1n2onr6 xh8yej3 xde0f50 x15x8krk x1qq2va3 x1qpcq7s"><a class="x1i10hfl xjbqb8w x1ejq31n x18oe1m7 x1sy0etr xstzfhl x972fbf x10w94by x1qhh985 x14e42zd x9f619 x1ypdohk x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x16tdsg8 x1hl2dhg xggy1nq x1fmog5m xu25z0z x140muxe xo1y3bh x1n2onr6 x87ps6o x1lku1pv x1a2a7pz x1lliihq" href="#photo" role="link" tabindex="0" aria-label="View profile cover photo" data-photo><img src="/previews/${cover}.svg" alt="Cover photo"></a></div></div></div></div></div></div>`
      const identity = `<div class="x9f619 x1ja2u2z x78zum5 x2lah0s x1n2onr6 xl56j7k x1qjc9v5 xozqiw3 x1q0g3np x1l90r2v x1ve1bff">
      <div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf xeuugli x1r8uery x1iyjqo2 xs83m0k xf7dkkf xv54qhq xqdwrps">
      <div>
      <div class="fb-id x6s0dn4 x78zum5 xvrxa7q x9w375v xxfedj9 x1roke11 x1es02x0"><div class="x15sbx0n x1xy773u x390vds xmpot0u x13bxmoy x14xzxk9 xs6kywh x5wy4b0">
      <div class="x1jx94hy x1c9tyrk xeusxvb x1pahc9y x1ertn4p x1iorvi4 x11lfxj5 xjkvuk6 x135b78x x1n2onr6"><a class="x1i10hfl x1qjc9v5 xjbqb8w xjqpnuy xc5r6h4 xqeqjp1 x1phubyo x13fuv20 x18b5jzi x1q0q8m5 x1t7ytsu x972fbf x10w94by x1qhh985 x14e42zd x9f619 x1ypdohk xdl72j9 x2lah0s x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak x2lwn1j xeuugli xexx8yu xyri2b x18d9i69 x1c1uobl x1n2onr6 x16tdsg8 x1hl2dhg xggy1nq x1ja2u2z x1t137rt x1fmog5m xu25z0z x140muxe xo1y3bh x1q0g3np x87ps6o x1lku1pv x1a2a7pz xzsf02u x1rg5ohu" href="#photo" role="link" tabindex="0" aria-label="${name}" aria-controls="photo" aria-expanded="false" data-photo><img src="${portrait(row.author)}" alt="${name}"></a></div></div>
        <div class="x78zum5 x15sbx0n x1vv38fk x1ilwl7r xym1h4x xuy2c7u x1ltux0g xc9uqle"><div class="x1n2onr6 x1ja2u2z x9f619 x78zum5 xdt5ytf x2lah0s x193iq5w"><div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x1iyjqo2 x2lwn1j">
          <div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x2lah0s x193iq5w x6s0dn4 xexx8yu"><div class="x78zum5 xdt5ytf x1wsgfga x9otpla"><div class="x1e56ztr x1xmf6yo"><span class="x193iq5w xeuugli x13faqbe x1vvkbs xlh3980 xvmahel x1n0sxbx x1lliihq x1s928wv xhkezso x1gmr53x x1cpjm7i x1fgarty x1943h6x x1ill7wo x1g2y4wz x579bpy xjkpybl x1xlr1w8 xzsf02u"><h1 class="html-h1 xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1vvkbs x1heor9g x1qlqyl8 x1pd3egz x1a2a7pz">${name}</h1></span></div></div></div>
          <p><strong>${followers}</strong> followers · <strong>78</strong> following</p>
          <div id="profile-actions" class="profile-actions">${friend}${message}${follow}</div></div></div></div></div></div></div></div>`
      const sections = `<div class="x9f619 x1ja2u2z x1xzczws x7wzq59">
      <div class="x9f619 x1ja2u2z x78zum5 x1n2onr6 xl56j7k x1qjc9v5 xozqiw3 x1q0g3np x1ve1bff xvo6coq x2lah0s">
      <div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf xeuugli x1r8uery x1iyjqo2 xs83m0k xf7dkkf xv54qhq xqdwrps">
      <div class="fb-sections x9f619 x1ja2u2z x78zum5 x2lah0s x1n2onr6 x1qughib x6s0dn4 xozqiw3 x1q0g3np"><div class="fb-rail x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x193iq5w xeuugli x1r8uery x1iyjqo2 xs83m0k">
      <div class="x9f619 x1ja2u2z x6ikm8r x10wlt62 x1n2onr6">
      <div class="x9f619 x1n2onr6 x1ja2u2z xhb22t3 x11xpdln x1jrttnq">
      <div class="x9f619 x1ja2u2z x78zum5 x2lah0s x1n2onr6 x1qughib x1qjc9v5 xozqiw3 x1q0g3np x879a55 x1hc1fzr xnpuxes x2r5gy4 x1jl3cmp xu06nn8">
      <div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x193iq5w xeuugli x1r8uery x1iyjqo2 xs83m0k">
      <div>
      <div class="x4k7w5x x1h91t0o x1beo9mf xaigb6o x12ejxvf x3igimt xarpa2k xedcshv x1lytzrv x1t2pt76 x7ja8zs x1n2onr6 x1qrby5j x1jfb8zj"><div class="x1itg65n x6ikm8r x10wlt62 x1n2onr6 xh8yej3 x1ja2u2z x1a2a7pz" role="tablist" aria-label="Profile" aria-describedby="fb-tabs-help" data-visualcompletion="ignore-dynamic"><div class="x14ju556 x1n2onr6">
        <div class="x6ikm8r x10wlt62 xlshs6z"><span class="sr-only" id="fb-tabs-help">Use the arrow keys to switch sections, Home for Posts or End for Photos.</span></div>
        <div class="x1ey2m1c x9f619 xtijo5x x1o0tod x10l6tqk x13vifvy"><div class="x1n2onr6 x16dsc37 x192njpj x1x4j4od xyhpeqk x2lwn1j x6ikm8r x10wlt62 x3nfvp2"></div>${tabs(["Posts","About","Photos"])}</div></div></div></div></div></div></div></div></div></div>
        <div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x2lah0s x193iq5w xeuugli xamitd3">${more}</div></div></div></div></div>`
      const summary = `<div class="x9f619 x1n2onr6 x1ja2u2z xeuugli x1iyjqo2 xs83m0k xjl7jj x1xmf6yo x1xegmmw x1e56ztr x13fj5qh xnp8db0 x65f84u x1xzczws">
      <div><a class="profile-skip" href="#fb-posts">Skip to posts</a></div>
      <div class="x7wzq59">
      <div class="x78zum5 xdt5ytf xgpatz3"><div class="fb-summary">
      <div>
      <div class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x78zum5 x1n2onr6 xh8yej3">
      <div class="x1n2onr6 x1ja2u2z x1jx94hy xw5cjc7 x1dmpuos x1vsv7so xau1kf4 x9f619 xh8yej3 x6ikm8r x10wlt62 xquyuld">
      <div class="x1n2onr6 x1ja2u2z x9f619 x78zum5 xdt5ytf x2lah0s x193iq5w xjkvuk6 x1cnzs8">
      <div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x1iyjqo2 x2lwn1j"><div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x2lah0s x193iq5w xf7dkkf xv54qhq">
      <div class="x78zum5 xdt5ytf x4cne27 xifccgj">
      <div class="xzueoph x1k70j0n">
      <span class="x193iq5w xeuugli x13faqbe x1vvkbs xlh3980 xvmahel x1n0sxbx x1lliihq x1s928wv xhkezso x1gmr53x x1cpjm7i x1fgarty x1943h6x xudqn12 x41vudc x1603h9y x1u7k74 x1xlr1w8 xzsf02u">
      <div class="x9f619 x1ja2u2z x78zum5 x2lah0s x1n2onr6 x1qughib x6s0dn4 xozqiw3 x1q0g3np xzt5al7">
      <div class="x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x193iq5w xeuugli x1r8uery x1iyjqo2 xs83m0k">
      <h2 class="html-h2 xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1vvkbs x1heor9g x1qlqyl8 x1pd3egz x1a2a7pz x193iq5w xeuugli">Intro</h2></div></div></span></div></div></div>
        <p>Community events and favorite places around the bay.</p>
          <ul><li><strong>Profile</strong> · ${role}</li><li>Lives in Harbor City</li></ul></div></div></div></div></div></div>
        <section><h2>Photos</h2><div class="fb-album">${gallery}</div></section></div></div></div>`
      const posts = `<div class="x9f619 x1n2onr6 x1ja2u2z xeuugli x1iyjqo2 xs83m0k xjl7jj x1xmf6yo x1xegmmw x1e56ztr x13fj5qh x19h7ccj x65f84u" id="fb-posts" tabindex="-1" role="region" aria-labelledby="fb-posts-title">
      <div>
      <div>
      <div>${postList}</div></div></div></div>`
      const stream = `<div class="x6s0dn4 x78zum5 xdt5ytf x193iq5w" id="panel-0" role="tabpanel" aria-labelledby="tab-0">
      <div class="x6s0dn4 x78zum5 xdt5ytf x193iq5w">
      <div class="x9f619 x193iq5w x1talbiv xf7dkkf xv54qhq"><h2 class="sr-only" id="fb-posts-title">Posts by ${name}</h2></div>
      <div class="x9f619 x193iq5w x1talbiv xf7dkkf xv54qhq xw7yly9">
      <div class="fb-feed x9f619 x1ja2u2z x2lah0s x1n2onr6 x1qjc9v5 x78zum5 x1q0g3np x1a02dak xl56j7k x9otpla x1w5wx5t x1wsgfga x1qfufaz">${summary}${posts}</div></div></div></div>`
      const page = `<div class="fb-intro x1lliihq"><div>${banner}${identity}</div>
        <div class="x9f619 x1n2onr6 x1ja2u2z" role="separator"></div>${sections}</div>${stream}
        ${panel(1,`<section><h2>About ${name}</h2><p>${role} at Lantern Labs · Harbor City</p><h3>Friends</h3>${links}</section>`)}
        ${panel(2,`<section><h2>Photos</h2><div class="fb-album">${gallery}</div></section>`)}${dialog}`
      return `<div>
      <div>
      <div>
      <div class="social viewing-profile x9f619 x1n2onr6 x1ja2u2z">
        <div class="always-enable-animations xshklg3 xxkxylk x1u6ievf x127lhb5 xa3vuyk x1xzmf5g xqu0tyb xtijo5x x1o0tod xg01cxk xixxii4 x13vifvy xn9wirt x14g40p9 x1s85apg">${skip}</div>
        <header role="banner">${brand}${search}${nav}</header>
        <div class="x9f619 x1ja2u2z x1pq812k x5yr21d x1o0tod xw2csxc x1odjw0f xixxii4 x1rohswg x13vifvy xh8yej3 xfk6m8 x1yqm8si xjx87ck" id="scrollview">
        <div class="x78zum5 xdt5ytf x1n2onr6 x1ja2u2z">
        <div class="x78zum5 xdt5ytf x1n2onr6 xat3117 xxzkxad">
        <div class="x78zum5 xdt5ytf x1t2pt76 x1n2onr6 x1ja2u2z x10cihs4">
        <div class="x78zum5 xdt5ytf x1t2pt76">
        <div class="x78zum5 xdt5ytf x1iyjqo2 x1t2pt76 xeuugli">
        <div class="fb-profile x78zum5 xdt5ytf x1t2pt76 x1n2onr6" role="main" id="profile-content" tabindex="-1">${page}</div></div></div></div></div></div></div></div></div></div></div>`
    }
    if (ig) {
      const username = esc(handle(row.author))
      const logo = `<a href="${site.path}search?q=&amp;run=${esc(c.run)}" role="link" tabindex="0" aria-label="Instagram" data-story='spec/index.md, "Story: Find and select"' data-quint="search">
        <div><div class="x1qjc9v5 x9f619 x78zum5 xdt5ytf xln7xf2 xk390pu x1xmf6yo x1n2onr6 x1y2wqyl x11njtxf">${instagram.Instagram}</div></div></a>`
      const header = `<div class="_acum" role="banner"><div class="_acun"><div class="_acup"><div>${logo}</div></div>
        <div class="_acuq _acur"><div class="_acus">${search}${nav}${create}</div></div></div></div>`
      const checked = instagram.Verified
      const heading = `<div><div class="x6s0dn4 x78zum5 x1q0g3np xs83m0k xeuugli x1n2onr6"><div><div class="x78zum5 x193iq5w x6ikm8r x10wlt62"><div class="x6s0dn4 x78zum5 x1q0g3np xs83m0k xeuugli x1n2onr6">
        <h2><span class="x1lliihq x193iq5w x6ikm8r x10wlt62 xlyipyv xuxw1ft">${username}</span></h2></div><div>${checked}</div></div></div>
        ${more.replace('class="profile-menu"','class="profile-menu x1q0g3np x2lah0s"').replace(ellipsis,'<div class="x6s0dn4 x78zum5 xdt5ytf xl56j7k">' + ellipsis + '</div>')}</div></div>`
      const stat = (id: string,count: number) => `<li class="xl565be x11gldyt x1pwwqoy x1j53mea"><div><a href="#${id}" role="link" tabindex="0" data-ig-open="${id}">
        <span class="x1lliihq x1plvlek xryxfnj x1n2onr6 xyejjpt x15dsfln x193iq5w xeuugli x1fj9vlw x13faqbe x1vvkbs x1s928wv xhkezso x1gmr53x x1cpjm7i x1fgarty x1943h6x x1i0vuye xl565be xo1l8bm x1roi4f4 x2b8uid"><span class="x5n08af x1s688f"><span class="html-span xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs">${count}</span></span> ${id}</span></a></div></li>`
      const badge = `<a role="link" tabindex="0" href="#threads" data-ig-open="threads"><div class="xlup9mm x1im30kd x1kky2od">${instagram.Threads}</div>
        <span><span>${username}</span></span></a>`
      const bio = `<div class="x7a106z x972fbf x10w94by x1qhh985 x14e42zd x9f619 x78zum5 xdt5ytf x2lah0s xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1n2onr6 x11njtxf x1fkh5qu x1ddbhtg x1dlrdel"><div><span class="x1lliihq x1plvlek xryxfnj x1n2onr6 xyejjpt x15dsfln x193iq5w xeuugli x1fj9vlw x13faqbe x1vvkbs x1s928wv xhkezso x1gmr53x x1cpjm7i x1fgarty x1943h6x x1i0vuye xvs91rp x1s688f x5n08af">${name}</span></div><div><div class="x1dc814f x1yrsyyn x10b6aqq">${badge}</div></div>
        <span class="_ap3a _aaco _aacu _aacx _aad7 _aade"><div role="button" tabindex="0" data-ig-open="about"><span class="_ap3a _aaco _aacu _aacx _aad7 _aade">${esc(row.body)}</span></div></span>
        <button class=" _aswp _aswq _asws _aswu _asx0 _asx2" type="button" data-ig-open="links"><div class="x3nfvp2 x193iq5w"><span class="xcknrev xyqdw3p">${instagram["Link icon"]}</span>
          <span><span>harbor.test/${username} and 2 more</span></span></div></button></div>`
      const highlights = [[row.id,"Recent"],["solar","Orbit"],["garden","Garden"],["prints","Prints"],["sky","Sky"],["picnic","Weekends"],["moon","Night"],["club","Flowers"],["movie","Films"]]
      const stories = highlights.map(([id,label]) => `<li class="x972fbf x10w94by x1qhh985 x14e42zd xln7xf2 xk390pu x5yr21d xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x10l6tqk x11njtxf" role="none"><div><div class="x9f619 xdj266r x172qv1o x14z9mp x1e667m1 xat24cr x1lhsz42 x1lziwak xi3bw9h x889kno xr0wu61 x1q3ajuy xb3f9ss x1a8lsjc x1k4gc0v x1gx403c x1hfk2xs x1m56yxe xxqkl0v">
        <a href="#photo" data-photo="highlights" role="link" tabindex="0" aria-label="View ${label} highlight">
        <div role="button" tabindex="0"><div class="x1upo8f9 xpdipgo xamitd3 x1n2onr6 x87ps6o x1ypdohk" role="button" tabindex="0">
        <canvas width="174" height="174" aria-hidden="true"></canvas><div class="xnz67gz x1c9tyrk xeusxvb x1pahc9y x1ertn4p x1lliihq x6ikm8r x10wlt62 x1n2onr6">
        <img class="xz74otr x15mokao x1ga7v0g x16uus16 xbiv7yw" src="/previews/${id}.svg" alt="${label}"></div></div>
        <div class="xqy66fx x1wq6e7o xh8yej3 x1ypdohk x2b8uid"><span class="x1lliihq x1plvlek xryxfnj x1n2onr6 xyejjpt x15dsfln x193iq5w xeuugli x1fj9vlw x13faqbe x1vvkbs x1s928wv xhkezso x1gmr53x x1cpjm7i x1fgarty x1943h6x x1i0vuye x1fhwpqd x1s688f x5n08af"><span class="x1lliihq x193iq5w x6ikm8r x10wlt62 xlyipyv xuxw1ft">${label}</span></span></div></div></a></div></div></li>`)
      const highlightBar = `<section id="ig-highlights" class="xc3tme8 xcrlgei x12vvn0u xvxrpd7"><div role="menu" aria-label="Story highlights" aria-describedby="ig-highlight-help"><div class="x129qt2x x1mzvp2d xx7atzb x69nqbv"><div class="x1qjc9v5 x9f619 x78zum5 xdt5ytf xln7xf2 xk390pu x5yr21d x1n2onr6 x11njtxf xh8yej3">
        <div class="x1qjc9v5 x78zum5 x1q0g3np x5yr21d xw2csxc x10wlt62 x1n2onr6 x1rohswg xfk6m8" role="presentation"><div class="x1qjc9v5 x9f619 x78zum5 x1q0g3np xln7xf2 xk390pu x5yr21d x1n2onr6 x11njtxf">
        <ul class="x972fbf x10w94by x1qhh985 x14e42zd x78zum5 x1q0g3np xln7xf2 xk390pu xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x11njtxf">
          <li role="none"><button type="button" aria-label="Previous" tabindex="-1" hidden><div>‹</div></button></li>
          <li role="none" id="ig-highlight-help" class="sr-only">Use the left and right arrows to move between highlights, Home for the first or End for the last.</li>
          ${stories.join("")}</ul></div></div>
        <button class="_a9_u _afxw _al46 _aahj _al47" type="button" aria-label="Next" tabindex="-1"><div class=" _9zs2">›</div></button>
        </div></div></div></section>`
      const glyphs = (["Posts","Reels","Tagged"] as const).map((label,i) => `<div class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x6s0dn4 x78zum5 x1r8uery x1iyjqo2 xs83m0k xl56j7k xg7l0n3"><a href="#panel-${i}" id="tab-${i}" role="link" tabindex="0" aria-controls="panel-${i}" aria-current="${!i}" aria-label="${label}">
        <div class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x6s0dn4 x78zum5 xl56j7k xfex06f">${instagram[label]}</div></a></div>`).join("")
      const media = [[row.id,esc(row.title)],["sky","Sky at night"],["solar","Solar System"],["moon","Moonrise"],["prints","New prints"],["club","Garden club"]]
      const gallery = media.map(([id,label],i) => {
        const kind = !i ? "Carousel" : i < 3 ? "Clip" : ""
        const mark = kind ? `<div><div><div class="x78zum5 x5t5anx"><div>${instagram[kind]}</div></div></div></div>` : ""
        return `<div class="x1lliihq x1n2onr6 xh8yej3 x4gyw5p x14z9mp xhe4ym4 xaudc5v x1j53mea"><a role="link" tabindex="0" aria-label="${label}" href="#photo" data-photo="posts"${kind === "Clip" ? ' data-clip="/media/' + id + '.webm"' : ""}>
          <div class="_aagu"><div class="_aagv"><img class="x5yr21d xu96u03 x10l6tqk x13vifvy x87ps6o xh8yej3" src="/previews/${id}.svg" alt="${label}"></div><div class="x1ey2m1c xtijo5x x1o0tod x10l6tqk x13vifvy"></div></div>${mark}</a></div>`
      })
      const close = `<button type="button" class="icon-btn ig-close"${tip("Close")}>${icon("close")}</button>`
      const popup = (id:string,title:string,body:string) => `<dialog class="ig-detail" id="${id}" aria-label="${title}">${close}<h3>${title}</h3>${body}</dialog>`
      const related = (id:string,title:string,rows:Item[]) => popup(id,title,`<input type="search" aria-label="Search" placeholder="Search" autocomplete="off">
        <ul>${rows.map(person => `<li>${avatar(person.author)}<div>${button("profile",person.author,person.id)}<span>${esc(handleOf(person.author))}</span></div></li>`).join("")}</ul>
        <p role="status" hidden>No results found.</p>`)
      const local = `${related("followers","Followers",contactRows)}${related("following","Following",[...contactRows].reverse())}
        ${popup("about","About this account",`${avatar(row.author)}<strong>${username}</strong><p>${name} · ${role}</p><p>${esc(row.body)}</p>`)}
        ${popup("threads","Threads",`<p>${name} · ${esc(row.body)}</p>${button("selectItem","View post",row.id)}`)}
        ${popup("links","Links",button("selectItem",row.title,row.id) + form("search","Home",c.hidden("q","")) + form("messages","Messages"))}`
      const viewer = `<dialog class="ig-viewer" aria-label="Photo viewer">${close}<div class="ig-stage">
          <img src="${portrait(row.author)}" alt="${name}"><video hidden controls muted playsinline loop preload="none"></video>
          <button type="button" class="ig-skip" aria-label="Previous photo" data-skip="-1">‹</button><button type="button" class="ig-skip" aria-label="Next photo" data-skip="1">›</button>
        </div><div class="ig-caption"><div>${avatar(row.author)}<strong>${username}</strong></div><p aria-live="polite"></p>
          <div class="ig-primary"><p>${esc(row.body)}</p>${button("selectItem","View post",row.id)}${discussion(row)}</div></div></dialog>`
      return `<div>
        <div>
        <div>
        <div class="x4afe7t x1v7wizp x1htlvfj x1a5igra xtijo5x x1o0tod xixxii4 x13vifvy x1x85hfe x1s85apg">${skip}</div>
        <div class="x9f619 x1ja2u2z x1pq812k x5yr21d x1o0tod xw2csxc x1odjw0f xixxii4 x1rohswg x13vifvy xh8yej3 xfk6m8 x1yqm8si xjx87ck" id="scrollview">
        <div class="x78zum5 xdt5ytf x1n2onr6 x1ja2u2z">
        <div class="x78zum5 xdt5ytf x1n2onr6 xat3117 xxzkxad">
        <div class="x78zum5 xdt5ytf x1t2pt76 x1n2onr6 x1ja2u2z x10cihs4">
        <div>
        <div><h1 class="sr-only" id="ig-profile-title">${name} on Instagram</h1></div>
        <div class="x10o80wk x14k21rp xh8yej3">
        <section class="social viewing-profile x78zum5 xdt5ytf x1iyjqo2 xg6iff7">${header}<main class="xvbhtw8 x78zum5 xdt5ytf x1iyjqo2 xl56j7k" role="main" id="profile-content" tabindex="-1" aria-labelledby="ig-profile-title">
        <div class="x1iyjqo2 xdj266r x11t971q xat24cr xvc5jky x1ykew4q x38y82z x1xnnf8n x18d9i69 x106a9eq x19sv2k2 x1wfb79h xb3f9ss x1k4gc0v x1hfk2xs x10rn61k">
        <div class="ig-profile"><header class="xrvj5dj xl463y0 x1ec4g5p xdj266r xwy3nlu xh8yej3">
        <section class="ig-portrait x6s0dn4 x78zum5 xcrlgei x15uuc9h xdx80a7 x1agbcgv xl56j7k xlo4toe x2wt2w"><div class="x6s0dn4 x78zum5 xdt5ytf x1iyjqo2 x2lah0s xl56j7k x1n2onr6"><div class="x6s0dn4 xamitd3 x1lliihq xl56j7k x1n2onr6"><a href="#photo" data-photo="portrait" role="link" tabindex="0"><img class="xpdipgo x972fbf x10w94by x1qhh985 x14e42zd xk390pu x5yr21d xdj266r x14z9mp xat24cr x1lziwak xl1xv1r xexx8yu xyri2b x18d9i69 x1c1uobl x11njtxf xh8yej3" src="${portrait(row.author)}" alt="${name}"></a></div></div></section>
        <section class="x1xdureb x1agbcgv xieb3on x1lhsz42 xr1yuqi x6ikm8r x10wlt62 x1jfgfrl">${heading}</section>
        <section class="xc3tme8 x1xdureb x18wylqe x13vxnyz x1kz27vl"><ul class="x78zum5 x1q0g3np xieb3on">${stat("followers",followers)}${stat("following",78)}</ul></section>
        <section class="ig-bio xc3tme8 x1xdureb x18wylqe x1vnunu7 x1iom2gc x172qv1o x1jfgfrl x69nqbv x2wt2w x6ikm8r x10wlt62">${bio}</section>
        <section class="x1lliihq xjl7jj xc3tme8 x1xdureb x18wylqe x1rlzn12 xtyw845">${role}</section>
        <section class="xc3tme8 x1xdureb x1tmp44o xysbk4d xw7yly9 x1jfgfrl">${follow || message ? `<div class="profile-actions">${follow}${message}</div>` : "Read-only"}</section>
        ${highlightBar}
        </header><div class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl"><div class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x78zum5 x124el2t x1q0q8m5 x1co6499 x17zd0t2 xl56j7k" role="tablist" aria-label="Profile">${glyphs}</div></div>
        ${panel(0,`<div class="ig-album x1n2onr6"><div><div><div><div class="_ac7v x1ty9z65 xzboxd6">${gallery.slice(0,3).join("")}</div><div class="_ac7v x1ty9z65 xzboxd6">${gallery.slice(3).join("")}</div></div></div></div></div>`)}
        ${panel(1,`<p class="empty">${icon("video")}No reels</p>`)}${panel(2,`<p class="empty">${icon("user")}No tags</p>`)}${viewer}${local}</div></div></main></section></div></div></div></div></div></div></div></div></div>`
    }
    const openJobs = jobs(site)
    const companyJobs = openJobs.filter(opening => opening.author === "Lantern Labs")
    const job = site.items.find(item => item.id === "lantern")
    const personPath = (item: Item) => `${site.path}in/${slug(item.author)}/?run=${c.run}`
    const jobPath = (item: Item) => `${site.path}jobs/view/${item.id}/?run=${c.run}`
    const find = `data-story='spec/index.md, "Story: Find and select"'`
    const profileLink = `${find} data-quint="profile"`
    const jobLink = `${find} data-quint="selectItem"`
    const sections = ["Overview","Jobs","Life"].map((label,i) =>
      `<li class="tab flex ml-3 first-of-type:ml-0"><a class="tab__link tab-md hover:no-underline hover:visited:text-color-label hover:focus:text-color-label outline-offset-[-1px] visited:text-color-label\n          ${i ? "" : "tab-selected"}" href="#panel-${i}" id="tab-${i}" aria-controls="panel-${i}" aria-current="${!i}">${label}</a></li>`).join("")
    const topLink = (href:string,label:string,symbol:IconName,attrs = "") => `<li><a href="${href}" ${attrs}>
      <icon class="top-nav-link__icon flex h-3 w-3 flex-shrink-0 justify-center lazy-loaded" aria-hidden="true">${icon(symbol)}</icon><span class="top-nav-link__label-text font-sans text-xs leading-regular text-center\n          font-regular whitespace-nowrap">${label}</span></a></li>`
    const mainNav = `<header class="header base-detail-page__header px-mobile-container-padding bg-color-background-container global-alert-offset sticky-header"><nav class="nav pt-1.5 pb-2 flex items-center justify-between relative flex-nowrap babymamabear:py-1.5\n         nav--minified-mobile \n        \n         babybear:flex-wrap " aria-label="Primary">
      <a class="nav__logo-link link-no-visited-state z-1 mr-auto min-h-[52px] flex items-center babybear:z-0 hover:no-underline focus:no-underline active:no-underline\n           babymamabear:mr-3" aria-label="LinkedIn" href="${site.path}search?q=&amp;run=${c.run}" ${find} data-quint="search">
        <span class="sr-only">LinkedIn</span>
        <icon class="nav-logo--inbug flex text-color-brand papabear:hidden mamabear:hidden lazy-loaded" aria-hidden="true">${linkedinHeader.inbug}</icon>
        <icon class="block text-color-brand w-[102px] h-[26px] babybear:hidden lazy-loaded" aria-hidden="true" data-test-id="nav-logo">${linkedinHeader.wordmark}</icon></a>
      <ul>${topLink("#updates","Top Content","bolt")}${topLink("#people","People","users")}
        ${topLink("#learning","Learning","book")}${topLink(site.path+"jobs/?run="+c.run,"Jobs","briefcase",find+' data-quint="search"')}</ul>
      ${search}<div class="ln-workspace">${nav}</div></nav></header>`
    const option = (content:string) => `<li class="ellipsis-menu__item border-t-1 border-solid border-color-border-low-emphasis first-of-type:border-none flex" role="presentation">${content.replace('<button type="submit"','<button role="menuitem" type="submit"')}</li>`
    const address = personPath(row)
    const shareProfile = `<a role="menuitem" href="${address}" aria-haspopup="dialog" aria-controls="social-link" data-local-address="${address}"><icon class="ellipsis-menu__item-icon text-color-text h-[24px] w-[24px] mr-1 lazy-loaded">${icon("link")}</icon>Share profile</a>`
    const options = `<div class="ellipsis-menu absolute right-0 top-0 top-card-layout__ellipsis-menu mr-1 papabear:mt-0.5 papabear:mr-2">
      <div class="collapsible-dropdown flex items-center relative hyphens-auto">
        <button type="button" class="ellipsis-menu__trigger\n                collapsible-dropdown__button btn-md btn-tertiary cursor-pointer\n                !py-[6px] !px-1 flex items-center rounded-[50%]\n                \n                " aria-label="Open menu" aria-expanded="false" aria-controls="profile-options" aria-haspopup="menu" tabindex="0">
          <icon class="ellipsis-menu__trigger-icon m-0 p-0 centered-icon lazy-loaded">${icon("more")}</icon>
        </button>
        <ul id="profile-options" class="collapsible-dropdown__list hidden container-raised absolute w-auto overflow-y-auto flex-col items-stretch z-[9999] bottom-auto top-[100%]" role="menu" tabindex="-1" hidden>
          ${option(shareProfile)}${option(button("selectItem","Open latest post",row.id))}${option(form("messages","Go to inbox"))}
        </ul>
      </div></div>`
    const pile = `<div><ul><li class="papabear:mb-1.5"><span data-test-id="view-all-employees-cta"><a href="#people" class="face-pile flex !no-underline"><div class="face-pile__images-container self-start flex-shrink-0 mr-1 leading-[1]">
      ${site.items.map(item => `<img class="inline-block relative hue-web-entity__image rounded-[50%] w-4 h-4 face-pile__image border-1 border-solid border-color-transparent -ml-2 first:ml-0 lazy-loaded" src="${portrait(item.author)}" alt="">`).join("")}</div>
      <div class="face-pile__text-container self-center"><p class="face-pile__text font-sans text-sm\n              link-styled hover:underline">View all ${site.items.length} employees</p></div></a></span></li></ul></div>`
    const peopleList = site.items.map(item => `<li><a class="base-card relative w-full hover:no-underline focus:no-underline\n        base-card--link\n        outline-offset-[4px] base-aside-card flex my-1.5\n        \n        base-aside-card--link\n        " href="${personPath(item)}" ${profileLink}>
      <img class="inline-block relative hue-web-entity__image w-6 h-6 lazy-loaded" src="${portrait(item.author)}" alt=""><div class="base-aside-card__info self-center pl-1 flex flex-col flex-1"><h3 class="base-aside-card__title font-sans text-md font-bold text-color-text relative">${esc(item.author)}</h3>
      <p class="base-aside-card__subtitle font-sans text-sm text-color-text leading-regular break-words\n                ">${subline(item.author)}</p><p class="base-aside-card__second-subtitle font-sans text-sm leading-open text-color-text-low-emphasis">Harbor City</p></div></a></li>`)
    const peopleDialog = `<dialog class="ln-people" id="people" aria-label="People">
      <button class="icon-btn" type="button"${tip("Dismiss")}>${icon("close")}</button><h2>People at Lantern Labs</h2>
      <label class="ln-people-search">${icon("search")}<input type="search" placeholder="Search people" aria-label="Search people" autocomplete="off"></label>
      <ul class="show-more-less__list">${peopleList.join("")}</ul><p role="status" hidden>No people found.</p></dialog>`
    const expand = (key:string,label:string,rows:string[],initial:number) => `<div class="show-more-less">
      <ul class="show-more-less__list show-more-less__list--hide-after-4" id="${key}-list">${rows.map((entry,i) => i < initial ? entry : entry.replace("<li",'<li data-collapsed hidden')).join("")}</ul>
      ${rows.length > initial ? `<button class="show-more-less__button show-more-less__more-button show-more-less-button\n                " type="button" aria-controls="${key}-list" aria-expanded="false"><span>Show more ${label}</span><svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="m2 5 6 5 6-5" stroke="currentColor" fill="none" stroke-width="1.8"/></svg></button>` : ""}</div>`
    const side = (id:string,title:string,rows:string[],limit:number) => `<section class="aside-section-container mb-4" data-test-id="${id}">
      <h2 class="aside-section-container__title section-title">${title}</h2><div class="aside-section-container__content break-words">${expand(id,id === "browse-jobs" ? "jobs like this" : title.toLowerCase(),rows,limit)}</div></section>`
    const affiliated = openJobs.filter((item,i,items) => items.findIndex(other => other.author === item.author) === i).map(item => {
      const place = item.body.split(" · ")[0]
      return `<li><a class="base-card relative w-full hover:no-underline focus:no-underline\n        base-card--link\n        outline-offset-[4px] base-aside-card flex my-1.5\n        \n        base-aside-card--link\n        " href="${jobPath(item)}" ${jobLink}>${logo(item.author)}<div class="base-aside-card__info self-center pl-1 flex flex-col flex-1"><h3 class="base-aside-card__title font-sans text-md font-bold text-color-text relative">${esc(item.author)}</h3>
        <p class="base-aside-card__subtitle font-sans text-sm text-color-text leading-regular break-words\n                ">${esc(item.title)}</p><p class="base-aside-card__second-subtitle font-sans text-sm leading-open text-color-text-low-emphasis">${esc(place)}</p></div></a></li>`
    })
    const browse = openJobs.map(item => `<li><a href="${jobPath(item)}" ${jobLink}>
      <div class="base-aside-card__info self-center pl-1 flex flex-col flex-1"><h3 class="base-aside-card__title font-sans text-md font-bold text-color-text relative">${esc(item.title)} jobs</h3><div class="base-aside-card__metadata font-sans text-sm leading-open font-regular text-color-text-low-emphasis">1 open job</div></div></a></li>`)
    const facts = [
      ["website","Website",`<a class="link-no-visited-state hover:no-underline" href="${site.path}jobs/?run=${c.run}" ${find} data-quint="search">View open jobs ${icon("external")}</a>`],
      ["industries","Industry","Research and technology"],["size","Company size","2–10 employees"],["headquarters","Headquarters","Harbor City"],
      ["organizationType","Type","Privately Held"],["specialties","Specialties","Astronomy, accessibility, maps, and data visualization"]
    ].map(([key,label,value]) => `<div class="mb-2 flex papabear:mr-3 mamabear:mr-3 babybear:flex-wrap" data-test-id="about-us__${key}"><dt class="font-sans text-md font-bold text-color-text break-words w-40 papabear:flex-shrink-0 papabear:mr-3 mamabear:flex-shrink-0 mamabear:mr-3 babybear:mb-1">${label}</dt><dd class="font-sans px-0.25 text-md text-color-text break-words overflow-hidden">${value}</dd></div>`).join("")
    const locations = ["Harbor City","Bay Point"].map((place,i) => `<li class="mb-3 papabear:w-50% papabear:odd:mr-2 papabear:odd:w-[calc(50%-16px)]">${i ? "" : '<span class="tag-sm tag-enabled">Primary</span>'}
      <div id="address-${i}"><p>${place}</p></div>${form("search","Jobs in " + place,c.hidden("keywords",place))}</li>`)
    const members = site.items.map(item => `<li><a href="${personPath(item)}" ${profileLink}>
      <img class="inline-block relative hue-web-entity__image rounded-[50%] w-6 h-6" src="${portrait(item.author)}" alt="">
      <div class="base-main-card__info self-center ml-1 flex-1 relative break-words papabear:min-w-0 mamabear:min-w-0 babybear:w-full"><h3 class="base-main-card__title line-clamp-1 font-sans text-md font-bold text-color-text overflow-hidden">${esc(item.author)}</h3></div></a></li>`).join("")
    return `${mainNav}<main class="main papabear:flex papabear:mx-auto papabear:pt-desktop-content-top-margin mamabear:pt-desktop-content-top-margin ln-profile"><section class="core-rail mx-auto papabear:w-core-rail-width mamabear:max-w-[790px] babybear:max-w-[790px]"><section class="top-card-layout container-lined overflow-hidden babybear:rounded-[0px]">
      <figure class="cover-img min-h-[87px] papbear:min-h-[100px] rounded-t-[2px] babybear:rounded-[0px] -z-1"><div class="cover-img__image-frame relative w-full overflow-hidden pb-[calc((134/782)*100%)]"><div class="cover-img__image-position absolute top-0 right-0 bottom-0 left-0\n            "><img src="/previews/sky.svg" class="cover-img__image relative w-full h-full object-cover" alt="Night sky"></div></div></figure>
      <div class="top-card-layout__card relative p-2 papabear:p-details-container-padding"><div class="top-card-layout__entity-image-container flex"><img src="${portrait(row.author)}" alt="${name}"></div>
        <div class="top-card-layout__entity-info-container flex flex-wrap papabear:flex-nowrap"><div class="top-card-layout__entity-info flex-grow flex-shrink-0 basis-0 babybear:flex-none babybear:w-full babybear:flex-none babybear:w-full"><h1 class="top-card-layout__title font-sans text-lg papabear:text-xl font-bold leading-open text-color-text mb-0">${name}</h1><h2 class="top-card-layout__headline break-words font-sans text-md leading-open text-color-text"><span class="ln-employer">Lantern Labs</span>${role} at Lantern Labs</h2>
          <h3 class="top-card-layout__first-subline font-sans text-md leading-open text-color-text-low-emphasis">Harbor City<span class="before:middot"> · </span>${followers} followers</h3><h4 class="top-card-layout__second-subline font-sans text-sm leading-open text-color-text-low-emphasis mt-0.5"><span class="line-clamp-2">${esc(row.body)}</span></h4>
          <div class="top-card-layout__cta-container flex flex-wrap mt-0.5 papabear:mt-0 ml-[-12px] profile-actions"><a class="top-card-layout__cta mt-2 ml-1.5 h-auto babybear:flex-auto top-card-layout__cta--primary btn-md btn-primary" href="#panel-1">See jobs</a>${follow}${friend}${message}</div></div>${pile}</div>${options}</div>
      </section><div class="ln-sections details mx-details-container-padding"><nav aria-label="Secondary" data-test-id="nav-tabs" class="tabs mt-3 babybear:mt-0.5"><ul class="tabs__list">${sections}</ul></nav>
      <section id="panel-0" role="tabpanel" aria-labelledby="tab-0" aria-owns="employees-at locations updates" class="core-section-container\n        core-section-container--with-border border-b-1 border-solid border-color-border-faint py-4 text-color-text" data-test-id="about-us"><h2 class="core-section-container__title section-title">About us</h2><div class="core-section-container__content break-words">
        <p class="break-words text-color-text">Our team at Lantern Labs builds accessible tools for exploring the night sky. We work across time zones and share new research, events and open roles here.</p>
        <dl class="mt-6">${facts}</dl></div></section>
        <section id="employees-at" data-test-id="employees-at" class="core-section-container\n        core-section-container--with-border border-b-1 border-solid border-color-border-faint py-4"><h2 class="core-section-container__title section-title">Employees at Lantern Labs</h2>
          <div class="core-section-container__content break-words"><div class="relative !w-full !h-full"><ul class="babybear:pb-4">${members}</ul></div>
            <a href="#people" class="mt-4 inline-block btn-md btn-secondary-emphasis hover:no-underline">See all employees</a></div></section>
        <section id="locations" class="core-section-container\n        core-section-container--with-border border-b-1 border-solid border-color-border-faint py-4 locations"><h2 class="core-section-container__title section-title">Locations</h2><div class="core-section-container__content break-words">${expand("locations","locations",locations,1)}</div></section>
        <section class="core-section-container\n        core-section-container--with-border border-b-1 border-solid border-color-border-faint py-4 updates" id="updates" data-test-id="updates"><h2 class="core-section-container__title section-title">Updates</h2>${postList}</section>
      ${panel(1,`<h2 class="section-title">Jobs at Lantern Labs</h2>${jobList(companyJobs,s,button,c.run)}
        ${form("search","View all jobs",c.hidden("keywords","Lantern Labs"))}${job ? post(job) : ""}`)}
      ${panel(2,`<h2 class="section-title">Life at Lantern Labs</h2><p>Weekly coffee meetups and design reviews bring our remote team together.</p>
        <h3 id="learning">Learning</h3><p>We share lessons from our projects and run accessibility workshops.</p>${links}`)}</div></section>
      <section class="right-rail papabear:w-right-rail-width papabear:ml-column-gutter mamabear:max-w-[790px] mamabear:px-mobile-container-padding babybear:max-w-[790px] babybear:px-mobile-container-padding">${side("affiliated-pages","Affiliated pages",peopleList,2)}${side("similar-pages","Similar pages",affiliated,2)}
        ${side("browse-jobs","Browse jobs",browse,3)}</section></main>${peopleDialog}${shareDialog}`
  }

  function editor() {
    if (!writable) return ""
    const prompt = x ? "What’s happening?" : linked ? "Start a post" : ig ? "Write a caption…" : "What’s on your mind, Riley?"
    const content = `<input aria-label="Title" name="detail" maxlength="160" placeholder="Title">
      <textarea aria-label="${x ? "New post" : "What's on your mind?"}" name="text" required rows="2" maxlength="1500" placeholder="${prompt}"></textarea>`
    return `<div id="social-editor">${avatar("Riley Park")}${form("post","Post",content,"social-composer").replace("<form ",'<form aria-label="Compose post" ')}</div>`
  }

  function timeline() {
    const tabs = x && !s.query ? `<div role="tablist" aria-label="Timeline"><a role="tab" aria-selected="true" id="for-you" aria-controls="results" href="#results">For you</a>
      <a role="tab" aria-selected="false" tabindex="-1" id="following" aria-controls="results" href="#results">Following</a></div>` : ""
    const people = ig && !s.query ? `<div class="stories" role="list" aria-label="Profiles">${site.items.map(row => `<div role="listitem">${contact(row,true)}</div>`).join("")}</div>` : ""
    const filtered = tabs && !matches.some(followed) ? `<p class="empty no-follows">${icon("users")}No posts</p>` : ""
    const result = x && s.query ? `<div class="x-search-summary">${c.query}${share("search",site.path+"search?"+new URLSearchParams({q:s.query,run:c.run}))}</div>` : c.query
    return `${tabs}${people}${ig ? "" : editor()}${result}
      <section class="timeline" id="results"${tabs ? ' role="tabpanel" aria-labelledby="for-you"' : ` aria-label="${site.heading}"`}>
      ${matches.map(row => post(row)).join("") || `<p class="empty">${icon("search")}No matches</p>`}${filtered}</section>${ig ? editor() : ""}`
  }

  function body() {
    if (s.view === "item" && selected) return post(selected,true)
    if (s.view === "profile" && selected) return profile(selected)
    if (s.view === "home") return timeline()
    return c.area()
  }

  if (linked && (c.sub.startsWith("jobs/") || jobOf(site,s.selected) && shows(s,s.selected,"item")))
    return jobsPage(site,s,c.sub,{button,form,hidden:c.hidden,contact:row => contact(row),brand,nav,run:c.run})
  if (!x && s.view === "profile" && selected && site.items.some(item => item.id === selected.id)) return publicProfile(selected)
  const contacts = site.items.filter((row,i) => (s.view !== "profile" || row.author !== selected?.author)
    && (!x || site.items.findIndex(item => item.author === row.author) === i))
  const people = ig ? "Suggested for you" : x ? "Who to follow" : linked ? "People you may know" : "Contacts"
  const open = (row: Item) => button("selectItem","Open " + row.title,row.id).replace(">" + esc("Open " + row.title) + "</button>",() =>
    `${tip("Open " + row.title)}>${icon("bookmark",true)}${esc(row.title)}</button>`)
  const library = saved.length ? `<section aria-label="Saved"><h3>${x ? "Bookmarks" : "Saved"}</h3>${saved.map(open).join("")}</section>` : ""
  const compose = x && writable ? `<a role="link" href="#social-editor" data-testid="SideNav_NewTweet_Button" aria-label="Post">Post</a>` : ""
  const modal = compose && s.view !== "home" ? `<dialog class="x-composer" aria-label="New post"><button type="button" aria-label="Close">${icon("close")}</button>${editor()}</dialog>` : ""
  if (xProfile) return `<div class="social x-columns">${modal}${shareDialog}
    <header role="banner"><div><div><div><div>${brand}<div>${nav}${compose}</div></div></div></div></div></header>
    <main><div><div><div class="social-grid">
      <div data-testid="primaryColumn" class="css-g5y9jx r-kemksi r-1kqtdi0 r-1ua6aaf r-th6na r-1phboty r-16y2uox r-184en5c r-1abdc3e r-1lg4w6u r-f8sm7e r-13qz1uu r-1ye8kvj" id="profile-column">${body()}</div>
      <div data-testid="sidebarColumn" role="complementary" aria-label="People"><div><h2 class="sr-only">Search and suggestions</h2>
        <div><div><div><div><div><div><div><div>${search}</div></div></div></div></div></div></div></div></div>
        <aside aria-label="Who to follow"><section><h3>${people}</h3>${contacts.map(row => contact(row)).join("")}</section>${library}${account}</aside>
      </div>
    </div></div></div></main></div>`
  return `<div class="social">
    <header role="banner">${brand}${x ? "" : search}${nav}${create}${compose}</header>
    <div class="social-grid">
      ${x ? `<div class="social-main" data-testid="primaryColumn">${body()}</div>` : `<section class="social-main" aria-label="${site.heading}">${body()}</section>`}
      ${linked || fb ? `<div class="social-left"><div class="cover"></div>${account}${library}</div>` : ""}
      <aside aria-label="People">${x ? '<div data-testid="sidebarColumn">' + search : ig ? account : ""}<section><h3>${people}</h3>${contacts.map(row => contact(row)).join("")}</section>
        ${x || ig ? library : ""}${x ? account + "</div>" : ""}</aside>
    </div>${modal}${x ? shareDialog : ""}</div>`
}
