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
for (const list of document.querySelectorAll('.social [role="tablist"]')) attachTimeline(list)
