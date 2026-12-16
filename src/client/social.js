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

function attachProfileMenu(root) {
  const menu = root.querySelector('[aria-controls="profile-options"]')
  const options = root.querySelector("#profile-options")
  const items = [...options.querySelectorAll('[role="menuitem"]')]
  const toggle = open => {
    options.hidden = !open
    menu.setAttribute("aria-expanded",String(open))
    if (items.length) {
      options.classList.toggle("hidden",!open)
      if (open) items[0].focus()
    }
  }
  menu.addEventListener("click",() => toggle(options.hidden))
  menu.addEventListener("keydown",event => {
    if (menu.tagName !== "DIV" || ![" ","Enter"].includes(event.key)) return
    event.preventDefault()
    toggle(options.hidden)
  })
  document.addEventListener("click",event => {
    if (!event.target.closest(".profile-menu,.ellipsis-menu")) toggle(false)
  })
  if (options.closest(".fb-sections")) {
    options.addEventListener("submit",() => toggle(false))
    options.addEventListener("keydown",event => {
      if (event.key !== "Tab") return
      toggle(false)
      menu.focus()
    })
  }
  if (items.length) {
    menu.addEventListener("keydown",event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
      event.preventDefault()
      toggle(true)
      if (event.key === "ArrowUp") items.at(-1).focus()
    })
    options.addEventListener("keydown",event => {
      if (!["ArrowUp","ArrowDown","Home","End"].includes(event.key)) return
      event.preventDefault()
      const step = event.key === "ArrowUp" ? -1 : 1
      const index = (items.indexOf(document.activeElement) + step + items.length) % items.length
      items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : index].focus()
    })
    document.addEventListener("focusin",event => {
      if (!options.hidden && !options.contains(event.target) && event.target !== menu) toggle(false)
    })
  }
  document.addEventListener("keydown",event => {
    if (event.key !== "Escape" || options.hidden) return
    toggle(false)
    menu.focus()
  })
}

