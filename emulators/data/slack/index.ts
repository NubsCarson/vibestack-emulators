import { asBoolean, asNumber, asRecord, sendJson, type ParsedRequest } from "vibestack/emulate"
import { createFixtureServer } from "../fixture-server.ts"
import { createSession, summary, workspaceRequest } from "./workspace.ts"

const page = ["cursor", "limit"]
const timeline = ["channel", "oldest", "latest", "inclusive", ...page]
const reads: Record<string, string[]> = {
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
const writes: Record<string, string[]> = {
  "/api/conversations.open": ["users"],
  "/api/conversations.mark": ["channel", "ts"],
  "/api/chat.postMessage": ["channel", "text", "thread_ts", "reply_broadcast", "client_msg_id"],
  "/api/chat.update": ["channel", "text", "ts"],
  "/api/chat.delete": ["channel", "ts"],
  "/api/reactions.add": reaction,
  "/api/reactions.remove": reaction,
}

function validField(key: string, value: unknown) {
  if (["count", "page", "limit"].includes(key)) {
    const n = asNumber(value)
    return n !== undefined && Number.isInteger(n) && n > 0 && n <= 10000
  }
  if (["inclusive", "reply_broadcast", "exclude_archived"].includes(key)) return asBoolean(value) !== undefined
  if (key === "users" && Array.isArray(value)) return value.length <= 8 && value.every(v => typeof v === "string")
  if (typeof value !== "string" || value.length > (key === "text" ? 4000 : 512)) return false
  if (["ts", "thread_ts", "timestamp", "oldest", "latest"].includes(key)) return /^\d{1,16}(?:\.\d{1,12})?$/.test(value)
  if (key === "query" && !value.trim()) return false
  return !/(?:\bxox[baprs]-|\bxapp-|\bBearer\s+|https?:\/\/hooks\.slack\.com\/|\b(?:password|token|secret)\s*[:=])/i.test(value)
}

function validInput(req: ParsedRequest, allowed: string[]) {
  if (req.pathname === "/api/search.messages" && req.params.query === undefined) return false
  const namespace = req.headers["x-vibestack-namespace"]
  if (namespace !== undefined && (!/^[a-zA-Z0-9_-]{1,64}$/.test(namespace) || namespace !== req.explicitNamespace)) return false
  if (req.method === "POST") {
    const type = req.headers["content-type"]?.split(";")[0].trim().toLowerCase()
    if (req.url.search || (type !== "application/json" && type !== "application/x-www-form-urlencoded")) return false
    if (!asRecord(req.body) && !(type === "application/x-www-form-urlencoded" && req.rawBody === "")) return false
  }
  return Object.entries(req.params).every(([key, value]) => allowed.includes(key) && validField(key, value))
}

export async function createSlackServer({ port }: { port: number }) {
  const server = await createFixtureServer({
    options: { host: "127.0.0.1", port, maxBodyBytes: 16384, maxNamespaces: 64 },
    createInitial: createSession,
    serializeState: summary,
    onRequest(req, res, ctx) {
      const { headers, method, pathname } = req
      const host = "127.0.0.1:" + res.socket?.localPort
      if (headers.host !== host || (headers.origin !== undefined && headers.origin !== "http://" + host) ||
          headers["sec-fetch-site"] === "cross-site" || headers.cookie !== undefined ||
          ["x-api-key", "x-goog-api-key", "proxy-authorization"].some(name => headers[name] !== undefined))
        return sendJson(res, 403, { ok: false, error: "local_only" })
      const fields = reads[pathname] ?? writes[pathname]
      if (!fields) return sendJson(res, 404, { ok: false, error: "unknown_method" })
      if (method !== "POST" && !(method === "GET" && Object.hasOwn(reads, pathname)))
        return sendJson(res, 405, { ok: false, error: "method_not_allowed" })
      if (headers.authorization !== "Bearer demo-only")
        return sendJson(res, 401, { ok: false, error: "invalid_auth" })
      if (!validInput(req, fields)) return sendJson(res, 400, { ok: false, error: "invalid_arguments" })
      workspaceRequest(req, res, ctx.getState())
    }
  })
  const record = server.requests.record.bind(server.requests)
  server.requests.record = req => {
    const known = Object.hasOwn(reads, req.pathname) || Object.hasOwn(writes, req.pathname)
    return record(known || /^\/[a-z-]{1,32}$/.test(req.pathname) ? req : { ...req, pathname: "/unknown" })
  }
  return server
}
