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
  event.preventDefault()
  form.requestSubmit()
}
document.addEventListener("click",activateControl)
document.addEventListener("keydown",activateControl)
