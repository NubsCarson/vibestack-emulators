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
  const behind = help.querySelectorAll('.help-topics, button[aria-label="Close help"], button[aria-label="Open search"]')
  const host = help.querySelector("gws-search-header-trigger")
  const open = host.querySelector("button")
  const overlay = host.shadowRoot.querySelector(".search-overlay")
  const search = overlay.querySelector("gws-ai-search-input").shadowRoot
  const input = search.querySelector("input")
  const suggestions = search.querySelector("[role=listbox]")
  const headings = [...search.querySelectorAll("[role=option]")]
  const articles = [...help.querySelectorAll("details")]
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
    articles[selected].querySelector("summary").focus()
  }
  gmailApp.querySelector('[aria-controls="gmail-help"]').addEventListener("click",() => help.showModal())
  help.querySelector('[aria-label="Close help"]').addEventListener("click",() => help.close())
  help.addEventListener("close",close)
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
      root.prepend(link)
    }
    for (const control of behind) control.inert = true
    overlay.hidden = false
    open.setAttribute("aria-expanded","true")
    find()
    input.focus()
  })
  input.addEventListener("input",find)
  input.addEventListener("keydown",event => {
    if (event.isComposing) return
    if (event.key === "Escape") {
      event.preventDefault()
      close()
      open.focus()
    }
    if (!["ArrowDown","ArrowUp"].includes(event.key)) return
    event.preventDefault()
    const visible = headings.flatMap((heading,i) => heading.hidden ? [] : [i])
    if (!visible.length) return
    const current = visible.indexOf(index)
    const next = event.key === "ArrowDown" ? current+1 : current < 0 ? visible.length-1 : current-1
    highlight(visible[(next + visible.length) % visible.length])
  })
  search.querySelector("form").addEventListener("submit",event => {
    event.preventDefault()
    select(index < 0 ? headings.findIndex(heading => !heading.hidden) : index)
  })
  search.querySelector(".close-button").addEventListener("click",() => {
    close()
    open.focus()
  })
  headings.forEach((heading,i) => heading.addEventListener("click",() => select(i)))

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
