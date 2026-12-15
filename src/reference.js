// spec/index.md, "Story: Find and select"
const dnsMenu = document.querySelector(".cf-reference #desktop-sidebar nav")
if (dnsMenu) {
  const jump = document.querySelector(".cf-reference [data-nb-mobile-toc-select]")
  const sections = [...dnsMenu.querySelectorAll('a[href^="#"]'),...document.querySelectorAll(".cf-toc nav a")]
  const current = () => {
    const target = sections.find(link => link.hash === location.hash)?.hash ?? "#_top"
    jump.value = target.slice(1)
    for (const link of sections) link.setAttribute("aria-current",String(target===link.hash))
  }
  jump.addEventListener("change",()=>{
    location.hash = jump.value
    const part = document.getElementById(jump.value)
    part.tabIndex = -1
    part.focus()
  })
  window.addEventListener("hashchange",current)
  current()
  const filter = dnsMenu.querySelector("input")
  const links = [...dnsMenu.querySelectorAll("li")]
  filter.addEventListener("input", () => {
    const term = filter.value.trim().toLowerCase()
    for (const link of links) link.hidden = !link.textContent.toLowerCase().includes(term)
    dnsMenu.querySelector("[role=status]").hidden = links.some(link => !link.hidden)
  })

  const zone = document.querySelector(".cf-reference .zone-search")
  const toggle = zone.querySelector('button[aria-controls="nav-action-buttons"]')
  const shortcuts = [...zone.querySelectorAll("#nav-action-buttons > a")]
  const focusSearch = zone.querySelector('button[data-focus="search"]')
  const query = zone.querySelector('form[role="search"] input[name=q]')
  focusSearch.setAttribute("aria-keyshortcuts","/")
  function showLinks(open) {
    toggle.setAttribute("aria-expanded",String(open))
    for (const link of shortcuts) link.hidden = !open
  }
  toggle.addEventListener("click",() => showLinks(shortcuts[0].hidden))
  function dismiss(event) {
    if (!shortcuts[0].hidden && !toggle.contains(event.target) && !shortcuts.includes(event.target)) showLinks(false)
  }
  document.addEventListener("focusin",dismiss)
  document.addEventListener("pointerdown",dismiss)
  zone.addEventListener("keydown",event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const index = shortcuts.indexOf(event.target)
    if (event.key === "Escape" && event.target === query) {
      event.preventDefault()
      focusSearch.focus()
      return
    }
    if (index < 0 && event.target !== toggle) return
    if (event.key === "Escape") {
      showLinks(false)
      toggle.focus()
      event.preventDefault()
    }
    const keys = {Home:0,End:-1,ArrowDown:(index + 1) % shortcuts.length,ArrowUp:index > 0 ? index - 1 : -1}
    if (Object.hasOwn(keys,event.key)) {
      event.preventDefault()
      showLinks(true)
      shortcuts.at(keys[event.key]).focus()
    }
  })

  const trigger = document.querySelector('cfdocs-search > button[aria-controls="docs-search"]')
  const dialog = document.getElementById("docs-search")
  const input = dialog.querySelector("input")
  const status = dialog.querySelector("[role=status]")
  const results = [...dialog.querySelectorAll("li a")].map(link => {
    const section = document.getElementById(link.hash.slice(1))
    const prose = section.querySelectorAll("h2, p:not([role]), summary, code")
    const text = [link.textContent,...Array.from(prose,node => node.textContent)].join(" ").toLowerCase()
    link.addEventListener("click",() => {
      dialog.close()
      section.tabIndex = -1
      section.focus()
    })
    return {link,text}
  })
  function findDocs() {
    const terms = input.value.trim().toLowerCase().split(/\s+/)
    const matches = results.filter(({link,text}) => {
      link.parentElement.hidden = !terms.every(term => text.includes(term))
      return !link.parentElement.hidden
    })
    status.textContent = matches.length ? matches.length + (matches.length === 1 ? " section" : " sections") : "No matching documentation"
    return matches.map(({link}) => link)
  }
  function openDocs() {
    if (dialog.open) return
    input.value = ""
    findDocs()
    dialog.showModal()
    input.focus()
  }
  trigger.addEventListener("click",openDocs)
  dialog.querySelector("button").addEventListener("click",() => dialog.close())
  input.addEventListener("input",findDocs)
  document.addEventListener("keydown",event => {
    if (event.defaultPrevented || event.isComposing || event.altKey) return
    if (event.key === "/" && !dialog.open && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        !event.target.closest("input,textarea,select,[contenteditable]")) {
      event.preventDefault()
      focusSearch.click()
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault()
      openDocs()
    }
  })
  dialog.addEventListener("keydown",event => {
    if (event.isComposing) return
    if (event.key === "Escape") {
      event.preventDefault()
      dialog.close()
    }
    if (event.key === "Enter" && event.target === input) {
      event.preventDefault()
      findDocs()[0]?.click()
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      const options = [input,...findDocs()]
      const step = event.key === "ArrowDown" ? 1 : -1
      options[(options.indexOf(event.target) + step + options.length) % options.length].focus()
    }
  })
}

