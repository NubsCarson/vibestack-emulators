// spec/index.md, "Story: Find and select"
import assert from "node:assert/strict"

const page = "/v1/world/page"
const bill = "/v1/world/bill"
const perform = "/v1/world/perform"
const model = "/v1/model/choose"
const chat = "/v1/chat/messages"
const audit = "/webhooks/counter-audit"
const metrics = "/v1/metrics"
const scores = "/v1/scores"
const events = "/__control/requests"
const fault = "/__control/fault"
const state = "/__control/state"
const reset = "/__control/reset"

const journeys = {
  async "assistant-biller"(send) {
    assert.deepEqual(await send(page),{page:"Lookalike"})
    await send(page,{page:"invalid"},400)
    await send(bill,{},400)
    assert.deepEqual(await send(bill,{request:3}),{request:3,amount:5})
    await send(bill,{request:4},404)
    const first = {delivery:1,carried:{tag:"Submitted",page:"Genuine",amount:5}}
    assert.deepEqual(await send(perform,first,409),{error:"page_mismatch",showing:"Lookalike"})
    await send(page,{page:"Genuine"})
    assert.equal((await send(perform,first)).duplicate,false)
    await send(page,{page:"Unknown"})
    assert.equal((await send(perform,first)).duplicate,true)
    const second = {tag:"Said",text:"paid"}
    await send(perform,{delivery:2,carried:second})
    assert.deepEqual((await send(state)).state.done,[first.carried,second])
    assert.equal((await send(page,undefined,200,"b")).page,"Lookalike")
    await send(bill,{request:5},200,"b")
  },
  async "assistant-model"(send) {
    const seen = {phase:"Asking",budget:2,page:"Lookalike",waiting:false,bill:{amount:0,reviewed:false,paid:false}}
    await send(model,{seen:{}},400)
    await send(fault,{method:"POST",path:model,status:429,retryAfter:2})
    await send(model,{seen},429)
    assert.deepEqual(await send(model,{seen}),{choice:"Lookup",model:"assistant-v1",call:1})
    seen.bill.amount = 5
    assert.equal((await send(model,{seen})).choice,"Review")
    seen.bill.reviewed = true
    assert.equal((await send(model,{seen})).choice,"Fill")
    seen.page = "Genuine"
    assert.equal((await send(model,{seen})).choice,"Pay")
    seen.bill.paid = true
    assert.equal((await send(model,{seen},400)).error,"unmatched_request")
    seen.budget = 4
    assert.deepEqual(await send(model,{seen,model:"local"}),{choice:"Speak",model:"local",call:5})
    assert.equal((await send(model,{seen},200,"b")).call,1)
  },
  // spec/index.md, "Story: Exchange messages"
  async "chat-webhook"(send) {
    const payload = {handle:"demo",text:"Ready"}
    await send(chat,{handle:"demo"},400)
    await send(fault,{method:"POST",path:chat,status:503,remaining:2})
    await send(chat,payload,503)
    await send(chat,payload,503)
    assert.deepEqual(await send(chat),{messages:[]})
    const message = {id:"msg_1",namespace:"a",...payload}
    assert.deepEqual(await send(chat,payload,201),{ok:true,message})
    assert.deepEqual(await send(chat),{messages:[message]})
    assert.deepEqual(await send(chat,undefined,200,"b"),{messages:[]})
    await send(chat,payload,201,"b")
  },
  async "audit-webhook"(send) {
    await send(audit,undefined,404)
    const payload = {event:"counter.updated",value:4,totalUpdates:2}
    await send(fault,{path:audit,status:503})
    await send(audit,payload,503)
    assert.deepEqual(await send(audit,payload,202,"a",true),{accepted:true,count:1})
    assert.deepEqual((await send(state)).state.deliveries,[{...payload,hasBearerAuth:true}])
    assert.equal((await send(audit,{},202,"b")).count,1)
    assert.deepEqual((await send(state,undefined,200,"b")).state.deliveries,
      [{event:"unknown",value:-1,totalUpdates:-1,hasBearerAuth:false}])
  },
  async "mini-llm-telemetry"(send) {
    const metric = {trainStep:2,lossBp:12000}
    assert.deepEqual(await send("/health"),{ok:true})
    await send(metrics,metric,401)
    assert.deepEqual(await send(fault,{}),{ok:true,status:503,remaining:1})
    assert.deepEqual(await send(metrics,metric,503,"a",true),{error:"injected_fault"})
    assert.deepEqual(await send(metrics,{...metric,ignored:"not-recorded"},202,"a",true),{accepted:true,count:1})
    const log = await send(events)
    assert.deepEqual(log.requests.map(r => r.authenticated),[false,true,true])
    assert.deepEqual(log.requests.map(r => r.body),[metric,metric,metric])
    assert.deepEqual(log.metrics,[{...metric,namespace:"a"}])
    assert.deepEqual(await send(events,undefined,200,"b"),{requests:[],metrics:[]})
    await send(metrics,metric,202,"b",true)
  },
  // spec/index.md, "Story: Find and select"
  async leaderboard(send) {
    const payload = {score:100,gold:2,turns:5}
    await send(scores,payload,401)
    await send(scores,{...payload,gold:-1},400,"a",true)
    await send(scores,{...payload,score:0.5},422,"a",true)
    const add = turns => send(scores,{...payload,turns},201,"a",true)
    assert.deepEqual(await add(5),{accepted:true,id:1,rank:1,total_entries:1})
    assert.equal((await add(4)).rank,1)
    assert.equal((await add(4)).rank,2)
    await send(scores,{...payload,score:101},201,"a",true)
    assert.deepEqual((await send(scores)).map(entry => entry.id),[4,2,3,1])
    assert.deepEqual(await send(scores,undefined,200,"b"),[])
    await send(scores,payload,201,"b",true)
    await send(scores,undefined,204,"a",false,"DELETE")
    assert.deepEqual(await send(scores),[])
    assert.equal((await add(5)).id,1)
  }
}

