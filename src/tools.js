// spec/index.md, "Story: Find and select"
function localSearchTools(event) {
  if (!(event.target instanceof Element) || event.defaultPrevented) return
  if (event.type === "keydown" && (!["Enter"," "].includes(event.key) || event.repeat ||
      !event.target.matches("[data-local-dialog]"))) return
  const regions = event.target.closest(".cl-link-expando-group > button[aria-controls]")
  if (regions) {
    const list = document.getElementById(regions.getAttribute("aria-controls"))
    if (!list || list.previousElementSibling !== regions) return
    list.hidden = !list.hidden
    regions.setAttribute("aria-expanded", String(!list.hidden))
    regions.closest(".cl-link-expando-group").classList.toggle("expanded",!list.hidden)
    return
  }
  const trigger = event.target.closest("[data-local-dialog]")
  if (trigger) {
    event.preventDefault()
    document.getElementById(trigger.dataset.localDialog)?.showModal()
    return
  }
  if (event.target.closest("[data-close-dialog]")) {
    event.target.closest("dialog")?.close()
    return
  }
  const query = document.querySelector("form.search :is(textarea.gLFyf,input.FjeS4b)")
  if (!query) return
  const example = event.target.closest("[data-example]")
  if (example) {
    example.closest("dialog")?.close()
    query.value = example.dataset.example
    query.focus()
    query.dispatchEvent(new Event("input",{bubbles:true}))
  }
  if (event.target.closest("[data-first-match]")) {
    event.preventDefault()
    const terms = query.value.toLowerCase().trim().split(/\s+/)
    const options = Array.from(query.form.querySelectorAll("[data-search][data-value]"))
    const candidate = options.find(node => terms.every(term => node.dataset.search.toLowerCase().includes(term))) ?? options[0]
    const form = document.querySelector("form.first-hit")
    if (!candidate || !form) return
    form.elements.namedItem("item").value = candidate.dataset.value
    form.requestSubmit()
  }
}
document.addEventListener("click",localSearchTools)
document.addEventListener("keydown",localSearchTools)

// spec/index.md, "Story: Enter a simulation"
const directoryFilter = document.querySelector(".directory-filter input")
if (directoryFilter) {
  const tiles = [...document.querySelectorAll("[data-directory-site]")]
  const result = document.querySelector(".directory-filter [role=status]")
  const empty = document.querySelector(".directory .empty")
  const menu = document.querySelector(".directory-tools details")
  function filterSites() {
    const terms = directoryFilter.value.trim().toLowerCase().split(/\s+/)
    let visible = 0
    for (const tile of tiles) {
      const data = tile.dataset.directorySite.toLowerCase()
      tile.hidden = !terms.every(term => data.includes(term))
      if (!tile.hidden) visible++
    }
    empty.hidden = visible > 0
    result.textContent = visible + (visible === 1 ? " website" : " websites")
  }
  filterSites()
  directoryFilter.addEventListener("input",filterSites)
  empty.querySelector("button").addEventListener("click",() => {
    directoryFilter.value = ""
    filterSites()
    directoryFilter.focus()
  })
  document.addEventListener("click",event => {
    if (!menu.contains(event.target)) menu.open = false
  })
  menu.addEventListener("keydown",event => {
    if (event.key !== "Escape") return
    menu.open = false
    menu.querySelector("summary").focus()
  })
  for (const dialog of document.querySelectorAll(".task-brief")) {
    const field = dialog.querySelector("textarea")
    const status = dialog.querySelector("[role=status]")
    dialog.addEventListener("close",() => { status.textContent = "" })
    dialog.querySelector("[data-copy-prompt]").addEventListener("click",async () => {
      try {
        await navigator.clipboard.writeText(field.value)
        status.textContent = "Prompt copied"
      } catch {
        field.focus()
        field.select()
        status.textContent = "Prompt selected. Use your browser’s Copy command."
      }
    })
  }
}
