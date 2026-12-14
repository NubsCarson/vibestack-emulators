// spec/index.md, "Story: Find and select"
const workspaceMenu = document.getElementById("menuToggle")
workspaceMenu?.addEventListener("click",() => {
  const sidebar = document.getElementById("sidebar")
  sidebar.hidden = !sidebar.hidden
  workspaceMenu.setAttribute("aria-expanded", String(!sidebar.hidden))
})
