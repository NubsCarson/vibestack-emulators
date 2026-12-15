// spec/index.md, "Story: Find and select"
function rideDrawer(narrow) {
  const toggle = document.querySelector('[data-testid="wcb3-navigation-hamburger"]')
  const drawer = document.getElementById(toggle.getAttribute("aria-controls"))
  const nav = toggle.closest("nav")
  const grid = toggle.closest('[data-testid="nav-grid"]')
  const compact = matchMedia("(max-width:1060px)")
  const links = [...drawer.querySelectorAll(":scope > li > :is(a,button)")]
  const tools = [...nav.querySelectorAll(".css-eOLFUs > li > :is(a,button)")]
  const open = () => toggle.getAttribute("aria-expanded") === "true"
  function show(expanded) {
    toggle.setAttribute("aria-expanded",String(expanded))
    if (expanded) links[0].focus()
  }
  function resize() {
    show(false)
    nav.parentElement.dataset.testid = compact.matches ? "responsive-mobile-nav" : "responsive-desktop-nav"
    nav.parentElement.className = compact.matches ? "css-UsIex" : "css-hNYSyH"
    grid.className = compact.matches ? "css-bjVkCt" : "css-hWkSKL"
  }
  compact.addEventListener("change",resize)
  resize()
  toggle.addEventListener("click",()=>show(!open()))
  nav.addEventListener("keydown",event=>{
    if (!compact.matches || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || nav.querySelector(":popover-open")) return
    if (event.key === "Escape" && open()) {
      event.preventDefault()
      show(false)
      toggle.focus()
      return
    }
    const items = narrow.matches ? links.concat(tools) : links
    const index = items.indexOf(event.target)
    if (index < 0 && event.target !== toggle) return
    const next = {Home:0,End:items.length-1,ArrowDown:index+1,ArrowUp:Math.max(index,0)-1}[event.key]
    if (typeof next !== "number") return
    event.preventDefault()
    if (!open()) show(true)
    items[(next + items.length) % items.length].focus()
  })
  nav.addEventListener("click",event=>{
    if (!open() || !event.target.closest("#ride-drawer a,.css-eOLFUs a")) return
    show(false)
    toggle.focus()
  })
  function closeOutside(event) {
    if (open() && !nav.contains(event.target)) show(false)
  }
  document.addEventListener("click",closeOutside)
  for (const name of ["pointerdown","focusin"]) document.addEventListener(name,event=>{
    if (!narrow.matches) closeOutside(event)
  })
}

// spec/index.md, "Story: Find and select"
function routeMapControls(map) {
  const frame = map.parentElement
  const closer = document.querySelector('button[name="maps-sdk-map-controls-zoom-in"]')
  const wider = document.querySelector('button[name="maps-sdk-map-controls-zoom-out"]')
  let level = 0
  let x = 288
  let y = 288
  const size = () => 576 / (1.25 ** level)
  function move(cx,cy,zoom = level) {
    level = Math.min(4,Math.max(-1,zoom))
    const width = size()
    const bound = n => Math.max(-72 + width/2,Math.min(648 - width/2,n))
    x = bound(cx)
    y = bound(cy)
    map.setAttribute("viewBox",[x-width/2,y-width/2,width,width].join(" "))
    closer.disabled = level === 4
    wider.disabled = level === -1
  }
  closer.addEventListener("click",()=>move(x,y,level+1))
  wider.addEventListener("click",()=>move(x,y,level-1))
  frame.addEventListener("keydown",event=>{
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const step = size()/8
    switch (event.key) {
      case "=": case "+": move(x,y,level+1); break
      case "-": move(x,y,level-1); break
      case "ArrowLeft": move(x-step,y); break
      case "ArrowRight": move(x+step,y); break
      case "ArrowUp": move(x,y-step); break
      case "ArrowDown": move(x,y+step); break
      case "Home": move(288,288,0); break
      default: return
    }
    event.preventDefault()
  })
  let drag
  map.addEventListener("pointerdown",event=>{
    if (!event.isPrimary || event.button !== 0) return
    frame.focus({preventScroll:true})
    map.setPointerCapture(event.pointerId)
    drag = {left:event.clientX,top:event.clientY,x,y,scale:size()/map.getBoundingClientRect().width}
  })
  map.addEventListener("pointermove",event=>{
    if (!drag || !map.hasPointerCapture(event.pointerId)) return
    move(drag.x+(drag.left-event.clientX)*drag.scale,drag.y+(drag.top-event.clientY)*drag.scale)
  })
  map.addEventListener("lostpointercapture",()=>{drag = undefined})
}

