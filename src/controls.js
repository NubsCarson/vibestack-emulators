// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
function activateControl(event) {
  if (!(event.target instanceof Element)) return
  const element = event.target.closest("[data-submit][data-story][data-quint]")
  if (!element) return
  if (event.type === "keydown" && (![" ", "Enter"].includes(event.key) || event.repeat || element.tagName === "A")) return
  const identity = element.getAttribute("data-submit")
  const form = identity ? document.getElementById(identity) : element.closest("form")
  if (!(form instanceof HTMLFormElement) || form.method !== "post" || form.action !== location.href.split("#")[0]) return
  event.preventDefault()
  form.requestSubmit()
}
document.addEventListener("click",activateControl)
document.addEventListener("keydown",activateControl)
