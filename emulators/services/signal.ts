// spec/index.md, "Story: Exchange messages"
import type { ServerResponse } from "node:http"
import {
  asBoolean, asRecord, asString, sendBytes, sendJson,
  type EmulatorContext, type EmulatorOptions, type ParsedRequest, type SseEnvelope
} from "vibestack/emulate"
import { createLocalFixtureServer } from "../data/fixture-server.ts"

const contacts = [
  { id:"river", name:"River Ellis" },
  { id:"jo", name:"Jo Quinn" },
  { id:"sol", name:"Sol Vega" }
]
const groups = [{ id:"garden", name:"Community garden", members:["me","river","jo"] }]
const known = (id: unknown) => contacts.some(c => c.id === id) || groups.some(g => g.id === id)

type Message = {
  id: string
  threadId: string
  from: string
  to: string
  text: string
  attachmentIds: string[]
  read: boolean
  replyTo?: string
  clientMessageId?: string
}

type State = {
  messages: Message[]
  attachments: { id:string, name:string, text:string }[]
  events: SseEnvelope[]
}

function fresh(): State {
  return {
    messages:[
      {id:"m1",threadId:"river",from:"river",to:"me",text:"Can we meet by the greenhouse?",read:false,attachmentIds:[]},
      {id:"m2",threadId:"garden",from:"jo",to:"garden",text:"Here is the planting plan.",read:false,attachmentIds:["a1"]}
    ],
    attachments:[{id:"a1",name:"planting-plan.txt",text:"North bed: peas\nSouth bed: squash\n"}],
    events:[]
  }
}

function fail(res: ServerResponse, status: number, error: string) {
  sendJson(res,status,{ok:false,error})
}

function emit(ctx: EmulatorContext<State>, event: "message" | "read", data: Message) {
  const {events} = ctx.getState()
  const frame = {event,id:String(events.length+1),namespace:ctx.namespace,data:{...data}}
  events.push(frame)
  ctx.save()
  ctx.sse.broadcast(frame)
}

function deliver(req: ParsedRequest, res: ServerResponse, ctx: EmulatorContext<State>, incoming: boolean) {
  const state = ctx.getState()
  const body = asRecord(req.body)
  const fields = incoming ? ["from","group"] : ["to","clientMessageId"]
  if (!body || Object.keys(body).some(k => ![...fields,"text","replyTo","attachmentIds"].includes(k))) {
    return fail(res,400,"invalid_message")
  }
  const from = incoming ? asString(body.from) : "me"
  const to = incoming ? (body.group === undefined ? "me" : asString(body.group)) : asString(body.to)
  if (!from || (incoming && !contacts.some(c => c.id === from))) return fail(res,404,"unknown_sender")
  if (!to || (!incoming && !known(to))) return fail(res,404,"unknown_recipient")
  if (incoming && body.group !== undefined && !groups.some(g => g.id === to && g.members.includes(from))) {
    return fail(res,403,"not_a_member")
  }
  const threadId = to === "me" ? from : to
  const text = asString(body.text)?.trim()
  if (!text || text.length > 4000) return fail(res,400,"invalid_text")
  const replyTo = asString(body.replyTo)
  if (body.replyTo !== undefined && !state.messages.some(m => m.id === replyTo && m.threadId === threadId)) {
    return fail(res,400,"reply_outside_thread")
  }
  const attachmentIds: unknown = body.attachmentIds === undefined ? [] : body.attachmentIds
  if (!Array.isArray(attachmentIds) || attachmentIds.length > 4 || new Set(attachmentIds).size !== attachmentIds.length ||
      !attachmentIds.every((id): id is string => state.attachments.some(a => a.id === id))) {
    return fail(res,400,"invalid_attachments")
  }
  const clientMessageId = asString(body.clientMessageId)
  if (body.clientMessageId !== undefined && (!clientMessageId || !/^[a-zA-Z0-9_-]{1,64}$/.test(clientMessageId))) {
    return fail(res,400,"invalid_client_message_id")
  }
  if (clientMessageId) {
    const sent = state.messages.find(m => m.clientMessageId === clientMessageId)
    if (sent) {
      if (sent.to !== to || sent.text !== text || sent.replyTo !== replyTo || sent.attachmentIds.join() !== attachmentIds.join()) {
        return fail(res,409,"client_message_id_reused")
      }
      return sendJson(res,200,sent)
    }
  }
  if (state.messages.length >= 500) return fail(res,409,"inbox_full")
  const message = {id:"m"+String(state.messages.length+1),threadId,from,to,text,attachmentIds,read:!incoming,replyTo,clientMessageId}
  state.messages.push(message)
  emit(ctx,"message",message)
  sendJson(res,201,message)
}