// spec/index.md, "Story: Find and select"
function rideNavigation() {
  const toggle = document.querySelector("[data-ride-toggle]")
  const menu = document.getElementById("ride-menu")
  const destination = document.getElementById("rv-pudo-select-drop0")
  if (!menu || !toggle || !destination) return
  function expand(open) {
    menu.hidden = !open
    toggle.setAttribute("aria-expanded",String(open))
  }
  const narrow = matchMedia("(max-width:520px)")
  const planner = document.querySelector(".ride-planner")
  const products = document.querySelector(".ride-products")
  const promo = document.querySelector(".ride-promo")
  const intro = planner.querySelector(".css-egGXdK > .css-ivZeHe")
  const content = intro.querySelector(":scope > [data-testid=child-content-desktop]")
  const date = document.querySelector('#ride-date [data-testid="dotcom-ui.date-picker.input"]')
  const [dateLabel] = date.labels
  const wide = {pill:toggle.className,date:date.id}
  function layout() {
    expand(!narrow.matches)
    toggle.className = narrow.matches ? "css-jqVFNE" : wide.pill
    date.id = narrow.matches ? "trip-form-date-picker-:R4d6ibl4j4dh:" : wide.date
    dateLabel.htmlFor = date.id
    const focused = document.activeElement
    if (narrow.matches) {
      planner.after(products,promo)
      intro.after(content)
    } else {
      planner.parentElement.prepend(promo,products)
      intro.append(content)
    }
    intro.className = narrow.matches ? "css-fKlECP" : "css-ivZeHe"
    content.className = narrow.matches ? "css-jevNDl" : "css-cdsowV"
    content.dataset.testid = narrow.matches ? "child-content-mobile-tablet" : "child-content-desktop"
    if (focused?.isConnected && focused !== document.activeElement) focused.focus({preventScroll:true})
  }
  narrow.addEventListener("change",layout)
  if (narrow.matches) layout()
  toggle.addEventListener("click",() => expand(menu.hidden))
  const links = [...menu.querySelectorAll("a")]
  menu.closest(".css-beegqO").addEventListener("keydown",event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === "Escape" && !menu.hidden) {
      event.preventDefault()
      expand(false)
      toggle.focus()
      return
    }
    const index = links.indexOf(event.target)
    const current = index < 0 ? 0 : index
    const next = {Home:0,End:links.length-1,ArrowRight:index+1,ArrowLeft:current-1,ArrowDown:index+1,ArrowUp:current-1}[event.key]
    if (typeof next !== "number") return
    event.preventDefault()
    expand(true)
    links[(next + links.length) % links.length].focus()
  })
  for (const button of document.querySelectorAll('.css-zFBBL button[aria-haspopup="menu"]')) {
    const popup = document.getElementById(button.getAttribute("popovertarget"))
    popup.addEventListener("toggle",event => {
      button.setAttribute("aria-expanded",String(event.newState === "open"))
      if (event.newState === "open") popup.querySelector("[role^=menuitem]").focus()
    })
    popup.addEventListener("click",() => popup.hidePopover())
  }
  rideDrawer(narrow)
  const map = document.querySelector(".route-map")
  routeMapControls(map)
  const origin = document.getElementById("rv-pudo-select-pickup")
  const choices = [...document.querySelectorAll("[data-ride-place]")]
  const clear = document.querySelector(".ride-places .css-jUdoY button")
  const prices = document.querySelector("#ride-prices a")
  function choose(place) {
    destination.focus({preventScroll:Boolean(place)})
    destination.value = place
    destination.dispatchEvent(new Event("input",{bubbles:true}))
    destination.dispatchEvent(new Event("change",{bubbles:true}))
    if (place) prices.focus()
  }
  clear.addEventListener("click",() => choose(""))
  for (const choice of choices) choice.addEventListener("click",() => choose(choice.dataset.ridePlace))
  const legs = [
    ["Home","M212 372L185 319L323 249","0 0"],
    ["Lantern Observatory","M410 391L351 280L335 288L323 249","198 19"],
    ["Harbor Market","M154 232L188 297L311 234L323 249","-58 -140"]
  ]
  const ends = [
    ["Penn Station","L277 159L375 109","0 0"],
    ["Central Park Zoo","L295 195L420 132L398 91L465 56","90 -53"],
    ["JFK Airport","L469 173L522 277","147 168"]
  ]
  function draw() {
    const find = (paths,field)=>paths.find(([label])=>field.value.trim() && label.toLowerCase().includes(field.value.trim().toLowerCase()))
    const from = find(legs,origin) ?? legs[0]
    const to = find(ends,destination) ?? ends[0]
    clear.hidden = !destination.value
    for (const choice of choices) choice.setAttribute("aria-pressed",String(choice.dataset.ridePlace === destination.value))
    map.setAttribute("aria-label","Route from "+from[0]+" to "+to[0])
    map.querySelector(".ride-line").setAttribute("d",from[1]+to[1])
    for(const [index,node] of map.querySelectorAll(".ride-stop").entries()) {
      const [name,,offset]=index ? to : from
      node.setAttribute("transform","translate("+offset+")")
      node.querySelector("text").textContent=name
      const label=node.querySelector("rect:last-of-type")
      const width=Math.max(name.length*9+22,84)
      const x=index ? Math.min(375,568-Number(offset.split(" ")[0])-width/2) : 217
      label.setAttribute("width",String(width))
      label.setAttribute("x",String(x-width/2))
      node.querySelector("text").setAttribute("x",String(x))
    }
  }
  for(const field of [origin,destination]) field.addEventListener("input",draw)
  draw()
  document.querySelector("[data-airport]").addEventListener("click",event=>{
    event.preventDefault()
    destination.value = "airport"
    destination.form.requestSubmit()
  })
  for (const field of document.querySelectorAll(".css-UtXZf .css-ShtPf")) {
    field.addEventListener("click",event=>{
      if (!event.target.closest("[data-home]")) field.querySelector("input").focus()
    })
  }
}