const dismissNotice = document.querySelector("#centralNotice [data-dismiss-notice]")
dismissNotice?.addEventListener("click", () => {
  document.getElementById("centralNotice").remove()
  document.getElementById("content").focus()
})
const appearancePanel = document.getElementById("vector-appearance")
if (appearancePanel) {
  const groups = appearancePanel.querySelectorAll(".vector-menu")
  const pin = appearancePanel.querySelector(".vector-pinnable-header-pin-button")
  const hide = appearancePanel.querySelector(".vector-pinnable-header-unpin-button")
  function displayPreferences(visible) {
    for (const group of groups) group.hidden = !visible
    pin.hidden = visible
    hide.hidden = !visible
    const control = visible ? hide : pin
    control.focus()
  }
  pin.addEventListener("click",() => displayPreferences(true))
  hide.addEventListener("click",() => displayPreferences(false))
  for (const group of groups) {
    const key = group.id + location.search
    const selected = sessionStorage.getItem(key)
    for (const choice of group.querySelectorAll("input[type=radio]")) {
      if (choice.value === selected) choice.checked = true
      choice.addEventListener("change",() => sessionStorage.setItem(key,choice.value))
    }
  }
}

const searchOpener = document.querySelector(".mediawiki.page-Main_Page #p-search > button.search-toggle[aria-controls]")
if (searchOpener) {
  const searchBox = searchOpener.parentElement
  const searchField = document.getElementById("searchInput")
  const searchForm = searchField.form
  const formClass = searchForm.className
  const panel = searchBox.querySelector(".vector-typeahead-search-container")
  const fields = document.createElement("div")
  fields.id = "searchform"
  fields.className = formClass
  const searchOpen = () => searchOpener.getAttribute("aria-expanded") === "true"
  function showSearch(open, focus = true) {
    searchOpener.setAttribute("aria-expanded",String(open))
    if (focus) (open ? searchField : searchOpener).focus()
  }
  searchOpener.addEventListener("click",() => showSearch(!searchOpen()))
  searchForm.addEventListener("keydown",event => {
    if (event.key !== "Escape" || event.isComposing || !searchOpen()) return
    event.preventDefault()
    showSearch(false)
  })
  document.addEventListener("click",event => {
    if (event.target.closest('a[href="#searchInput"]') && searchOpener.getClientRects().length) {
      event.preventDefault()
      showSearch(true)
    } else if (searchOpen() && !searchOpener.parentElement.contains(event.target)) showSearch(false,false)
  })

  const narrow = window.matchMedia("(max-width:760px)")
  const vector = document.querySelector(".vector-header-container")
  const start = vector.querySelector(".vector-header-start")
  const end = vector.querySelector(".vector-header-end")
  const nav = start.querySelector("nav")
  const dropdown = nav.querySelector(".vector-main-menu-dropdown")
  const menu = dropdown.querySelector("input")
  const menuIcon = menu.nextElementSibling.textContent
  const logo = start.querySelector(".mw-logo")
  const personal = end.querySelector("nav")
  const userMenu = personal.querySelector("#vector-user-links-dropdown")
  const user = userMenu.querySelector("input")
  const page = document.querySelector(".mw-page-container")
  const center = page.querySelector(".mw-page-container-inner")
  const banner = center.querySelector(".vector-sitenotice-container")
  const main = document.getElementById("content")
  const column = main.parentElement
  const welcome = main.querySelector("#mp-welcome > span")
  const heading = document.createElement("h1")
  heading.id = "Welcome_to_Wikipedia"
  heading.className = "html-heading mw-html-heading"
  const header = document.createElement("header")
  header.className = "header-container header-chrome"
  const row = document.createElement("div")
  row.className = "minerva-header"
  const brand = document.createElement("div")
  brand.className = "branding-box"
  header.append(row)

  const vectorAttributes = new Map()
  function layout({matches: mobile}) {
    if (mobile === header.isConnected) return
    const focused = document.activeElement
    const searching = searchBox.contains(focused) || searchForm.contains(focused)
    function minerva(node,classes,attributes) {
      for (const name of classes) node.classList.toggle(name,mobile)
      if (!attributes) return
      if (mobile) vectorAttributes.set(node,Object.fromEntries(Object.keys(attributes).map(name => [name,node.getAttribute(name)])))
      for (const [name,value] of Object.entries(mobile ? attributes : vectorAttributes.get(node))) {
        if (value === null) node.removeAttribute(name)
        else node.setAttribute(name,value)
      }
    }
    if (mobile) dropdown.replaceWith(...dropdown.children)
    minerva(document.body,["skin-minerva","mw-mf"])
    minerva(page,[],{id:"mw-mf-viewport"})
    minerva(center,[],{id:"mw-mf-page-center"})
    minerva(banner,["banner-container"])
    minerva(document.getElementById("bodyContent"),["content"])
    minerva(nav,["navigation-drawer","toggle-list","view-border-box","vector-dropdown","vector-main-menu-dropdown"],{id:dropdown.id})
    minerva(logo,[],{"aria-label":"Wikipedia"})
    minerva(personal,["minerva-user-navigation"])
    minerva(userMenu,["minerva-user-menu","toggle-list"])
    minerva(searchOpener,[],{id:"searchIcon",title:"Search",
      class:"cdx-button cdx-button--size-large cdx-button--icon-only cdx-button--weight-quiet skin-minerva-search-trigger"})
    searchOpener.querySelector(".sr-only").textContent = searchOpener.title
    minerva(searchOpener.querySelector(".cdx-button__icon"),["minerva-icon","minerva-icon--search"])
    minerva(searchField,["skin-minerva-search-trigger"])
    minerva(panel,["search-box","search-box--typeahead"])
    minerva(menu,[],{id:"main-menu-input",class:"toggle-list__checkbox",role:"button","aria-haspopup":"true",
      "aria-label":dropdown.title,"aria-controls":"vector-main-menu"})
    menu.nextElementSibling.textContent = mobile ? "" : menuIcon
    minerva(user,[],{id:"minerva-user-menu-checkbox",class:"toggle-list__checkbox","aria-controls":"p-personal"})
    for (const input of [menu,user]) {
      minerva(input.nextElementSibling,[],{id:input === menu ? "mw-mf-main-menu-button" : "minerva-user-menu-toggle",for:input.id,
        class:"cdx-button cdx-button--size-large cdx-button--fake-button cdx-button--fake-button--enabled cdx-button--icon-only cdx-button--weight-quiet toggle-list__toggle"})
      input.checked = false
      input.setAttribute("aria-expanded","false")
    }
    minerva(main.querySelector("#mp-welcome a"),[],{id:"mwBg",title:"Wikipedia"})
    minerva(main.querySelector('#mp-free a[href="#cite-page"]'),[],{id:"mwBw",title:"Free content"})
    minerva(main.querySelector('#mp-free a[href="#mp-afi"]'),[],{id:"mwCA",title:"Help:Introduction to Wikipedia"})
    minerva(main.querySelector('#articlecount a[href="#mp-lang"]'),[],{id:"mwEA",title:"English language"})
    if (mobile) {
      brand.append(logo)
      fields.append(...searchForm.childNodes)
      searchForm.replaceWith(fields)
      searchForm.id = "p-search"
      searchForm.className = "minerva-search-form"
      searchForm.append(panel,searchOpener)
      row.append(nav,brand,searchForm,personal)
      vector.remove()
      center.prepend(header)
      column.replaceWith(main)
      main.prepend(banner)
      heading.append(...welcome.childNodes)
      welcome.replaceWith(heading)
    } else {
      dropdown.append(...nav.children)
      nav.append(dropdown)
      start.append(nav,logo)
      searchForm.replaceChildren(...fields.childNodes)
      searchForm.id = "searchform"
      searchForm.className = formClass
      fields.replaceWith(searchForm)
      searchBox.append(panel,searchOpener)
      end.append(personal)
      page.before(vector)
      header.replaceWith(banner)
      main.replaceWith(column)
      column.append(main)
      welcome.append(...heading.childNodes)
      heading.replaceWith(welcome)
    }
    showSearch(mobile && searching,false)
    if (focused === document.body) return
    let target = focused
    if (searching && !searchForm.contains(focused)) target = searchField
    if (nav.contains(focused)) target = menu
    if (personal.contains(focused)) target = mobile ? user : userMenu.querySelector("button")
    target?.focus({preventScroll:true})
  }
  narrow.addEventListener("change",layout)
  if (narrow.matches) layout(narrow)
}

