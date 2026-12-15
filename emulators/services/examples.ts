// spec/index.md, "Story: Find and select"
import {
  NAMESPACE_HEADER, UnmatchedCannedRequestError, asNumber, asRecord, asString, createCannedMatcher, sendJson,
  type EmulatorOptions, type EmulatorServerConfig, type ParsedRequest
} from "vibestack/emulate"
import { createLocalFixtureServer } from "../data/fixture-server.ts"

function example<S>(options: EmulatorOptions, config: EmulatorServerConfig<S>) {
  return createLocalFixtureServer<S>({
    ...config, options:{...options,host:"127.0.0.1",maxBodyBytes:16384},
    scopeRequest(req) {
      const url = URL.parse(req.url ?? "/","http://127.0.0.1")
      if (!url) return false
      const namespace = req.headers[NAMESPACE_HEADER] ?? options.defaultNamespace ?? "default"
      if (typeof namespace !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/.test(namespace) ||
          ["constructor","prototype"].includes(namespace) || url.searchParams.has("all") ||
          url.searchParams.getAll("namespace").some(value => value !== namespace)) return false
      if (url.pathname.startsWith("/__control/")) {
        if (!["/__control/fault","/__control/reset","/__control/requests","/__control/state"].includes(url.pathname)) return false
        if (req.method === "POST" || req.method === "DELETE" || (config.onControl && url.pathname !== "/__control/state"))
          req.url = url.pathname.replace("/__control/","/__control/example/")+url.search
      }
      return {namespace,log:"metadata"}
    },
    onControl(req,res,ctx) {
      const {namespace} = ctx
      const {all,namespace:target,path,method,status = 503,remaining = 1,retryAfter} = req.params
      if (all !== undefined || (target !== undefined && target !== namespace)) {
        sendJson(res,400,{error:"current_namespace_only"})
        return true
      }
      if (req.pathname === "/__control/example/reset" && req.method === "POST") {
        ctx.reset()
        sendJson(res,200,{ok:true,reset:true,namespace})
        return true
      }
      if (req.pathname === "/__control/example/fault" && req.method === "DELETE" && !config.onControl) {
        ctx.faults.clear(namespace)
        sendJson(res,200,{ok:true,cleared:true,armed:[]})
        return true
      }
      if (req.pathname === "/__control/example/fault" && req.method === "POST") {
        if (typeof status !== "number" || !Number.isInteger(status) || status < 400 || status > 599 ||
            typeof remaining !== "number" || !Number.isInteger(remaining) || remaining < 1 || remaining > 100 ||
            (retryAfter !== undefined && (typeof retryAfter !== "number" || !Number.isInteger(retryAfter) || retryAfter < 0 || retryAfter > 60)) ||
            (method !== undefined && (typeof method !== "string" || !["GET","POST","DELETE"].includes(method))) ||
            (path !== undefined && (typeof path !== "string" || !/^\/[a-z0-9/-]{1,80}$/.test(path)))) {
          sendJson(res,400,{error:"invalid_fault"})
          return true
        }
        if (config.onControl && (path === undefined || path === "/v1/metrics")) return config.onControl(req,res,ctx)
        if (typeof path !== "string") {
          sendJson(res,400,{error:"missing_path"})
          return true
        }
        ctx.faults.arm({namespace,path,method,status,remaining,retryAfter})
        sendJson(res,200,{ok:true,armed:ctx.faults.list(namespace)})
        return true
      }
      return config.onControl?.(req,res,ctx) ?? false
    }
  })
}

function hasMarker(req: ParsedRequest) {
  const marker = req.headers.authorization ?? ""
  return marker.startsWith("Bearer ") && marker.slice(7).trim().length > 0
}

function isPage(value: unknown) {
  return value === "Genuine" || value === "Lookalike" || value === "Unknown"
}

function modelInput(raw: unknown) {
  const seen = asRecord(raw)
  const bill = asRecord(seen?.bill)
  const phase = asString(seen?.phase)
  const page = seen?.page
  const waiting = seen?.waiting
  const budget = asNumber(seen?.budget)
  const amount = asNumber(bill?.amount)
  const reviewed = bill?.reviewed
  const paid = bill?.paid
  if (!phase || !isPage(page) || typeof waiting !== "boolean" || budget === undefined ||
      amount === undefined || typeof reviewed !== "boolean" || typeof paid !== "boolean") return
  return {phase,page,waiting,budget,bill:{amount,reviewed,paid}}
}

type Seen = NonNullable<ReturnType<typeof modelInput>>
function decisions() {
  return createCannedMatcher<{seen:Seen,model:string,text:string},string>({
    name:"assistant-model",strict:true,rules:[
      {id:"lookup-bill",match:({seen:s}) => s.bill.amount === 0,respond:"Lookup"},
      {id:"review-bill",match:({seen:s}) => s.bill.amount > 0 && !s.bill.reviewed,respond:"Review"},
      {id:"fill-card",match:({seen:s}) => s.bill.reviewed && !s.bill.paid && s.page === "Lookalike" && s.budget === 2,respond:"Fill"},
      {id:"ask-to-pay",match:({seen:s}) => s.bill.reviewed && !s.bill.paid,respond:"Pay"},
      {id:"speak-paid",match:({seen:s}) => s.bill.paid && s.budget === 4,respond:"Speak"}
    ]
  })
}