// spec/index.md, "Story: Review and confirm"
function pickupOptions(field,options) {
  const list = document.getElementById(field.getAttribute("aria-controls"))
  const entries = options.map(([value,label],i)=>{
    const option = document.createElement("div")
    option.id = list.id+"-"+i
    option.dataset.value = value
    option.textContent = label
    option.setAttribute("role","option")
    option.setAttribute("aria-selected","false")
    list.append(option)
    return option
  })
  let active = -1
  function choose(index) {
    if (active >= 0) entries[active].setAttribute("aria-selected","false")
    active = index
    const current = entries[index]
    if (!current) {
      field.removeAttribute("aria-activedescendant")
      return
    }
    current.setAttribute("aria-selected","true")
    field.setAttribute("aria-activedescendant",current.id)
    current.scrollIntoView({block:"nearest"})
  }
  function show(open) {
    field.setAttribute("aria-expanded",String(open))
    list.hidden = !open
    choose(open ? Math.max(0,entries.findIndex(option=>option.dataset.value===field.value)) : -1)
  }
  function set(option) {
    field.value = option.dataset.value
    field.dispatchEvent(new Event("input",{bubbles:true}))
    field.focus()
    show(false)
  }
  field.addEventListener("click",()=>show(list.hidden))
  field.addEventListener("input",()=>show(false))
  field.addEventListener("blur",()=>show(false))
  field.addEventListener("keydown",event=>{
    if (event.key==="Escape") show(false)
    if (event.key==="Enter" && active>=0) {
      event.preventDefault()
      set(entries[active])
    }
    if (event.key==="ArrowDown" || event.key==="ArrowUp") {
      event.preventDefault()
      if (list.hidden) show(true)
      else choose((active + (event.key==="ArrowDown"?1:-1) + entries.length) % entries.length)
    }
  })
  list.addEventListener("mousedown",event=>event.preventDefault())
  list.addEventListener("click",event=>{
    const option = event.target.closest("[role=option]")
    if (option) set(option)
  })
  return ()=>{ field.focus(); show(true) }
}