for (const input of document.querySelectorAll(":is(#vector-main-menu-dropdown,#vector-page-titlebar-toc,#vector-user-links-dropdown) > input[type=checkbox]")) {
  const dropdown = input.closest(".page-Main_Page .vector-main-menu-landmark") ?? input.closest(".vector-dropdown")
  const container = dropdown.querySelector(".vector-dropdown-content")
  const menu = container.querySelector("#vector-main-menu")
  const pin = menu?.querySelector("[data-menu-pin]")
  const dock = document.getElementById("vector-main-menu-pinned-container")
  function moveMenu(pinned) {
    const parent = pinned ? dock : container
    parent.append(menu)
    pin.textContent = pinned ? "Hide" : "Move to sidebar"
    pin.setAttribute("aria-pressed",String(pinned))
  }
  function setMenu(open) {
    if (open && pin && dock.contains(menu)) moveMenu(false)
    input.checked = open
    input.setAttribute("aria-expanded",String(open))
  }
  if (pin) pin.addEventListener("click",() => {
    const pinned = !dock.contains(menu)
    moveMenu(pinned)
    setMenu(!pinned)
    pin.focus()
  })
  setMenu(false)
  input.addEventListener("change",() => setMenu(input.checked))
  dropdown.addEventListener("keydown",event => {
    if (event.key === "Enter" && event.target === input) {
      event.preventDefault()
      setMenu(!input.checked)
    }
    if (event.key === "Escape") {
      setMenu(false)
      input.focus()
    }
  })
  document.addEventListener("click",event => {
    if (!dropdown.contains(event.target) || event.target.closest("a")) setMenu(false)
  })
}

