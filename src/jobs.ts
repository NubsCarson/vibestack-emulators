import { committed, shows } from "../gen/index.ts"
import { headlines, type Item, type Site } from "./catalog.ts"
import { choice, count, empty, esc, facts, field, glyph, icon, iconize, outcome, tip, withIcon, type IconName } from "./ui.ts"
import { emails, jobOf, jobResults, quote, receipts, resumes, type Workspace } from "./workspace.ts"

type Controls = {
  button(action: string, label: string, item: string): string
  form(action: string, label: string, fields?: string, style?: string): string
  hidden(name: string, value: string): string
  contact(row: Item): string
  brand: string, nav: string, run: string
}

export const logo = (company: string) =>
  `<span class="company-logo shade-${[...company].reduce((n,ch) => n + ch.charCodeAt(0),0) % 4}" aria-hidden="true">${esc(company[0])}</span>`
const split = (job: Item) => {
  const [place = "",workplace = "",kind = "",...about] = job.body.split(" · ")
  return { place, workplace, kind, about: about.join(" · ") }
}

// spec/index.md, "Story: Find and select"
export function jobList(rows: Item[], s: Workspace["state"], button: Controls["button"], run:string) {
  return `<ul class="jobs-search__results-list">${rows.map(job => {
    const {place,workplace,kind} = split(job)
    return `<li><div class="base-card job-search-card${s.selected === job.id ? " active" : ""}" data-job-id="${esc(job.id)}" data-place="${esc(place)}" data-workplace="${esc(workplace)}" data-kind="${esc(kind)}">
      <a class="base-card__full-link" href="/sites/linkedin/jobs/view/${esc(job.id)}/?run=${esc(run)}" aria-label="View ${esc(job.title)}" data-story='spec/index.md, "Story: Find and select"' data-quint="selectItem">${logo(job.author)}</a>
      <div class="base-search-card__info"><h3 class="base-search-card__title">${button("selectItem",job.title,job.id)}</h3><h4 class="base-search-card__subtitle">${esc(job.author)}</h4>
      <div class="base-search-card__metadata"><span class="job-search-card__location">${esc(place)} · ${esc(workplace)} · ${esc(kind)}</span>${committed(s,job.id) ? glyph("check","Applied","applied") : ""}</div></div></div></li>`
  }).join("")}</ul>`
}

