// spec/index.md, "Story: Find and select"
function musicViews(root) {
  const panels = [...root.querySelectorAll("[data-panel]")]
  const buttons = [...root.querySelectorAll("[data-view]")]
  const field = root.querySelector('input[data-testid="search-input"]')
  const trigger = root.querySelector('#sp-browse [data-testid="search"]')
  const clear = root.querySelector('button[data-testid="clear-button"]')
  const status = field.parentElement.querySelector('[role="status"]')
  root.addEventListener("input",event => {
    if (event.target !== field) return
    clear.hidden = !field.value
    const count = root.querySelectorAll('#search-dropdown [role=option]:not([hidden])').length
    status.textContent = field.value.trim() ? count+" suggestion"+(count === 1 ? "" : "s") : ""
  })
  field.addEventListener("blur",() => { status.textContent = "" })
  function openSearch() {
    field.focus()
    field.select()
  }
  trigger.addEventListener("click",openSearch)
  document.addEventListener("keydown",event => {
    if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.isComposing || event.key.toLowerCase() !== "l" || root.querySelector("dialog[open]")) return
    event.preventDefault()
    openSearch()
  })
  const compact = matchMedia("(max-width:479px)")
  const browse = trigger.closest("[data-panel]")
  const [home,after] = [browse.parentElement,browse.nextElementSibling]
  const scroller = root.querySelector(".main-view-container__scroll-node")
  const parked = root.querySelector(".rr3AwF0UoO45NOY__aIz")
  const tiles = [...root.querySelectorAll(".sp-browse button")].map(button => {
    const link = document.createElement("a")
    link.setAttribute("role","button")
    link.setAttribute("aria-label",button.getAttribute("aria-label"))
    link.title = button.title
    Object.assign(link.dataset,button.dataset)
    const form = button.form
    if (form) {
      const address = new URL(form.action)
      address.pathname = address.pathname.startsWith("/sites/spotify/") ? "/sites/spotify/search" : "/search"
      address.searchParams.set("q",form.elements.namedItem("q")?.value ?? button.title)
      link.href = address.href
      link.addEventListener("click",event => {
        event.preventDefault()
        form.requestSubmit()
      })
    } else {
      link.href = "#sp-"+button.dataset.view
      buttons.push(link)
    }
    link.addEventListener("keydown",event => {
      if (event.key !== " ") return
      event.preventDefault()
      if (!event.repeat) link.click()
    })
    const box = document.createElement("div")
    box.className = "e-101111-legacy-box e-101111-legacy-box--tinted qhupWfQIWklhrEk2K4j8"
    const label = button.querySelector("span")
    const text = document.createElement("p")
    text.className = "e-101111-text encore-text-body-medium-bold iuKNjaBiGhQvVjOFHcUI"
    text.dataset.testid = label.dataset.testid
    text.textContent = label.textContent
    box.append(text)
    link.append(box)
    const art = button.querySelector(".sp-art")
    const tile = form ?? button
    return () => {
      const [from,to] = compact.matches ? [button,link] : [link,button]
      const focused = from === document.activeElement
      art.classList.toggle("e-101111-legacy-image",compact.matches)
      const container = compact.matches ? box : button
      container.append(art)
      if (compact.matches) {
        tile.replaceWith(link)
        button.remove()
        if (form) parked.append(form)
      } else {
        form?.append(button)
        link.replaceWith(tile)
      }
      if (focused) to.focus({preventScroll:true})
    }
  })
  const layoutTiles = () => {
    tiles.forEach(layout => layout())
    const focused = document.activeElement
    if (compact.matches) scroller.prepend(browse)
    else home.insertBefore(browse,after)
    if (browse.contains(focused)) focused.focus({preventScroll:true})
  }
  if (compact.matches) layoutTiles()
  compact.addEventListener("change",layoutTiles)
  function empty() {
    field.value = ""
    field.dispatchEvent(new Event("input",{bubbles:true}))
    field.focus()
  }
  clear.addEventListener("click",empty)
  field.form.addEventListener("mousedown",event => {
    if (compact.matches && document.activeElement === field && event.target instanceof Element && event.target.closest("button")) event.preventDefault()
  })
  root.addEventListener("keydown",event => {
    if (event.target !== field || event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
    event.preventDefault()
    if (field.value) empty()
    else if (compact.matches) {
      field.blur()
      if (!trigger.closest("[data-panel]").hidden) trigger.focus()
    }
  })
  const expand = root.querySelector('button[aria-controls="sp-now-panel"]')
  const now = root.querySelector("#sp-now-panel")
  expand.addEventListener("click",() => {
    now.hidden = !now.hidden
    const label = (now.hidden ? "Show" : "Hide")+" Now Playing view"
    expand.setAttribute("aria-label",label)
    expand.setAttribute("aria-expanded",String(!now.hidden))
    expand.title = label
  })
  now.addEventListener("keydown",event => {
    if (event.key !== "Escape" || now.hidden) return
    event.preventDefault()
    expand.click()
    expand.focus()
  })
  function show(button) {
    const name = button.getAttribute("aria-pressed") === "true" ? "discover" : button.dataset.view
    for (const target of buttons) {
      const attr = target.matches("a:not([role=button])") ? "aria-current" : "aria-pressed"
      target.setAttribute(attr,String(target.dataset.view === name))
    }
    for (const panel of panels) panel.hidden = panel.dataset.panel !== name
    const shown = panels.find(panel => !panel.hidden)
    if (!shown) return
    if (button.closest(".sp-browse,.sp-queued") || button.tagName === "A" || name === "browse") shown.focus({preventScroll:true})
    const top = shown.getBoundingClientRect().top
    if (name === "browse" && compact.matches) window.scrollTo(0,0)
    else if (top < 0 || top > innerHeight - 180) shown.scrollIntoView({block:"start"})
  }
  for (const button of buttons) {
    button.addEventListener("click",event => {
      if (button.tagName === "A") event.preventDefault()
      show(button)
    })
  }
  const linked = buttons.find(button => button.closest(".sp-browse") && location.hash === "#sp-"+button.dataset.view)
  if (linked) show(linked)
  root.addEventListener("keydown",event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(event.target instanceof Element)) return
    const grid = event.target.closest('[role="grid"]')
    const item = event.target.closest("[data-song]")
    if (!grid || !item) return
    const songs = [...grid.querySelectorAll("[data-song]")]
    const here = songs.indexOf(item)
    const next = {ArrowRight:here+1,ArrowDown:here+1,ArrowLeft:here-1,ArrowUp:here-1,Home:0,End:songs.length-1}
    if (!Object.hasOwn(next,event.key)) return
    event.preventDefault()
    const song = songs[next[event.key]]
    const selector = event.target.closest(".sp-play") ? ".sp-play button" : ".sp-track button"
    song?.querySelector(selector)?.focus()
  })
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site"
function musicRange(handle,range,value) {
  const drag = event => {
    if (!handle.hasPointerCapture(event.pointerId)) return
    range.value = String(value(event.clientX))
    range.dispatchEvent(new Event("input",{bubbles:true}))
  }
  handle.addEventListener("pointerdown",event => {
    if (range.disabled || !event.isPrimary || event.button !== 0) return
    event.preventDefault()
    range.focus({preventScroll:true})
    handle.setPointerCapture(event.pointerId)
    drag(event)
  })
  handle.addEventListener("pointermove",drag)
  handle.addEventListener("lostpointercapture",() => range.dispatchEvent(new Event("change",{bubbles:true})))
}