const wikiList = document.getElementById("mw-panel-toc-list")
if (wikiList) {
  const header = wikiList.previousElementSibling
  const hide = header.querySelector(".vector-pinnable-header-unpin-button")
  const pin = header.querySelector(".vector-pinnable-header-pin-button")
  function contents(visible) {
    wikiList.hidden = hide.hidden = !visible
    pin.hidden = visible
    const active = visible ? hide : pin
    active.focus()
  }
  hide.addEventListener("click",() => contents(false))
  pin.addEventListener("click",() => contents(true))
  for (const button of wikiList.querySelectorAll("button.vector-toc-toggle")) {
    button.addEventListener("click",() => {
      const list = document.getElementById(button.getAttribute("aria-controls"))
      list.hidden = !list.hidden
      button.setAttribute("aria-expanded",String(!list.hidden))
    })
  }
  function currentSection() {
    const entry = document.getElementById("toc-" + location.hash.slice(1))
    if (!entry || !wikiList.contains(entry)) return
    for (const active of wikiList.querySelectorAll(".vector-toc-list-item-active,.vector-toc-level-1-active")) {
      active.classList.remove("vector-toc-list-item-active","vector-toc-level-1-active")
      active.firstElementChild.removeAttribute("aria-current")
    }
    entry.classList.add("vector-toc-list-item-active")
    entry.firstElementChild.setAttribute("aria-current","location")
    const top = entry.closest(".vector-toc-level-1")
    top.classList.add("vector-toc-level-1-active")
    if (top !== entry) top.querySelector("button[aria-expanded=false]")?.click()
  }
  window.addEventListener("hashchange",currentSection)
  currentSection()
  const viewer = document.querySelector("#mw-image-viewer")
  const title = viewer.querySelector("#image-title")
  const caption = viewer.querySelector("footer")
  const full = viewer.querySelector("img")
  const original = {title:title.textContent,credit:caption.firstChild.textContent}
  for (const image of document.querySelectorAll(".mw-parser-output a.mw-file-description")) {
    image.addEventListener("click",event => {
      event.preventDefault()
      const alt = image.querySelector("img").alt
      full.src = image.href
      full.alt = alt
      title.textContent = image.dataset.imageCredit ? alt : original.title
      caption.firstChild.textContent = image.dataset.imageCredit ? image.dataset.imageCredit + " · " : original.credit
      viewer.showModal()
    })
  }
  const language = document.getElementById("p-lang-btn-checkbox")
  const selector = language.parentElement
  function showLanguages(open) {
    language.checked = open
    language.setAttribute("aria-expanded",String(open))
    if (!open) language.focus()
  }
  language.addEventListener("change",() => showLanguages(language.checked))
  selector.addEventListener("keydown",event => {
    if (event.key === "Escape") showLanguages(false)
    if (event.key === "Enter" && event.target === language) {
      event.preventDefault()
      showLanguages(!language.checked)
    }
  })
  document.addEventListener("click",event => {
    if (!selector.contains(event.target) && language.checked) {
      language.checked = false
      language.setAttribute("aria-expanded","false")
    }
  })
  for (const option of selector.querySelectorAll("button[lang]")) {
    option.addEventListener("click",() => {
      for (const summary of document.querySelectorAll("#overview p[lang]")) summary.hidden = summary.lang !== option.lang
      showLanguages(false)
    })
  }
}

