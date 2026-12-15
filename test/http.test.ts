// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
// spec/index.md, "Story: Review and confirm"
import { afterAll, beforeAll, expect, test } from "vitest"
import { request } from "node:http"
import { createHash } from "node:crypto"
import { startTwins } from "../src/server.ts"

let server: Awaited<ReturnType<typeof startTwins>>
beforeAll(async () => { server = await startTwins({port:0}) })
afterAll(async () => { await server.close() })
const post = (site:string, run:string, data:unknown, operation="actions", origin?:string) =>
  fetch(server.origin + "/api/" + site + "/" + operation + "?run=" + run,{
    method:"POST", body: JSON.stringify(data), redirect:"error",
    headers: { "content-type":"application/json", ...(origin ? {origin} : {}) }
  })
async function read(site:string, run:string) {
  return (await fetch(server.origin + "/api/" + site + "/state?run=" + run)).json() as Promise<{
    phase:string, version:string, history:unknown[], query:string, receipts:unknown[], view:string, pending:string, results:{id:string}[]
  }>
}
async function login(id:string, run:string) {
  expect((await post(id,run,{action:"signIn"})).status).toBe(200)
  expect((await post(id,run,{action:"verify",approved:true})).status).toBe(200)
}

test("all 17 services hold sign-in, approval, history and reset in their own run", async () => {
  const {sites} = await (await fetch(server.origin + "/api/catalog")).json() as {
    sites: { id:string, path:string, apiPath:string, actions:string[] }[]
  }
  expect(sites).toHaveLength(17)
  expect(new Set(sites.map(s => s.id)).size).toBe(17)
  for (const {id,path,apiPath,actions} of sites) {
    expect(path).toBe("/sites/" + id + "/")
    expect(apiPath).toBe("/api/" + id)
    expect(new Set(actions).size).toBe(actions.length)
    const initial = await read(id,"a")
    expect(initial.phase).toBe("guest")
    expect((await post(id,"a",{action:"verify",approved:true})).status).toBe(409)
    expect((await post(id,"a",{action:"search",q:"not signed in"})).status).toBe(403)
    expect((await post(id,"a",{action:"signIn",password:"test-canary"})).status).toBe(400)
    expect((await post(id,"a",{action:"signIn"},"actions","https://example.invalid")).status).toBe(403)
    expect(await read(id,"a")).toEqual(initial)
    await login(id,"a")
    expect((await post(id,"a",{action:"search",q:"<script>alert(1)</script>"})).status).toBe(200)
    const html = await (await fetch(server.origin + path + "?run=a")).text()
    expect(html).toContain("&lt;script&gt;")
    expect(html).not.toContain("<script>")
    expect(await read(id,"b")).toEqual({...initial,run:"b"})
    expect((await post(id,"a",{action:"unknown"})).status).toBe(422)
    expect((await post(id,"a",{},"reset")).status).toBe(200)
    expect((await post(id,"a",{},"reset")).status).toBe(200)
    expect(await read(id,"a")).toEqual(initial)
  }
}, 90000)

test("text posts on social profiles never reference a missing preview", async () => {
  for (const site of ["facebook","instagram","linkedin"]) {
    const run = "local-author"
    await login(site,run)
    const created = await post(site,run,{action:"post",detail:"Local note",text:"My <draft> text"})
    expect(created.status).toBe(200)
    const {results} = await created.json() as {results:{id:string,author:string}[]}
    const item = results.find(row => row.author === "You")?.id
    expect(item).toBeDefined()
    expect((await post(site,run,{action:"profile",item})).status).toBe(200)
    const response = await fetch(server.origin + "/sites/" + site + "/?run=" + run)
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain("My &lt;draft&gt; text")
    expect(html).not.toContain("/previews/" + item + ".svg")
    expect((await post(site,run,{},"reset")).status).toBe(200)
  }
},30000)

// spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
// spec/index.md, "Story: Review and confirm / A bill or a job application is committed once"
test("LinkedIn people and jobs have their own addresses and a job application is reviewed, confirmed and kept once", async () => {
  const run = "jobs"
  const origin = server.origin + "/sites/linkedin/"
  const page = (path: string) => fetch(origin + path + "?run=" + run,{redirect:"manual"})
  const submit = async (path: string, fields: Record<string,string>) => {
    const {version} = await read("linkedin",run)
    return fetch(origin + path + "?run=" + run,{method:"POST",redirect:"manual",body:new URLSearchParams({version,...fields})})
  }
  const where = (response: Response) => response.headers.get("location")
  const state = () => fetch(server.origin + "/api/linkedin/state?run=" + run).then(r => r.json()) as Promise<{
    view:string, selected:string, query:string, pending:string, address:string, receipts:unknown[],
    jobs:{id:string,applied:boolean,path:string}[], people:{handle:string,name:string,headline:string,path:string}[]
  }>
  expect((await page("in/maya-chen/")).status).toBe(200)
  expect((await state()).view).toBe("home")
  expect(where(await submit("in/maya-chen/",{operation:"signIn"}))).toBe("/sites/linkedin/in/maya-chen/?run=" + run)
  expect(where(await submit("in/maya-chen/",{operation:"verify",approved:"true"}))).toBe("/sites/linkedin/in/maya-chen/?run=" + run)
  const profile = await page("in/maya-chen/")
  expect(profile.status).toBe(200)
  expect(await profile.text()).toContain(`action="/sites/linkedin/in/maya-chen/?run=${run}"`)
  const opened = await state()
  expect(opened).toMatchObject({view:"profile",selected:"lantern",address:"/sites/linkedin/in/maya-chen/"})
  expect(opened.people.map(person => [person.handle,person.path])).toEqual([["maya-chen","/sites/linkedin/in/maya-chen/"],
    ["sam-rivera","/sites/linkedin/in/sam-rivera/"],["alex-morgan","/sites/linkedin/in/alex-morgan/"]])
  const {version} = await read("linkedin",run)
  await page("in/maya_chen")
  expect((await read("linkedin",run)).version).toBe(version)
  expect(where(await submit("in/maya-chen/",{operation:"follow",item:"lantern"}))).toBe("/sites/linkedin/in/maya-chen/?run=" + run)
  expect(where(await submit("in/maya-chen/",{operation:"search",q:""}))).toBe("/sites/linkedin/?run=" + run)
  for (const path of ["in/nobody/","jobs/view/missing/","jobs/search/","in/"]) expect((await page(path)).status).toBe(404)
  expect((await fetch(server.origin + "/sites/x/jobs/?run=" + run)).status).toBe(404)
  expect(where(await submit("",{operation:"search",keywords:"hybrid"}))).toBe("/sites/linkedin/jobs/?run=" + run)
  expect((await state()).jobs.map(job => job.id)).toEqual(["researcher","engineer"])
  expect(await (await page("jobs/")).text()).toContain("Frontend engineer")
  expect(where(await submit("jobs/",{operation:"selectItem",item:"engineer"}))).toBe("/sites/linkedin/jobs/view/engineer/?run=" + run)
  expect(where(await submit("jobs/view/engineer/",{operation:"review",email:"riley@example.test",phone:"555 0101",resume:"Riley_Park_Resume.pdf"})))
    .toBe("/sites/linkedin/jobs/view/engineer/?run=" + run)
  expect((await state()).pending).toContain("Harbor Analytics")
  expect((await page("jobs/view/engineer/")).status).toBe(200)
  expect((await state()).view).toBe("review")
  expect(where(await submit("jobs/view/engineer/",{operation:"checkout"}))).toBe("/sites/linkedin/jobs/view/engineer/?run=" + run)
  const applied = await state()
  expect(applied.receipts).toEqual([{title:"Frontend engineer",description:"Harbor Analytics · riley@example.test · 555 0101 · Riley_Park_Resume.pdf",total:0}])
  expect(applied.jobs.find(job => job.id === "engineer")).toMatchObject({applied:true,path:"/sites/linkedin/jobs/view/engineer/"})
  const again = {action:"review",email:"riley@example.test",phone:"555 0101",resume:"Riley_Park_Resume.pdf"}
  expect((await post("linkedin",run,{action:"selectItem",item:"engineer"})).status).toBe(200)
  const twice = await post("linkedin",run,again)
  expect([twice.status,await twice.json()]).toEqual([409,{error:"Already applied."}])
  expect((await post("linkedin",run,{action:"selectItem",item:"designer"})).status).toBe(200)
  for (const fields of [{email:"other@example.test"},{phone:"call me"},{resume:"Other.pdf"}])
    expect((await post("linkedin",run,{...again,...fields})).status).toBe(400)
  expect((await post("linkedin",run,{action:"profile",item:"designer"})).status).toBe(404)
  expect((await state()).receipts).toHaveLength(1)
  await post("linkedin",run,{},"reset")
  expect((await state()).jobs).toEqual([])
}, 30000)

