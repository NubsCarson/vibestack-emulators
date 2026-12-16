import assert from "node:assert/strict"

const post = body => ({method:"POST",body:JSON.stringify(body),headers:{"content-type":"application/json"}})
const signed = (body,headers) => ({...post(body),headers:{"content-type":"application/json",...headers}})
const jsonLd = page => JSON.parse(page.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1])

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
  assert.ok(yc.jobs.every(job=>job.salaryMinCents===12000000 && job.salaryMaxCents===18500000 && job.salaryCurrency==="USD"))
  const design = await api("/exchange/upwork/v1/jobs?category=design")
  assert.equal(design.total,5)
  assert.deepEqual(design.jobs[0].skills,[{name:"design"},{name:"web"},{name:"research"}])
  const founders = await api("/jobs/yc/cofounders?city=New+York%2C+NY&technical=true")
  assert.ok(founders.total>0 && founders.profiles.every(p=>p.technical && (p.city==="nyc" || p.remoteOk)))
  const founder = founders.profiles.find(p=>p.city==="nyc")
  assert.equal((await api(founder.url)).profile.id,founder.id)
  await api("/jobs/yc/cofounders/missing",{},404)
  const intro = {profileId:founder.id,message:"Building local tools; open to a coffee chat?"}
  assert.deepEqual(await api("/jobs/yc/intros",post({...intro,message:" "}),400),{error:"invalid_intro",field:"message"})
  await api("/jobs/yc/intros",post({...intro,profileId:"missing"}),404)
  const sent = (await api("/jobs/yc/intros",post(intro),201)).intro
  assert.equal(sent.status,"pending")
  assert.equal((await api("/jobs/yc/intros",post(intro),409)).error,"intro_exists")
  assert.deepEqual((await api("/jobs/yc/intros")).intros,[sent])
  assert.equal((await api("/jobs/yc/intros",{},200,"isolated")).total,0)
  const bid = {jobId:design.jobs[0].id,coverLetter:"I can deliver this design in two weeks.",chargeRateCents:65000}
  const upworkAuth = {authorization:"Bearer sim-upwork-token"}
  assert.equal((await api("/exchange/upwork/proposals",post(bid),401)).error,"unauthorized")
  await api("/exchange/upwork/proposals",signed({...bid,chargeRateCents:0},upworkAuth),400)
  await api("/exchange/upwork/proposals",signed({...bid,jobId:"missing"},upworkAuth),404)
  await api("/exchange/upwork/proposals",signed(bid,{authorization:"Bearer live-token"}),400)
  const proposal = (await api("/exchange/upwork/proposals",signed(bid,upworkAuth),201)).proposal
  assert.equal(proposal.status,"submitted")
  await api("/exchange/upwork/v1/proposals",signed(bid,upworkAuth),409)
  assert.deepEqual((await api("/exchange/upwork/proposals",{headers:upworkAuth})).proposals,[proposal])
  const pros = await api("/exchange/thumbtack/v1/pros?city=us--ca--san-francisco&category=cleaning")
  assert.equal(pros.total,1)
  assert.equal(pros.pros[0].city,"sf")
  assert.equal((await api(pros.pros[0].url)).pro.businessName,pros.pros[0].businessName)
  assert.equal((await api("/exchange/thumbtack/v1/pros?city=sf&category=plumbing")).total,0)
  await api("/exchange/thumbtack/v1/pros/missing",{},404)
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
  assert.equal((await init.json()).result.serverInfo.name,"jobs-mcp-emulator")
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
  const repos = await api("/discovery/github/search/repositories?q=agents+language:TypeScript&sort=stars&per_page=2")
  assert.equal(repos.total_count,6)
  assert.equal(repos.items.length,2)
  assert.ok(repos.items.every(r=>r.language==="TypeScript") && repos.items[0].stargazers_count>=repos.items[1].stargazers_count)
  assert.equal((await api("/discovery/github/search/repositories?q=agents+language:Haskell")).total_count,0)
  assert.deepEqual((await api("/discovery/github/search/repositories",{},422)).errors,[{resource:"Search",field:"q",code:"missing"}])
  const edgar = await api("/discovery/sec/LATEST/search-index?q=%22Chicago%22&forms=D")
  assert.equal(edgar.hits.total.value,1)
  assert.equal(edgar.hits.hits[0]._source.biz_states[0],"IL")
  assert.deepEqual(edgar.aggregations.form_filter.buckets,[{key:"D",doc_count:1}])
  assert.equal((await api("/discovery/sec?q=Chicago&forms=ZZZ")).hits.total.value,0)
  const charities = await api("/discovery/propublica/api/v2/search.json?q=demo&state%5Bid%5D=NY")
  assert.equal(charities.total_results,3)
  assert.ok(charities.organizations.every(o=>o.state==="NY" && /^\d{2}-\d{7}$/.test(o.strein)))
  const charity = await api("/discovery/propublica/api/v2/organizations/"+charities.organizations[0].ein+".json")
  assert.equal(charity.organization.name,charities.organizations[0].name)
  await api("/discovery/propublica/api/v2/organizations/1.json",{},404)
  const services = await api("/discovery/propublica/api/v2/search.json?ntee%5Bid%5D=5")
  assert.ok(services.total_results===6 && services.organizations.every(o=>o.ntee_code==="P20"))
  assert.ok((await api("/discovery/propublica/api/v2/search.json?ntee%5Bid%5D=7")).organizations.every(o=>o.ntee_code==="S20"))
  assert.equal((await api("/discovery/propublica/api/v2/search.json?ntee%5Bid%5D=8")).total_results,0)
  const trials = "/discovery/clinicaltrials/api/v2/studies?filter.overallStatus=RECRUITING&countTotal=true&pageSize=2"
  const first = await api(trials)
  assert.equal(first.totalCount,6)
  assert.ok(first.studies.every(s=>s.protocolSection.statusModule.overallStatus==="RECRUITING"))
  const second = await api(trials+"&pageToken="+first.nextPageToken)
  assert.notEqual(second.studies[0].protocolSection.identificationModule.nctId,first.studies[0].protocolSection.identificationModule.nctId)
  const nct = first.studies[0].protocolSection.identificationModule.nctId
  assert.deepEqual(await api("/discovery/clinicaltrials/api/v2/studies/"+nct),first.studies[0])
  assert.match(await (await request("/discovery/clinicaltrials/api/v2/studies?pageSize=1001",{},400)).text(),/pageSize/)
  const licenses = await api("/discovery/nys_sla/resource/9s3h-dpkz.json?city=Brooklyn&$limit=2")
  assert.equal(licenses.length,2)
  assert.deepEqual(Object.keys(licenses[0]),["licensepermitid","premisescounty","type","class","description","legalname","dba",
    "actualaddressofpremises","city","statename","zipcode","originalissuedate","lastissuedate","effectivedate","expirationdate",
    "legacyserialnumber","georeference"])
  assert.match(licenses[0].expirationdate,/^\d{4}-\d{2}-\d{2}T00:00:00\.000$/)
  assert.equal(licenses[0].georeference.type,"Point")
  assert.equal((await api("/discovery/nys_sla?city=brooklyn")).length,0)
  assert.equal((await api("/discovery/nys_sla?$q=grocery")).length,3)
  assert.equal((await api("/discovery/nys_sla?premises=x",{},400)).code,"query.soql.no-such-column")
  const where = await api("/discovery/nys_sla?$where="+encodeURIComponent("city = 'Brooklyn' AND legalname like '%Market%'"))
  assert.deepEqual(where.map(r=>[r.city,r.description]),[["Brooklyn","Grocery Store"]])
  assert.equal((await api("/discovery/nys_sla?$where="+encodeURIComponent("city != 'Brooklyn'"))).length,6)
  assert.equal((await api("/discovery/nys_sla?$where="+encodeURIComponent("borough = 'Kings'"),{},400)).code,"query.soql.no-such-column")
  assert.equal((await api("/discovery/nys_sla?$where="+encodeURIComponent("city = Brooklyn"),{},400)).code,"query.compiler.malformed")
  const ordered = await api("/discovery/nys_sla?$order="+encodeURIComponent("city DESC, class"))
  assert.deepEqual(ordered.slice(0,3).map(r=>[r.city,r.class]),[["New York","0081"],["New York","0252"],["New York","0340"]])
  const pending = await api("/discovery/nys_sla_pending/resource/f8i8-k2gm.json?$order=received_date%20DESC")
  assert.equal(pending.length,6)
  assert.ok(pending[0].received_date>=pending[1].received_date && pending[0].application_id.startsWith("NA-"))
  assert.deepEqual(await api("/discovery/nys_sla_pending",{headers:{"x-app-token":"sim-socrata-app-token"}}),await api("/discovery/nys_sla_pending"))
  await api("/discovery/nys_sla_pending",{headers:{"x-app-token":"live-app-token"}},400)
  const posts = await api("/discovery/reddit/r/nyc/new.json?limit=2")
  assert.equal(posts.kind,"Listing")
  assert.equal(posts.data.children.length,2)
  assert.ok(posts.data.children.every(p=>p.kind==="t3" && p.data.subreddit==="nyc"))
  const rest = await api("/discovery/reddit/r/nyc/new.json?limit=2&after="+posts.data.after)
  assert.equal(rest.data.children.length,1)
  assert.equal(rest.data.after,null)
  assert.equal((await api("/discovery/reddit/search.json?q=cofounder+chicago")).data.dist,1)
  for (const name of ["_underscored","x","name-with-dash","a".repeat(22)])
    assert.deepEqual(await api("/discovery/reddit/r/"+name+"/new.json",{},404),{message:"Not Found",error:404})
  const synthesized = await api("/discovery/reddit/r/AskExampleCity/new.json?limit=5")
  assert.equal(synthesized.data.dist,3)
  assert.ok(synthesized.data.children.every(p=>p.data.subreddit==="AskExampleCity" && p.data.permalink.startsWith("/r/AskExampleCity/comments/")))
  assert.deepEqual(await api("/discovery/reddit/r/AskExampleCity/hot.json?limit=5"),synthesized)
}

