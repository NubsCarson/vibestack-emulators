// spec/index.md, "Story: Exchange messages"
import type { IncomingMessage, ServerResponse } from "node:http"
import {
  NAMESPACE_HEADER, asRecord, asString, sendBytes, sendJson,
  type EmulatorOptions, type ParsedRequest
} from "vibestack/emulate"
import { createLocalFixtureServer } from "../data/fixture-server.ts"

const endpoints = ["/","/alerts","/slack","/fixture-log"]
const routes = [...endpoints,"/events","/__control/fault","/__control/requests","/__control/state","/__control/response","/__control/reset"]
const capacity = 64
const statuses = [200,201,202,204,400,401,403,404,408,409,410,413,422,429,500,502,503,504]
const errors = ["invalid_payload","action_prohibited","rate_limited","temporarily_unavailable","internal_error","not_found","forbidden"]
type Override = {status:number,remaining:number,path?:string,error?:string,retryAfter?:number}
type Summary = {previews:string[],blocks:number,attachments:number}
type Attempt = Summary & {id:number,path:string,status:number,accepted:boolean}
type State = {attempts:number,events:Attempt[],override?:Override}

function scope(req: IncomingMessage, fallback: string) {
  const url = URL.parse(req.url ?? "/","http://127.0.0.1")
  if (!url || !routes.includes(url.pathname)) return false
  const header = req.headers[NAMESPACE_HEADER]
  const run = url.searchParams.get("run")
  const namespace = header ?? run ?? fallback
  if (typeof namespace !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(namespace) ||
    ["constructor","prototype"].includes(namespace) || (run !== null && namespace !== run) ||
    url.searchParams.getAll("run").length > 1 || url.searchParams.has("all") || url.searchParams.has("namespace")) return false
  if (url.pathname === "/__control/fault") url.pathname = "/__control/response"
  if (url.pathname === "/__control/reset") url.pathname = "/__control/clear"
  req.url = url.pathname+(url.pathname === "/events" ? url.search : "")
  return {namespace,log:"metadata" as const}
}

function override(raw: unknown): Override | undefined {
  const body = asRecord(raw)
  if (!body || Object.keys(body).some(k => !["status","count","path","method","error","retryAfter"].includes(k))) return
  const {status,count = 1,path,method = "POST",error,retryAfter} = body
  if (typeof status !== "number" || !statuses.includes(status) || method !== "POST" ||
      typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 10) return
  if (path !== undefined && (typeof path !== "string" || !endpoints.includes(path))) return
  if (error !== undefined && (status < 400 || typeof error !== "string" || !errors.includes(error))) return
  if (retryAfter !== undefined && (![429,503].includes(status) || typeof retryAfter !== "number" ||
      !Number.isInteger(retryAfter) || retryAfter < 0 || retryAfter > 60)) return
  return {status,remaining:count,path,error,retryAfter}
}

