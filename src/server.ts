import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { readFileSync } from "node:fs"
import { once } from "node:events"
import { sites, catalog } from "./catalog.ts"
import { preview } from "./illustrations.ts"
import { serveMedia } from "./media.ts"
import { apiRoutes, providerRoute } from "./bridge.ts"
import { taskFor } from "./tasks.ts"
import { directory, page } from "./page.ts"
import { type Fields, Workspaces, Refusal, snapshot } from "./workspace.ts"

import { registry, upstream } from "./registry.ts"

const css = readFileSync(new URL("./styles.css", import.meta.url))
const allowed = new Set(["action", "version", "item", "approved", "q", "text", "detail", "position", "tier", "pickup", "date", "time", "slot", "hours"])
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
async function fields(req: IncomingMessage, html: boolean): Promise<Fields> {
  const text = await requestText(req, html)
  const pairs = html ? [...new URLSearchParams(text)] : Object.entries(jsonObject(text))
  const result: Fields = Object.create(null)
  for (const [name, value] of pairs) {
    const key = html && name === "operation" ? "action" : name
    if (!allowed.has(key) || Object.hasOwn(result, key) || !["string", "number", "boolean"].includes(typeof value))
      throw new Refusal("Unexpected field. Use synthetic data only.")
    if (String(value).length > 1600 || String(value).includes("\u0000")) throw new Refusal("Invalid field length.")
    result[key] = String(value)
  }
  return result
}

function send(res: ServerResponse, status: number, data: unknown, type = "application/json") {
  res.writeHead(status, { "Content-Type": type + "; charset=utf-8" })
  res.end(type === "application/json" ? JSON.stringify(data) : data)
}

// spec/index.md, "Story: Enter a simulation"
export async function startTwins({ port = 4319 }: { port?: number } = {}) {
  const runs = new Workspaces()
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store")
    res.setHeader("X-Content-Type-Options", "nosniff")
    res.setHeader("Referrer-Policy", "same-origin")
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin")
    res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; style-src 'self'; media-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
    try {
      const host = req.headers.host
      if (!host || !["127.0.0.1", "localhost"].some(h => host === h + ":" + req.socket.localPort))
        throw new Refusal("Loopback host required.", 403)
      const base = "http://" + host
      const url = new URL(req.url ?? "/", base)
      if (url.origin !== base || (req.headers.origin && req.headers.origin !== base) ||
          (req.method === "POST" && req.headers["sec-fetch-site"] === "cross-site"))
        throw new Refusal("Local requests only.", 403)
      const path = url.pathname
      const scope = req.headers["x-vibestack-namespace"]
      if (scope !== undefined && (typeof scope !== "string" || (url.searchParams.has("run") && url.searchParams.get("run") !== scope)))
        throw new Refusal("Ambiguous run.")
      const run = url.searchParams.get("run") ?? scope ?? "default"
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(run) || url.searchParams.getAll("run").length > 1) throw new Refusal("Invalid run.")
      if (path.startsWith("/media/")) return serveMedia(req,res,path)
      if (req.method === "GET") {
        if (path === "/health") return send(res, 200, { ok: true, version: 1 })
        if (path === "/api/tasks") return send(res, 200, {
          version:1, run, tasks:sites.map(site => taskFor(site,run,runs.read(site.id + ":" + run).state))
        })
        if (path === "/registry") return send(res, 200, registry(run,(url.searchParams.get("q") ?? "").slice(0,100)), "text/html")
        if (path === "/api/upstream") return send(res, 200, upstream)
        if (path === "/api/providers") return send(res, 200, {version:1,routes:apiRoutes})
        if (path === "/api/catalog") return send(res, 200, catalog)
        if (path.startsWith("/previews/")) {
          const art = preview(path)
          if (!art) throw new Refusal("Unknown preview.",404)
          return send(res,200,art,"image/svg+xml")
        }
        if (path === "/styles.css") return send(res, 200, css, "text/css")
        if (path === "/favicon.ico") return send(res, 204, "")
        if (path === "/") return send(res, 200, directory(run), "text/html")
      }
      if (apiRoutes.some(r => path === r.base || path.startsWith(r.base + "/"))) {
        const body = req.method === "POST" ? jsonObject(await requestText(req,false)) : {}
        const {status,body:response} = providerRoute(url,req.method ?? "",run,runs,body)
        return send(res,status,response)
      }
      const match = /^\/(?:sites\/([a-z]+)\/?|api\/([a-z]+)\/(state|actions|reset))$/.exec(path)
      const html = !!match?.[1]
      const site = sites.find(s => s.id === (match?.[1] || match?.[2]))
      if (!match || !site) throw new Refusal("Unknown simulation.", 404)
      const key = site.id + ":" + run
      const current = () => runs.read(key)
      if (req.method === "GET" && html) return send(res, 200, page(site, run, current()), "text/html")
      if (req.method === "GET" && match[3] === "state") return send(res, 200, snapshot(site, run, current()))
      if (req.method !== "POST" || match[3] === "state") throw new Refusal("Method not allowed.", 405)
      const payload = await fields(req, html)
      if (match[3] === "reset") payload.action = "reset"
      try {
        runs.submit(key, site, payload)
      } catch (error) {
        if (html && error instanceof Refusal) return send(res, error.status, page(site, run, current(), error.message), "text/html")
        throw error
      }
      if (!html) return send(res, 200, snapshot(site, run, current()))
      res.writeHead(303, { location: site.path + "?run=" + run })
      res.end()
    } catch (error) {
      if (error instanceof Refusal) return send(res, error.status, { error: error.message })
      send(res, 500, { error: "Internal simulation error." })
    }
  })
  server.listen(port, "127.0.0.1")
  await once(server, "listening")
  const bound = server.address()
  if (!bound || typeof bound === "string") throw new Error("Expected a loopback port.")
  return {
    origin: "http://127.0.0.1:" + bound.port,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
      server.closeAllConnections()
    })
  }
}
