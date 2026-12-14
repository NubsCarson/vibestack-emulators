import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

const json = path => JSON.parse(readFileSync(new URL("../emulators/"+path,import.meta.url),"utf8"))
const post = body => ({method:"POST",body:JSON.stringify(body),headers:{"content-type":"application/json"}})

function provenance() {
  const pin = json("projects.json").find(project => project.id==="thenetwork")
  const source = json("data/network/source.json")
  assert.equal(source.repository,pin.repo)
  assert.equal(source.revision,pin.revision)
  assert.equal(source.license,"MIT")
  const hashes = json("sources.json")
  for (const file of source.files) {
    assert.match(file.sha256,/^[a-f0-9]{64}$/)
    assert.match(file.gitBlob,/^[a-f0-9]{40}$/)
    const known = hashes["thenetwork/"+file.path]
    if (known) assert.equal(file.gitBlob,known,file.path)
  }
  const license = readFileSync(new URL("../emulators/data/network/LICENSE",import.meta.url))
  assert.equal(createHash("sha256").update(license).digest("hex"),source.files.find(f=>f.path==="LICENSE").sha256)
}

async function jobs(api,request) {
  const green = "/ats/greenhouse/v1/boards/willow/jobs"
  const listing = (await api(green+"?content=true")).jobs
  assert.equal(listing.length,5)
  assert.deepEqual(listing[0].departments,[{name:"Engineering"}])
  assert.equal((await api(green)).jobs[0].content,undefined)
  assert.equal((await api(green.replace("willow","unknown"))).meta.total,0)
  const detail = await api(listing[0].absolute_url)
  assert.equal(detail.job.title,listing[0].title)
  assert.equal(detail.acceptingApplications,false)
  await api(green+"/400001/applications",post({}),405)
  const lever = (await api("/ats/lever/v0/postings/tideline"))[0]
  assert.equal(lever.categories.team,"Engineering")
  assert.equal((await api(lever.applyUrl)).job.id,lever.id)
  const ashby = "/ats/ashby/posting-api/job-board/bluejay"
  const board = await api(ashby+"?includeCompensation=true")
  assert.equal(board.apiVersion,"1")
  assert.ok(board.jobs[0].compensation.compensationTierSummary)
  assert.equal((await api(ashby)).jobs[0].compensation,undefined)
  const indeed = await api("/jobs/indeed/v1/search?l=San+Francisco&q=software+engineer&limit=2")
  assert.equal(indeed.total,1)
  assert.equal(indeed.jobs[0].city,"sf")
  const page = n=>api("/jobs/adzuna/v1/api/jobs/us/search/"+n+"?results_per_page=1&what=react")
  assert.equal((await page(1)).count,10)
  const ad = (await page(2)).results[0]
  assert.notEqual(ad.id,(await page(1)).results[0].id)
  assert.equal((await api(ad.redirect_url)).job.id,ad.id)
  const yc = await api("/jobs/yc/v1/jobs?city=nyc&limit=2&page=2")
  assert.equal(yc.page,2)
  assert.ok(yc.jobs.every(job=>job.city==="nyc" || job.remote))
  assert.equal(yc.jobs.length,2)
  assert.equal((await api("/exchange/upwork/v1/jobs?category=design")).total,5)
  const upwork = await api("/exchange/upwork/graphql",post({query:"{ marketplaceJobPostingsSearch { totalCount } }",
    variables:{marketPlaceJobFilter:{searchExpression_eq:"react",pagination_eq:{first:1}}}}))
  assert.equal(upwork.data.marketplaceJobPostingsSearch.edges.length,1)
  assert.equal(upwork.data.marketplaceJobPostings.totalCount,5)
  const wellfound = await api("/jobs/wellfound/graphql",post({query:"{ jobs { title } }",variables:{city:"miami",keywords:"engineer"}}))
  assert.ok(wellfound.data.jobs.length>0 && wellfound.data.jobs.every(j=>j.city==="miami"))
  const tasks = await api("/exchange/taskrabbit/v1/taskers?city=sf&skill=assembly")
  assert.equal(tasks.total,1)
  assert.equal(tasks.taskers[0].slug,"furniture-assembly")
  await api("/exchange/taskrabbit/v1/tasks",post({}),405)

  const rpc = (method,params={})=>post({jsonrpc:"2.0",id:"test-7",method,params})
  const path = "/mcp/jobs"
  const init = await request(path,rpc("initialize",{protocolVersion:"2025-03-26"}))
  assert.ok(init.headers.get("mcp-session-id"))
  assert.equal((await init.json()).result.serverInfo.name,"thenetwork-jobs-mcp-twin")
  await request(path,rpc("notifications/initialized"),202)
  const list = await api(path,rpc("tools/list"))
  assert.deepEqual(list.result.tools.map(t=>t.name),["search_jobs","get_job_details","get_job","list_ats_boards","get_job_changes"])
  const invoke = (name,args={})=>api(path,rpc("tools/call",{name,arguments:args}))
  const result = await invoke("search_jobs",{systems:["greenhouse"],location:"New York",query:"react"})
  assert.equal(result.id,"test-7")
  assert.deepEqual(result.result.structuredContent,JSON.parse(result.result.content[0].text))
  assert.equal(result.result.total_count,1)
  assert.equal(result.result.jobs[0].id,detail.job.id)
  for (const name of ["get_job","get_job_details"]) {
    const item = await invoke(name,{job_key:detail.job.id})
    assert.equal(item.result.job.title,detail.job.title)
    assert.equal((await invoke(name,{job_key:"missing"})).error.code,-32602)
  }
  assert.equal((await invoke("list_ats_boards")).result.boards.length,3)
  assert.deepEqual((await invoke("get_job_changes",{sinceIso:"2035-01-01T00:00:00Z"})).result.jobs,[])
  assert.equal((await invoke("draft_application")).error.code,-32601)
  assert.equal((await api(path,rpc("other"))).error.code,-32601)
}