// spec/index.md, "Story: Find and select"
function musicLibrary(root) {
  const layout = root.querySelector(".PbMBx95owTmQYYdfnp3j")
  const sidebar = root.querySelector("#Desktop_LeftSidebar_Id")
  const handle = sidebar.querySelector(".LayoutResizer__resize-bar")
  const range = handle.querySelector("input")
  const sync = () => {
    range.value = String(Math.round(sidebar.getBoundingClientRect().width))
    range.setAttribute("aria-valuetext",range.value+" pixels")
  }
  range.addEventListener("input",() => {
    layout.style.setProperty("--sp-library-width",range.value+"px")
    sync()
  })
  musicRange(handle,range,x => x-sidebar.getBoundingClientRect().left-4)
  handle.addEventListener("dblclick",() => {
    layout.style.removeProperty("--sp-library-width")
    sync()
  })
  window.addEventListener("resize",sync)
  sync()
}

// spec/index.md, "Story: Participate on a site"
function musicQueue(root,player,audio) {
  const shuffle = player.querySelector("[data-shuffle]")
  const repeat = player.querySelector('[data-testid="control-button-repeat"]')
  const queue = root.querySelector('#sp-queue [role="presentation"]')
  const tracks = [...queue.children]
  const preferences = "queue:"+location.pathname+location.search
  const button = player.querySelector('[data-testid="control-button-playpause"]')
  const upcoming = root.querySelector('[data-testid="next-in-queue"]')
  function apply(shuffled,loop) {
    const order = shuffled ? [tracks[0],...tracks.slice(1).reverse()] : tracks
    queue.replaceChildren(...order)
    const next = order[1 % order.length]
    upcoming.dataset.track = next.dataset.song
    const art = next.querySelector(".sp-art")
    if (art) upcoming.querySelector(".sp-art")?.replaceWith(art.cloneNode(true))
    upcoming.querySelector(".sp-up-title").textContent = next.querySelector(".sp-track button").textContent
    upcoming.querySelector(".sp-up-artist").textContent = next.querySelector(".sp-artist button").textContent
    root.querySelector('#sp-next [name="item"]').value = order[1 % order.length].dataset.song
    root.querySelector('#sp-previous [name="item"]').value = order.at(-1).dataset.song
    shuffle.setAttribute("aria-pressed",String(shuffled))
    shuffle.title = (shuffled ? "Disable" : "Enable")+" shuffle"
    shuffle.setAttribute("aria-label",shuffle.title)
    repeat.setAttribute("aria-checked",String(loop))
    repeat.title = (loop ? "Disable" : "Enable")+" repeat"
    repeat.setAttribute("aria-label",repeat.title)
    if (audio) audio.loop = loop
  }
  let saved
  try { saved = JSON.parse(sessionStorage.getItem(preferences)) } catch { saved = null }
  apply(saved?.shuffle === true,saved?.repeat !== false)
  function toggle(event) {
    const state = {
      shuffle:(shuffle.getAttribute("aria-pressed") === "true") !== (event.currentTarget === shuffle),
      repeat:(repeat.getAttribute("aria-checked") === "true") !== (event.currentTarget === repeat)
    }
    apply(state.shuffle,state.repeat)
    const changed = event.currentTarget === shuffle ? "shuffle" : "repeat"
    document.getElementById("sp-announce").textContent = changed+" "+(state[changed] ? "enabled" : "disabled")
    try { sessionStorage.setItem(preferences,JSON.stringify(state)) } catch { return }
  }
  shuffle.addEventListener("click",toggle)
  repeat.addEventListener("click",toggle)
  audio?.addEventListener("ended",() => {
    if (!audio.loop && button.dataset.action === "pause") button.form.requestSubmit(button)
  })
  root.addEventListener("submit",event => {
    if (!["reset","signOut"].includes(new FormData(event.target).get("operation"))) return
    try { sessionStorage.removeItem(preferences) } catch { return }
  })
}

