// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
function activateControl(event) {
  if (!(event.target instanceof Element)) return
  if (event.type === "keydown" && event.key === "Enter" && !event.shiftKey && !event.isComposing && event.target.matches("textarea.gLFyf")) {
    event.preventDefault()
    event.target.form.requestSubmit()
    return
  }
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
        document.getElementById(item.getAttribute("aria-controls")).hidden = !active
      }
    })
  }
  const info = document.getElementById("task-info")
  const trigger = document.querySelector(".header__menu-toggle")
  const menu = document.getElementById("task-menu")
  function toggle(open) {
    trigger.setAttribute("aria-expanded",String(open))
    menu.hidden = !open
  }
  trigger.addEventListener("click",()=>toggle(menu.hidden))
  menu.addEventListener("click",()=>toggle(false))
  document.addEventListener("keydown",event=>{
    if (event.key === "Escape" && !menu.hidden) {
      toggle(false)
      trigger.focus()
    }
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
