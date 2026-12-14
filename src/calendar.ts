type Workspace = {
  search: string, query: string, agenda: string, editor: string, flash: string, exercise: string,
  home: string, today: string, dates: string, session: string, readOnly: boolean
}
const caret = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="m5 7 4 4 4-4Z" fill="currentColor"/></svg>'
const small = "pYTkkf-Bz112c-LgbsSe pYTkkf-Bz112c-LgbsSe-OWXEXe-SfQLQb-suEOdc"
const pill = "AeBiU-LgbsSe-OWXEXe-dgl2Hf AeBiU-kSE8rc-FoKg4d-sLO9V-YoZ4jf"

const shift = (label:string,direction:number) => `<span>
  <button type="button" class="${small} X2i7Ne" aria-label="${label}" data-shift="${direction}" title="${label}">
    <span class="UTNHae"></span><span class="pYTkkf-Bz112c-kBDsod-Rtc0Jf"><span class="notranslate VfPpkd-kBDsod">
      <svg class=" NMm5M hhikbc" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <path d="${direction === -1 ? "m12 6-4 4 4 4" : "m8 6 4 4-4 4"}" fill="none" stroke="currentColor" stroke-width="1.5"/>
      </svg></span></span><span class="XuJrye">${label}</span>
  </button></span>`

const dateNav = `<nav class="HZmwP FcxZKb" aria-label="Date navigation">
  <div class="T5GQA VBM3S">
    <span><div class="VfPpkd-dgl2Hf-ppHlrf-sM5MNb">
      <button type="button" class="AeBiU-LgbsSe AeBiU-LgbsSe-OWXEXe-SfQLQb-suEOdc ${pill} UZLCCd" aria-label="Today, Monday, December 14">
        <span class="UTNHae"></span><span class="AeBiU-vQzf8d">Today</span>
      </button>
    </div></span>
    ${shift("Previous month",-1)}${shift("Next month",1)}
  </div>
  <div class="mrYXIc zmjlge"><div class="Hk3pOd"><div class="tB5Jxf-xl07Ob-XxIAqe-OWXEXe-oYxtQd"><div>
    <button class="nUt0vb BXgjid" type="button" aria-expanded="false" aria-controls="month-picker" popovertarget="month-picker">
      <span class="UTNHae"></span><div class="x5FT4e kkUTBb"><div class="wnocYb"><div class="gTMcsb"><div class="UyW9db">December 2026</div></div>${caret}</div></div>
    </button>
    <div id="month-picker" popover><label>Go to month<input type="month" required min="0001-01" max="9999-12"></label>
      <button type="button">Go</button></div>
  </div></div></div></div>
</nav>`

const views = `<div class="tzd7ee">
  <div class="tB5Jxf-xl07Ob-XxIAqe-OWXEXe-oYxtQd RTjpid"><div><span>
    <button type="button" class="${small}" aria-label="Select calendar" aria-controls="calendar-list" aria-expanded="false" popovertarget="calendar-list">
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4h14v14H3zM6 2v3m8-3v3M3 7h14" stroke="currentColor" stroke-width="1.5" fill="none"/></svg>
      <span class="XuJrye">Select calendar</span>
    </button></span></div>
    <ul popover id="calendar-list" class="aqdrmf-rymPhb pa1Qpd uC1A1c" role="listbox" tabindex="0" aria-label="List of calendars">
      <li role="option" aria-selected="true" tabindex="-1"><span aria-hidden="true">✓</span> Practice calendar</li>
    </ul>
  </div>
  <nav class="mgdU0e" aria-label="View navigation">
    <div class="tB5Jxf-xl07Ob-XxIAqe-OWXEXe-oYxtQd QFmm9e"><div><div class="VfPpkd-dgl2Hf-ppHlrf-sM5MNb">
      <button type="button" class="AeBiU-LgbsSe AeBiU-LgbsSe-OWXEXe-Bz112c-UbuQg ${pill} iaI6xb" aria-expanded="false" aria-controls="calendar-views" popovertarget="calendar-views">
        <span class="UTNHae"></span><span class="AeBiU-vQzf8d">Month</span>${caret}
      </button>
    </div></div>
    <ul class="aqdrmf-rymPhb O68mGe-hqgu2c" id="calendar-views" popover role="menu" tabindex="-1" aria-label="Views">
      <li role="menuitem" tabindex="-1" data-display="month">Month</li>
      <li role="menuitem" tabindex="-1" data-display="schedule">Schedule</li>
    </ul></div>
  </nav>
</div>`

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site"
export function calendarWidget({search,query,agenda,editor,flash,exercise,home,today,dates,session,readOnly}: Workspace) {
  const weekdays = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"]
  const heading = weekdays.map((day,i) => `<div class="w6FdBf ChfiMc${i === 1 ? " UIuf6e" : ""}" role="columnheader" aria-label="${day}">
      <span class="XuJrye">${day}</span><span class="EeuFAf" aria-hidden="true">${day.slice(0,3)}</span></div>`).join("")
  return `<c-wiz><div class="ymR7fe">
    <header class="XO0AXd"><div class="oQzrCd">
      <div class="tzd7ee ZO1Jif">${dateNav}</div>
      <div class="calendar-search">${search}${editor ? '<a class="create-event" href="#event-editor">Create</a>' : ""}</div>
      ${views}
    </div></header>
    <main class="qYTtoc" id="YPCqFe">${flash}${query}
      <div class="Kr9IMe" hidden>
        <div class="gXroOc LVrkuc"><div class="RAaXne Q8A2l" role="grid">
          <div class="wuX2hf" role="row"><div class="l4SGD" role="presentation" hidden></div>${heading}</div>
          <div class="kbf0gd" role="presentation"></div>
        </div></div>
      </div>
      <p class="calendar-hidden" hidden>Practice calendar hidden. Use Select calendar to show events.</p>
      ${agenda}
    </main>
    <footer class="RWN8Nc">
      <div class="d7sTbf"><div class="qBEX"><span>Practice calendar${readOnly ? " · Read-only research" : ""}</span></div>
        <div class="xJa3ge"><span class="MhsGvc">Events shown in local time</span></div>${exercise}</div>
      <nav id="sidebar" aria-label="Workspace">
        <div data-testid="sidebar-home">${home}</div><div data-testid="sidebar-today">${today}</div>${session}
      </nav>
      <div class="NsFz3b"><h1>Google Calendar</h1></div>
    </footer>
    <div class="calendar-editor">${editor}${dates}</div>
  </div></c-wiz>`
}
