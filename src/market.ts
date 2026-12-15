import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { assemblyTasks, taskFamilies, taskProjects, type Item } from "./catalog.ts"
import { graphic } from "./search.ts"
import { routes, rideToday } from "./workspace.ts"
import { icon, esc } from "./ui.ts"
import { grocery, produceShelves, retail, stores, type Store } from "./stores.ts"

type Asset = {file:string,sha256:string,product?:string,listing?:string,size?:number}
const products = new Map<string,{file:string,size:number}>()
const listings = new Map<string,{file:string,size:number}>()
const types = {svg:"image/svg+xml",jpg:"image/jpeg",png:"image/png",webp:"image/webp"}
const base = new URL("../emulators/market/",import.meta.url)
const index = readFileSync(new URL("index.json",base))
const files = new Map([["/art/index.json",{body:index,type:"application/json"}]])
for (const item of JSON.parse(index.toString()) as Asset[]) {
  if (!/^[a-z]+-[0-9]+\.(svg|png|jpg|webp)$/.test(item.file)) throw new Error("Invalid market asset.")
  const body = readFileSync(new URL(item.file,base))
  if (createHash("sha256").update(body).digest("hex") !== item.sha256) throw new Error("Market artwork has changed.")
  const type = item.file.split(".").at(-1) as keyof typeof types
  if (type === "svg" && /<(?:script|foreignObject|iframe|image|use|animate|style)|\shref=|\son\w+=|url\(/i.test(body.toString()))
    throw new Error("Expected a static graphic.")
  const key = item.product ?? item.listing
  if (key) {
    const photos = item.listing ? listings : products
    if (type !== "jpg" || !item.size || photos.has(key) || (item.product && item.listing)) throw new Error("Invalid grocery photograph.")
    photos.set(key,{file:item.file,size:item.size})
  }
  files.set("/art/" + item.file,{type:types[type],body})
}
for (const sheet of ["ride-navigation","ride-planner"]) {
  const body = readFileSync(new URL(sheet+".css",base))
  files.set("/art/"+sheet+".css",{body,type:"text/css"})
}
export const marketAsset = (path:string) => files.get(path)

// spec/index.md, "Story: Find and select"
export function groceryImage(item: Item, detail: boolean) {
  const image = (detail ? undefined : listings.get(item.id)) ?? products.get(item.id)
  if (!image) return ""
  return `<img class="art"${detail ? "" : ' data-testid="item-card-image"'} src="/art/${image.file}" alt="${esc(item.title)}" width="${image.size}" height="${image.size}">`
}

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
  const quick = [
    ["General Mounting"],["TV Mounting"],["Furniture Assembly","Furniture assembly"],["IKEA Furniture Assembly","IKEA Assembly"],
    ["Help Moving"],["House Cleaning","Home cleaning"],["Yardwork","Yard Work"],
    ["Furniture Removal","Trash & Furniture Removal"],["Lawn Care"],["Hang Pictures","Hang Art, Mirror & Decor"],
    ["In Home Furniture Movers","Rearrange Furniture"],["Shelf Mounting","Install Shelves, Rods & Hooks"],
    ["Light Installation","Outdoor Light Installation"],["Plumbing","Plumbing Help"]
  ].map(([label,query = label]) => `<div class="MuiGrid-root MuiGrid-direction-xs-row mui-ggseyr"><div>
    <a class="MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedChoice MuiButton-sizeMedium MuiButton-containedSizeMedium MuiButton-colorChoice MuiButton-disableElevation TRButtonChoice-Root TRButton-Root mui-ywnqps" tabindex="0" ${search(query)}>${esc(label)}</a></div></div>`)
  const popular = taskProjects.map(([label,query,rate],index) => `<li class="MuiGrid-root MuiGrid-direction-xs-row MuiGrid-grid-lg-3 MuiGrid-grid-md-4 MuiGrid-grid-sm-6 MuiGrid-grid-xs-12 mui-gw3aq2">
    <a class="mui-1e4lft6" ${search(query)}><div class="mui-1mf8085"><div class="mui-my12qz"><img alt="" src="/art/taskrabbit-${20+index}.jpg"></div>
    <div class="mui-kbpdf9"><p class="MuiTypography-root MuiTypography-subtitle4 TRTypography-Root mui-1gyudcn">${esc(label)}</p>
      <p class="MuiTypography-root MuiTypography-body3 TRTypography-Root mui-om7dj4">From $${rate}/hr</p></div></div></a></li>`)
  return `<div id="tr-services" tabindex="-1" class="MuiContainer-root MuiContainer-maxWidthLg mui-l1rzt7" data-story='spec/index.md, "Story: Find and select"'>
    <div class="mui-9n8416"><div class="MuiStack-root mui-1j8q7ww" data-testid="categories-icon-container" role="group" aria-label="Task categories" aria-describedby="category-instructions">${families.join("")}</div></div>
    <div class="mui-s67bxx sr-only" id="category-instructions">Use arrow keys to choose a category. Press Enter to show its services.</div>
    <hr class="MuiDivider-root MuiDivider-fullWidth mui-9bey03">${lists.map(list => list.buttons).join("")}</div>
    ${lists[0].example}<div class="mui-hbsnkx" id="task-examples" hidden>${lists.slice(1).map(list => list.example).join("")}</div>
    <div class="MuiContainer-root MuiContainer-disableGutters mui-13hl94x"><div class="task-steps">
      <div><h6>1. Choose a service</h6><p>Compare jobs and hourly rates.</p></div>
      <div><h6>2. Pick a time</h6><p>Set a start time and the hours you need.</p></div>
      <div><h6>3. Review the price</h6><p>Check the total before you confirm your booking.</p></div>
    </div></div>
    <div class="MuiContainer-root MuiContainer-maxWidthLg mui-1xhhtv6" data-testid="popular-projects-section">
      <h2 class="MuiTypography-root MuiTypography-h2 TRTypography-Root mui-18ka8ct">Popular Projects</h2>
      <ul class="MuiGrid-root MuiGrid-container MuiGrid-direction-xs-row mui-1p5618s">${popular.join("")}</ul></div>
    <div class="MuiContainer-root MuiContainer-maxWidthLg mui-1xhhtv6" data-testid="get-help-today-container">
      <h2 class="MuiTypography-root MuiTypography-h2 TRTypography-Root mui-1m4brjn">Get help Today</h2>
      <div class="MuiGrid-root MuiGrid-container MuiGrid-direction-xs-row MuiGrid-spacing-xs-3 mui-3ikm2v">${quick.join("")}</div>
      <div class="MuiBox-root mui-1llakhy"><a href="#tr-services" class="mui-v8f8s6">See All Services
        <svg class="mui-1isemmb TRIconBase-Root" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><g><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2"/></g></svg>
      </a></div>
    </div>`
}

