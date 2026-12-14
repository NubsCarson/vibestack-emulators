import assert from "node:assert/strict"

export async function verifySlack(origin) {
  const call = async (method,fields={},mode="form",status=200,headers={},run="slack") => {
    const path = "/api/"+method
    const get = mode === "get"
    const form = new URLSearchParams(fields)
    const response = await fetch(origin+path+(get ? "?"+form : ""), {
      method:get ? "GET" : "POST",redirect:"error",
      headers:{"x-vibestack-namespace":run,authorization:"Bearer demo-only",
        ...(mode === "json" ? {"content-type":"application/json"} : {}),...headers},
      body:get ? undefined : mode === "json" ? JSON.stringify(fields) : form
    })
    assert.equal(response.status,status,path)
    const result = await response.json()
    if (status !== 200) assert.equal(result.ok,false)
    return result
  }
  const control = async (path,run="slack") => {
    const reset = path === "reset"
    const response = await fetch(origin+"/__control/"+path,{method:reset ? "POST" : "GET",redirect:"error",
      headers:{"x-vibestack-namespace":run,"content-type":"application/json"},body:reset ? "{}" : undefined})
    assert.equal(response.status,200,path)
    return response.json()
  }
  const initial = {team:"T01LOCAL",user:"U01OWNER",channels:5,messages:9}
  assert.deepEqual((await control("state")).state,initial)
  assert.equal((await call("team.info")).team.id,initial.team)
  const first = await call("users.list",{limit:2})
  assert.equal(first.members.length,2)
  const next = await call("users.list",{cursor:first.response_metadata.next_cursor})
  assert.equal(next.members[0].id,"U03DEVON")
  assert.equal((await call("users.info",{user:"U02MAYA"})).user.display_name,"maya")
  assert.equal((await call("users.info",{user:"constructor"})).error,"user_not_found")
  const {channels} = await call("users.conversations",{types:"public_channel",exclude_archived:true,limit:200})
  assert.deepEqual(channels.map(ch=>ch.id),["C01GENERAL","C02ENG"])
  const channel = channels[0].id
  const history = await call("conversations.history",{channel},"get")
  assert.equal(history.messages.length,1)
  const {ts} = history.messages[0]
  const parent = {channel,ts}
  const thread = async () => (await call("conversations.replies",parent)).messages
  assert.equal((await thread()).length,3)
  const body = {channel,text:"Synthetic thread marker",thread_ts:ts,client_msg_id:"repeatable-1"}
  const reply = await call("chat.postMessage",body)
  assert.equal(reply.message.thread_ts,ts)
  assert.deepEqual(await call("chat.postMessage",body,"json"),reply)
  assert.equal((await thread())[0].reply_count,3)
  assert.equal((await call("conversations.history",{channel})).messages.length,1)
  assert.equal((await call("conversations.replies",{channel,ts:reply.ts})).error,"thread_not_found")
  const interval = await call("conversations.replies",{...parent,oldest:reply.ts,latest:reply.ts,inclusive:true,limit:2},"get")
  assert.deepEqual(interval.messages.map(m=>m.ts),[ts,reply.ts])
  const search = async query => (await call("search.messages",{query,count:20,page:1})).messages
  assert.equal((await search("in:#general from:me Synthetic thread")).matches[0].ts,reply.ts)
  assert.equal((await search("to:me from:@maya coffee after:2024-01-01 before:2025-01-01")).total,1)
  const reaction = {channel,timestamp:reply.ts,name:"eyes"}
  assert.equal((await call("reactions.add",reaction)).ok,true)
  assert.equal((await call("reactions.add",reaction)).error,"already_reacted")
  assert.deepEqual((await thread()).at(-1).reactions,[{name:"eyes",count:1,users:[initial.user]}])
  assert.equal((await call("reactions.remove",reaction)).ok,true)
  assert.equal((await call("reactions.remove",reaction)).error,"no_reaction")
  const item = {channel,ts:reply.ts}
  assert.equal((await call("chat.update",{...item,text:"Updated fixture"})).ok,true)
  assert.equal((await thread()).at(-1).text,"Updated fixture")
  assert.equal((await call("chat.delete",item)).ok,true)
  assert.equal((await thread())[0].reply_count,2)
  assert.equal((await call("chat.delete",parent)).error,"cant_delete_message")
  assert.equal((await call("chat.update",{...parent,text:"Refused"})).error,"cant_update_message")
  assert.equal((await call("conversations.open",{users:"U02MAYA"})).channel.id,"D01MAYA")
  const dm = await call("conversations.open",{users:"U05CAMILLA"})
  assert.equal(dm.already_open,false)
  assert.equal((await call("conversations.open",{users:["U05CAMILLA"]},"json")).channel.id,dm.channel.id)
  const posted = await call("chat.postMessage",{channel:dm.channel.id,text:"Private fixture marker"},"json")
  assert.equal((await call("conversations.history",{channel:dm.channel.id})).messages[0].ts,posted.ts)
  const engineering = {channel:"C02ENG"}
  const info = async () => (await call("conversations.info",engineering)).channel
  assert.equal((await info()).unread_count,1)
  assert.equal((await call("conversations.mark",{...engineering,ts:(await info()).latest.ts})).ok,true)
  assert.equal((await info()).unread_count,0)
  assert.equal((await call("conversations.history",{channel:"CUNKNOWN"})).error,"channel_not_found")
  assert.equal((await call("chat.postMessage",{channel,text:""})).error,"no_text")
  assert.equal((await call("chat.postMessage",{...body,client_msg_id:"missing",thread_ts:"12.0"})).error,"thread_not_found")
  await call("chat.postMessage",body,"get",405)
  await call("chat.postMessage",body,"json",401,{authorization:"Bearer denied-marker"})
  await call("users.list",{},"form",401,{authorization:""})
  await call("users.list",{},"form",400,{},"constructor")
  await call("search.messages",{},"json",400)
  await call("conversations.history",{channel,limit:"NaN"},"get",400)
  await call("users.list",{},"get",403,{origin:"https://outside.invalid"})
  await call("users.list",{},"get",403,{cookie:"test=hidden"})
  await call("chat.postMessage",{...body,token:"denied-marker"},"form",400)
  await call("chat.postMessage",{channel,text:"token=denied-marker"},"form",400)
  await call("chat.postMessage",{channel,text:"a".repeat(18000)},"json",413)
  for (const method of ["auth.test","oauth.v2.access","files.getUploadURLExternal","unsupported/denied-marker"])
    await call(method,{},"form",404)
  const state = (await control("state")).state
  assert.deepEqual(state,{...initial,channels:6,messages:10})
  assert.deepEqual((await control("state","other")).state,initial)
  const isolated = await call("search.messages",{query:"Private fixture marker"},"form",200,{},"other")
  assert.equal(isolated.messages.total,0)
  const {requests} = await control("requests")
  assert.ok(requests.length >= 30)
  for (const event of requests) {
    assert.deepEqual(event.headers,{})
    assert.deepEqual(event.query,{})
    assert.ok(!Object.hasOwn(event,"body"))
  }
  assert.doesNotMatch(JSON.stringify({requests,state}),/demo-only|denied-marker|Private fixture|Synthetic thread|repeatable-1/)
  await control("reset")
  assert.deepEqual((await control("state")).state,initial)
  assert.deepEqual((await control("requests")).requests,[])
  assert.equal((await info()).unread_count,1)
  assert.equal((await search("Private fixture marker")).total,0)
  assert.equal((await call("conversations.history",{channel:dm.channel.id})).error,"channel_not_found")
}
