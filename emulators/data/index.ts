import { once } from "node:events"
import { createServer, type IncomingMessage } from "node:http"
import { sendBytes, sendJson } from "vibestack/emulate"
import { googleMaps } from "./google-maps.ts"
import { isStationRead, radio } from "./radio.ts"
import { cacheRequest, emptyCache } from "./redis-rest.ts"
import { weather } from "./weather.ts"
import { invalidDiscoveryInput, discoveryRequest } from "./discovery/index.ts"
import { discoveryWrites } from "./discovery/fixtures.ts"
import { isMarker } from "./markers.ts"

export const dataServices = {
  radio:["http","VITE_RADIO_STREAM_ORIGIN","GET or HEAD /news.mp3 and 11 other stations. Synthetic WAV streams support byte ranges and play cross-origin like a public stream CDN."],
  "connectivity-check":["http","CONNECTIVITY_CHECK_BASE_URL","GET /generate_204 and POST /__control/mode with mode online or offline."],
  "redis-rest":["http","INFERENCE_CACHE_REST_URL","POST JSON arrays to / or /pipeline. Synthetic ephemeral cache only. EVAL, EVAL_RO, EVALSHA, EVALSHA_RO and SCRIPT LOAD|EXISTS|FLUSH run a sandboxed Lua subset: local, assignment, if/elseif/else, numeric for, return, arithmetic, comparison, and/or/not, .., #, tables, KEYS, ARGV, redis.call/pcall with the supported commands, tonumber, tostring, type and math.floor|ceil|min|max|abs. Other scripts are refused with an ERR error."],
  "open-meteo":["http","OPEN_METEO_BASE_URL","GET /v1/search?name=London or /v1/forecast?latitude=37.77&longitude=-122.42. Fixed QA weather."],
  nominatim:["http","NOMINATIM_BASE_URL","GET /search?q=London, /reverse?lat=51.5&lon=-0.12&zoom=10 or /lookup?osm_ids=R65606 with format json, jsonv2 or geojson and an identifying User-Agent such as VibestackTest/1.0."],
  met:["http","MET_BASE_URL","GET /weatherapi/locationforecast/2.0/compact?lat=37.77&lon=-122.42 with User-Agent VibestackTest/1.0."],
  "google-maps":["maps","GOOGLE_MAPS_BASE_URL","Local Places, geocoding, Routes computeRoutes (X-Goog-FieldMask required; alternatives and TRANSIT) and per-tile PNG and viewport fixtures. Include the API hostname in the URL path."],
  discovery:["http","DISCOVERY_BASE_URL","GET / for local job boards, search, event feeds, public event pages, research feeds and map tiles. Use --json for prefixed URLs. Synthetic fixtures; Luma, Meetup, YC intro and Upwork proposal writes stay in the run namespace."],
} as const

type Id = keyof typeof dataServices

const world = () => ({requests:0, played:[] as string[], mode:"online", checks:0, cache:emptyCache(), writes:discoveryWrites()})
type World = ReturnType<typeof world>

function snapshot(id: Id, { requests, played, mode, checks, cache }: World) {
  if (id === "radio") return {requests,played:[...played]}
  if (id === "connectivity-check") return {requests,mode,checks}
  if (id === "redis-rest") return {requests,commands:cache.commands}
  return {requests}
}

async function json(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > 16384) throw new Error("Fixture too large")
    chunks.push(chunk)
  }
  if (bytes && req.headers["content-type"]?.split(";")[0].trim() !== "application/json") throw new Error("Expected JSON")
  const payload: unknown = bytes ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}
  return {payload,bytes}
}