async function discovery(api,request) {
  const hiring = await api("/jobs/hn/api/v1/search?query=hiring&tags=story&hitsPerPage=2")
  assert.equal(hiring.hits.length,2)
  const replies = await api(hiring.hits[0].url)
  assert.equal(replies.hits[0].story_id,hiring.hits[0].story_id)
  const search = "/discovery/hn/api/v1/search_by_date?tags=comment&city=sf&hitsPerPage=2"
  const hn = await api(search)
  assert.equal(hn.hits.length,2)
  assert.deepEqual(hn,await api(search))
  assert.ok(hn.hits[0].created_at_i >= hn.hits[1].created_at_i)
  assert.notEqual(hn.hits[0].objectID,(await api(search+"&page=1")).hits[0].objectID)
  assert.equal((await api("/discovery/hn?numericFilters=points%3E999999")).nbHits,0)
  const atom = await request("/discovery/arxiv?search_query=%3Cnote%3E%26&max_results=2&start=1")
  assert.match(atom.headers.get("content-type"),/^application\/atom\+xml/)
  const xml = await atom.text()
  assert.match(xml,/&lt;note&gt;&amp;/)
  assert.match(xml,/<opensearch:startIndex>1</)
  assert.equal(xml.match(/<entry>/g).length,2)
  const videos = await (await request("/discovery/youtube-rss?city=sf&max_results=2")).text()
  assert.equal(videos.match(/<yt:videoId>/g).length,2)
  assert.match(videos,/San Francisco/)
  const authors = await api("/discovery/openalex?filter=last_known_institutions.id:I180670191&per-page=2&sort=works_count:desc")
  assert.equal(authors.results.length,2)
  assert.equal(authors.meta.cost_usd,0)
  assert.ok(authors.results[0].works_count>=authors.results[1].works_count)
  assert.ok(authors.results.every(a=>a.affiliations[0].institution.id.endsWith("#I180670191")))
  const parks = await api("/public-events/nyc-parks.json?$limit=1")
  assert.equal(parks.length,1)
  assert.equal(parks[0].cost_free,"1")
  assert.equal((await api("/municipal/chicago.json"))[0].city,"chicago")
  assert.ok((await api("/discovery/opendata/sf"))[0].business_id.startsWith("SF-"))
  assert.deepEqual(await api("/discovery/opendata/__proto__"),[])
}