function taskHelp() {
  return `<div class="mui-j873eh">
    <button type="button" tabindex="0" class="MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedPrimary MuiButton-sizeMedium MuiButton-containedSizeMedium MuiButton-colorPrimary MuiButton-disableElevation TRButtonPrimary-Root TRButton-Root mui-xaxodt"
      aria-haspopup="dialog" aria-controls="task-help" data-local-dialog="task-help">
      <svg class="mui-1vdo5pe TRIconBase-Root" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
        <g><g><path d="M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 4 3c-1 .4-1 1-1 2M12 16v2" stroke-width="2" fill="none" stroke="currentColor"/></g></g>
      </svg>Help</button>
    <dialog id="task-help" aria-labelledby="task-help-title">
      <h2 id="task-help-title">Help</h2>
      <details><summary>How do I find a Tasker?</summary><p>Search for a job, or browse services to compare available tasks and hourly rates.</p>
        <a href="#home-search-bar">Search tasks</a> <a href="#tr-services">Browse services</a></details>
      <details><summary>How do I review a booking?</summary><p>Choose a task, a time and the number of hours. Review booking shows the total before you confirm.</p></details>
      <details><summary>What happens when I confirm?</summary><p>A booking appears in your local activity. No Tasker is contacted and no payment is taken.</p></details>
      <button type="button" data-close-dialog="">Close</button>
    </dialog></div>`
}

function serviceHeader(brand:string,nav:string) {
  const browse = `<a class="header__navigation-link" href="#tr-services">Services</a><a class="header__navigation-link" href="#results">Find a Tasker</a>
    <a class="MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedSecondary MuiButton-sizeMedium MuiButton-containedSizeMedium MuiButton-colorSecondary MuiButton-disableElevation TRButtonSecondary-Root TRButton-Root mui-159a0b3" tabindex="0" href="#task-info" data-task-info="">Become a Tasker</a>`
  return `<header class="mui-1qazpq6"><div class="header__container">
    <div class="MuiStack-root mui-2ct2ru">${brand}</div>
    <div class="header__navigation-container u-hidden--sm u-hidden--md js-header-navigation--desktop">${browse}</div>
    <div class="task-actions">${linkHome(nav,"tr")}</div>
    <button type="button" aria-label="Menu" class="header__menu-toggle mui-4ys73a" aria-expanded="false" aria-controls="task-menu">${graphic("task-menu")}</button></div></header>
    <div class="mui-10mfc8x"><div id="task-menu" hidden>${browse}</div>
    <dialog aria-label="Become a Tasker" id="task-info"><h2>Become a Tasker</h2><p>Explore the local task categories and the rates for each service. Registration is unavailable in this simulation.</p>
    <button type="button">Close</button></dialog></div>`
}

export function taskMarket(nav:string,search:string,shortcuts:string,workspace = "") {
  const artwork = ["tl","tr","bl","br"].map((pos,i) => `<img class="tr-hero-b__art tr-hero-b__art--${pos}" alt="" src="/art/taskrabbit-${i+2}.png">`)
  const wordmark = files.get("/art/taskrabbit-0.svg")!.body.toString()
  const brand = siteLogo("tr",workspace ? ["mui-j73sw2","mui-4hk6rs","mui-1k5dv8"]
    .map(size => wordmark.replace("mui-1k5dv8",size)).join("") : wordmark)
  if (!workspace) return `<section class="mast task-market"><div class="task-nav"><h1>${brand}</h1>${linkHome(nav,"tr")}</div><div class="tr-compact">${search}</div></section>`
  const preload = [2,3,4,5].map(i => `<link rel="preload" href="/art/taskrabbit-${i}.png" as="image">`)
  return `${preload.join("")}<div id="__next"><div class="mui-14r34si task-market">${serviceHeader(brand,nav)}
    <main><div class="mui-z0wxjd mast">
    <span class="mui-15lammf"><a href="#home-search-bar">Skip to search</a></span>
    <div class="MuiContainer-root MuiContainer-maxWidthLg mui-1tnnhhm"><div class="MuiBox-root mui-f4q3jh">
      <a href="#tr-services">Skip to service categories</a>
    </div></div>
    <section class="tr-hero-b" aria-labelledby="tr-hero-b-title">
      <div class="tr-hero-b__clip">${artwork.join("")}</div>
      <h1 class="tr-hero-b__title" id="tr-hero-b-title">Bring the holiday magic with a little help at home.</h1>
      ${search}
      <div class="tr-hero-b__tasks"><p class="tr-hero-b__label" id="tr-hero-b-label">Popular holiday tasks</p>${shortcuts}</div>
    </section>
    <div class="MuiContainer-root MuiContainer-maxWidthLg MuiContainer-disableGutters mui-1tgksyl"><div class="MuiStack-root mui-xfp7vu">
      <h2 class="MuiTypography-root MuiTypography-h1 TRTypography-Root mui-nt17x">Book trusted help</h2>
      <p class="MuiTypography-root MuiTypography-h1 TRTypography-Root mui-nt17x">for ${new Set(taskFamilies.flatMap(({links}) => links)).size} home services</p>
    </div></div>${serviceDirectory()}</div>${taskHelp()}${workspace}</main></div></div>`
}

const browse = (query:string) => `href="#ic-browse" data-submit="ic-browse" data-story='spec/index.md, "Story: Find and select"' data-quint="search" data-action="search" data-query="${esc(query)}"`