function attachInstagramHeader(root,show) {
  const phone = matchMedia("(max-width:640px)")
  const link = root.querySelector('.ig-portrait a[data-photo="portrait"]')
  const frame = link.parentElement
  const image = link.querySelector("img")
  const heading = root.querySelector(".ig-profile h2")
  const threads = root.querySelector("[data-ig-open=threads]")
  const handle = heading.textContent
  const shortName = handle.split("_")[0]
  const labels = [[heading,heading.firstElementChild],[threads,threads.querySelector("span>span")]]
  const linkClass = "x1i10hfl xjbqb8w x1ejq31n x18oe1m7 x1sy0etr xstzfhl x972fbf x10w94by x1qhh985 x14e42zd x9f619 x1ypdohk xt0psk2 x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x16tdsg8 x1hl2dhg xggy1nq x1a2a7pz"
  const statClass = linkClass + " x5n08af x9n4tj2 _a6hd"
  const portraitClass = frame.className
  const mobileClasses = [
    [root.querySelector("._acup a"),linkClass + " _a6hd"],
    [root.querySelector(".profile-menu [aria-controls]"),"x1i10hfl x972fbf x10w94by x1qhh985 x14e42zd x9f619 x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak x16tdsg8 x1hl2dhg xggy1nq x1a2a7pz x6s0dn4 xjbqb8w x1ejq31n x18oe1m7 x1sy0etr xstzfhl x1ypdohk x78zum5 xl56j7k x1y1aw1k xf159sx xwib8y2 xmzvs34 x1epzrsm x4gyw5p x1jplu5e x1o7uuvo x14snt5h"],
    [root.querySelector("[data-ig-open=followers]"),statClass],
    [root.querySelector("[data-ig-open=following]"),statClass],
    [threads,"x1i10hfl xjqpnuy xc5r6h4 xqeqjp1 x1phubyo x13fuv20 x18b5jzi x1q0q8m5 x1t7ytsu x972fbf x10w94by x1qhh985 x14e42zd x9f619 x1ypdohk xdl72j9 x2lah0s x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak x2lwn1j xeuugli xexx8yu x18d9i69 x1n2onr6 x16tdsg8 x1hl2dhg xggy1nq x1ja2u2z x1t137rt x1q0g3np x87ps6o x1lku1pv x1a2a7pz x6s0dn4 x1hmx34t x1ekkm8c x1143rjc xum4auv xj21bgg x78zum5 xd7y6wv x1pixwil x1bjonze"]
  ]
  function layout() {
    const focused = frame.contains(document.activeElement)
    for (const [control,classes] of mobileClasses) {
      if (phone.matches) control.className = classes
      else control.removeAttribute("class")
    }
    for (const [control,label] of labels) {
      label.textContent = phone.matches ? shortName : handle
      if (phone.matches) control.setAttribute("aria-label",handle)
      else control.removeAttribute("aria-label")
    }
    if (phone.matches) {
      frame.replaceChildren(image)
      frame.className = "x1i10hfl xjbqb8w xjqpnuy xc5r6h4 xqeqjp1 x1phubyo x13fuv20 x18b5jzi x1q0q8m5 x1t7ytsu x972fbf x10w94by x1qhh985 x14e42zd x9f619 x1ypdohk xdl72j9 x2lah0s x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak x2lwn1j xeuugli xexx8yu xyri2b x18d9i69 x1c1uobl x16tdsg8 x1hl2dhg xggy1nq x1ja2u2z x1t137rt x1fmog5m xu25z0z x140muxe xo1y3bh x1q0g3np x87ps6o x1lku1pv x1a2a7pz " + portraitClass
      frame.setAttribute("role","button")
      frame.setAttribute("aria-label","View profile story")
      frame.tabIndex = 0
      frame.dataset.photo = link.dataset.photo
    } else {
      frame.className = portraitClass
      for (const attr of ["role","aria-label","tabindex","data-photo"]) frame.removeAttribute(attr)
      link.append(image)
      frame.replaceChildren(link)
    }
    if (focused) (phone.matches ? frame : link).focus({preventScroll:true})
  }
  if (phone.matches) layout()
  phone.addEventListener("change",layout)
  frame.addEventListener("click",() => {
    if (phone.matches) show(frame)
  })
  let spaceDown = false
  frame.addEventListener("keydown",event => {
    if (event.target !== frame || !["Enter"," "].includes(event.key)) return
    event.preventDefault()
    if (event.repeat) return
    if (event.key === "Enter") frame.click()
    else spaceDown = true
  })
  frame.addEventListener("keyup",event => {
    if (!spaceDown || event.key !== " ") return
    spaceDown = false
    frame.click()
  })
  frame.addEventListener("blur",() => { spaceDown = false })
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site"
function attachInstagramMedia(root) {
  for (const dialog of root.querySelectorAll(".ig-profile dialog")) {
    const dismiss = () => {
      if (dialog === viewer) stop()
      dialog.close()
    }
    dialog.querySelector(".ig-close").addEventListener("click",dismiss)
    dialog.addEventListener("click",event => {
      if (event.target !== dialog) return
      const bounds = dialog.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right ||
          event.clientY < bounds.top || event.clientY > bounds.bottom) dismiss()
    })
    const find = dialog.querySelector("input[type=search]")
    if (!find) continue
    const people = [...dialog.querySelectorAll("li")]
    const filter = () => {
      const term = find.value.trim().toLowerCase()
      for (const person of people) person.hidden = !person.textContent.toLowerCase().includes(term)
      dialog.querySelector("[role=status]").hidden = people.some(person => !person.hidden)
    }
    find.addEventListener("input",filter)
    find.addEventListener("keydown",event => {
      if (event.key !== "Escape" || event.isComposing) return
      event.preventDefault()
      dialog.close()
    })
    dialog.addEventListener("close",() => {
      find.value = ""
      filter()
    })
  }
  function activate(trigger,open) {
    trigger.addEventListener("click",event => {
      event.preventDefault()
      open()
    })
    trigger.addEventListener("keydown",event => {
      if (event.key !== "Enter" && event.key !== " ") return
      event.preventDefault()
      if (!event.repeat) open()
    })
  }
  for (const link of root.querySelectorAll("[data-ig-open]")) {
    const dialog = document.getElementById(link.dataset.igOpen)
    activate(link,() => {
      link.focus({preventScroll:true})
      dialog.showModal()
      dialog.querySelector("input[type=search]")?.focus()
    })
  }
  const viewer = root.querySelector(".ig-viewer")
  const image = viewer.querySelector(".ig-stage img")
  const video = viewer.querySelector("video")
  const posts = [...root.querySelectorAll("[data-photo]")]
  const main = root.querySelector(".ig-album [data-photo]")
  const primary = viewer.querySelector(".ig-primary")
  const previous = viewer.querySelector('[data-skip="-1"]')
  const next = viewer.querySelector('[data-skip="1"]')
  let restorePortrait = false
  let group = []
  let index = 0
  const stop = () => {
    if (!video.hasAttribute("src")) return
    video.pause()
    video.removeAttribute("src")
    video.load()
  }
  function show(link) {
    stop()
    restorePortrait = link.dataset.photo === "portrait"
    if (restorePortrait) {
      group = [link]
      link.focus({preventScroll:true})
    } else group = posts.filter(post => post.dataset.photo === link.dataset.photo)
    index = group.indexOf(link)
    previous.hidden = index === 0
    next.hidden = index === group.length-1
    const source = link.querySelector("img")
    image.src = source.getAttribute("src")
    image.alt = source.alt
    image.hidden = Boolean(link.dataset.clip)
    video.hidden = !link.dataset.clip
    if (link.dataset.clip) {
      video.src = link.dataset.clip
      video.poster = image.src
      video.setAttribute("aria-label",image.alt)
    }
    viewer.querySelector("[aria-live]").textContent = image.alt
    primary.hidden = link !== main
    if (!viewer.open) viewer.showModal()
    if (document.activeElement?.hidden) viewer.querySelector(".ig-close").focus()
  }
  function move(step) {
    const target = group[index+step]
    if (target) show(target)
  }
  for (const link of posts) activate(link,() => show(link))
  attachInstagramHeader(root,show)
  previous.addEventListener("click",() => move(-1))
  next.addEventListener("click",() => move(1))
  viewer.addEventListener("cancel",stop)
  viewer.addEventListener("close",() => {
    if (viewer.open) return
    stop()
    const active = document.activeElement
    if (restorePortrait && (active === document.body || viewer.contains(active) || active?.closest(".ig-portrait")))
      root.querySelector(".ig-portrait [data-photo]").focus({preventScroll:true})
    restorePortrait = false
  })
  viewer.addEventListener("keydown",event => {
    if (event.target.matches("video,input,textarea") || event.altKey || event.metaKey) return
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    event.preventDefault()
    move(event.key === "ArrowLeft" ? -1 : 1)
  })
  const key = "ig-viewer:" + location.search
  primary.addEventListener("submit",event => {
    if (event.target.elements.namedItem("operation").value !== "selectItem") sessionStorage.setItem(key,image.src)
  })
  if (sessionStorage.getItem(key) === main.querySelector("img").src) show(main)
  sessionStorage.removeItem(key)
}

