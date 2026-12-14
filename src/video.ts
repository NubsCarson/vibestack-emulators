import type { Item, Site } from "./catalog.ts"
import { handle, marked, playing, type Workspace } from "./workspace.ts"
import { graphic } from "./search.ts"
import { icon, iconLink, iconize, tip, type IconName } from "./ui.ts"

type VideoControls = {
  esc(value: string): string
  button(action: string, label: string, item: string): string
  form(action: string, label: string, fields?: string, style?: string): string
  localControl(action: string, label: string): string
  toggle(row: Item, kind: string, label: string, undo: string, target?: string): string
  hidden(name: string, value: string): string
  thumbnail(row: Item): string
  person(row: Item): string
  socialTools(row: Item): string
  media(row: Item): string
  area(): string
  shortcuts(): string
  all: Item[], matches: Item[], query: string, search: string, nav: string
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site"
// spec/index.md, "Story: Exchange messages"
export function videoLayout(site: Site, s: Workspace["state"], c: VideoControls) {
  const { all, matches, esc, button, form, localControl, toggle, hidden, thumbnail, person, search, nav } = c
  const short = site.id === "tiktok"
  const selected = all.find(r => r.id === s.selected)
  const fallback = `<p class="empty">${icon("search")}No matches</p>`
  const active = (r: Item,k: string) => marked(s,k === "follow" ? r.author : r.id,k)
  const attributes = (r: Item) => ["follow","like","save"].map(k => `data-${k}="${active(r,k)}"`).join(" ")
  const avatar = (r: Item) => `<span aria-hidden="true" class="clip-avatar clip-${handle(esc(r.author))}">${esc(r.author[0])}</span>`
  const poster = (r: Item) => thumbnail(r) || `<div class="post-cover">${esc(r.body)}</div>`
  const creator = (r: Item) => `<div class="creator">${avatar(r)}${person(r)}</div>`
  const subscribe = (r: Item) => r.author === "You" ? "" : toggle(r,"follow",short ? "Follow" : "Subscribe",short ? "Unfollow" : "Unsubscribe",r.author)
    .replace('<button type="submit"', short ? `<button type="button" data-submit="" aria-label="${active(r,"follow") ? "Unfollow" : "Follow"} ${esc(r.author)}" data-e2e="follow-button" aria-expanded="false" class="tux-button__element__ZBq38f_v1_8_0" data-testid="tux-web-button"` :
      '<button type="submit" class="yt-spec-button-shape-next yt-spec-button-shape-next--filled"')
  function anchor(action: string, id: string, attributes: string, label: string, body: string) {
    return localControl(action,label).replace('<button type="submit"',() => `<a href="#${id}" data-submit="${id}" ${attributes}`)
      .replace(">" + esc(label) + "</button>",() => ">" + body + "</a>")
  }
  function tile(row: Item, i: number) {
    const id = "clip-" + esc(row.id)
    const title = esc(row.title)
    const select = button("selectItem",row.title,row.id).replace("<form ",`<form id="${id}" `)
    const overlay = localControl("selectItem","Watch in full screen")
      .replace('<button type="submit"',() => `<div role="button" data-e2e="explore-item" tabindex="0" aria-label="Watch in full screen" class="css-199xmpd-7937d88b--DivContainer-7937d88b--StyledDivContainerV2 e1g2vm160" data-submit="${id}"`)
      .replace("Watch in full screen</button>",() => `<div><div class="css-8ibw6c-7937d88b--DivWrapper e1wv0r561"><div data-e2e="explore-waterfall-static-cover">${poster(row)}</div></div></div></div>`)
    return `<div id="grid-item-container-${i}" class="css-h05c1w-7937d88b--DivItemContainerV2 e4o3exi7" ${attributes(row)}>
      ${overlay}<h3 title="${title}">${select}</h3>${creator(row)}<p>${esc(row.body)}</p></div>`
  }
  function gallery(rows: Item[]) {
    return `<div class="css-s3j1bi-7937d88b--DivThreeColumnContainer e1ruc2q31">
      <div id="explore-item-list" class="css-1k93zyl-7937d88b--DivVideoFeedV2 e18bgr7q0" data-e2e="explore-item-list">
        ${rows.map(tile).join("") || fallback}</div></div>`
  }
  function film(row: Item) {
    const id = "film-" + esc(row.id)
    const title = esc(row.title)
    const holder = button("selectItem",row.title,row.id)
      .replace("<form ",`<form id="${id}" `).replace('<button type="submit"',() => `<button type="submit" aria-label="${title}" title="${title}"`)
      .replace(">" + title + "</button>",() => `>${icon("play")}</button>`)
    const thumb = anchor("selectItem",id,'id="thumbnail" class="yt-simple-endpoint inline-block style-scope ytd-thumbnail" tabindex="-1"',row.title,
      `<yt-image class="style-scope ytd-thumbnail">${poster(row)}</yt-image>
        <ytd-thumbnail-overlay-time-status-renderer class="ytdThumbnailOverlayTimeStatusRendererHost style-scope ytd-thumbnail"><span class="ytBadgeShapeText">0:15</span></ytd-thumbnail-overlay-time-status-renderer>`)
    const heading = anchor("selectItem",id,`id="video-title" class="yt-simple-endpoint style-scope ytd-video-renderer" title="${title}" aria-label="${title}"`,row.title,title)
    return `<ytd-video-renderer class="style-scope ytd-item-section-renderer" ${attributes(row)}>
      <div id="dismissible" class="style-scope ytd-video-renderer">
        <ytd-thumbnail class="style-scope ytd-video-renderer">${thumb}${holder}</ytd-thumbnail>
        <div class="text-wrapper style-scope ytd-video-renderer">
          <div id="meta" class="style-scope ytd-video-renderer">
            <div id="title-wrapper" class="style-scope ytd-video-renderer"><h3 class="title-and-badge style-scope ytd-video-renderer">${heading}</h3></div>
            <ytd-video-meta-block class="style-scope ytd-video-renderer"><div id="metadata" class="style-scope ytd-video-meta-block"><div id="metadata-line" class="style-scope ytd-video-meta-block">${views(row)} · 15 sec</div></div></ytd-video-meta-block>
          </div><div id="channel-info" class="style-scope ytd-video-renderer">${avatar(row)}<ytd-channel-name id="channel-name" class="long-byline style-scope ytd-video-renderer">${person(row)}</ytd-channel-name></div>
          <p class="metadata-snippet-text style-scope ytd-video-renderer">${esc(row.body)}</p></div></div></ytd-video-renderer>`
  }
  function views(row: Item) {
    const count = s.history.filter(e => e.target === row.id && e.kind === "play").length
    return count + (count === 1 ? " view" : " views")
  }
  function films(rows: Item[]) {
    return `<ytd-two-column-search-results-renderer class="style-scope ytd-search"><ytd-section-list-renderer id="primary" class="style-scope ytd-two-column-search-results-renderer">
      <div id="contents" class="style-scope ytd-section-list-renderer"><ytd-item-section-renderer class="style-scope ytd-section-list-renderer">
        <div id="contents" class="style-scope ytd-item-section-renderer">${rows.map(film).join("") || fallback}</div>
      </ytd-item-section-renderer></div></ytd-section-list-renderer></ytd-two-column-search-results-renderer>`
  }
  function watch(row: Item) {
    const now = playing(s) === row.id
    const timeline = now ? `<span data-elapsed>0:00</span><input type="range" aria-label="Seek" max="15" step="0.01" value="0">
      <select aria-label="Playback speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>
    ` : ""
    const tools = `<div class="video-tools">${timeline}
      <button type="button"${tip("Full screen")} data-full>${icon("fullscreen")}</button>
    </div>`
    const stage = short ? `<div id="player" class="html5-video-player" data-playing="${now}">${now ? "" : poster(row)}${c.media(row)}${now ? tools : ""}</div>` : ""
    const reactions = c.socialTools(row)
    const toolbar = reactions.slice(0,reactions.indexOf("</div>") + 6)
    const byline = `<div class="video-actions">${creator(row)}${subscribe(row)}</div>`
    const title = `<h2>${esc(row.title)}</h2>`
    const description = `<p class="description">${esc(row.body)}</p>`
    if (short) return `<section class="video-modal" data-e2e="browse-video">${stage}
      <div class="browse-comments">${byline}${title}${description}${toolbar}${comments(row)}</div></section>`
    const owner = `<div id="owner" class="item style-scope ytd-watch-metadata">
      <ytd-video-owner-renderer class="style-scope ytd-watch-metadata">
        <yt-img-shadow id="avatar" class="style-scope ytd-video-owner-renderer no-transition">${avatar(row)}</yt-img-shadow>
        <div id="upload-info" class="style-scope ytd-video-owner-renderer">
          <ytd-channel-name id="channel-name" class="style-scope ytd-video-owner-renderer">${person(row)}</ytd-channel-name>
          <yt-formatted-string id="owner-sub-count" class="style-scope ytd-video-owner-renderer">${active(row,"follow") ? "1 subscriber" : "No subscribers"}</yt-formatted-string>
        </div>
      </ytd-video-owner-renderer>
      <div id="subscribe-button" class="style-scope ytd-watch-metadata">
        <ytd-subscribe-button-renderer class="style-scope ytd-watch-metadata">
          <yt-button-shape id="subscribe-button-shape" class="style-scope ytd-subscribe-button-renderer">${subscribe(row)}</yt-button-shape>
        </ytd-subscribe-button-renderer>
      </div></div>`
    const label = now ? "Pause" : "Play"
    const glyph = now ? icon("pause") : graphic("youtube-play")
    const play = localControl(now ? "pause" : "play",label)
      .replace('<button type="submit"',`<button type="submit" form="yt-operation" class="ytp-play-button ytp-button" aria-label="${label} (k)" title="${label} (k)"`)
      .replace(">" + label + "</button>",() => `>${glyph}<span class="only-at">${label}</span></button>`)
    const media = c.media(row).replace("<form ",'<form hidden id="yt-operation" ')
      .replace(/<button[^>]*>[^]*?<\/button>/,"")
      .replace("<video ", '<video class="video-stream html5-main-video" tabindex="-1" ')
    const bar = `<div class="ytp-chrome-bottom"><div class="ytp-chrome-controls">
      <div class="ytp-left-controls">${play}</div>
      ${timeline.replace("<span data-elapsed>",'<span class="ytp-time-current" data-elapsed>')}
      <div class="ytp-right-controls"><div class="ytp-right-controls-right">
        <button type="button" class="ytp-fullscreen-button ytp-button" aria-label="Full screen (f)" title="Full screen (f)" data-full>${graphic("youtube-full")}</button>
      </div></div>
    </div></div>`
    const player = `<div id="movie_player" class="html5-video-player" tabindex="-1" aria-label="YouTube Video Player" data-playing="${now}">${now ? "" : poster(row)}${media}${bar}</div>`
    const movie = now ? `<ytw-player-with-controls><ytw-player class="ytwPlayerComponentHost"><div class="ytwPlayerComponentPlayerContainer">${player}</div></ytw-player></ytw-player-with-controls>` : player
    const cinema = `<div id="player" class="style-scope ytd-watch-flexy">
      <div id="player-container-outer" class="style-scope ytd-watch-flexy"><div id="player-container-inner" class="style-scope ytd-watch-flexy">
        <div id="player-container" class="style-scope ytd-watch-flexy" role="complementary">
          <ytd-player id="ytd-player" class="style-scope ytd-watch-flexy"><div id="container" class="style-scope ytd-player">${movie}</div></ytd-player>
        </div></div></div></div>`
    return `<ytd-watch-flexy class="style-scope ytd-page-manager watch-root-element hide-skeleton" role="main">
      <div id="columns" class="style-scope ytd-watch-flexy"><div id="primary" class="style-scope ytd-watch-flexy">
        <div id="primary-inner" class="style-scope ytd-watch-flexy">${cinema}
          <div id="below" class="style-scope ytd-watch-flexy"><ytd-watch-metadata class="watch-active-metadata style-scope ytd-watch-flexy style-scope ytd-watch-flexy">
            <div id="above-the-fold" class="style-scope ytd-watch-metadata">
              <div id="title-row" class="style-scope ytd-watch-metadata"><div id="title" class="style-scope ytd-watch-metadata">
                <h1 class="style-scope ytd-watch-metadata"><yt-formatted-string class="style-scope ytd-watch-metadata">${esc(row.title)}</yt-formatted-string></h1>
              </div></div>
              <div id="top-row" class="style-scope ytd-watch-metadata">${owner}
                <div id="actions" class="item style-scope ytd-watch-metadata">${toolbar}</div>
              </div>${description}
            </div></ytd-watch-metadata>
            <ytd-comments id="comments">${comments(row)}</ytd-comments>
          </div></div></div>
        <div id="secondary" class="style-scope ytd-watch-flexy" aria-label="Up next">${films(all.filter(r => r.id !== row.id))}</div>
      </div></ytd-watch-flexy>`
  }
  function comments(row: Item) {
    const field = hidden("item",row.id) + `<textarea ${short ? 'data-e2e="comment-input"' : 'id="contenteditable-root"'} name="text" aria-label="Add a comment" placeholder="${short ? "Add comment..." : "Add a comment..."}" required maxlength="1500" rows="1"></textarea>`
    const reply = iconize(form("comment","Comment",field,"video-comment-form"),"Comment","send")
    if (!reply) return ""
    const me = `<span aria-hidden="true" class="clip-avatar clip-riley_park">R</span>`
    const notes = s.history.filter(e => e.kind === "comment" && e.target === row.id)
    const list = notes.map(e => `<div class="video-comment">${me}<p><strong>Riley Park</strong>${esc(e.text)}</p></div>`).join("")
    const total = short ? `Comments (${notes.length})` : `${notes.length} ${notes.length === 1 ? "Comment" : "Comments"}`
    const composer = `<div class="video-reply">${me}${reply}</div>`
    return `<section class="video-comments"><h3>${total}</h3>${short ? list + composer : composer + list}</section>`
  }
  function profile(row: Item) {
    const name = esc(row.author)
    const videos = all.filter(r => r.author === row.author)
    if (short) return `<div id="main-content-others_homepage" data-e2e="user-page">
      <div class="tt-profile"><div class="eukmlj10 css-wpn6ld-7937d88b--DivContainer-7937d88b--StyledLiveAvatar etip37s1" data-e2e="user-avatar">${avatar(row)}</div>
      <div><div class="tt-titles"><h1 class="css-18md4rm-7937d88b--H1ShareTitle eukmlj19" data-e2e="user-title">${name}</h1>
        <h2 class="css-1ieolzs-7937d88b--H2ShareSubTitle eywe5va7" data-e2e="user-subtitle">${handle(name)}</h2></div>
        <div class="tt-totals"><span><strong title="Followers" data-e2e="followers-count">${Number(active(row,"follow"))}</strong> Followers</span>
        <span><strong title="Likes" data-e2e="likes-count">${videos.filter(r => active(r,"like")).length}</strong> Likes</span></div>
        <div class="tt-buttons">${subscribe(row)}${form("compose","Message")}</div>
        <h2 data-e2e="user-bio" class="css-1h2xjbu-7937d88b--H2ShareDesc eukmlj14">${esc(row.body)}</h2></div></div>
        <div class="tt-tabs" role="tablist"><p data-e2e="videos-tab" class="css-1dcvgi9-7937d88b--PPost e10obkj21" tabindex="0" role="tab" aria-selected="true" data-filter="all">Videos</p>
        <p data-e2e="liked-tab" tabindex="-1" role="tab" aria-selected="false" data-filter="like">Liked</p></div>
        <div role="tabpanel">${gallery(videos)}</div></div>`
    return `<ytd-browse class="video-channel"><div id="header" class="style-scope ytd-browse">
      <ytd-tabbed-page-header class="style-scope ytd-browse grid grid-6-columns">
        <tp-yt-app-header-layout class="style-scope ytd-tabbed-page-header"><div id="wrapper" class="style-scope tp-yt-app-header-layout"><tp-yt-app-header id="header" class="style-scope ytd-tabbed-page-header"><div id="contentContainer" class="style-scope tp-yt-app-header"><div id="page-header-container" class="style-scope ytd-tabbed-page-header"><div id="page-header-banner" class="style-scope ytd-tabbed-page-header">
        <div id="page-header-banner-sizer" class="style-scope ytd-tabbed-page-header"><yt-image-banner-view-model class="ytImageBannerViewModelHost ytImageBannerViewModelInset ytImageBannerViewModelPositionAbsolute">${poster(row)}</yt-image-banner-view-model></div></div><div id="page-header" class="style-scope ytd-tabbed-page-header">
        <yt-page-header-renderer class="pageHeaderRendererHost style-scope ytd-tabbed-page-header"><yt-page-header-view-model class="ytPageHeaderViewModelHost ytPageHeaderViewModelNoPadding">
          ${avatar(row)}<section><h1>${name}</h1><p>@${handle(name)} · ${videos.length} videos</p>${subscribe(row)}</section>
        </yt-page-header-view-model></yt-page-header-renderer></div></div><tp-yt-app-toolbar class="style-scope ytd-tabbed-page-header"><div id="tabs-container" class="style-scope ytd-tabbed-page-header"><div id="tabs-inner-container" class="style-scope ytd-tabbed-page-header">
        <tp-yt-paper-tabs role="tablist" id="tabs" class="style-scope ytd-tabbed-page-header" tabindex="0"><yt-tab-shape role="tab" tabindex="0" aria-selected="true" data-filter="all">Videos</yt-tab-shape>
        <yt-tab-shape role="tab" tabindex="-1" aria-selected="false" data-filter="like">Liked</yt-tab-shape></tp-yt-paper-tabs>
      </div></div></tp-yt-app-toolbar></div></tp-yt-app-header></div></tp-yt-app-header-layout></ytd-tabbed-page-header></div>${films(videos)}</ytd-browse>`
  }
  const post = form("post","Post",`<input name="detail" type="text" required maxlength="160" aria-label="Title" placeholder="Title"><textarea name="text" required maxlength="1500" rows="4" aria-label="Description" placeholder="Description"></textarea>`,"stack panel")
  const composer = post ? `<section id="video-post" aria-label="Create a post">${post.replace("</form>",() => iconLink("#","Close","close") + "</form>")}</section>` : ""
  const empty = `<p hidden data-filter-empty class="empty">${icon("video")}No videos</p>`
  function panel() {
    if (s.view === "profile" && selected) return profile(selected) + empty
    if (s.view === "item" && selected) return watch(selected)
    if (s.view !== "home") return `<div class="video-mail">${c.area()}</div>`
    if (short) return `${c.shortcuts()}${c.query}${gallery(matches)}${empty}${composer}`
    const filters = [["all","All"],["follow","Subscriptions"],["save","Watch later"],["like","Liked videos"]].map(([key,label]) =>
      `<yt-chip-cloud-chip-renderer class="style-scope yt-chip-cloud-renderer"><button type="button" data-filter="${key}" aria-pressed="${key === "all"}">${label}</button></yt-chip-cloud-chip-renderer>`).join("")
    return `<ytd-search><div id="container" class="style-scope ytd-search">
      <yt-chip-cloud-renderer class="style-scope ytd-search-header-renderer">${filters}${c.query}</yt-chip-cloud-renderer>
      ${films(matches)}${empty}${composer}</div></ytd-search>`
  }
  const destination = anchor("search","video-home",short ? 'class="css-1g8z8e3-7937d88b--StyledLinkLogo e1m2fri00 link-a11y-focus" data-e2e="tiktok-logo" aria-label="Go to TikTok For You feed"' :
    'id="logo" class="yt-simple-endpoint style-scope ytd-topbar-logo-renderer" title="YouTube Home" aria-label="YouTube Home"', "Home",
  short ? '<span aria-hidden="true">▶</span>TikTok' : `<ytd-logo class="style-scope ytd-topbar-logo-renderer"><yt-icon id="logo-icon" class="style-scope ytd-logo">${graphic("youtube")}</yt-icon></ytd-logo>`)
  const back = form("search","Home",hidden("q","")).replace("<form ",'<form id="video-home" hidden ')
  const create = s.view === "home" && composer ? `<a href="#video-post" data-post>${icon(short ? "upload" : "plus")}${short ? "Upload" : "Create"}</a>` : ""
  if (short) {
    const tab = (filter: string,key: IconName,label: string) =>
      `<button type="button" data-filter="${filter}" aria-pressed="${filter === "all"}">${icon(key)}${label}</button>`
    const tabs = s.view === "home" ? tab("all","explore","Explore") + tab("follow","users","Following") + tab("save","bookmark","Saved") : ""
    const rail = nav.replace('<button type="button" role="searchbox"', '<button class="TUXButton TUXButton--capsule TUXButton--medium TUXButton--secondary css-1p0b3zq-7937d88b--StyledTUXSearchButton eymxom411" type="button" role="searchbox"')
      .replace('data-focus="search">Search',() => `data-focus="search">${icon("search")}Search`)
      .replace("</form>",() => "</form>" + tabs + create)
    return `<div class="short-app"><div class="tt-main">${search}${panel()}</div>
      <div class="tt-rail">${destination}${back}${rail}</div></div>`
  }
  const logo = `<div id="start"><button${tip("Guide")} type="button" aria-expanded="false" data-video-guide>${icon("menu")}</button>
    <ytd-topbar-logo-renderer id="logo" class="style-scope ytd-masthead">${destination}</ytd-topbar-logo-renderer>${back}</div>`
  const bar = search.replace('<ytd-masthead role="banner">',() => `<ytd-masthead role="banner"><div id="container" class="style-scope ytd-masthead">${logo}`)
    .replace("</ytd-masthead>",() => `<div id="end">${create}${nav}</div></div></ytd-masthead>`)
  return `<ytd-app>${bar}${panel()}</ytd-app>`
}