// spec/index.md, "Story: Find and select"
const retailerList = [
  ["Lincoln Market","Brooklyn","0.3","8:45am","","offers acceptsEbt"],
  ["Wegmans","Brooklyn","1.4","9:45am","8:25am","acceptsEbt"],
  ["Costco","Manhattan","2.4","12:45pm","","acceptsEbt wholesale lowPrices"],
  ["Target","Manhattan","0.4","9:30am","","retail convenience"],
  ["Food Bazaar","Brooklyn","2.7","9:30am","","offers acceptsEbt priceParity"],
  ["The Food Emporium","Manhattan","0.3","9:00am","","convenience priceParity"],
  ["Brooklyn Fare","Brooklyn","0.6","9:00am","","priceParity"],
  ["Best Buy","Manhattan","1.0","9:30am","10:10am",""],
  ["Dollar Tree","Brooklyn","4.1","9:15am","","lowPrices convenience"],
  ["ALDI","Manhattan","1.4","10:45am","10:15am","acceptsEbt lowPrices"],
  ["Family Dollar","Brooklyn","7.7","9:30am","","lowPrices offers"],
  ["Michaels","Manhattan","2.6","9:45am","10:00am",""],
  ["PetSmart","Brooklyn","1.8","9:00am","","offers"],
  ["Sephora","Manhattan","2.0","10:30am","","priceParity"],
  ["Staples","Manhattan","1.2","9:10am","9:20am",""],
  ["The Home Depot","Brooklyn","3.1","9:00am","9:30am",""]
].map(([name,area,miles,delivery,pickup,labels]) => {
  const store = [...grocery,...retail].find(row => row.name === name)
  if (!store) throw new Error("Unknown retailer " + name)
  const tags = new Set(labels.split(" ").filter(Boolean))
  tags.add(grocery.includes(store) ? "grocery" : "retail")
  if (store.eta === "30 min" || store.eta === "35 min") tags.add("fastest")
  if (pickup) tags.add("pickup")
  return {name,area,miles,delivery,pickup,tags,logo:store.logo}
})
const storeFilters = [
  ["allStores","All"],["acceptsEbt","EBT"],["fastest","Fastest"],["offers","Offers"],["lowPrices","Low prices"],
  ["grocery","Grocery"],["alcohol","Alcohol"],["pickup","Pickup"],["priceParity","No markups"],["convenience","Convenience"],
  ["wholesale","Wholesale"],["retail","Retail"]
]

const deals = ["Costco","Food Bazaar","Target","Brooklyn Fare","ALDI","Lincoln Market","The Food Emporium","Sephora","Dollar Tree"]

// spec/index.md, "Story: Find and select"
function assemblyDirectory(path:string,run:string) {
  const cards = assemblyTasks.map(([title,service,description],i) => {
    const [intro,...rest] = description.split(". ")
    const id = "tr-details-" + service
    return `<li class="MuiGrid-root MuiGrid-direction-xs-row MuiGrid-grid-lg-3 MuiGrid-grid-md-3 MuiGrid-grid-sm-6 MuiGrid-grid-xl-3 MuiGrid-grid-xs-12 mui-ptqqgk"${title.endsWith("Disassembly") ? " data-disassembly" : ""}>
      <div class="MuiBox-root mui-uf6rms">
        <div class="MuiBox-root mui-1j21oc7"><img class="mui-1uboaha" src="/art/assembly-${i}.webp" alt="" width="242" height="161"></div>
        <div class="MuiBox-root mui-1ge9mdu">
          <div class="MuiStack-root mui-1821gv5"><h3 class="MuiTypography-root MuiTypography-subtitle4 TRTypography-Root mui-u4jtg9">${esc(title)}</h3>
            <p class="mui-1baout1"><span class="mui-bxlrth">${esc(intro)}. </span><span id="${id}" hidden>${esc(rest.join(". "))} </span><span>
              <a class="MuiButtonBase-root MuiButton-root MuiButton-text MuiButton-textPrimary MuiButton-sizeMedium MuiButton-textSizeMedium MuiButton-colorPrimary MuiButton-disableElevation TRTextButtonPrimary-Root TRButton-Root mui-jbyoa7" href="#${id}" tabindex="0" aria-label="See more ${esc(title)}" aria-controls="${id}" aria-expanded="false" data-description="${esc(title)}">See more</a>
            </span></p>
          </div>
          <div class="MuiBox-root mui-t7uv1d"><a class="MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedPrimary MuiButton-sizeMedium MuiButton-containedSizeMedium MuiButton-colorPrimary MuiButton-disableElevation TRButtonPrimary-Root TRButton-Root mui-13x42ic" aria-label="Book Now ${esc(title)}" tabindex="0" href="${path}book/${service}/details?run=${run}" data-story='spec/index.md, "Story: Find and select"' data-quint="selectItem" data-action="selectItem">Book Now</a></div>
        </div>
      </div>
    </li>`
  })
  return `<div class="MuiGrid-root MuiGrid-container MuiGrid-direction-xs-row mui-1vf5l8v"><div class="MuiGrid-root MuiGrid-direction-xs-row mui-15jsltm">
    <div class="MuiBox-root mui-148fasc" role="tablist" aria-label="All Furniture Assembly Services">
      <button type="button" class="MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedChoice MuiButton-sizeMedium MuiButton-containedSizeMedium MuiButton-colorChoice MuiButton-disableElevation trsb-active TRButtonChoice-Root TRButton-Root mui-1xi7p38" id="_R_hilmH1_-tab-all-services" role="tab" aria-controls="_R_hilmH1_-panel-all-services" aria-selected="true" tabindex="0"><span class="MuiTypography-root MuiTypography-subtitle4 TRTypography-Root mui-u4jtg9">All services</span></button>
      <button type="button" class="MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedChoice MuiButton-sizeMedium MuiButton-containedSizeMedium MuiButton-colorChoice MuiButton-disableElevation TRButtonChoice-Root TRButton-Root mui-1xi7p38" id="tr-assembly-only" role="tab" aria-controls="_R_hilmH1_-panel-all-services" aria-selected="false" tabindex="-1"><span class="MuiTypography-root MuiTypography-subtitle4 TRTypography-Root mui-u4jtg9">Assembly</span></button>
    </div>
  </div></div>
  <div class="MuiBox-root mui-0" id="_R_hilmH1_-panel-all-services" role="tabpanel" tabindex="0" aria-labelledby="_R_hilmH1_-tab-all-services"><ul class="MuiGrid-root MuiGrid-container MuiGrid-direction-xs-row mui-u7q0r7">${cards.join("")}</ul></div>
  <button type="button" id="tr-expand" hidden aria-controls="_R_hilmH1_-panel-all-services" aria-expanded="false"><span></span>${icon("arrow")}</button>`
}

