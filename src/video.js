// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site"
function enableVideoPage(app) {
  const player = app.querySelector(".html5-video-player")
  const video = player?.querySelector("video")
  const filters = Array.from(app.querySelectorAll("[data-filter]"))
  function filter(current) {
    const mode = current.dataset.filter
    let shown = 0
    for (const tile of app.querySelectorAll("[data-follow][data-like][data-save]")) {
      tile.hidden = mode !== "all" && tile.dataset[mode] !== "true"
      if (!tile.hidden) shown++
    }
    const empty = app.querySelector("[data-filter-empty]")
    if (empty) empty.hidden = shown > 0 || mode === "all"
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
  tabs(filters,filter)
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
  const query = app.querySelector("yt-searchbox input[name=search_query]")
  if (query) {
    const clear = app.querySelector(".ytSearchboxComponentClearButtonWrapper")
    query.addEventListener("input",() => { clear.hidden = !query.value })
    clear.querySelector("button").addEventListener("click",() => {
      query.value = ""
      query.dispatchEvent(new Event("input",{bubbles:true}))
      query.focus()
    })
    document.addEventListener("keydown",event => {
      if (event.target !== document.body || event.altKey || event.ctrlKey || event.metaKey || event.key !== "/") return
      event.preventDefault()
      query.focus()
    })
  }
  const guide = app.querySelector("[data-video-guide]")
  guide?.addEventListener("click",() => {
    const expanded = guide.getAttribute("aria-expanded") !== "true"
    guide.setAttribute("aria-expanded",String(expanded))
    app.classList.toggle("show-guide",expanded)
  })
  app.querySelector("[data-post]")?.addEventListener("click",() => {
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
  function display(seconds) {
    position.value = String(seconds)
    time.textContent = "0:" + String(Math.floor(seconds)).padStart(2,"0")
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
    const operation = player.querySelector("#yt-operation")
    const item = new FormData(operation).get("item")
    const key = "movie:" + location.pathname + location.search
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
    }
    function size(wide) {
      watch.toggleAttribute("theater",wide)
      theater.title = wide ? "Default view (t)" : "Theater mode (t)"
      theater.setAttribute("aria-label",theater.title)
    }
    function menu(open) {
      popup.hidden = !open
      settings.setAttribute("aria-expanded",String(open))
      if (open) speed.focus()
    }
    settings.addEventListener("click",() => menu(popup.hidden))
    document.addEventListener("click",event => {
      if (!popup.hidden && !settings.contains(event.target) && !popup.contains(event.target)) menu(false)
    })
    document.addEventListener("keydown",event => {
      if (event.key === "Escape" && !popup.hidden) {
        menu(false)
        settings.focus()
      }
    })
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