test("read-only runs keep browsing and reject writes from forms, JSON and provider APIs, even after reset", async () => {
  const run = "restricted"
  const request = (path: string, data?: object | "DELETE") => fetch(server.origin + path,{
    method:data === "DELETE" ? "DELETE" : data ? "POST" : "GET",
    headers:{"content-type":"application/json","x-vibestack-namespace":run},
    ...(typeof data === "object" ? {body:JSON.stringify(data)} : {})
  })
  const policy = (readOnlySites: string[]) => request("/api/policy",{readOnlySites})
  for (const sites of [[],["x","missing"]]) expect((await policy(sites)).status).toBe(400)
  await login("craigslist",run)
  const version = (await read("craigslist",run)).version
  expect((await policy(["craigslist","x"])).status).toBe(200)
  const extra = await policy(["gmail","gcal","cloudflare"])
  expect(await extra.json()).toEqual({version:1,run,readOnlySites:["craigslist","x","gmail","gcal","cloudflare"]})
  const html = async (id:string) => (await request("/sites/" + id + "/")).text()
  expect(await html("craigslist")).not.toMatch(/Post listing|Publish a listing|Compose/)
  const form = await fetch(server.origin + "/sites/craigslist/?run=" + run,{
    method:"POST",body:new URLSearchParams({version,operation:"post",text:"Listing"})
  })
  expect(form.status).toBe(403)
  expect(await form.text()).toContain("read-only")
  expect((await post("craigslist",run,{action:"search",q:"bicycle"})).status).toBe(200)
  expect(await html("craigslist")).toContain("City bicycle")
  await post("craigslist",run,{action:"selectItem",item:"bike"})
  expect(await html("craigslist")).not.toMatch(/Reply to listing|Save<\/button>/)
  await post("craigslist",run,{action:"readMessage",item:"m1"})
  expect(await html("craigslist")).not.toContain("Your reply")
  const before = await read("craigslist",run)
  for (const action of ["post","compose","writeMessage","reply","save"]) {
    expect((await post("craigslist",run,{action,text:"Hi"})).status).toBe(403)
  }
  expect(await read("craigslist",run)).toEqual(before)
  const partial = await (await request("/api/providers")).json() as {routes:{id:string,methods:string[]}[]}
  expect(partial.routes.filter(route => route.methods.some(method => !method.startsWith("GET"))).map(route => route.id)).toEqual(["linkedin"])
  for (const id of ["gmail","x","gcal","cloudflare"]) await login(id,run)
  const raw = Buffer.from("To: maya.chen@example.test\r\nSubject: Test\r\n\r\nHello").toString("base64url")
  expect((await request("/gmail/v1/users/me/messages/send",{raw})).status).toBe(403)
  expect((await request("/2/tweets",{text:"News"})).status).toBe(403)
  expect((await request("/calendar/v3/calendars/primary/events/planning","DELETE")).status).toBe(403)
  expect((await request("/client/v4/zones/lantern/dns_records",{type:"A",name:"app",content:"192.0.2.4"})).status).toBe(403)
  expect((await request("/2/tweets/search/recent?query=lantern")).status).toBe(200)
  for (const id of ["gmail","x","gcal","cloudflare"]) expect((await read(id,run)).history).toEqual([])
  await post("craigslist",run,{},"reset")
  await login("craigslist",run)
  expect((await post("craigslist",run,{action:"post",text:"Listing"})).status).toBe(403)
  for (const [site,scope] of [["craigslist","unrestricted"],["linkedin",run]]) {
    await login(site,scope)
    expect((await post(site,scope,{action:"post",detail:"Listing",text:"Listing",category:"for sale",compensation:5})).status).toBe(200)
    expect((await read(site,scope)).history).toHaveLength(1)
  }
  expect((await policy(["linkedin"])).status).toBe(200)
  const providers = await (await request("/api/providers")).json() as {routes:{methods:string[]}[]}
  expect(providers.routes.flatMap(route => route.methods).every(method => method.startsWith("GET"))).toBe(true)
  const member = await read("linkedin",run)
  const blocked = await request("/rest/posts",{author:"urn:li:person:riley",commentary:"Blocked",visibility:"PUBLIC",lifecycleState:"PUBLISHED"})
  expect(blocked.status).toBe(403)
  expect(await read("linkedin",run)).toEqual(member)
  await login("instacart",run)
  expect((await post("instacart",run,{action:"search",q:"apples"})).status).toBe(200)
  const shopping = await html("instacart")
  expect(shopping).toContain('form="ic-add-apples"')
  expect(shopping).toContain('id="ic-add-apples"')
  expect((await policy(["instacart"])).status).toBe(200)
  const browsing = await html("instacart")
  expect(browsing).toContain('id="ic-item-apples"')
  expect(browsing).not.toMatch(/addToCart|ic-add-apples/)
  const locked = await read("instacart",run)
  expect((await post("instacart",run,{action:"addToCart",item:"apples"})).status).toBe(403)
  expect(await read("instacart",run)).toEqual(locked)
  expect((await post("instacart",run,{action:"selectItem",item:"apples"})).status).toBe(200)
  expect(await html("instacart")).not.toMatch(/addToCart|ic-add-apples/)
},30000)