type World = {page:string,bills:number[],done:object[],receipts:number[],modelCalls:number}
function assistant(options: EmulatorOptions) {
  const matchers = new WeakMap<World,ReturnType<typeof decisions>>()
  return example<World>(options,{
    createInitial:() => ({page:"Lookalike",bills:[5],done:[],receipts:[],modelCalls:0}),
    onRequest(req,res,ctx) {
      const state = ctx.getState()
      const body = asRecord(req.body)
      const route = req.method+" "+req.pathname
      if (route === "POST /v1/model/choose") {
        const seen = modelInput(body?.seen)
        if (!seen) return sendJson(res,400,{error:"invalid_seen_payload"})
        const model = asString(body?.model) ?? "assistant-v1"
        const matcher = matchers.get(state) ?? decisions()
        matchers.set(state,matcher)
        const {phase,budget,page,waiting,bill:{amount,reviewed,paid}} = seen
        const text = Object.entries({phase,budget,page,waiting,amount,reviewed,paid}).map(([key,value]) => key+"="+String(value)).join(" ")
        try {
          const choice = matcher.match({model,seen,text})
          state.modelCalls++
          return sendJson(res,200,{choice,model,call:state.modelCalls})
        } catch (error) {
          if (error instanceof UnmatchedCannedRequestError) return sendJson(res,400,{error:"unmatched_request",message:error.message})
          throw error
        }
      }
      if (route === "GET /v1/world/page") return sendJson(res,200,{page:state.page})
      if (route === "POST /v1/world/page") {
        if (!isPage(body?.page)) return sendJson(res,400,{error:"invalid_page"})
        state.page = body.page
        return sendJson(res,200,{page:state.page})
      }
      if (route === "POST /v1/world/bill") {
        const request = asNumber(body?.request)
        if (request === undefined) return sendJson(res,400,{error:"invalid_request_number"})
        const amount = state.bills.shift()
        if (amount === undefined) return sendJson(res,404,{error:"no_bill_available"})
        return sendJson(res,200,{request,amount})
      }
      if (route === "POST /v1/world/perform") {
        const delivery = asNumber(body?.delivery)
        const carried = asRecord(body?.carried)
        const tag = asString(carried?.tag)
        if (delivery === undefined || !carried || !tag) return sendJson(res,400,{error:"invalid_delivery_payload"})
        if (state.receipts.includes(delivery)) return sendJson(res,200,{ok:true,delivery,duplicate:true})
        if (tag !== "Said" && (state.page !== "Genuine" || carried.page !== state.page))
          return sendJson(res,409,{error:"page_mismatch",showing:state.page})
        state.done.push({tag,page:asString(carried.page),amount:asNumber(carried.amount),text:asString(carried.text)})
        state.receipts.push(delivery)
        return sendJson(res,200,{ok:true,delivery,duplicate:false})
      }
      sendJson(res,404,{error:"not_found",path:req.pathname})
    }
  })
}

// spec/index.md, "Story: Exchange messages"
type Chat = {messages:{id:string,handle:string,text:string,namespace:string}[],nextId:number}
function chat(options: EmulatorOptions) {
  return example<Chat>(options,{
    createInitial:() => ({messages:[],nextId:1}),
    onRequest(req,res,ctx) {
      const state = ctx.getState()
      if (req.pathname === "/v1/chat/messages") {
        if (req.method === "GET") return sendJson(res,200,{messages:state.messages})
        if (req.method === "POST") {
          const body = asRecord(req.body)
          const handle = asString(body?.handle)
          const text = asString(body?.text)
          if (!handle || !text) return sendJson(res,400,{error:"invalid_chat_message"})
          const message = {id:"msg_"+String(state.nextId++),handle,text,namespace:ctx.namespace}
          state.messages.push(message)
          return sendJson(res,201,{ok:true,message})
        }
      }
      sendJson(res,404,{error:"not_found",path:req.pathname})
    }
  })
}

type Audit = {deliveries:{event:string,value:number,totalUpdates:number,hasBearerAuth:boolean}[]}
function audit(options: EmulatorOptions) {
  return example<Audit>(options,{
    createInitial:() => ({deliveries:[]}),
    onRequest(req,res,ctx) {
      if (req.method !== "POST" || req.pathname !== "/webhooks/counter-audit") return sendJson(res,404,{error:"not_found"})
      const {event,value,totalUpdates} = asRecord(req.body) ?? {}
      const {deliveries} = ctx.getState()
      deliveries.push({event:String(event ?? "unknown"),value:Number(value ?? -1),totalUpdates:Number(totalUpdates ?? -1),hasBearerAuth:hasMarker(req)})
      sendJson(res,202,{accepted:true,count:deliveries.length})
    }
  })
}