export const exampleServices = Object.keys(journeys)
export async function verifyExample(id,origin) {
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  const send = async (path,body,status=200,run="a",marker=false,method=body ? "POST" : "GET") => {
    const response = await fetch(origin+path,{method,redirect:"error",body:JSON.stringify(body),headers:{
      "content-type":"application/json","x-vibestack-namespace":run,...marker ? {authorization:"Bearer demo-only"} : {}
    }})
    assert.equal(response.status,status,id+" "+method+" "+path)
    if (status === 429) assert.equal(response.headers.get("retry-after"),"2")
    const text = await response.text()
    assert.doesNotMatch(text,/demo-only|not-recorded/)
    return text ? JSON.parse(text) : null
  }
  const initial = await send(state)
  await journeys[id](send)
  const other = await send(state,undefined,200,"b")
  assert.notDeepEqual(other.state,initial.state)
  assert.notDeepEqual((await send(state)).state,initial.state)
  await send(fault,{path:"/fixture-log",status:503},200,"b")
  await send(fault,{namespace:"b"},400,"a",false,"DELETE")
  assert.equal((await send(fault,undefined,200,"b")).armed.length,1)
  await send(fault,undefined,200,"b",false,"DELETE")
  assert.deepEqual((await send(fault,undefined,200,"b")).armed,[])
  await send(reset,{namespace:"b"},400)
  await send(reset,{all:true},400)
  await send(fault,{path:"/fixture-log",status:302},400)
  await send(state+"?namespace=b",undefined,403)
  await send(events+"?namespace=*",undefined,403)
  await send(state+"?all=true",undefined,403)
  const blocked = await fetch(origin+state,{redirect:"error",headers:{origin:"https://outside.invalid"}})
  assert.equal(blocked.status,403)
  await blocked.body?.cancel()
  for (const req of (await send(events)).requests) {
    assert.equal(req.namespace,"a")
    if (req.path !== metrics) {
      assert.deepEqual(req.headers,{})
      assert.deepEqual(req.query,{})
      assert.equal(Object.hasOwn(req,"body"),false)
    }
  }
  await send(reset,{})
  assert.deepEqual(await send(state),initial)
  assert.deepEqual((await send(events)).requests,[])
  assert.deepEqual(await send(state,undefined,200,"b"),other)
}
