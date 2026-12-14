import { sites, type Item } from "./catalog.ts"
import type { Session } from "../gen/index.ts"
import { byId, dnsRecords, latest, marked, records, results, Refusal, type Fields, type Workspaces } from "./workspace.ts"

const googleMail = "/gmail/v1/users/me/messages"
const calendar = "/calendar/v3/calendars/primary/events"
const zones = "/client/v4/zones"
export const apiRoutes = [
  { id:"gmail", base:googleMail, methods:["GET", "GET /{id}", "POST /send"] },
  { id:"gcal", base:calendar, methods:["GET", "GET /{id}", "POST", "DELETE /{id}"] },
  { id:"cloudflare", base:zones, methods:["GET", "GET /{zone}/dns_records", "POST /{zone}/dns_records", "DELETE /{zone}/dns_records/{id}"] },
  { id:"x", base:"/2/tweets", methods:["GET /search/recent?query=lantern", "POST"] },
  { id:"youtube", base:"/youtube/v3/search", methods:["GET ?part=snippet&q=solar"] },
  { id:"spotify", base:"/v1/search", methods:["GET ?type=track&q=moon"] },
  { id:"wikipedia", base:"/w/api.php", methods:["GET ?action=query&list=search&srsearch=solar&format=json"] }
]

type Body = Record<string, unknown>
type Response = { status: number, body: unknown }
const ok = (body: unknown, status = 200): Response => ({ status,body })
const dns = (result: unknown) => ok({ success:true,result,errors:[],messages:[] })
function required(v: unknown): string {
  if (typeof v !== "string" || !v.trim() || v.length > 1500 || v.includes("\0"))
    throw new Refusal("Expected a nonempty text field of up to 1500 characters.")
  return v.trim()
}
function object(v: unknown): Body {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Refusal("Expected an object.")
  return v as Body
}
function dateTime(field: unknown) {
  const value = required(object(field).dateTime)
  const stamp = new Date(value)
  if (!/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d(?::00)?Z$/.test(value) ||
      !Number.isFinite(+stamp) || stamp.toISOString().slice(0,16) !== value.slice(0,16)) throw new Refusal("Use a valid UTC minute aligned date and time.")
  return stamp
}
const address = (author: string) => author.toLowerCase().replaceAll(" ",".") + "@example.test"
const encode = (value: string) => Buffer.from(value).toString("base64url")
function mail(s: Session, row: Item) {
  const labelIds: string[] = []
  if (!latest(s,row.id,"archive")) labelIds.push("INBOX")
  if (!latest(s,row.id,"readMessage")) labelIds.push("UNREAD")
  if (marked(s,row.id,"star")) labelIds.push("STARRED")
  return {
    id:row.id, threadId:row.id, labelIds, snippet:row.body,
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
      throw new Refusal("Use a single demo recipient and plain text.")
    headers.set(key,match[2].trim())
  }
  const target = rows.find(row => address(row.author) === headers.get("to")?.toLowerCase())
  if (!target) throw new Refusal("Use a synthetic sender address from the local mailbox.")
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
  if (!route || !site) throw new Refusal("Unknown local provider route.",404)
  const key = site.id + ":" + run
  const s = work.read(key).state
  if (s.phase !== "Active") throw new Refusal("Complete simulated sign-in first.",403)
  const submit = (fields: Fields) => work.submit(key,site,fields)
  const tail = url.pathname.slice(route.base.length)
  const query = (name: string) => url.searchParams.get(name)?.trim() ?? ""
  const search = (name = "q") => results(site,{ ...s,query:query(name) })
  const rows = records(site,s)
  if (site.id === "gmail") {
    if (method === "GET" && !tail) {
      const ids = url.searchParams.getAll("labelIds")
      const list = mailbox(s,rows).filter(m => ids.every(id => m.labelIds.includes(id)))
        .filter(m => !query("q") || [m.snippet,...m.payload.headers.map(h => h.value)].join(" ").toLowerCase().includes(query("q").toLowerCase()))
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
          throw new Refusal("Open the matching local thread before replying.",409)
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
      if (+end - +start !== 3600000) throw new Refusal("The demo calendar supports one-hour events.")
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
          throw new Refusal("Only unproxied demo A records with automatic TTL are supported.")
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
      if (text.length > 280) throw new Refusal("Use up to 280 characters for this demo post.")
      submit({action:"post",text})
      return ok({data:{id:"local-" + s.history.length,text}},201)
    }
  }
  if (method === "GET" && !tail) {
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
  throw new Refusal("Unsupported local provider operation.",405)
}