// spec/index.md, "Story: Review and confirm"
function rideScheduleFields(date,time,start) {
  const two = n=>String(n).padStart(2,"0")
  const dates = Array.from({length:31},(_,i)=>{
    const d = new Date(start + "T12:00:00Z")
    d.setUTCDate(d.getUTCDate()+i)
    const day = d.toISOString().slice(0,10)
    return [i===0?"":day,i===0?"Today":i===1?"Tomorrow":day]
  })
  const times = Array.from({length:48},(_,i)=>{
    const hour = Math.floor(i/2)
    const minute = i%2 ? ":30" : ":00"
    return [two(hour)+minute,(hour%12 || 12)+minute+(hour<12?" AM":" PM")]
  })
  const openDates = pickupOptions(date,dates)
  pickupOptions(time,[["","Now"],...times])
  time.parentElement.addEventListener("focus",()=>time.focus())
  document.querySelector("[data-open-date]").addEventListener("click",event=>{
    event.preventDefault()
    openDates()
  })
  const error = document.querySelector(".schedule-error")
  const hint = document.querySelector(".css-hfZbnK")
  function change() {
    error.hidden = true
    hint.textContent = (date.value || "Today")+", "+(time.value || "Now")
    document.querySelector(".css-bdIkIy").hidden = !!time.value
  }
  for (const field of [date,time]) {
    field.addEventListener("input",change)
    field.closest(".css-Qbhli").addEventListener("click",event=>{
      if (!event.target.closest("input,[role=option]")) {
        field.focus()
        field.click()
      }
    })
  }
  change()
  return () => {
    const day = date.value.trim()
    const hour = time.value.trim()
    const parsed = new Date(day+"T12:00:00Z")
    let message
    if (day && (!Number.isFinite(+parsed) || parsed.toISOString().slice(0,10)!==day || day < start))
      message = "Enter a pickup date on or after "+start+" using YYYY-MM-DD."
    else if ((day || hour) && !/^([01]\d|2[0-3]):[0-5]\d$/.test(hour))
      message = "Choose a pickup time or enter HH:mm."
    if (message) {
      error.textContent = message
      error.hidden = false
      if (message.startsWith("Enter")) date.focus()
      else time.focus()
      return
    }
    return {date:day || (hour ? start : ""),time:hour}
  }
}

// spec/index.md, "Story: Review and confirm"
if (document.body.classList.contains("uber") && document.querySelector(".ride-mast")) {
  const pickup = document.querySelector("#rv-pudo-select-pickup")
  const where = document.querySelector('select[name="pickup"]')
  const key = "ride-choice-" + location.search
  const choices = Array.from(document.querySelectorAll("#ride-origins [role=option]"),o => o.textContent)
  const choice = sessionStorage.getItem(key)
  const date = document.querySelector('[data-testid="dotcom-ui.date-picker.input"],input[name=date]')
  const time = document.querySelector('#ride-date [aria-label="Time"],input[name=time]')
  const day = sessionStorage.getItem(key+"-date") ?? ""
  const hour = sessionStorage.getItem(key+"-time") ?? ""
  const tier = sessionStorage.getItem(key+"-tier")
  const services = [...document.querySelectorAll("input[type=radio][name=tier]")]
  for (const suffix of ["","-date","-time","-tier"]) sessionStorage.removeItem(key+suffix)
  if (choice && where && [...where.options].some(option => option.value === choice)) where.value = choice
  if (pickup && choices.includes(choice)) pickup.value = choice
  const remembered = services.find(radio=>radio.value===tier)
  if (remembered) remembered.checked = true
  if (date) date.value = day
  if (time) time.value = hour
  const start = document.getElementById("ride-date")?.dataset.start
  const schedule = start ? rideScheduleFields(date,time,start) : undefined
  if (pickup) {
    rideNavigation()
    const error = document.querySelector(".pickup-error")
    pickup.addEventListener("input",() => { error.hidden = true })
    const home = document.querySelector("[data-home]")
    const locate = () => {
      pickup.value = choices[0]
      pickup.dispatchEvent(new Event("input",{bubbles:true}))
      pickup.focus()
      error.hidden = true
    }
    home.addEventListener("click",locate)
    home.addEventListener("keydown",event=>{
      if (["Enter"," "].includes(event.key)) {
        event.preventDefault()
        locate()
      }
    })
  }
  document.addEventListener("submit",event => {
    const action = event.target.elements.namedItem("operation")?.value
    if (action !== "selectItem" && event.target.id !== "ride-search" && !(action === "review" && where)) return
    let next = where?.value ?? choice
    if (pickup) {
      const draft = pickup.value.trim().toLowerCase()
      next = choices.find(place=>place.toLowerCase()===draft)
      if (draft && !next) {
        event.preventDefault()
        document.querySelector(".pickup-error").hidden = false
        pickup.focus()
        return
      }
    }
    const when = schedule ? schedule() : {date:date?.value ?? day,time:time?.value ?? hour}
    if (!when) {
      event.preventDefault()
      return
    }
    if (next) sessionStorage.setItem(key,next)
    if (when.date) sessionStorage.setItem(key+"-date",when.date)
    if (when.time) sessionStorage.setItem(key+"-time",when.time)
    const current = services.find(radio=>radio.checked)?.value ?? tier
    if (current) sessionStorage.setItem(key+"-tier",current)
  })
}