// spec/index.md, "Story: Participate on a site / A classified listing names a local city, a category and a bounded compensation"
test("classified cities serve their own listings and posts carry a validated category and compensation", async () => {
  const run = "cities"
  const page = (path:string) => fetch(server.origin + "/sites/craigslist/" + path + "?run=" + run)
  for (const path of ["seattle/","portland","austin/post","sfbay/post",""]) expect((await page(path)).status).toBe(200)
  for (const path of ["atlantis/","post","seattle/post/more","seattle/posts"]) expect((await page(path)).status).toBe(404)
  expect((await fetch(server.origin + "/sites/gmail/seattle/?run=" + run)).status).toBe(404)
  expect((await fetch(server.origin + "/api/craigslist/state?city=atlantis&run=" + run)).status).toBe(404)
  await login("craigslist",run)
  const listed = async (city:string) => (await (await fetch(server.origin + "/api/craigslist/state?city=" + city + "&run=" + run)).json() as {
    city:string, results:{id:string,title:string,city:string,category:string,cents:number,body:string}[]
  })
  expect((await listed("seattle")).results.map(row => row.id)).toEqual(["kayak","roaster"])
  expect((await listed("sfbay")).results.every(row => row.city === "sfbay")).toBe(true)
  const listing = {action:"post",detail:"Bike rack",text:"Fits two bikes.",category:"for sale",compensation:40}
  const before = await read("craigslist",run)
  for (const change of [{category:"free stuff"},{category:""},{compensation:-1},{compensation:"1.5"},{compensation:1000000},{compensation:"forty"},{compensation:""},{detail:""}])
    expect((await post("craigslist",run + "&city=portland",{...listing,...change})).status).toBe(400)
  expect((await post("craigslist",run,{...listing,city:"portland"})).status).toBe(400)
  expect((await post("craigslist",run + "&city=atlantis",listing)).status).toBe(404)
  expect(await read("craigslist",run)).toEqual(before)
  const created = await post("craigslist",run + "&city=portland",listing)
  expect(created.status).toBe(200)
  const portland = await created.json() as Awaited<ReturnType<typeof listed>> & {history:unknown[]}
  expect(portland.city).toBe("portland")
  expect(portland.results[0]).toMatchObject({title:"Bike rack",city:"portland",category:"for sale",cents:4000,body:"portland · Fits two bikes. · for sale"})
  expect(portland.history.at(-1)).toEqual({kind:"post",target:"portland",text:"Fits two bikes.",detail:"Bike rack · for sale · 40"})
  expect((await listed("sfbay")).results.map(row => row.title)).not.toContain("Bike rack")
  const form = await fetch(server.origin + "/sites/craigslist/austin/post?run=" + run,{method:"POST",redirect:"manual",
    body:new URLSearchParams({operation:"post",detail:"Weekend gig",text:"Load a van.",category:"gigs",compensation:"60"})})
  expect([form.status,form.headers.get("location")]).toEqual([303,"/sites/craigslist/austin/?run=" + run])
  const austin = await (await page("austin/")).text()
  expect(austin).toMatch(/<div class="title">Weekend gig<\/div><div class="details"><div class="price">\$60\.00<\/div><div class="location">austin<\/div><div class="category">gigs<\/div>/)
  const refused = await fetch(server.origin + "/sites/craigslist/austin/post?run=" + run,{method:"POST",
    body:new URLSearchParams({operation:"post",detail:"Weekend gig",text:"Load a van.",category:"gigs",compensation:"sixty"})})
  expect(refused.status).toBe(400)
  expect(await refused.text()).toContain('name="compensation"')
  const searched = await fetch(server.origin + "/sites/craigslist/seattle/post?run=" + run,{method:"POST",redirect:"manual",body:new URLSearchParams({operation:"search",q:""})})
  expect(searched.headers.get("location")).toBe("/sites/craigslist/seattle/post?run=" + run)
  expect((await post("craigslist",run,{},"reset")).status).toBe(200)
},30000)

test("concurrent edits and stale pages cannot resurrect a reset session", async () => {
  await login("x","race")
  const version = (await read("x","race")).version
  const writes = Array.from({length:10},(_,i) => post("x","race",{action:"post",text:"news " + i,version}))
  const responses = await Promise.all(writes)
  expect(responses.filter(r => r.status === 200)).toHaveLength(1)
  expect(responses.filter(r => r.status === 409)).toHaveLength(9)
  expect((await read("x","race")).history).toHaveLength(1)
  expect((await read("facebook","race")).phase).toBe("guest")
  await post("x","race",{},"reset")
  expect((await post("x","race",{action:"post",text:"late",version})).status).toBe(409)
  expect((await read("x","race")).history).toEqual([])
}, 30000)

test("Taskrabbit category links each resolve to one bookable service and preserve a refused quote",async () => {
  const run = "services"
  const submit = (data:unknown) => post("taskrabbit",run,data)
  await login("taskrabbit",run)
  const html = await (await fetch(server.origin+"/sites/taskrabbit/?run="+run)).text()
  const parts = html.split('data-testid="get-help-today-container"')
  expect(parts).toHaveLength(2)
  const commands = (part:string) => Array.from(part.matchAll(/data-submit="tr-home" data-query="([^"]+)"/g),m => m[1].replaceAll("&amp;","&"))
  const links = commands(parts[0])
  expect(links).toHaveLength(70)
  const quick = commands(parts[1])
  expect(quick).toHaveLength(14)
  expect(new Set(quick).size).toBe(14)
  for (const q of quick) expect(links).toContain(q)
  const queries = new Set([...links,...quick])
  const ids = new Set<string>()
  for (const q of queries) {
    const response = await submit({action:"search",q})
    expect(response.status).toBe(200)
    const {results} = await response.json() as {results:{id:string,title:string,cents:number}[]}
    expect(results,q).toHaveLength(1)
    const {id,title,cents} = results[0]
    expect(title.toLowerCase()).toBe(q.toLowerCase())
    expect(cents).toBeGreaterThan(0)
    ids.add(id)
    expect((await submit({action:"selectItem",item:id})).status).toBe(200)
    const review = {action:"review",hours:"1",date:"2026-12-18",time:"10:30"}
    expect((await submit(review)).status).toBe(200)
    const reviewed = await read("taskrabbit",run)
    expect(JSON.parse(reviewed.pending)).toMatchObject({title,total:cents})
    expect(reviewed.receipts).toEqual([])
  }
  expect(ids.size).toBe(queries.size)
  const pending = await read("taskrabbit",run)
  expect((await submit({action:"review",date:"2026-12-18",time:"11:00",hours:"5"})).status).toBe(400)
  expect(await read("taskrabbit",run)).toEqual(pending)
  expect((await submit({action:"checkout"})).status).toBe(200)
  expect((await read("taskrabbit",run)).receipts).toEqual([JSON.parse(pending.pending)])
  expect((await submit({action:"checkout"})).status).toBe(409)
  expect((await submit({action:"reset"})).status).toBe(200)
  expect((await read("taskrabbit",run)).history).toEqual([])
  const assembly = "/sites/taskrabbit/services/furniture-assembly?run=" + run
  const serviceRows = [["Bed Assembly","6327"],["Bookshelf Assembly","6333"],["Chair Assembly","6335"],["Couch Assembly","6328"],["Desk Assembly","6330"],["Dresser Assembly","6329"],["Furniture Disassembly","2031"],["Wardrobe Assembly","6336"],["Table Assembly","6331"],["Patio Furniture Assembly","6801"]]
  const art = await (await fetch(server.origin + "/art/index.json")).json() as {service?:string,file:string,sha256:string,source:string}[]
  const photos = art.filter(row=>row.service)
  expect(photos.map(image=>image.service)).toEqual(serviceRows.map(row=>row[0]))
  const guest = await (await fetch(server.origin + assembly)).text()
  expect(guest).toContain('data-quint="signIn"')
  expect(guest).not.toContain('data-quint="selectItem"')
  await login("taskrabbit",run)
  const servicePage = await (await fetch(server.origin + assembly)).text()
  for (const [i,[name,number]] of serviceRows.entries()) {
    const path = "/sites/taskrabbit/book/" + number + "/details?run=" + run
    expect(servicePage).toContain('href="' + path + '"')
    const image = photos[i]
    expect(image.source).toBe("https://www.taskrabbit.com/services/furniture-assembly")
    expect(servicePage).toContain('src="/art/' + image.file + '"')
    const file = await fetch(server.origin + "/art/" + image.file)
    expect(file.headers.get("Content-Type")).toBe("image/webp")
    expect(createHash("sha256").update(new Uint8Array(await file.arrayBuffer())).digest("hex")).toBe(image.sha256)
    const result = await (await submit({action:"search",q:name})).json() as {results:{title:string,links:{item:string}}[]}
    expect(result.results).toMatchObject([{title:name,links:{item:path}}])
    expect((await fetch(server.origin + path)).status).toBe(200)
    expect((await submit({action:"review",hours:"2",date:"2026-12-18",time:"11:00"})).status).toBe(200)
    const quote = await read("taskrabbit",run)
    expect(JSON.parse(quote.pending)).toMatchObject({title:name,total:8400})
    expect(quote.receipts).toEqual([])
    expect((await fetch(server.origin + path)).status).toBe(200)
    expect(await read("taskrabbit",run)).toEqual(quote)
  }
  const lastQuote = await read("taskrabbit",run)
  expect((await fetch(server.origin + "/sites/taskrabbit/book/0000/details?run=" + run)).status).toBe(404)
  expect(await read("taskrabbit",run)).toEqual(lastQuote)
  expect((await submit({action:"reset"})).status).toBe(200)
  expect((await fetch(server.origin + assembly)).status).toBe(200)
  expect(await read("taskrabbit",run)).toMatchObject({phase:"guest",query:"",history:[]})
},90000)