async function events(api,request) {
  const luma = await api("/events/luma/v1/calendar/list-events?city=sf&pagination_limit=1")
  assert.equal(luma.entries.length,1)
  assert.equal(luma.entries[0].event.timezone,"America/Los_Angeles")
  assert.equal((await api("/discovery/luma/san-francisco")).events[0].id,luma.entries[0].api_id)
  const briteAuth = {headers:{authorization:"Bearer sim-eventbrite-token"}}
  const org = await api("/events/eventbrite/v3/organizations/org-nyc/events/",briteAuth)
  assert.equal(org.pagination.object_count,3)
  assert.deepEqual(await api("/events/eventbrite/v3/organizations/org-nyc/events/?token=sim-eventbrite-token"),org)
  assert.equal((await api("/events/eventbrite/v3/organizations/org-nyc/events/",{},401)).error,"NO_AUTH")
  assert.equal((await api("/events/eventbrite/v3/organizations/org-nyc/events/",{headers:{authorization:"Bearer live-token"}},401)).error,"INVALID_AUTH")
  assert.equal((await api("/discovery/eventbrite/nyc")).events[0].url,org.events[0].url)
  await api("/events/eventbrite/v3/organizations/org-nowhere/events/",briteAuth,404).then(body=>assert.deepEqual(body,
    {status_code:404,error_description:"The organization you requested does not exist.",error:"NOT_FOUND"}))
  for (const city of ["Chicago, IL","us--il--chicago"]) {
    const found = await api("/events/meetup/gql-ext",post({query:"{ eventSearch { count } }",variables:{filter:{location:city}}}))
    assert.equal(found.data.eventSearch.count,3)
    assert.ok(found.data.eventSearch.edges.every(e=>e.node.venue.city==="Chicago"))
  }
  for (const path of ["/web/luma/new-orleans-la","/web/eventbrite/d/la--new-orleans/events"]) await request(path,{},404)
  assert.ok((await api("/exchange/thumbtack/v1/pros?city="+encodeURIComponent("New Orleans, LA"))).pros.some(p=>p.city!=="la"))
  const prefixed = await api("/discovery/meetup?city="+encodeURIComponent("us--ny--new york"))
  assert.deepEqual(prefixed.data.keywordSearch.edges.map(e=>e.node.result.id),["meetup-nyc-1","meetup-nyc-2","meetup-nyc-3"])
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
  const schema = jsonLd(page)
  assert.equal(schema.name,partiful.title)
  assert.equal(schema.identifier,partiful.id)
  assert.equal((await api(schema.url)).event.title,partiful.title)
  assert.match((await api("/events/meetup/gql-ext",post({query:"mutation { eventSearch { count } }"}))).errors[0].message,/Field 'eventSearch' in type 'Mutation' is undefined/)
  const create = "mutation($input: CreateEventInput!) { createEvent(input: $input) { event { id title eventUrl } errors { message code field } } }"
  const input = {groupUrlname:"sf-builders",title:"Demo agents night",description:"Local demo",startDateTime:"2026-12-20T02:00:00Z",duration:"PT2H"}
  const meetupAuth = {authorization:"Bearer sim-meetup-token"}
  assert.equal((await api("/events/meetup/gql-ext",post({query:create,variables:{input}}),401)).data,null)
  const bad = await api("/events/meetup/gql-ext",signed({query:create,variables:{input:{...input,groupUrlname:"nowhere"}}},meetupAuth))
  assert.deepEqual(bad.data.createEvent,{event:null,errors:[{message:"Group not found",code:"INVALID_ARGUMENT",field:"groupUrlname"}]})
  await api("/events/meetup/gql-ext",signed({query:create,variables:{input:{...input,title:"Draft",publishStatus:"DRAFT"}}},meetupAuth))
  const made = (await api("/events/meetup/gql",signed({query:create,variables:{input}},meetupAuth))).data.createEvent
  assert.deepEqual(made.errors,[])
  const listed = await api("/events/meetup/gql-ext",post({query:"{ eventSearch { count } }",variables:{filter:{city:"sf",query:"agents"}}}))
  assert.deepEqual(listed.data.eventSearch.edges.map(e=>e.node.id),[made.event.id])
  assert.equal((await api(made.event.eventUrl)).event.title,input.title)
  const lumaAuth = {"x-luma-api-key":"sim-luma-api-key"}
  const lumaEvents = path => "/events/luma/v1/events/"+path
  const draft = {name:"Demo rooftop meetup",start_at:"2026-12-21T01:00:00.000Z",timezone:"America/Chicago",geo_address_json:{type:"manual",address:"1 Example Plaza, Chicago, IL"}}
  assert.deepEqual(await api(lumaEvents("create"),post(draft),401),{message:"Missing x-luma-api-key header"})
  await api(lumaEvents("create"),signed(draft,{"x-luma-api-key":"live-luma-key"}),400)
  assert.deepEqual(await api(lumaEvents("create"),signed({...draft,timezone:"Mars/Base"},lumaAuth),400),{message:"timezone must be an IANA time zone"})
  const {id} = await api(lumaEvents("create"),signed(draft,lumaAuth))
  assert.match(id,/^evt-/)
  const calendar = async () => (await api("/events/luma/v1/calendars/events/list?city=chicago",{headers:lumaAuth})).entries
  const created = (await calendar()).find(e=>e.api_id===id).event
  assert.equal(created.timezone,"America/Chicago")
  assert.equal(created.name,draft.name)
  assert.equal((await api("/events/luma/v1/calendars/events/list?city=chicago",{},200,"isolated")).entries.some(e=>e.api_id===id),false)
  const guests = async (query="") => (await api(lumaEvents("guests/list?event_id="+id+query),{headers:lumaAuth})).entries
  const [guest] = await guests()
  assert.equal(guest.approval_status,"approved")
  assert.ok(guest.id.startsWith("gst-") && guest.user_id && guest.user_name && guest.registered_at && !("event_id" in guest))
  assert.deepEqual(guest.event_tickets,[])
  await api(lumaEvents("guests/update-status"),signed({event_id:id,guest_id:guest.id,status:"maybe"},lumaAuth),400)
  await api(lumaEvents("guests/update-status"),signed({event_id:id,guest_id:"gst-missing",status:"declined"},lumaAuth),404)
  assert.deepEqual(await api(lumaEvents("guests/update-status"),signed({event_id:id,guest_id:guest.user_email,status:"declined"},lumaAuth)),{})
  assert.equal((await guests()).find(g=>g.user_email===guest.user_email).approval_status,"declined")
  assert.deepEqual((await guests("&approval_status=declined")).map(g=>g.user_email),[guest.user_email])
  await api(lumaEvents("guests/list?event_id="+id+"&approval_status=maybe"),{headers:lumaAuth},400)
  const guestPage = await api(lumaEvents("guests/list?event_id="+id+"&pagination_limit=2"),{headers:lumaAuth})
  assert.ok(guestPage.has_more && guestPage.entries.length===2)
  const last = await api(lumaEvents("guests/list?event_id="+id+"&pagination_limit=2&pagination_cursor="+guestPage.next_cursor),{headers:lumaAuth})
  assert.ok(!last.has_more && last.entries.length===1 && !("next_cursor" in last))
  const second = (await api(lumaEvents("create"),signed({...draft,name:"Demo second meetup"},lumaAuth))).id
  assert.deepEqual(await api(lumaEvents("update"),signed({event_id:id,name:"Demo rooftop meetup, renamed"},lumaAuth)),{})
  assert.equal((await calendar()).find(e=>e.api_id===id).event.name,"Demo rooftop meetup, renamed")
  await api(lumaEvents("cancel/request"),signed({event_id:"evt-missing"},lumaAuth),404)
  const cancel = await api(lumaEvents("cancel/request"),signed({event_id:id},lumaAuth))
  assert.deepEqual({...cancel,cancellation_token:undefined},{cancellation_token:undefined,is_paid:false,guest_count:2})
  await api(lumaEvents("cancel"),signed({event_id:id,cancellation_token:"wrong"},lumaAuth),400)
  assert.deepEqual(await api(lumaEvents("cancel"),signed({event_id:id,cancellation_token:cancel.cancellation_token},lumaAuth)),{})
  assert.equal((await calendar()).some(e=>e.api_id===id),false)
  const third = (await api(lumaEvents("create"),signed({...draft,name:"Demo third meetup"},lumaAuth))).id
  assert.notEqual(third,second)
  assert.deepEqual((await calendar()).filter(e=>[second,third].includes(e.api_id)).map(e=>e.event.name),["Demo second meetup","Demo third meetup"])
  await api(lumaEvents("cancel"),signed({event_id:id,cancellation_token:cancel.cancellation_token},lumaAuth),404)
  const html = async path => {
    const page = await request(path)
    assert.match(page.headers.get("content-type"),/^text\/html/)
    return jsonLd(await page.text())
  }
  const lumaPage = await html("/web/luma/nyc")
  assert.equal(lumaPage["@type"],"ItemList")
  assert.equal(lumaPage.itemListElement.length,3)
  assert.equal((await html(new URL(lumaPage.itemListElement[0].url).pathname)).identifier,lumaPage.itemListElement[0].item.identifier)
  const brite = await html("/web/eventbrite/d/ny--new-york/events")
  assert.match(brite.itemListElement[0].url,/\/web\/eventbrite\/e\/[a-z0-9-]+-tickets-eventbrite-nyc-1$/)
  assert.equal((await html(new URL(brite.itemListElement[0].url).pathname)).identifier,"eventbrite-nyc-1")
  assert.equal((await html("/web/partiful/e/"+partiful.id)).identifier,partiful.id)
  for (const path of ["/web/luma/atlantis","/web/eventbrite/e/missing","/web/partiful/e/luma-nyc-1"])
    assert.match((await request(path,{},404)).headers.get("content-type"),/^text\/html/)
}

