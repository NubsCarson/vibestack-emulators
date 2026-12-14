// spec/index.md, "Story: Review and confirm"
if (document.body.classList.contains("uber") && document.querySelector(".ride-mast")) {
  const pickup = document.querySelector("#rv-pudo-select-pickup")
  const where = document.querySelector('select[name="pickup"]')
  const key = "ride-choice-" + location.search
  const choices = Array.from(document.querySelectorAll("#ride-origins [role=option]"),o => o.textContent)
  const choice = sessionStorage.getItem(key)
  sessionStorage.removeItem(key)
  if (choice && where && [...where.options].some(option => option.value === choice)) where.value = choice
  if (pickup && choices.includes(choice)) pickup.value = choice
  const error = document.querySelector(".pickup-error")
  pickup?.addEventListener("input",() => { error.hidden = true })
  document.querySelector("[data-home]")?.addEventListener("click",() => {
    pickup.value = choices[0]
    pickup.focus()
    error.hidden = true
  })
  document.addEventListener("submit",event => {
    const action = event.target.elements.namedItem("operation")?.value
    if (action === "review" && where) sessionStorage.setItem(key,where.value)
    if (action !== "selectItem" && event.target.id !== "ride-search") return
    if (!pickup) {
      if (action === "selectItem" && choice) sessionStorage.setItem(key,choice)
      return
    }
    const draft = pickup.value.trim().toLowerCase()
    const validated = choices.find(place => place.toLowerCase() === draft)
    if (draft && !validated) {
      event.preventDefault()
      error.hidden = false
      pickup.focus()
    } else if (validated) {
      sessionStorage.setItem(key,validated)
    }
  })
}