test("no reply without an open thread, no payment without review, no repeat checkout", async () => {
  await login("gmail","mail")
  expect((await post("gmail","mail",{action:"reply",text:"Hi!"})).status).toBe(409)
  expect((await post("gmail","mail",{action:"writeMessage",item:"stranger@example.test",text:"Hi!"})).status).toBe(400)
  expect((await read("gmail","mail")).history).toHaveLength(0)
  await login("instacart","basket")
  const call = (data:unknown) => post("instacart","basket",data)
  expect((await call({action:"checkout"})).status).toBe(409)
  expect((await call({action:"addToCart",item:"missing"})).status).toBe(404)
  expect((await call({action:"addToCart",item:"apples",price:0})).status).toBe(400)
  expect((await call({action:"addToCart",item:"apples"})).status).toBe(200)
  const review = {action:"review",slot:"Today 4–6 pm"}
  expect((await call(review)).status).toBe(200)
  expect((await call({action:"addToCart",item:"milk"})).status).toBe(200)
  expect((await call({action:"checkout"})).status).toBe(409)
  expect((await call(review)).status).toBe(200)
  const pair = await Promise.all([call({action:"checkout"}),call({action:"checkout"})])
  expect(pair.map(r => r.status).sort()).toEqual([200,409])
  expect((await read("instacart","basket")).receipts).toMatchObject([{total:778}])
}, 30000)

// spec/index.md, "Story: Participate on a site / Only supported actions on valid local targets can be recorded"
// spec/index.md, "Story: Review and confirm"
test("other actions leave an open review intact", async () => {
  await login("uber","rides")
  const call = (data:unknown) => post("uber","rides",data)
  const ride = {action:"review",pickup:"Home",tier:"UberX"}
  expect((await call({action:"selectItem",item:"station"})).status).toBe(200)
  expect((await call(ride)).status).toBe(200)
  expect((await call({action:"checkout"})).status).toBe(200)
  expect((await call({action:"selectItem",item:"park"})).status).toBe(200)
  const before = await read("uber","rides")
  for (const [date,time] of [["2026-12-13","10:30"],["2026-12-32","14:30"],["2026-12-19","25:01"],["","11:22"],["2026-12-15",""]]) {
    expect((await call({...ride,date,time})).status).toBe(400)
    expect(await read("uber","rides")).toEqual(before)
  }
  expect((await call({...ride,date:"2026-12-19",time:"14:30"})).status).toBe(200)
  const quoted = await read("uber","rides")
  expect((await call({action:"cancelBooking"})).status).toBe(200)
  expect(await read("uber","rides")).toMatchObject({view:"review",pending:quoted.pending})
  expect((await read("uber","rides")).history).toHaveLength(2)
  expect((await call({action:"checkout"})).status).toBe(200)
  expect((await read("uber","rides")).history).toHaveLength(3)
  expect((await read("uber","rides")).receipts).toEqual([
    {title:"UberX ride",description:"Home → Penn Station",total:1625},
    {title:"UberX ride",description:"Home → Central Park Zoo · 2026-12-19 14:30",total:2150}
  ])
}, 30000)

test("malformed requests, ambiguous scopes and oversized inputs are refused",async () => {
  for (const scope of ["bad/name","a&run=b","%00","x".repeat(65)])
    expect((await post("google",scope,{action:"signIn"})).status).toBe(400)
  const url = server.origin + "/api/google/actions"
  expect((await fetch(url,{method:"POST",body:"{}"})).status).toBe(415)
  for (const data of [null,42,[],{action:"signIn",nested:{}},{action:"search",q:"a".repeat(1601)}])
    expect((await post("google","bad",data)).status).toBe(400)
  expect((await post("google","bad",{action:"search",q:"a".repeat(17000)})).status).toBe(413)
  expect((await post("google","bad",{action:"search",q:"solar",btnG:""})).status).toBe(400)
  for (const [site,body] of [["google","operation=search&btnG=surprise"],["google","operation=search&btnG=&btnI=Lucky"],
    ["google","operation=search&btnG=&btnG="],["google","operation=signIn&btnG="],["wikipedia","operation=search&btnG="]]) {
    const response = await fetch(server.origin + "/sites/" + site + "/?run=bad",{
      method:"POST",body:new URLSearchParams(body),redirect:"manual",headers:{origin:server.origin}
    })
    expect(response.status).toBe(400)
  }
  expect((await read("google","bad")).phase).toBe("guest")
})