export function assemblyServices(nav:string,path:string,run:string,workspace:string) {
  const home = path + "search?q=&run=" + run
  const brand = siteLogo("tr",files.get("/art/taskrabbit-0.svg")!.body.toString())
  const binding = `data-story='spec/index.md, "Story: Find and select"' data-quint="search" data-action="search"`
  const services = `href="${esc(home)}#tr-services" ${binding}`
  const header = serviceHeader(brand,nav).replaceAll('href="#tr-services"',services)
    .replace('class="header__navigation-link"','class="header__navigation-link header__navigation-active"')
  return `<div id="__next"><div class="mui-14r34si task-market tr-assembly">${header}
    <main>
      <section class="tr-assembly-hero MuiBox-root mui-1p20ayf" data-testid="hero" aria-labelledby="assembly-title" data-story='spec/index.md, "Story: Find and select"'>
        <div class="MuiStack-root mui-12ah5ds"><div class="MuiGrid-root MuiGrid-container MuiGrid-direction-xs-row mui-psbvhc"><div class="MuiGrid-root MuiGrid-direction-xs-row MuiGrid-grid-md-8 MuiGrid-grid-xs-12 mui-1y8z7bz"><div class="MuiStack-root mui-1ufor5v">
          <div class="MuiBox-root mui-15mgaj8"><a href="#_R_hilm_">Browse ${assemblyTasks.length} services</a></div>
          <h1 class="MuiTypography-root MuiTypography-h1Trailblazer TRTypography-Root mui-1en9s86" id="assembly-title">Furniture Assembly Services</h1>
          <p class="MuiTypography-root MuiTypography-body1 TRTypography-Root mui-8au7m4">Find a Tasker to assemble a desk for your home office, bookcases for the living room or a new bed for your bedroom.</p>
          <a class="MuiButtonBase-root MuiButton-root MuiButton-contained MuiButton-containedPrimary MuiButton-sizeMedium MuiButton-containedSizeMedium MuiButton-colorPrimary MuiButton-disableElevation TRButtonPrimary-Root TRButton-Root mui-13x42ic" href="#results" tabindex="0">Book Now</a>
        </div></div></div></div>
      </section>
      <section class="tr-breadcrumbs"><div class="MuiStack-root mui-13oanzh"><div class="MuiGrid-root MuiGrid-container MuiGrid-direction-xs-row mui-1vf5l8v"><div class="MuiGrid-root MuiGrid-direction-xs-row MuiGrid-grid-lg-12 MuiGrid-grid-md-12 MuiGrid-grid-sm-12 MuiGrid-grid-xl-12 MuiGrid-grid-xs-12 mui-19g8rkl">
        <nav class="MuiTypography-root MuiTypography-body1 MuiBreadcrumbs-root TRBreadcrumbs-Root mui-hentuc" aria-label="breadcrumb"><ol class="MuiBreadcrumbs-ol mui-51eq8m">
          <li class="MuiBreadcrumbs-li"><a class="mui-40gvcv" href="${esc(home)}" ${binding}>Home</a></li>
          <li class="MuiBreadcrumbs-separator mui-1nd5pgh" aria-hidden="true">&gt;</li>
          <li class="MuiBreadcrumbs-li"><a class="mui-40gvcv" ${services}>Services</a></li>
          <li class="MuiBreadcrumbs-separator mui-1nd5pgh" aria-hidden="true">&gt;</li>
          <li class="MuiBreadcrumbs-li" aria-current="page"><span class="MuiTypography-root MuiTypography-subtitle4 TRTypography-Root mui-u4jtg9">Furniture Assembly Services</span></li>
        </ol></nav>
      </div></div></div></section>
      <section class="MuiBox-root mui-0" aria-labelledby="_R_hilm_">
        <div class="MuiStack-root mui-1n6fpjr"><div class="MuiGrid-root MuiGrid-container MuiGrid-direction-xs-row mui-1vf5l8v"><div class="MuiGrid-root MuiGrid-direction-xs-row mui-15jsltm"><div class="MuiStack-root mui-pxv1c1">
          <h2 class="MuiTypography-root MuiTypography-h2 TRTypography-Root mui-arqsxn" id="_R_hilm_">All Furniture Assembly Services</h2>
          <p class="MuiTypography-root MuiTypography-body1 TRTypography-Root mui-1i0jprb">Select a service to see the Tasker’s rate and choose a time.</p>
        </div></div></div>
        ${assemblyDirectory(path,run)}
        ${workspace}
        </div>
      </section>
    </main></div></div>`
}

function retailerCarousel() {
  const rank = (name:string) => deals.includes(name) ? deals.indexOf(name) : deals.length
  const rows = [...retailerList].sort((a,b) => rank(a.name) - rank(b.name))
  const cells = rows.map(({name,logo,delivery,tags}) => `<li><div class="e-32zw88"><div class="e-eimyo4">
    <a class="e-3k432h" ${browse(name)}${name === "Food Bazaar" ? ' data-offer="$15 OFF"' : ""} aria-label="${esc(name)} ${tags.has("priceParity") ? "No markups" : "By " + delivery}"><div class="e-lgj0h8">
      <span class="e-1bfx0ml"><div class="e-79elbk"><div class="e-1rfmvwy"><img class="e-1lsyqb" alt="${esc(name)} logo" src="/art/store-${logo}" width="72" height="72"></div></div></span>
      <div class="e-1hls9th">${esc(name)}</div><div class="e-0">${tags.has("priceParity") ? '<span class="e-1h7yb6a">No markups</span>' : `<span class="e-r6txyj"><span class="e-8uhtka">By ${delivery}</span></span>`}</div>
    </div></a></div></div></li>`)
  return `<div class="e-1wgg2mm"><div class="e-idhp7a" role="region" aria-label="Retailer list carousel">
    <div class="e-13bt4e1"><h2>Stores to help you save</h2><div class="e-0">
      <button class="e-1eew9ed" type="submit" aria-label="Previous Retailers" data-testid="ArrayLeftIcon" disabled><span class="e-11m2nhp">${icon("back")}</span></button>
      <button class="e-1jsw3vr" type="submit" aria-label="Next Retailers" data-testid="ArrayRightIcon" tabindex="0"><span class="e-11m2nhp">${icon("arrow")}</span></button>
    </div></div>
    <div class="e-a7w2kj"><ul class="e-1h5i4fc">${cells.join("")}</ul></div>
    <div class="e-1sqa0j8">Offers subject to terms and eligibility</div>
  </div></div>`
}

