import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { taskFamilies, taskProjects, type Item } from "./catalog.ts"
import { graphic } from "./search.ts"
import { routes, rideToday } from "./workspace.ts"
import { icon, esc } from "./ui.ts"
import { grocery, retail, type Store } from "./stores.ts"

type Asset = {file:string,sha256:string}
const types = {svg:"image/svg+xml",jpg:"image/jpeg",png:"image/png"}
const base = new URL("../emulators/market/",import.meta.url)
const index = readFileSync(new URL("index.json",base))
const files = new Map([["/art/index.json",{body:index,type:"application/json"}]])
for (const item of JSON.parse(index.toString()) as Asset[]) {
  if (!/^[a-z]+-[0-9]+\.(svg|png|jpg)$/.test(item.file)) throw new Error("Invalid market asset.")
  const body = readFileSync(new URL(item.file,base))
  if (createHash("sha256").update(body).digest("hex") !== item.sha256) throw new Error("Market artwork has changed.")
  const type = item.file.split(".").at(-1) as keyof typeof types
  if (type === "svg" && /<(?:script|foreignObject|iframe|image|use|animate|style)|\shref=|\son\w+=|url\(/i.test(body.toString()))
    throw new Error("Expected a static graphic.")
  files.set("/art/" + item.file,{type:types[type],body})
}
export const marketAsset = (path:string) => files.get(path)

type Control = (action: string,label: string) => string
type Form = (action: string,label: string,fields?: string,style?: string) => string
const siteLogo = (id:string,body:string) => `<a href="#${id}-home" data-submit="${id}-home" data-story='spec/index.md, "Story: Find and select"' data-quint="search" data-action="search">${body}</a>`
const linkHome = (nav:string,id:string) => nav.replace("<form ",`<form id="${id}-home" `)

// spec/index.md, "Story: Find and select"
function serviceDirectory() {
  const search = (title:string) => `href="#tr-home" data-submit="tr-home" data-query="${esc(title)}" data-action="search" data-quint="search" data-story='spec/index.md, "Story: Find and select"'`
  const families = taskFamilies.map(({label},index) => {
    const active = index === 0
    return `<button type="button" class="${active ? "selected" : "unselected"} mui-13cj24" aria-pressed="${active}" aria-controls="task-services-${index} task-example-${index}">
      <div class="mui-7o2r7f">${graphic("task-glow")}${graphic("task-family-"+index)}</div>
      <label class="MuiTypography-root MuiTypography-label${active ? 1 : 2} categoryFamilyElementChild TRTypography-Root ${active ? "mui-1u1vimm" : "mui-19ig82x"}">${esc(label)}</label>
      <hr class="SmallLine ${active ? "mui-1gijoy8" : "mui-pv9qux"}"></button>`
  })
  const lists = taskFamilies.map(({label,links,intro,alt},index) => {
    const choices = links.map(title => `<div class="MuiGrid-root MuiGrid-direction-xs-row mui-ggseyr"><div class="mui-9n8416">
      <a class="MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedChoice MuiButton-sizeMedium MuiButton-containedSizeMedium MuiButton-colorChoice MuiButton-disableElevation TRButtonChoice-Root TRButton-Root mui-1wlbmj5" tabindex="0" ${search(title)}>${esc(title)}</a>
      </div></div>`)
    const hidden = index ? " hidden" : ""
    const buttons = `<div role="region" id="task-services-${index}" aria-label="${esc(label)}"${hidden} class="MuiGrid-root MuiGrid-container MuiGrid-direction-xs-row MuiGrid-spacing-md-3 MuiGrid-spacing-xs-2 mui-lcxevf" data-testid="category-button-row">${choices.join("")}</div>`
    const example = `<div id="task-example-${index}"${hidden} class="mui-1k0avvz"><div class="MuiContainer-root MuiContainer-maxWidthLg MuiContainer-disableGutters mui-uedlbd" data-testid="category-copy-and-photo-container">
        <section class="mui-oqs8pe"><div class="mui-1xougxi"><h6 class="MuiTypography-root MuiTypography-subtitle1 TRTypography-Root mui-d5tpsh">${esc(label)}</h6>
        <div class="MuiStack-root mui-1xhj18k">${icon("check")}<p class="MuiTypography-root MuiTypography-body1 TRTypography-Root mui-1hg3x5y">${esc(intro)}</p></div></div>
        <section class="mui-1galalz"><img alt="${esc(alt)}" src="/art/taskrabbit-${10+index}.jpg"></section></section>
      </div></div>`
    return {buttons,example}
  })
  const popular = taskProjects.map(([label,query,rate],index) => `<li class="MuiGrid-root MuiGrid-direction-xs-row MuiGrid-grid-lg-3 MuiGrid-grid-md-4 MuiGrid-grid-sm-6 MuiGrid-grid-xs-12 mui-owqlqu">
    <a class="mui-1e4lft6" ${search(query)}><div class="mui-1mf8085"><div class="mui-my12qz"><img alt="" src="/art/taskrabbit-${20+index}.jpg"></div>
    <div class="mui-kbpdf9"><p class="MuiTypography-root MuiTypography-subtitle4 TRTypography-Root mui-1gyudcn">${esc(label)}</p>
      <p class="MuiTypography-root MuiTypography-body3 TRTypography-Root mui-om7dj4">From $${rate}/hr</p></div></div></a></li>`)
  return `<div id="tr-services" tabindex="-1" class="MuiContainer-root MuiContainer-maxWidthLg mui-l1rzt7" data-story='spec/index.md, "Story: Find and select"'>
    <div class="mui-9n8416"><div class="MuiStack-root mui-1j8q7ww" data-testid="categories-icon-container">${families.join("")}</div></div>
    <hr class="MuiDivider-root MuiDivider-fullWidth mui-9bey03">${lists.map(list => list.buttons).join("")}</div>
    ${lists.map(list => list.example).join("")}
    <div class="MuiContainer-root MuiContainer-maxWidthLg mui-1xhhtv6" data-testid="popular-projects-section">
      <h2 class="MuiTypography-root MuiTypography-h2 TRTypography-Root mui-18ka8ct">Popular Projects</h2>
      <ul class="MuiGrid-root MuiGrid-container MuiGrid-direction-xs-row mui-1p5618s">${popular.join("")}</ul></div>`
}

function serviceHeader(brand:string,nav:string) {
  const browse = `<a class="header__navigation-link" href="#tr-services">Services</a><a class="header__navigation-link" href="#results">Find a Tasker</a>
    <a class="MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedSecondary MuiButton-sizeMedium MuiButton-containedSizeMedium MuiButton-colorSecondary MuiButton-disableElevation TRButtonSecondary-Root TRButton-Root mui-159a0b3" tabindex="0" href="#task-info" data-task-info="">Become a Tasker</a>`
  return `<header class="mui-1qazpq6"><div class="header__container">
    <div class="MuiStack-root mui-2ct2ru">${brand}</div>
    <div class="header__navigation-container u-hidden--sm u-hidden--md js-header-navigation--desktop">${browse}</div>
    <button type="button" aria-label="Menu" class="header__menu-toggle mui-4ys73a" aria-expanded="false" aria-controls="task-menu">${graphic("task-menu")}</button></div></header>
    <div id="task-menu" hidden>${browse}</div>
    <dialog aria-label="Become a Tasker" id="task-info"><h2>Become a Tasker</h2><p>Explore the local task categories and the rates for each service. Registration is unavailable in this simulation.</p>
    <button type="button">Close</button></dialog>
    <div class="task-actions">${linkHome(nav,"tr")}</div>`
}

export function taskMarket(nav:string,search:string,shortcuts:string,workspace = "") {
  const artwork = ["tl","tr","bl","br"].map((pos,i) => `<img class="tr-hero-b__art tr-hero-b__art--${pos}" alt="" src="/art/taskrabbit-${i+2}.png">`)
  const brand = siteLogo("tr",files.get("/art/taskrabbit-0.svg")!.body.toString())
  if (!workspace) return `<section class="mast task-market"><div class="task-nav"><h1>${brand}</h1>${linkHome(nav,"tr")}</div><div class="tr-compact">${search}</div></section>`
  return `<div id="__next"><div class="mui-14r34si task-market">${serviceHeader(brand,nav)}
    <main><div class="mui-z0wxjd mast">
    <section class="tr-hero-b" aria-labelledby="tr-hero-b-title">
      <div class="tr-hero-b__clip">${artwork.join("")}</div>
      <h1 class="tr-hero-b__title" id="tr-hero-b-title">Bring the holiday magic with a little help at home.</h1>
      <div id="tr-hero-b-search-slot" class="tr-hero-b__search">${search}</div>
      <div class="tr-hero-b__tasks"><p class="tr-hero-b__label" id="tr-hero-b-label">Popular holiday tasks</p>${shortcuts}</div>
    </section>${serviceDirectory()}</div>${workspace}</main></div></div>`
}

const browse = (query:string) => `href="#ic-browse" data-submit="ic-browse" data-story='spec/index.md, "Story: Find and select"' data-quint="search" data-action="search" data-query="${esc(query)}"`

function shelf(heading:string,rows:Store[]) {
  const cells = rows.map(({logo,name,eta}) => `<li><div class="e-10ij9pf"><div class="e-eimyo4">
    <a class="e-175lbhj" ${browse(name)} aria-label="${esc(name)}"><div class="e-lgj0h8">
      <span class="e-1bfx0ml"><div class="e-79elbk"><div class="e-awcqdm"><img class="e-5qdmem" alt="${esc(name)} logo" src="/art/store-${logo}" width="54" height="54"></div></div></span>
      <div class="e-uwjwui">${esc(name)}</div><div class="e-b0h4as"><span class="e-1nts3ol">${esc(eta)}</span></div>
    </div></a>
  </div></div></li>`)
  return `<section class="e-3qzm71"><div class="e-ght9ek"><h2 class="e-1rpbitc">${heading}</h2></div>
    <ul class="e-14gbh1t">${cells.join("")}</ul></section>`
}

// spec/index.md, "Story: Find and select"
export function groceries(nav:string,search:string,landing:boolean,cart:string[],form:Form,showCart:boolean,query:string) {
  const logo = siteLogo("ic",'<img width="150" height="24" alt="Instacart home" class="e-1uj57i3" src="/art/instacart-0.svg">')
    .replace("<a ",'<a class="e-vsfbl8" aria-label="Instacart" ')
  const distinct = new Set(cart).size
  const tray = `<button type="button" class="e-13p1k1x" aria-label="View Cart. ${distinct} unique items in your cart" ${!cart.length ? "disabled" : showCart ? 'aria-controls="shopping-cart"' : 'data-submit="ic-home" data-story=\'spec/index.md, "Story: Find and select"\' data-quint="search" data-action="search"'}>${icon("cart")}${cart.length}</button>`
  const filters = ["All","Produce","Dairy","Bakery","Pantry"].map(text =>
    form("search",text,`<input type="hidden" name="q" value="${text === "All" ? "" : text}">`,"filter"))
  const departments = [["Home","home"],["Grocery","cart"],["Retail","grid"],["Offers","tag"],["Express","bolt"]] as const
  const links = departments.map(([name,symbol]) => {
    const term = name === "Home" ? "" : name
    const selected = term === query ? ' aria-current="page"' : ""
    return `<li><a class="e-33hfo3" ${browse(term)}${selected}>${icon(symbol)}${name}</a></li>`
  })
  const actions = form("search","Browse",'<input type="hidden" name="q" value="">')
    .replace(/<button[\s\S]*?<\/button>/,"").replace("<form ",'<form hidden id="ic-browse" ')
  const box = landing ? search : search.replace("e-1jachf5","e-k62h46").replace("e-l2608g","e-1x3aygd").replace("e-1xp4qxo","e-emhu3g")
  return `<div class="js-app mast ic-market" id="js-app"><div class="e-ervea7">
    <header class="e-xdho1a" id="commonHeader"><div class="e-1cut352"><div class="e-1ozi6nc ic-top">
      <span class="e-1e04bod"><button type="button" tabindex="0" class="e-1p81wkw" data-testid="hamburger-coachmark-button" aria-label="Main Menu" aria-controls="ic-navigation" aria-expanded="true">${icon("menu")}</button></span>
      ${logo}<div class="e-127oq34"><div class="e-pbxmm7">${box}</div></div>${tray}${linkHome(nav,"ic")}
    </div></div></header>
    ${actions}<div class="e-ngzgf3">
      <div class="e-1jc7t6s" id="ic-navigation"><nav class="e-15hicbc" aria-label="Shop"><ul class="e-17mrx6g">${links.join("")}</ul></nav></div>
      <div id="store-wrapper"><div class="e-zwxtvg"><div><div class="e-1fkpdcg">
        ${landing ? shelf("Your stores",grocery) + shelf("Beyond grocery",retail) + `<div class="e-1bacjr1"><div class="e-1jb18bj">
          <div><h1 class="e-gbgzrx" id="homepage-hero-heading">Order groceries for delivery or pickup today</h1></div>
          <img src="/art/grocery-0.jpg" alt="Avocados, grapes and fresh produce"></div></div>` : ""}
        <div class="ic-filters" aria-label="Departments">${filters.join("")}</div>
      </div></div></div></div>
    </div>
  </div></div>`
}


function rideMap() {
  return `<svg class="route-map" role="img" aria-label="Route to Penn Station" viewBox="0 0 576 576">
    <defs><pattern id="blocks" width="77" height="27" patternUnits="userSpaceOnUse" patternTransform="rotate(-27)">
    <rect width="77" height="27" fill="#fff"/><rect x="4" y="2" width="70" height="23" rx="3" fill="#eae7e1"/></pattern></defs>
    <rect width="576" height="576" fill="#a8d6eb"/>
    <path d="M0 276L190 576H0M0 0H576V192L512 230L536 284L523 334L576 456V576H317L0 29Z" fill="url(#blocks)"/>
    <path d="M326 0H421L478 99L393 142Z" fill="#b6dcb5"/>
    <path d="M26 128L258 576M173 0L471 576M456 0L576 233M152 343L576 126M280 562L576 412" stroke="#fff" stroke-width="9" fill="none"/>
    <path class="ride-line" d="M212 372L185 319L323 249L277 159L375 109" fill="none" stroke="#111" stroke-linejoin="round" stroke-width="5"/>
    <g font-family="Arial,sans-serif" fill="#51565a" font-size="13">
      <text x="77" y="71">HELL'S KITCHEN</text><text x="370" y="313">MIDTOWN</text><text x="335" y="492">NOMAD</text>
      <text x="114" y="478" transform="rotate(63 114 478)">Hudson River</text></g>
    <g font-family="Arial,sans-serif" font-size="17" text-anchor="middle">
      <g class="ride-stop"><circle cx="212" cy="372" r="11" stroke="#111" stroke-width="6" fill="white"/>
      <rect x="175" y="395" height="36" width="84" fill="white" rx="6"/><text x="217" y="418">Home</text></g>
      <g class="ride-stop"><rect x="366" y="100" width="18" height="18"/>
      <rect x="307" y="56" height="36" width="136" fill="white" rx="6"/><text x="375" y="79">Penn Station</text></g>
    </g>
  </svg>`
}

// spec/index.md, "Story: Find and select"
function rideHeader(nav:string) {
  const info = [
    ["Earn","The local ride service includes passenger trips. Driver earnings and onboarding are unavailable."],
    ["Travel","Set the date and time, choose an airport or local landmark, and check the route before you request a trip."],
    ["Hotels","Select Home, Lantern Observatory or Harbor Market as a pickup point. Hotel bookings are unavailable in this run."],
    ["Business","The passenger account uses local fares and receipts for this run. No corporate account is connected."],
    ["Uber Eats","For grocery orders, use the Instacart site in the same local run."],
    ["Help","Enter a pickup point and a destination. For a future pickup, choose a date and time. Select See prices and a destination, then review the ride."],
    ["Change city","New York City, US is the available city in this run. Your device location is never requested."],
    ["Explore ride options","UberX is the base fare. Comfort adds $4.50 and UberXL adds $9.50. Choose the ride type after selecting a destination."],
    ["About","This is a local ride simulation. All prices, bookings and messages stay on this machine."]
  ]
  const modal = (i:number) => `href="#ride-info-${i}" data-local-dialog="ride-info-${i}"`
  const links = ["Ride","Earn","Travel","Hotels","Business","Uber Eats"].map((name,index)=>
    `<li class="css-iJiqqk"><a class="css-MDldu" aria-label="${["Ride — Request a ride","      Earn ","Travel","Hotels on Uber","Business","Uber Eats"][index]}"
      ${index===0 ? 'href="#rv-pudo-select-pickup"' : modal(index-1)}>${name}</a></li>`)
  const sections = ["Request a ride","Reserve a ride","See prices","Explore ride options","Airport rides"].map((name,index)=>{
    const action = ['href="#rv-pudo-select-pickup"','href="#ride-date" data-open-date=""','href="#ride-prices"',modal(7),
      `href="#ride-search" data-airport="" data-story='spec/index.md, "Story: Find and select"' data-quint="search" data-action="search"`][index]
    return `<li class="css-kNNscN"><a ${action} class="css-hHgtjY" data-testid="sub-navigation-link"
      aria-label="${index ? name.toLowerCase() : name}">${name}</a></li>`
  })
  const logo = siteLogo("ride","Uber").replace("<a ",'<a class="css-bLZDAV" aria-label="Uber homepage" data-testid="wcb3-navigation-logo" ')
  return `<div class="ride-header"><nav class="css-zFBBL" role="navigation"><div class="css-jpTJNR"><div class="css-hWkSKL">
    ${logo}<ul class="css-ceakVg">${links.join("")}
      <li class="css-iJiqqk"><button type="button" class="css-MDldu" aria-label="About" aria-expanded="false" aria-haspopup="menu" popovertarget="ride-about">About<div class="css-cDENyl">${graphic("ride-about")}</div></button>
        <div popover id="ride-about" role="menu" aria-label="About"><a role="menuitem" ${modal(8)}>About Uber</a><a role="menuitem" ${modal(5)}>Help</a></div></li>
    </ul><ul class="css-eOLFUs">
      <li class="css-iJiqqk"><button type="button" class="css-MDldu" aria-label="EN - Change language" aria-expanded="false" aria-haspopup="menu" popovertarget="ride-language"><div class="css-hdjfHk">${graphic("ride-globe")}</div>EN</button>
        <div popover id="ride-language" role="menu" aria-label="Language"><button type="button" role="menuitemradio" aria-checked="true" popovertarget="ride-language" popovertargetaction="hide">English</button></div></li>
      <li class="css-iJiqqk"><a class="css-MDldu" aria-label="Help" ${modal(5)}>Help</a></li>
    </ul>
  </div></div></nav>${linkHome(nav,"ride")}</div>
  <div class="css-beegqO"><nav class="css-cavnMF" role="navigation"><div class="css-cbKgus">
    <ul class="css-dqHqAB"><li class="css-kYBTWw"><div class="css-jryyGq"><button type="button" class="css-hYoMTs" data-ride-toggle="" aria-expanded="true" aria-controls="ride-menu"><span class="css-hrQeEu">Ride</span></button></div></li></ul>
    <ul class="css-hGSPxe" id="ride-menu"><div class="css-ktrqKr">${sections.join("")}</div></ul>
  </div></nav></div>${info.map(([title,description],i)=>`<dialog id="ride-info-${i}" aria-label="${title}"><h2>${title}</h2><p>${description}</p>
    <button type="button" data-close-dialog="">${i===6?"New York City, US":"Close"}</button></dialog>`).join("")}`
}

// spec/index.md, "Story: Review and confirm"
function rideSchedule() {
  const date = "trip-form-date-picker-:R139hial4j4dh:"
  const time = "trip-form-time-picker-:R139hial4j4dh:"
  const binding = `data-story='spec/index.md, "Story: Review and confirm"' data-quint="review"`
  return `<div data-testid="dotcom-ui.data-time-picker-container.default" class="css-cvpIEi css-ebzWAP" id="ride-date" data-start="${rideToday}">
    <div class="css-cYTjpz"><label for="${date}"><p class="css-eOKgir">Date</p></label>
      <div class="css-Qbhli">
        <div class="css-cYTjpz"><div class="css-einzdw"><div class="css-cMcMrO">
          <input aria-label="Date" autocomplete="on" id="${date}" name="" placeholder="Today" type="text"
            data-testid="dotcom-ui.date-picker.input" class="css-htDago" ${binding}
            role="combobox" aria-controls="ride-days" aria-expanded="false" aria-haspopup="listbox" aria-describedby="uid1">
        </div></div></div>
        <p class="sr-only" id="uid1">Use YYYY-MM-DD or press the down arrow to choose a date. Escape closes the list.</p>
        <div class="css-fCLXtX">${graphic("ride-calendar")}</div>
        <div id="ride-days" role="listbox" aria-label="Pickup dates" hidden></div>
      </div>
    </div>
    <div class="css-cYTjpz"><label for="${time}"><p class="css-eOKgir">Time</p></label>
      <div class="css-Qbhli">
        <div data-testid="dotcom-ui.time-picker" class="css-gpyJyz"><div class="css-fwPCyr">
          <div class="css-hQrlmS"><div tabindex="0" class="css-edlaNT">
            <input aria-expanded="false" aria-haspopup="listbox" aria-label="Time" role="combobox" id="${time}" tabindex="-1"
              ${binding} aria-controls="ride-times" autocomplete="off" aria-describedby="ride-clock-help">
          </div><div class="css-bdIkIy" aria-hidden="true">Now</div></div>
          <div class="css-jYsWkC">${graphic("ride-down").replace("<svg ",'<svg title="open" ')}</div>
        </div></div>
        <div class="css-fCLXtX">${graphic("ride-clock")}</div>
        <p class="sr-only" id="ride-clock-help">Choose a pickup time or enter a 24-hour time in HH:mm format. All times are local to New York.</p>
        <div id="ride-times" role="listbox" aria-label="Pickup times" hidden></div>
      </div>
    </div>
  </div>`
}

// spec/index.md, "Story: Find and select"
function rideSuggestions(destinations:Item[],control:Control) {
  const choices = destinations.slice(0,2).map(({title,author}) => {
    const label = "Drop off at " + title
    const pick = control("search",label)
      .replace('<button type="submit"',() => `<button type="button" data-ride-place="${esc(title)}" aria-label="${esc(label)}" aria-controls="rv-pudo-select-drop0" aria-pressed="false"`)
      .replace(">" + esc(label) + "</button>",() => `>${icon("pin")}<span>${esc(title)}</span><small>${esc(author)}</small></button>`)
    return `<li class="css-elXnqf"><div class="css-dtsAvJ">${pick}</div></li>`
  })
  return `<div class="ride-places">
    <div class="css-fWWTaa">
      <h2 class="css-iNiNAL" id="ride-suggestions">Destination suggestions</h2>
      <div class="css-jUdoY"><button type="button" aria-label="Clear dropoff location" aria-controls="rv-pudo-select-drop0" hidden>Clear</button></div>
    </div>
    <ul aria-labelledby="ride-suggestions">${choices.join("")}</ul>
  </div>`
}

// spec/index.md, "Story: Find and select"
export function rides(nav:string,search:string,landing:boolean,control:Control,destinations:Item[]) {
  const top = landing ? rideHeader(nav) : `<div class="ride-header"><h1>Uber</h1>${nav}</div>`
  const locate = graphic("ride-locate").replace("<svg ",'<svg data-home="" tabindex="0" ')
  const pickup = `<div class="css-bunVky" data-pickup=""><div>
    <label class="css-hGwzUd" for="rv-pudo-select-pickup"><p class="css-bCQvnA">Pickup location</p></label>
    <div><div data-testid="pudo-select-v2" class="css-gpyJyz">
      <div class="css-ShtPf"><div class="css-bDKbOd">${graphic("pickup")}</div><div class="css-fTxkwt">
        <div class="css-iHtoGj"><input id="rv-pudo-select-pickup" class="css-kTlBRW" role="combobox"
          aria-label="Pickup location needs to be filled in" aria-expanded="false" aria-haspopup="listbox"
          aria-autocomplete="list" aria-controls="ride-origins" data-testid="dotcom-ui.pickup-destination.input.pickup" tabindex="0"
          placeholder="Pickup location" autocomplete="off"><div class="css-fPCXf"></div></div>
        <div data-testid="dotcom-ui.pickup-destination.placeholder.pickup" class="css-haBitS">Pickup location</div>
      </div><div class="css-RvwPE"><div class="css-cmdxYm">${locate}</div></div></div>
    </div></div></div>
    <div id="ride-origins" data-suggestions="" role="listbox" aria-label="Pickup locations" hidden>
      ${routes.map((place,i) => `<div id="origin-${i}" role="option" aria-selected="false" data-search="${place}">${place}</div>`).join("")}
    </div><p class="pickup-error" role="alert" hidden>Choose a pickup location from the list.</p></div>`
  const see = control("search","See prices").replace('<button type="submit"','<a href="#ride-search" data-submit="ride-search" aria-label="See prices" class="css-grlaxc" data-testid="button"').replace("</button>","</a>")
  const destination = search.replace("<form ",'<form id="ride-search" ')
    .replace('<div class="css-ShtPf">',() => `<div class="css-ShtPf"><div class="css-bDKbOd">${graphic("dropoff")}</div>`)
    .replace(">Enter destination</label>",">Dropoff location</label>")
  const planner = `<section class="ride-planner">
    <div class="css-ivZeHe">
      <div class="css-bYqxpw"><div class="css-gjrQew">${graphic("ride-marker")}<div class="css-fxraOV">New York City, US</div>
        <button class="css-cSELXz" type="button" aria-label="Change city" data-local-dialog="ride-info-6">Change city</button></div></div>
      <div class="css-cYTjpz"><div class="css-PKJb"><div class="css-etjCRc"><div class="css-hPnljU">
        <h1 class="css-bIdYaZ" data-testid="heading.base">Request a ride</h1>
      </div></div></div><div class="css-PKJb"></div></div>
      <div class="css-cdsowV" data-testid="child-content-desktop"><div class="css-cInfKi"><div>
        <div data-testid="cro-map-hero.ride.form-and-cta-container" class="css-bgjXJM">
          <div class="css-eqICon">
            <div class="css-UtXZf ride-fields">${pickup}${destination}<div class="css-eyJExJ"></div></div>
            ${rideSchedule()}
          </div>
          <span role="status" class="css-hfZbnK"></span>
          <p class="schedule-error" role="alert" hidden></p>
          ${rideSuggestions(destinations,control)}
          <div data-testid="content-group-dynamic" class="css-cYTjpz"><div class="css-PKJb">
            <div data-testid="cta-group-container" class="css-MloVC" id="ride-prices">${see}</div>
          </div></div>
        </div>
      </div></div></div>
    </div>${rideMap()}</section>`
  return `<section class="mast ride-mast">${top}${landing ? planner : `<div class="route-search">${search}</div>`}</section>`
}