// spec/index.md, "Story: Participate on a site"
function musicPlayer(root) {
  const player = root.querySelector('[data-testid="now-playing-bar"]')
  if (!player) return
  const audio = player.querySelector("audio")
  musicQueue(root,player,audio)
  for (const bar of player.querySelectorAll('[data-testid="progress-bar"]')) {
    const range = bar.parentElement.querySelector("input")
    musicRange(bar,range,x => {
      const bounds = bar.getBoundingClientRect()
      return (x-bounds.left)/bounds.width*Number(range.max)
    })
  }
  const seek = player.querySelector('[aria-label="Playback position"]')
  const clock = player.querySelector("[data-clock]")
  const track = player.dataset.track
  const cache = "preview:"+location.pathname+location.search
  const [minutes,seconds] = seek.dataset.length.split(":").map(Number)
  const length = minutes*60+seconds
  function position(value) {
    seek.value = String(value)
    const elapsed = Math.floor(value/Number(seek.max)*length)
    clock.textContent = Math.floor(elapsed/60)+":"+String(elapsed%60).padStart(2,"0")
    seek.setAttribute("aria-valuetext",clock.textContent+" of "+seek.dataset.length)
    seek.closest('[data-testid="playback-progressbar"]').style.setProperty("--sp-position",100*value/Number(seek.max)+"%")
  }
  let resume = 0
  try {
    const prior = JSON.parse(sessionStorage.getItem(cache))
    if (prior?.track === track && Number.isFinite(prior.time) && prior.time >= 0 && prior.time < 8 && player.dataset.started === "true") {
      resume = prior.time
    }
  } catch { resume = 0 }
  position(resume)
  root.addEventListener("submit",event => {
    const fields = new FormData(event.target)
    const action = fields.get("operation")
    try {
      if (["reset","signOut"].includes(action) || (action === "play" && fields.get("item") !== track)) {
        sessionStorage.removeItem(cache)
      } else if (audio) sessionStorage.setItem(cache,JSON.stringify({track,time:audio.currentTime}))
    } catch { return }
  })
  if (!audio) return
  function loaded() {
    if (resume) audio.currentTime = resume
    seek.max = String(audio.duration)
    position(audio.currentTime)
  }
  if (audio.readyState >= 1) loaded()
  else audio.addEventListener("loadedmetadata",loaded,{once:true})
  audio.addEventListener("timeupdate",() => position(audio.currentTime))
  seek.addEventListener("input",() => {
    audio.currentTime = seek.valueAsNumber
    position(audio.currentTime)
  })
  const mute = player.querySelector("[data-mute]")
  const volume = player.querySelector('[aria-label="Volume"]')
  function syncVolume() {
    const quiet = audio.muted || !audio.volume
    volume.value = String(quiet ? 0 : Math.round(audio.volume*100))
    volume.closest('[data-testid="volume-bar"]').style.setProperty("--sp-position",volume.value+"%")
    volume.setAttribute("aria-valuetext",volume.value+"%")
    const label = quiet ? "Unmute" : "Mute"
    mute.setAttribute("aria-label",label)
    mute.title = label
  }
  audio.addEventListener("volumechange",syncVolume)
  mute.addEventListener("click",() => {
    if (!audio.volume) audio.volume = 0.5
    audio.muted = !audio.muted
    syncVolume()
  })
  volume.addEventListener("input",() => {
    audio.volume = volume.valueAsNumber/100
    audio.muted = !audio.volume
    syncVolume()
  })
  syncVolume()
}

for (const root of document.querySelectorAll(".sp-app")) {
  musicViews(root)
  musicLibrary(root)
  musicPlayer(root)
}