async function startData(id: Id, { port }: { port: number }) {
  const states = new Map<string,World>()
  const stream = id === "radio" ? radio() : undefined
  const getState = (namespace = "default") => snapshot(id,states.get(namespace) ?? world())
  const server = createServer(async (req,res) => {
    res.setHeader("cache-control","no-store")
    res.setHeader("x-content-type-options","nosniff")
    try {
      const method = req.method ?? "GET"
      const {headers} = req
      const port = res.socket?.localPort
      if (headers.host !== "127.0.0.1:"+port && headers.host !== "localhost:"+port) return sendJson(res,403,{error:"Local requests only"})
      const origin = "http://" + headers.host
      const url = new URL(req.url ?? "/",origin)
      const shared = id === "radio" && isStationRead(method,url.pathname)
      const foreign = (headers.origin !== undefined && headers.origin !== origin) || headers["sec-fetch-site"] === "cross-site"
      res.setHeader("cross-origin-resource-policy",shared ? "cross-origin" : "same-origin")
      if (req.url !== url.pathname + url.search || url.origin !== origin || (!shared && foreign)) {
        return sendJson(res,403,{error:"Local requests only"})
      }
      const unsupportedHeader = ["authorization","proxy-authorization","x-goog-api-key","x-api-key","x-luma-api-key","x-app-token"].some(name => {
        const value = headers[name]
        if (value === undefined) return false
        return req.headersDistinct[name]?.length !== 1 || !isMarker(id,method,url.pathname,name,value)
      })
      const credentialQuery = [...url.searchParams.keys()].filter(key => /^(?:key|api[_-]?key|token|access_token|app[_-]?(?:id|key))$/i.test(key))
      const unsupportedQuery = credentialQuery.some(key =>
        url.searchParams.getAll(key).length !== 1 || !isMarker(id,method,url.pathname,"?"+key,url.searchParams.get(key)))
      for (const key of credentialQuery) url.searchParams.delete(key)
      if (unsupportedHeader || unsupportedQuery
          || (id === "discovery" && invalidDiscoveryInput(url,headers))) {
        return sendJson(res,400,{error:"Use synthetic fixtures without credentials"})
      }
      if (!["GET","HEAD","POST"].includes(method)) return sendJson(res,405,{error:"Method not allowed"})
      const path = url.pathname
      if (method === "GET" && path === "/health") return sendJson(res,200,{ok:true,service:id})
      const named = url.searchParams.getAll("run")
      const namespace = headers["x-vibestack-namespace"] ?? named[0] ?? "default"
      if (typeof namespace !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(namespace) ||
          named.length > 1 || (named.length && named[0] !== namespace)) return sendJson(res,400,{error:"Invalid namespace"})
      const {payload,bytes} = method === "POST" ? await json(req) : {payload:undefined,bytes:0}
      if (path === "/__control/state" && method === "GET") return sendJson(res,200,{ok:true,namespace,state:getState(namespace)})
      if (path === "/__control/reset" && method === "POST") {
        states.delete(namespace)
        return sendJson(res,200,{ok:true,namespace})
      }
      const kept = !foreign || namespace === "default" || states.has(namespace)
      if (kept && !states.has(namespace) && states.size >= 64) return sendJson(res,429,{error:"Reset an unused namespace"})
      const state = states.get(namespace) ?? world()
      if (kept) states.set(namespace,state)
      if (id === "connectivity-check" && path === "/__control/mode" && method === "POST") {
        const mode = payload && typeof payload === "object" && "mode" in payload ? payload.mode : undefined
        if (mode !== "online" && mode !== "offline") return sendJson(res,400,{error:"Use online or offline"})
        state.mode = mode
        return sendJson(res,200,{ok:true,mode})
      }
      if (path.startsWith("/__control/")) return sendJson(res,404,{error:"Unknown control"})
      state.requests++
      if (id === "discovery") return await discoveryRequest(res,method,url,payload,headers,state.writes)
      if (stream) return stream(res,method,path,headers.range,state.played)
      if (id === "connectivity-check") {
        if (!["GET","HEAD"].includes(method) || path !== "/generate_204") return sendJson(res,404,{error:"Unknown probe"})
        state.checks++
        if (state.mode === "offline") return sendJson(res,503,{error:"offline"})
        res.writeHead(204)
        res.end()
        return
      }
      if (id === "redis-rest") return cacheRequest(state.cache,res,method,path,payload,bytes)
      if (id === "google-maps") {
        const answer = googleMaps(method,url,headers,payload)
        return sendBytes(res,answer.status,answer.body,answer.type)
      }
      return weather(id,res,method,url,headers["user-agent"] ?? "")
    } catch {
      if (!res.headersSent) sendJson(res,400,{error:"Invalid local fixture request"})
      else res.destroy()
    }
  })
  server.listen(port,"127.0.0.1")
  await once(server,"listening")
  const bound = server.address()
  if (!bound || typeof bound === "string") throw new Error("Expected a loopback listener")
  const stop = async () => {
    if (!server.listening) return
    const stopped = once(server,"close")
    server.close()
    server.closeAllConnections()
    await stopped
    states.clear()
  }
  return {origin:"http://127.0.0.1:"+bound.port,port:bound.port,getState,stop}
}

export const dataProviders = Object.fromEntries((Object.keys(dataServices) as Id[]).map(id =>
  [id,(options:{port:number}) => startData(id,options)]
)) as Record<Id,(options:{port:number}) => ReturnType<typeof startData>>