function attachProfile(root) {
  if (root.querySelector("#profile-options")) attachProfileMenu(root)
  const tabs = [...root.querySelectorAll('a[aria-controls^="panel-"]')]
  function select(tab) {
    for (const item of tabs) {
      const active = item === tab
      item.setAttribute(item.matches('[role=tab]') ? "aria-selected" : "aria-current",String(active))
      if (item.matches('[role=tab]')) item.tabIndex = active || root.closest(".facebook") ? 0 : -1
      const panel = document.getElementById(item.getAttribute("aria-controls"))
      panel.hidden = !active
      for (const id of panel.getAttribute("aria-owns")?.split(" ") ?? []) document.getElementById(id).hidden = !active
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
  const story = root.querySelector("#ig-highlights ul")
  if (story) {
    const prev = root.querySelector('[aria-label=Previous]')
    const next = root.querySelector('[aria-label=Next]')
    const highlights = [...story.querySelectorAll("[data-photo]")]
    for (const canvas of story.querySelectorAll("canvas")) {
      const ring = canvas.getContext("2d")
      if (!ring) continue
      const gradient = ring.createLinearGradient(0,canvas.height,canvas.width,0)
      gradient.addColorStop(0,"#ffcf40")
      gradient.addColorStop(.5,"#ff3347")
      gradient.addColorStop(1,"#cb00b9")
      ring.strokeStyle = gradient
      ring.lineWidth = 4
      ring.arc(87,87,85,0,2*Math.PI)
      ring.stroke()
    }
    story.addEventListener("keydown",event => {
      const link = event.target.closest("[data-photo]")
      if (!link || event.altKey || event.metaKey || event.ctrlKey) return
      if (!["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return
      event.preventDefault()
      const step = event.key === "ArrowLeft" ? -1 : 1
      const target = event.key === "Home" ? highlights[0] : event.key === "End" ? highlights.at(-1) :
        highlights[highlights.indexOf(link) + step]
      if (!target) return
      target.focus({preventScroll:true})
      target.scrollIntoView({block:"nearest",inline:"nearest"})
    })
    function update() {
      prev.hidden = story.scrollLeft <= 1
      next.hidden = Math.ceil(story.scrollLeft + story.clientWidth) >= story.scrollWidth
    }
    story.addEventListener("scroll",update)
    window.addEventListener("resize",update)
    prev.addEventListener("click",() => story.scrollBy(-story.clientWidth,0))
    next.addEventListener("click",() => story.scrollBy(story.clientWidth,0))
    update()
    return attachInstagramMedia(root)
  }
  const dialog = root.querySelector("dialog")
  if (!dialog) return
  const portrait = root.querySelector(".fb-id a[data-photo]")
  if (portrait) {
    const collapse = () => portrait.setAttribute("aria-expanded","false")
    dialog.addEventListener("beforetoggle",event => {
      if (event.newState === "closed") collapse()
    })
    dialog.addEventListener("close",() => {
      if (!dialog.open) collapse()
    })
  }
  dialog.querySelector("button").addEventListener("click",() => dialog.close())
  for (const link of root.querySelectorAll("[data-photo]")) {
    link.addEventListener("click",event => {
      event.preventDefault()
      const source = link.querySelector("img")
      const preview = dialog.querySelector("img")
      preview.setAttribute("src",source.getAttribute("src"))
      preview.alt = source.alt
      dialog.querySelector("p").textContent = source.alt
      if (link === portrait) link.focus({preventScroll:true})
      dialog.showModal()
      portrait?.setAttribute("aria-expanded",String(link === portrait))
    })
  }
}
for (const root of document.querySelectorAll(".viewing-profile, .x-profile")) attachProfile(root)

function attachXMenus(root) {
  const route = new URL(location.href)
  const path = route.pathname.replace(/^\/sites\/x(?:\/|$)/,"/")
  if (path === "/" || /^\/(?:search|[a-z0-9_-]+\/status\/[a-z0-9_-]+)\/?$/.test(path)) {
    const run = route.searchParams.get("run") ?? "default"
    const canonical = new URL(path === route.pathname ? "/" : "/sites/x/",route.origin)
    canonical.searchParams.set("run",run)
    for (const form of root.querySelectorAll('form[method="post"]')) {
      if (form.action === canonical.href) form.action = route.pathname + route.search
    }
  }
  const search = root.querySelector("[data-testid=SearchBox_Search_Input]")
  document.addEventListener("keydown",event => {
    if (event.target !== document.body || event.key !== "/" || event.altKey || event.metaKey || event.ctrlKey) return
    event.preventDefault()
    search?.focus()
  })
  let open
  function close(restore = false) {
    if (!open) return
    const {trigger,list} = open
    list.hidden = true
    trigger.setAttribute("aria-expanded","false")
    open = undefined
    if (restore) trigger.focus()
  }
  for (const menu of root.querySelectorAll(".x-menu")) {
    const trigger = menu.querySelector("[aria-controls]")
    const list = menu.querySelector('[role="menu"]')
    const buttons = [...list.querySelectorAll('[role="menuitem"]')]
    trigger.addEventListener("click",() => {
      if (!list.hidden) return close(true)
      close()
      list.hidden = false
      trigger.setAttribute("aria-expanded","true")
      open = {trigger,list}
      buttons[0].focus()
    })
    list.addEventListener("keydown",event => {
      if (!["ArrowUp","ArrowDown","Home","End"].includes(event.key)) return
      event.preventDefault()
      const n = buttons.length
      const offset = event.key === "ArrowUp" ? -1 : 1
      const index = event.key === "Home" ? 0 : event.key === "End" ? n - 1 : (buttons.indexOf(document.activeElement) + n + offset) % n
      buttons[index].focus()
    })
  }
  document.addEventListener("keydown",event => {
    if (event.key === "Escape" && open) close(true)
  })
  document.addEventListener("focusin",event => {
    if (open && !open.trigger.parentElement.contains(event.target)) close()
  })
  document.addEventListener("click",event => {
    if (!event.target.closest(".x-menu")) close()
  })
  for (const post of root.querySelectorAll('article[data-testid="tweet"]')) {
    const link = post.querySelector(".caption [data-action=selectItem]")
    if (!link) continue
    post.addEventListener("keydown",event => {
      if (event.key === "Enter" && event.target === post) link.click()
    })
    post.addEventListener("click",event => {
      if (!event.target.closest("a,button,form,textarea,video,.x-menu") && !window.getSelection()?.toString()) link.click()
    })
  }
  const dialog = root.querySelector("dialog.x-composer")
  dialog?.querySelector("button").addEventListener("click",() => dialog.close())
  root.querySelector('[data-testid="SideNav_NewTweet_Button"]')?.addEventListener("click",event => {
    event.preventDefault()
    dialog?.showModal()
    root.querySelector("#social-editor textarea").focus()
  })
}
for (const root of document.querySelectorAll(".x .social")) attachXMenus(root)

// spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
for (const dialog of document.querySelectorAll("dialog#social-link")) {
  const input = dialog.querySelector("input")
  const select = () => {
    input.focus()
    input.select()
  }
  dialog.querySelector("[data-select-link]").addEventListener("click",select)
  dialog.querySelector("[aria-label=Close]").addEventListener("click",() => dialog.close())
  for (const trigger of document.querySelectorAll("[data-local-address]")) {
    trigger.addEventListener("click",event => {
      event.preventDefault()
      const address = new URL(trigger.dataset.localAddress,location.origin)
      if (address.hostname !== "localhost") address.hostname = "127.0.0.1"
      input.value = address.href
      dialog.querySelector("h2").textContent = trigger.getAttribute("aria-label") || trigger.textContent.trim()
      const menu = trigger.closest("#profile-options")
      const opener = menu ? document.querySelector('[aria-controls="profile-options"]') : trigger
      if (menu && !menu.hidden) opener.click()
      opener.focus({preventScroll:true})
      dialog.showModal()
      select()
    })
  }
}

// spec/index.md, "Story: Find and select"
for (const company of document.querySelectorAll(".ln-public")) {
  const tabs = [...company.querySelectorAll("nav.tabs .tab__link")]
  const syncTabs = () => {
    for (const tab of tabs) tab.classList.toggle("tab-selected",tab.getAttribute("aria-current") === "true")
  }
  company.addEventListener("click",syncTabs)
  company.addEventListener("keydown",syncTabs)
  for (const [target,index] of [["updates",0],["learning",2]]) {
    company.querySelector('a[href="#' + target + '"]').addEventListener("click",event => {
      event.preventDefault()
      tabs[index].click()
      const heading = document.getElementById(target)
      heading.tabIndex = -1
      heading.focus()
      heading.scrollIntoView({block:"center"})
    })
  }
  for (const button of company.querySelectorAll(".show-more-less__button")) {
    const list = document.getElementById(button.getAttribute("aria-controls"))
    const text = button.querySelector("span")
    const label = text.textContent
    button.addEventListener("click",() => {
      const expand = button.getAttribute("aria-expanded") === "false"
      button.setAttribute("aria-expanded",String(expand))
      for (const item of list.querySelectorAll("[data-collapsed]")) item.hidden = !expand
      text.textContent = expand ? label.replace("Show more","Show fewer") : label
    })
  }
  const people = company.querySelector("#people")
  const search = people.querySelector("input")
  for (const link of company.querySelectorAll('a[href="#people"]')) {
    link.addEventListener("click",event => {
      event.preventDefault()
      link.focus({preventScroll:true})
      people.showModal()
      search.focus()
    })
  }
  const filter = () => {
    const list = [...people.querySelectorAll("li")]
    const term = search.value.toLowerCase().trim()
    for (const person of list) person.hidden = !person.textContent.toLowerCase().includes(term)
    people.querySelector("[role=status]").hidden = list.some(person => !person.hidden)
  }
  search.addEventListener("input",filter)
  search.addEventListener("keydown",event => {
    if (event.key !== "Escape" || event.isComposing) return
    event.preventDefault()
    people.close()
  })
  people.addEventListener("close",() => {
    search.value = ""
    filter()
  })
  const narrow = matchMedia("(max-width:640px)")
  const logo = company.querySelector("nav[aria-label=Primary] > .nav__logo-link")
  const logoClass = logo.className
  const card = company.querySelector(".top-card-layout__card")
  const details = card.querySelector(".top-card-layout__entity-info-container")
  const pile = card.querySelector(".face-pile").closest("ul").parentElement
  const follow = card.querySelector(".top-card-layout__cta-container > form > button[data-action=follow][data-submit]")
  const actions = card.querySelector(".top-card-layout__cta-container")
  const contact = document.createElement("div")
  contact.className = "top-card-layout__cta-container profile-actions ln-contact"
  const links = [...actions.children].filter(node => node.matches(".requested") || node.querySelector("[data-action=friend],[data-action=compose]"))
  const followForm = follow?.form
  const followLink = document.createElement("a")
  if (follow) {
    for (const {name,value} of follow.attributes) if (name !== "type") followLink.setAttribute(name,value)
    followLink.className = "top-card-layout__cta mt-2 ml-1.5 h-auto babybear:flex-auto top-card-layout__cta--secondary btn-md btn-secondary"
    followLink.setAttribute("data-submit",followForm.id)
    followLink.setAttribute("href",followForm.getAttribute("action"))
  }
  const layoutCard = () => {
    const compact = narrow.matches
    const current = document.activeElement
    logo.className = compact ? logoClass.replace(/ babymamabear:mr-3$/,"") : logoClass
    if (compact) {
      card.append(pile)
      pile.className = "top-card-layout__footer mt-2"
      company.querySelector("nav.tabs").after(contact)
      contact.append(...links)
    } else {
      details.append(pile)
      pile.removeAttribute("class")
      actions.append(...links)
      contact.remove()
    }
    if (links.some(node => node.contains(current)) || pile.contains(current)) current.focus({preventScroll:true})
    if (!follow || followLink.isConnected === compact) return
    const [from,to] = compact ? [follow,followLink] : [followLink,follow]
    const focused = document.activeElement === from
    to.append(...from.childNodes)
    if (compact) followForm.before(followLink)
    else followForm.append(follow)
    from.remove()
    followForm.hidden = compact
    if (focused) to.focus()
  }
  narrow.addEventListener("change",layoutCard)
  layoutCard()
}

for (const filters of document.querySelectorAll(".ln-jobs .filters")) {
  const listing = filters.closest(".jobs-list")
  const inputs = [...filters.querySelectorAll("[data-job-filter]")]
  const reset = filters.querySelector(".filters__reset")
  const refresh = () => {
    const selected = inputs.filter(field => field.value)
    let count = 0
    for (const card of listing.querySelectorAll(".job-search-card")) {
      const visible = selected.every(field => card.dataset[field.dataset.jobFilter] === field.value)
      card.closest("li").hidden = !visible
      if (visible) count++
    }
    reset.disabled = !selected.length
    listing.querySelector(".count b").textContent = String(count)
    listing.querySelector(".jobs-search__results-list").hidden = !count
    listing.querySelector(".jobs-empty").hidden = count > 0
  }
  for (const input of inputs) input.addEventListener("change",refresh)
  reset.addEventListener("click",() => {
    for (const input of inputs) input.value = ""
    refresh()
    inputs[0].focus()
  })
  refresh()
}

// spec/index.md, "Story: Find and select"
document.querySelector("form#search-reusables__filters-bar")?.addEventListener("formdata",event => {
  const ids = event.formData.getAll("geoUrn").flatMap(value => JSON.parse(String(value)))
  event.formData.delete("geoUrn")
  if (ids.length) event.formData.set("geoUrn",JSON.stringify(ids))
})
