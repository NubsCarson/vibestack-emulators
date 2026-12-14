import type { IncomingHttpHeaders, ServerResponse } from "node:http"
import { eventsRequest } from "./events.ts"
import { fixtures } from "./fixtures.ts"
import { jobRequest } from "./jobs.ts"
import { tileRequest } from "./tiles.ts"
import { venueQuery, venueRequest } from "./venues.ts"
import { civicRequest } from "./civic.ts"
import { discoverEvents } from "./discover-events.ts"
import { feeds } from "./feeds.ts"
import { hnDiscovery } from "./hn.ts"
import { freelanceRequest } from "./freelance.ts"
import { jsonResponse } from "./http.ts"
import { baseUrlPaths } from "../../environment.ts"

const examples = [
  "/google/places/v1/places/gp_nyc_bleecker_roasters",
  "/venues/yelp/v3/businesses/search?categories=coffee&limit=2",
  "/ats/greenhouse/v1/boards/all/jobs?content=true",
  "/ats/lever/v0/postings/all",
  "/ats/ashby/posting-api/job-board/all?includeCompensation=true",
  "/jobs/indeed/v1/search?q=engineer", "/jobs/adzuna/v1/api/jobs/us/search/1?what=react",
  "/jobs/yc/jobs?city=sf", "/exchange/upwork/v1/jobs?city=nyc",
  "/exchange/taskrabbit/v1/taskers?skill=assembly",
  "/jobs/hn/api/v1/search?query=hiring", "/discovery/hn/api/v1/search_by_date?tags=comment",
  "/discovery/arxiv?search_query=agents", "/discovery/openalex?city=nyc",
  "/discovery/youtube-rss?city=sf", "/discovery/meetup?city=nyc",
  "/discovery/luma/sf", "/discovery/eventbrite/nyc", "/discovery/partiful/e/partiful-nyc-1",
  "/events/luma/v1/events/list", "/events/eventbrite/v3/organizations/all/events/",
  "/events/partiful/v1/events", "/municipal/sf.json", "/public-events/nyc-parks.json",
  "/discovery/opendata/chicago", "/tiles/0/0/0.png"
]

const graph = new Map([
  ["/jobs/wellfound/graphql",/\bjobs\b/i],
  ["/exchange/upwork/graphql",/\bmarketplaceJobPostings(?:Search)?\b/i],
  ["/events/meetup/gql",/\b(?:keywordSearch|eventSearch)\b/],
  ["/events/meetup/gql-ext",/\b(?:keywordSearch|eventSearch)\b/],
  ["/discovery/meetup",/\b(?:keywordSearch|eventSearch)\b/]
])

const forbidden = /^(?:__proto__|constructor|prototype|authorization|api[_-]?key|app[_-]?(?:id|key)|access[_-]?token|private[_-]?key|token|bearer|cookie|password|secret|credentials?|email|phone|resume|candidate(?:Name|Summary))$/i

export function invalidNetworkInput(url:URL, headers:IncomingHttpHeaders) {
  return ["cookie","x-auth-token","x-access-token","x-client-secret"].some(name=>headers[name]!==undefined) ||
    [...url.searchParams.keys()].some(key=>forbidden.test(key))
}

function supported(value:unknown, depth=0):boolean {
  if (depth>8) return false
  if (typeof value==="string") return value.length<=4096
  if (value===null || typeof value!=="object") return true
  return Object.entries(value).every(([key,item])=>!forbidden.test(key) && supported(item,depth+1))
}

function dispatch(method:string,url:URL,payload:unknown,headers:IncomingHttpHeaders) {
  const {pathname:path,origin} = url
  if (method === "GET" && path === "/") {
    return jsonResponse({
      service:"network", mode:"read-only", source:"eliza-research/thenetwork",
      paths:baseUrlPaths.network, examples,
      queries:{
        "/google/places/v1/places:searchText":{textQuery:"coffee",pageSize:3},
        "/google/places/v1/places:searchNearby":{locationRestriction:{circle:{center:{latitude:40.7284,longitude:-74.0001},radius:500}}},
        "/mcp/yelp":{jsonrpc:"2.0",id:1,method:"tools/list"},
        "/mcp/jobs":{jsonrpc:"2.0",id:1,method:"tools/list"},
        "/events/meetup/gql-ext":{query:"{ eventSearch { count edges { node { id title } } } }"},
        "/exchange/upwork/graphql":{query:"{ marketplaceJobPostingsSearch { totalCount edges { node { id title } } } }"},
        "/jobs/wellfound/graphql":{query:"{ jobs { id title } }"}
      }
    })
  }
  const tile = tileRequest(method,url,headers["if-none-match"])
  if (tile) return tile
  if (method === "HEAD") return jsonResponse({error:"method_not_allowed"},405)
  let body:Record<string,unknown> = {}
  if (method === "POST") {
    const name = graph.get(path)
    if (path!=="/mcp/jobs" && !name && !venueQuery(path)) return jsonResponse({error:"read_only"},405)
    if (!payload || typeof payload!=="object" || Array.isArray(payload) || !supported(payload))
      return jsonResponse({error:"invalid_fixture_query"},400)
    body = payload as Record<string,unknown>
    if (name && (typeof body.query!=="string" || !name.test(body.query) || /\b(?:mutation|subscription)\b/i.test(body.query)))
      return jsonResponse({error:"unsupported_query"},400)
  }
  const venue = venueRequest(method,url,body,headers)
  if (venue) return venue
  const state = fixtures(origin)
  const detail = /^\/fixtures\/(jobs|events)\/([a-z0-9-]+)(?:\/(apply|application))?$/.exec(path)
  if (detail) {
    if (detail[1]==="jobs") {
      const job = state.jobs.get(detail[2])
      if (job) return jsonResponse({job,acceptingApplications:false})
    } else if (!detail[3]) {
      const event = state.events.get(detail[2])
      if (event) return jsonResponse({event})
    }
  }
  return jobRequest(method,url,body,state) ?? freelanceRequest(method,url,body,state)
    ?? eventsRequest(method,url,body,state) ?? discoverEvents(method,url,body,state)
    ?? hnDiscovery(url,state) ?? feeds(url) ?? civicRequest(url)
    ?? jsonResponse({error:"unknown_fixture_route"},404)
}

export async function networkRequest(res:ServerResponse,method:string,url:URL,payload:unknown,headers:IncomingHttpHeaders) {
  const response = dispatch(method,url,payload,headers)
  const content = Buffer.from(await response.arrayBuffer())
  res.setHeader("content-security-policy","default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  for (const key of ["content-type","content-length","etag","mcp-session-id","x-ratelimit-cost-usd"]) {
    const value = response.headers.get(key)
    if (value!==null) res.setHeader(key,value)
  }
  res.writeHead(response.status)
  res.end(content)
}
