import { createHash, generateKeyPairSync, type KeyObject } from "node:crypto"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { request, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http"
import { connect as connectH2, createSecureServer, type ClientHttp2Session, type Http2ServerRequest, type Http2ServerResponse } from "node:http2"
import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net"
import type { Duplex } from "node:stream"
import { createSecureContext, type SecureContext, type TLSSocket } from "node:tls"
import { sendJson } from "vibestack/emulate"
import type { Route } from "./tls-front.vibe"

/** @throws {never} */
export const manifestText = (): string => readFileSync(new URL("../manifest.json", import.meta.url), "utf8")
/** @throws {never} */
export const env = (name: string): string | undefined => process.env[name]
/** @throws {never} */
export const ecKeyPair = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" })
/** @throws {never} */
export const privatePem = (key: KeyObject): string => key.export({ type: "pkcs8", format: "pem" }).toString()
/** @throws {never} */
export const probe = (url: string, headers: Record<string, string>): Promise<number> => new Promise(resolve => {
  const ask = request(url, { method: "GET", headers, agent: false, timeout: 5000 }, reply => {
    reply.resume()
    resolve(reply.statusCode ?? 0)
  })
  ask.on("timeout", () => ask.destroy())
  ask.on("error", () => resolve(0))
  ask.end()
})
/** @throws {never} */
export const sha1 = (data: Uint8Array): Uint8Array => new Uint8Array(createHash("sha1").update(data).digest())

export interface FrontPlan {
  readonly table: ReadonlyMap<string, Route>
  readonly leafKey: string
  readonly leafPem: (host: string) => string
  readonly controlPort: number
  readonly host: string
  readonly port: number
  readonly authority: (headers: IncomingHttpHeaders, servername?: string) => { readonly host: string, readonly route: Route | undefined }
  readonly tunnels: (host: string, port: string) => boolean
  readonly plainHeaders: (headers: IncomingHttpHeaders) => Record<string, string | string[]>
  readonly select: (route: Route, url: string, headers: IncomingHttpHeaders) => Promise<Route>
  readonly unavailable: (route: Route, host: string, url: string, method: string) => { readonly status: number, readonly body: unknown }
  readonly outward: (current: Route, host: string) => (text: string) => string
  readonly forwardHeaders: (route: Route, host: string, headers: IncomingHttpHeaders, keep: boolean) => Record<string, string | string[]>
}

const hopByHop = new Set(["connection", "keep-alive", "proxy-connection", "proxy-authorization", "proxy-authenticate", "te", "trailer", "transfer-encoding", "upgrade"])
const textual = /^(?:text\/(?!event-stream)|application\/(?:json|xml|javascript|x-www-form-urlencoded)|application\/[\w.+-]+\+(?:json|xml))/i

type Request = IncomingMessage | Http2ServerRequest
type Response = ServerResponse | Http2ServerResponse
type Sessions = Map<string, ClientHttp2Session>

function proxy(plan: FrontPlan, sessions: Sessions, req: Request, res: Response) {
  const { host, route } = plan.authority(req.headers, req.httpVersionMajor === 2 ? (req.socket as TLSSocket).servername || "" : undefined)
  if (!route) {
    req.resume()
    return sendJson(res as ServerResponse, 421, { ok: false, error: "misdirected_request", host })
  }
  void plan.select(route, req.url ?? "/", req.headers).then(chosen => chosen.h2 && req.httpVersionMajor === 2
    ? stream(plan, sessions, chosen, host, req as Http2ServerRequest, res as Http2ServerResponse)
    : forward(plan, chosen, host, req, res)).catch(() => {
    if (res.headersSent) res.destroy()
    else sendJson(res as ServerResponse, 400, { ok: false, error: "bad_request", host })
  })
}

function session(sessions: Sessions, origin: string) {
  const open = sessions.get(origin)
  if (open && !open.closed && !open.destroyed) return open
  const made = connectH2(origin)
  made.on("error", () => made.destroy())
  made.on("close", () => {
    if (sessions.get(origin) === made) sessions.delete(origin)
  })
  sessions.set(origin, made)
  return made
}

function stream(plan: FrontPlan, sessions: Sessions, route: Route, host: string, req: Http2ServerRequest, res: Http2ServerResponse) {
  const { host: authority = "", ...headers } = plan.forwardHeaders(route, host, req.headers, false)
  const upstream = session(sessions, route.upstream.origin).request({ ...headers, ":method": req.method, ":path": route.prefix + req.url, ":authority": authority, ":scheme": "http" },
    { waitForTrailers: true })
  upstream.on("wantTrailers", () => upstream.sendTrailers(plan.plainHeaders(req.trailers)))
  upstream.on("response", reply => {
    res.writeHead(Number(reply[":status"] ?? 502), plan.plainHeaders(reply))
    upstream.pipe(res)
  })
  upstream.on("trailers", trailers => res.addTrailers(plan.plainHeaders(trailers)))
  upstream.on("error", () => {
    if (res.headersSent) res.stream.close(0x2)
    else {
      const failure = plan.unavailable(route, host, req.url, req.method)
      sendJson(res as unknown as ServerResponse, failure.status, failure.body)
    }
  })
  res.on("close", () => {
    if (!res.writableEnded) upstream.close(0x8)
  })
  req.pipe(upstream)
}

function forward(plan: FrontPlan, route: Route, host: string, req: Request, response: Response) {
  const res = response as ServerResponse
  const rewrite = plan.outward(route, host)
  const upstream = request({ host: route.upstream.hostname, port: route.upstream.port, method: req.method, path: route.prefix + (req.url ?? "/"),
    agent: false, headers: plan.forwardHeaders(route, host, req.headers, false) }, reply => {
    const headers: Record<string, string | string[]> = {}
    for (const [key, value] of Object.entries(reply.headers)) {
      if (value === undefined || hopByHop.has(key)) continue
      headers[key] = ["location", "content-location", "link"].includes(key) && typeof value === "string" ? rewrite(value) : value
    }
    const type = reply.headers["content-type"] ?? ""
    if (req.method === "HEAD" || reply.headers["content-encoding"] || !textual.test(type)) {
      res.writeHead(reply.statusCode ?? 502, headers)
      return reply.pipe(res)
    }
    const chunks: Buffer[] = []
    reply.on("data", (chunk: Buffer) => chunks.push(chunk))
    reply.on("end", () => {
      const body = Buffer.from(rewrite(Buffer.concat(chunks).toString("utf8")))
      res.writeHead(reply.statusCode ?? 502, { ...headers, "content-length": String(body.length) })
      res.end(body)
    })
  })
  upstream.on("error", () => {
    if (res.headersSent) res.destroy()
    else {
      const failure = plan.unavailable(route, host, req.url ?? "/", req.method ?? "GET")
      sendJson(res, failure.status, failure.body)
    }
  })
  res.on("close", () => {
    if (!res.writableEnded) upstream.destroy()
  })
  req.pipe(upstream)
}

function upgrade(plan: FrontPlan, req: IncomingMessage, socket: Duplex, head: Buffer) {
  const { host, route } = plan.authority(req.headers)
  if (!route) return socket.end("HTTP/1.1 421 Misdirected Request\r\nConnection: close\r\n\r\n")
  const headers = plan.forwardHeaders(route, host, req.headers, true)
  const lines = Object.entries(headers).flatMap(([key, value]) => (Array.isArray(value) ? value : [value]).map(item => `${key}: ${item}`))
  const upstream = connect(Number(route.upstream.port), route.upstream.hostname, () => {
    upstream.write(`${req.method ?? "GET"} ${route.prefix}${req.url ?? "/"} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`)
    upstream.write(head)
    socket.pipe(upstream).pipe(socket)
  })
  const close = () => {
    upstream.destroy()
    socket.destroy()
  }
  upstream.on("error", close)
  socket.on("error", close)
  upstream.on("close", close)
  socket.on("close", close)
}

async function listen(server: Server, port: number, host: string) {
  server.listen(port, host)
  await once(server, "listening")
  return (server.address() as AddressInfo).port
}

export async function serveFront(plan: FrontPlan) {
  const contexts = new Map<string, SecureContext>()
  const sessions: Sessions = new Map()
  const sockets = new Set<Socket>()
  const secure = createSecureServer({
    allowHTTP1: true,
    settings: { maxConcurrentStreams: 1000 },
    SNICallback: (servername, done) => {
      const host = servername.toLowerCase()
      if (!plan.table.has(host)) return done(new Error("Unrouted host"))
      const context = contexts.get(host) ?? createSecureContext({ key: plan.leafKey, cert: plan.leafPem(host) })
      contexts.set(host, context)
      done(null, context)
    }
  }, (req: Request, res: Response) => proxy(plan, sessions, req, res))
  secure.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => upgrade(plan, req, socket, head))
  secure.on("tlsClientError", (_error, socket) => socket.destroy())
  secure.on("connection", (socket: Socket) => {
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
  })
  const join = (socket: Socket, port: number, first: Buffer) => {
    const inner = connect(port, "127.0.0.1")
    sockets.add(inner)
    inner.on("close", () => {
      sockets.delete(inner)
      socket.destroy()
    })
    socket.on("close", () => inner.destroy())
    inner.on("error", () => socket.destroy())
    inner.write(first)
    socket.pipe(inner).pipe(socket)
  }
  const securePort = await listen(secure, 0, "127.0.0.1")
  const tunnel = (socket: Socket, head: string, rest: Buffer) => {
    const [, target = "", port = ""] = /^CONNECT ([^\s:]+):(\d{1,5}) HTTP\/1\.[01]\r\n/i.exec(head) ?? []
    if (!plan.tunnels(target, port)) {
      const body = `No emulator answers ${target}:${port}. Routed hosts: GET /__control/state\n`
      return socket.end(`HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nContent-Length: ${String(Buffer.byteLength(body))}\r\nConnection: close\r\n\r\n${body}`)
    }
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n")
    join(socket, securePort, rest)
  }
  const gate = createServer(socket => {
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
    socket.on("error", () => socket.destroy())
    let seen = Buffer.alloc(0)
    const take = (chunk: Buffer) => {
      seen = Buffer.concat([seen, chunk])
      const end = seen.indexOf("\r\n\r\n")
      const connecting = seen.subarray(0, 8).toString("latin1").toUpperCase() === "CONNECT "
      if (seen[0] !== 0x16 && end < 0 && (seen.length < 8 || connecting)) {
        if (seen.length > 16_384) socket.destroy()
        return
      }
      socket.off("data", take)
      if (connecting) return tunnel(socket, seen.subarray(0, end + 2).toString("latin1"), seen.subarray(end + 4))
      join(socket, seen[0] === 0x16 ? securePort : plan.controlPort, seen)
    }
    socket.on("data", take)
  })
  const port = await listen(gate, plan.port, plan.host)
  return {
    port,
    stop: async () => {
      for (const socket of sockets) socket.destroy()
      for (const open of sessions.values()) open.destroy()
      await Promise.all([gate, secure].map(server => new Promise<void>(resolve => server.close(() => resolve()))))
    }
  }
}
