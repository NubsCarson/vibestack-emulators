import { randomUUID } from "node:crypto"
import { sites, type Item } from "./catalog.ts"
import { city } from "./classifieds.ts"
import type { Session } from "../gen/index.ts"
import { authorHandle, balance, byId, dnsRecords, marked, tiers, latest, mailAddress as address, mailFilter, mailLabels, records, results, Refusal, type Fields, type Workspaces } from "./workspace.ts"

const googleMail = "/gmail/v1/users/me/messages"
const calendar = "/calendar/v3/calendars/primary/events"
const zones = "/client/v4/zones"
export const apiRoutes = [
  { id:"gmail", base:googleMail, methods:["GET", "GET /{id}", "POST /send"],
    example:"/gmail/v1/users/me/messages", scope:"Mail search",
    source:"https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list" },
  { id:"gcal", base:calendar, methods:["GET", "GET /{id}", "POST", "DELETE /{id}"],
    example:"/calendar/v3/calendars/primary/events", scope:"Primary calendar",
    source:"https://developers.google.com/workspace/calendar/api/v3/reference/events/list" },
  { id:"cloudflare", base:zones, methods:["GET", "GET /{zone}/dns_records", "POST /{zone}/dns_records", "DELETE /{zone}/dns_records/{id}"],
    example:"/client/v4/zones", scope:"DNS zones",
    source:"https://developers.cloudflare.com/api/resources/zones/methods/list/" },
  { id:"x", base:"/2/tweets", methods:["GET /search/recent?query=lantern", "POST"],
    example:"/2/tweets/search/recent?query=lantern", scope:"Recent posts",
    source:"https://docs.x.com/x-api/posts/search-recent-posts" },
  { id:"youtube", base:"/youtube/v3/search", methods:["GET ?part=snippet&q=solar"],
    example:"/youtube/v3/search?part=snippet&q=solar", scope:"Video search",
    source:"https://developers.google.com/youtube/v3/docs/search/list" },
  { id:"spotify", base:"/v1/search", methods:["GET ?type=track&q=moon"],
    example:"/v1/search?type=track&q=moon", scope:"Track search",
    source:"https://developer.spotify.com/documentation/web-api/reference/search" },
  { id:"wikipedia", base:"/w/api.php", methods:["GET ?action=query&list=search&srsearch=solar&format=json"],
    example:"/w/api.php?action=query&list=search&srsearch=solar&format=json", scope:"Article search",
    source:"https://www.mediawiki.org/wiki/API:Search" },
  { id:"craigslist", base:"/bulkpost/v1/posting/zip", methods:["GET /{zip}/area"],
    example:"/bulkpost/v1/posting/zip/94103/area", scope:"Bulkpost ZIP lookup for four demo cities",
    source:"https://bapi.craigslist.org/bulkpost-docs/v1/" },
  { id:"linkedin", base:"/rest/posts", methods:["GET ?author=urn:li:person:riley&q=author","GET /{encodedPostUrn}","POST"],
    example:"/rest/posts?author=urn%3Ali%3Aperson%3Ariley&q=author", scope:"Demo member posts",
    source:"https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api" },
  { id:"tiktok", base:"/v2/user/info", methods:["GET /?fields=open_id,display_name,username,following_count,video_count"],
    example:"/v2/user/info/?fields=open_id,display_name,username,following_count,video_count", scope:"Demo creator profile",
    source:"https://developers.tiktok.com/doc/tiktok-api-v2-get-user-info/" },
  { id:"instagram", base:"/v27.0/17840000000000001/media", methods:["GET ?fields=id,caption,media_type,username"],
    example:"/v27.0/17840000000000001/media?fields=id,caption,media_type,username", scope:"Demo member media",
    source:"https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media/" },
  { id:"facebook", base:"/v27.0/me/feed", methods:["GET ?fields=id,message"],
    example:"/v27.0/me/feed?fields=id,message", scope:"Demo member feed",
    source:"https://developers.facebook.com/docs/graph-api/reference/user/feed/" },
  { id:"chase", base:"/accounts", methods:["GET /demo-checking/balances"],
    example:"/accounts/demo-checking/balances", scope:"Synthetic bill desk using J.P. Morgan’s embedded payments balance format",
    source:"https://developer.payments.jpmorgan.com/docs/embedded-finance-solutions/embedded-payments/capabilities/accounts/balances/how-to/get-balance" },
  { id:"instacart", base:"/idp/v1/retailers", methods:["GET ?postal_code=94103&country_code=US"],
    example:"/idp/v1/retailers?postal_code=94103&country_code=US", scope:"Nearby retailers in the demo area",
    source:"https://docs.instacart.com/developer_platform_api/api/retailers/get_nearby_retailers" },
  { id:"uber", base:"/v1.2/products", methods:["GET ?latitude=40.75&longitude=-73.99"],
    example:"/v1.2/products?latitude=40.75&longitude=-73.99", scope:"Ride products in the demo area",
    source:"https://developer.uber.com/docs/riders/references/api/v1.2/products-get" },
  { id:"taskrabbit", base:"/2025-12/brands", methods:["GET /{brand_uuid}/services?include_pricing=true"],
    example:"/2025-12/brands/00000000-0000-4000-8000-000000000001/services?include_pricing=true", scope:"Partner services with one-hour prices",
    source:"https://developer.taskrabbit.com/reference/listservicesbybranduuid" },
  { id:"google", base:"/customsearch/v1", methods:["GET ?q=lantern"],
    example:"/customsearch/v1?q=lantern", scope:"Custom Search JSON over the local index",
    source:"https://developers.google.com/custom-search/v1/reference/rest/v1/cse/list" }
]