function summary(req: ParsedRequest): Summary | undefined {
  const type = req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase()
  const slack = req.pathname === "/slack"
  let body = asRecord(req.body)
  if (slack && type === "application/x-www-form-urlencoded") {
    const json = asString(body?.payload)
    if (!json) return
    try { body = asRecord(JSON.parse(json)) } catch { return }
  } else if (type !== "application/json" && !type?.endsWith("+json")) return
  if (!body || !Object.keys(body).length) return
  const {blocks = [],attachments = []} = body
  if (!Array.isArray(blocks) || !Array.isArray(attachments) || blocks.length > 50 || attachments.length > 20 ||
      !blocks.every(b => !!asString(asRecord(b)?.type)) || !attachments.every(a => !!asRecord(a))) return
  if (slack && ((body.text !== undefined && !asString(body.text)?.trim()) ||
      (!body.text && !blocks.length && !attachments.length))) return
  const previews: string[] = []
  const preview = (value: unknown) => {
    const text = asString(value)?.trim()
    if (previews.length >= 4 || !text || !/^(?:demo|test|fixture): [a-z0-9][a-z0-9 .,!?#_-]{0,95}$/i.test(text)) return
    if (/auth|cookie|credential|key|otp|pass|private|secret|session|signature|token|bearer|xox|sk-|\d{4}|[\w-]{24}/i.test(text)) return
    previews.push(text)
  }
  for (const value of [body.text,body.title,body.summary,body.message,asRecord(body.message)?.text,body.event]) preview(value)
  for (const block of blocks) preview(asRecord(asRecord(block)?.text)?.text)
  for (const item of attachments) preview(asRecord(item)?.text)
  return {previews,blocks:blocks.length,attachments:attachments.length}
}

function respond(res: ServerResponse, slack: boolean, status: number, id?:number, rule?:Override) {
  const headers: Record<string,string> = {"cache-control":"no-store"}
  if (rule?.retryAfter !== undefined) headers["retry-after"] = String(rule.retryAfter)
  if (status === 204) {
    res.writeHead(status,headers)
    return void res.end()
  }
  const ok = status < 300
  const error = rule?.error ?? (status === 429 ? "rate_limited" : status >= 500 ? "temporarily_unavailable" : "invalid_payload")
  if (slack) return sendBytes(res,status,Buffer.from(ok ? "ok" : error),"text/plain; charset=utf-8",headers)
  sendJson(res,status,ok ? {ok,id} : {ok,error},headers)
}

export function createWebhookSink(options: EmulatorOptions = {}) {
  return createLocalFixtureServer<State>({
    options:{...options,host:"127.0.0.1",maxBodyBytes:32768,maxRequestLog:128,maxNamespaces:64},
    createInitial:() => ({attempts:0,events:[]}),
    scopeRequest:req => scope(req,options.defaultNamespace ?? "default"),
    onControl(req,res,ctx) {
      const state = ctx.getState()
      if (req.pathname === "/__control/clear" && req.method === "POST") {
        if (req.rawBody.trim() && (!asRecord(req.body) || Object.keys(asRecord(req.body) ?? {}).length)) {
          sendJson(res,400,{ok:false,error:"reset_current_run_only"})
        } else {
          ctx.reset()
          sendJson(res,200,{ok:true,reset:true,namespace:ctx.namespace})
        }
        return true
      }
      if (req.pathname !== "/__control/response") return false
      if (req.method === "POST") {
        const next = override(req.body)
        if (!next) {
          sendJson(res,400,{ok:false,error:"invalid_override"})
          return true
        }
        state.override = next
      } else if (req.method === "DELETE") delete state.override
      else if (req.method !== "GET") return false
      if (req.method !== "GET") ctx.save()
      sendJson(res,200,{ok:true,armed:state.override ? [state.override] : []})
      return true
    },
    onRequest(req,res,ctx) {
      const state = ctx.getState()
      if (req.method === "GET" && req.pathname === "/events") {
        const {after = "0",limit = "50"} = req.query
        if (!/^(0|[1-9]\d*)$/.test(after) || Number(after) > state.attempts ||
            !/^[1-9]\d?$/.test(limit) || Number(limit) > capacity) return sendJson(res,400,{ok:false,error:"invalid_page"})
        const remaining = state.events.filter(e => e.id > Number(after))
        const events = remaining.slice(0,Number(limit))
        return sendJson(res,200,{events,cursor:events.at(-1)?.id ?? Number(after),more:remaining.length > events.length,
          dropped:state.attempts-state.events.length},{"cache-control":"no-store"})
      }
      if (req.method !== "POST" || !endpoints.includes(req.pathname)) return sendJson(res,405,{ok:false,error:"method_not_allowed"})
      const slack = req.pathname === "/slack"
      const payload = summary(req)
      if (!payload) return respond(res,slack,400)
      const rule = state.override?.path && state.override.path !== req.pathname ? undefined : state.override
      const status = rule?.status ?? 200
      if (rule && --rule.remaining === 0) delete state.override
      const id = ++state.attempts
      state.events.push({id,path:req.pathname,status,accepted:status<300,...payload})
      if (state.events.length > capacity) state.events.shift()
      ctx.save()
      respond(res,slack,status,id,rule)
    }
  })
}
