// spec/index.md, "Story: Find and select"
const dnsGuide = document.querySelector(".dns-guide")
if (dnsGuide) {
  const nav = dnsGuide.querySelector("#desktop-sidebar")
  const mobile = dnsGuide.querySelector("[data-menu-btn]")
  const theme = dnsGuide.querySelector("[data-nb-theme-toggle]")
  const filter = nav.querySelector("input")
  const empty = nav.querySelector("[role=status]")
  const groups = [...nav.querySelectorAll("[data-nb-collapsible-trigger]")]
  const rows = [...nav.querySelectorAll("li")].reverse()
  const opener = dnsGuide.querySelector("[data-search-trigger]")
  const search = dnsGuide.querySelector("#docs-search")
  const field = search.querySelector("input")
  const status = search.querySelector("[role=status]")
  const links = [...search.querySelectorAll("ul > li > a")]
  const summary = dnsGuide.querySelector("#doc-summary")
  const markdown = dnsGuide.querySelector("#markdown")
  const jump = dnsGuide.querySelector("[data-nb-mobile-toc-select]")
  const toc = [...dnsGuide.querySelectorAll("[data-nb-toc-link]")]
  const feedback = dnsGuide.querySelector("#feedback-form-content").cloneNode(true)
  feedback.id = "feedback-form-toc"
  const island = document.createElement("astro-island")
  island.append(feedback)
  dnsGuide.querySelector("[data-nb-toc]").nextElementSibling.prepend(island)
  for (const anchor of dnsGuide.querySelectorAll(".anchor-link")) {
    anchor.setAttribute("aria-label","Link to "+anchor.previousElementSibling.textContent)
  }
  const focusTop = () => {
    for (const link of toc) link.setAttribute("aria-current",String(link.hash === (location.hash || "#_top")))
    if (toc.some(link => link.hash === location.hash)) jump.value = location.hash.slice(1)
    else jump.value = "_top"
  }
  window.addEventListener("hashchange",focusTop)
  focusTop()
  jump.addEventListener("change",() => { location.hash = jump.value })
  theme.addEventListener("click",() => {
    const choices = ["system","light","dark"]
    const value = (choices.indexOf(dnsGuide.dataset.theme ?? "system")+1)%choices.length
    dnsGuide.dataset.theme = choices[value]
    theme.setAttribute("aria-label","Theme: "+choices[value]+". Activate to switch to "+choices[(value+1)%choices.length]+".")
  })
  function toggle(button,open) {
    button.setAttribute("aria-expanded",String(open))
    button.dataset.nbState = button.nextElementSibling.dataset.nbState = open ? "open" : "closed"
  }
  for (const button of groups) button.addEventListener("click",() => toggle(button,button.dataset.nbState === "closed"))
  let filtering = false
  const previous = new Set()
  filter.addEventListener("input",() => {
    const query = filter.value.trim().toLowerCase()
    if (query && !filtering) for (const group of groups) {
      if (group.dataset.nbState === "open") previous.add(group)
    }
    filtering = Boolean(query)
    for (const row of rows) {
      const group = row.firstElementChild.matches("[data-nb-collapsible]") ? row.firstElementChild.firstElementChild : null
      const own = (group ?? row.firstElementChild).textContent.toLowerCase().includes(query)
      const match = own || group && group.nextElementSibling.querySelector("li:not([hidden])")
      row.hidden = !match
      if (group) {
        if (own) for (const child of row.querySelectorAll("li")) child.hidden = false
        toggle(group,query ? Boolean(match) : previous.has(group))
      }
    }
    if (!query) previous.clear()
    empty.hidden = rows.some(row => !row.hidden)
  })
  const phone = window.matchMedia("(max-width:600px)")
  const dashboard = dnsGuide.querySelector("#header-login-button")
  const actions = dnsGuide.querySelector("[data-nb-page-actions]")
  const setup = actions.querySelector("[data-nb-page-actions-agent]")
  function placeMenuLinks() {
    if (phone.matches) nav.querySelector(".bg-background").after(dashboard,setup)
    else {
      mobile.before(dashboard)
      actions.append(setup)
    }
  }
  if (phone.matches) placeMenuLinks()
  phone.addEventListener("change",placeMenuLinks)
  function mobileMenu(open) {
    nav.classList.toggle("mobile-open",open)
    mobile.setAttribute("aria-expanded",String(open))
    mobile.setAttribute("aria-label",open ? "Close navigation" : "Open navigation")
    if (open) filter.focus()
  }
  mobile.setAttribute("aria-controls",nav.id)
  mobileMenu(false)
  mobile.addEventListener("click",() => mobileMenu(!nav.classList.contains("mobile-open")))
  nav.addEventListener("click",event => {
    if (!event.target.closest("a")) return
    mobileMenu(false)
    if (phone.matches) mobile.focus()
  })
  function results() {
    const terms = field.value.toLowerCase().trim().split(/\s+/)
    const hits = links.filter(link => {
      const row = link.parentElement
      row.hidden = !terms.every(term => row.textContent.toLowerCase().includes(term))
      return !row.hidden
    })
    status.textContent = hits.length ? hits.length+" results" : "No matching documentation"
    return hits
  }
  function openSearch() {
    mobileMenu(false)
    if (phone.matches) opener.focus()
    field.value = ""
    results()
    search.showModal()
    field.focus()
    search.scrollTop = 0
  }
  opener.addEventListener("click",openSearch)
  field.addEventListener("input",results)
  search.addEventListener("keydown",event => {
    if (event.isComposing) return
    if (event.target === field && event.key === "Enter") {
      event.preventDefault()
      results()[0]?.click()
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      const options = [field,...results()]
      const step = event.key === "ArrowDown" ? 1 : -1
      options[(options.indexOf(document.activeElement)+step+options.length)%options.length].focus()
    }
  })
  document.addEventListener("keydown",event => {
    if (event.isComposing || dnsGuide.querySelector("dialog[open]")) return
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault()
      openSearch()
    } else if (event.key === "/" && event.target !== filter) {
      event.preventDefault()
      if (mobile.getClientRects().length) mobileMenu(true)
      filter.focus()
    } else if (event.key === "Escape" && nav.classList.contains("mobile-open")) {
      mobileMenu(false)
      mobile.focus()
    }
  })
  dnsGuide.addEventListener("click",event => {
    const close = event.target.closest("[data-doc-close]")
    if (close) return close.closest("dialog").close()
    const anchor = event.target.closest('a[href^="#"]')
    if (!anchor) return
    if (search.open) search.close()
    if (anchor.hash === "#docs-search") {
      event.preventDefault()
      openSearch()
    } else if (anchor.hash === "#markdown") {
      event.preventDefault()
      markdown.showModal()
    } else if (anchor.hash.startsWith("#topic-")) {
      event.preventDefault()
      const entry = document.getElementById(anchor.hash.slice(1))
      summary.querySelector("h2").textContent = entry.querySelector("a").textContent
      summary.querySelector("code").textContent = entry.dataset.path
      summary.querySelector("p").textContent = entry.querySelector("p").textContent
      summary.showModal()
    }
  })
  dnsGuide.querySelector("[data-nb-page-actions-copy]").addEventListener("click",() => {
    markdown.showModal()
    markdown.querySelector("textarea").select()
  })
  for (const button of dnsGuide.querySelectorAll('[id^="feedback-form"] button')) {
    button.addEventListener("click",() => {
      for (const group of dnsGuide.querySelectorAll('[id^="feedback-form"]')) {
        group.querySelector("p").textContent = "Feedback noted locally"
        group.querySelector("div").hidden = true
      }
    })
  }
}

