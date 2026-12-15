import { docsBrand, docsSections } from "./cloudflare.ts"
import { illustration, languages, lead, solarContents, solarSections, summaries, viewer } from "./solar.ts"
import type { Item } from "./catalog.ts"
import { glyph, icon, iconize, tip } from "./ui.ts"

type Shared = {
  search: string, home: string, session: string, flash: string,
  esc(text: string): string, button(action: string, label: string, id: string): string
}

const tabs = (id: string, links: string[][]) =>
  `<div class="vector-menu vector-menu-tabs mw-portlet" id="${id}"><div class="vector-menu-content"><ul class="vector-menu-content-list">
    ${links.map(([key,label,target],i) => `<li class="${i ? "" : "selected "}mw-list-item vector-tab-noicon" id="ca-${key}"><a href="#${target}"><span>${label}</span></a></li>`).join("")}
  </ul></div></div>`

function choices(title: string, key: string, entries: string[][], checked: string) {
  const root = "skin-client-pref-" + key
  const id = "skin-client-prefs-" + key
  const controls = entries.map(([value,label]) => {
    const option = root + "-value-" + value
    return `<div class="cdx-radio"><input class="cdx-radio__input" id="${option}" name="${root}-group" type="radio" value="${value}"${value === checked ? " checked" : ""}>
      <span class="cdx-radio__icon" aria-hidden="true"></span>
      <label class="cdx-label cdx-radio__label" for="${option}"><span class="cdx-label__label__text">${label}</span></label></div>`
  }).join("")
  return `<div id="${id}" class="mw-portlet mw-portlet-${id} vector-menu">
    <div id="${id}-label" class="vector-menu-heading">${title}</div>
    <div class="vector-menu-content"><ul class="vector-menu-content-list">
      <li class="mw-list-item mw-list-item-js"><div><form aria-labelledby="${id}-label">${controls}</form></div></li>
    </ul></div>
  </div>`
}

const appearance = `<div class="vector-column-end no-font-mode-scale"><div class="vector-sticky-pinned-container">
  <nav class="vector-page-tools-landmark" aria-label="Page tools">
    <div class="vector-pinned-container" id="vector-page-tools-pinned-container">
      <details class="vector-menu"><summary>Tools</summary>
        <ul class="vector-menu-content-list">
          <li><a href="#source" aria-label="Page source">Page source</a></li>
          <li><a href="#history" aria-label="Revision history">Revision history</a></li>
          <li><a href="#cite-page" aria-label="Cite this page">Cite this page</a></li>
          <li><a href="/portal/NOTICE" aria-label="Image information">Image information</a></li>
        </ul>
      </details>
    </div>
  </nav>
  <nav class="vector-appearance-landmark" aria-label="Appearance">
  <div class="vector-pinned-container" id="vector-appearance-pinned-container">
  <div class="vector-appearance vector-pinnable-element" id="vector-appearance">
    <div class="vector-pinnable-header vector-appearance-pinnable-header vector-pinnable-header-pinned">
      <div class="vector-pinnable-header-label">Appearance</div>
      <button type="button" class="vector-pinnable-header-toggle-button vector-pinnable-header-pin-button" aria-label="Move Appearance to sidebar" hidden>show</button>
      <button type="button" class="vector-pinnable-header-toggle-button vector-pinnable-header-unpin-button" aria-label="Hide Appearance">hide</button>
    </div>
    ${choices("Text","vector-feature-custom-font-size",[["0","Small"],["1","Standard"],["2","Large"]],"1")}
    ${choices("Width","vector-feature-limited-width",[["1","Standard"],["0","Wide"]],"1")}
    ${choices("Color","skin-theme",[["os","Automatic"],["day","Light"],["night","Dark"]],"day")}
  </div></div></nav>
</div></div>`

