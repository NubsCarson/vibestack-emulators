// spec/index.md, "Story: Find and select"
const workspaceMenu = document.getElementById("menuToggle")
workspaceMenu?.addEventListener("click",() => {
  const sidebar = document.getElementById("sidebar")
  sidebar.hidden = !sidebar.hidden
  workspaceMenu.setAttribute("aria-expanded", String(!sidebar.hidden))
})
const closeSearch = document.querySelector(".top-bar .close-button")
closeSearch?.addEventListener("click",() => {
  const field = closeSearch.form.querySelector('input[type="search"]')
  field.value = ""
  field.focus()
  field.dispatchEvent(new Event("input",{bubbles:true}))
})

// spec/index.md, "Story: Find and select"
function workspaceHelp(help,app) {
  const landing = !app
  const calendarBar = help.querySelector("gws-header.calendar-product gws-action-bar")
  const behind = [...help.querySelectorAll(landing
    ? 'main,.TemplateHeader_headerContent > :not(.TemplateHeader_headerAside),.TemplateHeader_headerAside > :not(gws-search-header-trigger),button[aria-label="Open search"]'
    : '.help-topics,button[aria-label="Close help"],button[aria-label="Open search"],a[href]')]
  if (calendarBar) behind.push(calendarBar)
  const host = help.querySelector("gws-search-header-trigger")
  if (landing) host.setAttribute("data-product",calendarBar ? "calendar" : "")
  const open = host.querySelector("button")
  const overlay = host.shadowRoot.querySelector(".search-overlay")
  const search = overlay.querySelector("gws-ai-search-input").shadowRoot
  const input = search.querySelector("input")
  const suggestions = search.querySelector("[role=listbox]")
  const headings = [...search.querySelectorAll("[role=option]")]
  const articles = [...help.querySelectorAll(".help-topics details")]
  const status = search.querySelector("[role=status]")
  let index = -1
  function highlight(next) {
    index = next
    headings.forEach((heading,i) => heading.setAttribute("aria-selected",String(i === index)))
    if (index < 0) input.removeAttribute("aria-activedescendant")
    else input.setAttribute("aria-activedescendant",headings[index].id)
  }
  function find() {
    const terms = input.value.trim().toLowerCase().split(/\s+/)
    const visible = []
    headings.forEach((heading,i) => {
      heading.hidden = !terms.every(term => articles[i].textContent.toLowerCase().includes(term))
      if (!heading.hidden) visible.push(i)
    })
    suggestions.hidden = !visible.length
    status.className = visible.length ? "sr-only" : "no-results"
    status.textContent = visible.length ? visible.length + " topics" : "No help topics match your search"
    input.setAttribute("aria-expanded",String(!suggestions.hidden))
    highlight(-1)
    return visible
  }
  function close() {
    for (const control of behind) control.inert = false
    overlay.hidden = true
    suggestions.hidden = true
    open.setAttribute("aria-expanded","false")
    input.setAttribute("aria-expanded","false")
    input.value = ""
    highlight(-1)
  }
  function select(selected) {
    if (!articles[selected]) return
    close()
    articles.forEach((article,i) => { article.open = i === selected })
    if (calendarBar) articles[selected].scrollIntoView({block:"center"})
    articles[selected].querySelector("summary").focus()
  }
  app?.querySelector('[aria-controls="gmail-help"]').addEventListener("click",() => help.showModal())
  help.querySelector('[aria-label="Close help"]')?.addEventListener("click",() => help.close())
  if (app) help.addEventListener("close",close)
  help.addEventListener("cancel",event => {
    if (!overlay.hidden) {
      event.preventDefault()
      close()
      open.focus()
    }
  })
  open.addEventListener("click",() => {
    if (!overlay.hidden) return close()
    for (const root of [host.shadowRoot,search]) {
      if (root.querySelector("link")) continue
      const link = document.createElement("link")
      link.rel = "stylesheet"
      link.href = "/styles.css"
      root.append(link)
    }
    for (const control of behind) control.inert = true
    overlay.hidden = false
    open.setAttribute("aria-expanded","true")
    if (landing) {
      suggestions.hidden = true
      status.textContent = ""
      status.className = "sr-only"
      help.querySelectorAll("details[open]").forEach(details=>{details.open=false})
    } else find()
    input.focus()
  })
  input.addEventListener("input",find)
  input.addEventListener("keydown",event => {
    if (event.isComposing) return
    if (event.key === "Escape") {
      event.stopPropagation()
      event.preventDefault()
      close()
      open.focus()
    }
    if (!["ArrowDown","ArrowUp"].includes(event.key)) return
    event.preventDefault()
    if (suggestions.hidden && !input.value) find()
    const visible = headings.flatMap((heading,i) => heading.hidden ? [] : [i])
    if (!visible.length) return
    const current = visible.indexOf(index)
    const next = event.key === "ArrowDown" ? current+1 : current < 0 ? visible.length-1 : current-1
    highlight(visible[(next + visible.length) % visible.length])
  })
  search.querySelector("form").addEventListener("submit",event => {
    event.preventDefault()
    if (landing && !input.value.trim() && index < 0) return
    select(index < 0 ? headings.findIndex(heading => !heading.hidden) : index)
  })
  search.querySelector(".close-button").addEventListener("click",() => {
    close()
    open.focus()
  })
  headings.forEach((heading,i) => heading.addEventListener("click",() => select(i)))
  if (landing) {
    document.addEventListener("click",event=>{
      if (!overlay.hidden && !event.composedPath().includes(host)) close()
    })
    document.addEventListener("keydown",event=>{
      if (event.key !== "Escape" || overlay.hidden) return
      close()
      open.focus()
    })
  }
}

