import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { createServer as secureServer } from "node:https"
import { readFileSync } from "node:fs"
import { once } from "node:events"
import { sites, catalog, scopedSite, type Site } from "./catalog.ts"
import { portalAsset } from "../emulators/wikipedia/portal.mjs"
import { guide, references, referencePage } from "./guide.ts"
import { marketAsset } from "./market.ts"
import { publicMark } from "./marks.vibe"
import { preview } from "./illustrations.ts"
import { serveMedia } from "./media.ts"
import { apiRoutes, providerRoute } from "./bridge.ts"
import { taskFor } from "./tasks.ts"
import { directory, documentPage, page } from "./page.ts"
import { calendarProduct, gmailProduct } from "./productivity.ts"
import { cloudflareHome, dnsOverview, docsAsset } from "./cloudflare.ts"
import { cityPath } from "./classifieds.ts"
import { listingCities, servesHost } from "../gen/index.ts"
import { type Fields, type Workspace, Workspaces, Refusal, snapshot, results, records, address, location } from "./workspace.ts"

import { registry, serviceCatalog, upstream } from "./registry.ts"

const css = Buffer.concat(["./styles.css","./music.css","./conversations.css","./social.css","./search.css","./video.css","./market.css","./productivity.css","./reference.css","./cloudflare.css","./billdesk.css","./calendar.css"].map(file => readFileSync(new URL(file, import.meta.url))))
const controls = ["./controls.js","./music.js","./suggestions.js","./social.js","./tools.js","./video.js","./ride.js","./productivity.js","./reference.js","./cloudflare.js","./calendar.js"].map(file => readFileSync(new URL(file,import.meta.url),"utf8")).join("\n")
const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"])
const wikiRoute = /^\/(?:w\/index\.php|wiki\/(?:Special:Search|[a-zA-Z0-9_-]+_\([a-zA-Z0-9_-]+\)))\/?$/
const addressed = /^\/(?!(?:sites|api|guide|registry|references|health)(?:\/|$))(?:[a-zA-Z0-9@_-]+\/)*[a-zA-Z0-9@_-]*$/
const allowed = new Set(["action", "version", "item", "approved", "q", "text", "detail", "position", "tier", "pickup", "date", "time", "slot", "hours", "category", "compensation", "keywords", "email", "phone", "resume"])
async function requestText(req: IncomingMessage, html: boolean) {
  const type = req.headers["content-type"]?.split(";")[0].trim()
  if (type !== (html ? "application/x-www-form-urlencoded" : "application/json"))
    throw new Refusal("Wrong content type.", 415)
  let text = ""
  for await (const chunk of req.setEncoding("utf8")) {
    text += chunk
    if (text.length > 16384) throw new Refusal("Request too large.", 413)
  }
  return text
}
function jsonObject(text: string) {
  let input: unknown
  try { input = JSON.parse(text) } catch { throw new Refusal("Invalid JSON.") }
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Refusal("Expected a JSON object.")
  return input as Record<string, unknown>
}
async function fields(req: IncomingMessage, html: boolean, site: Site) {
  const text = await requestText(req, html)
  const pairs = html ? [...new URLSearchParams(text)] : Object.entries(jsonObject(text))
  const result: Fields = Object.create(null)
  let lucky = false
  let submit = false
  for (const [name, value] of pairs) {
    if (html && site.id === "google" && (name === "btnK" || name === "btnI" || (name === "btnG" && value === ""))) {
      if (submit) throw new Refusal("Ambiguous search button.")
      submit = true
      lucky = name === "btnI"
      continue
    }
    const key = !html ? name : name === "operation" ? "action" : name === site.search.field ? "q"
      : (site.id === "linkedin" || site.id === "x") && name === "toHandle" ? "item"
      : site.id === "gmail" && name === "subjectbox" ? "detail" : name
    if (!allowed.has(key) || Object.hasOwn(result, key) || !["string", "number", "boolean"].includes(typeof value))
      throw new Refusal("Unexpected field.")
    if (String(value).length > 1600 || String(value).includes("\u0000")) throw new Refusal("Invalid field length.")
    result[key] = String(value)
  }
  if (submit && result.action !== "search") throw new Refusal("Unexpected search button.")
  if (html && result.action !== "writeMessage" && pairs.some(([name]) => name === "toHandle"))
    throw new Refusal("Recipient handles are for direct messages only.")
  return { fields: result, lucky }
}