function nearbyRetailers() {
  const [first] = retailerList
  const choices = storeFilters.map(([filter,label],i) => `<li aria-label="filter ${i+1} of ${storeFilters.length}"><span class="e-l5xv05"><button class="${i ? "e-b37gpi" : "e-3233ta"}" type="button"${i ? "" : ' aria-current="true"'} data-testid="list-filter-button-${filter}" tabindex="0"><span class="e-1ap2cpu">${label}</span></button></span></li>`)
  const rows = retailerList.map(({name,area,tags,logo,miles,delivery,pickup},i) => {
    const tile = name === "Wegmans" ? "e-12d9h3v" : name === "Target" ? "e-1jp8nqr" : "e-awcqdm"
    const badges = [["offers","Weekly offers"],["acceptsEbt","EBT"],["wholesale","Bulk pricing"],["priceParity","No markups"],["lowPrices","Low prices"]]
      .filter(([tag]) => tags.has(tag)).map(([tag,label]) => `<li class="e-ae793c"><span class="${tag === "offers" ? "e-kcnfwn" : "e-1hp88p1"}">${label}</span></li>`)
    const info = (text:string,pick:boolean) => `<div class="e-1h89m0a"><div class="e-1h89m0a"><span class="e-17k52t4">${icon(pick ? "cart" : "bolt").replace('class="icon"','class="e-1sq1lu3"')}<div class="${pick ? "e-1jackfk" : "e-1vmwvkd"}">${text}</div></span></div><span class="e-1i346hk">${miles} mi</span></div>`
    return `<li data-area="${area}" data-filters="${[...tags].join(" ")}"${i < 12 ? "" : " hidden"}><div class="e-1g9cohs"><div class="e-1r0n9rd">
      <a class="e-ru2u89" ${browse(name)}><div class="e-1lpw447"><div class="e-79elbk"><div class="${tile}"><img class="e-5qdmem" alt="${esc(name)} logo" src="/art/store-${logo}" width="54" height="54"></div></div></div>
        <div class="e-1kni02g"><div><span class="e-1legwu9">${esc(name)}</span></div>
        ${info("Delivery by " + delivery,false)}${pickup ? info("Pickup ready by " + pickup,true) : ""}
        ${badges.length ? `<ul class="e-wt46x3">${badges.join("")}</ul>` : ""}</div>
      </a></div></div></li>`
  })
  return `<div class="e-1bxjgk2" id="ic-retailers"><div class="e-1jqfhxt">
    <h2 class="e-1l4zrf6">All stores in <span class="e-1fazlne" role="button" aria-haspopup="dialog" tabindex="0" aria-controls="ic-area">NYC</span></h2>
    <div class="e-1gtreah"><section class="e-1jke4yk" aria-label="Retailer filters"><span class="sr-only">Filter stores</span><ul class="e-ulr121">${choices.join("")}</ul></section></div>
    <div class="e-nrnnfn"><ul class="e-2p72iv" id="ic-store-list">${rows.join("")}</ul>
      <button class="e-hvcrjm" type="button" tabindex="0" aria-expanded="false" aria-controls="ic-store-list">Show all</button>
      <a class="ic-nearby-store" ${browse(first.name)} aria-labelledby="ic-nearby-name" aria-describedby="ic-nearby-delivery">
        <div><h2 id="ic-nearby-name">Groceries from ${esc(first.name)}</h2><span id="ic-nearby-delivery">Delivery by ${first.delivery} · ${first.miles} mi</span></div>
        <img src="/art/grocery-1.png" width="100" height="100" alt="">
      </a>
    </div><p role="status" class="sr-only"></p>
    <dialog closedby="any" id="ic-area" aria-labelledby="ic-area-heading"><div><button type="button" aria-label="Close location" value="cancel">${icon("close")}</button>
      <h2 id="ic-area-heading">Choose your location</h2>${["NYC","Brooklyn","Manhattan"].map(area => `<button type="button" value="${area}">${area}</button>`).join("")}
    </div></dialog>
  </div></div>`
}

const skipLink = (target:string) => `<a id="skip_navigation_link" href="#${target}" aria-label="Skip Navigation">Skip Navigation</a>`

const groceryLogo = (style:string) => siteLogo("ic",`<img width="150" height="24" alt="Instacart home" class="${style}" src="/art/instacart-0.svg">`)

function groceryFooter() {
  const links = ["Produce","Dairy","Bakery","Pantry"].map(name => `<li class="e-11wclh1"><a ${browse(name)}>${name}</a></li>`)
  return `<footer><div><div class="e-jfggi0"><div class="e-1bg0zd2"><div class="e-1olo608"><div class="e-g3vxz6"><div><div class="e-m442z6">
    <h2 class="e-jh1ewx" id="ic-top-departments">Top departments</h2>
    <div id="aria-Topdepartments" class="e-1rf06g9"><ul class="e-6b3e9e" aria-labelledby="ic-top-departments">${links.join("")}</ul></div>
  </div><hr class="e-1bbnrwx"></div></div></div></div></div></div></footer>`
}