const gmailProductRoot = document.querySelector(".gmail-product > #root")
if (gmailProductRoot) {
  workspaceHelp(gmailProductRoot,null)
  const calendar = gmailProductRoot.querySelector("main.calendar-product")
  const toggle = gmailProductRoot.querySelector(".TemplateHeader_hamburgerOpen")
  const dismiss = gmailProductRoot.querySelector(".TemplateHeader_hamburgerClose")
  const nav = gmailProductRoot.querySelector("#gws-nav")
  const skip = nav.querySelector(".TemplateHeader_headerSkipDesktop")
  skip.addEventListener("click",()=>gmailProductRoot.querySelector("#main").focus())
  function collapse(restore) {
    const menu = nav.querySelector("details[open]")
    if (menu) {
      menu.open = false
      if (restore) {
        menu.querySelector("summary").focus()
        return
      }
    }
    const expanded = toggle.getAttribute("aria-expanded") === "true"
    toggle.setAttribute("aria-expanded","false")
    toggle.hidden = false
    dismiss.hidden = true
    nav.classList.remove("open")
    if (restore && expanded) toggle.focus()
  }
  dismiss.addEventListener("click",()=>{
    if (!calendar) return collapse(true)
    collapse(false)
    toggle.focus()
  })
  toggle.addEventListener("click",()=>{
    if (nav.classList.contains("open")) return collapse(true)
    nav.classList.add("open")
    toggle.setAttribute("aria-expanded","true")
    toggle.hidden = true
    dismiss.hidden = false
    dismiss.focus()
  })
  document.addEventListener("click",event=>{
    if (!dismiss.contains(event.target) && !toggle.contains(event.target) && (!nav.contains(event.target) || event.target.closest("a"))) collapse(false)
  })
  document.addEventListener("keydown",event=>{
    if (event.key==="Escape") collapse(true)
  })
  const jumps = [...gmailProductRoot.querySelectorAll(".TemplateJumplinks_link")]
  function selectJump(item) {
    for (const el of jumps) {
      const active = item===el
      el.classList.toggle("active",active)
      el.setAttribute("aria-selected",String(active))
      el.tabIndex = active ? 0 : -1
    }
  }
  for (const [index,link] of jumps.entries()) {
    link.addEventListener("click",()=>selectJump(link))
    link.addEventListener("keydown",event=>{
      if (!["ArrowLeft","ArrowRight","Home","End"," "].includes(event.key)) return
      event.preventDefault()
      if (event.key===" ") return link.click()
      const next = event.key==="Home" ? jumps[0] : event.key==="End" ? jumps.at(-1) :
        jumps[(index+(event.key==="ArrowLeft" ? -1 : 1)+jumps.length)%jumps.length]
      selectJump(next)
      next.focus()
    })
  }
  const route = ()=>{
    const answer = calendar?.querySelector(".help-topics p:target")
    if (answer) answer.closest("details").open = true
    const hash = answer ? "#faqs" : location.hash
    selectJump(jumps.find(item=>item.hash===hash) ?? jumps[0])
  }
  window.addEventListener("hashchange",route)
  route()
}