// spec/index.md, "Story: Find and select"
export function jobsNav(c: Pick<Controls,"form"|"hidden">) {
  return iconize(c.form("search","Jobs",c.hidden("keywords","")),"Jobs","briefcase")
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Review and confirm"
export function jobsPage(site: Site, s: Workspace["state"], sub: string, c: Controls) {
  const keywords = `<input type="search" name="keywords" maxlength="160" value="${esc(s.query)}"${tip("Search by title, skill, or company")} placeholder="Search by title, skill, or company">`
  const search = iconize(c.form("search","Search",keywords,"search"),"Search","search")
  const shell = (content: string, extra = "") => `<div class="social ln-jobs${extra}"><header role="banner">${c.brand}${search}${c.nav}</header>${content}</div>`
  const found = jobResults(site,s)
  const list = (rows: Item[]) => jobList(rows,s,c.button,c.run)
  const id = sub.startsWith("jobs/view/") ? sub.split("/")[2] : s.selected
  const job = sub === "jobs/" ? undefined : jobOf(site,id)
  const filters = (rows: Item[]) => {
    const select = (key:"place"|"workplace"|"kind",label:string) => {
      const values = new Set(rows.map(item => split(item)[key]))
      return `<label class="filter"><span class="sr-only">${label}</span><select data-job-filter="${key}" aria-label="${label}">
        <option value="">${label}</option>${[...values].map(value => `<option>${esc(value)}</option>`).join("")}</select></label>`
    }
    return `<div class="filters filters--desktop" role="group" aria-label="Filter jobs">
      ${select("place","Location")}${select("kind","Job type")}${select("workplace","Remote")}
      <button type="button" class="filters__reset" disabled>Reset filters</button></div>`
  }
  if (!job) return shell(`<section class="jobs-list" aria-label="Jobs">${found.length ? filters(found) : ""}
    <div class="jobs-search__results-heading"><h1 class="results-context-header__context">Jobs${s.query ? " for " + esc(s.query) : ""}</h1>
    ${count("",found.length,"Jobs")}</div>${found.length ? list(found) : ""}
    <div class="jobs-empty"${found.length ? " hidden" : ""}>${empty("No matching jobs","briefcase")}</div>
    </section>`)

  const {place,workplace,kind,about} = split(job)
  const last = receipts(s).at(-1)
  const receipt = s.view === "receipt" && last?.target === job.id && shows(s,job.id,"item") ? quote(last) : undefined
  const pending = s.view === "review" && shows(s,job.id,"item") && s.pending ? quote({kind:"",target:"",text:s.pending,detail:""}) : undefined
  const details = (description: string) => {
    const [, email = "", phone = "", resume = ""] = description.split(" · ")
    const parts: [IconName,string,string][] = [["messages","Email address",email],["phone","Mobile phone number",phone],["file","Resume",resume]]
    return facts(parts)
  }
  const apply = () => {
    const fields = `${field("messages","Email address",`<select name="email" required>${emails.map(value => `<option>${esc(value)}</option>`).join("")}</select>`)}
      ${field("phone","Mobile phone number",'<input name="phone" type="tel" required maxlength="20" autocomplete="tel" value="+1 555 0100">')}
      ${choice("file","Resume","resume",resumes.map(value => [value,value]))}`
    return withIcon(c.form("review","Easy Apply",fields,"stack easy-apply"),"Easy Apply","arrow")
  }
  const stage = receipt
    ? `<section class="order receipt" aria-label="Application">${outcome("check","Application submitted",`<strong>${esc(receipt.title)}</strong>`)}${details(receipt.description)}
        <div class="decide">${withIcon(c.form("search","Done",c.hidden("keywords","")),"Done","check")}</div></section>`
    : pending
      ? `<section class="order" aria-label="Review your application">${iconize(c.button("selectItem","Cancel",job.id),"Cancel","close")}<h2>${esc(pending.title)}</h2>${details(pending.description)}
        ${withIcon(c.form("checkout","Submit application"),"Submit application","send")}</section>`
      : committed(s,job.id) ? `<p role="status" class="requested">${icon("check")}Applied</p>` : apply()
  const team = site.items.filter((row,i,rows) => rows.findIndex(other => other.author === row.author) === i
    && headlines[row.author]?.endsWith(" at " + job.author))
  const similar = found.filter(other => other.id !== job.id).slice(0,3)
  return shell(`<div class="jobs-view"><article class="job-view" aria-labelledby="job-title">
    <div class="top-card">${logo(job.author)}<span class="top-card__company">${esc(job.author)}</span>
      <h1 id="job-title" class="top-card-layout__title">${esc(job.title)}</h1>
      ${facts([["pin","Location",place],["globe","Workplace",workplace],["briefcase","Job type",kind]])}${stage}</div>
    <section class="description" aria-labelledby="about-job"><h2 id="about-job">About the job</h2><div class="description__text"><p>${esc(about)}</p></div>
      ${c.form("search","More jobs at " + job.author,c.hidden("keywords",job.author),"job-company-link")}</section>
    ${team.length ? `<section class="hiring-team" aria-labelledby="hiring-team"><h2 id="hiring-team">Meet the hiring team</h2>${team.map(c.contact).join("")}</section>` : ""}
    </article>${similar.length ? `<aside aria-label="Similar jobs"><h3>Similar jobs</h3>${list(similar)}</aside>` : ""}</div>`," job-detail")
}