// spec/index.md, "Story: Find and select"
const cfHome = document.querySelector(".cf-home")
if (cfHome) {
  const toggles = [...cfHome.querySelectorAll("header button[aria-controls]")]
  const folds = [...cfHome.querySelectorAll("header details")]
  const panelOf = button => document.getElementById(button.getAttribute("aria-controls"))
  const expanded = button => button.getAttribute("aria-expanded") === "true"
  function show(button,open) {
    button.setAttribute("aria-expanded",String(open))
    panelOf(button).hidden = !open
    if (button.classList.contains("cf-home-menu-button")) button.setAttribute("aria-label",open ? "Close menu" : "Open menu")
  }
  function closeAll(keep) {
    for (const button of toggles) if (button !== keep && expanded(button)) show(button,false)
    for (const fold of folds) if (fold !== keep && fold.open) fold.open = false
  }
  for (const button of toggles) button.addEventListener("click",() => {
    const open = !expanded(button)
    closeAll(button)
    show(button,open)
  })
  for (const fold of folds) fold.addEventListener("toggle",() => {
    fold.querySelector("summary").setAttribute("aria-expanded",String(fold.open))
    if (fold.open) closeAll(fold)
  })
  document.addEventListener("keydown",event => {
    if (event.key !== "Escape" || event.isComposing) return
    const button = toggles.find(expanded)
    const fold = folds.find(item => item.open)
    if (button) {
      show(button,false)
      button.focus()
    } else if (fold) {
      fold.open = false
      fold.querySelector("summary").focus()
    }
  })
  cfHome.addEventListener("focusout",event => {
    const next = event.relatedTarget instanceof Node ? event.relatedTarget : null
    for (const button of toggles) if (expanded(button) && !(next && (button.contains(next) || panelOf(button).contains(next)))) show(button,false)
    for (const fold of folds) if (fold.open && !(next && fold.contains(next))) fold.open = false
  })
  const opener = cfHome.querySelector("#cf-home-search-button")
  const search = cfHome.querySelector("#cf-home-search")
  const field = search.querySelector("input[name=q]")
  const status = search.querySelector("[role=status]")
  const rows = [...search.querySelectorAll("li[data-search]")]
  function results() {
    const terms = field.value.toLowerCase().trim().split(/\s+/)
    const hits = rows.filter(row => {
      row.hidden = !terms.every(term => row.dataset.search.includes(term))
      return !row.hidden
    })
    status.textContent = hits.length ? hits.length+(hits.length === 1 ? " topic" : " topics") : "No matching topics"
    return hits.map(row => row.querySelector("a"))
  }
  function openSearch() {
    closeAll(null)
    results()
    search.showModal()
    field.focus()
    field.select()
  }
  opener.addEventListener("click",openSearch)
  field.addEventListener("input",results)
  search.addEventListener("click",event => {
    if (event.target === search || event.target.closest("[data-cf-close]")) search.close()
  })
  search.addEventListener("keydown",event => {
    if (event.isComposing || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return
    event.preventDefault()
    const options = [field,...results()]
    const step = event.key === "ArrowDown" ? 1 : -1
    options[(options.indexOf(document.activeElement)+step+options.length)%options.length].focus()
  })
  document.addEventListener("keydown",event => {
    if (event.isComposing || search.open || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return
    event.preventDefault()
    openSearch()
  })
}