const gmailApp = document.querySelector("body.gmail .productivity")
if (gmailApp) {
  const query = gmailApp.querySelector("#searchInput")
  const toggle = gmailApp.querySelector("#searchOptionsBtn")
  const panel = gmailApp.querySelector("#searchTips")
  const options = panel.querySelector("form")
  const fields = {
    from:options.querySelector("#searchFrom"),to:options.querySelector("#searchTo"),
    subject:options.querySelector("#searchSubject")
  }
  const words = options.querySelector("#searchHasWords")
  const operators = options.querySelectorAll("[data-operator]")
  const tokens = text => text.match(/(?:"[^"]*"|[^"\s])+/g) ?? []
  const sync = () => {
    const terms = tokens(words.value)
    for (const button of operators) button.setAttribute("aria-pressed",String(terms.includes(button.dataset.operator)))
  }
  panel.addEventListener("beforetoggle",event => {
    toggle.setAttribute("aria-expanded",String(event.newState === "open"))
    if (event.newState !== "open") return
    for (const input of Object.values(fields)) input.value = ""
    const other = []
    for (const token of tokens(query.value)) {
      const matched = token.match(/^(from|to|subject):(.+)$/i)
      if (!matched || fields[matched[1].toLowerCase()].value) other.push(token)
      else fields[matched[1].toLowerCase()].value = matched[2].replaceAll('"',"")
    }
    words.value = other.join(" ")
    sync()
  })
  panel.addEventListener("toggle",event => {
    if (event.newState === "open") fields.from.focus()
  })
  words.addEventListener("input",sync)
  for (const button of operators) button.addEventListener("click",() => {
    const terms = tokens(words.value)
    const tag = button.dataset.operator
    words.value = (terms.includes(tag) ? terms.filter(value => value !== tag) : [...terms,tag]).join(" ")
    sync()
  })
  options.addEventListener("submit",() => {
    const parts = []
    for (const [prefix,input] of Object.entries(fields)) {
      const term = input.value.replaceAll('"',"").trim()
      if (term) parts.push(prefix + ":" + (/\s/.test(term) ? '"' + term + '"' : term))
    }
    options.elements.namedItem("q").value = [...parts,words.value.trim()].join(" ").trim()
  })

  const help = gmailApp.querySelector("#gmail-help")
  workspaceHelp(help,gmailApp)

  // spec/index.md, "Story: Exchange messages"
  const rows = [...gmailApp.querySelectorAll(".mailbox .email-content [data-action=readMessage]")]
  for (const button of rows) button.closest("tr").addEventListener("click",event => {
    if (!event.target.closest("button,a,form") && !window.getSelection()?.toString()) button.click()
  })
  document.addEventListener("keydown",event => {
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || help.open ||
        panel.matches(":popover-open") || gmailApp.dataset.view === "compose" ||
        event.target.closest("textarea,input,select,[contenteditable]")) return
    const at = rows.indexOf(event.target)
    if (event.key === "/") {
      event.preventDefault()
      query.focus()
    } else if (event.key === "r") {
      gmailApp.querySelector(".email-detail textarea")?.focus()
    } else if (rows.length && (at >= 0 || event.target === document.body || event.target.id === "mainContent")) {
      const last = rows.length-1
      const positions = {j:Math.min(at+1,last),k:at < 0 ? last : Math.max(at-1,0),
        ArrowDown:Math.min(at+1,last),ArrowUp:at < 0 ? last : Math.max(at-1,0),Home:0,End:last}
      if (Object.hasOwn(positions,event.key)) {
        event.preventDefault()
        rows[positions[event.key]].focus()
      } else if (event.key === "o" && at >= 0 && !event.repeat) rows[at].click()
    }
  })
  const draft = gmailApp.querySelector(".compose-modal")
  if (draft) {
    const minimize = draft.querySelector(".compose-minimize")
    const editor = draft.querySelector("#composeFields")
    const title = draft.querySelector(".compose-title")
    const subject = draft.querySelector("#composeSubject")
    minimize.addEventListener("click",() => {
      editor.hidden = !editor.hidden
      draft.classList.toggle("minimized",editor.hidden)
      minimize.setAttribute("aria-label",editor.hidden ? "Restore" : "Minimize")
      minimize.setAttribute("aria-expanded",String(!editor.hidden))
      minimize.textContent = editor.hidden ? "□" : "–"
      title.textContent = editor.hidden && subject.value.trim() ? subject.value.trim() : "New Message"
      if (!editor.hidden) draft.querySelector("#composeBody").focus()
    })
  }
}