// spec/index.md, "Story: Find and select"
export function groceryDirectory(search:string,alert:string,shop:string) {
  const open = (style:string,id:string) => `<button class="${style}" aria-label="Open main menu" data-testid="${id}" aria-controls="ic-drawer" aria-expanded="false">${icon("menu")}</button>`
  const menu = ["Grocery","Retail","Offers","Express",...retailerList.map(store => store.name)].map(name =>
    `<li class="e-1c2ffv"><a class="e-ytumd6" ${browse(name)}><div class="e-6gq4e8">${esc(name)}</div></a></li>`)
  const preload = ["instacart-0.svg","grocery-1.png",...deals.slice(0,3).map(name => "store-" + (retailerList.find(row => row.name === name)?.logo ?? ""))]
    .map(file => `<link rel="preload" as="image" href="/art/${file}">`)
  return `<div id="react-root">${preload.join("")}<header class="e-nwkped">
    <div class="e-11qtavt">${skipLink("main-content")}<dialog closedby="any" class="e-1txeit4" role="dialog" aria-label="Main menu" id="ic-drawer"><div class="e-l4tmde"><button class="e-15fokgg" aria-label="Close main menu" data-testid="close-button">${icon("close")}</button></div><ul>${menu.join("")}</ul></dialog></div>
    <div class="e-1vx2uvz"><nav class="e-28p837">
      ${open("e-lq1nu5","menu-button")}<div class="e-1505q65">${groceryLogo("e-fr1yqu")}</div>
      <div class="e-hpnlv5">${open("e-1cqjyen","hamburger-button")}
        <div class="e-v0y5ct">${groceryLogo("e-1uj57i3")}</div><div class="e-1ljb8t7"><div class="e-pbxmm7">${search}</div></div></div>
      <div class="e-5ax1kt"><a href="#js-app">Your stores</a><a ${browse("Grocery")}>Shop grocery</a></div>
    </nav></div>
  </header><main class="e-i67yg1" id="main-content" tabindex="-1">${alert}
    <div class="e-1bacjr1" data-testid="AffordabilityHero"><div class="e-1jb18bj">
      <div class="e-151f91z"><div class="e-1bc48x9"><h1 class="e-gbgzrx" id="homepage-hero-heading">Order groceries for delivery or pickup today</h1>
        <div class="e-0"><button class="e-gioimx" type="submit" tabindex="0" aria-controls="ic-retailers"><span class="e-192njgr">Explore store offers</span></button>
          <a class="e-1wbpkny" href="#ic-retailers" tabindex="0"><span class="e-1auaskw">See delivery and pickup times at nearby stores.</span></a></div>
      </div></div>
      <div class="e-ycb71i" id="homepage-hero-image"><img class="e-798uwr" src="/art/grocery-1.png" width="640" height="182" alt="Fresh produce and groceries"></div>
    </div></div>
    ${retailerCarousel()}${nearbyRetailers()}<div class="ic-shop">${shop}</div>
  </main>${groceryFooter()}</div>`
}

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
export function retailerResults(matches:Item[],card:(item:Item)=>string) {
  if (matches.length < 2 || !matches.every(item => produceShelves.some(group => group.ids.includes(item.id)))) return ""
  const products = new Map(matches.map(item => [item.id,item]))
  const shelves = produceShelves.flatMap(({name,miles,pickup,ids}) => {
    const items = ids.flatMap(id => products.get(id) ?? [])
    if (!items.length) return []
    const store = stores.find(retailer => retailer.name === name)!
    return [{store,miles,pickup,items}]
  })
  const rows = shelves.map(({store,miles,pickup,items},index) => {
    const suffix = index ? "-" + index : ""
    const name = esc(store.name)
    const title = "ic-store-name" + suffix
    const list = "results" + suffix
    const move = (forward:boolean) => `<button type="button" data-step="${forward ? "next" : "previous"}" class="ic-scroll" aria-controls="${list}" aria-label="${forward ? "Next" : "Previous"} items from ${name}" hidden>${icon("back")}</button>`
    return `<li class="e-1tlstb6" data-testid="CrossRetailerResultRowWrapper"><div>
      <section class="ic-shelf e-1i6nu8e" aria-labelledby="${title}">
        <div class="e-x1t943"><div class="e-1spvmwz"><div class="e-17rqx3h"><div class="e-1obf64m" role="group" aria-label="retailer">
          <div class="e-14xq4d3"><div class="e-79elbk"><div class="e-12d9h3v"><img class="e-5qdmem" width="54" height="54" src="/art/store-${esc(store.logo)}" alt="${name} logo"></div></div>
            <div class="e-1n3gdp8"><div class="e-1s9wuqp"><a class="e-1i3u7g0" ${browse(name)}><span role="heading" aria-level="2" class="e-1anr4ik" id="${title}">${name}</span></a></div>
              <div class="e-dz0ydl"><span class="e-17k52t4">${icon("bolt")}Delivery in ${esc(store.eta)}</span><span> · ${miles} mi</span></div>
              ${pickup ? `<div class="ic-pickup">${icon("cart")}Pickup available · ${miles} mi</div>` : ""}
              <div>${pickup ? "Groceries · Produce · Organic" : "Groceries · Wholesale"}</div>
              <span class="ic-count">${items.length} ${items.length === 1 ? "item" : "items"}</span>
            </div>
          </div>
        </div></div></div></div>
        <div class="e-79elbk ic-strip"><ul class="feed e-2asy9h" id="${list}" aria-labelledby="${title}">${items.map(card).join("")}</ul>
          ${move(false)}${move(true)}
        </div>
      </section>
    </div></li>`
  })
  return `<ul class="e-17mrx6g ic-multi">${rows.join("")}</ul>`
}

// spec/index.md, "Story: Find and select"
export function groceries(nav:string,search:string,landing:boolean,cart:string[],form:Form,showCart:boolean,query:string,page?:{item:boolean,content:string}) {
  const logo = groceryLogo(page ? "e-1e1s7w3" : landing ? "ic-store-logo" : "e-1uj57i3")
    .replace("<a ",page ? '<a class="e-vsfbl8" ' : '<a class="e-vsfbl8" aria-label="Instacart" ')
    .replace('alt="Instacart home"',page ? 'alt="Instacart logo"' : 'alt="Instacart home"')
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
  const clear = `<div class="e-ugwvw9"><button type="submit" tabindex="0" class="e-pp9ca7" aria-label="Clear search bar"${query ? "" : " hidden"}>${icon("close")}</button></div>`
  const box = landing ? '<button type="button" class="ic-refocus" data-focus="search">Search products and stores</button>' : search.replace("e-1jachf5","e-k62h46").replace("e-l2608g",!page ? "e-1x3aygd" : page.item ? "e-nd11w1 e-1x3aygd" : "e-nd11w1")
    .replace("e-1xp4qxo",!page ? "e-emhu3g" : page.item ? "e-1fsb621 e-emhu3g" : "e-1fsb621")
    .replace(/<input [^>]*id="search-bar-input"[^>]*>/,field => field + clear)
  const notice = landing ? "" : `<div role="region" class="ic-notice e-18yzkxj" aria-label="Delivery notice"><p>${icon("clock")}Sample delivery windows from local stores. Nothing leaves this run.</p>
    <div class="e-hoe9xz"><button type="submit" tabindex="0" class="e-38w375" aria-label="Dismiss offer banner">${icon("close")}</button></div></div>`
  const workspace = linkHome(nav,"ic")
  const panel = `<div class="e-1fkpdcg">
    ${landing ? shelf("Your stores",grocery) + shelf("Beyond grocery",retail) : ""}
    <div class="ic-filters" aria-label="Departments">${filters.join("")}</div>
  </div>`
  const store = page?.item
    ? `<main class="workspace e-ol5huf">${page.content}</main><div class="e-zwxtvg"><div>${panel}</div></div>`
    : `<div class="e-zwxtvg${page ? " workspace ic-results" : ""}"><div>${panel}${page?.content ?? ""}</div></div>`
  return `<div class="js-app mast ic-market${landing ? "" : " ic-search"}${page ? " ic-store-page" : ""}" id="js-app"><div class="e-ervea7">
    <header class="e-xdho1a" id="commonHeader">${notice}<div class="${!page ? "e-1cut352" : page.item ? "e-17dcwbw e-1cut352" : "e-17dcwbw"}"><div class="e-1ozi6nc ic-top">${page ? skipLink("store-wrapper") : ""}
      <span class="e-1e04bod"><button type="button" tabindex="0" class="e-1p81wkw" data-testid="hamburger-coachmark-button" aria-label="Main Menu" aria-controls="store-menu-wrapper" aria-expanded="true">${icon("menu")}</button></span>
      ${logo}<div class="e-127oq34${page ? " e-3eirlz" : ""}"><div class="e-pbxmm7">${box}</div></div>${landing ? tray + workspace : workspace + tray}
    </div></div></header>
    ${actions}<div class="e-ngzgf3">
      <div class="e-1jc7t6s${page ? " e-itsd34" : ""}" id="store-menu-wrapper"><nav class="e-15hicbc" aria-label="Shop"><ul class="e-17mrx6g">${links.join("")}</ul></nav></div>
      <div class="e-39v46f" id="store-wrapper"${page ? ' tabindex="-1"' : ""}${page && !page.item ? ' role="main"' : ""}>${store}</div>
    </div>
  </div></div>`
}


