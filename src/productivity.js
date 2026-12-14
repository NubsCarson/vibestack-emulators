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