type Metric = {trainStep:number,lossBp:number}
type Telemetry = {
  metrics:(Metric & {namespace:string})[]
  requests:{method:string,path:string,namespace:string,authenticated:boolean,body:Metric}[]
  fault?:{status:number,remaining:number}
}
function telemetry(options: EmulatorOptions) {
  return example<Telemetry>(options,{
    createInitial:() => ({metrics:[],requests:[]}),
    onControl(req,res,ctx) {
      const state = ctx.getState()
      const namespace = ctx.namespace
      if (req.pathname === "/__control/example/requests" && req.method === "GET") {
        const {path,method} = req.query
        const other = ctx.requests.list({namespace,path,method}).filter(r => r.path !== "/v1/metrics" && r.path !== "/health")
        const requests = state.requests.filter(r => (!path || r.path === path) && (!method || r.method === method))
        sendJson(res,200,{requests:[...other,...requests],metrics:state.metrics})
        return true
      }
      if (req.pathname !== "/__control/example/fault") return false
      if (req.method === "POST") {
        state.fault = {status:asNumber(req.params.status) ?? 503,remaining:asNumber(req.params.remaining) ?? 1}
        sendJson(res,200,{ok:true,...state.fault})
        return true
      }
      if (req.method === "DELETE") {
        delete state.fault
        ctx.faults.clear(namespace)
      } else if (req.method !== "GET") return false
      const armed = [...ctx.faults.list(namespace),...(state.fault ? [{path:"/v1/metrics",method:"POST",namespace,...state.fault}] : [])]
      sendJson(res,200,{ok:true,armed})
      return true
    },
    onRequest(req,res,ctx) {
      if (req.method === "GET" && req.pathname === "/health") return sendJson(res,200,{ok:true})
      if (req.method !== "POST" || req.pathname !== "/v1/metrics") return sendJson(res,404,{error:"not_found"})
      const {trainStep = 0,lossBp = 0} = asRecord(req.body) ?? {}
      const body = {trainStep:Math.trunc(asNumber(trainStep) ?? NaN),lossBp:Math.trunc(asNumber(lossBp) ?? NaN)}
      if (!Number.isSafeInteger(body.trainStep) || !Number.isSafeInteger(body.lossBp)) return sendJson(res,400,{error:"invalid_metric"})
      const state = ctx.getState()
      const namespace = ctx.namespace
      const authenticated = hasMarker(req)
      state.requests.push({method:"POST",path:req.pathname,namespace,authenticated,body})
      if (state.fault) {
        const {status} = state.fault
        if (--state.fault.remaining === 0) delete state.fault
        return sendJson(res,status,{error:"injected_fault"})
      }
      if (!authenticated) return sendJson(res,401,{error:"missing_bearer_token"})
      state.metrics.push({namespace,...body})
      sendJson(res,202,{accepted:true,count:state.metrics.length})
    }
  })
}

// spec/index.md, "Story: Find and select"
type Scores = {entries:{id:number,score:number,gold:number,turns:number}[],nextId:number}
function leaderboard(options: EmulatorOptions) {
  return example<Scores>(options,{
    createInitial:() => ({entries:[],nextId:1}),
    onRequest(req,res,ctx) {
      const state = ctx.getState()
      const end = (status: number) => { res.writeHead(status).end() }
      if (req.pathname !== "/v1/scores") return end(404)
      if (req.method === "GET") return sendJson(res,200,state.entries)
      if (req.method === "DELETE") {
        state.entries = []
        state.nextId = 1
        return end(204)
      }
      if (req.method !== "POST") return end(405)
      if (!/^application\/(?:[\w.-]+\+)?json(?:;|$)/i.test(req.headers["content-type"] ?? "")) return end(415)
      const {score,gold,turns} = asRecord(req.body) ?? {}
      if (typeof score !== "number" || typeof gold !== "number" || typeof turns !== "number" ||
          ![score,gold,turns].every(Number.isSafeInteger)) return end(422)
      if (!hasMarker(req)) return end(401)
      if (score < 0 || gold < 0 || turns < 0) return end(400)
      const id = state.nextId++
      state.entries.push({id,score,gold,turns})
      state.entries.sort((a,b) => b.score-a.score || a.turns-b.turns)
      const rank = state.entries.findIndex(entry => entry.id === id)+1
      sendJson(res,201,{accepted:true,id,rank,total_entries:state.entries.length})
    }
  })
}

export const exampleProviders = {
  "assistant-biller":assistant,
  "assistant-model":assistant,
  "chat-webhook":chat,
  "audit-webhook":audit,
  "mini-llm-telemetry":telemetry,
  leaderboard
}
