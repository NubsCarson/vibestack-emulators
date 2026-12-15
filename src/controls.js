// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
function activateControl(event) {
  if (!(event.target instanceof Element)) return
  if (event.type === "click" && event.target.closest('[data-focus="search"]')) {
    document.querySelector('form[role="search"] input[name=q]')?.focus()
    return
  }
  const element = event.target.closest("[data-submit][data-story][data-quint]")
  if (!element) return
  if (event.type === "keydown" && (![" ", "Enter"].includes(event.key) || event.repeat || element.tagName !== "DIV")) return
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
  matchMedia("(max-width:1030px)").addEventListener("change",()=>toggle(false))
  for (const name of ["pointerdown","focusin"]) document.addEventListener(name,event=>{
    if (!menu.hidden && !menu.contains(event.target) && !trigger.contains(event.target)) toggle(false)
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

const shopMenu = document.querySelector('[aria-controls="ic-navigation"]')
const shopNav = document.getElementById("ic-navigation")
if (shopMenu && shopNav) {
  const compact = matchMedia("(max-width: 940px)")
  function showDepartments(open) {
    shopMenu.setAttribute("aria-expanded",String(open))
    shopNav.hidden = !open
  }
  showDepartments(!compact.matches)
  compact.addEventListener("change",() => showDepartments(!compact.matches))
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
  const filters = [...retailerList.querySelectorAll("[data-testid^=list-filter-button-]")]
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
    let count = 0
    for (const store of stores) {
      const nearby = region.textContent === "NYC" || region.textContent === store.dataset.area
      const match = nearby && (filter === "allStores" || store.dataset.filters.split(" ").includes(filter))
      store.hidden = !match || (!expanded && count >= 12)
      if (match) count++
    }
    show.hidden = count <= 12
    show.setAttribute("aria-expanded",String(expanded))
    show.textContent = expanded ? "Show less" : "Show all"
    status.classList.toggle("sr-only",count > 0)
    status.textContent = count ? (expanded ? count : Math.min(count,12)) + " of " + count + " stores shown" : "No stores match this filter. Select All to see nearby stores."
  }
  const current = () => filters.find(choice => choice.hasAttribute("aria-current"))
  filters.forEach(choice => choice.addEventListener("click",() => updateStores(choice)))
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
  updateStores(current())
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
  const query = document.querySelector("form.search textarea.gLFyf")
  const clear = query.form.querySelector(".google-clear")
  const notice = document.getElementById("suggestion-status")
  clear.hidden = !query.value
  query.form.addEventListener("input",() => {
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
    const items = Array.from(panel.querySelectorAll('a[href],[role="menuitem"]'))
    const toggle = (open, index = 0) => {
      panel.hidden = !open
      trigger.setAttribute("aria-expanded",String(open))
      if (open) items.at(index).focus()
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