test("provider requests and browser forms operate on the same scoped data",async () => {
  const run = "bridge"
  const send = async (path: string, data?: object | "DELETE", expected = 200, ns = run) => {
    const response = await fetch(server.origin + path,{
      headers:{"content-type":"application/json","x-vibestack-namespace":ns},
      method:data === "DELETE" ? "DELETE" : data ? "POST" : "GET",
      ...(typeof data === "object" ? {body:JSON.stringify(data)} : {})
    })
    expect(response.status,path).toBe(expected)
    return response.status === 204 ? null : response.json()
  }
  const html = async (id: string) => (await fetch(server.origin + "/sites/" + id + "/?run=" + run)).text()
  const { routes } = await send("/api/providers") as {routes:{id:string,base:string,example:string,source:string}[]}
  const original = ["gmail","gcal","cloudflare","x","youtube","spotify","wikipedia"]
  expect(routes.filter(route => original.includes(route.id))).toHaveLength(7)
  expect(routes).toHaveLength(17)
  expect(routes.map(route => route.id)).toEqual([...original,"craigslist","linkedin","tiktok","instagram","facebook","chase","instacart","uber","taskrabbit","google"])
  for (const {id,base} of routes) {
    await send(base,undefined,403)
    await login(id,run)
    await send(base,undefined,403,"other")
    await send(base + "?run=conflict",undefined,400)
  }
  const registry = await (await fetch(server.origin + "/registry?run=" + run)).text()
  expect(new Set(routes.map(route => route.base)).size).toBe(routes.length)
  for (const {id,base,example,source} of routes) {
    expect(source).toMatch(/^https:\/\//)
    const docs = new URL(source)
    expect([docs.username,docs.password,docs.port,docs.search]).toEqual(["","","",""])
    expect(docs.pathname).not.toBe("/")
    const address = new URL(example,server.origin)
    expect(address.origin).toBe(server.origin)
    expect(address.pathname === base || address.pathname.startsWith(base + "/")).toBe(true)
    const href = example + (example.includes("?") ? "&" : "?") + "run=" + run
    expect(registry).toContain('href="' + href.replaceAll("&","&amp;") + '"')
    expect(registry).toContain(source)
    const before = await read(id,run)
    expect(await send(example)).toBeTruthy()
    expect(await read(id,run)).toEqual(before)
  }
  const zip = (code:string) => "/bulkpost/v1/posting/zip/" + code + "/area"
  for (const [code,abbreviation] of [["94103","sfbay"],["78701","austin"],["97205","portland"],["98101","seattle"]])
    expect(await send(zip(code))).toMatchObject({apiVersion:1,data:{abbreviation},errors:[]})
  await send(zip("00000"),undefined,404)
  await send(zip("94"),undefined,400)
  const google = "/customsearch/v1?q=lantern"
  const first = await send(google + "&num=1") as {items:{link:string}[]}
  expect(first).toMatchObject({searchInformation:{totalResults:"2"},items:[{displayLink:"lantern.test"}]})
  const local = new URL(first.items[0].link)
  expect(local.origin).toBe(server.origin)
  expect(local.pathname).toBe("/sites/google/search/")
  expect(local.searchParams.get("run")).toBe(run)
  expect(await (await fetch(local)).text()).toContain("Lantern Observatory")
  expect((await read("google",run)).query).toBe("lantern.test")
  expect(await send(google + "&start=2&num=1")).toMatchObject({items:[{displayLink:"garden.test"}]})
  await send(google + "&num=11",undefined,400)
  await send(google + "&start=99",undefined,400)
  const info = "/v2/user/info/?fields=open_id,display_name,username,following_count,video_count"
  expect(await send(info)).toMatchObject({data:{user:{following_count:0,video_count:0}},error:{code:"ok"}})
  expect((await post("tiktok",run,{action:"follow",item:"sky"})).status).toBe(200)
  expect(await send(info)).toMatchObject({data:{user:{following_count:1,display_name:"Riley Park",username:"riley_park"}}})
  await send(info + ",unknown",undefined,400)
  const feed = "/v27.0/me/feed"
  const media = "/v27.0/17840000000000001/media"
  for (const [id,path] of [["facebook",feed],["instagram",media]]) {
    expect(await send(path)).toEqual({data:[]})
    await send(path + "?fields=__proto__",undefined,400)
    expect((await post(id,run,{action:"post",text:"Bridge entry"})).status).toBe(200)
    expect(await send(path)).toEqual({data:[{id:"local-0"}]})
    expect(await html(id)).toContain("Bridge entry")
  }
  expect(await send(feed + "?fields=id,message&limit=1")).toEqual({data:[{id:"local-0",message:"Bridge entry"}]})
  expect(await send(media + "?fields=caption,username,media_type"))
    .toEqual({data:[{id:"local-0",caption:"Bridge entry",media_type:"IMAGE",username:"riley_park"}]})
  await send(feed + "?limit=0",undefined,400)
  const article = {author:"urn:li:person:riley",commentary:"Planning the winter conference",visibility:"PUBLIC",lifecycleState:"PUBLISHED",
    distribution:{feedDistribution:"MAIN_FEED",targetEntities:[],thirdPartyDistributionChannels:[]},isReshareDisabledByAuthor:false}
  const posts = "/rest/posts"
  await send(posts,{...article,author:"urn:li:person:other"},400)
  await send(posts,{...article,visibility:"CONNECTIONS"},400)
  await send(posts,{...article,distribution:{feedDistribution:"MAIN_FEED",targetEntities:[{}]}},400)
  await send(posts,{...article,isReshareDisabledByAuthor:true},400)
  expect((await read("linkedin",run)).history).toEqual([])
  const published = await fetch(server.origin + posts + "?run=" + run,{
    headers:{"content-type":"application/json"},method:"POST",body:JSON.stringify(article)
  })
  expect(published.status).toBe(201)
  const id = "urn:li:share:1000000"
  expect(published.headers.get("x-restli-id")).toBe(id)
  expect(await published.text()).toBe("")
  expect(await html("linkedin")).toContain(article.commentary)
  expect(await send(posts + "/" + encodeURIComponent(id))).toMatchObject({id,author:article.author,commentary:article.commentary})
  expect(await send(posts + "?author=urn%3Ali%3Aperson%3Ariley&q=author")).toMatchObject({elements:[{id}],paging:{total:1}})
  await send(posts + "/" + encodeURIComponent(id + "1"),undefined,404)
  const checking = "/accounts/demo-checking/balances"
  const statement = (amount:string) => ({id:"demo-checking",items:[{currency:"USD",balances:[{type:"INTERIM_AVAILABLE",amount}]}]})
  expect(await send(checking)).toMatchObject(statement("250.00"))
  for (const data of [{action:"selectItem",item:"power"},{action:"review",date:"2026-12-18"},{action:"checkout"}])
    expect((await post("chase",run,data)).status).toBe(200)
  expect(await send(checking)).toMatchObject(statement("185.80"))
  expect(await html("chase")).toContain("185.80")
  await send("/accounts/missing/balances",undefined,404)
  const retailers = "/idp/v1/retailers?postal_code="
  expect(await send(retailers + "94103&country_code=US")).toEqual({retailers:[{retailer_key:"harbor-market",name:"Harbor Market"}]})
  expect(await send(retailers + "H3Z2Y7&country_code=CA")).toEqual({retailers:[]})
  await send(retailers + "94103&country_code=CA",undefined,400)
  const products = "/v1.2/products?latitude="
  expect(await send(products + "40.75&longitude=-73.99")).toMatchObject({
    products:[{display_name:"UberX",capacity:4},{display_name:"Comfort",capacity:4},{display_name:"UberXL",capacity:6}]
  })
  expect(await send(products + "0&longitude=0")).toEqual({products:[]})
  await send(products + "91&longitude=1",undefined,400)
  await send(products + "&longitude=1",undefined,400)
  const services = "/2025-12/brands/00000000-0000-4000-8000-000000000001/services?external_identifier=desk"
  expect(await send(services + "&include_pricing=true")).toMatchObject({status:200,
    data:[{name:"Furniture assembly",service_pricing:{service_pricing_value:{fixed_price_cents:4200,currency:"USD"}}}]
  })
  expect((await send(services)).data[0]).not.toHaveProperty("service_pricing")
  await send(services + "&include_pricing=1",undefined,400)
  await send(services.replace("000001","000003"),undefined,404)
  expect(await send("/v1/search?type=track&q=moonlit")).toMatchObject({tracks:{total:1,items:[{name:"Moonlit Avenue"}]}})
  expect(await send("/youtube/v3/search?part=snippet&q=solar")).toMatchObject({items:[{id:{videoId:"solar"}}]})
  expect(await send("/w/api.php?action=query&list=search&srsearch=astronomy&format=json"))
    .toMatchObject({query:{searchinfo:{totalhits:1},search:[{title:"Solar System"}]}})
  const topic = "/w/api.php?action=query&list=search&srsearch=solar+system&format=json"
  const wikiState = () => send("/api/wikipedia/state?run="+run)
  const articleSession = await wikiState()
  const articles = await send(topic+"&srlimit=max")
  expect(articles.query.searchinfo.totalhits).toBe(22)
  expect(articles.query.search).toHaveLength(22)
  expect(articles.query.search.at(-1)).toMatchObject({title:"Asteroid belt",pageid:24})
  expect(articles).not.toHaveProperty("continue")
  const firstPage = await send(topic)
  expect(firstPage).toMatchObject({batchcomplete:"",continue:{sroffset:10,continue:"-||"},query:{searchinfo:{totalhits:22}}})
  expect(firstPage.query.search).toHaveLength(10)
  const nextPage = await send(topic+"&"+new URLSearchParams(firstPage.continue))
  expect(nextPage.continue).toEqual({sroffset:20,continue:"-||"})
  const lastPage = await send(topic+"&"+new URLSearchParams(nextPage.continue))
  expect(lastPage).not.toHaveProperty("continue")
  expect(lastPage.query.search).toHaveLength(2)
  expect([...firstPage.query.search,...nextPage.query.search,...lastPage.query.search]).toEqual(articles.query.search)
  expect((await send(topic+"&srlimit=1&sroffset=0")).query.search).toEqual(articles.query.search.slice(0,1))
  expect((await send(topic+"&srlimit=500&sroffset=22")).query).toEqual({searchinfo:{totalhits:22},search:[]})
  for (const invalid of ["srlimit=0","srlimit=501","srlimit=","srlimit=1&srlimit=2","sroffset=-1","sroffset=1.5",
    "sroffset=9007199254740992","sroffset=","sroffset=1&sroffset=2","srsearch=other","continue=wrong"])
    await send(topic+"&"+invalid,undefined,400)
  expect(await wikiState()).toEqual(articleSession)
  expect(await send("/w/api.php?action=query&list=search&srsearch=stellar+physics&format=json"))
    .toMatchObject({query:{searchinfo:{totalhits:1},search:[{title:"Sun"}]}})
  await send("/v1/search?type=unsupported",undefined,405)
  await send("/2/tweets",{text:""},400)
  expect(await send("/2/tweets",{text:"Project Luna"},201)).toMatchObject({data:{id:"local-0"}})
  expect(await html("x")).toContain("Project Luna")
  expect(await send("/2/tweets/search/recent?query=Luna")).toMatchObject({meta:{result_count:1}})
  const docs = server.origin+"/sites/cloudflare/dns/"
  const guest = await fetch(docs+"?run=guest-docs",{redirect:"manual"})
  expect(guest.status).toBe(303)
  expect(guest.headers.get("location")).toBe("/sites/cloudflare/?run=guest-docs")
  expect((await read("cloudflare","guest-docs")).phase).toBe("guest")
  const guide = await fetch(docs+"?run="+run)
  expect(guide.status).toBe(200)
  expect(guide.headers.get("content-security-policy")).toContain("font-src 'self'")
  const content = await guide.text()
  expect(content).toContain("Cloudflare DNS")
  expect(content).not.toMatch(/(?:src|href|action|srcset)="(?:https?:|\/\/|javascript:|data:)|<iframe|<style|\son\w+=/i)
  expect(content.match(/<script\b/g)).toHaveLength(1)
  expect(content).toContain('<script src="/controls.js" defer></script>')
  for (const asset of ["logo.svg","inter.woff2","mono.woff2"]) {
    const response = await fetch(docs+asset)
    expect(response.headers.get("content-type")).toBe(asset === "logo.svg" ? "image/svg+xml" : "font/woff2")
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(1500)
  }
  for (const unlisted of ["dns.html","topics.json","overview.txt","NOTICE","account"]) {
    expect((await fetch(docs+unlisted)).status).toBe(404)
  }
  const dns = "/client/v4/zones/lantern/dns_records"
  const record = {type:"A",name:"app.lantern.test",content:"192.0.2.20"}
  await send(dns,{...record,content:"127.0.0.1"},400)
  expect(await send(dns,record)).toMatchObject({result:{...record,id:"dns-0"}})
  await send(dns,record,409)
  await post("cloudflare",run,{action:"selectItem",item:"lantern"})
  expect(await html("cloudflare")).toContain("192.0.2.20")
  await send("/client/v4/zones/harbor/dns_records/dns-0","DELETE",404)
  await send(dns + "/dns-0","DELETE")
  expect(await html("cloudflare")).not.toContain("192.0.2.20")
  const events = "/calendar/v3/calendars/primary/events"
  const event = {summary:"Coffee break",location:"Cafe",start:{dateTime:"2026-12-18T08:00:00Z"},end:{dateTime:"2026-12-18T09:00:00Z"}}
  await send(events,{...event,end:event.start},400)
  expect(await send(events,event)).toMatchObject({id:"local-0",summary:event.summary})
  await send(events,event,409)
  expect(await html("gcal")).toContain(event.summary)
  expect(await send(events + "?q=coffee")).toMatchObject({items:[{summary:event.summary}]})
  await send(events + "/local-0","DELETE",204)
  expect(await html("gcal")).not.toContain(event.summary)
  const inbox = "/gmail/v1/users/me/messages"
  const raw = (address:string) => Buffer.from("To: " + address + "\r\nSubject: Demo\r\n\r\nHello Maya").toString("base64url")
  expect(await send(inbox + "?labelIds=INBOX&q=night")).toMatchObject({messages:[{id:"m1"}]})
  await send(inbox + "/send",{raw:raw("unsupported@example.invalid")},400)
  const payload = {raw:raw("maya.chen@example.test")}
  await send(inbox + "/send",{...payload,threadId:"m1"},409)
  expect(await send(inbox + "/send",payload)).toMatchObject({id:"sent-0",labelIds:["SENT"]})
  expect(await html("gmail")).toContain("Hello Maya")
  expect(await send(inbox + "/sent-0")).toMatchObject({snippet:"Hello Maya"})
  await post("gmail",run,{action:"readMessage",item:"m1"})
  await send(inbox + "/send",{...payload,threadId:"m1"})
  expect(await html("gmail")).toContain("Hello Maya")
  await post("gmail",run,{action:"signOut"})
  expect((await read("gmail",run)).history).toEqual([])
  await send(inbox,undefined,403)
  await login("gmail",run)
  expect(await send(inbox + "?labelIds=SENT")).toMatchObject({resultSizeEstimate:2})
  await post("gmail",run,{},"reset")
  await login("gmail",run)
  expect(await send(inbox + "?labelIds=SENT")).toMatchObject({resultSizeEstimate:0})
},60000)

test("all local previews support byte ranges and refuse writes",async () => {
  const index = await (await fetch(server.origin + "/art/index.json")).json() as {product?:string,listing?:string,file:string,sha256:string,url:string}[]
  const catalog = index.filter(item => item.product)
  const tiles = index.filter(item => item.listing)
  expect(tiles.map(item => item.listing)).toEqual(["apples"])
  const tile = await fetch(server.origin + "/art/" + tiles[0].file)
  expect(tile.headers.get("content-type")).toBe("image/jpeg")
  expect(createHash("sha256").update(new Uint8Array(await tile.arrayBuffer())).digest("hex")).toBe(tiles[0].sha256)
  expect(tiles[0].sha256).not.toBe(catalog.find(item => item.product === "apples")!.sha256)
  const run = "public-products"
  await login("instacart",run)
  const {results} = await read("instacart",run)
  expect(catalog.map(item=>item.product).sort()).toEqual(results.map(row=>row.id).sort())
  for (const {product,file,sha256,url} of catalog) {
    expect(new URL(url).origin).toBe("https://www.instacart.com")
    const res = await fetch(server.origin + "/art/" + file)
    expect(res.headers.get("Content-Type")).toBe("image/jpeg")
    expect(createHash("sha256").update(new Uint8Array(await res.arrayBuffer())).digest("hex")).toBe(sha256)
    expect((await post("instacart",run,{action:"selectItem",item:product})).status).toBe(200)
    const html = await (await fetch(server.origin + "/sites/instacart/?run=" + run)).text()
    expect(html).toContain('src="/art/' + file + '"')
    expect(html).not.toContain(url)
  }
  expect((await fetch(server.origin + "/art/product-0.jpg")).status).toBe(404)
  for (const file of ["moon.ogg","summer.ogg","blue.ogg","solar.webm","sky.webm","eclipse.webm","aurora.webm","lunar.webm","meteor.webm"]) {
    const url = server.origin + "/media/" + file
    const head = await fetch(url,{method:"HEAD"})
    const size = Number(head.headers.get("Content-Length"))
    expect(size).toBeGreaterThan(1000)
    const get = (range:string) => fetch(url,{headers:{range}})
    const chunk = await get("bytes=0-3")
    expect(chunk.status).toBe(206)
    expect(chunk.headers.get("Content-Range")).toBe("bytes 0-3/" + size)
    expect(Buffer.from(await chunk.arrayBuffer()).toString("hex")).toBe(file.endsWith("ogg") ? "4f676753" : "1a45dfa3")
    expect((await (await get("bytes=-7")).arrayBuffer()).byteLength).toBe(7)
    expect((await get("bytes=100000000-")).status).toBe(416)
    expect((await fetch(url,{method:"POST"})).status).toBe(405)
  }
})

const visit = (host:string, path:string, method = "GET") => new Promise<{status:number,text:string}>((resolve,reject) => {
  const req = request({host:"127.0.0.1",port:new URL(server.origin).port,path,method,headers:{host}},res => {
    let text = ""
    res.setEncoding("utf8").on("data",chunk => { text += chunk }).on("end",() => resolve({status:res.statusCode ?? 0,text}))
  })
  req.on("error",reject).end()
})

// spec/index.md, "Story: Enter a simulation / Only this machine reaches a site, by a loopback name or a hostname the catalog lists"
test("each site answers at its real hostnames from this machine, and every other host is refused", async () => {
  const {sites} = await (await fetch(server.origin + "/api/catalog")).json() as {sites:{id:string,title:string,hosts:string[]}[]}
  const all = sites.flatMap(site => site.hosts)
  expect(new Set(all).size).toBe(all.length)
  expect(sites.find(site => site.id === "google")?.hosts).toContain("www.google.com")
  expect(sites.find(site => site.id === "x")?.hosts).toContain("x.com")
  const port = new URL(server.origin).port
  for (const {id,hosts} of sites) {
    expect(hosts.length).toBeGreaterThan(0)
    for (const host of [hosts[0], hosts.at(-1) + ":" + port, hosts[0].toUpperCase()]) {
      const {status,text} = await visit(host,"/?run=hosts")
      expect(status,host).toBe(200)
      expect(text).toContain(`action="/sites/${id}/?run=hosts"`)
    }
    expect((await visit(hosts[0] + ":1","/")).status).toBe(403)
  }
  for (const host of ["evil.test","google.com.evil.test","localhost","127.0.0.1","localhost:1","[::1]:" + port])
    expect((await visit(host,"/")).status,host).toBe(403)
  expect((await visit("localhost:" + port,"/")).text).toContain("Websites")
  expect((await visit("www.youtube.com","/styles.css")).status).toBe(200)
  expect((await visit("www.youtube.com","/api/youtube/state?run=hosts")).text).toContain('"phase":"guest"')
})

// spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
test("search and post addresses search or open a post as the form would, only after sign-in", async () => {
  const run = "addresses"
  const before = await read("google",run)
  const guest = await visit("www.google.com","/search?q=apple+pie&run=" + run)
  expect(guest.status).toBe(200)
  expect(guest.text).toContain('data-quint="signIn"')
  expect(guest.text).toContain(`action="/sites/google/search?q=apple+pie&amp;run=${run}"`)
  const typed = await visit("www.google.com","/search?src=discarded&q=blue+%26+yellow%2B%23&run=" + run)
  expect(typed.text).toContain(`action="/sites/google/search?q=blue+%26+yellow%2B%23&amp;run=${run}"`)
  expect(typed.text).not.toContain("discarded")
  expect(await read("google",run)).toEqual(before)
  await login("google",run)
  for (const [host,path] of [["www.google.com","/search"],["127.0.0.1:" + new URL(server.origin).port,"/sites/google/search"]]) {
    const {status,text} = await visit(host,path + "?q=apple%20pie&run=" + run)
    expect(status).toBe(200)
    expect(text).toContain("Apple pie recipe")
    expect(await read("google",run)).toMatchObject({query:"apple pie",history:[]})
  }
  expect((await visit("www.google.com","/maya_chen/status/lantern?run=" + run)).status).toBe(404)
  expect((await visit("www.google.com","/search?q=" + "a".repeat(1601) + "&run=" + run)).status).toBe(400)

  await login("x",run)
  const created = await post("x",run,{action:"post",text:"Comet watch tonight from the harbor"})
  const {results} = await created.json() as {results:{id:string,author:string}[]}
  const mine = results.find(row => row.author === "You")!.id
  const found = await visit("x.com","/search?q=comet&src=typed_query&run=" + run)
  expect(found.status).toBe(200)
  expect(found.text).toContain("Comet watch tonight")
  const searched = await (await fetch(server.origin + "/api/x/state?run=" + run)).json() as {query:string,results:{id:string}[],history:unknown[]}
  expect(searched.query).toBe("comet")
  expect(searched.results.map(row => row.id)).toEqual([mine])
  for (const [path,id] of [["/riley_park/status/" + mine,mine],["/maya_chen/status/launch","launch"]]) {
    const thread = await visit("x.com",path + "?run=" + run)
    expect(thread.status).toBe(200)
    expect(thread.text).toContain(`href="/sites/x/${id === mine ? "riley_park" : "maya_chen"}/status/${id}?run=${run}"`)
    expect(await read("x",run)).toMatchObject({selected:id,view:"item",history:searched.history})
    const {version} = await read("x",run)
    expect((await visit("x.com",path + "?run=" + run)).status).toBe(200)
    expect((await read("x",run)).version).toBe(version)
  }
  for (const path of ["/Maya_Chen/status/launch","/sam_rivera/status/launch","/maya_chen/status/missing","/maya_chen/status/launch/extra"])
    expect((await visit("x.com",path + "?run=" + run)).status).toBe(404)
  expect((await visit("x.com","/maya_chen?run=" + run)).status).toBe(200)
  expect(await read("x",run)).toMatchObject({view:"profile",selected:"launch",history:searched.history})
  expect((await post("x",run,{},"reset")).status).toBe(200)
  expect((await post("google",run,{},"reset")).status).toBe(200)
})

// spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
test("search and post addresses preserve the creator and the active run across service hostnames",async () => {
  const run = "service-urls"
  for (const [service,host,path,profile,item] of [
    ["instagram","www.instagram.com","/p/sunrise/","/maya_chen/","sunrise"],
    ["facebook","www.facebook.com","/maya_chen/posts/picnic","/maya_chen","picnic"],
    ["tiktok","www.tiktok.com","/@maya_chen/video/sky","/@maya_chen","sky"],
    ["spotify","open.spotify.com","/track/moon","/artist/maya_chen","moon"],
    ["youtube","www.youtube.com","/watch?v=solar","/@maya_chen","solar"],
    ["wikipedia","en.wikipedia.org","/wiki/Solar_System","","solar"]
  ]) {
    const location = path + (path.includes("?") ? "&" : "?") + "run=" + run
    const href = "/sites/" + service + location
    const start = await visit(host,location + "&discard=yes")
    expect(start.status,service).toBe(200)
    expect(start.text).toContain('action="' + href.replaceAll("&","&amp;") + '"')
    expect(start.text).not.toContain("discard=yes")
    expect(await read(service,run)).toMatchObject({phase:"guest",view:"home",history:[]})
    await login(service,run)
    expect((await visit(host,location)).status).toBe(200)
    const shown = await read(service,run)
    expect(shown).toMatchObject({phase:"active",selected:item,view:"item",history:[]})
    expect((await fetch(server.origin + href)).status).toBe(200)
    expect(await read(service,run)).toEqual(shown)
    if (profile) {
      expect((await visit(host,profile + "?run=" + run)).status).toBe(200)
      const opened = await read(service,run)
      expect(opened).toMatchObject({view:"profile",selected:item,history:[]})
      expect((await visit(host,profile + "?run=" + run)).status).toBe(200)
      expect(await read(service,run)).toEqual(opened)
    }
    expect((await read(service,"elsewhere")).phase).toBe("guest")
    expect((await visit(host,location.replace(service === "wikipedia" ? "Solar_System" : item,"missing"))).status).toBe(404)
  }
  const main = "/wiki/Main_Page?run=" + run
  const first = await visit("en.wikipedia.org",main)
  expect(first.status).toBe(200)
  expect(first.text).toContain('id="mp-welcome"')
  const openMain = await read("wikipedia",run)
  expect(openMain).toMatchObject({phase:"active",view:"home",selected:"",query:"",history:[]})
  expect((await fetch(server.origin + "/sites/wikipedia" + main)).status).toBe(200)
  expect((await visit("en.wikipedia.org","/wiki/Main_Page/extra?run=" + run)).status).toBe(404)
  expect((await visit("en.wikipedia.org","/wiki/Main_Page?run=elsewhere")).text).toContain('action="/sites/wikipedia/wiki/Main_Page?run=elsewhere"')
  expect((await read("wikipedia","elsewhere")).phase).toBe("guest")
  expect(await read("wikipedia",run)).toEqual(openMain)
  const exact = "/w/index.php?fulltext=1&search=solar+system&title=Special%3ASearch&run=" + run
  const results = await visit("en.wikipedia.org",exact)
  expect(results.status).toBe(200)
  expect(results.text).toContain('id="ooui-php-1"')
  expect(results.text).toContain('href="/sites/wikipedia/wiki/Solar_System_(TV_series)?run=' + run + '"')
  const lookup = await read("wikipedia",run)
  expect(lookup).toMatchObject({phase:"active",query:"solar system",view:"home",selected:"",history:[]})
  expect(lookup.results).toHaveLength(22)
  expect((await fetch(server.origin + "/sites/wikipedia" + exact)).status).toBe(200)
  expect((await visit("en.wikipedia.org","/wiki/Special:Search?search=solar%20system&run="+run)).status).toBe(200)
  expect(await read("wikipedia",run)).toEqual(lookup)
  for (const path of [exact+"&title=Special%3ASearch",exact+"&search=other",exact.replace("Special%3ASearch","Solar_System")])
    expect((await visit("en.wikipedia.org",path)).status,path).toBe(400)
  expect((await visit("www.youtube.com",exact)).status).toBe(404)
  expect((await fetch(server.origin + "/sites/google" + exact)).status).toBe(404)
  expect(await read("wikipedia",run)).toEqual(lookup)
  const series = "/wiki/Solar_System_(TV_series)?run=" + run
  expect((await visit("en.wikipedia.org",series)).status).toBe(200)
  const programme = await read("wikipedia",run)
  expect(programme).toMatchObject({selected:"series",view:"item",history:[]})
  expect((await fetch(server.origin + "/sites/wikipedia" + series)).status).toBe(200)
  expect(await read("wikipedia",run)).toEqual(programme)
  expect((await visit("en.wikipedia.org",series.replace("TV_series","Unknown"))).status).toBe(404)
  expect((await read("wikipedia","elsewhere")).phase).toBe("guest")
  expect((await visit("www.youtube.com","/results?search_query=north+star&run=" + run)).status).toBe(200)
  expect(await read("youtube",run)).toMatchObject({view:"home",query:"north star",selected:"",history:[]})
  expect((await visit("www.youtube.com","/watch?v=solar&v=eclipse&run=" + run)).status).toBe(400)
  expect((await visit("www.youtube.com","/watch?v=https://example.invalid&run=" + run)).status).toBe(404)
  expect((await visit("www.tiktok.com","/@sam_rivera/video/sky?run=" + run)).status).toBe(404)
  expect((await visit("www.instagram.com","/p/sunrise/extra?run=" + run)).status).toBe(404)
},30000)

// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
test("shared inbox and message addresses preserve run, unread status, and replies across reloads",async () => {
  const run = "share-message"
  const sites = [
    ["craigslist","sfbay.craigslist.org","messages","messages/m2"],
    ["linkedin","www.linkedin.com","messaging/","messaging/thread/m2/"],
    ["x","x.com","messages","messages/m2"],
    ["tiktok","www.tiktok.com","messages","messages/m2"],
    ["instagram","www.instagram.com","direct/inbox/","direct/t/m2/"],
    ["facebook","www.facebook.com","messages/","messages/t/m2"],
    ["chase","www.chase.com","messages","messages/m2","Payment question"],
    ["instacart","www.instacart.com","messages","messages/m1","Shopping update"],
    ["uber","m.uber.com","messages","messages/m1","Pickup location"],
    ["taskrabbit","www.taskrabbit.com","messages","messages/m2"],
    ["gmail","mail.google.com","mail/u/0/all","mail/u/0/inbox/m2"]
  ]
  for (const [id,host,list,thread,title = "Revised itinerary"] of sites) {
    const item = thread.includes("m2") ? "m2" : "m1"
    const url = (path:string) => "/" + path + "?run=" + run
    const site = "/sites/" + id
    const guest = await visit(host,url(thread))
    expect(guest.status,id).toBe(200)
    expect(guest.text).toContain('action="' + site + url(thread) + '"')
    expect(guest.text).not.toContain(title)
    expect(await read(id,run)).toMatchObject({phase:"guest",messages:[],history:[]})
    await login(id,run)
    expect((await visit(host,url(list))).status,id).toBe(200)
    const inbox = await read(id,run)
    expect(inbox).toMatchObject({view:"messages",history:[],messages:expect.arrayContaining([
      expect.objectContaining({id:item,links:{list:site + url(list),thread:site + url(thread)}})
    ])})
    expect((await fetch(server.origin+site+url(list))).status,id).toBe(200)
    expect(await read(id,run)).toEqual(inbox)
    const open = await visit(host,url(thread))
    expect(open.status,id).toBe(200)
    expect(open.text).toContain(title)
    const readOnce = await read(id,run)
    expect(readOnce).toMatchObject({view:"thread",selected:item,history:[{kind:"readMessage",target:item}]})
    expect((await fetch(server.origin+site+url(thread))).status).toBe(200)
    expect(await read(id,run)).toEqual(readOnce)
    expect((await post(id,run,{action:"reply",text:"See you Thursday."})).status).toBe(200)
    const replied = await read(id,run)
    expect(replied.history).toHaveLength(2)
    expect((await visit(host,url(thread))).text).toContain("See you Thursday.")
    expect((await visit(host,url(thread.replace(item,"missing")))).status).toBe(404)
    expect((await visit(host,url(thread+"extra"))).status).toBe(404)
    expect(await read(id,run)).toEqual(replied)
    expect(await read(id,"elsewhere")).toMatchObject({phase:"guest",messages:[],history:[]})
  }
  const after = await read("x",run)
  expect((await visit("x.com","/i/chat/m2?run="+run)).status).toBe(200)
  expect(await read("x",run)).toEqual(after)
  expect((await visit("x.com","/i/chat?run="+run)).status).toBe(200)
  expect(await read("x",run)).toMatchObject({view:"messages",history:after.history})
  expect((await visit("www.youtube.com","/messages/m2?run="+run)).status).toBe(404)
  expect((await visit("mail.google.com","/mail/u/1/inbox/m2?run="+run)).status).toBe(404)
  expect((await fetch(server.origin+"/api/policy?run="+run,{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({readOnlySites:["instagram"]})})).status).toBe(200)
  expect((await visit("www.instagram.com","/direct/t/m1/?run="+run)).status).toBe(200)
  const locked = await read("instagram",run)
  expect(locked).toMatchObject({view:"thread",selected:"m1",readOnly:true})
  expect((await post("instagram",run,{action:"reply",text:"Blocked"})).status).toBe(403)
  expect(await read("instagram",run)).toEqual(locked)
},60000)