function vectorHeader({search,home,session}: Pick<Shared,"search" | "home" | "session">, links: string, pinnable = false, minerva = false) {
  const lens = `<span class="vector-icon mw-ui-icon-search mw-ui-icon-wikimedia-search cdx-button__icon">${icon("search")}</span>`
  const toggle = minerva
    ? `<button type="button" class="cdx-button cdx-button--weight-quiet cdx-button--icon-only search-toggle" aria-controls="searchform" aria-expanded="false" title="Search Wikipedia">${lens}<span class="sr-only">Search Wikipedia</span></button>` : ""
  const opener = `<a class="cdx-button cdx-button--fake-button cdx-button--fake-button--enabled cdx-button--weight-quiet cdx-button--icon-only search-toggle" href="#searchInput" title="Search Wikipedia [ctrl-option-f]" accesskey="f">
            ${lens}<span class="sr-only">Jump to search</span></a>`
  const tools = iconize(home,"Home","home") + session
  const personal = minerva
    ? `<div class="vector-dropdown vector-user-links-dropdown" id="vector-user-links-dropdown" title="User menu">
          <input class="vector-dropdown-checkbox" type="checkbox" role="button" aria-haspopup="true" aria-label="User menu" id="vector-user-links-dropdown-checkbox">
          <label class="vector-dropdown-label cdx-button cdx-button--icon-only" for="vector-user-links-dropdown-checkbox" aria-hidden="true">${icon("user")}</label>
          <div class="vector-dropdown-content" id="p-personal">${tools}</div>
        </div>`
    : tools
  return `<div id="mw-aria-live-region" class="mw-aria-live-region" aria-live="polite"></div>
  <a href="#content" class="mw-jump-link">Jump to content</a>
  <div class="vector-header-container">
    <header class="vector-header mw-header no-font-mode-scale">
      <div class="vector-header-start">
        <nav class="vector-main-menu-landmark" aria-label="Site">
          <div class="vector-dropdown vector-main-menu-dropdown" id="vector-main-menu-dropdown" title="Main menu">
            <input class="vector-dropdown-checkbox" type="checkbox" aria-label="Main menu" id="vector-main-menu-dropdown-checkbox">
            <label class="vector-dropdown-label cdx-button" for="vector-main-menu-dropdown-checkbox" aria-hidden="true">☰</label>
            <div class="vector-dropdown-content"><div id="vector-main-menu" class="vector-pinnable-element">
              ${pinnable ? '<button type="button" class="vector-pinnable-header-toggle-button" aria-controls="vector-main-menu-pinned-container" data-menu-pin>Move to sidebar</button>' : ""}
              <ul>${links}</ul>
            </div></div>
          </div></nav>
        <a class="mw-logo" href="#content">
          <img class="mw-logo-icon" src="/portal/enwiki-25.svg" width="50" height="50" alt="" hidden>
          <span class="mw-logo-container skin-invert">
            <img class="mw-logo-wordmark" width="140" height="22" alt="Wikipedia" src="/portal/wikipedia-wordmark-en-25.svg">
            <img class="mw-logo-tagline" width="140" height="11" alt="25 years of the free encyclopedia" src="/portal/wikipedia-tagline-en-25.svg">
          </span>
        </a>
      </div>
      <div class="vector-header-end">
        <div class="vector-search-box-vue vector-search-box-collapses vector-search-box-show-thumbnail vector-search-box-auto-expand-width" id="p-search" role="search">
          ${opener}
          <div class="vector-typeahead-search-container"><div class="cdx-typeahead-search cdx-typeahead-search--show-thumbnail cdx-typeahead-search--auto-expand-width">${search}</div></div>
          ${toggle}
        </div>
        <nav class="vector-user-links vector-user-links-wide" aria-label="Personal tools">${personal}</nav>
      </div>
    </header>
  </div>`
}

// spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
export function wikiMain(shared: Shared, rows: Item[], edits: string[], discussion: boolean, link: (row: Item, label?: string, section?: string) => string) {
  const {esc,flash} = shared
  const find = (id: string) => rows.find(r => r.id === id)!
  const solar = find("solar"), lantern = find("lantern"), garden = find("garden")
  const topics = rows.map(row => `<li>${link(row)}</li>`).join("")
  const pages = `<li><a href="#mp-welcome">Main Page</a></li><li><a href="#mp-tfa">Featured article</a></li>
    <li><a href="#mp-itn">In the news</a></li><li><a href="#mp-tfp">Featured picture</a></li>${topics}`
  const menus = [["nstab-main","Main Page","mw-content-text"]]
  if (discussion) menus.push(["talk","Talk","talk"])
  const views = [["view","Read","mw-content-text"],["viewsource","View source","source"],["history","View history","history"]]
  const heading = (id:string,title:string) => `<h2 id="mp-${id}-h2" class="mp-h2 mw-html-heading">${title}</h2>`
  const history = edits.map(id => `<li>Updated ${link(find(id))}</li>`).join("")
  const entries = rows.map(row => `== [[${esc(row.title)}]] ==\n${esc(row.body)}`).join("\n\n")
  return `${vectorHeader(shared,pages,false,true)}
    <div class="mw-page-container"><div class="mw-page-container-inner">
      <div class="vector-sitenotice-container"><div id="siteNotice">${flash}
        <div id="centralNotice">
          <img width="66" height="66" alt="" src="/portal/enwiki-25.svg">
          <b>Explore the night sky at the ${link(lantern)} open house.</b>
          <button type="button" aria-label="Close notice" data-dismiss-notice>${icon("close")}</button>
        </div>
      </div></div>
      <div class="vector-column-start"><div class="vector-main-menu-container"><div id="mw-navigation"><nav id="mw-panel" class="vector-main-menu-landmark" aria-label="Main menu">
        <div class="vector-pinned-container" id="vector-main-menu-pinned-container"></div>
      </nav></div></div></div>
      <div class="mw-content-container"><main class="mw-body" id="content" tabindex="-1">
        <header class="mw-body-header vector-page-titlebar vector-page-titlebar-blank no-font-mode-scale">
          <h1 class="firstHeading mw-first-heading" id="firstHeading"><span dir="auto"><span class="mw-page-title-main">Main Page</span></span></h1>
          <div class="mw-indicators"></div>
        </header>
        <div class="vector-page-toolbar"><div class="vector-page-toolbar-container">
          <div id="left-navigation"><nav aria-label="Namespaces">${tabs("p-associated-pages",menus)}</nav></div>
          <div id="right-navigation" class="vector-collapsible"><nav aria-label="Views">${tabs("p-views",views)}</nav></div>
        </div></div>
        ${appearance}
        <div id="bodyContent" class="vector-body ve-init-mw-desktopArticleTarget-targetContainer">
          <div class="vector-body-before-content"><div id="siteSub" class="noprint">From Wikipedia, the free encyclopedia</div><div id="contentSub"></div></div>
          <div id="mw-content-text" class="mw-body-content"><div class="mw-content-ltr mw-parser-output"><section id="mwAQ">
            <div id="mp-topbanner" class="mp-box"><div id="mp-welcomecount">
              <div id="mp-welcome"><span>Welcome to <a href="#mp-other">Wikipedia</a>,</span></div>
              <div id="mp-free">the <a href="#cite-page">free</a> encyclopedia that <a href="#mp-afi">anyone can edit</a>.</div>
              <div id="articlecount"><ul><li><a href="#history">${edits.length} local ${edits.length === 1 ? "edit" : "edits"}</a></li>
                <li><a href="#mp-other">${rows.length} example articles</a> in <a href="#mp-lang">English</a></li></ul></div>
            </div></div>
            <div id="mp-upper">
              <div id="mp-left" class="MainPageBG mp-box">
                ${heading("tfa","From today's featured article")}
                <div id="mp-tfa" class="mp-contains-float">
                  <div id="mp-tfa-img"><a href="/portal/Solar_System_True_Color_EN.png" title="The Sun and planets of the Solar System"><img width="137" alt="The Sun and planets of the Solar System" src="/portal/Solar_System_True_Color_EN-960.png"></a></div>
                  <p><b>${link(solar)}</b> · ${esc(solar.body)}</p>
                  <p>Four rocky planets orbit close to the Sun. Beyond the asteroid belt, Jupiter and Saturn are gas giants. Uranus and Neptune are ice giants. Follow their orbits in the ${link(solar,"full article","General_characteristics")}.</p>
                  <div class="mp-more">Recently featured · ${link(garden)} · ${link(lantern)}</div>
                </div>
                ${heading("dyk","Did you know ...")}
                <div id="mp-dyk" class="mp-contains-float"><ul>
                  <li>... that one Earth year marks one trip around the Sun in the ${link(solar)}?</li>
                  <li>... that the east dome at ${link(lantern)} houses a telescope?</li>
                </ul></div>
              </div>
              <div id="mp-right" class="MainPageBG mp-box">
                ${heading("afi","Help us improve this article!")}
                <div id="mp-afi" class="mp-contains-float">
                  <p>This week's article for improvement is <b>${link(garden)}</b>.</p>
                  <p>${esc(garden.body)}</p><p><b>You can improve this article by</b></p>
                  <ul><li>Describing how neighbors choose what to grow</li><li>Adding a source about shared garden plots</li></ul>
                  <p>Open the ${link(garden,"article source","source")}${discussion ? ` or visit the ${link(garden,"discussion","talk")}` : ""}.</p>
                </div>
                ${heading("itn","In the news")}
                <div id="mp-itn" class="mp-contains-float"><p><b>${link(lantern)}</b> · ${esc(lantern.body)}</p></div>
                ${heading("otd","On this day")}
                <div id="mp-otd" class="mp-contains-float"><p>Read about our nearest star in the ${link(solar,"Sun","Sun")} section.</p></div>
              </div>
            </div>
            <div id="mp-lower" class="MainPageBG mp-box">
              ${heading("tfp","Today's featured picture")}
              <div id="mp-tfp"><a href="/portal/Solar_System_True_Color_EN.png"><img width="960" alt="The planets and the Sun" src="/portal/Solar_System_True_Color_EN-960.png"></a>
                <p>${link(solar)} · <a href="/portal/NOTICE">Image credits</a></p></div>
            </div>
            <div id="mp-bottom" class="mp-box"><h2 id="mp-other" class="mp-h2 mw-html-heading">Other areas of Wikipedia</h2>
              <div id="mp-other-content"><ul>${topics}</ul></div>
              <h2 id="mp-lang" class="mp-h2 mw-html-heading">Wikipedia languages</h2>
              <div id="mp-lang-content"><a href="#searchInput">Search Wikipedia</a> in English.</div>
            </div>
          </section>
          ${discussion ? `<section id="talk"><h2>Talk</h2><ul>${rows.map(row => `<li>${link(row,row.title,"talk")}</li>`).join("")}</ul></section>` : ""}
          <section id="source"><h2>View source</h2><pre>${entries}</pre></section>
          <section id="history"><h2>View history</h2><ol>${history}<li>Initial edition</li></ol></section>
          <section id="cite-page"><h2>Cite this page</h2><p>Wikipedia contributors. Main Page. Local simulation, revision ${edits.length + 1}.</p></section>
          </div></div>
        </div>
      </main></div>
    </div></div>`
}

// spec/index.md, "Story: Find and select"
type SearchPost = { action:string, version:string, operation:string, submit:string }