export async function createSignalEmulator(options: EmulatorOptions = {}) {
  const server = await createLocalFixtureServer<State>({
    options:{...options,host:"127.0.0.1",maxBodyBytes:32768},
    createInitial:fresh,
    onReset(params, ctx) {
      if (asBoolean(params.all)) return ctx.sse.closeAll()
      const ns = asString(params.namespace)?.trim() || ctx.namespace
      ctx.sse.closeWhere(meta => meta?.namespace === ns)
    },
    onControl(req, res, ctx) {
      if (req.pathname !== "/__control/message" || req.method !== "POST") return false
      deliver(req,res,ctx,true)
      return true
    },
    onRequest(req, res, ctx) {
      const {pathname:path,method,query} = req
      const {messages,attachments,events} = ctx.getState()
      const body = asRecord(req.body)
      if (method === "GET") {
        if (path === "/status") {
          return sendJson(res,200,{simulated:true,self:"me",unread:messages.filter(m => !m.read).length,cursor:events.length})
        }
        if (path === "/contacts") return sendJson(res,200,{contacts,groups})
        if (path.startsWith("/contacts/")) {
          const contact = [...contacts,...groups].find(c => "/contacts/"+c.id === path)
          return contact ? sendJson(res,200,contact) : fail(res,404,"unknown_contact")
        }
        if (path === "/search") {
          const q = query.q?.trim().toLowerCase()
          if (!q || q.length > 128) return fail(res,400,"invalid_query")
          return sendJson(res,200,{
            contacts:contacts.filter(c => (c.name+" "+c.id).toLowerCase().includes(q)),
            groups:groups.filter(g => g.name.toLowerCase().includes(q)),
            messages:messages.filter(m => m.text.toLowerCase().includes(q))
          })
        }
        if (path === "/messages") {
          if (query.thread !== undefined && !known(query.thread)) return fail(res,404,"unknown_thread")
          const list = query.thread ? messages.filter(m => m.threadId === query.thread) : messages
          const limit = Number(query.limit ?? "50")
          const start = query.after === undefined ? 0 : list.findIndex(m => m.id === query.after)+1
          if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || (query.after !== undefined && !start)) {
            return fail(res,400,"invalid_page")
          }
          const page = list.slice(start,start+limit)
          return sendJson(res,200,{messages:page,next:start+page.length < list.length ? page.at(-1)?.id : null})
        }
        if (path.startsWith("/messages/")) {
          const message = messages.find(m => "/messages/"+m.id === path)
          return message ? sendJson(res,200,message) : fail(res,404,"unknown_message")
        }
        if (path.startsWith("/attachments/")) {
          const attachment = attachments.find(a => "/attachments/"+a.id === path)
          if (!attachment) return fail(res,404,"unknown_attachment")
          return sendBytes(res,200,Buffer.from(attachment.text),"text/plain; charset=utf-8",{
            "content-disposition":'attachment; filename="'+attachment.name+'"',"x-content-type-options":"nosniff","cache-control":"no-store"
          })
        }
        if (path === "/events") {
          const cursor = req.headers["last-event-id"] ?? query.after ?? String(events.length)
          if (!/^(0|[1-9]\d*)$/.test(cursor) || Number(cursor) > events.length) return fail(res,400,"invalid_cursor")
          const namespace = ctx.namespace
          return ctx.sse.connect(res,{meta:{namespace},filter:e => e.namespace === namespace,replay:events.slice(Number(cursor))})
        }
      }
      if (method === "POST") {
        if (path === "/send") return deliver(req,res,ctx,false)
        if (path === "/read") {
          const message = messages.find(m => m.id === body?.messageId)
          if (!message) return fail(res,404,"unknown_message")
          if (!message.read) {
            message.read = true
            emit(ctx,"read",message)
          }
          return sendJson(res,200,message)
        }
        if (path === "/attachments") {
          const name = asString(body?.name)
          const text = asString(body?.text)
          if (!name || !/^[a-zA-Z0-9_-]{1,64}\.txt$/.test(name) || !text || Buffer.byteLength(text)>8192 ||
              Object.keys(body ?? {}).some(k => k !== "name" && k !== "text")) return fail(res,400,"invalid_attachment")
          if (attachments.length >= 32) return fail(res,409,"attachments_full")
          const id = "a"+String(attachments.length+1)
          attachments.push({id,name,text})
          ctx.save()
          return sendJson(res,201,{id,name,bytes:Buffer.byteLength(text)})
        }
      }
      fail(res,404,"unknown_route")
    }
  })
  return {...server,reset(ns = server.defaultNamespace) {
    server.reset(ns)
    server.sse.closeWhere(meta => meta?.namespace === ns)
  }}
}
