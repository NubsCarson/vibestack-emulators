// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
function activateControl(event) {
  if (!(event.target instanceof Element)) return
  if (event.type === "click" && event.target.closest('[data-focus="search"]')) {
    const query = document.querySelector('[role="search"] input[name=q]')
    if (query) {
      query.setAttribute("data-opening","")
      query.focus()
      query.removeAttribute("data-opening")
    }
    return
  }
  const element = event.target.closest("[data-submit][data-story][data-quint]")
  if (!element) return
  if (event.type === "keydown") {
    if (element.matches(".ic-shelf a[role=button][data-quint=selectItem]")) {
      if (event.key !== " ") return
      event.preventDefault()
    } else if (element.tagName !== "DIV" || ![" ", "Enter"].includes(event.key)) return
    if (event.repeat) return
  }
  const identity = element.getAttribute("data-submit")
  const form = identity ? document.getElementById(identity) : element.closest("form")
  if (!(form instanceof HTMLFormElement) || form.method !== "post" || form.action !== location.href.split("#")[0]) return
  if ((identity === "cl-browse" || identity === "ic-browse" || identity === "tr-home") && element.hasAttribute("data-query"))
    form.elements.namedItem("q").value = element.dataset.query
  event.preventDefault()
  form.requestSubmit()
}
document.addEventListener("click",activateControl)
document.addEventListener("keydown",activateControl)

const classifiedMobile = document.getElementById("cl-mobile")
if (classifiedMobile) {
  const home = classifiedMobile.parentElement
  const compact = matchMedia("(max-width:580px)")
  const parts = [...classifiedMobile.content.children]
  const [header,picker,,footer] = parts
  const directory = home.querySelector("#cl-directory")
  const search = home.querySelector("form[role=search]")
  const tabs = [...picker.querySelectorAll("[role=tab]")]
  const panel = picker.querySelector(".level-category")
  const labels = new Map()
  const groups = tabs.map(tab => {
    const [section,...related] = tab.dataset.sections.split(" ")
    const entries = key => [...directory.querySelectorAll(`[data-section="${key}"] a`)]
    const [title,...items] = entries(section)
    const byName = new Map(items.map(link => [link.querySelector(".label").textContent,link]))
    labels.set(title,"ALL " + tab.querySelector(".label").textContent.toUpperCase())
    const links = JSON.parse(tab.dataset.categories).map(([desktop,mobile]) => {
      const link = byName.get(desktop)
      labels.set(link,mobile)
      return link
    })
    const extra = related.flatMap(entries)
    if (extra.length === 1) labels.set(extra[0],extra[0].querySelector(".label").textContent.toUpperCase())
    return [title,...links,...extra]
  })
  const restore = []
  function move(node,parent,classes = node.className,before = null) {
    const {parentNode,nextSibling,className} = node
    restore.push(() => {
      parentNode.insertBefore(node,nextSibling)
      node.className = className
    })
    node.className = classes
    parent.insertBefore(node,before)
  }
  function scrollHint() {
    picker.classList.toggle("content-scrolled-off-bottom",panel.scrollHeight - panel.scrollTop > panel.clientHeight + 1)
  }
  function selectCategory(index) {
    tabs.forEach((tab,i) => {
      tab.setAttribute("aria-selected",String(i === index))
      tab.classList.toggle("selected",i === index)
      tab.classList.toggle("previous-to-selected",i === index-1)
      tab.classList.toggle("subsequent-to-selected",i === index+1)
      for (const link of groups[i]) link.classList.toggle("bd-hidden",i !== index)
      groups[i][0].classList.toggle("first-visible",i === index)
      groups[i].at(-1).classList.toggle("last-visible",i === index)
    })
    panel.setAttribute("aria-labelledby",tabs[index].id)
    panel.scrollTop = 0
    scrollHint()
  }
  tabs[0].classList.add("first-visible")
  tabs.at(-1).classList.add("last-visible")
  tabs.forEach((tab,i) => tab.addEventListener("click",() => selectCategory(i)))
  panel.addEventListener("scroll",scrollHint)
  picker.addEventListener("keydown",event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const index = tabs.indexOf(event.target)
    if (index < 0) {
      if (event.key === "ArrowLeft") {
        event.preventDefault()
        picker.querySelector('[aria-selected="true"]').focus()
      }
      return
    }
    if (event.key === "ArrowRight") {
      event.preventDefault()
      groups[index][0].focus()
      return
    }
    const next = {Home:0,End:tabs.length-1,ArrowDown:index+1,ArrowUp:index-1}[event.key]
    if (typeof next !== "number") return
    event.preventDefault()
    const target = (next + tabs.length) % tabs.length
    selectCategory(target)
    tabs[target].focus()
  })
  function layout() {
    if (compact.matches === home.classList.contains("cl-mobile-homepage")) return
    home.classList.toggle("cl-mobile-homepage",compact.matches)
    if (!compact.matches) {
      while (restore.length) restore.pop()()
      picker.removeAttribute("id")
      directory.id = "cl-directory"
      classifiedMobile.content.append(...parts)
      return
    }
    if (document.body.classList.replace("desktop","mobile")) restore.push(() => document.body.classList.replace("mobile","desktop"))
    home.prepend(...parts)
    directory.removeAttribute("id")
    picker.id = "cl-directory"
    const city = home.querySelector(".cl-goto-location-picker")
    move(city,header.querySelector(".cl-left-group"),"bd-button two-line-dropdown-button location-button")
    const label = document.createElement("span")
    label.textContent = "location"
    move(city.querySelector(".icon"),label,"icom-")
    city.prepend(label)
    restore.push(() => label.remove())
    move(home.querySelector(".action-buttons"),header,"cl-header-main-menu")
    const combo = search.querySelector(".cl-home-search-query-ng")
    if (!combo.classList.contains("with-magnifier")) {
      combo.classList.add("with-magnifier")
      restore.push(() => combo.classList.remove("with-magnifier"))
    }
    move(combo,home,combo.className,picker)
    move(search,combo)
    search.removeAttribute("role")
    restore.push(() => search.setAttribute("role","search"))
    const field = combo.querySelector("input[name=q]")
    for (const [node,name,value] of [[combo,"role","search"],[search,"id","cl-search"],[field,"placeholder","search craigslist"],[field,"tabindex","0"],[field,"enterkeyhint","search"],[field,"form","cl-search"]]) {
      const previous = node.getAttribute(name)
      if (previous === value) continue
      node.setAttribute(name,value)
      restore.push(() => previous === null ? node.removeAttribute(name) : node.setAttribute(name,previous))
    }
    move(home.querySelector(".cl-footer .copyright"),footer)
    for (const link of [...home.querySelectorAll(".cl-footer a")].slice(0,5)) move(link,footer)
    for (const link of groups.flat()) {
      move(link,panel,"bd-anchor text-only")
      const name = link.querySelector(".label")
      const original = name.textContent
      if (labels.has(link) && original !== labels.get(link)) {
        name.textContent = labels.get(link)
        restore.push(() => { name.textContent = original })
      }
    }
    selectCategory(tabs.findIndex(tab => tab.getAttribute("aria-selected") === "true"))
  }
  layout()
  compact.addEventListener("change",layout)
}