async function events(api,request) {
  const luma = await api("/events/luma/v1/calendar/list-events?city=sf&pagination_limit=1")
  assert.equal(luma.entries.length,1)
  assert.equal(luma.entries[0].event.timezone,"America/Los_Angeles")
  assert.equal((await api("/discovery/luma/san-francisco")).events[0].id,luma.entries[0].api_id)
  const org = await api("/events/eventbrite/v3/organizations/org-nyc/events/")
  assert.equal(org.pagination.object_count,3)
  assert.equal((await api("/discovery/eventbrite/nyc")).events[0].url,org.events[0].url)
  const graph = post({query:"{ eventSearch { count } }",variables:{filter:{city:"sf",query:"coffee"},first:1}})
  const meetup = (await api("/events/meetup/gql-ext",graph)).data.eventSearch
  assert.equal(meetup.count,1)
  assert.equal(meetup.edges[0].node.venue.city,"San Francisco")
  assert.ok((await api("/discovery/meetup",graph)).data.eventSearch.edges.length)
  assert.ok((await api("/discovery/meetup?city=nyc")).data.keywordSearch.edges.length)
  const partiful = (await api("/events/partiful/v1/events?city=nyc")).events[0]
  assert.equal((await api("/events/partiful/v1/events/"+partiful.id)).event.title,partiful.title)
  const response = await request("/discovery/partiful/e/"+partiful.id)
  assert.match(response.headers.get("content-security-policy"),/default-src 'none'/)
  const page = await response.text()
  const schema = JSON.parse(page.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1])
  assert.equal(schema.name,partiful.title)
  assert.equal(schema.identifier,partiful.id)
  assert.equal((await api(schema.url)).event.title,partiful.title)
  await api("/events/meetup/gql-ext",post({query:"mutation { eventSearch { count } }"}),400)
  await api("/events/luma/v1/events/create",post({}),405)
}

export async function network({request,api,state}) {
  provenance()
  const home = await request("/")
  const origin = new URL(home.url).origin
  const directory = await home.json()
  assert.equal(directory.mode,"read-only")
  assert.equal(directory.paths.OBSERVATORY_TILE_URL,"/tiles/{z}/{x}/{y}.png")
  for (const path of directory.examples) {
    const response = await request(path)
    assert.equal(response.headers.get("access-control-allow-origin"),null)
    if (response.headers.get("content-type")==="image/png") { await response.body.cancel();continue }
    const text = await response.text()
    for (const match of text.matchAll(/(?:href="|"(?:url|eventUrl|id|absolute_url|hostedUrl|applyUrl|redirect_url|works_api_url)":"|<id>)(https?:\/\/[^"<>]+)/g))
      assert.equal(new URL(match[1]).origin,origin,path)
  }
  for (const [path,query] of Object.entries(directory.queries)) await api(path,post(query))
  await jobs(api,request)
  await discovery(api,request)
  await events(api,request)
  const tile = "/tiles/0/0/0.png"
  const png = await request(tile)
  const bytes = Buffer.from(await png.arrayBuffer())
  assert.equal(bytes.toString("hex",0,8),"89504e470d0a1a0a")
  assert.equal(bytes.readUInt32BE(16),256)
  assert.equal(bytes.readUInt32BE(20),256)
  assert.equal((await request("/_mock"+tile,{method:"HEAD"})).headers.get("etag"),png.headers.get("etag"))
  await request(tile,{headers:{"if-none-match":png.headers.get("etag")}},304)
  await (await request("/tiles/0/1/0.png",{},404)).body.cancel()
  await api("/jobs/indeed/v1/search?app_key=unsupported",{},400)
  await api("/mcp/jobs",post({method:"tools/call",params:{arguments:{email:"unsupported"}}}),400)
  await api("/mcp/jobs",post({method:"x".repeat(16384)}),400)
  await api("/mcp/jobs",{method:"POST",body:"{}"},400)
  await api("/",{headers:{cookie:"demo-only"}},400)
  await api("/",{headers:{origin:"https://outside.invalid"}},403)
  await api("/unknown",{},404)
  assert.deepEqual(Object.keys(await state()),["requests"])
}