type Body = Record<string, unknown>
type Response = { status: number, body: unknown, restliId?: string }
const ok = (body: unknown, status = 200): Response => ({ status,body })
const dns = (result: unknown) => ok({ success:true,result,errors:[],messages:[] })
function required(v: unknown): string {
  if (typeof v !== "string" || !v.trim() || v.length > 1500 || v.includes("\0"))
    throw new Refusal("Expected text of up to 1500 characters.")
  return v.trim()
}
function object(v: unknown): Body {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Refusal("Expected an object.")
  return v as Body
}
function whole(value: string, fallback: number, maximum: number) {
  if (!value) return fallback
  if (!/^[1-9]\d*$/.test(value) || Number(value) > maximum) throw new Refusal("Number outside the supported range.")
  return Number(value)
}

function coordinate(value: string, limit: number) {
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) || Math.abs(Number(value)) > limit)
    throw new Refusal("Use a valid latitude and longitude.")
  return Number(value)
}

function projection(fields: string, row: Record<string, string | number>, defaults = "id") {
  const names = (fields || defaults).split(",").map(key => key.trim())
  if (names.some(key => !Object.hasOwn(row,key))) throw new Refusal("Unsupported response field.")
  return Object.fromEntries(names.map(key => [key,row[key]]))
}

const places = new Map([["94103","sfbay"],["78701","austin"],["97205","portland"],["98101","seattle"]])
const member = "urn:li:person:riley"
const brand = "00000000-0000-4000-8000-000000000001"
const shareId = (n:number) => "urn:li:share:" + (1000000 + n)
const sampleId = (n:number) => "00000000-0000-4000-8000-" + String(n + 2).padStart(12,"0")

