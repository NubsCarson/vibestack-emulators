import { asBoolean, asNumber, asRecord, sendBytes, sendJson, type ParsedRequest } from "vibestack/emulate"
import { createFixtureServer } from "../fixture-server.ts"
import { authenticate, authorize, exchange, revoke } from "./oauth.ts"
import { avatar, createSession, summary, workspaceRequest } from "./workspace.ts"

const page = ["cursor", "limit"]
const timeline = ["channel", "oldest", "latest", "inclusive", ...page]
const reads: Record<string, string[]> = {
  "/api/auth.test": [],
  "/api/team.info": [],
  "/api/users.list": page,
  "/api/users.info": ["user"],
  "/api/users.conversations": ["types", "exclude_archived", ...page],
  "/api/conversations.info": ["channel"],
  "/api/conversations.history": timeline,
  "/api/conversations.replies": ["ts", ...timeline],
  "/api/search.messages": ["query", "count", "page"],
}
const reaction = ["channel", "timestamp", "name"]
const message = ["channel", "text", "blocks", "attachments"]
const writes: Record<string, string[]> = {
  "/api/auth.revoke": ["test"],
  "/api/oauth.v2.access": ["client_id", "client_secret", "code", "code_verifier", "redirect_uri", "grant_type", "refresh_token"],
  "/api/conversations.open": ["users"],
  "/api/conversations.mark": ["channel", "ts"],
  "/api/conversations.setTopic": ["channel", "topic"],
  "/api/conversations.leave": ["channel"],
  "/api/chat.postMessage": [...message, "thread_ts", "reply_broadcast", "client_msg_id"],
  "/api/chat.meMessage": ["channel", "text"],
  "/api/chat.update": [...message, "ts"],
  "/api/chat.delete": ["channel", "ts"],
  "/api/reactions.add": reaction,
  "/api/reactions.remove": reaction,
}
const consent = ["client_id", "scope", "user_scope", "redirect_uri", "state", "code_challenge", "code_challenge_method", "namespace", "decision"]
const structured = ["blocks", "attachments"]
const secretLike = /(?:\bxox[baprs]-|\bxapp-|\bBearer\s+|https?:\/\/hooks\.slack\.com\/|\b(?:password|token|secret)\s*[:=])/i

function validField(key: string, raw: unknown) {
  if (["count", "page", "limit"].includes(key)) {
    const n = asNumber(raw)
    return n !== undefined && Number.isInteger(n) && n > 0 && n <= 10000
  }
  if (["inclusive", "reply_broadcast", "exclude_archived", "test"].includes(key)) return asBoolean(raw) !== undefined
  if (key === "users" && Array.isArray(raw)) return raw.length <= 8 && raw.every(v => typeof v === "string")
  const value = structured.includes(key) && typeof raw !== "string" ? JSON.stringify(raw) : raw
  if (typeof value !== "string" || value.length > (key === "text" ? 4000 : structured.includes(key) ? 12000 : 512)) return false
  if (["ts", "thread_ts", "timestamp", "oldest", "latest"].includes(key)) return /^\d{1,16}(?:\.\d{1,12})?$/.test(value)
  if (key === "query" && !value.trim()) return false
  return !secretLike.test(value)
}

function ignoredField(key: string, value: unknown) {
  const text = typeof value === "string" ? value : JSON.stringify(value)
  return key !== "token" && text.length <= 12000 && !secretLike.test(text)
}

function validInput(req: ParsedRequest, allowed: string[]) {
  if (req.pathname === "/api/search.messages" && req.params.query === undefined) return "invalid_arguments"
  const namespace = req.headers["x-vibestack-namespace"]
  if (namespace !== undefined && (!/^[a-zA-Z0-9_-]{1,64}$/.test(namespace) || namespace !== req.explicitNamespace)) return "invalid_arguments"
  if (req.method === "POST") {
    const type = req.headers["content-type"]?.split(";")[0].trim().toLowerCase()
    if (req.url.search || (type !== "application/json" && type !== "application/x-www-form-urlencoded")) return "invalid_arguments"
    if (!asRecord(req.body) && !(type === "application/x-www-form-urlencoded" && req.rawBody === "")) return "invalid_arguments"
  }
  for (const [key, value] of Object.entries(req.params)) {
    if (!/^[A-Za-z0-9_]{1,64}$/.test(key)) return "invalid_arg_name"
    if (!(allowed.includes(key) ? validField(key, value) : ignoredField(key, value))) return "invalid_arguments"
  }
  return undefined
}

export async function createSlackServer({ port }: { port: number }) {
  const server = await createFixtureServer({
    options: { host: "127.0.0.1", port, maxBodyBytes: 16384, maxNamespaces: 64 },
    createInitial: createSession,
    serializeState: summary,
    onRequest(req, res, ctx) {
      const { headers, method, pathname } = req
      const host = "127.0.0.1:" + res.socket?.localPort
      const origin = "http://" + host
      const browser = pathname === "/oauth/v2/authorize" || pathname.startsWith("/avatars/")
      if (headers.host !== host || (headers.origin !== undefined && headers.origin !== origin) ||
          (headers["sec-fetch-site"] === "cross-site" && !(browser && method === "GET")) ||
          (headers.cookie !== undefined && !browser) ||
          ["x-api-key", "x-goog-api-key", "proxy-authorization"].some(name => headers[name] !== undefined))
        return sendJson(res, 403, { ok: false, error: "local_only" })
      if (pathname === "/oauth/v2/authorize") return authorize(req, res, ctx, validInput(req, consent))
      const face = /^\/avatars\/([A-Z0-9]{1,32})_(24|32|48|72|192|512)\.svg$/.exec(pathname)
      if (face && method === "GET")
        return sendBytes(res, 200, Buffer.from(avatar(ctx.getState(), face[1], Number(face[2]))), "image/svg+xml")
      const fields = reads[pathname] ?? writes[pathname]
      if (!fields) return sendJson(res, 404, { ok: false, error: "unknown_method" })
      if (method !== "POST" && !(method === "GET" && Object.hasOwn(reads, pathname)))
        return sendJson(res, 405, { ok: false, error: "method_not_allowed" })
      const state = ctx.getState()
      const actor = pathname === "/api/oauth.v2.access" ? undefined : authenticate(state, headers.authorization)
      if (typeof actor === "string") return sendJson(res, 200, { ok: false, error: actor })
      const error = validInput(req, fields)
      if (error) return sendJson(res, 200, { ok: false, error })
      if (!actor) return exchange(req, res, state)
      if (pathname === "/api/auth.revoke") return revoke(req, res, state)
      workspaceRequest(req, res, state, actor, origin)
    }
  })
  const record = server.requests.record.bind(server.requests)
  server.requests.record = req => {
    const known = Object.hasOwn(reads, req.pathname) || Object.hasOwn(writes, req.pathname) || req.pathname === "/oauth/v2/authorize"
    const pathname = req.pathname.startsWith("/avatars/") ? "/avatars" : "/unknown"
    return record(known || /^\/[a-z-]{1,32}$/.test(req.pathname) ? req : { ...req, pathname })
  }
  return server
}
