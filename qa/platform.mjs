import assert from "node:assert/strict"
import { startPlatform, platformServices } from "../emulators/platform/serve.mjs"

function client(origin) {
  const request = async (path, data, status = 200, headers = {}, method = data === undefined ? "GET" : "POST") => {
    const target = new URL(path,origin)
    assert.equal(target.origin,origin)
    const response = await fetch(target, {
      method, redirect:"manual", headers:{ "content-type":"application/json", ...headers },
      ...(data === undefined ? {} : { body:typeof data === "string" ? data : JSON.stringify(data) })
    })
    assert.equal(response.status,status,path)
    return response
  }
  const api = async (...args) => (await request(...args)).json()
  return { origin,request,api }
}

const sample = {
  users:[{ id:17, login:"fixture" }],
  repos:[{ id:19, owner:"fixture", name:"books", defaultBranch:"main", files:{"intro.txt":"An offline library"} },
    { id:20, owner:"fixture", name:"private", private:true, files:{"intro.txt":"Private notes"} }],
  permissions:[{ repo:"fixture/books",login:"fixture",permission:"admin" }],
  commits:[{ repo:"fixture/books",branch:"main",author:"fixture",files:{"chapter.txt":"Chapter two"} }],
  pulls:[{ repo:"fixture/books",author:"fixture",title:"Index the library",files:{"contents.txt":"Contents"} }]
}

async function repository({ origin, api, request }, service) {
  const seeded = await api("/__control/seed",sample)
  assert.deepEqual(seeded.seeded,{users:1,repos:2,installations:0,pulls:1,projects:0})
  assert.match(seeded.tokens.fixture,/^local_ghu_/)
  const path = (service === "github" ? "/__raw" : "") + "/fixture/books/main/"
  assert.equal(await (await request(path+"intro.txt")).text(),"An offline library")
  assert.equal(await (await request(path+"chapter.txt")).text(),"Chapter two")
  await request(path+"missing.txt?test=local-omitted",undefined,404)
  assert.ok(!JSON.stringify(await api("/__control/calls")).includes("local-omitted"))
  await request(path.replace("books","private")+"intro.txt",undefined,404)
  await request(path+"intro.txt?run=other",undefined,404)
  if (service === "github") {
    const auth = {authorization:"Bearer " + seeded.tokens.fixture}
    const query = {query:"query { viewer { login } repository(owner:\"fixture\",name:\"books\") { name } }"}
    await request("/graphql",query,401)
    const graph = await api("/graphql",query,200,auth)
    assert.equal(graph.data.viewer.login,"fixture")
    assert.equal(graph.data.repository.name,"books")
    const selected = await api("/graphql",{
      operationName:"Find",
      query:'query Skip { viewer { login } } query Find($owner: String!, $show: Boolean = true) { book: repository(name:"books",owner:$owner) { ...Details @include(if:$show) } } fragment Details on Repository { name }',
      variables:{owner:"fixture"}
    },200,auth)
    assert.deepEqual(selected,{data:{book:{name:"books"}}})
    assert.match((await api("/graphql",{query:"query { viewer {"},200,auth)).errors[0].message,/Parse error/)
    assert.equal((await api("/graphql",{query:"mutation { owner }"},200,auth)).errors[0].extensions.code,"unsupportedOperation")
    const repo = await api("/repos/fixture/books")
    assert.equal(repo.full_name,"fixture/books")
    assert.equal((await api("/repos/fixture/books/pulls/1")).title,"Index the library")
    const file = await api("/repos/fixture/books/contents/intro.txt")
    assert.equal(new URL(file.download_url).origin,origin)
    assert.equal(await (await request(file.download_url)).text(),"An offline library")
    const remark = await api("/repos/fixture/books/issues/1/comments",{body:"Looks good"},201,auth)
    assert.equal(remark.body,"Looks good")
    assert.equal((await api("/repos/fixture/books/issues/1/comments"))[0].body,remark.body)
    const bad = await request("/user",undefined,401,{authorization:"Bearer synthetic-invalid"})
    assert.match(bad.headers.get("x-github-request-id"),/^[0-9A-F]{4}:/)
    assert.deepEqual(await bad.json(),{message:"Bad credentials",documentation_url:"https://docs.github.com/rest"})
    assert.equal((await (await request("/login/oauth/authorize",undefined,404)).json()).error,"unknown_client")
    await request("/__control/webhook",{event:"push",payload:{}},404)
    const issued = await githubPlatform({ origin, api, request },seeded)
    const calls = await api("/__control/calls")
    assert.ok(calls.githubRequests.length > 0)
    assert.ok(!JSON.stringify(calls).includes(seeded.tokens.fixture))
    assert.ok(!JSON.stringify(calls).includes(issued))
  }
  await api("/__control/reset",{})
  await request(path+"intro.txt",undefined,404)
}

