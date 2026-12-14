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
    }
  }
  for (const control of filters) {
    control.addEventListener("click",() => filter(control))
    if (control.getAttribute("role") !== "tab") continue
    control.addEventListener("keydown",event => {
      if (event.repeat) return
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault()
        filter(control)
      }
      if (["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) {
        event.preventDefault()
        const step = event.key === "ArrowLeft" ? -1 : 1
        const i = event.key === "Home" ? 0 : event.key === "End" ? filters.length-1 :
          (filters.indexOf(control) + step + filters.length) % filters.length
        filters[i].focus()
        filter(filters[i])
      }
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
  if (!video) {
    document.addEventListener("keydown",event => {
      if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.target !== document.body || event.repeat) return
      if (event.key === "f" && document.fullscreenEnabled) full.click()
      else if (event.key === "k" || event.key === " ") player.querySelector("[data-action=play]")?.click()
      else return
      event.preventDefault()
    })
    return
  }
  const position = player.querySelector("[aria-label=Seek]")
  const speed = player.querySelector("select")
  const time = player.querySelector("[data-elapsed]")
  video.addEventListener("timeupdate",() => {
    position.value = video.currentTime
    time.textContent = "0:" + String(Math.floor(video.currentTime)).padStart(2,"0")
  })
  position.addEventListener("input",() => { video.currentTime = Number(position.value) })
  speed.addEventListener("change",() => { video.playbackRate = Number(speed.value) })
  document.addEventListener("keydown",event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.target !== document.body) return
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault()
      video.currentTime = Math.min(15,Math.max(0,video.currentTime + (event.key === "ArrowLeft" ? -5 : 5)))
    } else if (event.key === "f" && !event.repeat && document.fullscreenEnabled) {
      event.preventDefault()
      full.click()
    } else if ((event.key === " " || event.key === "k") && !event.repeat) {
      event.preventDefault()
      player.querySelector("[data-action=pause]")?.click()
    }
  })
}
for (const root of document.querySelectorAll("ytd-app,.short-app")) enableVideoPage(root)
