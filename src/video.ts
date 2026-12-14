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
  function film(row: Item,index: number) {
    const id = "film-" + esc(row.id)
    const title = esc(row.title)
    const channel = "channel-" + esc(row.id)
    const byline = person(row).replace("<form ",`<form id="${channel}" `)
    const badge = row.author === "You" ? avatar(row) : anchor("profile",channel,
      `id="channel-thumbnail" class="style-scope ytd-video-renderer" aria-label="Go to channel ${esc(row.author)}"`,row.author,
      `<yt-img-shadow class="style-scope ytd-video-renderer no-transition">${avatar(row)}</yt-img-shadow>`)
    const holder = button("selectItem",row.title,row.id)
      .replace("<form ",`<form id="${id}" `).replace('<button type="submit"',() => `<button type="submit" aria-label="${title}" title="${title}"`)
      .replace(">" + title + "</button>",() => `>${icon("play")}</button>`)
    const thumb = anchor("selectItem",id,'id="thumbnail" class="yt-simple-endpoint inline-block style-scope ytd-thumbnail" tabindex="-1"',row.title,
      `<yt-image class="style-scope ytd-thumbnail">${poster(row)}</yt-image>
        <ytd-thumbnail-overlay-time-status-renderer class="ytdThumbnailOverlayTimeStatusRendererHost style-scope ytd-thumbnail"><span class="ytBadgeShapeText">0:15</span></ytd-thumbnail-overlay-time-status-renderer>`)
    const heading = anchor("selectItem",id,`id="video-title" class="yt-simple-endpoint style-scope ytd-video-renderer" title="${title}" aria-label="${title}"`,row.title,title)
    const menu = `<div id="menu" class="style-scope ytd-video-renderer">
      <ytd-menu-renderer class="style-scope ytd-video-renderer">
        <yt-icon-button id="button" class="dropdown-trigger style-scope ytd-menu-renderer">
          <button id="button" class="style-scope yt-icon-button" type="button" aria-label="Action menu" popovertarget="menu-${id}">
            <yt-icon class="style-scope ytd-menu-renderer">${icon("more")}</yt-icon>
          </button>
        </yt-icon-button>
        <div popover id="menu-${id}" class="yt-list-menu">
          ${toggle(row,"save","Save to Watch later","Remove from Watch later")}
          ${row.author === "You" ? "" : button("profile","Go to channel",row.id)}
        </div>
      </ytd-menu-renderer></div>`
    return `<ytd-video-renderer class="style-scope ytd-item-section-renderer" ${attributes(row)} data-index="${index}" data-views="${viewCount(row)}" data-unwatched="${!viewCount(row)}">
      <div id="dismissible" class="style-scope ytd-video-renderer">
        <ytd-thumbnail class="style-scope ytd-video-renderer">${thumb}${holder}</ytd-thumbnail>
        <div class="text-wrapper style-scope ytd-video-renderer">
          <div id="meta" class="style-scope ytd-video-renderer">
            <div id="title-wrapper" class="style-scope ytd-video-renderer"><h3 class="title-and-badge style-scope ytd-video-renderer">${heading}</h3>${menu}</div>
            <ytd-video-meta-block class="style-scope ytd-video-renderer"><div id="metadata" class="style-scope ytd-video-meta-block"><div id="metadata-line" class="style-scope ytd-video-meta-block">${views(row)} · 15 sec</div></div></ytd-video-meta-block>
          </div><div id="channel-info" class="style-scope ytd-video-renderer">${badge}<ytd-channel-name id="channel-name" class="long-byline style-scope ytd-video-renderer">${byline}</ytd-channel-name></div>
          <p class="metadata-snippet-text style-scope ytd-video-renderer">${esc(row.body)}</p></div></div></ytd-video-renderer>`
  }
  function viewCount(row: Item) {
    return s.history.filter(e => e.target === row.id && e.kind === "play").length
  }
  function views(row: Item) {
    const count = viewCount(row)
    return count + (count === 1 ? " view" : " views")
  }
  function lockup(row: Item, grid: boolean) {
    const id = "film-" + esc(row.id)
    const title = esc(row.title)
    const card = grid ? "ytLockupViewModelVertical ytLockupViewModelRichGridLegacyMargin" : "ytLockupViewModelHorizontal ytLockupViewModelCompact ytLockupViewModelUpdatedCompactPadding"
    const image = anchor("selectItem",id,'class="ytLockupViewModelContentImage" tabindex="-1"',row.title,
      `<yt-thumbnail-view-model class="ytThumbnailViewModelHost ytThumbnailViewModelAspectRatio16By9 ytThumbnailViewModel${grid ? "Large" : "Medium"}">
        <div class="ytThumbnailViewModelImage">${poster(row)}</div>
        <yt-thumbnail-bottom-overlay-view-model class="ytThumbnailBottomOverlayViewModelHost"><yt-thumbnail-badge-view-model class="ytThumbnailBadgeViewModelHost ytThumbnailBottomOverlayViewModelBadge"><div class="ytBadgeShapeText">0:15</div></yt-thumbnail-badge-view-model></yt-thumbnail-bottom-overlay-view-model>
      </yt-thumbnail-view-model>`)
    const heading = anchor("selectItem",id,`class="ytLockupMetadataViewModelTitle" aria-label="${title}"`,row.title,
      `<span class="ytAttributedStringHost ytAttributedStringWhiteSpacePreWrap" role="text">${title}</span>`)
    const holder = button("selectItem",row.title,row.id).replace("<form ",`<form hidden id="${id}" `)
    return `<yt-lockup-view-model class="${grid ? "ytd-rich-item" : "ytd-item-section"}-renderer lockup ytLockupViewModelWrapper">
      <div class="ytLockupViewModelHost ${card} ytLockupViewModelFlexNone">${image}
        <div class="ytLockupViewModelMetadata"><yt-lockup-metadata-view-model class="ytLockupMetadataViewModelHost">
          <div class="ytLockupMetadataViewModelTextContainer">
            <h3 class="ytLockupMetadataViewModelHeadingReset">${heading}</h3>
            <div class="ytLockupMetadataViewModelMetadata"><yt-content-metadata-view-model class="ytContentMetadataViewModelHost ytContentMetadataViewModelMediumText">
              ${grid ? "" : person(row)}<div class="ytContentMetadataViewModelMetadataRow">${views(row)}</div>
            </yt-content-metadata-view-model></div>
          </div>
        </yt-lockup-metadata-view-model></div>
      </div>${holder}</yt-lockup-view-model>`
  }
  function uploads(videos: Item[]) {
    const choices = ["Latest","Popular","Oldest"].map((label,i) =>
      `<div class="ytChipBarViewModelChipWrapper" role="presentation"><chip-view-model class="ytChipViewModelHost" role="presentation">
        <chip-shape class="ytChipShapeHost" role="presentation"><button type="button" class="ytChipShapeButtonReset" role="tab" aria-label="${label}" aria-selected="${!i}" tabindex="${i ? -1 : 0}" data-sort="${label}">
          <div class="ytChipShapeChip${i ? "" : " ytChipShapeActive"} ytChipShapeOnlyTextPadding"><div class="ytChipShapeText">${label}</div></div>
        </button></chip-shape></chip-view-model></div>`).join("")
    const cards = videos.map((row,i) => `<ytd-rich-item-renderer class="style-scope ytd-rich-grid-renderer" ${attributes(row)} data-index="${i}" data-views="${viewCount(row)}">
      <div id="content" class="style-scope ytd-rich-item-renderer">${lockup(row,true)}</div></ytd-rich-item-renderer>`).join("")
    return `<ytd-rich-grid-renderer class="style-scope ytd-two-column-browse-results-renderer">
      <div id="header" class="style-scope ytd-rich-grid-renderer"><chip-bar-view-model class="ytChipBarViewModelHost ytd-rich-grid-renderer chip-bar">
        <div class="ytChipBarViewModelChipBarScrollContainer" role="tablist" aria-label="Sort videos">${choices}</div>
      </chip-bar-view-model></div>
      <div id="contents" class="style-scope ytd-rich-grid-renderer">${cards}</div></ytd-rich-grid-renderer>`
  }
  function films(rows: Item[]) {
    return `<ytd-two-column-search-results-renderer class="style-scope ytd-search"><ytd-section-list-renderer id="primary" class="style-scope ytd-two-column-search-results-renderer">
      <div id="contents" class="style-scope ytd-section-list-renderer"><ytd-item-section-renderer class="style-scope ytd-section-list-renderer">
        <div id="contents" class="style-scope ytd-item-section-renderer">${rows.map(film).join("") || fallback}</div>
      </ytd-item-section-renderer></div></ytd-section-list-renderer></ytd-two-column-search-results-renderer>`
  }
  function watch(row: Item) {
    const now = playing(s) === row.id
    const seek = '<input type="range" aria-label="Seek" max="15" step="0.01" value="0">'
    const speed = '<select aria-label="Playback speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>'
    const tools = `<div class="video-tools"><span data-elapsed>0:00</span>${seek}${speed}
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
    const resume = localControl("play","Play")
      .replace('<button type="submit"','<button type="submit" form="yt-operation" class="ytp-large-play-button ytp-button" title="Play" aria-label="Play"')
      .replace(">Play</button>",() => `>${graphic("youtube-play")}</button>`)
    const cue = now ? "" : `<div class="ytp-cued-thumbnail-overlay"><div class="ytp-cued-thumbnail-overlay-image">${poster(row)}</div>${resume}</div>`
    const volume = `<span class="ytp-volume-area"><div class="ytp-mute-button">
      <button type="button" class="ytp-volume-icon ytp-button" aria-label="Unmute (m)" title="Unmute (m)">${icon("muted")}${icon("volume")}</button>
      </div><input type="range" class="ytp-volume-panel" aria-label="Volume" min="0" max="100" value="0"></span>`
    const clock = `<div class="ytp-time-display notranslate"><div class="ytp-time-wrapper ytp-time-wrapper-delhi"><div class="ytp-time-contents">
      <span class="ytp-time-current" data-elapsed>0:00</span><span class="ytp-time-separator"> / </span><span class="ytp-time-duration">0:15</span>
    </div></div></div>`
    const theater = '<svg aria-hidden="true" viewBox="0 0 48 40"><path fill="currentColor" fill-rule="evenodd" d="M16 11h16a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H16a3 3 0 0 1-3-3V14a3 3 0 0 1 3-3Zm0 2a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V14a1 1 0 0 0-1-1Z"/></svg>'
    const bar = `<div class="ytp-chrome-bottom">
      <div class="ytp-progress-bar-container">
        <div class="ytp-progress-bar" role="slider" aria-label="Seek slider" tabindex="0" aria-valuemin="0" aria-valuemax="15" aria-valuenow="0">
          ${seek.replace("<input ",'<input tabindex="-1" ')}
        </div>
      </div>
      <div class="ytp-chrome-controls">
        <div class="ytp-left-controls">${play}${volume}${clock}</div>
        <div class="ytp-right-controls">
          <div class="ytp-right-controls-left">
            <button type="button" class="ytp-button ytp-settings-button" aria-label="Settings" title="Settings" aria-expanded="false" aria-haspopup="true" aria-controls="ytp-id-5">${icon("settings")}</button>
          </div>
          <div class="ytp-right-controls-right">
            <button type="button" class="ytp-size-button ytp-button" aria-label="Theater mode (t)" title="Theater mode (t)">${theater}</button>
            <button type="button" class="ytp-fullscreen-button ytp-button" aria-label="Full screen (f)" title="Full screen (f)" data-full>${graphic("youtube-full")}</button>
          </div>
        </div>
      </div>
    </div>
    <div id="ytp-id-5" class="ytp-popup ytp-settings-menu" hidden><label class="ytp-menuitem">Playback speed ${speed}</label></div>`
    const player = `<div id="movie_player" class="html5-video-player" tabindex="-1" aria-label="YouTube Video Player" data-playing="${now}">${cue}${media}${bar}</div>`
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
        <div id="secondary" class="style-scope ytd-watch-flexy" aria-label="Up next"><ytd-item-section-renderer class="style-scope ytd-watch-next-secondary-results-renderer"><div id="contents" class="style-scope ytd-item-section-renderer">
          ${all.filter(r => r.id !== row.id).map(r => lockup(r,false)).join("")}
        </div></ytd-item-section-renderer></div>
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
          <div class="ytPageHeaderViewModelContent"><div><div class="ytPageHeaderViewModelHeadline">
            <yt-decorated-avatar-view-model class="ytDecoratedAvatarViewModelHost ytPageHeaderViewModelHeadlineImage"><yt-avatar-shape>${avatar(row)}</yt-avatar-shape></yt-decorated-avatar-view-model>
            <div class="ytPageHeaderViewModelHeadlineInfo">
              <yt-dynamic-text-view-model class="ytPageHeaderViewModelTitle ytPageHeaderViewModelTitleLarge dynamicTextViewModelHost">
                <h1 class="dynamicTextViewModelH1"><span class="ytAttributedStringHost ytAttributedStringWhiteSpacePreWrap">${name}</span></h1>
              </yt-dynamic-text-view-model>
              <yt-content-metadata-view-model class="ytPageHeaderViewModelContentMetadata ytContentMetadataViewModelHost">
                <div class="ytContentMetadataViewModelMetadataRow"><strong>@${handle(name)}</strong> · ${active(row,"follow") ? "1 subscriber" : "No subscribers"} · ${videos.length} videos</div>
              </yt-content-metadata-view-model>
              <yt-description-preview-view-model class="ytDescriptionPreviewViewModelHost ytPageHeaderViewModelDescription">
                <truncated-text class="ytTruncatedTextHost ytTruncatedTextMediumText"><truncated-text-content class="ytTruncatedTextTruncatedTextContent">${esc(row.body)}</truncated-text-content></truncated-text>
              </yt-description-preview-view-model>
              <yt-flexible-actions-view-model><div class="ytFlexibleActionsViewModelAction"><button-view-model class="ytSpecButtonViewModelHost">${subscribe(row)}</button-view-model></div></yt-flexible-actions-view-model>
            </div>
          </div></div></div>
        </yt-page-header-view-model></yt-page-header-renderer></div></div><tp-yt-app-toolbar class="style-scope ytd-tabbed-page-header"><div id="tabs-container" class="style-scope ytd-tabbed-page-header"><div id="tabs-inner-container" class="style-scope ytd-tabbed-page-header">
        <tp-yt-paper-tabs role="tablist" id="tabs" class="style-scope ytd-tabbed-page-header" tabindex="0">
          <div id="tabsContainer" class="style-scope tp-yt-paper-tabs"><div id="tabsContent" class="tabs-content scrollable style-scope tp-yt-paper-tabs">
            <yt-tab-group-shape class="tabGroupShapeHost tabGroupShapeOverflowHidden"><div class="tabGroupShapeTabs">
              <yt-tab-shape class="ytTabShapeHost ytTabShapeHostClickable" role="tab" tabindex="0" aria-selected="true" data-filter="all"><div class="ytTabShapeTab">Videos</div><div class="ytTabShapeTabBar"></div></yt-tab-shape>
              <yt-tab-shape class="ytTabShapeHost ytTabShapeHostClickable" role="tab" tabindex="-1" aria-selected="false" data-filter="like"><div class="ytTabShapeTab">Liked</div><div class="ytTabShapeTabBar"></div></yt-tab-shape>
            </div></yt-tab-group-shape>
          </div></div>
        </tp-yt-paper-tabs>
      </div></div></tp-yt-app-toolbar></div></tp-yt-app-header></div></tp-yt-app-header-layout></ytd-tabbed-page-header></div>${uploads(videos)}</ytd-browse>`
  }
  const post = form("post","Post",`<input name="detail" type="text" required maxlength="160" aria-label="Title" placeholder="Title"><textarea name="text" required maxlength="1500" rows="4" aria-label="Description" placeholder="Description"></textarea>`,"stack panel")
  const composer = post ? `<section id="video-post" aria-label="Create a post">${post.replace("</form>",() => iconLink("#","Close","close") + "</form>")}</section>` : ""
  const empty = `<p hidden data-filter-empty class="empty">${icon("video")}No videos</p>`
  function panel() {
    if (s.view === "profile" && selected) return profile(selected) + empty
    if (s.view === "item" && selected) return watch(selected)
    if (s.view !== "home") return `<div class="video-mail">${c.area()}</div>`
    if (short) return `${c.shortcuts()}${c.query}${gallery(matches)}${empty}${composer}`
    const filters = [["all","All"],["follow","Subscriptions"],["unwatched","Unwatched"],["save","Watch later"],["like","Liked videos"]].map(([key,label],i) =>
      `<yt-chip-cloud-chip-renderer class="style-scope yt-chip-cloud-renderer${i ? "" : " iron-selected"}">
        <div id="chip-shape-container" class="style-scope yt-chip-cloud-chip-renderer"><chip-shape class="ytChipShapeHost" role="presentation">
          <button type="button" role="tab" class="ytChipShapeButtonReset" data-filter="${key}" aria-selected="${!i}" tabindex="${i ? -1 : 0}">
            <div class="ytChipShapeChip${i ? "" : " ytChipShapeActive"} ytChipShapeOnlyTextPadding"><div class="ytChipShapeText">${label}</div></div>
          </button>
        </chip-shape></div></yt-chip-cloud-chip-renderer>`).join("")
    const sort = `<div id="filter-button" class="style-scope ytd-search-header-renderer">
      <ytd-button-renderer class="style-scope ytd-search-header-renderer"><yt-button-shape>
        <button type="button" aria-label="Search filters" popovertarget="yt-filters"><div class="ytSpecButtonShapeNextButtonTextContent ytSpecButtonShapeNextElevatedContent"><span class="ytAttributedStringHost ytAttributedStringWhiteSpaceNoWrap" role="text">Filters</span></div>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 7h3m6 0h11M2 17h11m6 0h3"/><circle cx="8" cy="7" r="3"/><circle cx="16" cy="17" r="3"/></svg></button>
      </yt-button-shape></ytd-button-renderer>
      <div popover id="yt-filters" class="yt-list-menu">
        <strong>Sort by</strong>
        <button type="button" data-sort="Relevance" aria-pressed="true">Relevance</button>
        <button type="button" data-sort="View count" aria-pressed="false">View count</button>
      </div></div>`
    return `<ytd-search><div id="container" class="style-scope ytd-search">
      <div id="header" class="style-scope ytd-search"><ytd-search-header-renderer class="style-scope ytd-search">
        <div id="chip-bar" class="style-scope ytd-search-header-renderer"><yt-chip-cloud-renderer class="style-scope ytd-search-header-renderer">
          <div id="container" class="style-scope yt-chip-cloud-renderer"><div id="scroll-container" class="style-scope yt-chip-cloud-renderer">
            <iron-selector id="chips" class="style-scope yt-chip-cloud-renderer" role="tablist" aria-label="Filter videos">${filters}</iron-selector>
          </div>${c.query}</div>
        </yt-chip-cloud-renderer></div>${sort}
      </ytd-search-header-renderer></div>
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
  const logo = `<div id="start"><yt-icon-button id="guide-button" class="style-scope ytd-masthead"><button id="button" class="style-scope yt-icon-button"${tip("Guide")} type="button" aria-expanded="false" data-video-guide>${icon("menu")}</button></yt-icon-button>
    <ytd-topbar-logo-renderer id="logo" class="style-scope ytd-masthead">${destination}</ytd-topbar-logo-renderer>${back}</div>`
  const clear = `<div class="ytSearchboxComponentClearButtonWrapper"${s.query ? "" : " hidden"}>
    <button type="button" class="ytSearchboxComponentClearButton" aria-label="Clear search query">
      <span class="ytIconWrapperHost ytSearchboxComponentClearButtonIcon"><span class="yt-icon-shape ytSpecIconShapeHost"><div>${icon("close")}</div></span></span>
    </button></div>`
  const bar = search.replace("</form>",() => "</form>" + clear)
    .replace('<ytd-masthead role="banner">',() => `<ytd-masthead role="banner"><div id="container" class="style-scope ytd-masthead">${logo}`)
    .replace("</ytd-masthead>",() => `<div id="end">${create}${nav}</div></div></ytd-masthead>`)
  return `<ytd-app>${bar}${panel()}</ytd-app>`
}
