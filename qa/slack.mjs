import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"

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
  const refused = async (error,...args) => assert.deepEqual(await call(...args),{ok:false,error})
  await refused("invalid_auth","chat.postMessage",body,"json",200,{authorization:"Bearer denied-marker"})
  await refused("not_authed","users.list",{},"form",200,{authorization:""})
  await refused("invalid_arguments","users.list",{},"form",200,{},"constructor")
  await refused("invalid_arguments","search.messages",{},"json")
  await refused("invalid_arguments","conversations.history",{channel,limit:"NaN"},"get")
  await call("users.list",{},"get",403,{origin:"https://outside.invalid"})
  await call("users.list",{},"get",403,{cookie:"test=hidden"})
  await refused("invalid_arguments","chat.postMessage",{...body,token:"denied-marker"})
  for (const text of ["token=denied-marker","a".repeat(18000)]) {
    const prose = await call("chat.postMessage",{channel,text},"json")
    assert.equal(prose.message.text,text)
    assert.equal((await call("chat.delete",{channel,ts:prose.ts})).ok,true)
  }
  await call("chat.postMessage",{channel,text:"a".repeat(1100000)},"json",413)
  for (const method of ["unsupported.method","unsupported/denied-marker"])
    await refused("unknown_method",method,{},"form")
  await refused("invalid_arguments","files.getUploadURLExternal",{})
  const blocks = [{type:"section",text:{type:"mrkdwn",text:"*Block fixture*"}}]
  const extras = {unfurl_links:false,unfurl_media:false,mrkdwn:true,parse:"none",link_names:true,icon_emoji:":robot_face:",
    username:"Fixture",metadata:{event_type:"fixture",event_payload:{id:1}}}
  const rich = await call("chat.postMessage",{channel,text:"Block fallback",blocks,...extras},"json")
  assert.deepEqual(rich.message.blocks,blocks)
  const formBlocks = await call("chat.postMessage",{channel,blocks:JSON.stringify(blocks),reply_broadcast:"false",as_user:"true"})
  assert.deepEqual([formBlocks.message.text,formBlocks.message.blocks],["",blocks])
  assert.equal((await call("chat.update",{channel,ts:rich.ts,blocks:[{type:"divider"}]},"json")).message.blocks[0].type,"divider")
  for (const invalid of ["not json",JSON.stringify([{text:"untyped"}])])
    assert.equal((await call("chat.postMessage",{channel,blocks:invalid})).error,"invalid_blocks")
  assert.equal((await call("chat.postMessage",{channel,blocks:"[]"})).error,"no_text")
  const named = await call("chat.postMessage",{channel,text:"x",username:"password=denied-marker"})
  assert.equal((await call("chat.delete",{channel,ts:named.ts})).ok,true)
  await refused("invalid_arguments","chat.postMessage",{channel,text:"x",username:"u".repeat(12001)})
  await refused("invalid_arg_name","chat.postMessage",{channel,text:"x","bad-name":"1"})
  const words = async query => (await search(query)).total
  assert.deepEqual(await Promise.all(["COFFEE","coffe","coff*","\"grabbing coffee\"","\"coffee grabbing\"","benchmark"].map(words)),[1,0,1,1,0,0])
  const maya = (await call("users.info",{user:"U02MAYA"})).user
  assert.deepEqual([maya.profile.real_name,maya.profile.display_name,maya.profile.email],["Maya Chen","maya","maya@example.com"])
  assert.equal(maya.profile.image_72,origin+"/avatars/U02MAYA_72.svg")
  const face = await fetch(maya.profile.image_72,{redirect:"error"})
  assert.equal(face.headers.get("content-type"),"image/svg+xml")
  assert.match(await face.text(),/>MC</)
  assert.ok((await call("users.list")).members.every(member => member.profile.image_24.startsWith(origin)))
  assert.deepEqual(await call("auth.test",{},"get"),{ok:true,url:origin+"/",team:"Local Team",user:"owner",team_id:"T01LOCAL",
    user_id:"U01OWNER",is_enterprise_install:false})
  assert.equal((await call("auth.revoke")).error,"not_allowed_token_type")
  const me = await call("chat.meMessage",{channel,text:"waves"})
  assert.equal((await call("conversations.history",{channel,limit:1})).messages[0].subtype,"me_message")
  assert.equal(me.channel,channel)
  assert.equal((await call("chat.meMessage",{channel,text:" "})).error,"no_text")
  const topic = (await call("conversations.setTopic",{...engineering,topic:"Runtime fixtures"})).channel
  assert.deepEqual([topic.topic.value,topic.topic.creator,topic.latest.subtype],["Runtime fixtures",initial.user,"channel_topic"])
  assert.equal((await call("conversations.setTopic",{...engineering,topic:"t".repeat(251)})).error,"too_long")
  assert.equal((await call("conversations.leave",{channel})).error,"cant_leave_general")
  assert.equal((await call("conversations.leave",{channel:"D01MAYA"})).error,"method_not_supported_for_channel_type")
  assert.equal((await call("conversations.leave",{channel:"CUNKNOWN"})).error,"channel_not_found")
  assert.deepEqual(await call("conversations.leave",engineering),{ok:true})
  assert.deepEqual(await call("conversations.leave",engineering),{ok:false,not_in_channel:true})
  assert.deepEqual((await call("users.conversations",{types:"public_channel"})).channels.map(ch=>ch.id),[channel])
  for (const [method,fields] of [["chat.postMessage",{text:"Gone"}],["chat.meMessage",{text:"Gone"}],["conversations.setTopic",{topic:"Gone"}]])
    assert.equal((await call(method,{...engineering,...fields})).error,"not_in_channel")
  const state = (await control("state")).state
  assert.deepEqual(state,{...initial,channels:6,messages:14})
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
  assert.equal((await info()).is_member,true)
  await verifySlackOAuth(origin,call,control)
}