function rideMap() {
  const zoom = (direction:"in"|"out") => `<button class="${direction === "in" ? "css-jjcffN" : "css-jHXGgd"}" name="maps-sdk-map-controls-zoom-${direction}" type="button" aria-label="Zoom ${direction}" aria-controls="deckgl-wrapper">
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><title>Zoom ${direction}</title>
      <path d="M2 9H16${direction === "in" ? "M9 2V16" : ""}" stroke="currentColor" stroke-width="2"/></svg></button>`
  return `<div class="css-ekWnRJ"><div class="css-PKJb"><div class="css-eENBEE"><div class="css-kpjDOI">
    <div class="css-gISFFS" role="region" aria-label="Map"><div class="css-wZxNE">
    <div id="deckgl-wrapper" tabindex="0" role="group" aria-label="Route map" aria-describedby="route-map-keys">
    <span class="sr-only" id="route-map-keys">Drag or use the arrow keys to pan. Use plus and minus to zoom. Home resets the map.</span>
    <svg class="route-map" role="img" aria-label="Route to Penn Station" viewBox="0 0 576 576">
    <defs><pattern id="blocks" width="77" height="27" patternUnits="userSpaceOnUse" patternTransform="rotate(-27)">
    <rect width="77" height="27" fill="#fff"/><rect x="4" y="2" width="70" height="23" rx="3" fill="#eae7e1"/></pattern></defs>
    <rect x="-72" y="-72" width="720" height="720" fill="#a8d6eb"/>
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
    </svg></div>
    <div class="css-olPEc"><div class="css-PWMTc">${zoom("in")}<div class="css-jYOEMa"></div>${zoom("out")}</div></div>
  </div></div></div></div></div></div>`
}

function rideBlock(content:string,planner = false) {
  const hero = planner ? '<div class="css-jNewcm" data-testid="08c78272-4ba2-4a15-b0b2-cec2f28d79c3-desktop">' : ""
  return `<div tabindex="-1" class="mast ride-mast${planner ? " ride-planner" : ""}">
    <div class="css-dmafOG" data-testid="responsive.visibility.wrapper">${hero}<div><div class="css-beegqO">
      ${content}</div></div>${planner ? "</div>" : ""}</div></div>`
}