async function venues(bare,request,origin) {
  const places = "/google/places/v1/places"
  const keyed = /^\/(?:google\/places|venues\/google)\/v1\/places/
  const api = (path,options={},...rest) => bare(path,keyed.test(path) ? {...options,headers:{"x-goog-api-key":"local-places-key",...options.headers}} : options,...rest)
  const center = {latitude:40.7284,longitude:-74.0001}
  const circle = {center,radius:300}
  const masked = (payload,fields) => ({...post(payload),headers:{"content-type":"application/json","x-goog-fieldmask":fields}})
  const nearby = await api(places+":searchNearby",masked({
    locationRestriction:{circle},includedTypes:["coffee_shop"],excludedTypes:["bar"],maxResultCount:1
  },"places.id,places.displayName.text"))
  const id = "gp_nyc_bleecker_roasters"
  assert.deepEqual(nearby.places,[{id,displayName:{text:"Demo Bleecker Roasters"}}])
  const detail = await api(places+"/"+id)
  assert.deepEqual(detail.location,center)
  assert.equal(detail.currentOpeningHours.openNow,true)
  assert.equal(detail.regularOpeningHours.periods.length,7)
  const alternate = await api("/venues/google/v1/places/"+id,{headers:{"x-goog-fieldmask":"id,currentOpeningHours.openNow"}})
  assert.deepEqual(alternate,{id,currentOpeningHours:{openNow:true}})
  const all = await api(places+":searchText",post({pageSize:20}))
  assert.equal(all.places.length,16)
  assert.ok(all.places.every(place=>place.displayName.text.startsWith("Demo ")))
  assert.ok(all.places.some(place=>place.businessStatus==="CLOSED_TEMPORARILY" && !place.currentOpeningHours.openNow))
  const match = await api(places+":searchText",post({textQuery:"Bleecker",locationBias:{circle}}))
  assert.deepEqual(match.places,[detail])
  await api(places+":searchNearby",post({locationRestriction:{circle:{center,radius:60000}}}),400)
  await api(places+":searchText",post({locationBias:{circle:{center:{latitude:91,longitude:0},radius:10}}}),400)
  await api(places+"/missing",{},404)
  assert.deepEqual(await api(places+"/"+id,{headers:{"x-goog-api-key":"demo-only","x-goog-fieldmask":"id"}}),{id})
  const live = "AIzaSy"+"0".repeat(33)
  assert.equal((await api("/venues/google/v1/places:searchNearby",{...post({locationRestriction:{circle}}),headers:{"content-type":"application/json","x-goog-api-key":live}},400)).error.details[0].reason,"API_KEY_INVALID")
  assert.equal((await api(places+":searchText?key="+live,post({textQuery:"coffee"}),400)).error.status,"INVALID_ARGUMENT")
  assert.deepEqual((await bare(places+":searchNearby",post({locationRestriction:{circle}}),403)).error,{code:403,message:"The request is missing a valid API key.",status:"PERMISSION_DENIED"})
  assert.equal((await bare(places+"/"+id+"?key=",{},403)).error.status,"PERMISSION_DENIED")
  assert.deepEqual(await bare(places+"/"+id+"?key=local-places-key"),await api(places+"/"+id))
  const yelp = "/venues/yelp/v3/businesses/"
  const coffee = await api(yelp+"search?categories=coffee&latitude=40.7284&longitude=-74.0001&radius=300&limit=1")
  const business = coffee.businesses[0]
  assert.equal(business.name,detail.displayName.text)
  assert.equal(business.distance,0)
  assert.equal(business.hours,undefined)
  assert.equal(new URL(business.image_url).origin,origin)
  const hours = await api(business.url)
  assert.equal(hours.hours[0].open.length,7)
  assert.equal(hours.hours[0].is_open_now,detail.currentOpeningHours.openNow)
  const next = await api(yelp+"search?categories=coffee&offset=1&limit=1")
  assert.notEqual(next.businesses[0].id,business.id)
  await api(yelp+"search?latitude=0",{},400)
  await api(yelp+"search?latitude=0&longitude=181",{},400)
  await api(yelp+"missing",{},404)
  const path = "/mcp/yelp"
  const rpc = (method,params={})=>post({jsonrpc:"2.0",id:22,method,params})
  const init = await request(path,rpc("initialize"))
  assert.ok(init.headers.get("mcp-session-id"))
  assert.equal((await init.json()).result.serverInfo.name,"yelp-mcp-twin")
  await request(path,rpc("notifications/initialized"),202)
  const list = await api(path,rpc("tools/list"))
  assert.deepEqual(list.result.tools.map(tool=>tool.name),["yelp_agent","yelp_venue_tiebreak"])
  const call = (name,args) => rpc("tools/call",{name,arguments:args})
  const query = call("yelp_agent",{natural_language_query:"Bleecker Roasters"})
  const data = (await api(path,query)).result
  assert.deepEqual(JSON.parse(data.content[0].text),data.structuredContent)
  assert.deepEqual(data.structuredContent.business,hours)
  const tie = await api(path,call("yelp_venue_tiebreak",{name:"Bleecker Roasters",city:"New York"}))
  assert.equal(tie.result.structuredContent.rating,business.rating)
  const sse = await request(path,{...query,headers:{...query.headers,accept:"text/event-stream"}})
  assert.match(sse.headers.get("content-type"),/^text\/event-stream/)
  const line = (await sse.text()).split("\n")[1]
  assert.deepEqual(JSON.parse(line.slice("data: ".length)).result,data)
  assert.equal((await api(path,call("yelp_agent",{venueId:"missing"}))).error.code,-32602)
  assert.equal((await api(path,call("unsupported",{}))).error.code,-32602)
  await api("/venues/yelp/v3/businesses",post({}),405)
  const google = {"x-goog-api-key":"sim-google-places-api-key"}
  const fusion = {authorization:"Bearer sim-yelp-api-key"}
  const mcp = {authorization:"Bearer sim-yelp-mcp-key"}
  const marked = (options,headers) => ({...options,headers:{...options.headers,...headers}})
  const nearbyBody = post({locationRestriction:{circle}})
  assert.deepEqual(await api(places+"/"+id,{headers:google}),detail)
  assert.deepEqual((await api(places+":searchNearby",marked(nearbyBody,google))).places[0],detail)
  assert.deepEqual((await api(places+":searchText",marked(post({textQuery:"Bleecker"}),
    {"x-goog-api-key":"mock-twin-google-places-key"}))).places,[detail])
  assert.deepEqual(await api(business.url,{headers:fusion}),hours)
  assert.deepEqual((await api(yelp+"search?categories=coffee",{headers:fusion})).businesses[0].name,business.name)
  assert.deepEqual((await api(path,marked(query,mcp))).result,data)
  const meetupQuery = post({query:"{ eventSearch { count } }",variables:{filter:{city:"sf",query:"coffee"},first:1}})
  for (const [target,options,token] of [
    ["/events/meetup/gql-ext",meetupQuery,"sim-meetup-token"],
    ["/discovery/meetup?city=nyc",{},"sim-meetup-token"],
    ["/jobs/indeed/v1/search?q=engineer",{},"sim-indeed-token"],
    ["/exchange/taskrabbit/v1/taskers?skill=assembly",{},"sim-taskrabbit-token"],
    ["/exchange/upwork/v1/jobs?city=nyc",{},"sim-upwork-token"],
    ["/exchange/thumbtack/v1/pros?city=sf",{},"sim-thumbtack-token"],
    ["/discovery/github/search/repositories?q=maps",{},"sim-github-token"]
  ]) {
    assert.deepEqual(await api(target,marked(options,{authorization:"Bearer "+token})),await api(target,options))
    assert.deepEqual(await api(target,marked(options,{authorization:"Bearer "+token+"-invalid"}),400),
      {error:"Use synthetic fixtures without credentials"})
  }
  const allEvents = "/events/eventbrite/v3/organizations/all/events/"
  assert.deepEqual(await api(allEvents,{headers:{authorization:"Bearer sim-eventbrite-token"}}),await api(allEvents+"?token=sim-eventbrite-token"))
  for (const options of [{headers:{authorization:"Bearer sim-eventbrite-token-invalid"}},{headers:{"x-api-key":"sim-eventbrite-token"}}])
    assert.deepEqual(await api(allEvents+"?token=sim-eventbrite-token",options,401),{status_code:401,error:"INVALID_AUTH",error_description:"The OAuth token you provided was invalid."})
  assert.equal((await api(allEvents+"?token=sim-eventbrite-token-invalid",{},401)).error,"INVALID_AUTH")
  const adzuna = "/jobs/adzuna/v1/api/jobs/us/search/1?what=react"
  assert.deepEqual(await api(adzuna+"&app_id=sim-adzuna-app-id&app_key=sim-adzuna-app-key"),await api(adzuna))
  for (const query of ["&app_id=live-id&app_key=sim-adzuna-app-key","&app_id=sim-adzuna-app-id&app_id=sim-adzuna-app-id"])
    assert.deepEqual(await api(adzuna+query,{},400),{error:"Use synthetic fixtures without credentials"})
  for (const [target,options] of [
    [places+"/"+id, marked(post({}),google)],
    [places+"/"+id+"?api_key=invalid", {headers:google}],
    [places+"/"+id, {headers:{...google,"x-api-key":"invalid"}}],
    [places+"/"+id, {headers:fusion}],
    [business.url, {headers:{authorization:"Bearer invalid"}}],
    [business.url, {headers:mcp}],
    [business.url, {headers:{...fusion,cookie:"invalid"}}],
    [path, marked(query,fusion)],
    [path, marked(query,{authorization:"Bearer invalid"})],
    ["/mcp/jobs", marked(query,mcp)],
    ["/__control/state", {headers:google}],
    ["/__control/reset", marked(post({}),mcp)]
  ]) assert.deepEqual(await api(target,options,400),{error:"Use synthetic fixtures without credentials"})
}

export async function discoveryService({request,api,state}) {
  const home = await request("/")
  const origin = new URL(home.url).origin
  const directory = await home.json()
  assert.equal(directory.mode,"synthetic")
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
  await venues(api,request,origin)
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
  const local = origin.replace("127.0.0.1","localhost")
  const board = await (await fetch(local+"/ats/greenhouse/v1/boards/willow/jobs",{headers:{"x-vibestack-namespace":"desk"}})).json()
  assert.ok(board.jobs.every(job=>job.absolute_url.startsWith(local+"/")))
  await api("/unknown",{},404)
  assert.deepEqual(Object.keys(await state()),["requests"])
}
