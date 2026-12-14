import { nowMs, seed } from "./fixtures.ts"
import { jsonResponse } from "./http.ts"
import { DISCOVERY_CITIES } from "./cities.ts"

const day = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString()
const floating = (ms: number) => iso(ms).slice(0, 10) + "T00:00:00.000"
const words = (q: string) => q.toLowerCase().replace(/["()]/g, " ").split(/[\s,+]+/).filter(t => t.length >= 2 && !/^(?:and|or|not)$/.test(t))
const hits = (hay: string, tokens: readonly string[]) => tokens.every(t => hay.toLowerCase().includes(t))
const int = (raw: string | null, fallback: number) => raw === null || raw.trim() === "" ? fallback : Number(raw)
const topics = [
  ["agents", "TypeScript", "Local-first agent coordination toolkit"],
  ["civic-data", "Python", "Open data pipelines for neighborhood services"],
  ["maps", "Rust", "Vector tile server for small city maps"],
] as const

function github(url: URL) {
  const q = url.searchParams.get("q")
  if (!q?.trim()) return jsonResponse({ message: "Validation Failed", errors: [{ resource: "Search", field: "q", code: "missing" }],
    documentation_url: "https://docs.github.com/v3/search", status: "422" }, 422)
  const perPage = int(url.searchParams.get("per_page"), 30)
  const page = int(url.searchParams.get("page"), 1)
  if (!Number.isInteger(perPage) || perPage < 1 || !Number.isInteger(page) || page < 1)
    return jsonResponse({ message: "Validation Failed", errors: [{ resource: "Search", field: "per_page", code: "invalid" }],
      documentation_url: "https://docs.github.com/v3/search", status: "422" }, 422)
  const qualifiers = [...q.matchAll(/(\w+):("[^"]+"|\S+)/g)].map(([, key, value]) => [key!.toLowerCase(), value!.replaceAll('"', "").toLowerCase()] as const)
  const tokens = words(q.replace(/\w+:("[^"]+"|\S+)/g, " "))
  const items = DISCOVERY_CITIES.flatMap((city, i) => topics.map(([topic, language, description], j) => {
    const n = i * topics.length + j + 1
    const owner = "demo-" + city.code + "-lab"
    const name = topic + "-" + city.code
    const base = url.origin + "/discovery/github/repos/" + owner + "/" + name
    return { id: 880_000 + n, node_id: "R_demo" + n, name, full_name: owner + "/" + name, private: false,
      owner: { login: owner, id: 770_000 + i, type: "Organization", url: url.origin + "/discovery/github/users/" + owner, html_url: url.origin + "/discovery/github/" + owner },
      html_url: url.origin + "/discovery/github/" + owner + "/" + name, description: description + " in " + city.label + ".",
      fork: false, url: base, created_at: iso(nowMs - (400 + n) * day), updated_at: iso(nowMs - n * day), pushed_at: iso(nowMs - n * day),
      homepage: null, size: 1200 + n * 10, stargazers_count: 40 + ((n * 37 + seed) % 400), watchers_count: 40 + ((n * 37 + seed) % 400),
      language, forks_count: 3 + (n % 20), open_issues_count: n % 9, topics: [topic, city.code], visibility: "public",
      default_branch: "main", location: city.locationLabel, score: 1 }
  }))
  const matched = items.filter(r => hits(`${r.name} ${r.description} ${r.topics.join(" ")}`, tokens) && qualifiers.every(([key, value]) =>
    key === "language" ? r.language.toLowerCase() === value : key === "topic" ? r.topics.includes(value)
      : key === "stars" ? matchesRange(r.stargazers_count, value) : key === "user" || key === "org" ? r.owner.login === value : true))
  const sort = url.searchParams.get("sort")
  const sign = url.searchParams.get("order") === "asc" ? -1 : 1
  if (sort === "stars") matched.sort((a, b) => sign * (b.stargazers_count - a.stargazers_count))
  if (sort === "updated") matched.sort((a, b) => sign * (Date.parse(b.updated_at) - Date.parse(a.updated_at)))
  const size = Math.min(perPage, 100)
  return jsonResponse({ total_count: matched.length, incomplete_results: false, items: matched.slice((page - 1) * size, page * size) })
}

function matchesRange(value: number, range: string) {
  const [, op, num] = /^(>=|<=|>|<)?(\d+)$/.exec(range) ?? []
  if (num === undefined) return true
  const n = Number(num)
  return op === ">" ? value > n : op === ">=" ? value >= n : op === "<" ? value < n : op === "<=" ? value <= n : value === n
}

function sec(url: URL) {
  const forms = (url.searchParams.get("forms") ?? "").split(",").map(f => f.trim().toUpperCase()).filter(Boolean)
  const start = Date.parse(url.searchParams.get("startdt") ?? "")
  const end = Date.parse(url.searchParams.get("enddt") ?? "")
  const from = int(url.searchParams.get("from"), 0)
  if (!Number.isInteger(from) || from < 0) return jsonResponse({ error: "Invalid from parameter" }, 400)
  const tokens = words(url.searchParams.get("q") ?? "")
  const filings = DISCOVERY_CITIES.flatMap((city, i) => (["D", "8-K", "S-1"] as const).map((form, j) => {
    const cik = String(1_900_000 + i * 10 + j).padStart(10, "0")
    const adsh = cik + "-26-" + String(100 + j).padStart(6, "0")
    const name = "Demo " + city.label + " " + ["Ventures", "Robotics", "Health"][j] + " Inc."
    const fileDate = iso(nowMs - (i * 3 + j + 1) * 7 * day).slice(0, 10)
    return { _index: "edgar_file", _id: adsh + ":primary_doc.xml", _score: 1, _source: {
      ciks: [cik], display_names: [name + "  (CIK " + cik + ")"], form, root_forms: [form], file_date: fileDate,
      file_type: form, file_description: form === "D" ? "Notice of Exempt Offering of Securities" : null, adsh,
      period_ending: form === "8-K" ? fileDate : null, biz_locations: [city.locationLabel], biz_states: [city.state],
      inc_states: ["DE"], sics: [["6770", "3569", "8000"][j]], items: form === "8-K" ? ["8.01"] : [], xsl: null, sequence: 1,
      file_num: ["021-" + (400000 + i * 10 + j)], film_num: [String(26_000_000 + i * 10 + j)], schema_version: null } }
  }))
  const matched = filings.filter(({ _source: f }) => (!forms.length || forms.includes(f.form)) &&
    (!Number.isFinite(start) || Date.parse(f.file_date) >= start) && (!Number.isFinite(end) || Date.parse(f.file_date) <= end) &&
    hits(`${f.display_names.join(" ")} ${f.biz_locations.join(" ")} ${f.file_description ?? ""}`, tokens))
  const buckets = (key: (f: typeof filings[number]["_source"]) => readonly string[]) =>
    [...Map.groupBy(matched.flatMap(h => key(h._source)), x => x)].map(([k, v]) => ({ key: k, doc_count: v.length }))
  return jsonResponse({ took: 4, timed_out: false, _shards: { total: 50, successful: 50, skipped: 0, failed: 0 },
    hits: { total: { value: matched.length, relation: "eq" }, max_score: matched.length ? 1 : null, hits: matched.slice(from, from + 100) },
    aggregations: { form_filter: { doc_count_error_upper_bound: 0, sum_other_doc_count: 0, buckets: buckets(f => f.root_forms) },
      biz_states_filter: { doc_count_error_upper_bound: 0, sum_other_doc_count: 0, buckets: buckets(f => f.biz_states) } } })
}

const nonprofits = DISCOVERY_CITIES.flatMap((city, i) => (["P20", "A50", "S20"] as const).map((ntee, j) => {
  const ein = 990_100_000 + i * 10 + j
  return { ein, strein: String(ein).slice(0, 2) + "-" + String(ein).slice(2), name: "DEMO " + city.label.toUpperCase() + " " + ["NEIGHBORHOOD SERVICES", "ARTS COLLECTIVE", "COMMUNITY FUND"][j],
    sub_name: "DEMO " + city.label.toUpperCase(), city: city.label.toUpperCase(), state: city.state, ntee_code: ntee, raw_ntee_code: ntee,
    subseccd: 3, has_subseccd: true, have_filings: true, have_extracts: true, have_pdfs: false, score: 1 }
}))

const nteeGroups: Record<string, string> = { 1: "A", 2: "B", 3: "CD", 4: "EFGH", 5: "IJKLMNOP", 6: "Q", 7: "RSTUVW", 8: "X", 9: "Y", 10: "Z" }

function propublica(url: URL, path: string) {
  const detail = /\/organizations\/(\d+)\.json$/.exec(path)?.[1]
  if (detail) {
    const org = nonprofits.find(o => o.ein === Number(detail))
    if (!org) return jsonResponse({ status: "404", error: "Not Found" }, 404)
    return jsonResponse({ organization: { id: org.ein, ein: org.ein, name: org.name, careofname: null, address: "1 EXAMPLE PLAZA",
      city: org.city, state: org.state, zipcode: "00000", subsection_code: org.subseccd, ntee_code: org.ntee_code,
      guidestar_url: null, nccs_url: null, updated_at: iso(nowMs) }, filings_with_data: [{ ein: org.ein, tax_prd: 202512,
      tax_prd_yr: 2025, formtype: 0, pdf_url: null, updated: iso(nowMs), totrevenue: 250_000 + org.ein % 1000 * 100,
      totfuncexpns: 210_000, totassetsend: 120_000, totliabend: 20_000 }], filings_without_data: [], data_source: "local", api_version: 2 })
  }
  const state = url.searchParams.get("state[id]")?.toUpperCase() ?? ""
  const ntee = url.searchParams.get("ntee[id]") ?? ""
  const code = url.searchParams.get("c_code[id]") ?? ""
  const page = Math.max(0, int(url.searchParams.get("page"), 0) || 0)
  const q = url.searchParams.get("q") ?? ""
  const tokens = words(q)
  const matched = nonprofits.filter(o => (!state || o.state === state) && (!code || String(o.subseccd) === code) &&
    (!ntee || (nteeGroups[ntee] ?? "").includes(o.ntee_code[0]!)) && hits(`${o.name} ${o.city}`, tokens))
  return jsonResponse({ total_results: matched.length, num_pages: Math.ceil(matched.length / 25), cur_page: page, page_offset: page * 25,
    per_page: 25, search_query: q || null, selected_state: state || null, selected_ntee: ntee || null, selected_code: code || null,
    data_source: "local", api_version: 2, organizations: matched.slice(page * 25, page * 25 + 25) })
}

const statuses = ["RECRUITING", "NOT_YET_RECRUITING", "ACTIVE_NOT_RECRUITING"] as const
const studies = DISCOVERY_CITIES.flatMap((city, i) => (["Sleep Quality", "Community Exercise", "Digital Coaching"] as const).map((topic, j) => {
  const nctId = "NCT0" + String(7_000_000 + i * 10 + j)
  return { protocolSection: {
    identificationModule: { nctId, orgStudyId: "DEMO-" + city.code.toUpperCase() + "-" + (j + 1), briefTitle: topic + " Study in " + city.label,
      officialTitle: "A Synthetic Study of " + topic + " Among Adults in " + city.label, organization: { fullName: "Demo " + city.label + " Research Center", class: "OTHER" } },
    statusModule: { statusVerifiedDate: iso(nowMs).slice(0, 7), overallStatus: statuses[j]!, startDateStruct: { date: iso(nowMs - (j + 1) * 30 * day).slice(0, 10) },
      lastUpdatePostDateStruct: { date: iso(nowMs - j * day).slice(0, 10), type: "ACTUAL" } },
    sponsorCollaboratorsModule: { leadSponsor: { name: "Demo " + city.label + " Research Center", class: "OTHER" } },
    descriptionModule: { briefSummary: "Synthetic record evaluating " + topic.toLowerCase() + " for adults in " + city.label + "." },
    conditionsModule: { conditions: [topic === "Sleep Quality" ? "Insomnia" : topic === "Community Exercise" ? "Sedentary Behavior" : "Stress"], keywords: [topic.toLowerCase()] },
    designModule: { studyType: "INTERVENTIONAL", phases: ["NA"], enrollmentInfo: { count: 60 + j * 20, type: "ESTIMATED" } },
    contactsLocationsModule: { locations: [{ facility: "Demo " + city.label + " Research Center", status: statuses[j]!, city: city.label,
      state: city.stateFullName, zip: city.zip, country: "United States", geoPoint: { lat: city.lat, lon: city.lon } }] } }, hasResults: false }
}))

function clinicalTrials(url: URL, path: string) {
  const one = /\/studies\/(NCT\d{8})$/.exec(path)?.[1]
  if (one) {
    const study = studies.find(s => s.protocolSection.identificationModule.nctId === one)
    return study ? jsonResponse(study) : new Response("Study not found: " + one, { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } })
  }
  const text = (message: string) => new Response(message, { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } })
  const size = int(url.searchParams.get("pageSize"), 10)
  if (!Number.isInteger(size) || size < 0 || size > 1000) return text("pageSize: must be between 0 and 1000")
  const token = url.searchParams.get("pageToken")
  const offset = token === null ? 0 : /^p(\d+)$/.test(token) ? Number(token.slice(1)) : NaN
  if (!Number.isFinite(offset)) return text("pageToken: invalid page token")
  const wanted = (url.searchParams.get("filter.overallStatus") ?? "").split(/[,|]/).map(s => s.trim().toUpperCase()).filter(Boolean)
  const term = words([url.searchParams.get("query.term"), url.searchParams.get("query.cond")].filter(Boolean).join(" "))
  const where = words(url.searchParams.get("query.locn") ?? "")
  const matched = studies.filter(({ protocolSection: p }) => (!wanted.length || wanted.includes(p.statusModule.overallStatus)) &&
    hits(`${p.identificationModule.briefTitle} ${p.identificationModule.officialTitle} ${p.conditionsModule.conditions.join(" ")} ${p.descriptionModule.briefSummary}`, term) &&
    hits(p.contactsLocationsModule.locations.map(l => `${l.city} ${l.state} ${l.zip} ${l.country}`).join(" "), where))
  const page = matched.slice(offset, offset + (size || 10))
  const next = offset + page.length < matched.length ? { nextPageToken: "p" + (offset + page.length) } : {}
  return jsonResponse({ ...(url.searchParams.get("countTotal") === "true" ? { totalCount: matched.length } : {}), studies: page, ...next })
}

const places = [["New York", "New York", "10014", -74.0001, 40.7284], ["Brooklyn", "Kings", "11211", -73.9571, 40.7081], ["Buffalo", "Erie", "14202", -78.8784, 42.8864]] as const
const kinds = [["0252", "On-Premises Liquor", "Restaurant"], ["0081", "Grocery Store", "Market"], ["0340", "Wine & Beer", "Cafe"]] as const
const active = places.flatMap(([city, county, zipcode, lon, lat], i) => kinds.map(([cls, description, label], j) => ({
  licensepermitid: cls + "-26-" + (120_000 + i * 10 + j), premisescounty: county, type: "1", class: cls, description,
  legalname: "Demo " + city + " " + label + " LLC", dba: j === 1 ? "N/A" : "DEMO " + label.toUpperCase() + " " + (i + 1),
  actualaddressofpremises: (100 + j) + " Example St", city, statename: "New York", zipcode,
  originalissuedate: floating(nowMs - (300 + j) * day), lastissuedate: floating(nowMs - 30 * day), effectivedate: floating(nowMs - 30 * day),
  expirationdate: floating(nowMs + 700 * day), legacyserialnumber: String(6_100_000 + i * 10 + j),
  georeference: { type: "Point", coordinates: [lon + j / 1000, lat + j / 1000] } })))
const pending = places.flatMap(([city, county, zipcode, lon, lat], i) => kinds.slice(0, 2).map(([cls, description, label], j) => ({
  application_id: "NA-" + cls + "-26-" + (230_000 + i * 10 + j), premises_county: county, type: "1", class: String(Number(cls)), description,
  legalname: "DEMO " + city.toUpperCase() + " " + label.toUpperCase() + " LLC", actual_address_of_premises: (200 + j) + " Example Ave", city,
  state_name: "New York", zip_code: zipcode, received_date: iso(nowMs - (i * 2 + j + 1) * day).slice(0, 19) + ".000",
  status: j ? "IntakeComplete" : "UnderReview", georeference: { type: "Point", coordinates: [lon - j / 1000, lat - j / 1000] } })))

const soql = (code: string, message: string, data?: object) => jsonResponse({ code, error: true, message, ...data && { data } }, 400)
const clause = /^\s*(\w+)\s*(=|!=|<>|>=|<=|>|<|not\s+like|like)\s*'((?:[^']|'')*)'\s*(?:and\s+(?=\S)|$)/i
const likeRegex = (pattern: string) => new RegExp("^" + pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("%", ".*").replaceAll("_", ".") + "$", "s")
const compare = (value: string, op: string, literal: string) => {
  const c = value < literal ? -1 : value > literal ? 1 : 0
  return op === "=" ? c === 0 : op === "!=" || op === "<>" ? c !== 0 : op === "<" ? c < 0 : op === ">" ? c > 0 : op === "<=" ? c <= 0
    : op === ">=" ? c >= 0 : likeRegex(literal).test(value) === (op === "like")
}

function socrata(url: URL, rows: readonly Record<string, unknown>[]) {
  const columns = Object.keys(rows[0]!)
  const missing = (column: string) => soql("query.soql.no-such-column", "No such column: " + column, { column })
  const filters: [string, string, string][] = []
  for (const [key, value] of url.searchParams) {
    if (key === "run") continue
    if (key.startsWith("$") && !["$limit", "$offset", "$q", "$order", "$select", "$where"].includes(key))
      return soql("query.soql.invalid", "Unrecognized arguments [" + key.slice(1) + "]")
    if (!key.startsWith("$") && !columns.includes(key)) return missing(key)
    if (!key.startsWith("$")) filters.push([key, "=", value])
  }
  for (let rest = url.searchParams.get("$where") ?? ""; rest.trim(); ) {
    const m = clause.exec(rest)
    if (!m) return soql("query.compiler.malformed", "Could not parse SoQL query: " + rest.trim().slice(0, 80))
    const [whole, column, op, literal] = m as unknown as [string, string, string, string]
    if (!columns.includes(column)) return missing(column)
    if (typeof rows[0]![column] !== "string") return soql("query.soql.type-mismatch", "Type mismatch for column: " + column)
    filters.push([column, op.toLowerCase().replace(/\s+/, " "), literal.replaceAll("''", "'")])
    rest = rest.slice(whole.length)
  }
  const limit = int(url.searchParams.get("$limit"), 1000)
  const offset = int(url.searchParams.get("$offset"), 0)
  if (![limit, offset].every(n => Number.isInteger(n) && n >= 0))
    return soql("query.soql.type-mismatch", "$limit and $offset must be non-negative integers")
  const tokens = words(url.searchParams.get("$q") ?? "")
  const orderRaw = url.searchParams.get("$order")
  const order = orderRaw === null ? [] : orderRaw.split(",").map(part => /^\s*(\w+)(?:\s+(asc|desc))?\s*$/i.exec(part))
  if (order.some(o => !o)) return soql("query.compiler.malformed", "Could not parse SoQL $order: " + orderRaw)
  const unknown = order.find(o => !columns.includes(o![1]!))
  if (unknown) return missing(unknown[1]!)
  const matched = rows.filter(r => filters.every(([k, op, v]) => typeof r[k] === "string" && compare(r[k], op, v)) &&
    hits(Object.values(r).filter(v => typeof v === "string").join(" "), tokens))
  matched.sort((a, b) => order.reduce((d, o) => d || String(a[o![1]!]).localeCompare(String(b[o![1]!])) * (o![2]?.toUpperCase() === "DESC" ? -1 : 1), 0))
  const select = url.searchParams.get("$select")?.split(",").map(s => s.trim()).filter(s => columns.includes(s))
  return jsonResponse(matched.slice(offset, offset + limit).map(r => select?.length ? Object.fromEntries(select.map(k => [k, r[k]])) : r))
}

const subreddits = [...DISCOVERY_CITIES.map(c => [c.code === "sf" ? "sanfrancisco" : c.code === "la" ? "LosAngeles" : c.code, c.label] as const), ["startups", "startup founders"] as const]

function reddit(url: URL, path: string) {
  const listing = /^\/discovery\/reddit(?:\/r\/(\w+))?(?:\/(new|hot|top|search))?(?:\.json)?$/.exec(path)
  if (!listing) return null
  const sub = listing[1] ?? url.searchParams.get("subreddit") ?? undefined
  const entry = sub === undefined ? undefined : subreddits.find(([name]) => name.toLowerCase() === sub.toLowerCase())
  if (sub !== undefined && !entry) return jsonResponse({ message: "Not Found", error: 404 }, 404)
  const limit = Math.max(1, Math.min(100, int(url.searchParams.get("limit"), 25) || 25))
  const tokens = words(url.searchParams.get("q") ?? "")
  const posts = subreddits.filter(s => !entry || s === entry).flatMap(([name, label], i) =>
    ["Where do builders meet up in " + label + "?", "Weekly coworking thread for " + label, "Looking for a cofounder near " + label].map((title, j) => {
      const id = (36 ** 5 + (i * 3 + j) * 7919 + seed).toString(36)
      const permalink = "/r/" + name + "/comments/" + id + "/" + title.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") + "/"
      return { kind: "t3", data: { id, name: "t3_" + id, subreddit: name, subreddit_name_prefixed: "r/" + name, title,
        selftext: "Synthetic post about meeting people in " + label + ".", author: "demo_" + name.toLowerCase() + "_" + (j + 1),
        created_utc: Math.floor((nowMs - (i * 3 + j + 1) * 3_600_000) / 1000), score: 12 + j * 5, ups: 12 + j * 5, num_comments: 3 + j,
        permalink, url: url.origin + "/discovery/reddit" + permalink, is_self: true, over_18: false, link_flair_text: null } }
    })).filter(p => hits(`${p.data.title} ${p.data.selftext}`, tokens)).sort((a, b) => b.data.created_utc - a.data.created_utc)
  const after = url.searchParams.get("after")
  const start = after ? posts.findIndex(p => p.data.name === after) + 1 : 0
  const children = posts.slice(start, start + limit)
  const more = start + limit < posts.length
  return jsonResponse({ kind: "Listing", data: { after: more ? children.at(-1)!.data.name : null, dist: children.length,
    modhash: "", geo_filter: "", children, before: null } })
}

export function research(url: URL): Response | null {
  const path = url.pathname.replace(/\/+$/, "") || "/"
  const [, source, rest = ""] = /^\/discovery\/(github|sec|propublica|clinicaltrials|nys_sla_pending|nys_sla|reddit)(\/.*)?$/.exec(path) ?? []
  if (source === "github" && ["", "/search/repositories"].includes(rest)) return github(url)
  if (source === "sec" && ["", "/LATEST/search-index"].includes(rest)) return sec(url)
  if (source === "propublica" && /^(?:|\/api\/v2\/search\.json|\/api\/v2\/organizations\/\d+\.json)$/.test(rest)) return propublica(url, path)
  if (source === "clinicaltrials" && /^(?:|\/api\/v2\/studies(?:\/NCT\d{8})?)$/.test(rest)) return clinicalTrials(url, path)
  if (source === "nys_sla" && ["", "/resource/9s3h-dpkz.json"].includes(rest)) return socrata(url, active)
  if (source === "nys_sla_pending" && ["", "/resource/f8i8-k2gm.json"].includes(rest)) return socrata(url, pending)
  if (source === "reddit") return reddit(url, path)
  return null
}
