// spec/index.md, "Story: Find and select"
function musicViews(root) {
  const panels = [...root.querySelectorAll("[data-panel]")]
  const buttons = [...root.querySelectorAll("[data-view]")]
  for (const button of buttons) {
    button.addEventListener("click",() => {
      const name = button.getAttribute("aria-pressed") === "true" ? "discover" : button.dataset.view
      for (const target of buttons) target.setAttribute("aria-pressed",String(target.dataset.view === name))
      for (const panel of panels) panel.hidden = panel.dataset.panel !== name
      const shown = panels.find(panel => !panel.hidden)
      if (shown && shown.getBoundingClientRect().top < 0) shown.scrollIntoView({block:"start"})
    })
  }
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

// spec/index.md, "Story: Participate on a site"
function musicPlayer(root) {
  const player = root.querySelector(".sp-rail")
  if (!player) return
  const audio = player.querySelector("audio")
  const seek = player.querySelector('[aria-label="Playback position"]')
  const clock = player.querySelector("[data-clock]")
  const track = player.dataset.track
  const cache = "preview:"+location.pathname+location.search
  function position(value) {
    seek.value = String(value)
    clock.textContent = "0:0"+Math.floor(value)
    seek.setAttribute("aria-valuetext",clock.textContent+" of 0:08")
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
    const label = quiet ? "Unmute" : "Mute"
    mute.setAttribute("aria-label",label)
    mute.querySelector("span").textContent = label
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
  musicPlayer(root)
}
