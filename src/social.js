// spec/index.md, "Story: Find and select"
function attachTimeline(list) {
  const tabs = [...list.querySelectorAll('[role="tab"]')]
  const panel = document.getElementById("results")
  function select(tab) {
    for (const item of tabs) {
      item.setAttribute("aria-selected", String(item === tab))
      item.tabIndex = item === tab ? 0 : -1
    }
    panel.setAttribute("aria-labelledby", tab.id)
    tab.focus()
  }
  for (const tab of tabs) {
    tab.addEventListener("click",event => {
      event.preventDefault()
      select(tab)
    })
    tab.addEventListener("keydown",event => {
      if (!["ArrowLeft","ArrowRight","Home","End"," "].includes(event.key)) return
      event.preventDefault()
      if (event.key === " ") select(tab)
      else if (event.key === "Home") select(tabs[0])
      else if (event.key === "End") select(tabs.at(-1))
      else select(tabs.find(item => item !== tab))
    })
  }
}
for (const list of document.querySelectorAll('.social [role="tablist"][aria-label=Timeline]')) attachTimeline(list)

function attachProfile(root) {
  const menu = root.querySelector('[aria-controls="profile-options"]')
  const options = root.querySelector("#profile-options")
  const toggle = open => {
    options.hidden = !open
    menu.setAttribute("aria-expanded",String(open))
  }
  menu.addEventListener("click",() => toggle(options.hidden))
  menu.addEventListener("keydown",event => {
    if (menu.tagName !== "DIV" || ![" ","Enter"].includes(event.key)) return
    event.preventDefault()
    toggle(options.hidden)
  })
  document.addEventListener("click",event => {
    if (!event.target.closest(".profile-menu")) toggle(false)
  })
  document.addEventListener("keydown",event => {
    if (event.key !== "Escape" || options.hidden) return
    toggle(false)
    menu.focus()
  })
  const tabs = [...root.querySelectorAll('a[aria-controls^="panel-"]')]
  function select(tab) {
    for (const item of tabs) {
      const active = item === tab
      item.setAttribute(item.matches('[role=tab]') ? "aria-selected" : "aria-current",String(active))
      if (item.matches('[role=tab]')) item.tabIndex = active ? 0 : -1
      document.getElementById(item.getAttribute("aria-controls")).hidden = !active
    }
    tab.focus()
  }
  for (const tab of tabs) {
    tab.addEventListener("click",event => {
      event.preventDefault()
      select(tab)
    })
    tab.addEventListener("keydown",event => {
      if (!["ArrowLeft","ArrowRight","Home","End"," "].includes(event.key)) return
      event.preventDefault()
      const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0
      select(event.key === "Home" ? tabs[0] : event.key === "End" ? tabs.at(-1) :
        tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length])
    })
  }
  root.querySelector(".top-card-layout__cta")?.addEventListener("click",event => {
    event.preventDefault()
    select(tabs[1])
  })
  const story = root.querySelector(".ig-highlights ul")
  if (story) {
    const prev = root.querySelector('[aria-label=Previous]')
    const next = root.querySelector('[aria-label=Next]')
    function update() {
      prev.hidden = story.scrollLeft <= 1
      next.hidden = Math.ceil(story.scrollLeft + story.clientWidth) >= story.scrollWidth
    }
    story.addEventListener("scroll",update)
    window.addEventListener("resize",update)
    prev.addEventListener("click",() => story.scrollBy(-story.clientWidth,0))
    next.addEventListener("click",() => story.scrollBy(story.clientWidth,0))
    update()
  }
  const dialog = root.querySelector("dialog")
  if (!dialog) return
  dialog.querySelector("button").addEventListener("click",() => dialog.close())
  for (const link of root.querySelectorAll("[data-photo]")) {
    link.addEventListener("click",event => {
      event.preventDefault()
      const source = link.querySelector("img")
      const preview = dialog.querySelector("img")
      preview.setAttribute("src",source.getAttribute("src"))
      preview.alt = source.alt
      dialog.querySelector("p").textContent = source.alt
      dialog.showModal()
    })
  }
}
for (const root of document.querySelectorAll(".viewing-profile")) attachProfile(root)
