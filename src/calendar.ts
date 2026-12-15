import { icon } from "./ui.ts"
import { graphic } from "./search.ts"

type Workspace = { query: string, agenda: string, canAdd: boolean }
const logo = "data:image/svg+xml;base64," + Buffer.from(graphic("gcal-brand")).toString("base64")
const symbol = (name:string) => `<span class="XjoK4b pYTkkf-Bz112c-UHGRz"></span><span class="UTNHae"></span>
  <span class="pYTkkf-Bz112c-kBDsod-Rtc0Jf"><span class="notranslate VfPpkd-kBDsod">${graphic("gcal-" + name)}</span></span>`
const small = "pYTkkf-Bz112c-LgbsSe pYTkkf-Bz112c-LgbsSe-OWXEXe-SfQLQb-suEOdc"
const pill = "AeBiU-LgbsSe-OWXEXe-dgl2Hf AeBiU-kSE8rc-FoKg4d-sLO9V-YoZ4jf"

const shift = (label:string,direction:number) => `<span>
  <button type="button" class="${small} X2i7Ne" aria-label="${label}" data-shift="${direction}" title="${label}">
    ${symbol(direction === -1 ? "previous" : "next")}<span class="XuJrye">${label}</span>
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
    <button class="nUt0vb BXgjid" type="button" aria-describedby="picker-hint" aria-haspopup="menu" aria-expanded="false" aria-controls="month-picker" popovertarget="month-picker">
      <span class="UTNHae"></span><span class="XjoK4b SIr0ye" aria-hidden="true"></span>
      <div class="x5FT4e kkUTBb"><span class="XuJrye" id="picker-hint" aria-hidden="true">Go to month</span><div class="wnocYb"><div class="gTMcsb"><div class="UyW9db">December 2026</div></div>${graphic("gcal-picker")}</div></div>
    </button>
    <div id="month-picker" popover><label>Go to month<input type="month" required min="0001-01" max="9999-12"></label>
      <button type="button">Go</button></div>
  </div></div></div></div>
</nav>`

const views = `<div class="tzd7ee">
  <span class="widget-tool"><button type="button" class="${small} hpi8hf OGQKlc" aria-label="Send feedback to Google" aria-haspopup="dialog" aria-controls="calendar-feedback">${symbol("feedback")}</button></span>
  <div class="tB5Jxf-xl07Ob-XxIAqe-OWXEXe-oYxtQd RTjpid"><div><span>
    <button type="button" class="${small}" aria-label="Select calendar" aria-controls="calendar-list" aria-expanded="false" popovertarget="calendar-list">
      ${symbol("select")}<span class="XuJrye">Select calendar</span>
    </button></span></div>
    <ul popover id="calendar-list" class="aqdrmf-rymPhb pa1Qpd uC1A1c" role="listbox" tabindex="0" aria-label="List of calendars">
      <li role="option" aria-selected="true" tabindex="-1"><span class="swatch" aria-hidden="true">${icon("check")}</span>Riley Park</li>
    </ul>
  </div>
  <span class="widget-tool"><button type="button" class="${small} hEdKs" aria-label="Print my calendar (shows preview in new window)">${symbol("print")}</button></span>
  <nav class="mgdU0e" aria-label="View navigation">
    <div class="tB5Jxf-xl07Ob-XxIAqe-OWXEXe-oYxtQd QFmm9e"><div><div class="VfPpkd-dgl2Hf-ppHlrf-sM5MNb">
      <button type="button" class="AeBiU-LgbsSe AeBiU-LgbsSe-OWXEXe-Bz112c-UbuQg ${pill} iaI6xb" aria-haspopup="menu" aria-expanded="false" aria-controls="calendar-views" popovertarget="calendar-views">
        <span class="XjoK4b AeBiU-UHGRz"></span><span class="UTNHae"></span><span class="AeBiU-RLmnJb"></span>
        <span class="AeBiU-kBDsod-Rtc0Jf AeBiU-kBDsod-Rtc0Jf-OWXEXe-M1Soyc"></span>
        <span class="AeBiU-vQzf8d">Month</span>
        <span class="AeBiU-kBDsod-Rtc0Jf AeBiU-kBDsod-Rtc0Jf-OWXEXe-UbuQg"><span class="notranslate VfPpkd-kBDsod">${graphic("gcal-caret")}</span></span>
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
export function calendarWidget({query,agenda,canAdd}: Workspace) {
  const add = canAdd ? `<button type="button" class="mUIrbf-LgbsSe mUIrbf-kSE8rc-FoKg4d-sLO9V-YoZ4jf F1uglc" aria-label="Add to Google Calendar (opens a new tab)">
    <span class="XjoK4b mUIrbf-UHGRz"></span><span class="UTNHae"></span><span class="mUIrbf-kBDsod-Rtc0Jf mUIrbf-kBDsod-Rtc0Jf-OWXEXe-M1Soyc"></span>
    <span class="mUIrbf-vQzf8d">Add to Google Calendar</span><span class="mUIrbf-kBDsod-Rtc0Jf mUIrbf-kBDsod-Rtc0Jf-OWXEXe-UbuQg"></span></button>` : ""
  const weekdays = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"]
  const heading = weekdays.map((day,i) => `<div class="w6FdBf ChfiMc${i === 1 ? " UIuf6e" : ""}" role="columnheader" aria-label="${day}">
      <span class="XuJrye">${day}</span><span class="EeuFAf" aria-hidden="true">${day.slice(0,3)}</span></div>`).join("")
  return `<c-wiz id="calendar-widget" data-testid="main-content"><div class="ymR7fe" id="mainContent" tabindex="-1">
    <div class="ErQSec-qNpTzb-MkD1Ye aMOxm" aria-live="polite" aria-atomic="true"><div class="XuJrye" id="calendar-announcement"></div></div>
    <header class="XO0AXd"><div class="oQzrCd">
      <div class="tzd7ee ZO1Jif">${dateNav}</div>
      ${views}
    </div></header>
    <main class="qYTtoc" id="YPCqFe">${query}
      <div class="Kr9IMe" hidden>
        <div class="gXroOc LVrkuc"><div class="RAaXne Q8A2l" role="grid">
          <div class="wuX2hf" role="row"><div class="l4SGD" role="presentation" hidden></div>${heading}</div>
          <div class="kbf0gd" role="presentation"></div>
        </div></div>
      </div>
      ${agenda}
    </main>
    <footer class="RWN8Nc">
      <div class="d7sTbf"><div class="qBEX"><span>Riley Park</span></div>
        <div class="xJa3ge"><span class="MhsGvc">Events shown in local time</span></div>${add}</div>
      <div class="NsFz3b"><img class="ERCTV" role="presentation" src="${logo}" alt="" width="60" height="24">Calendar</div>
      <a class="calendar-back" href="#mainContent">Back to calendar</a>
    </footer>
    <dialog id="calendar-feedback" aria-labelledby="feedback-title">
      <h2 id="feedback-title">Calendar feedback</h2><p>Local simulation. Nothing is sent to Google.</p>
      <label>What went wrong?<select><option>Dates</option><option>Events</option><option>Navigation</option></select></label>
      <button type="button">Close</button>
    </dialog>
  </div></c-wiz>`
}
