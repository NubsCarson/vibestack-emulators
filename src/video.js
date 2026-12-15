// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site"
function enableVideoPage(app) {
  const player = app.querySelector(".html5-video-player")
  const video = player?.querySelector("video")
  const filters = Array.from(app.querySelectorAll("[data-filter]"))
  const channel = app.querySelector("ytd-expandable-tab-renderer")
  const channelSearch = channel?.querySelector("input[name=query]")
  function filter(current) {
    const mode = current.dataset.filter
    const term = channelSearch?.value.trim().toLowerCase() ?? ""
    if (channel) {
      app.querySelector("[data-tab-name]").textContent = current.textContent.trim()
      app.querySelector("[data-featured-heading]").hidden = mode !== "featured"
      app.querySelector("chip-bar-view-model").hidden = mode === "featured"
    }
    const repost = app.querySelector("[data-tt-repost]")
    if (repost) repost.hidden = mode !== "repost"
    let shown = repost && !repost.hidden ? 1 : 0
    for (const tile of app.querySelectorAll("[data-follow][data-like][data-save]")) {
      tile.hidden = mode !== "all" && tile.dataset[mode] !== "true" || Boolean(term && !tile.dataset.videoText.toLowerCase().includes(term))
      if (!tile.hidden) shown++
    }
    if (channel) app.querySelector("[data-channel-results]").value = shown + (shown === 1 ? " video" : " videos")
    const empty = app.querySelector("[data-filter-empty]")
    if (empty) empty.hidden = shown > 0 || mode === "all" && !term
    const count = app.querySelector("[data-video-count]")
    if (count) count.textContent = shown + (shown === 1 ? " video" : " videos")
    for (const control of filters) {
      const tab = control.getAttribute("role") === "tab"
      control.setAttribute(tab ? "aria-selected" : "aria-pressed",String(control === current))
      if (tab) control.tabIndex = control === current ? 0 : -1
      control.closest("yt-chip-cloud-chip-renderer")?.classList.toggle("iron-selected",control === current)
      control.querySelector(".ytChipShapeChip")?.classList.toggle("ytChipShapeActive",control === current)
    }
  }
  function tabs(controls,choose) {
    for (const control of controls) {
      control.addEventListener("click",() => choose(control))
      if (control.getAttribute("role") !== "tab") continue
      control.addEventListener("keydown",event => {
        if (event.repeat) return
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          choose(control)
        }
        if (["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) {
          event.preventDefault()
          const step = event.key === "ArrowLeft" ? -1 : 1
          const i = event.key === "Home" ? 0 : event.key === "End" ? controls.length-1 :
            (controls.indexOf(control) + step + controls.length) % controls.length
          controls[i].focus()
          choose(controls[i])
        }
      })
    }
  }
  if (channel) {
    const container = app.querySelector("#tabsContainer")
    const left = app.querySelector("#tabs #left")
    const right = app.querySelector("#tabs #right")
    function scrollButtons() {
      left.hidden = container.scrollLeft <= 1
      right.hidden = container.scrollWidth - container.scrollLeft - container.clientWidth <= 1
    }
    left.querySelector("button").addEventListener("click",() => { container.scrollLeft -= container.clientWidth })
    right.querySelector("button").addEventListener("click",() => { container.scrollLeft += container.clientWidth })
    container.addEventListener("scroll",scrollButtons)
    new ResizeObserver(scrollButtons).observe(container)
    scrollButtons()
    const trigger = channel.querySelector("button")
    const all = app.querySelector("yt-tab-shape[data-filter=all]")
    const close = () => {
      channelSearch.form.hidden = true
      channelSearch.value = ""
      trigger.setAttribute("aria-expanded","false")
    }
    trigger.addEventListener("click",() => {
      if (channelSearch.form.hidden) {
        channelSearch.form.hidden = false
        trigger.setAttribute("aria-expanded","true")
        channelSearch.focus()
      } else close()
      filter(all)
    })
    channelSearch.form.addEventListener("submit",event => {
      event.preventDefault()
      filter(all)
    })
    channelSearch.addEventListener("input",() => filter(all))
    channelSearch.addEventListener("keydown",event => {
      if (event.key === "Escape") {
        close()
        filter(all)
        trigger.focus()
      }
    })
    tabs(filters,current => {
      close()
      filter(current)
    })
  } else tabs(filters,filter)
  const sorts = Array.from(app.querySelectorAll("[data-sort]"))
  tabs(sorts,current => {
    const grid = app.querySelector("ytd-rich-grid-renderer #contents, ytd-search ytd-item-section-renderer > #contents")
    const order = current.dataset.sort
    const uploads = [...grid.children]
    uploads.sort((a,b) => {
      const age = a.dataset.index - b.dataset.index
      if (order === "Popular" || order === "View count") return b.dataset.views - a.dataset.views || age
      return order === "Oldest" ? -age : age
    })
    grid.append(...uploads)
    const status = app.querySelector("[data-sort-status]")
    if (status) status.textContent = "Sorted by " + order
    for (const control of sorts) {
      if (control.hasAttribute("aria-pressed")) {
        control.setAttribute("aria-pressed",String(control === current))
        continue
      }
      control.setAttribute("aria-selected",String(control === current))
      control.tabIndex = control === current ? 0 : -1
      control.querySelector(".ytChipShapeChip").classList.toggle("ytChipShapeActive",control === current)
    }
    current.closest("[popover]")?.hidePopover()
  })
  const masthead = app.querySelector("ytd-masthead")
  if (masthead) {
    const narrow = matchMedia("(max-width:600px)")
    const end = masthead.querySelector("#end")
    const more = end.querySelector("[data-yt-workspace-menu]")
    const showMenu = open => more.setAttribute("aria-expanded",String(open))
    narrow.addEventListener("change",() => showMenu(false))
    more.addEventListener("click",() => {
      const open = more.getAttribute("aria-expanded") !== "true"
      showMenu(open)
      if (open) end.querySelector("nav#guide button")?.focus()
    })
    end.addEventListener("keydown",event => {
      if (event.key !== "Escape" || more.getAttribute("aria-expanded") !== "true") return
      showMenu(false)
      more.focus()
    })
    const outsideMenu = event => {
      if (more.getAttribute("aria-expanded") === "true" && !end.contains(event.target)) showMenu(false)
    }
    document.addEventListener("focusin",outsideMenu)
    document.addEventListener("pointerdown",outsideMenu)
    const opener = masthead.querySelector("#search-button-narrow button")
    const box = masthead.querySelector("yt-searchbox")
    const query = box.querySelector("input[name=search_query]")
    const clear = box.querySelector(".ytSearchboxComponentClearButtonWrapper")
    const showSearch = open => opener.setAttribute("aria-expanded",String(open))
    function focusSearch() {
      showSearch(true)
      query.focus()
    }
    opener.addEventListener("click",focusSearch)
    box.addEventListener("focusin",() => showSearch(true))
    box.addEventListener("focusout",event => {
      if (!query.value && !box.contains(event.relatedTarget)) showSearch(false)
    })
    box.addEventListener("keydown",event => {
      if (!narrow.matches || event.key !== "Escape" || event.isComposing) return
      event.preventDefault()
      showSearch(false)
      opener.focus()
    },{capture:true})
    for (const link of app.querySelectorAll(".yt-skip")) {
      link.addEventListener("click",event => {
        const destination = app.querySelector(link.hash)
        if (!destination) return
        event.preventDefault()
        if (destination === query.form) focusSearch()
        else if (destination.matches("nav") && !destination.checkVisibility()) more.click()
        else if (destination.matches("nav")) destination.querySelector("button").focus()
        else destination.focus()
      })
    }
    query.addEventListener("input",() => {
      clear.hidden = !query.value
      box.classList.toggle("yt-searchbox-filled-query",!clear.hidden)
    })
    clear.querySelector("button").addEventListener("click",() => {
      query.value = ""
      query.dispatchEvent(new Event("input",{bubbles:true}))
      focusSearch()
    })
    document.addEventListener("keydown",event => {
      if ((event.target !== document.body && event.target !== opener) || event.altKey || event.ctrlKey || event.metaKey || event.key !== "/") return
      event.preventDefault()
      focusSearch()
    })
  }
  const guide = app.querySelector("[data-video-guide]")
  if (guide) {
    const menu = app.querySelector("nav#guide")
    const drawer = app.querySelector("tp-yt-app-drawer")
    const body = drawer.querySelector("#contentContainer")
    const [shortcuts,playlist,recent] = app.querySelectorAll("[data-guide-item]")
    const end = menu.parentElement
    function displayGuide(expanded) {
      guide.setAttribute("aria-expanded",String(expanded))
      app.classList.toggle("show-guide",expanded)
      drawer.hidden = !expanded
      if (expanded) {
        body.prepend(menu)
        body.append(playlist,recent,shortcuts)
      } else {
        end.append(menu)
        app.querySelector("#guide-service").after(shortcuts,playlist,recent)
      }
    }
    guide.addEventListener("click",() => {
      const open = guide.getAttribute("aria-expanded") !== "true"
      displayGuide(open)
      if (open) menu.querySelector("button")?.focus()
    })
    document.addEventListener("keydown",event => {
      if (event.key !== "Escape" || !app.classList.contains("show-guide")) return
      displayGuide(false)
      guide.focus()
    })
    function outsideGuide(event) {
      if (app.classList.contains("show-guide") && !guide.contains(event.target) && !drawer.contains(event.target)) displayGuide(false)
    }
    document.addEventListener("focusin",outsideGuide)
    document.addEventListener("click",outsideGuide)
  }
  app.querySelector("[data-post]")?.addEventListener("click",event => {
    if (!event.currentTarget.matches("a[href]")) location.hash = "video-post"
    requestAnimationFrame(() => app.querySelector("#video-post input[name=detail]")?.focus())
  })
  document.addEventListener("keydown",event => {
    if (event.key === "Escape" && location.hash === "#video-post") location.hash = ""
  })
  if (!player || !player.querySelector("[data-full]")) return
  const full = player.querySelector("[data-full]")
  const expand = async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await player.requestFullscreen()
  }
  if (document.fullscreenEnabled) {
    full.addEventListener("click",expand)
    document.addEventListener("fullscreenchange",() => {
      const label = (document.fullscreenElement ? "Exit full screen" : "Full screen") + (full.classList.contains("ytp-button") ? " (f)" : "")
      full.setAttribute("aria-label",label)
      full.title = label
    })
  } else full.hidden = true
  const position = player.querySelector("[aria-label=Seek]")
  const speed = player.querySelector("select")
  const time = player.querySelector("[data-elapsed]")
  const slider = player.querySelector(".ytp-progress-bar")
  const theater = player.querySelector(".ytp-size-button")
  const mute = player.querySelector(".ytp-volume-icon")
  const toggle = player.querySelector(".ytp-play-button")
  const subtitles = player.querySelector(".ytp-subtitles-button")
  function display(seconds) {
    position.value = String(seconds)
    const elapsed = "0:" + String(Math.floor(seconds)).padStart(2,"0")
    if (time instanceof HTMLInputElement) time.value = elapsed
    else time.textContent = elapsed
    if (slider) {
      slider.setAttribute("aria-valuenow",position.value)
      slider.setAttribute("aria-valuetext",time.textContent + " of 0:15")
      slider.style.setProperty("--played",Number(position.value) / 15 * 100 + "%")
    }
  }
  function seek(seconds) {
    const value = Math.max(0,Math.min(15,seconds))
    if (video) video.currentTime = value
    display(value)
  }
  video?.addEventListener("timeupdate",() => display(video.currentTime))
  position.addEventListener("input",() => seek(Number(position.value)))
  speed.addEventListener("change",() => {
    if (video) video.playbackRate = Number(speed.value)
  })
  if (toggle) {
    const watch = app.querySelector("ytd-watch-flexy")
    const settings = player.querySelector(".ytp-settings-button")
    const popup = player.querySelector(".ytp-settings-menu")
    const volume = player.querySelector(".ytp-volume-panel")
    const unmute = player.querySelector(".ytp-unmute")
    const operation = player.querySelector("#yt-operation")
    const item = new FormData(operation).get("item")
    const key = "movie:" + location.pathname + location.search
    const track = player.querySelector(".ytp-progress-bar-container")
    const preview = track.querySelector(".ytp-unified-seek-text")
    function previewAt(fraction) {
      const ratio = Math.max(0,Math.min(1,fraction))
      track.style.setProperty("--preview",ratio * 100 + "%")
      preview.textContent = "0:" + String(Math.floor(ratio * 15)).padStart(2,"0")
    }
    position.addEventListener("pointermove",event => {
      const rect = position.getBoundingClientRect()
      previewAt((event.clientX - rect.left) / rect.width)
    })
    function currentTime() {
      previewAt(Number(position.value) / 15)
    }
    for (const chapter of watch.querySelectorAll("[data-seek]")) {
      chapter.addEventListener("click",() => {
        seek(Number(chapter.dataset.seek))
        currentTime()
        slider.focus()
        watch.querySelector("[data-seek-status]").value = "Jumped to " + chapter.textContent
      })
    }
    slider.addEventListener("focus",currentTime)
    slider.addEventListener("keyup",currentTime)
    position.addEventListener("input",currentTime)
    position.addEventListener("pointerleave",currentTime)
    if (video) {
      function buffered() {
        const ranges = video.buffered
        const end = ranges.length ? ranges.end(ranges.length - 1) : 0
        slider.style.setProperty("--loaded",Math.min(1,end / 15) * 100 + "%")
      }
      video.addEventListener("progress",buffered)
      video.addEventListener("loadeddata",buffered)
      video.addEventListener("timeupdate",() => {
        if (document.activeElement === slider && !slider.matches(":hover")) currentTime()
      })
      buffered()
    }
    function rate() {
      const value = speed.value + "×"
      player.querySelector(".ytp-speedmaster-overlay").textContent = value
      player.querySelector("#yt-speed").textContent = "Playback speed " + value
    }
    speed.addEventListener("change",rate)
    let level = 100
    function sound(value) {
      if (value) level = value
      volume.value = String(value)
      if (video) {
        video.muted = !value
        video.volume = value / 100
      }
      mute.title = value ? "Mute (m)" : "Unmute (m)"
      mute.setAttribute("aria-label",mute.title)
      if (unmute) unmute.hidden = Boolean(value)
      player.querySelector(".ytp-volume-tooltip").textContent = value ? value + "%" : "Muted"
    }
    function size(wide) {
      watch.toggleAttribute("theater",wide)
      theater.title = wide ? "Default view (t)" : "Theater mode (t)"
      theater.setAttribute("aria-label",theater.title)
      player.querySelector(".ytp-tooltip").textContent = theater.title
    }
    const rightControls = player.querySelector(".ytp-right-controls")
    const moreControls = player.querySelector(".ytp-expand-right-bottom-section-button")
    function more(open) {
      moreControls.setAttribute("aria-expanded",String(open))
    }
    function menu(open) {
      popup.hidden = !open
      settings.setAttribute("aria-expanded",String(open))
      if (open) {
        more(false)
        speed.focus()
      }
    }
    settings.addEventListener("click",() => menu(popup.hidden))
    moreControls.addEventListener("click",() => more(moreControls.getAttribute("aria-expanded") !== "true"))
    document.addEventListener("click",event => {
      if (!popup.hidden && !settings.contains(event.target) && !popup.contains(event.target)) menu(false)
      if (!rightControls.contains(event.target)) more(false)
    })
    document.addEventListener("keydown",event => {
      if (event.key !== "Escape") return
      if (!popup.hidden) {
        menu(false)
        settings.focus()
      } else if (moreControls.getAttribute("aria-expanded") === "true") {
        more(false)
        moreControls.focus()
      }
    })
    const autonav = player.querySelector(".ytp-autonav-toggle")
    const upNext = watch.querySelector('#related yt-lockup-view-model > form[id^="film-"]')
    const preferencesKey = "yt-player:" + new URLSearchParams(location.search).get("run")
    const captionWindow = player.querySelector(".ytp-caption-window-container")
    const segment = captionWindow.querySelector(".ytp-caption-segment")
    const textTrack = video?.addTextTrack("captions","English","en")
    if (textTrack) {
      textTrack.mode = "hidden"
      for (const [start,end,text] of JSON.parse(captionWindow.dataset.cues)) textTrack.addCue(new VTTCue(start,end,text))
    }
    function caption() {
      const text = subtitles.getAttribute("aria-pressed") === "true" && textTrack?.activeCues
        ? Array.from(textTrack.activeCues,cue => cue.text).join("\n") : ""
      segment.textContent = text
      captionWindow.hidden = !text
    }
    function captions(on) {
      subtitles.setAttribute("aria-pressed",String(on))
      caption()
    }
    function autoplay(on) {
      autonav.setAttribute("aria-checked",String(on))
      autonav.title = on ? "Autoplay is on" : "Autoplay is off"
      if (video) video.loop = !(on && upNext)
    }
    function remember() {
      try {
        sessionStorage.setItem(preferencesKey,JSON.stringify({autoplay:autonav.getAttribute("aria-checked") === "true",
          captions:subtitles.getAttribute("aria-pressed") === "true"}))
      } catch { return }
    }
    let preferences
    try { preferences = JSON.parse(sessionStorage.getItem(preferencesKey)) } catch { preferences = null }
    autoplay(preferences?.autoplay === true)
    captions(preferences?.captions === true)
    textTrack?.addEventListener("cuechange",caption)
    subtitles.addEventListener("click",() => {
      captions(subtitles.getAttribute("aria-pressed") !== "true")
      remember()
    })
    autonav.addEventListener("click",() => {
      autoplay(autonav.getAttribute("aria-checked") !== "true")
      remember()
    })
    video?.addEventListener("ended",() => {
      if (autonav.getAttribute("aria-checked") === "true" && upNext) upNext.requestSubmit()
    })
    unmute?.addEventListener("click",() => sound(level))
    video?.addEventListener("click",() => toggle.click())
    mute.addEventListener("click",() => sound(Number(volume.value) ? 0 : level))
    volume.addEventListener("input",() => sound(Number(volume.value)))
    theater.addEventListener("click",() => size(!watch.hasAttribute("theater")))
    let prior
    try {
      prior = JSON.parse(sessionStorage.getItem(key))
      sessionStorage.removeItem(key)
    } catch { prior = null }
    if (prior && prior.item === item) {
      if (Number.isFinite(prior.time) && prior.time >= 0 && prior.time <= 15) seek(prior.time)
      if (Number.isInteger(prior.volume) && prior.volume >= 0 && prior.volume <= 100) sound(prior.volume)
      if ([0.5,1,1.5,2].includes(prior.speed)) {
        speed.value = String(prior.speed)
        if (video) video.playbackRate = prior.speed
      }
      size(prior.wide === true)
    }
    operation.addEventListener("submit",() => {
      try {
        sessionStorage.setItem(key,JSON.stringify({item,time:video?.currentTime ?? Number(position.value),
          speed:Number(speed.value),volume:Number(volume.value),wide:watch.hasAttribute("theater")}))
      } catch { return }
    })
    rate()
    currentTime()
    display(Number(position.value))
  }
  document.addEventListener("keydown",event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.defaultPrevented) return
    if (event.target !== document.body && event.target !== slider &&
      !(toggle && player.contains(event.target) && !event.target.closest("input,select,textarea,[contenteditable]"))) return
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      seek((video?.currentTime ?? Number(position.value)) + (event.key === "ArrowLeft" ? -5 : 5))
    } else if (event.target === slider && ["Home","End"].includes(event.key)) {
      seek(event.key === "Home" ? 0 : 15)
    } else if (event.key === "f" && !event.repeat && document.fullscreenEnabled) {
      full.click()
    } else if (event.key === "m" && !event.repeat && mute) {
      mute.click()
    } else if (event.key === "c" && !event.repeat && subtitles) {
      subtitles.click()
    } else if (event.key === "t" && !event.repeat && theater) {
      theater.click()
    } else if ((event.key === " " && !event.target.closest("button") || event.key === "k") && !event.repeat) {
      if (toggle) toggle.click()
      else player.querySelector("[data-action=pause]")?.click()
    } else return
    event.preventDefault()
  })
}
for (const root of document.querySelectorAll("ytd-app,.short-app")) enableVideoPage(root)

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site"
function enableShorts(app) {
  const collapse = app.querySelector("[data-tt-collapse]")
  const notifications = app.closest("#app").querySelector('section[aria-keyshortcuts="Alt+T"]')
  const status = notifications.querySelector("output")
  const key = "shorts:" + location.pathname + location.search
  const home = app.querySelector(".tt-rail [data-e2e=nav-foryou] > button")
  const explore = app.querySelector("#main-content-explore_page")
  if (home && (explore || app.querySelector("#tt-profile"))) {
    const nav = home.closest("[role=navigation]")
    const items = explore ? nav.querySelectorAll(":scope > .TUXTooltip-reference") : []
    const upload = nav.querySelector("[data-e2e=nav-upload] > button")
    const narrow = matchMedia("(max-width:900px)")
    function highlight() {
      const normal = "css-5fjbzq-7937d88b--StyledTUXNavButton"
      const active = "css-hix29j-7937d88b--StyledTUXNavButton"
      for (const button of nav.querySelectorAll(".TUXButton[data-filter]")) {
        if (narrow.matches && button.getAttribute("aria-pressed") === "true") button.classList.replace(normal,active)
        else button.classList.replace(active,normal)
      }
    }
    function layout() {
      const focused = document.activeElement
      for (const item of items) {
        if (narrow.matches && item.parentElement === nav) {
          const heading = document.createElement("h2")
          item.replaceWith(heading)
          heading.append(item)
        } else if (!narrow.matches && item.parentElement.matches("h2")) item.parentElement.replaceWith(item)
      }
      const label = narrow.matches ? "For You" : "Home"
      home.setAttribute("aria-label",label)
      home.querySelector(".TUXButton-content > span").textContent = label
      for (const button of [home,upload]) {
        if (narrow.matches) button?.setAttribute("role","listitem")
        else button?.removeAttribute("role")
      }
      highlight()
      if (nav.contains(focused) && focused !== document.activeElement) focused.focus({preventScroll:true})
    }
    if (explore) nav.addEventListener("click",highlight)
    narrow.addEventListener("change",layout)
    if (narrow.matches) layout()
  }
  function size(compact) {
    app.classList.toggle("tt-compact",compact)
    collapse.setAttribute("aria-expanded",String(compact))
    collapse.setAttribute("aria-label",compact ? "Expand sidebar" : "Collapse sidebar")
  }
  try {
    size(sessionStorage.getItem(key + ":compact") === "true")
    const filter = sessionStorage.getItem(key + ":filter")
    sessionStorage.removeItem(key + ":filter")
    if (filter === "follow") app.querySelector('[data-filter="follow"]')?.click()
  } catch { size(false) }
  collapse.addEventListener("click",() => {
    const compact = !app.classList.contains("tt-compact")
    size(compact)
    status.value = compact ? "Sidebar collapsed" : "Sidebar expanded"
    try { sessionStorage.setItem(key + ":compact",String(compact)) } catch { return }
  })
  collapse.addEventListener("keydown",event => {
    if (event.repeat || !["Enter"," "].includes(event.key)) return
    event.preventDefault()
    collapse.click()
  })
  for (const tab of app.querySelectorAll("[data-tt-filter]")) {
    tab.addEventListener("click",() => {
      try { sessionStorage.setItem(key + ":filter",tab.dataset.ttFilter) } catch { return }
    })
  }
  for (const control of app.querySelectorAll("[popovertarget]")) {
    const popup = control.popoverTargetElement
    popup?.addEventListener("toggle",() => control.setAttribute("aria-expanded",String(popup.matches(":popover-open"))))
  }
  const link = app.querySelector("[data-tt-link]")
  if (link) {
    const address = new URL(location.pathname,location.origin)
    const run = new URLSearchParams(location.search).get("run")
    if (run) address.searchParams.set("run",run)
    link.value = address.href
    app.querySelector("[data-tt-select-link]").addEventListener("click",() => {
      link.focus()
      link.select()
    })
  }
  const grid = app.querySelector("#explore-item-list")
  const sorts = [...app.querySelectorAll("#user-post-sort-control button")]
  for (const button of sorts) {
    button.addEventListener("click",() => {
      const order = button.getAttribute("aria-label")
      const cards = [...grid.children]
      cards.sort((a,b) => {
        const age = a.dataset.ttIndex - b.dataset.ttIndex
        if (order === "Popular") return b.dataset.ttPlays - a.dataset.ttPlays || age
        return order === "Oldest" ? -age : age
      })
      grid.append(...cards)
      for (const other of sorts) other.setAttribute("aria-pressed",String(other === button))
      status.value = "Videos sorted by " + order
    })
  }
  function arrowKeys(buttons,activate) {
    for (const button of buttons) {
      button.addEventListener("keydown",event => {
        if (!["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return
        event.preventDefault()
        const delta = event.key === "ArrowRight" ? 1 : -1
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length-1 :
          (buttons.indexOf(button) + delta + buttons.length) % buttons.length
        buttons[next].focus()
        if (activate) buttons[next].click()
      })
    }
  }
  arrowKeys(sorts,true)
  const categories = app.querySelector("#category-list-container .chips")
  if (categories) {
    arrowKeys([...categories.querySelectorAll("button")],false)
    const arrow = app.querySelector('[data-e2e="horizontal-scroll-arrow-control"]')
    const refresh = () => {
      const width = categories.scrollWidth - categories.clientWidth
      arrow.parentElement.hidden = width <= 1
      const end = width - categories.scrollLeft <= 1
      arrow.toggleAttribute("data-start",end)
      arrow.setAttribute("aria-label",end ? "First categories" : "More categories")
    }
    const advance = () => {
      categories.scrollLeft = arrow.hasAttribute("data-start") ? 0 : categories.scrollLeft + categories.clientWidth * .75
      refresh()
    }
    arrow.addEventListener("click",advance)
    arrow.addEventListener("keydown",event => {
      if (!["Enter"," "].includes(event.key)) return
      event.preventDefault()
      advance()
    })
    new ResizeObserver(refresh).observe(categories)
    categories.addEventListener("scroll",refresh)
    refresh()
  }
  for (const tile of app.querySelectorAll("[data-e2e=explore-item]")) {
    const video = tile.querySelector("[data-tt-preview]")
    function preview(event) {
      if (event.propertyName !== "opacity" || document.hidden || !tile.matches(":hover,:focus")) return
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return
      if (!video.hasAttribute("src")) {
        video.preload = "auto"
        video.src = video.dataset.ttPreview
      }
      video.play().catch(() => video.classList.remove("tt-playing"))
    }
    function stop() {
      video.pause()
      video.classList.remove("tt-playing")
    }
    video.addEventListener("playing",() => {
      if (!video.paused) video.classList.add("tt-playing")
    })
    video.addEventListener("transitionend",preview)
    tile.addEventListener("pointerleave",stop)
    tile.addEventListener("blur",stop)
    tile.addEventListener("keydown",event => {
      if (!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(event.key)) return
      const clips = [...grid.querySelectorAll('[data-tt-index]:not([hidden]) [data-e2e=explore-item]')]
      const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length
      const delta = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" ? -columns : columns
      const index = event.key === "Home" ? 0 : event.key === "End" ? clips.length-1 : clips.indexOf(tile) + delta
      event.preventDefault()
      clips[index]?.focus()
    })
  }
  const viewer = app.querySelector("[data-e2e=browse-video]")
  const main = app.querySelector('[role="main"]')
  document.addEventListener("keydown",event => {
    if (event.altKey && event.code === "KeyT" && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault()
      notifications.focus()
      return
    }
    if (event.target === notifications && event.key === "Escape") main.focus()
    if ((event.target !== document.body && event.target !== main) || event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.defaultPrevented) return
    if (event.key === "/") {
      event.preventDefault()
      app.querySelector("[data-e2e=nav-search]").click()
      return
    }
    if (!viewer || !["ArrowUp","ArrowDown"].includes(event.key)) return
    event.preventDefault()
    const label = event.key === "ArrowUp" ? "Previous video" : "Next video"
    viewer.querySelector('button[aria-label="' + label + '"]')?.click()
  })
}
for (const app of document.querySelectorAll(".short-app")) enableShorts(app)