function dateTime(field: unknown) {
  const value = required(object(field).dateTime)
  const stamp = new Date(value)
  if (!/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d(?::00)?Z$/.test(value) ||
      !Number.isFinite(+stamp) || stamp.toISOString().slice(0,16) !== value.slice(0,16)) throw new Refusal("Use a UTC date and time on the minute.")
  return stamp
}
const encode = (value: string) => Buffer.from(value).toString("base64url")
function mail(s: Session, row: Item) {
  return {
    id:row.id, threadId:row.id, labelIds:mailLabels(s,row.id), snippet:row.body,
    payload:{ mimeType:"text/plain", headers:[{name:"From",value:address(row.author)},{name:"Subject",value:row.title}],
      body:{ size:Buffer.byteLength(row.body),data:encode(row.body) } }
  }
}
function mailbox(s: Session, rows: Item[]) {
  const sent = s.history.flatMap((e,i) => {
    if (e.kind !== "writeMessage" && e.kind !== "reply") return []
    const reply = e.kind === "reply" ? byId(rows,e.target) : undefined
    const id = "sent-" + i
    return [{
      id, threadId:reply?.id ?? id, labelIds:["SENT"], snippet:e.text,
      payload:{ mimeType:"text/plain", headers:[
        {name:"From",value:"riley@example.test"}, {name:"To",value:address(reply?.author ?? e.target)},
        {name:"Subject",value:reply ? "Re: " + reply.title : e.detail}
      ], body:{ size:Buffer.byteLength(e.text),data:encode(e.text) } }
    }]
  })
  return [...sent.reverse(), ...rows.map(r => mail(s,r))]
}
function messageFields(raw: unknown, rows: Item[]): Fields {
  if (typeof raw !== "string" || !/^[a-zA-Z0-9_-]+={0,2}$/.test(raw)) throw new Refusal("Use a base64url text message.")
  const text = Buffer.from(raw,"base64url").toString("utf8").replaceAll("\r\n","\n")
  const split = text.indexOf("\n\n")
  if (split < 0) throw new Refusal("Separate the headers and body with a blank line.")
  const headers = new Map<string,string>()
  for (const line of text.slice(0,split).split("\n")) {
    const match = /^(to|subject|mime-version|content-type):\s*(.*)$/i.exec(line)
    const key = match?.[1].toLowerCase()
    if (!key || headers.has(key) || !match || (key === "content-type" && !/^text\/plain\b/i.test(match[2])))
      throw new Refusal("Use one recipient and plain text.")
    headers.set(key,match[2].trim())
  }
  const target = rows.find(row => address(row.author) === headers.get("to")?.toLowerCase())
  if (!target) throw new Refusal("Use an address from the mailbox.")
  return { action:"writeMessage",item:target.author,detail:required(headers.get("subject")),text:required(text.slice(split + 2)) }
}