async function githubPlatform({ origin, api, request }, seeded) {
  const owner = {authorization:"Bearer " + seeded.tokens.fixture}
  const more = await api("/__control/seed",{users:[{id:23,login:"reader"},{id:29,login:"outsider"}],
    permissions:[{repo:"fixture/books",login:"reader",permission:"write"}],
    artifacts:[{repo:"fixture/books",name:"coverage",files:{"report.txt":"All covered"}}]})
  const reader = {authorization:"Bearer " + more.tokens.reader}, outsider = {authorization:"Bearer " + more.tokens.outsider}
  const byId = await request("/repositories/19")
  assert.match(byId.headers.get("x-github-request-id"),/^[0-9A-F]{4}:[0-9A-F]{4}:[0-9A-F]{6}:[0-9A-F]{8}:[0-9A-F]{8}$/)
  assert.equal(byId.headers.get("x-github-api-version-selected"),"2022-11-28")
  assert.equal(byId.headers.get("x-ratelimit-resource"),"core")
  assert.equal((await byId.json()).full_name,"fixture/books")
  assert.equal((await api("/repositories/19/pulls/1")).title,"Index the library")
  assert.match((await request("/repositories/404",undefined,404)).headers.get("x-github-request-id"),/:/)

  await request("/repos/fixture/books/assignees/reader",undefined,204)
  await request("/repos/fixture/books/assignees/outsider",undefined,404)
  const assigned = await api("/repos/fixture/books/issues/1/assignees",{assignees:["reader","outsider"]},201,owner)
  assert.deepEqual(assigned.assignees.map(user => user.login),["reader"])
  assert.deepEqual((await api("/repos/fixture/books/issues/1/assignees",{assignees:["fixture"]},201,outsider)).assignees.map(user => user.login),["reader"])
  await request("/repos/fixture/books/issues/1/assignees/reader",undefined,204)
  await request("/repos/fixture/books/issues/1/assignees/outsider",undefined,404)

  const self = await api("/repos/fixture/books/pulls/1/reviews",{event:"APPROVE"},422,owner)
  assert.deepEqual(self.errors,["Can not approve your own pull request"])
  assert.equal((await api("/repos/fixture/books/pulls/1/reviews",{event:"APPROVE"},200,reader)).state,"APPROVED")
  await api("/repos/fixture/books/issues/1/comments",{body:"Thanks @fixture"},201,reader)

  await request("/notifications",undefined,401)
  const [assignment] = await api("/notifications",undefined,200,reader)
  assert.equal(assignment.reason,"assign")
  assert.equal(assignment.subject.type,"PullRequest")
  const inbox = await api("/notifications",undefined,200,owner)
  assert.equal(inbox.length,1)
  assert.equal(inbox[0].reason,"mention")
  assert.equal(inbox[0].unread,true)
  assert.equal(new URL(inbox[0].subject.latest_comment_url).origin,origin)
  assert.equal((await api("/repos/fixture/books/notifications",undefined,200,owner))[0].id,inbox[0].id)
  await request("/notifications/threads/" + inbox[0].id,undefined,401)
  await request("/notifications/threads/" + inbox[0].id,undefined,404,outsider)
  assert.equal((await api("/notifications/threads/" + inbox[0].id,undefined,200,owner)).reason,"mention")
  await request("/notifications/threads/" + inbox[0].id,{},205,owner,"PATCH")
  assert.deepEqual(await api("/notifications",undefined,200,owner),[])
  assert.equal((await api("/notifications?all=true",undefined,200,owner))[0].unread,false)
  await request("/notifications",{},205,reader,"PUT")
  assert.deepEqual(await api("/notifications",undefined,200,reader),[])
  await request("/notifications/threads/" + inbox[0].id,undefined,204,owner,"DELETE")
  assert.deepEqual(await api("/notifications?all=true",undefined,200,owner),[])
  assert.deepEqual((await api("/repos/fixture/books/issues/1/assignees",{assignees:["reader"]},200,owner,"DELETE")).assignees,[])

  const people = await api("/search/users?q=read")
  assert.deepEqual([people.total_count,people.items[0].login],[1,"reader"])
  assert.equal((await api("/search/users?q=read+type:org")).total_count,0)
  assert.equal((await api("/search/users",undefined,422)).errors[0].code,"missing")
  assert.equal((await api("/users/nobody",undefined,404)).message,"Not Found")

  const [made] = more.artifacts
  const listed = await api("/repos/fixture/books/actions/artifacts")
  assert.deepEqual([listed.total_count,listed.artifacts[0].name,listed.artifacts[0].expired],[1,"coverage",false])
  assert.equal(new URL(listed.artifacts[0].archive_download_url).origin,origin)
  assert.equal((await api("/repos/fixture/books/actions/runs/" + made.runId + "/artifacts")).artifacts[0].id,made.id)
  await request("/repos/fixture/books/actions/runs/404/artifacts",undefined,404)
  const zip = "/repos/fixture/books/actions/artifacts/" + made.id + "/zip"
  await request(zip,undefined,401)
  await request(zip.replace(/zip$/,"tar"),undefined,404,owner)
  const link = (await request(zip,undefined,302,owner)).headers.get("location")
  const archive = Buffer.from(await (await request(link)).arrayBuffer())
  assert.equal(archive.subarray(0,4).toString("hex"),"504b0304")
  assert.ok(archive.includes("All covered"))
  assert.equal((await api("/repos/fixture/books/actions/artifacts/" + made.id)).size_in_bytes,archive.length)

  const form = {"content-type":"application/x-www-form-urlencoded"}, json = {accept:"application/json"}
  const grant = "urn:ietf:params:oauth:grant-type:device_code"
  const start = async () => api("/login/device/code",{client_id:seeded.app.clientId},200,json)
  const poll = async device_code => api("/login/oauth/access_token",{client_id:seeded.app.clientId,device_code,grant_type:grant},200,json)
  assert.equal((await api("/login/device/code",{client_id:"Iv1.unknown"},200,json)).error,"incorrect_client_credentials")
  const device = await start()
  assert.match(device.device_code,/^[0-9a-f]{40}$/)
  assert.match(device.user_code,/^[A-Z]{4}-[A-Z]{4}$/)
  assert.deepEqual([device.verification_uri,device.expires_in,device.interval],["https://github.com/login/device",900,5])
  const encoded = new URLSearchParams(await (await request("/login/device/code","client_id=" + seeded.app.clientId,200,form)).text())
  assert.match(encoded.get("device_code"),/^[0-9a-f]{40}$/)
  assert.equal((await poll(device.device_code)).error,"authorization_pending")
  assert.deepEqual([(await poll(device.device_code)).error,(await poll(device.device_code)).interval],["slow_down",15])
  assert.equal((await api("/login/oauth/access_token",{client_id:seeded.app.clientId,device_code:device.device_code},200,json)).error,"unsupported_grant_type")
  assert.equal((await poll("0".repeat(40))).error,"incorrect_device_code")
  const activation = await request("/login/device?user_code=" + device.user_code)
  assert.match(activation.headers.get("content-security-policy"),/allow-forms/)
  assert.match(await activation.text(),/Device Activation/)
  await request("/login/device","user_code=ZZZZ-ZZZZ&login=reader&decision=authorize",422,form)
  await request("/login/device","user_code=" + device.user_code + "&login=fixture-org&decision=authorize",422,form)
  assert.match(await (await request("/login/device","user_code=" + device.user_code.toLowerCase() + "&login=reader&decision=authorize",200,form)).text(),/all set/)
  await api("/__control/clock",{advanceSeconds:0},400)
  await api("/__control/clock",{advanceSeconds:15})
  const issued = await poll(device.device_code)
  assert.match(issued.access_token,/^local_ghu_/)
  assert.equal(issued.token_type,"bearer")
  assert.equal((await api("/user",undefined,200,{authorization:"Bearer " + issued.access_token})).login,"reader")
  assert.equal((await poll(device.device_code)).error,"incorrect_device_code")
  const denied = await start()
  await request("/login/device","user_code=" + denied.user_code + "&login=reader&decision=cancel",200,form)
  assert.equal((await poll(denied.device_code)).error,"access_denied")
  const late = await start()
  await api("/__control/clock",{advanceSeconds:901})
  assert.equal((await poll(late.device_code)).error,"expired_token")
  const run = {"x-vibestack-namespace":"device-run"}
  const elsewhere = await api("/__control/seed",{users:[{id:31,login:"visitor"}]},200,run)
  const remote = await api("/login/device/code",{client_id:elsewhere.app.clientId},200,{...json,...run})
  assert.equal(remote.verification_uri,"https://github.com/login/device")
  const visit = new URL("/login/device?run=device-run",origin)
  visit.searchParams.set("user_code",remote.user_code)
  const html = await (await request(visit.href)).text()
  const action = new URL(/<form\b[^>]*\baction="([^"]*)"/.exec(html)?.[1] ?? "",visit)
  assert.equal(action.searchParams.get("run"),"device-run")
  await request("/login/device?run=other","user_code=" + remote.user_code + "&login=visitor&decision=authorize",422,form)
  await api("/__control/reset",{},200,{"x-vibestack-namespace":"other"})
  assert.match(await (await request("/login/device","user_code=" + remote.user_code + "&login=visitor&decision=authorize",200,form)).text(),/all set/)
  const visitor = await api("/login/oauth/access_token",{client_id:elsewhere.app.clientId,device_code:remote.device_code,grant_type:grant},200,{...json,...run})
  assert.equal((await api("/user",undefined,200,{authorization:"Bearer " + visitor.access_token,...run})).login,"visitor")
  await request("/user",undefined,401,{authorization:"Bearer " + visitor.access_token})
  await api("/__control/reset",{},200,run)

  await request("/repos/fixture/books/actions/artifacts/" + made.id,undefined,403,outsider,"DELETE")
  await api("/__control/clock",{advanceSeconds:90 * 86400})
  assert.equal((await api("/repos/fixture/books/actions/artifacts/" + made.id)).expired,true)
  assert.equal((await api(zip,undefined,410,owner)).message,"Artifact has expired")
  await request("/repos/fixture/books/actions/artifacts/" + made.id,undefined,204,reader,"DELETE")
  await request("/repos/fixture/books/actions/artifacts/" + made.id,undefined,404)
  return issued.access_token
}