async function verifySlackOAuth(origin,call,control) {
  const run = "oauth"
  const ns = {"x-vibestack-namespace":run}
  const plain = "1000000001.2000000001"
  const rotating = "1000000001.2000000002"
  const redirect_uri = "http://127.0.0.1:9/callback"
  const consent = async (fields,status=200) => {
    const response = await fetch(origin+"/oauth/v2/authorize?"+new URLSearchParams(fields),{headers:ns,redirect:"error"})
    assert.equal(response.status,status)
    assert.equal(response.headers.get("location"),null)
    return response.text()
  }
  const decide = async (fields,decision) => {
    const response = await fetch(origin+"/oauth/v2/authorize",{method:"POST",redirect:"manual",
      headers:{"content-type":"application/x-www-form-urlencoded",origin},body:new URLSearchParams({...fields,namespace:run,decision})})
    assert.equal(response.status,302)
    const target = new URL(response.headers.get("location"))
    assert.equal(target.origin+target.pathname,fields.redirect_uri)
    return target.searchParams
  }
  const access = (fields,headers={}) => call("oauth.v2.access",fields,"form",200,headers,run)
  const as = (token,method,fields={},status=200) => call(method,fields,"form",status,{authorization:"Bearer "+token},run)
  const request = {client_id:plain,scope:"chat:write,chat:write.public,users:read",user_scope:"search:read,users:read,users:read.email",
    redirect_uri,state:"opaque-1"}
  const page = await consent(request)
  for (const text of ["Local App","Local Team","chat:write.public",'name="namespace" value="oauth"','value="allow"','value="deny"'])
    assert.ok(page.includes(text),text)
  assert.match(await consent({...request,client_id:"0.0"},400),/invalid_client_id/)
  assert.match(await consent({...request,redirect_uri:"https://outside.invalid/callback"},400),/bad_redirect_uri/)
  assert.match(await consent({...request,scope:"",user_scope:""},400),/no_scopes/)
  assert.deepEqual(Object.fromEntries(await decide(request,"deny")),{error:"access_denied",state:"opaque-1"})
  const granted = await decide(request,"allow")
  assert.equal(granted.get("state"),"opaque-1")
  const code = granted.get("code")
  assert.equal((await access({code,client_id:plain})).error,"bad_client_secret")
  assert.equal((await access({code,client_id:plain,client_secret:"wrong-marker"})).error,"bad_client_secret")
  assert.equal((await access({code,client_id:"0.0",client_secret:"demo-only"})).error,"invalid_client_id")
  assert.equal((await access({code,client_id:plain,client_secret:"demo-only",redirect_uri:redirect_uri+"/other"})).error,"bad_redirect_uri")
  const install = await access({code,client_id:plain,client_secret:"demo-only",redirect_uri})
  assert.equal((await access({code,client_id:plain,client_secret:"demo-only"})).error,"invalid_code")
  assert.deepEqual({...install,access_token:undefined,authed_user:{...install.authed_user,access_token:undefined}},{
    ok:true,app_id:"A01LOCAL",team:{id:"T01LOCAL",name:"Local Team"},enterprise:null,is_enterprise_install:false,
    scope:"chat:write,chat:write.public,users:read",token_type:"bot",bot_user_id:"U06LOCALAPP",access_token:undefined,
    authed_user:{id:"U01OWNER",scope:"search:read,users:read,users:read.email",token_type:"user",access_token:undefined}})
  const bot = install.access_token
  const user = install.authed_user.access_token
  assert.match(bot,/^xoxb-0000000000-\d{13}-[A-Za-z0-9]{24}$/)
  assert.match(user,/^xoxp-0000000000-\d{10}-\d{13}-[0-9a-f]{32}$/)
  assert.deepEqual(await as(bot,"auth.test"),{ok:true,url:origin+"/",team:"Local Team",user:"local-app",team_id:"T01LOCAL",
    user_id:"U06LOCALAPP",bot_id:"B01LOCAL",is_enterprise_install:false})
  assert.equal((await as(user,"auth.test")).user_id,"U01OWNER")
  assert.equal((await as(bot,"users.info",{user:"U06LOCALAPP"})).user.profile.bot_id,"B01LOCAL")
  assert.equal((await as(bot,"users.info",{user:"U02MAYA"})).user.profile.email,undefined)
  assert.equal((await as(user,"users.info",{user:"U02MAYA"})).user.profile.email,"maya@example.com")
  assert.equal((await as(bot,"search.messages",{query:"coffee"})).error,"not_allowed_token_type")
  assert.equal((await as(user,"search.messages",{query:"coffee"})).messages.total,1)
  const posted = await as(bot,"chat.postMessage",{channel:"C01GENERAL",text:"Bot fixture"})
  assert.deepEqual([posted.message.user,posted.message.bot_id,posted.message.app_id],["U06LOCALAPP","B01LOCAL","A01LOCAL"])
  assert.equal((await as(bot,"chat.postMessage",{channel:"G01LAUNCH",text:"Bot fixture"})).error,"channel_not_found")
  assert.deepEqual(await as(bot,"conversations.history",{channel:"C01GENERAL"}),
    {ok:false,error:"missing_scope",needed:"channels:history",provided:"chat:write,chat:write.public,users:read"})
  assert.equal((await as("xoxb-0000000000-0000000000000-unknown","auth.test")).error,"invalid_auth")
  assert.equal((await as(bot,"auth.test")).ok,true)
  assert.deepEqual(await as(bot,"auth.revoke",{test:true}),{ok:true,revoked:false})
  assert.deepEqual(await as(user,"auth.revoke"),{ok:true,revoked:true})
  assert.equal((await as(user,"auth.test")).error,"token_revoked")
  const verifier = randomBytes(32).toString("base64url")
  const pkce = {client_id:rotating,scope:"chat:write",user_scope:"search:read",redirect_uri:"http://localhost:9/desktop",
    code_challenge:createHash("sha256").update(verifier).digest("base64url"),code_challenge_method:"S256"}
  assert.match(await consent({...pkce,code_challenge_method:"plain"},400),/invalid_code_challenge/)
  const pkceCode = (await decide(pkce,"allow")).get("code")
  assert.equal((await access({code:pkceCode,client_id:rotating,code_verifier:"x".repeat(43)})).error,"invalid_code_verifier")
  const rotated = await access({code:pkceCode,client_id:rotating,code_verifier:verifier})
  assert.deepEqual([rotated.app_id,rotated.expires_in,rotated.authed_user.expires_in,rotated.bot_user_id],["A02ROTATE",43200,43200,"U07ROTATEAPP"])
  assert.match(rotated.refresh_token,/^xoxe-1-[A-Za-z0-9]+$/)
  assert.match(rotated.authed_user.refresh_token,/^xoxe-1-[A-Za-z0-9]+$/)
  assert.match(rotated.access_token,/^xoxe\.xoxb-1-/)
  assert.match(rotated.authed_user.access_token,/^xoxe\.xoxp-1-/)
  const basic = {authorization:"Basic "+Buffer.from(rotating+":demo-only").toString("base64")}
  assert.equal((await access({grant_type:"client_credentials"},basic)).error,"invalid_grant_type")
  const refreshed = await access({grant_type:"refresh_token",refresh_token:rotated.refresh_token},basic)
  assert.deepEqual([refreshed.token_type,refreshed.expires_in,refreshed.bot_user_id,refreshed.authed_user.id],["bot",43200,"U07ROTATEAPP","U01OWNER"])
  assert.notEqual(refreshed.access_token,rotated.access_token)
  assert.notEqual(refreshed.refresh_token,rotated.refresh_token)
  assert.equal((await access({grant_type:"refresh_token",refresh_token:rotated.refresh_token},basic)).error,"invalid_refresh_token")
  for (const token of [rotated.access_token,refreshed.access_token]) assert.equal((await as(token,"auth.test")).bot_id,"B02ROTATE")
  assert.deepEqual(await as(refreshed.access_token,"users.conversations"),
    {ok:false,error:"missing_scope",needed:"channels:read,groups:read,im:read,mpim:read",provided:"chat:write"})
  const person = rotated.authed_user
  assert.equal((await as(person.access_token,"search.messages",{query:"coffee"})).messages.total,1)
  assert.deepEqual(await as(person.access_token,"auth.revoke"),{ok:true,revoked:true})
  assert.equal((await access({grant_type:"refresh_token",refresh_token:person.refresh_token},basic)).error,"invalid_refresh_token")
  const {requests} = await control("requests",run)
  assert.ok(requests.some(event => event.path === "/oauth/v2/authorize"))
  const issued = [bot,user,code,pkceCode,verifier,rotated.refresh_token,refreshed.access_token,refreshed.refresh_token,person.access_token]
  const recorded = JSON.stringify({requests,state:await control("state",run)})
  assert.ok(issued.every(secret => !recorded.includes(secret)))
  await control("reset",run)
  assert.equal((await as(bot,"auth.test")).error,"invalid_auth")
}
