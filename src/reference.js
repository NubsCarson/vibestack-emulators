// spec/index.md, "Story: Find and select"
const dnsMenu = document.querySelector("#desktop-sidebar nav")
if (dnsMenu) {
  const filter = dnsMenu.querySelector("input")
  const links = [...dnsMenu.querySelectorAll("li")]
  filter.addEventListener("input", () => {
    const term = filter.value.trim().toLowerCase()
    for (const link of links) link.hidden = !link.textContent.toLowerCase().includes(term)
    dnsMenu.querySelector("[role=status]").hidden = links.some(link => !link.hidden)
  })
}