function wikipediaSearch(term:string,results:Item[],esc:Shared["esc"],post:SearchPost) {
  const total = results.length
  const pane = (key:"namespaces" | "options",label:string,contents:string) => {
    const id = "mw-advancedSearch-expandable-" + key
    return `<div class="oo-ui-widget oo-ui-widget-enabled mw-advancedSearch-expandablePane-${key}">
      <span class="mw-advancedSearch-expandablePane-button oo-ui-widget oo-ui-widget-enabled oo-ui-buttonElement oo-ui-buttonElement-framed oo-ui-buttonElement-size-medium oo-ui-indicatorElement oo-ui-labelElement oo-ui-buttonWidget">
        <a class="oo-ui-buttonElement-button" role="button" tabindex="0" aria-expanded="false" aria-controls="${id}" href="#${id}">${label}</a>
      </span>
      <div id="${id}" class="mw-advancedSearch-panel" hidden>${contents}</div>
    </div>`
  }
  const advanced = pane("options","Advanced search:",`<label>All of these words<input type="text" maxlength="150" autocomplete="off" id="wp-all"></label>
    <label>Not these words<input type="text" maxlength="150" autocomplete="off" id="wp-except"></label>`)
  const spaces = pane("namespaces",'Search in: <span class="mw-search-target">(Article)</span>',
    '<label><input type="checkbox" id="wp-titles"> Article titles only</label>')
  const submit = post.submit.replace('class="cdx-button cdx-search-input__end-button"','class="oo-ui-inputWidget-input oo-ui-buttonElement-button" tabindex="0"')
    .replace(">Search</button>",'><span class="oo-ui-labelElement-label">Search</span></button>')
  return `<form id="search" method="post" action="${post.action}" class="wiki-find">
    <div id="mw-search-top-table">
    <div class="oo-ui-layout oo-ui-fieldLayout oo-ui-fieldLayout-align-top oo-ui-actionFieldLayout"><div class="oo-ui-fieldLayout-body">
      <span class="oo-ui-fieldLayout-header"><label class="oo-ui-labelElement-label sr-only" for="ooui-php-1">Search Wikipedia</label></span>
      <div class="oo-ui-fieldLayout-field"><div class="oo-ui-actionFieldLayout-input">
        <div id="searchText" class="oo-ui-widget oo-ui-widget-enabled oo-ui-inputWidget oo-ui-iconElement oo-ui-textInputWidget oo-ui-textInputWidget-type-text oo-ui-indicatorElement mw-widget-titleWidget oo-ui-lookupElement mw-widget-titleInputWidget mw-widget-searchInputWidget oo-ui-textInputWidget-type-search">
          <input type="search" id="ooui-php-1" class="oo-ui-inputWidget-input" role="combobox" title="Search Wikipedia" name="search" value="${esc(term)}"
            autocomplete="off" aria-expanded="false" aria-autocomplete="list" aria-label="Search Wikipedia" aria-controls="wiki-local-options" tabindex="0" maxlength="300">
          <div data-suggestions id="wiki-local-options" role="listbox" aria-label="Article suggestions" hidden>${results.map((row,index)=>
            `<div role="option" id="article-suggestion-${index}" data-search="${esc(row.title)}" aria-selected="false">${esc(row.title)}</div>`).join("")}</div>
        </div>
      </div><span class="oo-ui-actionFieldLayout-button"><span class="oo-ui-widget oo-ui-widget-enabled oo-ui-inputWidget oo-ui-buttonElement oo-ui-buttonElement-framed oo-ui-buttonElement-size-medium oo-ui-labelElement oo-ui-flaggedElement-progressive oo-ui-flaggedElement-primary oo-ui-buttonInputWidget">${submit}</span></span></div>
    </div></div>
    <div class="results-info" role="status">Results <b>${total ? "1 – " + Math.min(total,20) + " of " : ""}${total}</b> for <q>${esc(term)}</q></div>
    ${post.version}
    </div>
    <div class="mw-search-visualclear"><a class="mw-jump-link" href="#results">Jump to search results</a></div>
    <div class="mw-search-profile-tabs" hidden><button type="button" aria-controls="results" class="cdx-button">Clear search filters</button></div>
    <div class="mw-advancedSearch-container">${advanced}${post.operation}${spaces}</div>
  </form>`
}

const relatedWorks = [
  ["Wiktionary","wikt","Word definitions","solar system",
    "A solar system includes a star and the bodies that orbit it. With capital letters, Solar System is the name for the Sun and the objects held by its gravity.",
    "solar systems","The plural refers to more than one star system. Planetary system is another term."],
  ["Wikisource","s","Texts","The Solar System",
    "Percival Lowell published The Solar System in 1903. The book draws on six lectures he gave at the Massachusetts Institute of Technology in December 1902. Among his subjects were Mercury, Mars and Saturn.",
    "Cosmogony","The final lecture turns to the origin of the Solar System. An appendix sets out the orbital elements."],
  ["Wikiquote","q","Quotes","Solar System",
    "In 2006, the International Astronomical Union set out a definition of a planet in the Solar System. It lists eight planets, from Mercury to Neptune.",
    "Dwarf planets","Under the same classification, Pluto is a dwarf planet. Ceres, in the asteroid belt, also falls in that group."],
  ["Wikivoyage","voy","Travel guides","Sweden Solar System",
    "The Sweden Solar System represents the distance between the planets on a scale of one to twenty million. The Sun and inner planets are in and around Stockholm.",
    "Stockholm","One kilometre between stops in the model corresponds to twenty million kilometres in space."],
  ["Wikibooks","b","Textbooks","Solar System",
    "Study the Solar System from its central star out to the rocky planets, the gas giants and the ice giants. Follow smaller bodies on their paths around the Sun.",
    "The planets","Mercury, Venus, Earth and Mars have solid surfaces. Jupiter and Saturn are gas giants. Uranus and Neptune are ice giants."]
]