const rideInfo = [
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
const rideDialogs = (shown:number[]) => shown.map(i => `<dialog id="ride-info-${i}" aria-label="${rideInfo[i][0]}"><h2>${rideInfo[i][0]}</h2><p>${rideInfo[i][1]}</p>
    <button type="button" data-close-dialog="">${i===6?"New York City, US":"Close"}</button></dialog>`).join("")

// spec/index.md, "Story: Find and select"
function rideProducts() {
  const banner = `<div class="ride-promo"><div class="css-jyRUHV" data-testid="responsive.visibility.wrapper"><div><section class="css-gqcHgx"><div class="css-hazmlH"><div class="css-ofGld">
    <div class="container-inner css-fVLpfI"><div class="css-bVFrLX" data-testid="block-container"><div class="css-HXvWP">
      <a class="css-iQPCjA" data-testid="banner-strip.container" ${modal(7)}><div class="css-lajpXb">
        <div class="css-gutcal" data-testid="banner-strip.cta-text">Compare UberX, Comfort and UberXL fares before you request</div>${icon("arrow").replace('class="icon"','class="css-ezzxVj"')}
      </div></a>
    </div></div></div></div></div></section></div></div></div>`
  const products = ([["RIDES","Ride",'href="#rv-pudo-select-pickup"',"pin"],["UBER_RESERVE","Reserve",'href="#ride-date"',"calendar"],
    ["TRAVEL","Travel",modal(1),"globe"],["HOTEL","Hotels",modal(2),"home"],["GROCERY","Grocery",modal(4),"cart"]] as const)
    .map(([type,name,action,symbol]) => `<div class="NAVIGATION_ITEM_TYPE_${type} css-fPlnpH"><a class="css-eFIGBr" ${action}>
      <div class="product-image-placeholder css-hFvFkb" data-testid="product-suggestion-image">${icon(symbol)}</div>
      <div class="product-name-placeholder css-cSQhjo" data-testid="product-suggestion-primary-text">${name}</div></a></div>`)
  const tiles = `<div class="ride-products"><div class="css-iWZoKr" data-testid="responsive.visibility.wrapper"><div><section class="css-gqcHgx"><div class="css-hazmlH"><div class="css-ofGld">
    <div class="container-inner css-iNdgri"><div class="css-bVFrLX" data-testid="block-container"><div class="css-HXvWP"><div class="product-suggestions-container css-csxZAr">
      <div class="css-hynFvL"><div class="css-kFqiBR product-suggestions-tiles"><div class="css-EqSYC" data-testid="product-suggestions-carousel">
        <div class="css-iqeyze"><div class="css-bkAlpp">${products.join("")}</div></div>
      </div></div></div>
    </div></div></div></div></div></div></section></div></div></div>`
  return banner + tiles
}

// spec/index.md, "Story: Find and select"
function rideHeader(nav:string) {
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
  const primary = `<div class="css-hNYSyH" data-testid="responsive-desktop-nav">
    <span id="ride-menu-keys">Use the arrow keys to move through the menu, and Escape to close it.</span>
    <nav class="css-zFBBL" role="navigation"><div class="css-jpTJNR"><div class="css-hWkSKL" data-testid="nav-grid">
    ${logo}<ul class="css-ceakVg" id="ride-drawer">${links.join("")}
      <li class="css-iJiqqk"><button type="button" class="css-MDldu" aria-label="About" aria-expanded="false" aria-haspopup="menu" popovertarget="ride-about">About<div class="css-cDENyl">${graphic("ride-about")}</div></button>
        <div popover id="ride-about" role="menu" aria-label="About"><a role="menuitem" ${modal(8)}>About Uber</a><a role="menuitem" ${modal(5)}>Help</a></div></li>
    </ul><ul class="css-eOLFUs">
      <li class="css-iJiqqk"><button type="button" class="css-MDldu" aria-label="EN - Change language" aria-expanded="false" aria-haspopup="menu" popovertarget="ride-language"><div class="css-hdjfHk">${graphic("ride-globe")}</div>EN</button>
        <div popover id="ride-language" role="menu" aria-label="Language"><button type="button" role="menuitemradio" aria-checked="true" popovertarget="ride-language" popovertargetaction="hide">English</button></div></li>
      <li class="css-iJiqqk"><a class="css-MDldu" aria-label="Help" ${modal(5)}>Help</a></li>
    </ul>
      <ul class="css-jaByka"><li class="css-bolAuU">
        <button type="button" class="css-jVXhVQ" aria-label="Menu" data-testid="wcb3-navigation-hamburger" aria-expanded="false" aria-controls="ride-drawer" aria-describedby="ride-menu-keys">
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M3 7H21M3 17H21" stroke="currentColor" stroke-width="2"/></svg></button>
      </li></ul>
    </div></div>
  </nav></div>${linkHome(nav,"ride")}`
  const secondary = `<nav class="css-cavnMF" role="navigation"><div class="css-cbKgus">
    <ul class="css-dqHqAB"><li class="css-kYBTWw"><div class="css-jryyGq"><button type="button" class="css-hYoMTs" data-ride-toggle="" aria-expanded="true" aria-controls="ride-menu"><span class="css-hrQeEu">Ride</span></button></div></li></ul>
    <ul class="css-hGSPxe" id="ride-menu"><div class="css-ktrqKr">${sections.join("")}</div></ul>
  </div></nav>`
  return `<div>${rideDialogs([0,1,2,3,4,5,8])}</div>${rideBlock(primary)}${rideBlock(secondary)}`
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
            role="combobox" aria-controls="ride-days" aria-expanded="false" aria-haspopup="listbox" aria-describedby="uid1 ride-date-start">
        </div></div></div>
        <p class="sr-only" id="uid1">Use YYYY-MM-DD or press the down arrow to choose a date. Escape closes the list.</p>
        <p class="sr-only" id="ride-date-start">Pickup dates start ${rideToday} and run for 31 days.</p>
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
export function rides(nav:string,search:string,control:Control,destinations:Item[],workspace = "") {
  if (!workspace) return `<section class="mast ride-mast"><div class="ride-header"><h1>Uber</h1>${nav}</div><div class="route-search">${search}</div></section>`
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
  const destination = search
    .replace('<div class="css-ShtPf">',() => `<div class="css-ShtPf"><div class="css-bDKbOd">${graphic("dropoff")}</div>`)
    .replace(">Enter destination</label>",">Dropoff location</label>")
  const planner = `<span id="ride-planner-note">Choose a pickup and a dropoff, then select See prices. Nothing is booked until you review the ride.</span>
    <div class="css-PKJb"><section class="css-gqcHgx" aria-labelledby="ride-title" aria-describedby="ride-planner-note">
    <div class="css-hazmlH"><div class="css-dpHrtI"><div class="container-inner css-lpinv">
    <div class="css-bVFrLX" data-testid="block-container"><div class="css-egGXdK"><div class="css-ivZeHe">
      <div class="css-bYqxpw"><div class="css-gjrQew">${graphic("ride-marker")}<div class="css-fxraOV">New York City, US</div>
        <button class="css-cSELXz" type="button" aria-label="Change city" data-local-dialog="ride-info-6">Change city</button></div></div>
      <div class="css-cYTjpz" data-testid="content-group-dynamic"><div class="css-PKJb"><div class="css-etjCRc"><div class="css-hPnljU" data-testid="dotcom-ui.heading">
        <h1 class="css-bIdYaZ" data-testid="heading.base" id="ride-title">Request a ride</h1>
      </div></div></div><div class="css-PKJb"></div></div>
      <div class="css-cdsowV" data-testid="child-content-desktop"><div class="css-cInfKi"><div>
        <div data-testid="cro-map-hero.ride.form-and-cta-container" class="css-bgjXJM">
          <div class="css-eqICon">
            <div class="css-UtXZf">${pickup}${destination}<div class="css-eyJExJ" data-testid="pudo-connector-line"></div></div>
            ${rideSchedule()}
            <p class="schedule-error" role="alert" hidden></p>
          </div>
          <span role="status" class="css-hfZbnK"></span>
          ${rideSuggestions(destinations,control)}
          <div data-testid="content-group-dynamic" class="css-cYTjpz"><div class="css-PKJb">
            <div data-testid="cta-group-container" class="css-MloVC" id="ride-prices">${see}</div>
          </div></div>
        </div>
      </div></div></div>
    </div>${rideMap()}</div></div></div></div></div></section></div>`
  return `<div id="root"><div class="uwa-capture"><div class="css-bzyevI">
    <link rel="stylesheet" href="/art/ride-navigation.css">
    <link rel="stylesheet" href="/art/ride-planner.css">
    <div class="css-PKJb">
    <a class="css-jcwfVM" href="#main">Skip to main content</a>${rideHeader(nav)}
    <main id="main" tabindex="-1">${rideProducts()}<div><div class="css-dmafOG" data-testid="responsive.visibility.wrapper"><div>${rideDialogs([6,7])}</div></div></div>${rideBlock(planner,true)}${workspace}</main>
  </div></div></div></div>`
}
