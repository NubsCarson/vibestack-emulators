// spec/index.md, "Story: Find and select"
function enableMonthWidget(widget) {
  const find = selector => widget.querySelector(selector)
  const element = (tag,classes,role,text) => {
    const node = document.createElement(tag)
    node.className = classes
    if (role) node.setAttribute("role",role)
    if (text) node.textContent = text
    return node
  }
  const agenda = find("#results")
  const viewButton = find('[aria-controls="calendar-views"]')
  const viewLabel = viewButton.querySelector(".AeBiU-vQzf8d")
  const pill = viewButton.parentElement
  const viewHost = pill.parentElement
  const pillClass = viewButton.className
  const pillContent = [...viewButton.childNodes]
  const month = find(".Kr9IMe")
  const grid = find(".RAaXne")
  const weeks = find(".kbf0gd")
  const picker = find("#month-picker input")
  const calendar = find("#calendar-list [role=option]")
  const events = [...agenda.querySelectorAll("[data-eventid]")].map((record,i) => {
    const button = record.querySelector("button")
    button.form.id = "event-select-" + i
    return {record,button,id:record.dataset.eventid,day:record.closest("td").getAttribute("aria-label"),
      time:record.querySelector("time").textContent,response:record.dataset.going}
  })
  const dateFormat = options => new Intl.DateTimeFormat("en-US",{timeZone:"UTC",...options})
  const monthName = dateFormat({month:"long",year:"numeric"})
  const shortMonth = dateFormat({month:"short"})
  const shortDate = dateFormat({month:"short",day:"numeric"})
  const longDate = dateFormat({weekday:"long",month:"long",day:"numeric"})
  const today = "2026-12-14"
  const current = events.find(e => e.id.startsWith("local-"))?.day ?? events[0]?.day ?? today
  const cursor = new Date(current.slice(0,7)+"-01T00:00:00Z")
  const narrow = matchMedia("(max-width:640px)")
  let schedule = !!document.querySelector("form[role=search] [name=q]")?.value || narrow.matches
  let enabled = true

  function placeView(parent,next) {
    if (parent.moveBefore) parent.moveBefore(viewButton,next)
    else {
      const focused = document.activeElement === viewButton
      parent.insertBefore(viewButton,next)
      if (focused) viewButton.focus({preventScroll:true})
    }
  }
  function updateViewButton() {
    const name = schedule ? "Schedule" : "Month"
    if (narrow.matches && location.hash === "#calendar-widget") {
      viewButton.setAttribute("aria-label",name)
      if (!pill.isConnected) return
      viewHost.parentElement.classList.replace("QFmm9e","IqKifb")
      placeView(viewHost,pill)
      pill.remove()
      viewButton.className = "pYTkkf-Bz112c-LgbsSe YBE2yf"
      viewButton.replaceChildren()
    } else {
      viewLabel.textContent = name
      if (pill.isConnected) return
      viewHost.parentElement.classList.replace("IqKifb","QFmm9e")
      viewHost.append(pill)
      placeView(pill,null)
      viewButton.className = pillClass
      viewButton.replaceChildren(...pillContent)
      viewButton.removeAttribute("aria-label")
    }
  }
  narrow.addEventListener("change",updateViewButton)
  window.addEventListener("hashchange",updateViewButton)

  function chip(entry) {
    const {button,time,response,id} = entry
    const wrapper = element("div","vEJ0bc ChfiMc rFUW1c GHWQBd Po94xd")
    const control = element("div","KF4T6b jKgTF QGRmIf","button")
    control.tabIndex = 0
    control.dataset.eventid = id
    if (response) control.dataset.going = response
    control.dataset.submit = button.form.id
    for (const name of ["story","quint","action"]) control.dataset[name] = button.dataset[name]
    control.setAttribute("aria-label",button.textContent)
    control.title = [time,button.textContent,response && "Going: " + response].filter(Boolean).join(" · ")
    const title = element("span","nHqeVd")
    title.append(element("span","WBi6vc",null,button.textContent))
    control.append(title,element("span","XuJrye",null,control.title),element("span","XjoK4b svQ7mf"))
    wrapper.append(control)
    return wrapper
  }

  function render() {
    const label = monthName.format(cursor)
    const key = cursor.toISOString().slice(0,7)
    const short = shortMonth.format(cursor)
    const space = label.indexOf(" ")
    find(".UyW9db").replaceChildren(short,element("span","month-tail",null,label.slice(short.length,space)),label.slice(space))
    picker.value = key
    find("[data-shift='-1']").disabled = key === "0001-01"
    find("[data-shift='1']").disabled = key === "9999-12"
    updateViewButton()
    month.hidden = schedule
    agenda.hidden = !schedule || !enabled
    calendar.setAttribute("aria-selected",String(enabled))
    weeks.replaceChildren()
    for (const {record,id} of events) {
      if (schedule) record.dataset.eventid = id
      else delete record.dataset.eventid
    }
    if (schedule) return
    const end = new Date(+cursor)
    end.setUTCMonth(end.getUTCMonth()+1,0)
    const count = Math.ceil((cursor.getUTCDay()+end.getUTCDate())/7)
    const day = new Date(+cursor)
    day.setUTCDate(1-day.getUTCDay())
    let total = 0
    for (let i=0; i<count; i++) {
      const row = element("div","FLFkR","row")
      const tracks = element("div","sLvTye")
      const dates = element("div","umyEjb")
      const slots = element("div","PTdDEc ChfiMc","presentation")
      const layer = element("div","T3BIT")
      for (let j=0; j<7; j++) {
        tracks.append(element("div","MGaLHf ChfiMc"))
        const stamp = day.toISOString().split("T")[0]
        const isFirst = day.getUTCDate() === 1
        const heading = element("div","RCXPcd o5s4T")
        const number = element("h2","w48V4c",null,isFirst ? shortDate.format(day) : String(day.getUTCDate()))
        if (isFirst) number.classList.add("avfuie")
        if (stamp === today) {
          number.classList.add("F262Ye")
          number.setAttribute("aria-current","date")
        }
        heading.append(number)
        dates.append(heading)
        const cell = element("div","qLWd9c","gridcell")
        cell.tabIndex = stamp === today || !i && !j && !today.startsWith(key) ? 0 : -1
        cell.dataset.date = stamp
        const items = enabled ? events.filter(event => event.day === stamp) : []
        const summary = (items.length || "No") + (items.length === 1 ? " event, " : " events, ") + longDate.format(day)
        cell.setAttribute("aria-label",summary)
        cell.append(element("h2","CqwSk XuJrye",null,summary))
        for (const entry of items) {
          const group = element("div","", "presentation")
          group.append(chip(entry))
          cell.append(group)
        }
        slots.append(cell)
        total += items.length
        day.setUTCDate(day.getUTCDate()+1)
      }
      layer.append(slots)
      row.append(tracks,dates,layer)
      weeks.append(row)
    }
    grid.setAttribute("aria-label",label)
    const summary = label + ", " + total + (total === 1 ? " event" : " events")
    find(".gXroOc").setAttribute("aria-label"," " + summary)
    find("#calendar-announcement").textContent = summary
  }
  function jump(value) {
    cursor.setTime(Date.parse(value + "-01T00:00:00Z"))
    schedule = false
    render()
  }
  function chooseMonth() {
    if (!picker.reportValidity()) return
    find("#month-picker").hidePopover()
    jump(picker.value)
  }
  function select(option) {
    if (option === calendar) enabled = !enabled
    else schedule = option.dataset.display === "schedule"
    option.closest("[popover]").hidePopover()
    render()
  }
  for (const trigger of widget.querySelectorAll("[popovertarget]")) {
    const panel = trigger.popoverTargetElement
    panel.addEventListener("beforetoggle",event => {
      trigger.setAttribute("aria-expanded",String(event.newState === "open"))
    })
    panel.addEventListener("toggle",event => {
      if (event.newState === "open") panel.querySelector("li,input")?.focus()
    })
    panel.addEventListener("keydown",event => {
      if (event.target === picker) {
        if (event.key === "Enter") chooseMonth()
        return
      }
      const entries = [...panel.querySelectorAll("li")]
      const i = entries.indexOf(document.activeElement)
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault()
        entries[(i + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length].focus()
      } else if (i >= 0 && ["Enter"," "].includes(event.key)) {
        event.preventDefault()
        select(entries[i])
      }
    })
  }
  for (const li of widget.querySelectorAll("[popover] li")) li.addEventListener("click",() => select(li))
  const tab = hash => {
    const url = new URL(location.href)
    url.hash = hash
    window.open(url,"_blank","noopener,noreferrer")
  }
  const feedback = find("#calendar-feedback")
  find(".OGQKlc").addEventListener("click",() => feedback.showModal())
  feedback.querySelector("button").addEventListener("click",() => feedback.close())
  find(".F1uglc")?.addEventListener("click",() => tab("event-editor"))
  find(".hEdKs").addEventListener("click",() => tab("calendar-print-" + cursor.toISOString().slice(0,7)))
  find("#month-picker button").addEventListener("click",chooseMonth)
  find(".UZLCCd").addEventListener("click",() => jump(today.slice(0,7)))
  for (const shift of widget.querySelectorAll("[data-shift]")) shift.addEventListener("click",() => {
    cursor.setUTCMonth(cursor.getUTCMonth()+Number(shift.dataset.shift))
    schedule = false
    render()
  })
  const focusDay = next => {
    for (const day of weeks.querySelectorAll(".qLWd9c")) day.tabIndex = day === next ? 0 : -1
    next.focus()
  }
  grid.addEventListener("keydown",event => {
    const cell = event.target.closest(".qLWd9c")
    const delta = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key]
    const page = {PageUp:-1,PageDown:1}[event.key]
    if (!cell || !delta && !page) return
    event.preventDefault()
    if (page) {
      const shift = find(`[data-shift='${page}']`)
      if (shift.disabled) return
      const date = Number(cell.dataset.date.slice(-2))
      shift.click()
      const end = new Date(+cursor)
      end.setUTCMonth(end.getUTCMonth()+1,0)
      const stamp = cursor.toISOString().slice(0,8) + String(Math.min(date,end.getUTCDate())).padStart(2,"0")
      focusDay(weeks.querySelector(`[data-date="${stamp}"]`))
      return
    }
    const days = [...weeks.querySelectorAll(".qLWd9c")]
    const next = days[days.indexOf(cell)+delta]
    if (next) focusDay(next)
  })
  const preview = /^#calendar-print-(\d{4}-(?:0[1-9]|1[012]))$/.exec(location.hash)
  if (preview && !preview[1].startsWith("0000")) {
    widget.classList.add("print-preview")
    widget.querySelector("main").inert = true
    const back = find(".calendar-back")
    back.textContent = "Close preview"
    back.addEventListener("click",event => {
      event.preventDefault()
      location.replace(location.pathname+location.search)
    })
    jump(preview[1])
  } else render()
}

const monthWidget = document.querySelector(".gcal c-wiz > .ymR7fe")
if (monthWidget) enableMonthWidget(monthWidget)

// spec/index.md, "Story: Participate on a site"
for (const toggle of document.querySelectorAll(".meeting button[data-device]")) toggle.addEventListener("click",() => {
  const muted = toggle.dataset.isMuted !== "true"
  const [on,off] = toggle.dataset.labels.split("|")
  toggle.dataset.isMuted = String(muted)
  toggle.setAttribute("aria-label",muted ? off : on)
  toggle.querySelector("span").textContent = muted ? off : on
  const form = toggle.form
  form.elements.namedItem("detail").value = [...document.querySelectorAll(`.meeting button[data-device][form="${form.id}"]`)]
    .map(device => device.dataset.device + (device.dataset.isMuted === "true" ? " off" : " on")).join(" · ")
})