function interwiki(highlight:(text:string)=>string) {
  return `<div id="mw-interwiki-results"><ul class="iw-results">${relatedWorks.map(([project,prefix,section,title,snippet,related,detail]) => {
    const header = section+" from "+project
    const key = "iw-"+prefix
    const dialog = (id:string,heading:string,content:string) => `<dialog id="${id}" aria-labelledby="${id}-heading">
      <h2 id="${id}-heading">${heading}</h2>${content}
      <form method="dialog"><button class="cdx-button" autofocus>Close</button></form>
    </dialog>`
    return `<li class="iw-resultset">
      <div class="iw-result__header"><span class="oo-ui-widget oo-ui-widget-enabled oo-ui-iconElement-icon oo-ui-icon-logo${project} oo-ui-iconElement oo-ui-labelElement-invisible oo-ui-iconWidget" aria-hidden="true"></span><a href="#${key}-all" aria-haspopup="dialog">${header}</a></div>
      <div class="iw-result__title"><a href="#${key}" aria-haspopup="dialog" class="extiw" title="${prefix}:${title}">${highlight(title)}</a></div>
      <div class="iw-result__content">${highlight(snippet)}</div>
      <div class="iw-result__footer"><a href="#${key}-all" aria-haspopup="dialog">See all results</a></div>
      ${dialog(key,title,`<p>${snippet}</p><p>${detail}</p>`)}
      ${dialog(key+"-all",header,`<h3>${title}</h3><p>${snippet}</p><h3>${related}</h3><p>${detail}</p>`)}
    </li>`
  }).join("")}</ul></div>`
}

function searchPager(total:number,position:"top"|"bottom") {
  const action = (label:string,id:string,symbol:string,disabled:boolean) => {
    const mode = disabled ? "disabled" : "enabled"
    return `<a role="button" class="cdx-button cdx-button--fake-button cdx-button--fake-button--${mode} cdx-button--weight-quiet cdx-button--icon-only" href="#results"
      aria-label="${label}" title="${label}" data-page="${id}" aria-disabled="${disabled}"><span aria-hidden="true">${symbol}</span></a>`
  }
  return `<div class="mw-search-pager-${position}"><div class="cdx-table-pager">
    <div class="cdx-table-pager__start"><form class="cdx-table-pager__limit-form"><select class="cdx-select" name="limit" aria-label="Results per page">${[20,50,100,250,500].map(n=>`<option value="${n}">${n} items</option>`).join("")}</select></form></div>
    <div class="cdx-table-pager__end">${action("First page","first","|‹",true)}${action("Previous page","previous","‹",true)}${action("Next page","next","›",total <= 20)}</div>
  </div></div>`
}

// spec/index.md, "Story: Find and select"
export function wikiResults(shared: Shared, term: string, results: Item[], saved: Item[], empty: string,
  link:(row:Item,label?:string)=>string,post:SearchPost) {
  const {esc,button,flash} = shared
  const links = `<li><a href="#searchInput">Search Wikipedia</a></li><li><a href="#content">Search results</a></li>`
  const words = new Set(term.toLowerCase().split(/\s+/).filter(Boolean))
  const highlight = (text:string) => text.split(/([\p{L}\p{N}]+)/u).map(part =>
    words.has(part.toLowerCase()) ? `<span class="searchmatch">${esc(part)}</span>` : esc(part)).join("")
  const photos: Record<string,string> = {solar:"Solar_System_True_Color_EN-960.png",sizes:"Inner_solar_system_objects_top_view_for_wiki.png",
    formation:"Interstellar_medium_annotated.jpg",orbits:"Plane_of_Ecliptic.jpg"}
  const list = results.map(row => {
    const article = link(row)
    const preview = photos[row.id]
    const name = "Thumbnail for " + esc(row.title)
    const image = preview ? `<img src="/portal/${preview}" width="92" height="92" alt="${name}">` : `<span role="img" aria-label="${name}">${icon("file")}</span>`
    const anchor = (body:string) => article.replace(">" + esc(row.title) + "</a>",()=>">"+body+"</a>")
    return `<li class="mw-search-result mw-search-result-ns-0"><div class="searchResultImage">
      <div class="searchResultImage-thumbnail">${anchor(image)}</div>
      <div class="searchResultImage-text">
        <div class="mw-search-result-heading">${anchor(highlight(row.title))}</div>
        <div class="searchresult">${highlight(row.body)}</div>
        <div class="mw-search-result-data">${new TextEncoder().encode(row.body).length} bytes (${row.body.split(/\s+/).length} words) – ${esc(row.author)}</div>
      </div>
    </div></li>`
  }).join("")
  const related = /^solar\s+system$/i.test(term.trim()) ? interwiki(highlight) : ""
  const best = results.find(row => row.title.toLowerCase() === term.toLowerCase()) ?? results[0]
  const direct = best ? `<div class="mw-search-exists">${best.title.toLowerCase() === term.toLowerCase() ? 'There is a page named' : 'Best match for “'+esc(term)+'”'}
    ${button("selectItem",best.title,best.id)} on Wikipedia</div>` : ""
  const watch = saved.length ? `<aside aria-label="Activity"><h3>Saved</h3>${saved.map(row => link(row)).join("")}</aside>` : ""
  return `${vectorHeader(shared,links,true)}
    <div class="mw-page-container"><div class="mw-page-container-inner mw-special-search">
      <div class="vector-sitenotice-container"><div id="siteNotice">${flash}</div></div>
      <div class="vector-column-start"><div class="vector-main-menu-container"><div id="mw-navigation"><nav id="mw-panel" class="vector-main-menu-landmark" aria-label="Main menu">
        <div class="vector-pinned-container" id="vector-main-menu-pinned-container"></div>
      </nav></div></div></div>
      <div class="mw-content-container"><main id="content" class="mw-body" tabindex="-1">
        <header class="mw-body-header vector-page-titlebar no-font-mode-scale">
          <h1 class="firstHeading mw-first-heading" id="firstHeading">Search results</h1>
        </header>
        <div class="mw-search-tools"><a href="#vector-appearance">Appearance</a></div>
        ${appearance.replace(/<nav class="vector-page-tools-landmark"[\s\S]*?<\/nav>/,"")}
        <div class="vector-body" id="bodyContent">
          <div class="vector-body-before-content"><div class="mw-indicators"><div id="mw-indicator-mw-helplink" class="mw-indicator">
            <details class="wiki-help"><summary class="mw-helplink">Help</summary>Search article titles and summaries. Use Advanced search to include or exclude words on this page.</details>
          </div></div></div>
          <div class="mw-body-content" id="mw-content-text">
          <div class="mw-search-form-wrapper">${wikipediaSearch(term,results,esc,post)}</div>
          <div class="searchresults${related ? " mw-searchresults-has-iw" : ""}">
            <div class="mw-search-results-info">${direct}</div>
            <div class="mw-search-visualclear"><p class="wiki-no-match" hidden>No matches</p></div>
            ${searchPager(results.length,"top")}
            <div id="results" class="mw-search-results-container" tabindex="-1">
              ${list ? `<ul class="mw-search-results">${list}</ul>` : empty}
              ${watch}
            </div>
            ${related}
            <div class="mw-search-visualclear"></div>
            ${searchPager(results.length,"bottom")}
          </div>
        </div></div>
      </main></div>
    </div></div>`
}