function event(s: Session, row: Item) {
  const [when,...location] = row.body.split(" · ")
  const start = new Date(when.replace(" ","T") + ":00Z")
  const answer = latest(s,row.id,"respond")?.text
  const responseStatus = answer === "Yes" ? "accepted" : answer === "Maybe" ? "tentative" : answer === "No" ? "declined" : "needsAction"
  return {
    kind:"calendar#event", id:row.id, status:"confirmed",summary:row.title,location:location.join(" · "),
    start:{ dateTime:start.toISOString() },end:{ dateTime:new Date(+start + 3600000).toISOString() },
    attendees:[{ email:"riley@example.test",self:true,responseStatus }]
  }
}

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
export function providerRoute(url: URL, method: string, run: string, work: Workspaces, body: Body): Response {
  const route = apiRoutes.find(r => url.pathname === r.base || url.pathname.startsWith(r.base + "/"))
  const site = sites.find(item => item.id === route?.id)
  if (!route || !site) throw new Refusal("Unknown route.",404)
  const key = site.id + ":" + run
  const s = work.read(key).state
  if (s.phase !== "Active") throw new Refusal("Sign in first.",403)
  const submit = (fields: Fields) => work.submit(key,site,fields)
  const tail = url.pathname.slice(route.base.length)
  const query = (name: string) => url.searchParams.get(name)?.trim() ?? ""
  const search = (name = "q") => results(site,{ ...s,query:query(name) })
  const rows = records(site,s)
  if (site.id === "gmail") {
    if (method === "GET" && !tail) {
      const ids = url.searchParams.getAll("labelIds")
      const matches = mailFilter(query("q"))
      const list = mailbox(s,rows).filter(m => ids.every(id => m.labelIds.includes(id))).filter(m => {
        const headers = new Map(m.payload.headers.map(h => [h.name,h.value]))
        return matches({from:headers.get("From")!,to:headers.get("To"),subject:headers.get("Subject")!,text:m.snippet,labels:m.labelIds})
      })
      const messages = list.map(({ id,threadId }) => ({id,threadId}))
      return ok({ messages,resultSizeEstimate:messages.length })
    }
    if (method === "GET" && /^\/[a-z0-9-]+$/.test(tail)) {
      const message = mailbox(s,rows).find(row => row.id === tail.slice(1))
      if (!message) throw new Refusal("Unknown message.",404)
      return ok(message)
    }
    if (method === "POST" && tail === "/send") {
      const fields = messageFields(body.raw,rows)
      if (body.threadId !== undefined) {
        const original = byId(rows,required(body.threadId))
        if (original.author !== fields.item || s.view !== "thread" || s.selected !== original.id)
          throw new Refusal("Open the thread before replying.",409)
        submit({action:"reply",text:fields.text})
      } else submit(fields)
      const id = "sent-" + s.history.length
      return ok({ id,threadId:body.threadId ?? id,labelIds:["SENT"] })
    }
  }
  if (site.id === "gcal") {
    if (method === "GET" && !tail) return ok({ kind:"calendar#events",timeZone:"UTC",items:search().map(r => event(s,r)) })
    if (/^\/[a-z0-9-]+$/.test(tail)) {
      const row = byId(rows,tail.slice(1))
      if (method === "GET") return ok(event(s,row))
      if (method === "DELETE") {
        submit({action:"deleteEvent",item:row.id})
        return ok(undefined,204)
      }
    }
    if (method === "POST" && !tail) {
      const start = dateTime(body.start)
      const end = dateTime(body.end)
      if (+end - +start !== 3600000) throw new Refusal("Events must last one hour.")
      const stamp = start.toISOString()
      submit({ action:"createEvent",text:required(body.summary),detail:required(body.location),
        date:stamp.slice(0,10),time:stamp.slice(11,16) })
      const next = work.read(key).state
      return ok(event(next,byId(records(site,next),"local-" + s.history.length)))
    }
  }
  if (site.id === "cloudflare") {
    if (method === "GET" && !tail) return dns(rows.filter(r => !query("name") || r.title === query("name"))
      .map(r => ({ id:r.id,name:r.title,status:"active" })))
    const match = /^\/([a-z0-9-]+)\/dns_records(?:\/([a-z0-9-]+))?$/.exec(tail)
    if (match) {
      const zone = byId(rows,match[1])
      const record = (id: string, name: string, content: string) => ({ id,type:"A",name:name + "." + zone.title,content,ttl:1,proxied:false })
      const current = dnsRecords(s,zone.id)
      if (method === "GET" && !match[2]) return dns([record("seed","www",zone.body.split(" · ").at(-1)!),
        ...current.map(r => record(r.id,r.name,r.address))].filter(r => !query("name") || r.name === query("name")))
      if (method === "POST" && !match[2]) {
        if (body.type !== "A" || (body.ttl !== undefined && body.ttl !== 1) || (body.proxied !== undefined && body.proxied !== false))
          throw new Refusal("Use an unproxied A record with automatic TTL.")
        const host = required(body.name).toLowerCase()
        const name = host.endsWith("." + zone.title) ? host.slice(0,-1-zone.title.length) : host
        const content = required(body.content)
        submit({action:"addRecord",item:zone.id,text:name,detail:content})
        return dns(record("dns-" + s.history.length,name,content))
      }
      if (method === "DELETE" && match[2]) {
        if (!current.some(r => r.id === match[2])) throw new Refusal("Unknown editable record.",404)
        submit({action:"deleteRecord",item:match[2],zone:zone.id})
        return dns({id:match[2]})
      }
    }
  }
  if (site.id === "x") {
    if (method === "GET" && tail === "/search/recent") {
      const data = search("query").map(r => ({id:r.id,text:r.body}))
      return ok({data,meta:{result_count:data.length}})
    }
    if (method === "POST" && !tail) {
      const text = required(body.text)
      if (text.length > 280) throw new Refusal("Use up to 280 characters.")
      submit({action:"post",text})
      return ok({data:{id:"local-" + s.history.length,text}},201)
    }
  }
  if (site.id === "linkedin") {
    if (method === "POST" && !tail) {
      if (body.author !== member || body.visibility !== "PUBLIC" || body.lifecycleState !== "PUBLISHED" ||
          Object.keys(body).some(key => !["author","commentary","visibility","lifecycleState","distribution","isReshareDisabledByAuthor"].includes(key)))
        throw new Refusal("Use a text post from the demo member.")
      if (body.isReshareDisabledByAuthor !== undefined && body.isReshareDisabledByAuthor !== false)
        throw new Refusal("Keep the default reshare setting.")
      if (body.distribution !== undefined) {
        const distribution = object(body.distribution)
        if (distribution.feedDistribution !== "MAIN_FEED" || Object.entries(distribution).some(([key,value]) =>
          key !== "feedDistribution" && (!["targetEntities","thirdPartyDistributionChannels"].includes(key) || !Array.isArray(value) || value.length)))
          throw new Refusal("Only the local feed is available.")
      }
      const text = required(body.commentary)
      submit({action:"post",text})
      return {status:201,body:undefined,restliId:shareId(s.history.length)}
    }
    if (method === "GET") {
      const author = query("author")
      const posts = s.history.flatMap((entry,i) => entry.kind === "post" ? [{
        id:shareId(i),author:member,commentary:entry.text,visibility:"PUBLIC",lifecycleState:"PUBLISHED"
      }] : []).reverse()
      if (tail) {
        const post = posts.find(p => tail === "/" + encodeURIComponent(p.id) || tail === "/" + p.id)
        if (!post) throw new Refusal("Unknown member post.",404)
        return ok(post)
      }
      if (author !== member || query("q") && query("q") !== "author") throw new Refusal("Choose the demo member.")
      const count = whole(query("count"),10,100)
      const start = query("start") === "0" ? 0 : whole(query("start"),0,10000)
      return ok({elements:posts.slice(start,start+count),paging:{start,count,total:posts.length,links:[]}})
    }
  }
  if (method === "GET" && site.id === "craigslist") {
    const zip = /^\/(\d{5})\/area$/.exec(tail)?.[1]
    if (!zip) throw new Refusal("Use a five-digit ZIP code.")
    const area = city(places.get(zip) ?? "")
    if (!area) throw new Refusal("No demo area for this ZIP code.",404)
    return ok({accountMessages:[],apiVersion:1,data:{abbreviation:area.id,description:area.name},errors:[]})
  }
  if (method === "GET" && site.id === "tiktok" && (!tail || tail === "/")) {
    const creators = new Set(rows.map(row => row.author))
    const user = projection(query("fields"),{open_id:"demo-riley",display_name:"Riley Park",username:"riley_park",
      following_count:[...creators].filter(author => marked(s,author,"follow")).length,
      video_count:rows.filter(row => row.author === "You").length},"open_id")
    return ok({data:{user},error:{code:"ok",message:"",log_id:"local"}})
  }
  if (method === "GET" && site.id === "chase") {
    if (tail !== "/demo-checking/balances") throw new Refusal("Unknown demo account.",404)
    return ok({id:"demo-checking",items:[{effectiveDate:"2026-12-14",currency:"USD",
      balances:[{type:"INTERIM_AVAILABLE",amount:(balance(s)/100).toFixed(2)}]}]})
  }
  if (method === "GET" && site.id === "taskrabbit") {
    if (tail !== "/" + brand + "/services") throw new Refusal("Unknown demo brand.",404)
    const priced = query("include_pricing")
    if (priced && priced !== "true" && priced !== "false") throw new Refusal("Choose true or false for include_pricing.")
    const services = site.items.map((row,index) => {
      const uuid = sampleId(index)
      const service_pricing = {uuid:sampleId(index + site.items.length),service_uuid:uuid,pricing_strategy_name:"fixed",
        service_pricing_value:{fixed_price_cents:row.cents,currency:"USD"}}
      return {uuid,brand_uuid:brand,external_identifier:row.id,name:row.title,description:row.body,required_tasker_count:1,
        estimated_labor_duration:60,...(priced === "true" ? {service_pricing} : {})}
    })
    return ok({status:200,request_id:randomUUID(),data:services.filter(service => !query("external_identifier") || service.external_identifier === query("external_identifier"))})
  }
  if (method === "GET" && !tail) {
    if (site.id === "instagram" || site.id === "facebook") {
      const limit = whole(query("limit"),25,100)
      const fields = query("fields")
      const record = (id:string,body:string): Record<string,string> => site.id === "instagram"
        ? {id,caption:body,media_type:"IMAGE",username:authorHandle("You")}
        : {id,message:body}
      projection(fields,record("",""))
      const data = rows.filter(row => row.author === "You").slice(0,limit)
        .map(row => ({id:row.id,...projection(fields,record(row.id,row.body))}))
      return ok({data})
    }
    if (site.id === "instacart") {
      const region = query("country_code")
      const postal = query("postal_code").toUpperCase()
      if (!(region === "US" && /^\d{5}$/.test(postal) || region === "CA" && /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/.test(postal)))
        throw new Refusal("Use a US or Canadian postal code with its country.")
      return ok({retailers:places.has(postal) || postal === "10001" ? [{retailer_key:"harbor-market",name:site.heading}] : []})
    }
    if (site.id === "uber") {
      const lat = coordinate(query("latitude"),90)
      const lon = coordinate(query("longitude"),180)
      const nearby = lat >= 40.45 && lat <= 40.95 && lon >= -74.3 && lon <= -73.65
      return ok({products:nearby ? tiers.map((name,i) => ({
        product_id:sampleId(i),display_name:name,short_description:name,capacity:name === "UberXL" ? 6 : 4
      })) : []})
    }
    if (site.id === "google") {
      const terms = required(query("q"))
      const start = whole(query("start"),1,100)
      const count = whole(query("num"),10,10)
      if (start + count > 101) throw new Refusal("Choose a page within the first 100 matches.")
      const hits = search()
      const totalResults = String(hits.length)
      const items = hits.slice(start-1,start-1+count).map(row => ({
        kind:"customsearch#result",title:row.title,snippet:row.body,displayLink:row.author,
        link:url.origin + site.path + "search/?" + new URLSearchParams({q:row.author,run})
      }))
      return ok({kind:"customsearch#search",queries:{request:[{searchTerms:terms,startIndex:start,count,totalResults}]},
        searchInformation:{totalResults},items})
    }
    if (site.id === "youtube") {
      const items = search().map(r => ({kind:"youtube#searchResult",id:{kind:"youtube#video",videoId:r.id},
        snippet:{title:r.title,channelTitle:r.author,description:r.body}}))
      return ok({kind:"youtube#searchListResponse",items,pageInfo:{totalResults:items.length,resultsPerPage:items.length}})
    }
    if (site.id === "spotify" && query("type") === "track") {
      const items = search().map(r => ({type:"track",id:r.id,name:r.title,artists:[{name:r.author}],album:{name:r.body.split(" · ")[0]}}))
      return ok({tracks:{total:items.length,items}})
    }
    if (site.id === "wikipedia" && query("action") === "query" && query("list") === "search") {
      const hits = search("srsearch").map(r => ({ns:0,pageid:site.items.findIndex(i => i.id === r.id) + 1,title:r.title,snippet:r.body}))
      return ok({query:{searchinfo:{totalhits:hits.length},search:hits}})
    }
  }
  throw new Refusal("Unsupported operation.",405)
}