// spec/index.md, "Story: Find and select"
function feelingLucky(site: Site, w: Workspace, form: Fields): Fields {
  const hit = results(site, { ...w.state, query: form.q ?? "" })[0] ?? records(site, w.state)[0]
  return { ...(form.version === undefined ? {} : { version: form.version }), action: "selectItem", item: hit?.id ?? "" }
}

function send(res: ServerResponse, status: number, data: unknown, type = "application/json") {
  res.writeHead(status, { "Content-Type": type + "; charset=utf-8" })
  res.end(type === "application/json" ? JSON.stringify(data) : data)
}

// spec/index.md, "Story: Enter a simulation"
type EmbeddedRun = { origin: string, run: string }
function localFrame({origin,run}: EmbeddedRun): EmbeddedRun {
  const match = typeof origin === "string" && /^http:\/\/(?:127\.0\.0\.1|localhost):([1-9][0-9]{3,4})$/.exec(origin)
  if (!match || Number(match[1]) < 1024 || Number(match[1]) > 65535 || origin !== new URL(origin).origin ||
      typeof run !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(run))
    throw new Error("Provide one HTTP loopback app origin with a port from 1024 to 65535 and one run name.")
  return {origin,run}
}

export async function startTwins({ port = 4319, tls, frame }: { port?: number, tls?: {cert:Buffer, key:Buffer}, frame?: EmbeddedRun } = {}) {
  const parent = frame === undefined ? undefined : localFrame(frame)
  if (parent && (tls || port !== 0)) throw new Error("Embedded tests require a separate temporary HTTP server.")
  const runs = new Workspaces()
  const restrictions = new Map<string, Set<string>>()
  const protocol = tls ? "https:" : "http:"
  const serve = async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("Cache-Control", "no-store")
    res.setHeader("X-Content-Type-Options", "nosniff")
    res.setHeader("Referrer-Policy", "same-origin")
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin")
    const policy = "default-src 'none'; img-src 'self' data:; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; media-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
    res.setHeader("Content-Security-Policy",policy)
    try {
      // spec/index.md, "Story: Enter a simulation / Only this machine reaches a site, by a loopback name or a hostname the catalog lists"
      const host = (req.headers.host ?? "").toLowerCase()
      const [, name = "", port = ""] = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(host) ?? []
      const mapped = tls || parent ? undefined : sites.find(site => site.hosts.includes(name))
      if (!servesHost(name, port, String(req.socket.localPort), !!mapped, loopback.has(req.socket.remoteAddress ?? "")))
        throw new Refusal("Loopback host required.", 403)
      const base = protocol + "//" + host
      const url = new URL(req.url ?? "/", base)
      if (url.origin !== base || (req.headers.origin && req.headers.origin !== base) ||
          (req.method === "POST" && req.headers["sec-fetch-site"] === "cross-site"))
        throw new Refusal("Local requests only.", 403)
      const path = mapped && (addressed.test(url.pathname) || (mapped.id === "wikipedia" && wikiRoute.test(url.pathname))) ? mapped.path + url.pathname.slice(1) : url.pathname
      const scope = req.headers["x-vibestack-namespace"]
      if (scope !== undefined && (typeof scope !== "string" || (url.searchParams.has("run") && url.searchParams.get("run") !== scope)))
        throw new Refusal("Ambiguous run.")
      const run = url.searchParams.get("run") ?? scope ?? "default"
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(run) || url.searchParams.getAll("run").length > 1) throw new Refusal("Invalid run.")
      if (parent && run === parent.run && url.searchParams.has("run") && parent.origin !== base &&
          (path === "/" || path.startsWith("/sites/")) && new URL(parent.origin).hostname === name)
        res.setHeader("Content-Security-Policy",policy.replace("frame-ancestors 'none'","frame-ancestors " + parent.origin))
      if (path.startsWith("/media/")) return serveMedia(req,res,path)
      // spec/index.md, "Story: Participate on a site"
      if (path === "/api/policy" && req.method === "POST") {
        const input = jsonObject(await requestText(req,false))
        const ids: unknown = input.readOnlySites
        if (Object.keys(input).length !== 1 || !Array.isArray(ids) || !ids.length ||
            !ids.every(id => sites.some(site => site.id === id))) throw new Refusal("Choose known read-only sites.")
        if (!restrictions.has(run) && restrictions.size >= 4096) throw new Refusal("Too many restricted runs.",429)
        const policy = new Set([...(restrictions.get(run) ?? []), ...ids])
        restrictions.set(run, policy)
        return send(res, 200, {version:1,run,readOnlySites:[...policy]})
      }
      if (req.method === "GET") {
        const policy = restrictions.get(run)
        const available = () => sites.map(site => scopedSite(site,policy))
        const routes = () => apiRoutes.map(route => policy?.has(route.id)
          ? {...route,methods:route.methods.filter(method => method.startsWith("GET"))} : route)
        if (path === "/health") return send(res, 200, { ok: true, version: 1 })
        if (path === "/api/tasks") return send(res, 200, {
          version:1, run, tasks:available().map(site => taskFor(site,run,runs.read(site.id + ":" + run).state))
        })
        if (path === "/references" || path === "/api/references") {
          const selected = url.searchParams.get("site")
          if (selected && !sites.some(s => s.id === selected)) throw new Refusal("Unknown site.",404)
          return path === "/api/references" ? send(res,200,references(available(),selected)) :
            send(res,200,referencePage(run,available(),selected),"text/html")
        }
        if (path === "/guide") return send(res, 200, guide(run,base,available(),id => runs.read(id + ":" + run)), "text/html")
        if (path === "/registry") return send(res, 200, registry(run,(url.searchParams.get("q") ?? "").slice(0,100),routes()), "text/html")
        if (path === "/sites/gmail/products/gmail/")
          return send(res,200,documentPage("Gmail · Google Workspace",run,gmailProduct(run),"gmail-product"),"text/html")
        if (path === "/sites/gcal/products/calendar/")
          return send(res,200,documentPage("Google Calendar · Google Workspace",run,calendarProduct(run),"gmail-product"),"text/html")
        if (path === "/sites/cloudflare/about/")
          return send(res,200,documentPage("Cloudflare · Connect, protect and build everywhere",run,cloudflareHome(run,(url.searchParams.get("q") ?? "").slice(0,100)),"cloudflare-home"),"text/html")
        if (path === "/sites/cloudflare/dns/") {
          if (runs.read("cloudflare:"+run).state.phase !== "Active") {
            res.writeHead(303,{location:"/sites/cloudflare/?run="+run})
            return res.end()
          }
          return send(res,200,documentPage("Cloudflare DNS · Cloudflare DNS docs",run,dnsOverview(run),"cloudflare"),"text/html")
        }
        if (path === "/api/emulators") return send(res, 200, serviceCatalog)
        if (path === "/api/upstream") return send(res, 200, upstream)
        if (path === "/api/providers") return send(res, 200, {version:1,routes:routes()})
        if (path === "/api/catalog") return send(res, 200, catalog(available()))
        if (path.startsWith("/portal/") || path.startsWith("/marks/") || path.startsWith("/art/") || path.startsWith("/sites/cloudflare/dns/")) {
          const resource = portalAsset(path) ?? publicMark(path) ?? marketAsset(path) ?? docsAsset(path)
          if (!resource) throw new Refusal("Unknown asset.",404)
          if (path.startsWith("/marks/") || path.startsWith("/art/") || path.startsWith("/sites/cloudflare/dns/")) res.setHeader("Content-Security-Policy","default-src 'none'; sandbox")
          res.writeHead(200,{"Content-Type":resource.type})
          res.end(resource.body)
          return
        }
        if (path.startsWith("/previews/")) {
          const art = preview(path)
          if (!art) throw new Refusal("Unknown preview.",404)
          return send(res,200,art,"image/svg+xml")
        }
        if (path === "/controls.js") return send(res, 200, controls, "text/javascript")
        if (path === "/styles.css") return send(res, 200, css, "text/css")
        if (path === "/favicon.ico") return send(res, 204, "")
        if (path === "/") return send(res, 200, directory(run,base,available(),id => runs.read(id + ":" + run)), "text/html")
      }
      const provider = apiRoutes.find(r => path === r.base || path.startsWith(r.base + "/"))
      if (provider) {
        const body = req.method === "POST" ? jsonObject(await requestText(req,false)) : {}
        if (req.method !== "GET" && restrictions.get(run)?.has(provider.id))
          throw new Refusal("This site is read-only in this run.",403)
        const {status,body:response,restliId} = providerRoute(url,req.method ?? "",run,runs,body)
        if (restliId) res.setHeader("x-restli-id",restliId)
        return send(res,status,response)
      }
      const match = /^\/(?:sites\/([a-z]+)(?:\/((?:[a-zA-Z0-9@_-]+\/)*[a-zA-Z0-9@_-]*))?|api\/([a-z]+)\/(state|actions|reset))$/.exec(path)
        ?? (path.startsWith("/sites/wikipedia/") && wikiRoute.test(path.slice("/sites/wikipedia".length))
          ? /^\/sites\/(wikipedia)\/(.+)$/.exec(path) : null)
      const html = !!match?.[1]
      const target = sites.find(s => s.id === (match?.[1] || match?.[3]))
      if (!match || !target) throw new Refusal("Unknown site.", 404)
      const operation = match[4]
      const classified = target.id === "craigslist" && !/^messages(?:\/|$)/.test(match[2] ?? "")
      const area = classified ? /^(?:([a-z]+)(\/post)?\/?)?$/.exec(match[2] ?? "") : null
      // spec/index.md, "Story: Participate on a site"
      const city = area?.[1] ?? (classified && !html ? url.searchParams.get("city") : null) ?? "sfbay"
      const posting = !!area?.[2]
      if (!listingCities.includes(city) || (classified && !area)) throw new Refusal("Unknown city.", 404)
      const posted = req.method === "POST" && operation !== "state" ? await fields(req, html, target) : undefined
      const site = scopedSite(target,restrictions.get(run))
      const key = site.id + ":" + run
      const current = () => runs.read(key)
      // spec/index.md, "Story: Find and select"
      const payload = posted?.lucky ? feelingLucky(site, current(), posted.fields) : posted?.fields
      // spec/index.md, "Story: Find and select / An address opens what it names unless it is already open"
      const before = current().state
      const part = match[2] ?? ""
      const field = site.id === "wikipedia" && /^(?:w\/index\.php|wiki\/Special:Search)\/?$/.test(part) ? "search" :
        site.id === "youtube" && /^watch\/?$/.test(part) ? "v" :
        site.id === "youtube" && /^results\/?$/.test(part) ? "search_query" : /^search\/?$/.test(part) ? "q" : ""
      if (field && url.searchParams.getAll(field).length > 1) throw new Refusal("Ambiguous address.")
      const q = field ? url.searchParams.get(field) ?? "" : ""
      if (field === "search" && (url.searchParams.getAll("title").length > 1 ||
        url.searchParams.has("title") && url.searchParams.get("title") !== "Special:Search"))
        throw new Refusal("Expected Special:Search.")
      const {sub,event} = html && !classified ? address(site, before, part, q) : {sub:""}
      const resume = !classified && part && !sub && before.phase !== "Active"
        ? site.path + part + "?" + new URLSearchParams(field ? {[field]:q.trim(),run} : {run}) : undefined
      const currentAddress = before.phase === "Active" && html && !classified && part && url.searchParams.has("run") &&
        [...url.searchParams.keys()].every(key => key === "run" || Boolean(field) && key === field || field === "search" && ["title","fulltext"].includes(key))
      const place = { city, posting, sub, resume:currentAddress ? url.pathname + url.search : resume,
        ...(site.id === "chase" ? {section:url.searchParams.get("section") ?? ""} : {}) }
      if (req.method === "GET" && html) {
        if (event?.type === "readMessage") runs.submit(key,site,{action:event.type,item:event.refId})
        else if (event) runs.dispatch(key, event)
        return send(res, 200, page(site, run, current(), "", place), "text/html")
      }
      if (req.method === "GET" && operation === "state") return send(res, 200, snapshot(site, run, current(), city))
      if (!payload) throw new Refusal("Method not allowed.", 405)
      if (operation === "reset") payload.action = "reset"
      payload.city = city
      try {
        runs.submit(key, site, payload)
      } catch (error) {
        if (html && error instanceof Refusal) return send(res, error.status, page(site, run, current(), error.message, place), "text/html")
        throw error
      }
      if (!html) return send(res, 200, snapshot(site, run, current(), city))
      const destination = classified ? cityPath(site.path, city, posting && payload.action !== "post") : site.path + location(site, before, current().state, sub, payload)
      res.writeHead(303, { location: resume ?? destination + "?run=" + run })
      res.end()
    } catch (error) {
      if (error instanceof Refusal) return send(res, error.status, { error: error.message })
      send(res, 500, { error: "Internal error." })
    }
  }
  const server = tls ? secureServer(tls, serve) : createServer(serve)
  server.listen(port, "127.0.0.1")
  await once(server, "listening")
  const bound = server.address()
  if (!bound || typeof bound === "string") throw new Error("Expected a loopback port.")
  return {
    origin: protocol + "//127.0.0.1:" + bound.port,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
      server.closeAllConnections()
    })
  }
}