// spec/index.md, "Story: Find and select"
const wikiFind = document.querySelector(".mw-special-search #search")
if (wikiFind) {
  const articles = [...document.querySelectorAll(".mw-search-results > li")]
  const results = document.querySelector(".mw-search-results-container")
  const exists = document.querySelector(".mw-search-exists")
  const sizes = document.querySelectorAll(".cdx-table-pager select")
  const jumps = document.querySelectorAll(".cdx-table-pager a[data-page]")
  for (const size of sizes) {
    size.form.addEventListener("submit",event=>event.preventDefault())
    size.addEventListener("input",()=>{
      for (const other of sizes) other.value = size.value
      page = 0
      refresh()
    })
  }
  for (const opener of document.querySelectorAll("#mw-interwiki-results a")) {
    opener.addEventListener("click",event=>{
      event.preventDefault()
      document.getElementById(opener.hash.slice(1)).showModal()
    })
  }
  wikiFind.querySelector(".mw-jump-link").addEventListener("click",event=>{
    event.preventDefault()
    results.focus()
  })
  const titleOnly = wikiFind.querySelector("#wp-titles")
  const profile = wikiFind.querySelector(".mw-search-profile-tabs")
  const reset = profile.querySelector("button")
  const none = document.querySelector(".searchresults .wiki-no-match")
  let page = 0
  function refresh() {
    const terms = id => wikiFind.querySelector(id).value.toLowerCase().split(/\s+/).filter(Boolean)
    const wanted = terms("#wp-all"), excluded = terms("#wp-except")
    const query = wikiFind.querySelector("#ooui-php-1").defaultValue.toLowerCase().trim().split(/\s+/)
    const matching = articles.filter(row => {
      const heading = row.querySelector(".mw-search-result-heading").textContent.toLowerCase()
      const text = titleOnly.checked ? heading : row.querySelector(".searchResultImage-text").textContent.toLowerCase()
      return (!titleOnly.checked || query.every(word => heading.includes(word))) &&
        wanted.every(word => text.includes(word)) && !excluded.some(word => text.includes(word))
    })
    const limit = Number(sizes[0].value)
    page = Math.max(0,Math.min(page,Math.ceil(matching.length / limit)-1))
    const start = page * limit
    const visible = matching.slice(start,start+limit)
    for (const item of articles) item.hidden = !visible.includes(item)
    for (const jump of jumps) {
      const off = jump.dataset.page === "next" ? start + limit >= matching.length : page === 0
      jump.setAttribute("aria-disabled",String(off))
      jump.classList.toggle("cdx-button--fake-button--disabled",off)
      jump.classList.toggle("cdx-button--fake-button--enabled",!off)
    }
    const prefix = matching.length ? (start+1) + " – " + (start+visible.length) + " of " : ""
    wikiFind.querySelector(".results-info b").textContent = prefix + matching.length
    profile.hidden = !titleOnly.checked && !wanted.length && !excluded.length
    none.hidden = !articles.length || matching.length > 0
    if (exists) exists.hidden = !visible.some(item=>item.querySelector(".mw-search-result-heading").textContent === exists.querySelector("button").textContent)
  }
  for (const anchor of document.querySelectorAll(".mw-advancedSearch-container a[role=button], .cdx-table-pager a[role=button]")) {
    anchor.addEventListener("keydown",event=>{
      if (event.key === " ") {
        event.preventDefault()
        if (!event.repeat) anchor.click()
      }
    })
    anchor.addEventListener("click",event=>{
      event.preventDefault()
      const panel = document.getElementById(anchor.getAttribute("aria-controls"))
      if (panel) {
        panel.hidden = !panel.hidden
        anchor.setAttribute("aria-expanded",String(!panel.hidden))
      } else if (anchor.getAttribute("aria-disabled") !== "true") {
        const action = anchor.dataset.page
        page = action === "first" ? 0 : page + (action === "previous" ? -1 : 1)
        refresh()
        results.querySelector("li:not([hidden]) .mw-search-result-heading a")?.focus()
      }
    })
  }
  reset.addEventListener("click",()=>{
    titleOnly.checked = false
    for (const field of wikiFind.querySelectorAll('.mw-advancedSearch-container input[type="text"]')) field.value = ""
    page = 0
    refresh()
    wikiFind.querySelector('[aria-controls="mw-advancedSearch-expandable-options"]').focus()
  })
  for (const field of wikiFind.querySelectorAll(".mw-advancedSearch-container input:not([type=hidden])"))
    field.addEventListener("input",() => {
      page = 0
      refresh()
    })
  wikiFind.querySelector(".mw-advancedSearch-container").addEventListener("keydown",event=>{
    if (event.key === "Escape") {
      const pane = event.target.closest(".mw-advancedSearch-panel")
      if (!pane) return
      const control = document.querySelector('[aria-controls="' + pane.id + '"]')
      control.click()
      control.focus()
    } else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault()
      results.querySelector("li:not([hidden]) .mw-search-result-heading a")?.focus()
    }
  })
  refresh()
}