type Article = Shared & {
  row: Item, tools: string, revisions: string[], topics: Item[], discussion: boolean, editable: boolean
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site"
export function article({row,tools,revisions,topics,discussion,editable,search,home,session,flash,esc,button}: Article) {
  const title = esc(row.title)
  const menus = [["nstab-main","Article","mw-content-text"]]
  if (discussion) menus.push(["talk","Talk","talk"])
  const views = [["view","Read","mw-content-text"],["viewsource","View source","source"],["history","View history","history"]]
  const contents = [["content","(Top)"],["overview","Overview"],[row.id === "solar" ? "See_also" : "see-also","See also"],["source","Source"],["history","Page history"]]
  if (discussion) contents.push(["talk","Talk"])
  const links = contents.map(([id,label]) => `<li class="vector-toc-list-item"><a class="vector-toc-link" href="#${id}">${label}</a></li>`).join("")
  const solar = row.id === "solar"
  const related = `<ul>${topics.filter(t => t.id !== row.id).map(t => `<li>${button("selectItem",t.title,t.id)}</li>`).join("")}</ul>`
  const opening = solar && revisions.length === 1
    ? esc(row.body).replace("Solar System","<b>Solar System</b>").replace("the Sun",'the <a href="#Sun">Sun</a>').replace("eight planets",'<a href="#General_characteristics">eight planets</a>').replace("Earth",'<a href="#Inner_planets">Earth</a>')
    : esc(row.body)
  const source = editable ? "" : `<pre>${esc(row.body)}</pre>`
  const history = revisions.map(text => `<li>${esc(text)}</li>`).join("")
  const actions = /<div class="tools">([\s\S]*?)<\/div>/.exec(tools)
  const watch = actions?.[1].includes(">Unsave</button>")
    ? actions[1].replace(">Unsave</button>",() => ` class="icon-btn watched"${tip("Unsave")}>${icon("star",true)}</button>`)
    : iconize(actions?.[1] ?? "","Save","star")
  const [editor = "", talk = ""] = tools.replace(actions?.[0] ?? "","").split("<h3>Talk</h3>")
  const table = `<table class="infobox" id="mwEQ"><caption class="infobox-title">${title}</caption><tbody>
    ${solar ? illustration : ""}
    <tr><th scope="row">Topic</th><td>${esc(row.author)}</td></tr>
    <tr><th scope="row">Revisions</th><td><a href="#history">${revisions.length}</a></td></tr>
  </tbody></table>`
  const compact = `<nav class="vector-toc-landmark" aria-label="On this page">
    <div id="vector-page-titlebar-toc" class="vector-dropdown vector-page-titlebar-toc vector-button-flush-left" title="Table of Contents">
      <input class="vector-dropdown-checkbox" type="checkbox" role="button" aria-label="Table of Contents" aria-expanded="false" id="vector-page-titlebar-toc-checkbox">
      <label class="vector-dropdown-label cdx-button cdx-button--fake-button cdx-button--icon-only" for="vector-page-titlebar-toc-checkbox" aria-hidden="true">${icon("list")}</label>
      <div class="vector-dropdown-content"><div class="vector-unpinned-container" id="vector-page-titlebar-toc-unpinned-container"><ul>${links}</ul></div></div>
    </div></nav>`
  const reference = `<div class="shortdescription nomobile noexcerpt noprint searchaux" id="mwAg" hidden>Planetary system of the Sun</div>
    <span class="mw-empty-elt" id="article-start"></span><span class="mw-empty-elt" id="mwAw"></span>`
  return `${vectorHeader({search,home,session},links,true)}
  <div class="mw-page-container"><div class="mw-page-container-inner">
    <div class="vector-sitenotice-container"><div id="siteNotice" class="notheme">${flash}</div></div>
    <div class="vector-column-start">
      <div class="vector-main-menu-container"><div id="mw-navigation"><nav id="mw-panel" class="vector-main-menu-landmark" aria-label="Main menu">
        <div class="vector-pinned-container" id="vector-main-menu-pinned-container"></div>
      </nav></div></div>
      <div class="vector-sticky-pinned-container">
      <nav class="mw-table-of-contents-container vector-toc-landmark" id="mw-panel-toc" aria-label="Contents">
        <div id="vector-toc-pinned-container" class="vector-pinned-container">
          <div id="vector-toc" class="vector-toc vector-pinnable-element">
            ${solar ? solarContents : `<details open><summary>Contents</summary><ul class="vector-toc-list">${links}</ul></details>`}
          </div>
        </div>
      </nav>
    </div></div>
    <div class="mw-content-container">
      <main class="mw-body" id="content" tabindex="-1">
        <header class="mw-body-header vector-page-titlebar no-font-mode-scale">
          ${compact}
          <h1 class="firstHeading mw-first-heading" id="firstHeading"><span class="mw-page-title-main">${title}</span></h1>${solar ? languages : ""}
        </header>
        <div class="vector-page-toolbar"><div class="vector-page-toolbar-container">
          <div id="left-navigation"><nav aria-label="Namespaces">${tabs("p-associated-pages",menus)}</nav></div>
          <div id="right-navigation"><nav aria-label="Views">${tabs("p-views",views)}</nav>${watch ? `<div id="ca-watch" class="mw-watchlink">${watch}</div>` : ""}</div>
        </div></div>
        ${appearance}
        <div class="vector-body ve-init-mw-desktopArticleTarget-targetContainer" id="bodyContent">
          <div class="vector-body-before-content"><div class="mw-indicators"><span class="sr-only">${revisions.length} local revision${revisions.length === 1 ? "" : "s"}</span></div>
            <div class="noprint" id="siteSub">From Wikipedia, the free encyclopedia</div></div>
          <div class="mw-body-content" id="mw-content-text">
            <div class="mw-content-ltr mw-parser-output">
              <section id="overview"${solar ? ' aria-describedby="mwAg"' : ""}>
                ${solar ? reference : ""}
                <div${solar ? ' id="mwBA"' : ""} class="hatnote navigation-not-searchable" role="note">For related articles, visit <a href="#${solar ? "See_also" : "see-also"}">See also</a>.</div>
                ${solar && revisions.length === 1 ? '<p class="mw-empty-elt" id="mwBQ" hidden></p><span class="mw-empty-elt" id="mwEA"></span>' : ""}
                ${table}<p lang="en">${opening}</p>
                ${solar ? summaries + lead + viewer : `<h2 id="see-also">See also</h2>${related}`}
              </section>
              ${solar ? solarSections(related) : ""}
              <section id="source"><h2>Source</h2>${source}${editor}</section>
              ${discussion ? `<section id="talk"><h2>Talk</h2>${talk}</section>` : ""}
              <section id="history"><h2>Page history</h2><ol>${history}</ol></section>
            </div>
          </div>
        </div>
      </main>
    </div>
    <div class="mw-footer-container"><footer class="mw-footer" id="footer">
      <section id="cite-page" tabindex="-1"><h2>Cite this page</h2>
        <p>“${title}”. Local simulation, revision ${revisions.length}. Sample text for browser testing.</p>
        <a href="/portal/NOTICE">Sources and image credits</a> · <a href="#content">Back to the top</a></section>
    </footer></div>
  </div></div>`
}

type Dns = Shared & {
  row?: Item, zones: Item[], query: string, records: string, readOnly: boolean, run: string
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Participate on a site"
export function dnsDocs({run,row,zones,query,records,readOnly,search,home,session,flash,esc,button}: Dns) {
  const sections = [["dns-records",row ? "DNS records" : "Websites"],["reference","Reference"]]
  const links = sections.map(([id,label]) => `<li><a href="#${id}">${label}</a></li>`).join("")
  const guide = `/sites/cloudflare/dns/?run=${run}`
  const shortcuts = [
    ["#dns-records",row ? "View DNS records" : "Browse websites"],["#reference","API reference"],
    [guide,"DNS overview"],[guide+"#features","DNS features"],[guide+"#related-products","Related products"]
  ]
  const title = row ? esc(row.title) : "Cloudflare DNS"
  const body = row ? records : `<h2>Websites</h2>${query}
    ${zones.length ? `<div class="scroll"><table aria-label="Websites">
      <thead><tr><th>Website</th><th>Status</th><th>www</th></tr></thead>
      <tbody>${zones.map(zone => `<tr><td>${button("selectItem",zone.title,zone.id)}</td><td><span class="zone-state">${esc(zone.author)}</span></td><td><code>${esc(zone.body.split(" · ").at(-1) ?? "")}</code></td></tr>`).join("")}</tbody>
    </table></div>` : `<p class="empty">${icon("search")}No matches</p>`}`
  return `<a class="skip-dns" href="#main-content">Skip to content</a>
  <div class="cf-reference flex min-h-screen flex-col">
    <header class="border-border sticky top-0 z-30 border-b">
      <div aria-hidden="true" class="bg-card/80 pointer-events-none absolute inset-0 backdrop-blur-lg"></div>
      <div class="relative mx-auto flex h-14 items-center justify-between px-4 lg:px-6">
        <div class="flex items-center gap-3">${docsBrand.replace("__RUN__",run)}
          <nav class="border-border ml-4 hidden h-6 items-center gap-1 border-l pl-4 md:flex" aria-label="Sections">
            <a href="#dns-records">${row ? "DNS records" : "Websites"}</a><a href="#reference">Reference</a><a href="${guide}">Documentation</a>
          </nav>
        </div>
        <div class="flex items-center gap-2"><cfdocs-search id="search">
          <button type="button" class="search-button" aria-label="Search" aria-haspopup="dialog" aria-controls="docs-search" aria-keyshortcuts="Control+K Meta+K">
            <span class="search-placeholder">Search docs</span><kbd>Ctrl K</kbd>
          </button>
          <dialog id="docs-search" aria-labelledby="docs-title">
            <div><h2 id="docs-title">Search documentation</h2><button type="button" aria-label="Close search">Esc</button></div>
            <input type="search" aria-label="Search documentation" placeholder="Search DNS documentation" maxlength="120" autocomplete="off">
            <p role="status" aria-live="polite"></p><ul>${links}</ul>
          </dialog>
        </cfdocs-search>
        <div class="zone-search" role="group" aria-label="Website search" data-story='spec/index.md, "Story: Find and select"' data-quint="search">
          <button type="button" class="icon-btn" aria-expanded="false" aria-controls="nav-action-buttons"${tip("DNS quick links")}>${icon("menu")}</button>
          <kbd aria-hidden="true">/</kbd>
          <div id="nav-action-buttons" class="pointer-events-none flex items-center justify-end gap-1 transition-[filter] duration-200 ease-out" role="navigation" aria-label="Cloudflare">
            ${shortcuts.map(([href,label]) => `<a href="${href}" hidden>${label}</a>`).join("")}
            ${search}
          </div>
        </div>
        <nav aria-label="Account">${session}</nav></div>
      </div>
    </header>
    <div class="mx-auto flex w-full flex-1 flex-col">
    <div class="cf-doc-layout flex flex-1 lg:grid lg:grid-cols-[var(--nb-sidebar-width)_minmax(0,1fr)]">
      <div class="flex min-w-0 flex-1 flex-col lg:col-start-2 lg:row-start-1"><div class="flex min-w-0 flex-1">
      <main class="min-w-0 flex-1" id="main-content" tabindex="-1"><div class="mx-auto px-4 pt-6 pb-12 lg:px-6 max-w-(--nb-content-max)">
        <nav class="min-w-0 text-xs font-medium pb-2" aria-label="Breadcrumb">${home}<span>/</span><a href="#_top">DNS</a></nav>
        <div id="_top">${flash}
          <div class="mt-6 flex flex-wrap items-center gap-3"><h1 class="text-foreground mb-0 leading-tight">${title}</h1>${readOnly ? glyph("eye","Read-only") : ""}</div>
          <nav class="not-prose -ml-2 flex flex-wrap items-center gap-y-1 text-[0.8125rem] mt-3" aria-label="Page actions">
            <a href="#dns-records">${row ? "Manage DNS" : "View websites"}</a><a href="#reference">API</a>
          </nav>
          ${docsSections(sections)}
          <article class="docs-content max-w-none"><section id="dns-records" tabindex="-1">${body}</section>
            <section id="reference" tabindex="-1"><h2>Reference</h2>
              <p>An A record maps a host name to an IPv4 address.</p>
              <code class="cf-endpoint">GET /client/v4/zones${row ? "/" + esc(row.id) + "/dns_records" : ""}</code>
            </section>
          </article>
        </div>
      </div></main>
      <aside class="sticky top-14 cf-toc"><div class="pt-6 pr-6 pb-8 pl-8"><div class="toc-container">
        <h2 class="text-foreground mb-2 text-sm font-semibold" id="nb-on-this-page">On this page</h2>
        <nav aria-labelledby="nb-on-this-page"><ul>${links}</ul></nav></div></div></aside>
      </div></div>
      <aside class="border-border relative sticky top-14 hidden lg:col-start-1 lg:row-start-1 max-h-[calc(100vh-3.5rem)] w-(--nb-sidebar-width) shrink-0 flex-col overflow-y-auto border-r lg:flex" id="desktop-sidebar">
        <div class="flex-1"><nav class="flex-1 pb-12 max-lg:pb-8" aria-label="DNS">
          <div class="bg-background z-10 px-4 pb-3 lg:sticky lg:top-0"><a href="#_top"><span>DNS</span></a>
            <div class="relative mb-0"><input type="search" aria-label="Filter navigation" placeholder="Filter sidebar" autocomplete="off"></div>
          </div>
          <ul>${links}</ul><p role="status" hidden>No sections found</p>
        </nav></div>
      </aside>
    </div></div>
  </div>`
}