// spec/index.md, "Story: Find and select"
const taskDirectory = document.getElementById("tr-services")
if (taskDirectory) {
  const families = [...taskDirectory.querySelectorAll('[data-testid="categories-icon-container"] button')]
  for (const family of families) {
    family.addEventListener("click",()=>{
      for (const item of families) {
        const active = item === family
        item.setAttribute("aria-pressed",String(active))
        item.classList.toggle("selected",active)
        item.classList.toggle("unselected",!active)
        const label = item.querySelector("label")
        label.classList.toggle("MuiTypography-label1",active)
        label.classList.toggle("MuiTypography-label2",!active)
        label.classList.toggle("mui-1u1vimm",active)
        label.classList.toggle("mui-19ig82x",!active)
        item.querySelector("hr").className = active ? "SmallLine mui-1gijoy8" : "SmallLine mui-pv9qux"
        const [choices,example] = item.getAttribute("aria-controls").split(" ").map(id=>document.getElementById(id))
        choices.hidden = !active
        example.hidden = !active
        if (active) taskDirectory.after(example)
        else document.getElementById("task-examples").append(example)
      }
    })
  }
  taskDirectory.addEventListener("keydown",event=>{
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
    const index = families.indexOf(event.target)
    if (index < 0) {
      if (event.key === "Escape" && event.target.closest("[data-testid=category-button-row]")) {
        event.preventDefault()
        taskDirectory.querySelector('button[aria-pressed="true"]').focus()
      }
      return
    }
    const columns = getComputedStyle(event.target.parentElement).gridTemplateColumns.split(" ").length
    if (event.key === "ArrowDown" && index+columns >= families.length) {
      event.preventDefault()
      event.target.click()
      taskDirectory.querySelector('[data-testid=category-button-row]:not([hidden]) a').focus()
      return
    }
    const next = {Home:0,End:families.length-1,ArrowRight:index+1,ArrowLeft:index-1,ArrowDown:index+columns,ArrowUp:index-columns}[event.key]
    if (typeof next !== "number") return
    event.preventDefault()
    const family = families[(next+families.length) % families.length]
    family.focus()
    family.click()
  })
  const help = document.getElementById("task-help")
  help.addEventListener("click",event=>{
    if (event.target.closest("a")) help.close()
  })
  const info = document.getElementById("task-info")
  const trigger = document.querySelector(".header__menu-toggle")
  const menu = document.getElementById("task-menu")
  function toggle(open) {
    trigger.setAttribute("aria-expanded",String(open))
    menu.hidden = !open
  }
  trigger.addEventListener("click",()=>toggle(menu.hidden))
  const entries = [...menu.querySelectorAll("a")]
  menu.addEventListener("click",()=>{
    toggle(false)
    trigger.focus()
  })
  const actions = document.querySelector(".task-market .task-actions")
  const phone = matchMedia("(max-width:730px)")
  const inside = target => menu.contains(target) || trigger.contains(target) || phone.matches && actions.contains(target)
  for (const width of [matchMedia("(max-width:1030px)"),phone]) width.addEventListener("change",()=>toggle(false))
  for (const name of ["pointerdown","focusin"]) document.addEventListener(name,event=>{
    if (!menu.hidden && !inside(event.target)) toggle(false)
  })
  const query = document.getElementById("home-search-bar")
  const phonePrompt = "What do you need help with?"
  const serviceLinks = taskDirectory.querySelectorAll('[data-testid="category-button-row"] a.TRButtonChoice-Root')
  let desktopPrompt
  function sizeControls() {
    const small = phone.matches
    if (small && (!query.closest("[lang]") || query.matches(":lang(en)"))) {
      desktopPrompt = query.placeholder
      query.placeholder = phonePrompt
    } else if (desktopPrompt) {
      if (query.placeholder === phonePrompt) query.placeholder = desktopPrompt
      desktopPrompt = null
    }
    const resize = (node,wide,narrow) => node.classList.replace(small ? wide : narrow,small ? narrow : wide)
    for (const link of serviceLinks) {
      resize(link.parentElement,"mui-9n8416","mui-1m4n54b")
      resize(link,"MuiButton-sizeMedium","MuiButton-sizeSmall")
      resize(link,"MuiButton-containedSizeMedium","MuiButton-containedSizeSmall")
      resize(link,"mui-1wlbmj5","mui-on8v4i")
    }
  }
  phone.addEventListener("change",sizeControls)
  sizeControls()
  query.closest('[data-testid="search-bar"]').addEventListener("click",event=>{
    if (event.target !== query) query.focus()
  })
  document.addEventListener("keydown",event=>{
    if (event.key === "Escape" && !menu.hidden) {
      toggle(false)
      trigger.focus()
      return
    }
    const index = entries.indexOf(event.target)
    if (index < 0 && event.target !== trigger || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const next = {Home:0,End:entries.length-1,ArrowDown:index+1,ArrowUp:Math.max(index,0)-1}[event.key]
    if (typeof next !== "number") return
    event.preventDefault()
    toggle(true)
    entries[(next+entries.length) % entries.length].focus()
  })
  for (const link of document.querySelectorAll("[data-task-info]")) link.addEventListener("click",event=>{
    event.preventDefault()
    info.showModal()
  })
  info.querySelector("button").addEventListener("click",()=>info.close())
}

const services = document.getElementById("_R_hilmH1_-panel-all-services")
if (services) {
  const tabs = [...document.querySelectorAll('[role=tab][aria-controls="_R_hilmH1_-panel-all-services"]')]
  const mobile = matchMedia("(width < 900px)")
  const more = document.getElementById("tr-expand")
  const items = [...services.querySelectorAll("ul > li")]
  const render = () => {
    const compact = mobile.matches
    const filter = services.getAttribute("aria-labelledby") === "tr-assembly-only"
    const expanded = more.getAttribute("aria-expanded") === "true"
    const matches = items.filter(item=>!filter || !item.hasAttribute("data-disassembly"))
    for (const item of items) {
      const index = matches.indexOf(item)
      item.hidden = index < 0 || compact && !expanded && index >= 4
    }
    more.hidden = !compact || matches.length <= 4
    more.querySelector("span").textContent = expanded ? "Show fewer services" : "Show " + (matches.length - 4) + " more services"
  }
  more.addEventListener("click",()=>{
    more.setAttribute("aria-expanded",String(more.getAttribute("aria-expanded") !== "true"))
    render()
  })
  mobile.addEventListener("change",render)
  render()
  const activate = selected => {
    for (const tab of tabs) {
      tab.tabIndex = tab === selected ? 0 : -1
      tab.classList.toggle("trsb-active",tab === selected)
      tab.setAttribute("aria-selected",String(tab === selected))
    }
    services.setAttribute("aria-labelledby",selected.id)
    render()
    selected.focus({preventScroll:true})
  }
  for (const [index,tab] of tabs.entries()) {
    tab.addEventListener("click",()=>activate(tab))
    tab.addEventListener("keydown",event=>{
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const next = {Home:0,End:tabs.length-1,ArrowRight:index+1,ArrowLeft:index-1}[event.key]
      if (typeof next !== "number") return
      event.preventDefault()
      activate(tabs[(next + tabs.length) % tabs.length])
    })
  }
  for (const link of services.querySelectorAll("[data-description]")) link.addEventListener("click",event=>{
    event.preventDefault()
    const extra = document.getElementById(link.getAttribute("aria-controls"))
    extra.hidden = !extra.hidden
    link.textContent = extra.hidden ? "See more" : "See less"
    link.setAttribute("aria-expanded",String(!extra.hidden))
    link.setAttribute("aria-label",link.textContent + " " + link.dataset.description)
  })
}

for (const add of document.querySelectorAll('.ic-shelf button[form][data-action="addToCart"]')) {
  if (add.form?.id && add.form.method === "post" && add.form.action === location.href.split("#")[0]) {
    add.dataset.submit = add.form.id
    add.type = "button"
  }
}
for (const strip of document.querySelectorAll(".ic-strip")) {
  const items = strip.querySelector("ul")
  const previous = strip.querySelector("[data-step=previous]")
  const next = strip.querySelector("[data-step=next]")
  const update = () => {
    const left = items.scrollLeft
    const moved = left > 1
    const more = left + items.clientWidth < items.scrollWidth - 1
    const focus = document.activeElement
    previous.hidden = !moved
    next.hidden = !more
    if (!moved && previous === focus && more) next.focus({preventScroll:true})
    if (!more && next === focus && moved) previous.focus({preventScroll:true})
  }
  function move(direction) {
    const [first,second] = items.children
    if (!second) return
    const step = second.offsetLeft - first.offsetLeft
    const page = Math.max(1,Math.round(items.clientWidth / step))
    items.scrollBy({left:direction * page * step,behavior:"instant"})
    update()
  }
  next.addEventListener("click",() => move(1))
  previous.addEventListener("click",() => move(-1))
  items.addEventListener("scroll",update)
  new ResizeObserver(update).observe(items)
  update()
}
document.querySelector(".instacart #skip_navigation_link")?.addEventListener("click",event => {
  const content = document.getElementById(event.currentTarget.hash.slice(1))
  if (!content) return
  event.preventDefault()
  content.focus({preventScroll:true})
  content.scrollIntoView({block:"start"})
})
const shopMenu = document.querySelector('[aria-controls="store-menu-wrapper"]')
const shopNav = document.getElementById("store-menu-wrapper")
if (shopMenu && shopNav) {
  const compact = matchMedia("(max-width: 940px)")
  function showDepartments(open) {
    shopMenu.setAttribute("aria-expanded",String(open))
    shopNav.hidden = !open
  }
  showDepartments(!compact.matches)
  compact.addEventListener("change",() => showDepartments(!compact.matches))
  document.querySelector(".ic-notice .e-38w375")?.addEventListener("click",event => {
    event.currentTarget.closest(".ic-notice").hidden = true
    shopMenu.focus()
  })
  shopMenu.addEventListener("click",() => showDepartments(shopNav.hidden))
  document.addEventListener("keydown",event => {
    if (event.key !== "Escape" || shopNav.hidden || !compact.matches) return
    showDepartments(false)
    shopMenu.focus()
  })
}
document.querySelector('[aria-controls="shopping-cart"]')?.addEventListener("click",() => {
  const cart = document.getElementById("shopping-cart")
  if (!cart) return
  cart.tabIndex = -1
  cart.focus()
  cart.scrollIntoView({block:"center"})
})
const clearSearch = document.querySelector('.ic-search button.e-pp9ca7[aria-label="Clear search bar"]')
const groceryQuery = clearSearch?.closest("form")?.querySelector("input#search-bar-input")
if (clearSearch && groceryQuery) {
  const groceryList = document.getElementById(groceryQuery.getAttribute("aria-controls"))
  groceryQuery.addEventListener("input",() => { clearSearch.hidden = !groceryQuery.value })
  clearSearch.addEventListener("click",event => {
    event.preventDefault()
    groceryQuery.value = ""
    groceryQuery.dispatchEvent(new Event("input",{bubbles:true}))
    groceryQuery.focus()
    if (!groceryList) return
    const local = [...groceryList.querySelectorAll('[role="option"]')]
    local.forEach((option,i) => {
      option.hidden = i >= 6
      option.setAttribute("aria-selected","false")
    })
    groceryList.hidden = !local.length
    groceryQuery.setAttribute("aria-expanded",String(local.length > 0))
  })
}

// spec/index.md, "Story: Find and select"
const retailerList = document.getElementById("ic-retailers")
if (retailerList) {
  const drawer = document.getElementById("ic-drawer")
  const toggles = document.querySelectorAll('[aria-controls="ic-drawer"]')
  const expanded = value => toggles.forEach(button => button.setAttribute("aria-expanded",String(value)))
  toggles.forEach(button => button.addEventListener("click",() => {
    expanded(true)
    drawer.showModal()
  }))
  drawer.querySelector("[data-testid=close-button]").addEventListener("click",() => drawer.close())
  drawer.addEventListener("close",() => expanded(false))
  const carousel = document.querySelector(".e-idhp7a")
  const strip = carousel.querySelector("ul")
  const promotions = [...strip.querySelectorAll("a[data-offer]")].map(link => {
    const badge = document.createElement("span")
    badge.className = "e-kcnfwn"
    badge.textContent = link.dataset.offer
    return {link,badge,label:link.getAttribute("aria-label")}
  })
  const back = carousel.querySelector("[data-testid=ArrayLeftIcon]")
  const next = carousel.querySelector("[data-testid=ArrayRightIcon]")
  const scrollState = () => {
    back.disabled = strip.scrollLeft < 1
    next.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1
    for (const button of [back,next]) {
      button.className = button.disabled ? "e-1eew9ed" : "e-1jsw3vr"
      if (button.disabled) button.removeAttribute("tabindex")
      else button.tabIndex = 0
    }
  }
  const shift = direction => strip.scrollBy({left:direction * strip.clientWidth})
  back.addEventListener("click",() => shift(-1))
  next.addEventListener("click",() => shift(1))
  strip.addEventListener("scroll",scrollState)
  new ResizeObserver(scrollState).observe(strip)
  const compact = matchMedia("(max-width:520px)")
  const filters = [...retailerList.querySelectorAll("[data-testid^=list-filter-button-]")]
  const list = document.getElementById("ic-store-list")
  const stores = [...retailerList.querySelectorAll("li[data-filters]")]
  const show = retailerList.querySelector(".e-hvcrjm")
  const status = retailerList.querySelector("[role=status]")
  const area = document.getElementById("ic-area")
  const region = retailerList.querySelector('[aria-controls="ic-area"]')
  function updateStores(selected,expanded = false) {
    for (const choice of filters) {
      choice.className = choice === selected ? "e-3233ta" : "e-b37gpi"
      if (choice === selected) choice.setAttribute("aria-current","true")
      else choice.removeAttribute("aria-current")
    }
    const filter = selected.dataset.testid.slice("list-filter-button-".length)
    const limit = compact.matches && filter === "allStores" && region.textContent === "NYC" ? 0 : 12
    let count = 0
    for (const store of stores) {
      const nearby = region.textContent === "NYC" || region.textContent === store.dataset.area
      const match = nearby && (filter === "allStores" || store.dataset.filters.split(" ").includes(filter))
      store.hidden = !match || (!expanded && count >= limit)
      if (match) count++
    }
    const shown = expanded ? count : Math.min(count,limit)
    list.hidden = shown === 0
    show.hidden = count <= limit
    show.setAttribute("aria-expanded",String(expanded))
    show.textContent = expanded ? "Show less" : "Show all"
    status.classList.toggle("sr-only",count > 0)
    status.textContent = shown ? shown + " of " + count + " stores shown" : count ? count + " stores available. Select Show all to browse." : "No stores match this filter. Select All to see nearby stores."
  }
  const current = () => filters.find(choice => choice.hasAttribute("aria-current"))
  filters.forEach(choice => choice.addEventListener("click",() => updateStores(choice,compact.matches && choice === filters[0])))
  show.addEventListener("click",() => updateStores(current(),show.getAttribute("aria-expanded") !== "true"))
  region.addEventListener("click",() => {
    area.returnValue = ""
    area.showModal()
  })
  region.addEventListener("keydown",event => {
    if (event.key !== " " && event.key !== "Enter") return
    event.preventDefault()
    region.click()
  })
  for (const button of area.querySelectorAll("button")) button.addEventListener("click",() => area.close(button.value))
  area.addEventListener("close",() => {
    if (!area.returnValue || area.returnValue === "cancel") return
    region.textContent = area.returnValue
    updateStores(current())
  })
  document.querySelector('[aria-controls="ic-retailers"]').addEventListener("click",() => {
    const offers = retailerList.querySelector("[data-testid=list-filter-button-offers]")
    updateStores(offers)
    offers.focus()
    retailerList.scrollIntoView({block:"start"})
  })
  function layoutStores() {
    for (const {link,badge,label} of promotions) {
      if (compact.matches) link.querySelector(".e-1hls9th").prepend(badge)
      else badge.remove()
      link.setAttribute("aria-label",compact.matches ? badge.textContent + " " + label : label)
    }
    if (compact.matches) list.before(show)
    else list.after(show)
    updateStores(current(),show.getAttribute("aria-expanded") === "true")
  }
  compact.addEventListener("change",layoutStores)
  layoutStores()
}

const recipient = document.querySelector("#composeTo")
const chip = document.querySelector("#recipient-chip")
if (recipient && chip) {
  function clear() {
    chip.replaceChildren()
    recipient.name = "item"
    recipient.required = true
  }
  function choose() {
    const typed = recipient.value.trim().toLowerCase()
    if (!typed) return
    clear()
    const local = [...recipient.list.options].find(o => o.value === typed || o.label.toLowerCase() === typed)
    if (!local) return
    const badge = document.createElement("span")
    badge.dataset.hovercardId = local.value
    badge.textContent = local.value
    const item = document.createElement("input")
    item.type = "hidden"
    item.name = "item"
    item.value = local.value
    const remove = document.createElement("button")
    remove.type = "button"
    remove.setAttribute("aria-label","Remove " + local.value)
    remove.textContent = "×"
    remove.addEventListener("click",() => {
      clear()
      recipient.focus()
    })
    chip.append(badge,item,remove)
    recipient.value = ""
    recipient.removeAttribute("name")
    recipient.required = false
  }
  recipient.addEventListener("input",clear)
  recipient.addEventListener("blur",choose)
  recipient.addEventListener("keydown",event => {
    if (event.isComposing) return
    if (event.key === "Enter") {
      event.preventDefault()
      choose()
    }
    if (event.key === "Backspace" && !recipient.value) clear()
  })
}

document.addEventListener("submit",event => {
  const form = event.target
  if (!(form instanceof HTMLFormElement)) return
  const editor = form.querySelector('[contenteditable="true"][aria-label="Message Body"]')
  if (editor) form.querySelector('input[type="hidden"][name="text"]').value = editor.innerText
})
document.addEventListener("keydown",event => {
  if (!event.ctrlKey || event.key !== "Enter" || !(event.target instanceof Element)) return
  const editor = event.target.closest('[contenteditable="true"][aria-label="Message Body"]')
  if (!editor || event.repeat) return
  event.preventDefault()
  editor.closest("form")?.requestSubmit()
})

// spec/index.md, "Story: Find and select"
if (document.querySelector(".google .mast")) {
  const desktop = document.querySelector("form.search textarea.gLFyf")
  const form = desktop.form
  const clear = form.querySelector(".google-clear")
  const notice = document.getElementById("suggestion-status")
  const compact = matchMedia("(max-width:580px)")
  const landing = form.closest(".google-landing")
  if (landing) {
    const services = landing.querySelector(".CoM3Df")
    const links = services.querySelectorAll(":scope > .w5hRs")
    const header = services.querySelector("#gb")
    const group = header.querySelector(".gb_R")
    const [gmail,images] = group.querySelectorAll(".gb_da")
    const imageLabel = images.getAttribute("aria-label")
    const mobile = services.querySelector(".google-mobile")
    const trigger = mobile.querySelector("[data-google-popup]")
    const menu = mobile.querySelector("#google-menu")
    const footer = landing.querySelector(".Ij8KCd")
    const footerFrame = footer.parentElement
    const legal = footer.querySelectorAll(".rWLVme > a")
    function layoutLinks() {
      if (compact.matches === mobile.contains(images)) return
      const focused = document.activeElement
      if (compact.matches) {
        menu.append(...links,gmail)
        mobile.append(images)
        images.className = "gbcp"
        images.removeAttribute("aria-label")
        group.remove()
        landing.after(footer)
        footerFrame.remove()
        for (const link of legal) {
          const span = document.createElement("span")
          link.before(span)
          span.append(link)
        }
      } else {
        menu.hidden = true
        trigger.setAttribute("aria-expanded","false")
        services.querySelector(".AorTac").before(...links)
        group.firstElementChild.append(gmail)
        group.lastElementChild.append(images)
        images.className = "gb_da"
        images.setAttribute("aria-label",imageLabel)
        header.prepend(group)
        for (const link of legal) link.parentElement.replaceWith(link)
        footerFrame.append(footer)
        landing.append(footerFrame)
      }
      const target = menu.contains(focused) ? trigger : mobile.contains(focused) && !compact.matches ? images : focused
      if (target !== document.activeElement) target.focus({preventScroll:true})
    }
    layoutLinks()
    compact.addEventListener("change",layoutLinks)
  }
  const frame = form.querySelector(".A8SBwf")
  const outer = frame.parentElement
  const after = outer.nextSibling
  const content = [...frame.childNodes]
  const row = frame.querySelector(".RNNXgb")
  const icon = row.querySelector(".iblpc")
  const find = icon.querySelector("button")
  const skip = document.querySelector('#ZnpjSd a[href="#ti6dpd"]')
  let query = desktop
  function layoutSearch() {
    const narrow = compact.matches
    if (narrow === (query !== desktop)) return
    const focused = document.activeElement
    const {selectionStart,selectionEnd,selectionDirection} = query
    const next = narrow ? document.createElement("input") : desktop
    if (narrow) {
      for (const {name,value} of desktop.attributes) {
        if (!["rows","cols","wrap"].includes(name)) next.setAttribute(name,value)
      }
      next.id = "mib"
      next.className = "FjeS4b"
      next.type = "text"
      next.setAttribute("aria-label","Google Search")
      next.defaultValue = desktop.defaultValue.replaceAll("\n"," ")
      next.value = desktop.value.replaceAll("\n"," ")
    } else {
      if (query.value !== desktop.value.replaceAll("\n"," ")) next.value = query.value
      next.setAttribute("aria-expanded",query.getAttribute("aria-expanded"))
      if (query.hasAttribute("aria-activedescendant")) next.setAttribute("aria-activedescendant",query.getAttribute("aria-activedescendant"))
      else next.removeAttribute("aria-activedescendant")
    }
    query.parentElement.dispatchEvent(new CustomEvent("queryreplace",{detail:next}))
    query.replaceWith(next)
    skip.setAttribute("href","#" + next.id)
    if (narrow) {
      form.before(outer)
      form.append(...content)
      frame.append(form)
      icon.remove()
      row.append(find)
      find.id = "tsbb"
      find.name = "btnG"
      find.setAttribute("aria-label","Google Search")
    } else {
      outer.before(form)
      frame.append(...content)
      form.insertBefore(outer,after)
      row.querySelector(".SDkEP").prepend(icon)
      icon.querySelector(".hvhmMe").append(find)
      find.removeAttribute("id")
      find.removeAttribute("name")
      find.setAttribute("aria-label","Search")
    }
    const target = focused === query ? next : focused
    query = next
    if (target !== document.activeElement) target.focus({preventScroll:true})
    query.setSelectionRange(selectionStart,selectionEnd,selectionDirection)
  }
  layoutSearch()
  compact.addEventListener("change",layoutSearch)
  clear.hidden = !query.value
  form.addEventListener("input",() => {
    clear.hidden = !query.value
    notice.textContent = query.value.trim() && query.getAttribute("aria-expanded") === "false" ? "No suggestions. Press Enter to search." : ""
  })
  clear.addEventListener("click",() => {
    query.value = ""
    query.dispatchEvent(new Event("input",{bubbles:true}))
    query.focus()
  })
  const results = document.getElementById("results")
  if (results) results.tabIndex = -1
  document.addEventListener("keydown",event => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    if (event.target === document.body && event.key === "/") {
      event.preventDefault()
      query.focus()
    } else if (event.target === query && event.key === "Enter") {
      event.preventDefault()
      if (!event.repeat) query.form.requestSubmit()
    }
  })
  const themeKey = "google-theme:" + new URL(location.href).searchParams.get("run")
  const themes = document.querySelectorAll("[data-google-theme]")
  const status = document.getElementById("google-theme-status")
  const displayTheme = dark => {
    document.body.dataset.theme = dark ? "dark" : "light"
    const label = "Dark theme: " + (dark ? "On" : "Off")
    for (const control of themes) control.textContent = label
    if (status) status.textContent = label
  }
  displayTheme(sessionStorage.getItem(themeKey) === "dark")
  for (const theme of themes) theme.addEventListener("click",() => {
    const dark = document.body.dataset.theme !== "dark"
    if (dark) sessionStorage.setItem(themeKey,"dark")
    else sessionStorage.removeItem(themeKey)
    displayTheme(dark)
  })
  for (const trigger of document.querySelectorAll("[data-google-popup]")) {
    const panel = document.getElementById(trigger.getAttribute("aria-controls"))
    let items
    const toggle = (open, index = 0) => {
      panel.hidden = !open
      trigger.setAttribute("aria-expanded",String(open))
      if (open) {
        items = Array.from(panel.querySelectorAll('a[href],[role="menuitem"]'))
        items.at(index).focus()
      }
    }
    const dismiss = event => {
      if (!panel.hidden && !panel.contains(event.target) && !trigger.contains(event.target)) toggle(false)
    }
    document.addEventListener("focusin",dismiss)
    document.addEventListener("click",dismiss)
    trigger.addEventListener("click",() => toggle(panel.hidden))
    trigger.addEventListener("keydown",event => {
      if (!["Enter"," ","ArrowDown","ArrowUp"].includes(event.key) || event.repeat) return
      event.preventDefault()
      toggle(true,event.key === "ArrowUp" ? -1 : 0)
    })
    panel.addEventListener("click",() => {
      toggle(false)
      trigger.focus()
    })
    panel.addEventListener("keydown",event => {
      const current = items.indexOf(event.target)
      if (current < 0) return
      const keys = {ArrowUp:current-1,ArrowDown:(current+1)%items.length,Home:0,End:-1}
      if (Object.hasOwn(keys,event.key)) {
        event.preventDefault()
        items.at(keys[event.key]).focus()
      } else if (event.key === "Escape") {
        event.preventDefault()
        toggle(false)
        trigger.focus()
      } else if (event.key === " " || event.key === "Enter") {
        event.preventDefault()
        if (!event.repeat) event.target.click()
      }
    })
  }
  document.querySelector("#advanced form")?.addEventListener("submit",event => {
    const words = document.getElementById("as_q").value.trim()
    const domain = document.getElementById("as_sitesearch").value.trim()
    event.currentTarget.elements.namedItem("q").value = [words,domain].filter(Boolean).join(" ")
  })
  document.querySelector("#feedback")?.addEventListener("close",event => { event.target.querySelector("textarea").value = "" })
}

// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
if (document.body.classList.contains("gmail")) {
  const sentRoute = /^sent(?:\/sent-(?:0|[1-9][0-9]*))?$/
  const openMailAddress = event => {
    const fragment = location.hash.slice(1)
    const item = /^(inbox|all|starred)(?:\/(m[1-9][0-9]*))?$/.exec(fragment)
    const search = /^search\/(.+)$/.exec(fragment)
    const sent = sentRoute.test(fragment)
    if (!item && !search && !sent) return
    const bar = document.querySelector("header.bar > a")
    const url = new URL(bar.href)
    const account = /\/mail\/u\/(0|[1-9][0-9]{0,8})\//.exec(location.pathname + "/")?.[1] ?? "0"
    const base = location.pathname.startsWith("/sites/gmail/") ? "/sites/gmail/" : "/"
    const route = base + "mail/u/" + account + "/"
    if (sent) {
      if (document.getElementById(fragment) || location.pathname.replace(/\/$/,"").endsWith("/mail/u/" + account + "/all")) return
      if (!event && performance.getEntriesByType("navigation")[0]?.redirectCount) return history.replaceState(history.state,"",location.pathname + location.search)
      url.pathname = route + "all"
      url.hash = fragment
    } else if (item?.[2]) url.pathname = route + "inbox/" + item[2]
    else if (search || fragment === "starred") {
      let query
      try { query = search ? decodeURIComponent(search[1].replaceAll("+"," ")) : "is:starred" }
      catch { return }
      if (!query.trim() || query.length > 1600 || query.includes("\u0000")) return
      url.pathname = base + "search"
      url.searchParams.set("q",query)
    } else url.pathname = route + fragment
    location.replace(url)
  }
  window.addEventListener("hashchange",openMailAddress)
  window.addEventListener("submit",event => {
    const form = event.target
    if (event.defaultPrevented || !(form instanceof HTMLFormElement) || form.action !== location.href.split("#")[0] || !sentRoute.test(location.hash.slice(1))) return
    form.action = location.href
  })
  openMailAddress()
}
