import type { Item, Site } from "./catalog.ts"
import { handle, marked, playing, type Workspace } from "./workspace.ts"
import { graphic, searchIcon } from "./search.ts"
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
    const image = thumbnail(row)
    const source = row.author === "You" ? "solar" : esc(row.id)
    const clip = `<a class="css-1undbtb-7937d88b--AVideoContainer e4o3exi4" tabindex="-1" href="#${id}">
      <canvas class="css-z1uxbg-7937d88b--CanvasPlaceholder e4o3exi2" width="3" height="4" aria-hidden="true"></canvas>
      <div class="css-q9lvej-7937d88b--DivPlayerContainer e4o3exi5">
        <div data-e2e="explore-waterfall-static-cover" class="css-1r254a0-7937d88b--DivCover e4o3exi3"><div class="e4o3exi18 css-x1w1no-7937d88b--Box-7937d88b--StyledStaticVideoCover etuqjjj0">
          ${image ? `<span><picture>${image}</picture></span>` : poster(row)}
        </div></div>
        <video aria-hidden="true" muted loop playsinline preload="none" data-tt-preview="/media/${source}.webm"></video>
      </div></a>`
    const overlay = localControl("selectItem","Watch in full screen")
      .replace('<button type="submit"',() => `<div role="button" data-e2e="explore-item" tabindex="0" aria-label="Watch in full screen" class="css-199xmpd-7937d88b--DivContainer-7937d88b--StyledDivContainerV2 e1g2vm160" data-submit="${id}"`)
      .replace("Watch in full screen</button>",() => `<div><div class="css-8ibw6c-7937d88b--DivWrapper e1wv0r561">${clip}</div></div></div>`)
    const label = active(row,"like") ? "Unlike" : "Like"
    const heart = toggle(row,"like","Like","Unlike")
      .replace('<button type="submit"',() => `<button type="submit" aria-label="${label} ${title}" aria-pressed="${active(row,"like")}"`)
      .replace(">" + label + "</button>",() => `>${icon("heart")}</button>`)
    const plays = s.history.filter(event => event.target === row.id && event.kind === "play").length
    return `<div ${attributes(row)} data-tt-index="${i}" data-tt-plays="${plays}">
      <div id="grid-item-container-${i}" class="css-h05c1w-7937d88b--DivItemContainerV2 e4o3exi7">
        ${overlay}<div class="tt-quick-like">${heart}</div>
        <h3 title="${title}">${select}</h3>${creator(row)}<p>${esc(row.body)}</p></div></div>`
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
    const heading = anchor("selectItem",id,`id="video-title" class="yt-simple-endpoint style-scope ytd-video-renderer" title="${title}" aria-label="${title}"`,row.title,
      `<yt-formatted-string class="style-scope ytd-video-renderer">${title}</yt-formatted-string>`)
    const status = `<ytd-badge-supported-renderer class="style-scope ytd-video-renderer"><yt-badge-supported-renderer class="style-scope ytd-badge-supported-renderer"><span class="sr-only">${viewCount(row) ? "Watched" : "Unwatched"}</span></yt-badge-supported-renderer></ytd-badge-supported-renderer>`
    const menu = `<div id="menu" class="style-scope ytd-video-renderer">
      <ytd-menu-renderer class="style-scope ytd-video-renderer">
        <div id="top-level-buttons-computed" class="top-level-buttons style-scope ytd-menu-renderer">
          <span id="actions-${id}" class="sr-only">${title}${active(row,"save") ? ", saved to Watch later" : ""}</span>
        </div>
        <div id="flexible-item-buttons" class="style-scope ytd-menu-renderer">
          <div popover id="menu-${id}" class="yt-list-menu">
            ${toggle(row,"save","Save to Watch later","Remove from Watch later")}
            ${row.author === "You" ? "" : button("profile","Go to channel",row.id)}
          </div>
        </div>
        <yt-icon-button id="button" class="dropdown-trigger style-scope ytd-menu-renderer">
          <button id="button" class="style-scope yt-icon-button" type="button" aria-label="Action menu" aria-describedby="actions-${id}" popovertarget="menu-${id}">
            <yt-icon class="style-scope ytd-menu-renderer">${icon("more")}</yt-icon>
          </button>
        </yt-icon-button>
      </ytd-menu-renderer></div>`
    return `<ytd-video-renderer class="style-scope ytd-item-section-renderer" ${attributes(row)} data-index="${index}" data-views="${viewCount(row)}" data-unwatched="${!viewCount(row)}">
      <div id="dismissible" class="style-scope ytd-video-renderer">
        <ytd-thumbnail class="style-scope ytd-video-renderer">${thumb}${holder}</ytd-thumbnail>
        <div class="text-wrapper style-scope ytd-video-renderer">
          <div id="meta" class="style-scope ytd-video-renderer">
            <div id="title-wrapper" class="style-scope ytd-video-renderer"><h3 class="title-and-badge style-scope ytd-video-renderer">${status}${heading}</h3>${menu}</div>
            <ytd-video-meta-block class="style-scope ytd-video-renderer"><div id="metadata" class="style-scope ytd-video-meta-block"><div id="metadata-line" class="style-scope ytd-video-meta-block">${views(row)} · 15 sec</div></div></ytd-video-meta-block>
          </div><div id="channel-info" class="style-scope ytd-video-renderer">${badge}
            <div id="avatar" class="style-scope ytd-video-renderer" hidden>${avatar(row)}</div>
            <div id="attributed-channel-name" class="style-scope ytd-video-renderer sr-only">@${handle(esc(row.author))}</div>
            <ytd-channel-name id="channel-name" class="long-byline style-scope ytd-video-renderer"><div id="container" class="style-scope ytd-channel-name"><div id="text-container" class="style-scope ytd-channel-name">${byline}</div></div></ytd-channel-name></div>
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
    const card = grid ? `ytLockupViewModelVertical content-id-${esc(row.id)} ytLockupViewModelRichGridLegacyMargin`
      : `ytLockupViewModelHorizontal content-id-${esc(row.id)} ytLockupViewModelCompact ytLockupViewModelUpdatedCompactPadding`
    const image = anchor("selectItem",id,'class="ytLockupViewModelContentImage" tabindex="-1"',row.title,
      `<yt-thumbnail-view-model class="ytThumbnailViewModelHost ytThumbnailViewModelAspectRatio16By9 ytThumbnailViewModel${grid ? "Large" : "Medium"}">
        <div class="ytThumbnailViewModelImage">${poster(row)}</div>
        <yt-thumbnail-bottom-overlay-view-model class="ytThumbnailBottomOverlayViewModelHost"><yt-thumbnail-badge-view-model class="ytThumbnailBadgeViewModelHost ytThumbnailBottomOverlayViewModelBadge"><div class="ytBadgeShapeText">0:15</div></yt-thumbnail-badge-view-model></yt-thumbnail-bottom-overlay-view-model>
      </yt-thumbnail-view-model>`)
    const heading = anchor("selectItem",id,`class="ytLockupMetadataViewModelTitle" aria-label="${title}"`,row.title,
      `<span class="ytAttributedStringHost ytAttributedStringWhiteSpacePreWrap" role="text">${title}</span>`)
    const holder = button("selectItem",row.title,row.id).replace("<form ",`<form hidden id="${id}" `)
    return `<yt-lockup-view-model class="${grid ? "ytd-rich-item" : "ytd-item-section"}-renderer lockup ytLockupViewModelWrapper">
      <div class="ytLockupViewModelHost ${card} ytLockupViewModelFlexNone${grid ? "" : " ytLockupViewModelResponsiveTypography"}">
        <yt-touch-feedback-shape aria-hidden="true" class="ytSpecTouchFeedbackShapeHost ytSpecTouchFeedbackShapeTouchResponse ytSpecTouchFeedbackShapeThumbnailSize${grid ? "Large" : "Medium"} ytSpecTouchFeedbackShapeTriggerEvents"><div class="ytSpecTouchFeedbackShapeHoverEffect"></div></yt-touch-feedback-shape>
        ${image}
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
    const cards = videos.map((row,i) => `<ytd-rich-item-renderer class="style-scope ytd-rich-grid-renderer" data-featured="${i === 0}" data-video-text="${esc(row.title + " " + row.body)}" ${attributes(row)} data-index="${i}" data-views="${viewCount(row)}">
      <div id="content" class="style-scope ytd-rich-item-renderer">${lockup(row,true)}</div></ytd-rich-item-renderer>`).join("")
    return `<ytd-rich-grid-renderer class="style-scope ytd-two-column-browse-results-renderer" id="channel-videos" tabindex="-1" aria-describedby="channel-summary" role="region" aria-label="Channel videos">
      <div id="header" class="style-scope ytd-rich-grid-renderer"><chip-bar-view-model class="ytChipBarViewModelHost ytd-rich-grid-renderer chip-bar">
        <div class="ytChipBarViewModelChipBarScrollContainer" role="tablist" aria-label="Sort videos" aria-describedby="sort-help">${choices}</div>
      </chip-bar-view-model></div>
      <div id="big-yoodle" class="style-scope ytd-rich-grid-renderer" hidden></div>
      <div id="masthead-ad" class="style-scope ytd-rich-grid-renderer" hidden></div>
      <div id="title-container" class="style-scope ytd-rich-grid-renderer"><h2 hidden data-featured-heading>Featured video</h2></div>
      <div id="footer" class="style-scope ytd-rich-grid-renderer"><span class="sr-only" role="status" data-sort-status>Sorted by Latest</span></div>
      <div id="contents" class="style-scope ytd-rich-grid-renderer" aria-live="polite">${cards}</div>${empty}</ytd-rich-grid-renderer>`
  }
  function itemSection(rows: Item[],related: boolean) {
    const scope = related ? "ytd-watch-next-secondary-results-renderer" : "ytd-section-list-renderer"
    const label = related ? "More videos" : s.query ? "Video results" : "Recommended videos"
    const cards = related ? rows.map(r => lockup(r,false)).join("") : rows.map(film).join("")
    return `<ytd-item-section-renderer class="style-scope ${scope}">
      <div id="header" class=" style-scope ytd-item-section-renderer style-scope ytd-item-section-renderer"><h2 class="sr-only">${label}</h2></div>
      <div id="spinner-container" class="style-scope ytd-item-section-renderer"><span class="sr-only" role="status" data-video-count>${rows.length} ${rows.length === 1 ? "video" : "videos"}</span></div>
      <div id="contents" class=" style-scope ytd-item-section-renderer style-scope ytd-item-section-renderer">${cards || fallback}</div>
    </ytd-item-section-renderer>`
  }
  function films(rows: Item[]) {
    return `<ytd-two-column-search-results-renderer class="style-scope ytd-search">
      <div id="primary" class="style-scope ytd-two-column-search-results-renderer">
      <ytd-section-list-renderer class="style-scope ytd-two-column-search-results-renderer">
      <div id="header-container" class="style-scope ytd-section-list-renderer">
        <div id="sub-menu" class="style-scope ytd-section-list-renderer"><ytd-search-sub-menu-renderer class="style-scope ytd-section-list-renderer">
          <div id="filter-menu" class="style-scope ytd-search-sub-menu-renderer">
            <div popover id="yt-filters" class="yt-list-menu">
              <strong>Sort by</strong>
              <button type="button" data-sort="Relevance" aria-pressed="true">Relevance</button>
              <button type="button" data-sort="View count" aria-pressed="false">View count</button>
            </div>
          </div>
        </ytd-search-sub-menu-renderer></div>
      </div>
      <div id="contents" class="style-scope ytd-section-list-renderer">${itemSection(rows,false)}</div>
      </ytd-section-list-renderer></div></ytd-two-column-search-results-renderer>`
  }
  function watch(row: Item) {
    const now = playing(s) === row.id
    const seek = '<input type="range" aria-label="Seek" max="15" step="0.01" value="0">'
    const speed = '<select aria-label="Playback speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>'
    const tools = `<div class="video-tools"><input data-elapsed type="text" readonly tabindex="-1" aria-label="Elapsed time" value="0:00" size="4">${seek}${speed}
      <button type="button"${tip("Full screen")} data-full>${icon("fullscreen")}</button>
    </div>`
    const stage = short ? `<div id="player" class="html5-video-player" data-playing="${now}">${now ? "" : poster(row)}${c.media(row)}${now ? tools : ""}</div>` : ""
    const reactions = c.socialTools(row)
    const toolbar = reactions.slice(0,reactions.indexOf("</div>") + 6)
    const byline = `<div class="video-actions">${creator(row)}${subscribe(row)}</div>`
    const title = `<h2>${esc(row.title)}</h2>`
    const description = `<p class="description">${esc(row.body)}</p>`
    if (short) {
      const index = all.indexOf(row)
      const move = (delta: number,label: string,key: IconName) => {
        const adjacent = all[index + delta]
        if (!adjacent) return ""
        return iconize(button("selectItem",label,adjacent.id),label,key)
      }
      return `<section class="video-modal" data-e2e="browse-video">
        <div class="tt-viewer">${stage}<div class="tt-adjacent">${move(-1,"Previous video","previous")}${move(1,"Next video","next")}</div></div>
        <div class="browse-comments">${byline}${title}${description}${toolbar}${comments(row)}</div></section>`
    }
    const subscription = subscribe(row)
    const control = subscription.match(/<button [^]*?<\/button>/)?.[0] ?? ""
    const request = subscription.replace(control,"").replace("<form ",'<form hidden id="yt-subscribe" ')
    const verb = active(row,"follow") ? "Unsubscribe from" : "Subscribe to"
    const shaped = control.replace('<button type="submit"',() => `<button type="submit" form="yt-subscribe" aria-label="${verb} ${esc(row.author)}"`)
      .replace(/>([^<]+)<\/button>/,'><div class="ytSpecButtonShapeNextButtonTextContent ytSpecButtonShapeNextElevatedContent"><span class="ytAttributedStringHost ytAttributedStringWhiteSpaceNoWrap" role="text">$1</span></div></button>')
    const owner = `<div id="owner" class="item style-scope ytd-watch-metadata">
      <ytd-video-owner-renderer class="style-scope ytd-watch-metadata">
        <yt-img-shadow id="avatar" class="style-scope ytd-video-owner-renderer no-transition">${avatar(row)}</yt-img-shadow>
        <div id="upload-info" class="style-scope ytd-video-owner-renderer">
          <ytd-channel-name id="channel-name" class="style-scope ytd-video-owner-renderer">${person(row)}</ytd-channel-name>
          <yt-formatted-string id="owner-sub-count" class="style-scope ytd-video-owner-renderer">${active(row,"follow") ? "1 subscriber" : "No subscribers"}</yt-formatted-string>
        </div>
      </ytd-video-owner-renderer>
      ${control ? `<div id="subscribe-button" class="style-scope ytd-watch-metadata">
        <ytd-subscribe-button-renderer class="style-scope ytd-watch-metadata">
          <yt-smartimation class="style-scope ytd-subscribe-button-renderer ytSmartImationsHost ytSmartImationsEnableMasking">
            <div class="ytSmartImationsContent"><yt-button-shape id="subscribe-button-shape" class="style-scope ytd-subscribe-button-renderer">${shaped}</yt-button-shape></div>
          </yt-smartimation>
        </ytd-subscribe-button-renderer>
        ${request}</div>` : ""}</div>`
    const label = now ? "Pause" : "Play"
    const glyph = now ? icon("pause") : graphic("youtube-play")
    const play = localControl(now ? "pause" : "play",label)
      .replace('<button type="submit"',`<button type="submit" form="yt-operation" class="ytp-play-button ytp-button" aria-label="${label} (k)" title="${label} (k)"`)
      .replace(">" + label + "</button>",() => `>${glyph}<span class="only-at">${label}</span></button>`)
    const media = c.media(row).replace("<form ",'<form hidden id="yt-operation" ')
      .replace(/<button[^>]*>[^]*?<\/button>/,"")
      .replace('<section class="player" aria-label="Media player">',"").replace("</section>","")
      .replace("<video ", '<video class="video-stream html5-main-video" tabindex="-1" ')
    const stream = media.match(/<video [^>]*><\/video>/)?.[0] ?? ""
    const operation = media.match(/<form [^]*?<\/form>/)?.[0] ?? ""
    const status = media.replace(stream,"").replace(operation,"")
    const resume = localControl("play","Play")
      .replace('<button type="submit"','<button type="submit" form="yt-operation" class="ytp-large-play-button ytp-button" title="Play" aria-label="Play"')
      .replace(">Play</button>",() => `>${graphic("youtube-play")}</button>`)
    const cue = now ? "" : `<div class="ytp-cued-thumbnail-overlay"><div class="ytp-cued-thumbnail-overlay-image">${poster(row)}</div>${resume}</div>`
    const unmute = stream ? `<button type="button" class="ytp-unmute ytp-popup ytp-button" aria-label="Unmute">${icon("muted")}<span class="ytp-unmute-text">Unmute</span></button>` : ""
    const captions = `<div id="ytp-caption-window-container" class="ytp-caption-window-container" hidden data-cues="${esc(JSON.stringify([[0,5,row.title],[5,15,row.body]]))}"><span class="ytp-caption-segment"></span></div>`
    const settingsMenu = `<div id="ytp-id-5" class="ytp-popup ytp-settings-menu" hidden>
      <div class="ytp-popup-content"><div class="ytp-panel"><div class="ytp-panel-menu" role="group" aria-label="Player settings"><label class="ytp-menuitem">Playback speed ${speed}</label></div></div></div>
    </div>`
    const expand = '<svg aria-hidden="true" viewBox="0 0 48 40"><path fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="m17 23 7-7 7 7"/></svg>'
    const closedCaptions = '<svg aria-hidden="true" viewBox="0 0 48 40" fill="none" stroke="currentColor" stroke-width="2"><rect x="13" y="11" width="22" height="18" rx="3"/><path d="M22.5 17.5a3 3 0 1 0 0 5M30.5 17.5a3 3 0 1 0 0 5"/></svg>'
    const volume = `<span class="ytp-volume-area"><div class="ytp-mute-button">
      <button type="button" class="ytp-volume-icon ytp-button" aria-label="Unmute (m)" title="Unmute (m)">${icon("muted")}${icon("volume")}</button>
      </div><input type="range" class="ytp-volume-panel" aria-label="Volume" min="0" max="100" value="0"></span>`
    const clock = `<div class="ytp-time-display notranslate"><div class="ytp-time-wrapper ytp-time-wrapper-delhi"><div class="ytp-time-contents">
      <span class="ytp-time-current" data-elapsed>0:00</span><span class="ytp-time-separator"> / </span><span class="ytp-time-duration">0:15</span>
    </div></div></div>`
    const theater = '<svg aria-hidden="true" viewBox="0 0 48 40"><path fill="currentColor" fill-rule="evenodd" d="M16 11h16a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H16a3 3 0 0 1-3-3V14a3 3 0 0 1 3-3Zm0 2a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V14a1 1 0 0 0-1-1Z"/></svg>'
    const bar = `<div class="ytp-chrome-bottom">
      <div class="ytp-progress-bar-container">
        <div class="ytp-heat-map-container" aria-hidden="true"><div class="ytp-heat-map-chapter"></div></div>
        <div id="seek-slider" class="ytp-progress-bar" role="slider" aria-label="Seek slider" aria-describedby="seek-keys" tabindex="0" aria-valuemin="0" aria-valuemax="15" aria-valuenow="0">
          <div class="ytp-chapters-container" aria-hidden="true"><div class="ytp-chapter-hover-container ytp-exp-chapter-hover-container">
            <div class="ytp-progress-list ytp-progress-bar-start">
              <div class="ytp-play-progress ytp-swatch-background-color"></div>
              <div class="ytp-load-progress"></div>
            </div>
          </div></div>
          <div class="ytp-scrubber-container">${seek.replace("<input ",'<input tabindex="-1" ')}</div>
        </div>
        <div class="ytp-fine-scrubbing-container" aria-hidden="true"><span class="ytp-unified-seek-text">0:00</span></div>
      </div>
      <div class="ytp-chrome-controls">
        <div class="ytp-left-controls">${play}${volume}${clock}</div>
        <div class="ytp-right-controls">
          <div class="ytp-right-controls-left">
            <button type="button" class="ytp-expand-right-bottom-section-button ytp-button" aria-label="More controls" title="More controls" aria-expanded="false">${expand}</button>
            <button type="button" class="ytp-button ytp-autonav-toggle delhi-fast-follow-autonav-toggle" role="switch" aria-checked="false" aria-label="Autoplay" title="Autoplay is off"><div class="ytp-autonav-toggle-button-container"><div class="ytp-autonav-toggle-button"></div></div></button>
            <button type="button" class="ytp-subtitles-button ytp-button" aria-label="Subtitles/closed captions (c)" title="Subtitles/closed captions (c)" aria-keyshortcuts="c" aria-pressed="false" aria-controls="ytp-caption-window-container"><div class="ytp-subtitles-button-icon">${closedCaptions}</div></button>
            <button type="button" class="ytp-button ytp-settings-button" aria-label="Settings" aria-describedby="yt-speed" title="Settings" aria-expanded="false" aria-haspopup="true" aria-controls="ytp-id-5">${icon("settings")}</button>
          </div>
          <div class="ytp-right-controls-right">
            <button type="button" class="ytp-size-button ytp-button" aria-label="Theater mode (t)" aria-keyshortcuts="t" title="Theater mode (t)">${theater}</button>
            <div class="ytp-tooltip" aria-hidden="true">Theater mode (t)</div>
            <button type="button" class="ytp-fullscreen-button ytp-button" aria-label="Full screen (f)" title="Full screen (f)" data-full>${graphic("youtube-full")}</button>
          </div>
        </div>
      </div>
    </div>`
    const chapters = [[0,"Start"],[5,"Middle"],[10,"Final five seconds"]]
      .map(([seconds,title]) => {
        const label = `0:${String(seconds).padStart(2,"0")} ${title}`
        return `<button type="button" data-seek="${seconds}" aria-label="${label}" aria-controls="seek-slider">${label}</button>`
      }).join("")
    const later = all.filter(r=>active(r,"save"))
    const playback = `<div class="html5-video-container" role="region" aria-label="Media player" aria-describedby="microformat player-keys">${stream || '<span class="sr-only">Paused</span>'}</div>
      <div class="ytp-gradient-top" aria-hidden="true"></div>
      <div class="ytp-chrome-top" aria-hidden="true"><div class="ytp-title">${esc(row.title)}</div></div>
      ${unmute}${operation}
      <div class="ytp-overlay ytp-speedmaster-overlay" aria-hidden="true">1×</div>
      ${cue}${captions}
      <div class="ytp-volume-tooltip" aria-hidden="true">Muted</div>
      <span class="sr-only" id="player-keys">K plays or pauses. M toggles sound. C toggles captions. T changes theater mode. F toggles full screen.</span>
      <span class="sr-only" id="seek-keys">Left and right seek five seconds. Home and End jump to the start and end.</span>
      <span id="yt-speed" class="sr-only">Playback speed 1×</span>
      ${settingsMenu}
      <div class="ytp-gradient-bottom" aria-hidden="true"></div>
      ${bar}`
    const player = `<div id="movie_player" class="html5-video-player" tabindex="-1" aria-label="YouTube Video Player" data-playing="${now}">
      ${operation ? playback : poster(row)}
    </div>`
    const movie = now ? `<ytw-player-with-controls><ytw-player class="ytwPlayerComponentHost"><div class="ytwPlayerComponentPlayerContainer">${player}</div></ytw-player></ytw-player-with-controls>` : player
    const cinema = `<div id="player" class="style-scope ytd-watch-flexy">
      <div id="cinematics-container" class="style-scope ytd-watch-flexy" aria-hidden="true"><div id="cinematics" class="style-scope ytd-watch-flexy"></div></div>
      <div id="player-container-outer" class="style-scope ytd-watch-flexy"><div id="player-container-inner" class="style-scope ytd-watch-flexy">
        <div class="player-container-background style-scope ytd-watch-flexy" aria-hidden="true"></div>
        <div id="player-container" class="style-scope ytd-watch-flexy" role="complementary" aria-label="Video player">
          <ytd-player id="ytd-player" class="style-scope ytd-watch-flexy"><div id="container" class="style-scope ytd-player">${movie}</div></ytd-player>
        </div></div></div></div>`
    return `<ytd-watch-flexy class="style-scope ytd-page-manager watch-root-element hide-skeleton" role="main">
      <iron-media-query id="two-column-query" class="style-scope ytd-watch-flexy"><a class="yt-skip" href="#secondary">Skip to Up next</a></iron-media-query>
      <iron-media-query id="small-window-query" class="style-scope ytd-watch-flexy"><a class="yt-skip" href="${operation ? "#seek-slider" : "#below"}">${operation ? "Skip to seek slider" : "Skip to video details"}</a></iron-media-query>
      <iron-media-query id="large-window-query" class="style-scope ytd-watch-flexy"><a class="yt-skip" href="#below">Skip to video details</a></iron-media-query>
      <div id="microformat" class="style-scope ytd-watch-flexy"><player-microformat-renderer class="playerMicroformatRendererHost"><span class="sr-only">${esc(row.title)} · ${esc(row.author)} · 15 seconds</span></player-microformat-renderer></div>
      <div id="full-bleed-container" class="style-scope ytd-watch-flexy" aria-hidden="true"><div id="player-full-bleed-container" class="style-scope ytd-watch-flexy"></div></div>
      <div id="single-column-container" class="style-scope ytd-watch-flexy"><a class="yt-skip" href="#related">Jump to related videos</a></div>
      <div id="columns" class="style-scope ytd-watch-flexy"><div id="primary" class="style-scope ytd-watch-flexy">
        <div id="primary-inner" class="style-scope ytd-watch-flexy">${cinema}
          <div id="below" class="style-scope ytd-watch-flexy" tabindex="-1">
            <div class="attached-message style-scope ytd-watch-flexy"><a class="yt-skip" href="#comments">Skip to comments</a></div>
            <div class="box style-scope ytd-watch-flexy">
            <div id="alerts" class="style-scope ytd-watch-flexy"><output class="sr-only" data-seek-status></output></div>
            <div id="messages" class="style-scope ytd-watch-flexy">${status || (operation ? '<span class="sr-only" role="status">Playback paused</span>' : "")}</div>
            <div id="clarify-box" class="style-scope ytd-watch-flexy">${operation ? '<a class="yt-skip" href="#panels">Skip to video chapters</a>' : ""}</div>
            <div id="limited-state" class="style-scope ytd-watch-flexy"${operation ? " hidden" : ""}>Read-only preview</div>
            <ytd-watch-metadata class="watch-active-metadata style-scope ytd-watch-flexy style-scope ytd-watch-flexy">
            <div id="above-the-fold" class="style-scope ytd-watch-metadata">
              <div id="title-row" class="style-scope ytd-watch-metadata"><div id="title" class="style-scope ytd-watch-metadata">
                <h1 class="style-scope ytd-watch-metadata"><yt-formatted-string class="style-scope ytd-watch-metadata">${esc(row.title)}</yt-formatted-string></h1>
              </div></div>
              <div id="top-row" class="style-scope ytd-watch-metadata">${owner}
                <div id="actions" class="item style-scope ytd-watch-metadata">${toolbar}</div>
              </div>${description}
            </div></ytd-watch-metadata></div>
            <ytd-comments id="comments" tabindex="-1">${comments(row)}</ytd-comments>
          </div></div></div>
        <div id="secondary" class="style-scope ytd-watch-flexy" role="complementary" aria-label="Up next" tabindex="-1">
          <div id="secondary-split-scroll-spacer" class="style-scope ytd-watch-flexy"><a class="yt-skip" href="#movie_player">Jump to player</a></div>
          <div id="secondary-inner" class="box style-scope ytd-watch-flexy">
          <div id="panels" class="style-scope ytd-watch-flexy panels-transitioning" tabindex="-1">${operation ? `<details>
            <summary>Chapters</summary><div class="yt-chapter-list">${chapters}</div></details>` : ""}</div>
          <div id="chat-container" class="style-scope ytd-watch-flexy"><a href="#comments" class="yt-skip">Jump to comments</a></div>
          <ytd-playlist-panel-renderer id="playlist" class="style-scope ytd-watch-flexy">${later.length ? `<details>
            <summary>Watch later (${later.length})</summary>${later.map(r => button("selectItem","Watch " + r.title,r.id)).join("")}</details>` : ""}</ytd-playlist-panel-renderer>
          <div id="inline-panels" class="style-scope ytd-watch-flexy">${operation ? `<details><summary>Keyboard shortcuts</summary>
            <p>K plays or pauses. Left and right seek five seconds. M toggles sound. C toggles captions. T changes theater mode. F toggles full screen.</p></details>` : ""}</div>
          <div id="persistent-panel-container" class="style-scope ytd-watch-flexy"><span class="sr-only">Up next after ${esc(row.title)}</span></div>
          <div id="donation-shelf" class="style-scope ytd-watch-flexy" hidden></div>
          <div id="related" class="style-scope ytd-watch-flexy" tabindex="-1">
            <div id="related-header" class="style-scope ytd-watch-flexy"><h2 id="related-title" class="style-scope ytd-watch-flexy">Up next</h2></div>
            <div id="player-ads" class="style-scope ytd-watch-flexy" hidden></div>
            <ytd-watch-next-secondary-results-renderer class="style-scope ytd-watch-flexy">
              <div id="offer-module" class="style-scope ytd-watch-next-secondary-results-renderer" hidden></div>
              <div id="items" class="style-scope ytd-watch-next-secondary-results-renderer">
                ${itemSection(all.filter(r => r.id !== row.id),true)}
            </div></ytd-watch-next-secondary-results-renderer>
          </div></div>
        </div>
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
  function playlists(videos: Item[]) {
    const groups = new Map<string,Item[]>()
    for (const video of videos) {
      const topic = video.body.match(/#[a-z]+/gi)?.at(-1)?.slice(1)
      if (topic) groups.set(topic,[...(groups.get(topic) ?? []),video])
    }
    if (!groups.size) return ""
    const cards = [...groups].map(([topic,posts],i) => {
      const title = topic[0].toUpperCase() + topic.slice(1)
      const count = posts.length === 1 ? "1 post" : posts.length + " posts"
      const label = title + " playlist, " + count
      const cover = thumbnail(posts[0]).replace('class="art"','class="css-3vcpkk-7937d88b--ImgCover e3lvid512"')
      return anchor("selectItem","clip-" + esc(posts[0].id),`class="${i ? "css-1uf4x3f" : "css-bgwn39"} link-a11y-focus" aria-label="${label}"`,label,
        `<div class="css-j7wj4d-7937d88b--DivPlaylistCardContainer e3lvid510">
          <div class="css-1avi8lw-7937d88b--DivPlaylistCardCover e3lvid511">${cover}</div>
          <div class="css-sei38u-7937d88b--DivPlaylistInfoContainer e3lvid513">
            <p class="css-6wauqm-7937d88b--PPlaylistName e3lvid514">${title}</p><p class="css-22o3mb-7937d88b--PDesc e3lvid515">${count}</p>
          </div></div>`)
    })
    return `<div class="css-1cfhfk3-7937d88b--DivPlaylistContainer e3lvid50">
      <p class="css-sqxdq" role="heading" aria-level="2">Playlists</p>
      <div class="css-7pzi60-7937d88b--DivPlaylistUxCards e3lvid516"><div class="css-1hi5jjh-7937d88b--DivListContainer e3lvid53">
        <div class="css-1ayscf2-7937d88b--DivListInnerContainer e3lvid54">${cards.join("")}</div>
      </div></div>
      <p class="css-sqxdq" role="heading" aria-level="2">Videos</p>
    </div>`
  }
  function shortProfile(row: Item,videos: Item[]) {
    const name = esc(row.author)
    const repost = site.items.find(other => other.author !== row.author)
    const shared = repost ? `<article data-tt-repost hidden>${thumbnail(repost)}<div><p>Reposted by ${name}</p>
      <p>${esc(repost.author)}</p>${button("selectItem",repost.title,repost.id)}</div></article>` : ""
    const container = (control: string) => `<div class="tux-web-canary tux-interaction-container__ohUjRG_v1_8_0 tux-web-canary tux-button__rFq4rS_v1_8_0 tux-button--medium__R3_Njm_v1_8_0 tux-button--capsule___8kVNR_v1_8_0" data-testid="tux-web-button-container">${control}</div>`
    const action = (markup: string,chat = false) => {
      const match = /(<button [^>]+>)([^<]*)<\/button>/.exec(markup)
      if (!match) return {control:"",form:""}
      const [buttonMarkup,start,label] = match
      const id = chat ? "tt-message" : "tt-follow"
      const text = `<div class="tux-button__content__naVKgq_v1_8_0"><div class="tux-button__content-box__vweMKF_v1_8_0"><div class="tux-button__text-container__oMVxoQ_v1_8_0 item__ZxfZxl_v1_8_0"><div class="tux-web-canary Headline-Semibold text--truncate__Q49nU9_v1_8_0" data-testid="tux-web-text">${label}</div></div></div></div>`
      const content = container(start.replace('data-submit=""',`data-submit="${id}"`) + text + "</button>")
      return {control:chat ? `<a class="link-a11y-focus">${content}</a>` : content,
        form:markup.replace(buttonMarkup,"").replace("<form ",`<form hidden id="${id}" `)}
    }
    const follow = action(subscribe(row))
    const chat = action(form("compose","Message"),true)
    const popover = (id: string,label: string,key: IconName,content: string) => {
      const trigger = `<button class="tux-button__element__ZBq38f_v1_8_0" type="button" role="button" tabindex="0" data-testid="tux-web-button" data-e2e="${id}" aria-label="${label}" aria-expanded="false" popovertarget="tt-${id}">
        <div class="tux-button__content__naVKgq_v1_8_0"><div class="tux-button__content-box__vweMKF_v1_8_0"><div class="tux-button__icon-container__fmBczR_v1_8_0 item__ZxfZxl_v1_8_0">${icon(key)}</div></div></div>
      </button>`
      return {control:container(trigger),panel:`<div class="tt-popover" id="tt-${id}" popover>${content}</div>`}
    }
    const suggestions = [...new Map(all.filter(item => item.author !== row.author && item.author !== "You").map(item => [item.author,item])).values()]
    const suggested = popover("show-suggested-accounts","Suggested accounts","users",
      `<strong>Suggested accounts</strong>${suggestions.map(creator).join("")}`)
    const share = popover("share-btn","Share","send",`<strong>Share this local run</strong>
      <label>Local run address<input type="text" readonly data-tt-link></label><button type="button" data-tt-select-link>Select address</button>`)
    const latest = videos[0]
    const more = popover("user-more","Actions","more",button("selectItem","Watch latest video",latest.id) + toggle(latest,"save","Save latest video","Unsave latest video"))
    const sort = ["Latest","Popular","Oldest"].map((label,i) =>
      `<button type="button" class="TUXUnstyledButton TUXSegmentedControl-item" aria-label="${label}" aria-pressed="${i === 0}">
        <div class="TUXSegmentedControl-itemTitleContainer"><div class="TUXSegmentedControl-itemTitle">${label}</div></div></button>`).join("")
    return `<div id="main-content-others_homepage" data-e2e="user-page">
      <div class="css-5imlox-7937d88b--DivShareLayoutContentV2 e1m8gkva1"><div class="tt-profile-header">
      <div class="tt-profile"><div class="eukmlj10 css-wpn6ld-7937d88b--DivContainer-7937d88b--StyledLiveAvatar etip37s1" data-e2e="user-avatar">
        <div class="css-qjlg6x-7937d88b--DivAvatarWrapper etip37s2"><span class="etip37s3 css-x9a7kl-7937d88b--SpanAvatarContainer-7937d88b--StyledAvatar e1iqrkv70" data-e2e="user-avatar-surface">${avatar(row)}</span></div>
      </div><div>
        <div class="css-1litizp-7937d88b--DivPreviewUIWrapper eukmlj117"><div class="css-1yaopuk-7937d88b--DivUserIdentifierWrapper ek09fe81"><div class="css-hq86b9-7937d88b--DivUserTextWrapper ek09fe80">
          <div class="css-hq86b9-7937d88b--DivUserTextWrapper ek09fe80"><h1 class="css-18md4rm-7937d88b--H1ShareTitle eukmlj19" data-e2e="user-title">${name}</h1></div>
          <div class="css-1jij1oe-7937d88b--DivVerifiedSubtitleDivider ek09fe82"></div><h2 class="css-1ieolzs-7937d88b--H2ShareSubTitle eywe5va7" data-e2e="user-subtitle">${handle(name)}</h2>
        </div></div>
        <h3 class="css-xbk53b-7937d88b--H3CountInfos eukmlj11">
          <div class="css-1roadr0-7937d88b--DivNumber eukmlj12"><strong title="Following" data-e2e="following-count">0</strong><span class="css-165ycy1-7937d88b--SpanUnit eukmlj13" data-e2e="following">Following</span></div>
          <div class="css-1roadr0-7937d88b--DivNumber eukmlj12"><strong title="Followers" data-e2e="followers-count">${Number(active(row,"follow"))}</strong><span class="css-165ycy1-7937d88b--SpanUnit eukmlj13" data-e2e="followers">Followers</span></div>
          <div class="css-nprbun-7937d88b--DivNumber eukmlj12"><strong title="Likes" data-e2e="likes-count">${videos.filter(r => active(r,"like")).length}</strong><span class="css-165ycy1-7937d88b--SpanUnit eukmlj13" data-e2e="likes">Likes</span></div>
        </h3></div>
        <div class="css-jz0mca-7937d88b--DivButtonPanelWrapper ent2xlt0">
          ${follow.control}${chat.control}${suggested.control}${share.control}${more.control}
        </div>
        <div class="css-12jjds3-7937d88b--CreatorPageHeaderTextContainer eukmlj118"><h2 data-e2e="user-bio" class="css-1h2xjbu-7937d88b--H2ShareDesc eukmlj14">${esc(row.body)}</h2></div>
      </div></div></div>
      <div class="css-b9ch98-7937d88b--DivShareLayoutMain e13pz9ha4"><div class="css-1km2p6n-7937d88b--DivFeedTabWrapper e10obkj28">
        <div class="css-1upq187-7937d88b--DivVideoFeedTab e10obkj20" role="tablist" aria-label="Channel">
          <p data-e2e="videos-tab" class="css-1dcvgi9-7937d88b--PPost e10obkj21" tabindex="0" role="tab" aria-selected="true" data-filter="all">${icon("grid")}<span>Videos</span></p>
          <p data-e2e="drama-tab" class="css-xaxycb-7937d88b--PDrama e10obkj22" tabindex="0" role="tab" aria-selected="false" hidden><span>Series</span></p>
          <p data-e2e="repost-tab" class="css-1wqesiq-7937d88b--PRepost e10obkj23" tabindex="0" role="tab" aria-selected="false" data-filter="repost">${icon("repost")}<span>Reposts</span></p>
          <p data-e2e="favorites-tab" class="css-8x6r76-7937d88b--PFavorite e10obkj24" tabindex="0" role="tab" aria-selected="false" hidden>${icon("bookmark")}<span>Favorites</span></p>
          <p data-e2e="liked-tab" class="css-jncncf-7937d88b--PLike e10obkj25" tabindex="0" role="tab" aria-selected="false" data-filter="like">${icon("heart")}<span>Liked</span></p>
        </div>
        <div><div id="user-post-sort-control" class="TUXSegmentedControl" role="group" aria-label="Sort videos">${sort}</div></div>
      </div>${playlists(videos)}<div role="tabpanel">${shared}${gallery(videos)}</div></div></div>
      ${follow.form}${chat.form}${suggested.panel}${share.panel}${more.panel}</div>`
  }
  function profile(row: Item) {
    const name = esc(row.author)
    const videos = all.filter(r => r.author === row.author)
    if (short) return shortProfile(row,videos)
    const channelSearch = `<yt-tab-shape class="ytTabShapeHost ytTabShapeLastTab"><ytd-expandable-tab-renderer>
      <yt-icon-button id="icon-button" class="style-scope ytd-expandable-tab-renderer">
        <button type="button" id="button" class="style-scope yt-icon-button" aria-label="Search" title="Search this channel" aria-expanded="false" aria-controls="form">
          <yt-icon class="style-scope ytd-expandable-tab-renderer"><span class="yt-icon-shape style-scope yt-icon ytSpecIconShapeHost"><div>${icon("search")}</div></span></yt-icon>
        </button>
      </yt-icon-button>
      <form hidden id="form" class="style-scope ytd-expandable-tab-renderer" role="search" aria-label="Search this channel">
        <tp-yt-paper-input id="input" class="style-scope ytd-expandable-tab-renderer" name="query">
          <tp-yt-paper-input-container id="container" class="style-scope tp-yt-paper-input">
            <div class="input-wrapper style-scope tp-yt-paper-input-container"><div id="labelAndInputContainer" class="input-content style-scope tp-yt-paper-input-container style-scope tp-yt-paper-input-container">
              <label id="paper-input-label-1" class="sr-only" for="channel-query">Search this channel</label>
              <tp-yt-iron-input id="input-1" class="input-element style-scope tp-yt-paper-input"><input id="channel-query" class="style-scope tp-yt-paper-input" name="query" placeholder="Search" autocomplete="off" aria-describedby="channel-search-hint" aria-controls="channel-videos"></tp-yt-iron-input>
            </div></div>
          </tp-yt-paper-input-container>
        </tp-yt-paper-input>
      </form>
    </ytd-expandable-tab-renderer></yt-tab-shape>`
    const credit = anchor("selectItem","film-" + esc(row.id),'class="ytAttributedStringLink ytAttributedStringLinkCallToActionColor ytAttributedStringLinkInheritColor"',row.title,esc(row.title))
    const watched = videos.filter(video => viewCount(video)).length
    return `<ytd-browse class="style-scope ytd-page-manager" role="main">
      <yt-page-header-portal id="page-header-portal-channels" class="page-header-portal style-scope ytd-browse">
        <a class="yt-skip" href="#channel-videos">Skip to channel videos</a>
      </yt-page-header-portal>
      <div id="alert-banner" class="style-scope ytd-browse"><span class="sr-only" role="status" data-video-count>${videos.length} videos</span></div>
      <span id="channel-search-hint" class="sr-only">Filter by title or description. Escape clears the filter and closes channel search.</span>
      <div id="about-channel" popover class="style-scope ytd-browse" role="dialog" aria-label="About ${name}">
        <h2>${name}</h2><p>@${handle(name)}</p>
        <p>${esc(row.body)}</p>
        <p>${watched} of ${videos.length} videos watched</p>
        <p>${videos.filter(r => active(r,"save")).length} saved to Watch later</p>
        <button type="button" popovertarget="about-channel" popovertargetaction="hide">Close</button>
      </div>
      <div id="header" class="style-scope ytd-browse">
      <ytd-tabbed-page-header class="style-scope ytd-browse grid grid-6-columns">
        <tp-yt-app-header-layout class="style-scope ytd-tabbed-page-header"><div id="wrapper" class="style-scope tp-yt-app-header-layout"><tp-yt-app-header id="header" class="style-scope ytd-tabbed-page-header">
        <div id="background" class="style-scope tp-yt-app-header" aria-hidden="true"></div>
        <div id="contentContainer" class="style-scope tp-yt-app-header"><div id="page-header-container" class="style-scope ytd-tabbed-page-header"><div id="page-header-banner" class="style-scope ytd-tabbed-page-header" role="group" aria-labelledby="channel-art-credit">
        <div id="page-header-banner-sizer" class="style-scope ytd-tabbed-page-header"><yt-image-banner-view-model class="ytImageBannerViewModelHost ytImageBannerViewModelInset ytImageBannerViewModelPositionAbsolute">${poster(row)}</yt-image-banner-view-model></div></div>
        <ps-dom-if class="style-scope ytd-tabbed-page-header"><span hidden id="channel-art-credit">Banner from ${esc(row.title)}</span></ps-dom-if>
        <div id="page-header" class="style-scope ytd-tabbed-page-header">
        <yt-page-header-renderer class="pageHeaderRendererHost style-scope ytd-tabbed-page-header"><yt-page-header-view-model class="ytPageHeaderViewModelHost ytPageHeaderViewModelNoPadding">
          <div class="ytPageHeaderViewModelContent"><div><div class="ytPageHeaderViewModelHeadline">
            <yt-decorated-avatar-view-model class="ytDecoratedAvatarViewModelHost ytPageHeaderViewModelHeadlineImage"><yt-avatar-shape>${avatar(row)}</yt-avatar-shape></yt-decorated-avatar-view-model>
            <div class="ytPageHeaderViewModelHeadlineInfo">
              <yt-dynamic-text-view-model class="ytPageHeaderViewModelTitle ytPageHeaderViewModelTitleLarge dynamicTextViewModelHost">
                <h1 class="dynamicTextViewModelH1"><span class="ytAttributedStringHost ytAttributedStringWhiteSpacePreWrap">${name}</span></h1>
              </yt-dynamic-text-view-model>
              <yt-content-metadata-view-model class="ytPageHeaderViewModelContentMetadata ytContentMetadataViewModelHost ytContentMetadataViewModelInline ytContentMetadataViewModelMediumText">
                <div class="ytContentMetadataViewModelMetadataRow ytContentMetadataViewModelMetadataRowInline ytContentMetadataViewModelMetadataRowWrap" role="group" aria-label="Channel statistics"><strong>@${handle(name)}</strong> · ${active(row,"follow") ? "1 subscriber" : "No subscribers"} · ${videos.length} videos</div>
              </yt-content-metadata-view-model>
              <yt-description-preview-view-model class="ytDescriptionPreviewViewModelHost ytPageHeaderViewModelDescription ytDescriptionPreviewViewModelClickable">
                <truncated-text class="ytTruncatedTextHost ytTruncatedTextMediumText"><truncated-text-content class="ytTruncatedTextTruncatedTextContent">${esc(row.body)}</truncated-text-content></truncated-text>
                <button type="button" popovertarget="about-channel" aria-label="About ${name}" aria-haspopup="dialog">…more</button>
              </yt-description-preview-view-model>
              <yt-attribution-view-model class="ytPageHeaderViewModelAttribution ytAttributionViewModelHost ytAttributionViewModelMediumText">
                <span class="ytAttributionViewModelAttributionText">From ${credit}</span>
              </yt-attribution-view-model>
              <yt-flexible-actions-view-model><div class="ytFlexibleActionsViewModelAction"><button-view-model class="ytSpecButtonViewModelHost">${subscribe(row)}</button-view-model></div></yt-flexible-actions-view-model>
            </div>
          </div></div></div>
        </yt-page-header-view-model></yt-page-header-renderer></div></div><tp-yt-app-toolbar class="style-scope ytd-tabbed-page-header"><div id="tabs-container" class="style-scope ytd-tabbed-page-header"><div id="tabs-inner-container" class="style-scope ytd-tabbed-page-header">
        <div id="tabs-divider" class="style-scope ytd-tabbed-page-header" role="separator"></div>
        <tp-yt-paper-tabs role="tablist" id="tabs" class="style-scope ytd-tabbed-page-header" tabindex="0" aria-label="Channel sections">
          <tp-yt-paper-icon-button id="left" class="hidden style-scope tp-yt-paper-tabs" hidden><button type="button" aria-label="Previous tabs" aria-controls="tabsContainer">${icon("back")}</button></tp-yt-paper-icon-button>
          <dom-if class="style-scope tp-yt-paper-tabs"><span class="sr-only" id="tab-nav">Use the left and right arrow keys to switch tabs.</span></dom-if>
          <dom-if class="style-scope tp-yt-paper-tabs"><span class="sr-only" data-tab-name aria-live="polite">Videos</span></dom-if>
          <div id="tabsContainer" class="style-scope tp-yt-paper-tabs"><div id="tabsContent" class="tabs-content scrollable style-scope tp-yt-paper-tabs style-scope tp-yt-paper-tabs">
            <div id="selectionBar" class="selection-bar style-scope tp-yt-paper-tabs" aria-hidden="true"></div>
            <yt-tab-group-shape class="tabGroupShapeHost tabGroupShapeOverflowHidden"><div class="tabGroupShapeTabs" role="tablist" aria-describedby="tab-nav" aria-label="Channel views">
              <yt-tab-shape class="ytTabShapeHost ytTabShapeHostClickable" role="tab" tabindex="-1" aria-selected="false" data-filter="featured"><div class="ytTabShapeTab">Home</div><div class="ytTabShapeTabBar"></div></yt-tab-shape>
              <yt-tab-shape class="ytTabShapeHost ytTabShapeHostClickable" role="tab" tabindex="0" aria-selected="true" data-filter="all"><div class="ytTabShapeTab">Videos</div><div class="ytTabShapeTabBar"></div></yt-tab-shape>
              <yt-tab-shape class="ytTabShapeHost ytTabShapeHostClickable" role="tab" tabindex="-1" aria-selected="false" data-filter="like"><div class="ytTabShapeTab">Liked</div><div class="ytTabShapeTabBar"></div></yt-tab-shape>
              ${channelSearch}
            </div></yt-tab-group-shape>
          </div></div>
          <tp-yt-paper-icon-button id="right" class="hidden style-scope tp-yt-paper-tabs" hidden><button type="button" aria-label="Next tabs" aria-controls="tabsContainer">${icon("arrow")}</button></tp-yt-paper-icon-button>
        </tp-yt-paper-tabs>
      </div></div></tp-yt-app-toolbar></div></tp-yt-app-header></div></tp-yt-app-header-layout></ytd-tabbed-page-header></div>
      <div id="alerts" class="style-scope ytd-browse"><output class="sr-only" data-channel-results></output></div>
      <ytd-channel-legal-info-renderer class="style-scope ytd-browse"><span class="sr-only">Local channel. Videos and interactions stay in this run.</span></ytd-channel-legal-info-renderer>
      <ytd-playlist-sidebar-renderer class="style-scope ytd-browse"><a href="#channel-videos" class="yt-skip">Skip to ${name}’s uploads</a></ytd-playlist-sidebar-renderer>
      <ytd-playlist-header-renderer class="style-scope ytd-browse"><span class="sr-only" id="channel-summary">${watched} of ${videos.length} videos watched</span></ytd-playlist-header-renderer>
      <ytd-settings-sidebar-renderer class="style-scope ytd-browse"><span class="sr-only" id="sort-help">Use the arrow keys to choose Latest, Popular or Oldest.</span></ytd-settings-sidebar-renderer>
      <dom-if class="style-scope ytd-browse">${videos.length ? "" : "<p>No uploads yet</p>"}</dom-if>
      <ytd-two-column-browse-results-renderer class="style-scope ytd-browse grid grid-6-columns">
        <div id="primary" class="style-scope ytd-two-column-browse-results-renderer">
          ${uploads(videos)}
        </div>
      </ytd-two-column-browse-results-renderer></ytd-browse>`
  }
  const post = form("post","Post",`<input name="detail" type="text" required maxlength="160" aria-label="Title" placeholder="Title"><textarea name="text" required maxlength="1500" rows="4" aria-label="Description" placeholder="Description"></textarea>`,"stack panel")
  const composer = post ? `<section id="video-post" aria-label="Create a post">${post.replace("</form>",() => iconLink("#","Close","close") + "</form>")}</section>` : ""
  const empty = `<p hidden data-filter-empty class="empty">${icon("video")}No videos</p>`
  function panel() {
    if (s.view === "profile" && selected) return profile(selected) + (short ? empty : "")
    if (s.view === "item" && selected) return watch(selected)
    if (s.view !== "home") return `<div class="video-mail"${short ? "" : ' role="main"'}>${c.area()}</div>`
    if (short) return `<div class="css-5imlox-7937d88b--DivShareLayoutContentV2 e1m8gkva1">
      ${c.shortcuts()}${c.query}${gallery(matches)}${empty}${composer}</div>`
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
      </yt-button-shape></ytd-button-renderer></div>`
    return `<ytd-search class="style-scope ytd-page-manager" role="main"><div id="container" class="style-scope ytd-search">
      <div id="header" class="style-scope ytd-search"><ytd-search-header-renderer class="style-scope ytd-search">
        <div class="style-scope ytd-search-header-renderer"><h1 class="sr-only">${s.query ? "Search results for " + esc(s.query) : "Recommended"}</h1></div>
        <div id="chip-bar" class="style-scope ytd-search-header-renderer"><yt-chip-cloud-renderer class="style-scope ytd-search-header-renderer">
          <div id="container" class="style-scope yt-chip-cloud-renderer">
            <span id="filter-keys" class="sr-only">Use the left and right arrows to change filters.</span>
            <div id="scroll-container" class="style-scope yt-chip-cloud-renderer">
            <iron-selector id="chips" class="style-scope yt-chip-cloud-renderer" role="tablist" aria-label="Filter videos" aria-describedby="filter-keys">${filters}</iron-selector>
          </div>${c.query}</div>
        </yt-chip-cloud-renderer></div>
        <div id="about-these-results" class="style-scope ytd-search-header-renderer"><span class="sr-only" role="status" data-sort-status>Sorted by Relevance</span></div>${sort}
      </ytd-search-header-renderer></div>
      ${films(matches)}${empty}</div></ytd-search>`
  }
  const note = "M13 1h4a7 7 0 0 0 7 7v4a11 11 0 0 1-7-2.5V18a8 8 0 1 1-8-8v4a4 4 0 1 0 4 4Z"
  const mark = `<svg aria-hidden="true" width="105" height="28" viewBox="0 0 105 28">
    <path fill="#25f4ee" d="${note}"/><path fill="#fe2c55" transform="translate(2 2)" d="${note}"/>
    <path fill="white" transform="translate(1 1)" d="${note}"/>
    <text x="28" y="24" fill="white" font-size="25" font-weight="900" font-family="Arial Black,Arial,sans-serif" textLength="76" lengthAdjust="spacingAndGlyphs">TikTok</text>
  </svg>`
  const destination = anchor("search","video-home",short ? 'class="css-1g8z8e3-7937d88b--StyledLinkLogo e1m2fri00 link-a11y-focus" data-e2e="tiktok-logo" aria-label="Go to TikTok For You feed"' :
    'id="logo" class="yt-simple-endpoint style-scope ytd-topbar-logo-renderer" title="YouTube Home" aria-label="YouTube Home"', "Home",
  short ? mark : `<div class="style-scope ytd-topbar-logo-renderer"><ytd-logo class="style-scope ytd-topbar-logo-renderer"><yt-icon id="logo-icon" class="style-scope ytd-logo">${graphic("youtube")}</yt-icon></ytd-logo></div>`)
  const back = form("search","Home",hidden("q","")).replace("<form ",'<form id="video-home" hidden ')
  const create = s.view === "home" && composer ? `<a href="#video-post" data-post>${icon(short ? "upload" : "plus")}${short ? "Upload" : "Create"}</a>` : ""
  if (short) {
    const start = (label: string,item = true) => `<button type="button" class="TUXButton TUXButton--default TUXButton--medium TUXButton--secondary css-5fjbzq-7937d88b--StyledTUXNavButton eymxom40"${item ? ' role="listitem"' : ""} aria-label="${label}"`
    const content = (key: IconName,label: string) => `<div class="TUXButton-content"><div class="TUXButton-iconContainer">${icon(key)}</div><span>${label}</span></div>`
    const reference = (route: string,control: string) => `<div class="TUXTooltip-reference css-1r5snri-7937d88b--StyledTUXTooltip eymxom41"><a class="link-a11y-focus" data-e2e="nav-${route}" tabindex="-1">${control}</a></div>`
    const homeward = (key: IconName,label: string,item: boolean,extra: string) => localControl("search",label)
      .replace('<button type="submit"',() => start(label,item) + ' data-submit="video-home"' + extra)
      .replace(">" + label + "</button>",() => ">" + content(key,label) + "</button>")
    const tab = (filter: string,key: IconName,label: string,route: string) => reference(route,s.view === "home"
      ? `${start(label)} data-filter="${filter}" aria-pressed="${filter === "all"}">${content(key,label)}</button>`
      : homeward(key,label,true,` data-tt-filter="${filter}"`))
    const forYou = reference("foryou",homeward("home","Home",false,""))
    const tabs = tab("all","explore","Explore","explore") + tab("follow","users","Following","following")
    const saved = s.view === "home" ? `<button type="button" data-filter="save" aria-label="Saved" aria-pressed="false">${icon("bookmark")}<span>Saved</span></button>` : ""
    const upload = create ? `<div>${reference("upload",`${start("Upload",false)} data-post>${content("upload","Upload")}</button>`)}</div>` : ""
    const collapse = `<div class="css-1fisppo-7937d88b--DivToggleTrigger e1hzmt9p0" role="button" tabindex="0" aria-label="Collapse sidebar" aria-expanded="false" data-tt-collapse>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2.5" y="2.5" width="15" height="15" rx="2.5"/><path d="M8 3v14"/></svg>
    </div>`
    const opener = nav.slice(nav.indexOf("<button "),nav.indexOf("</button>") + 9)
    const trigger = opener.replace('<button type="button" role="searchbox"', '<button class="TUXButton TUXButton--capsule TUXButton--medium TUXButton--secondary css-1p0b3zq-7937d88b--StyledTUXSearchButton eymxom411" type="button" role="searchbox"')
      .replace('data-focus="search">Search',() => `data-focus="search"><div class="TUXButton-content"><div class="TUXButton-iconContainer"><div class="css-1sdpnyl-7937d88b--DivSearchIconContainer eymxom46" data-e2e="nav-search-icon">${icon("search")}</div></div><div class="TUXButton-label">Search</div></div>`)
    const rail = nav.replace(opener,"")
      .replace("<nav ",'<div role="navigation" class="css-tfue59-7937d88b--DivMainNavContainer eymxom48" ').replace("</nav>","</div>")
      .replace(/<form [^]*?<\/form>(\s*<form [^]*?<\/form>)/,(_,messages: string) => forYou + messages + tabs + saved + upload)
    const target = s.view === "home" ? "main-content-explore_page" : "tt-" + s.view
    const posters = s.view === "home" ? matches.flatMap(r => /src="([^"]+)"/.exec(thumbnail(r))?.[1] ?? []).slice(0,2) : []
    const preload = posters.map(src => `<link rel="preload" as="image" href="${src}">`).join("")
    const workspace = s.view === "profile" ? "tt-main css-1nbjein-7937d88b--UserContainer e4ufjqt0" : "tt-main"
    const finder = search.replace("<form ",'<form data-e2e="search-box" ')
      .replace('<button type="submit"',`<span class="css-u05oy2-7937d88b--SpanSpliter e1edf5rd15"></span>
        <button type="submit" data-e2e="search-box-button" class="css-9c18kh-7937d88b--ButtonSearch e1edf5rd16" aria-label="Search"`)
      .replace(">Search</button>",() => `><div class="css-1gpcv1y-7937d88b--DivSearchIconContainer e1edf5rd17">${icon("search")}</div></button>
        <div class="css-1mifzv3-7937d88b--DivInputBorder e1edf5rd1"></div>`)
    return `<div id="app-header" class="css-evhza9-7937d88b--DivHeaderContainer ekqgal30">
      <div><div class="css-d4voy2-7937d88b--DivHeaderCenterContainer ehs3vh70">
        <div class="css-6v2cgm-7937d88b--DivSearchFormContainer e17qpoe50">${finder}</div>
      </div></div></div>${preload}
    <div class="short-app css-2kk9ks-7937d88b--BaseBodyContainer e1cqelin0">
      <div class="tt-rail css-1l0harv-7937d88b--DivSideNavPlaceholderContainer e1jzny4a0">
        <div class="css-dznzmc-7937d88b--DivSideNavContainer edu2wnl0">
          <a class="tt-skip" href="#${target}">Skip to main content</a>
          <div class="css-cclvt5-7937d88b--DivFixedContentContainer e1jzny4a1">
            <div class="css-1pggvx9-7937d88b--DivLogoWrapper e1jzny4a2">${destination}${collapse}</div>
            <div class="css-pfg1ov-7937d88b--DivSearchWrapper edu2wnl1">${trigger}</div>
          </div>
          <div class="css-1mh7elh-7937d88b--DivScrollingContentContainer edu2wnl3">${rail}</div>${back}
        </div>
      </div>
      <div id="${target}" class="${workspace}" role="main" tabindex="-1">${panel()}</div></div>`
  }
  const recent = s.history.findLast(e => e.kind === "play")
  const last = all.find(row => row.id === recent?.target)
  const library = `<yt-guide-manager id="guide-service" class="style-scope ytd-app">${back}
    <a class="yt-skip" href="#page-manager">Skip to page content</a>
  </yt-guide-manager>
  <details class="yt-shortcuts" data-guide-item><summary>Keyboard shortcuts</summary>
    <div><kbd>/</kbd> Search</div><div><kbd>Esc</kbd> Close guide</div>
    <div><kbd>K</kbd> Play or pause</div><div><kbd>M</kbd> Mute or unmute</div>
    <div><kbd>C</kbd> Captions</div><div><kbd>T</kbd> Theater mode</div><div><kbd>F</kbd> Full screen</div>
  </details>
  <yt-playlist-manager class="style-scope ytd-app" data-guide-item>
    <div>Watch later <b>${all.filter(r => active(r,"save")).length}</b></div>
    <div>Liked videos <b>${all.filter(r => active(r,"like")).length}</b></div>
  </yt-playlist-manager>
  <ytd-miniplayer class="ytdMiniplayerComponentHost" data-guide-item>
    <ytd-miniplayer-info-bar class="ytdMiniplayerInfoBarHost">
      <div class="ytdMiniplayerInfoBarTitle">Last watched</div>
      <div class="ytdMiniplayerInfoBarSubtitle">${last ? button("selectItem","Reopen " + last.title,last.id) : "No videos played yet"}</div>
    </ytd-miniplayer-info-bar>
  </ytd-miniplayer>`
  const returnToResults = s.view !== "home" || s.query
    ? `<yt-icon-button id="back-button" class="style-scope ytd-masthead">${iconize(form("search","Back to videos",hidden("q",s.view === "home" ? "" : s.query)),"Back to videos","back",{attrs:'aria-describedby="back-button-tooltip"'})}</yt-icon-button>
       <tp-yt-paper-tooltip id="back-button-tooltip" class="style-scope ytd-masthead" role="tooltip">${s.view !== "home" && s.query ? "Return to search results" : "Show all videos"}</tp-yt-paper-tooltip>` : ""
  const logo = `<div id="start" class="style-scope ytd-masthead">${returnToResults}
    <yt-icon-button id="guide-button" class="style-scope ytd-masthead"><button id="button" class="style-scope yt-icon-button"${tip("Guide")} type="button" aria-expanded="false" aria-controls="guide" data-video-guide>${icon("menu")}</button></yt-icon-button>
    <ytd-topbar-logo-renderer id="logo" class="style-scope ytd-masthead">${destination}</ytd-topbar-logo-renderer></div>`
  const clear = `<div class="ytSearchboxComponentClearButtonWrapper"${s.query ? "" : " hidden"}>
    <button type="button" class="ytSearchboxComponentClearButton" aria-label="Clear search query">
      <span class="ytIconWrapperHost ytSearchboxComponentClearButtonIcon"><span class="yt-icon-shape ytSpecIconShapeHost"><div>${icon("close")}</div></span></span>
    </button></div>`
  const searchControl = localControl("search","Search")
  const submit = searchIcon(searchControl,"youtube-find").replace('<span class="only-at">Search</span>',"")
  const openSearch = searchControl.replace('<button type="submit"',`<button type="button" id="button" class="style-scope yt-icon-button"${tip("Search")} aria-controls="yt-search" aria-expanded="${Boolean(s.query)}" aria-keyshortcuts="/"`)
    .replace(">Search</button>",() => `><yt-icon class="topbar-icons style-scope ytd-masthead">${icon("search")}</yt-icon></button>`)
  const settings = `<div id="buttons" class="style-scope ytd-masthead">
    <ytd-topbar-menu-button-renderer class="style-scope ytd-masthead style-default">
      <div id="button" class="style-scope ytd-topbar-menu-button-renderer">
      <a class="yt-simple-endpoint style-scope ytd-topbar-menu-button-renderer" tabindex="-1">
      <yt-icon-button id="button" class="style-scope ytd-topbar-menu-button-renderer style-default">
        <button type="button" id="button" class="style-scope yt-icon-button" data-yt-workspace-menu${tip("Settings")} aria-expanded="false" aria-controls="guide">
          <yt-icon class="style-scope ytd-topbar-menu-button-renderer">${icon("more")}</yt-icon>
        </button>
      </yt-icon-button></a></div>
    </ytd-topbar-menu-button-renderer></div>`
  const suggestions = search.match(/<div [^>]*data-suggestions[^]*?(?=<\/form>)/)?.[0] ?? ""
  const finder = search.replace(suggestions,"")
    .replace(/((?:<input type="hidden"[^>]*>)+)(<input [^>]*name="search_query"[^>]*>)/,"$2$1")
    .replace('name="search_query"','name="search_query" aria-keyshortcuts="/" aria-describedby="yt-search-hint"')
  const bar = `<ytd-masthead id="masthead" class="masthead-finish" role="banner">
    <div id="skip-navigation" class="style-scope ytd-masthead"><a href="#yt-search" class="yt-skip" data-skip-search>Skip to search</a></div>
    <div id="ticker" class="style-scope ytd-masthead"><span class="sr-only" id="yt-location">${s.view === "home" ? s.query ? "Search results" : "Recommended videos" : s.view === "profile" ? "Channel" : s.view === "item" ? "Watch" : "Messages"}</span></div>
    ${s.view === "home" && composer ? `<div id="interstitial" class="style-scope ytd-masthead">${composer}</div>` : ""}
    <div id="background" class="style-scope ytd-masthead" aria-hidden="true"></div>
    <div id="container" class="style-scope ytd-masthead">${logo}
      <div id="center" class="style-scope ytd-masthead">
        <yt-searchbox role="search" class="ytSearchboxComponentHost ytSearchboxComponentDesktop${s.query ? " yt-searchbox-filled-query" : ""} ytd-masthead ytSearchboxComponentHostNoSuggestions">
          <span id="yt-search-hint" class="sr-only">Use the up and down arrows to explore suggestions. Press Enter to choose one.</span>
          <div class="ytSearchboxComponentInputWrapper"><div class="ytSearchboxComponentInputContainer">
            <div class="ytSearchboxComponentInputBox">${finder}${clear}</div>${submit}
          </div></div>
          ${suggestions.replace("<div ",'<div class="ytSearchboxComponentSuggestionsContainer ytSearchboxComponentSuggestionsContainerScrollable" ')}
        </yt-searchbox>
        <yt-icon-button id="search-button-narrow" class="style-scope ytd-masthead">${openSearch}</yt-icon-button>
      </div>
      <div id="end" class="style-scope ytd-masthead">${settings}${create}${nav.replace("<nav ",'<nav id="guide" ')}</div>
    </div></ytd-masthead>`
  return `<ytd-app>${library}<div id="content" class="style-scope ytd-app">
    <div id="frosted-glass" class="${s.view === "home" ? "without-chipbar" : "none"} style-scope ytd-app style-scope ytd-app" aria-hidden="true"></div>
    <div id="masthead-container" class="style-scope ytd-app">${bar}</div>
    <tp-yt-app-drawer class="style-scope ytd-app" hidden>
      <div id="contentContainer" class="style-scope tp-yt-app-drawer"><strong>Library</strong></div>
    </tp-yt-app-drawer>
    <ytd-mini-guide-renderer class="style-scope ytd-app" role="navigation" aria-label="Page shortcuts">
      <div id="items" class="style-scope ytd-mini-guide-renderer"><a class="yt-skip" href="#guide">Skip to workspace controls</a></div>
    </ytd-mini-guide-renderer>
    <ytd-page-manager id="page-manager" class="style-scope ytd-app" tabindex="-1" role="region" aria-labelledby="yt-location">${panel()}</ytd-page-manager>
  </div></ytd-app>`
}