async function provider({api,request},service) {
  const path = service === "orbio" ? "/v1/messages" : "/anthropic/v1/messages"
  const message = {model:"fixture",max_tokens:200,messages:[{role:"user",content:[{type:"text",text:"offline sample"}]}]}
  await request("/unsupported?test=local-omitted",{},599)
  await request(path,{model:"missing fields"},400)
  const generated = await api(path,message)
  assert.deepEqual([generated.content,generated.stop_reason],[[{type:"text",text:"Emulated reply: offline sample"}],"end_turn"])
  assert.ok(generated.usage.input_tokens > 0 && generated.usage.output_tokens > 0)
  const clipped = await api(path,{...message,max_tokens:2})
  assert.deepEqual([clipped.content[0].text,clipped.stop_reason,clipped.usage.output_tokens],["Emulated","max_tokens",2])
  assert.equal((await api("/__control/reply",{match:"sample",text:"local response",usage:{costMicro:8,input:7,output:2}})).scripted,1)
  assert.equal((await api(path+"?run=other",message)).content[0].text,"Emulated reply: offline sample")
  const answer = await api(path,message,200,{"x-api-key":"synthetic-ignored",authorization:"Bearer synthetic-ignored"})
  assert.equal(answer.content[0].text,"local response")
  assert.equal(answer.usage.input_tokens,7)
  assert.equal(answer.usage.output_tokens,2)
  await api("/__control/reply",{failure:"rateLimited",retryAfterSeconds:4})
  assert.equal((await request(path,message,429)).headers.get("retry-after"),"4")
  if (service === "surplusintelligence") {
    await api("/__control/reply",{text:"local result",usage:{costMicro:24}})
    const result = await api("/v1/responses",{model:"fixture",input:"ask"})
    assert.equal(result.output[0].content[0].text,"local result")
    assert.equal(result.usage.buyer_cost_micro,24)
    await api("/__control/reply",{failure:"spendDenied",status:400})
    assert.equal((await api("/v1/responses",{model:"fixture",input:"ask"},400)).error.code,"budget_exceeded")
    await api("/__control/reply",{text:"chat result",usage:{costMicro:31}})
    const completion = await api("/v1/chat/completions",{model:"fixture",messages:[{role:"system",content:"Be brief"},{role:"user",content:"ask"}]})
    assert.deepEqual([completion.object,completion.choices[0].message.content,completion.choices[0].finish_reason,completion.usage.buyer_cost_micro],["chat.completion","chat result","stop",31])
    await api("/__control/reply",{text:"cut short",stopReason:"length"})
    const streamed = await (await request("/v1/chat/completions",{model:"fixture",stream:true,stream_options:{include_usage:true},messages:[{role:"user",content:"ask"}]})).text()
    assert.match(streamed,/"finish_reason":"length"/)
    assert.ok(streamed.endsWith("data: [DONE]\n\n"))
    await api("/__control/reply",{failure:"spendDenied",status:400})
    assert.equal((await api("/v1/chat/completions",{model:"fixture",messages:[{role:"user",content:"ask"}]},400)).error.code,"budget_exceeded")
    await request("/v1/chat/completions",{model:"fixture",messages:[]},400)
    const jsonObject = await api("/v1/chat/completions",{model:"fixture",response_format:{type:"json_object"},messages:[{role:"user",content:"Reply in JSON"}]})
    assert.deepEqual(JSON.parse(jsonObject.choices[0].message.content),{reply:"Emulated reply: Reply in JSON"})
    const schema = {type:"object",properties:{city:{type:"string"},count:{type:"integer"},open:{type:"boolean"},tags:{type:"array",items:{type:"string"}},tier:{enum:["basic","plus"]}},required:["city","count","open","tags","tier"],additionalProperties:false}
    const structured = await api("/v1/chat/completions",{model:"fixture",response_format:{type:"json_schema",json_schema:{name:"place",strict:true,schema}},messages:[{role:"user",content:"Pick a city"}]})
    assert.deepEqual(JSON.parse(structured.choices[0].message.content),{city:"Emulated reply: Pick a city",count:0,open:false,tags:["Emulated reply: Pick a city"],tier:"basic"})
    const shaped = await api("/v1/responses",{model:"fixture",input:"Pick a city",text:{format:{type:"json_schema",name:"place",schema}}})
    assert.equal(JSON.parse(shaped.output[0].content[0].text).tier,"basic")
    await api("/__control/reply",{text:"not json, as scripted"})
    assert.equal((await api("/v1/chat/completions",{model:"fixture",response_format:{type:"json_object"},messages:[{role:"user",content:"ask"}]})).choices[0].message.content,"not json, as scripted")
    assert.equal((await api("/v1/chat/completions",{model:"fixture",messages:[{role:"user",content:"ask"}]})).choices[0].message.content,"Emulated reply: ask")
  }
  const calls = await api("/__control/calls")
  assert.equal(calls.unanswered.length,service === "surplusintelligence" ? 6 : 2)
  assert.ok(calls.providerCalls.every(call=>call.key===null))
  assert.ok(!JSON.stringify(calls).includes("synthetic-ignored"))
  assert.ok(!JSON.stringify(calls).includes("local-omitted"))
  await api("/__control/reset",{})
  assert.deepEqual((await api("/__control/calls")).providerCalls,[])
  assert.equal((await api("/__control/calls",undefined,200,{"x-vibestack-namespace":"other"})).unanswered.length,1)
}

export async function runPlatformSmoke() {
  await assert.rejects(startPlatform("constructor"),/Choose a service/)
  await assert.rejects(startPlatform("github",443),/port/)
  const passed = []
  for (const id of Object.keys(platformServices)) {
    const service = await startPlatform(id)
    try {
      const local = client(service.origin)
      assert.equal(new URL(service.origin).hostname,"127.0.0.1")
      assert.deepEqual(await local.api("/health"),{ok:true,service:id})
      assert.deepEqual((await local.api("/__control/state")).state,{service:id,requests:0})
      await local.request("/__control/state?run=a",undefined,400,{"x-vibestack-namespace":"b"})
      await local.request("/__control/reset",{},403,{origin:"https://example.invalid"})
      await local.request("/__control/state?run=bad.run",undefined,400)
      if (id.startsWith("github")) await repository(local,id)
      else await provider(local,id)
      passed.push(id)
    } catch (cause) {
      throw new Error("Platform smoke failed for " + id,{cause})
    } finally {
      await service.stop()
    }
  }
  return passed
}

if (import.meta.main) {
  const passed = await runPlatformSmoke()
  process.stdout.write("Verified " + passed.length + " local platform services · " + passed.join(", ") + "\n")
}
