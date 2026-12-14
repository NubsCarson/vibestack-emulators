import assert from "node:assert/strict"
import { startPlatform, platformServices } from "../emulators/platform/serve.mjs"

function client(origin) {
  const request = async (path, data, status = 200, headers = {}) => {
    const target = new URL(path,origin)
    assert.equal(target.origin,origin)
    const response = await fetch(target, {
      redirect:"manual", headers:{ "content-type":"application/json", ...headers },
      ...(data === undefined ? {} : { method:"POST",body:JSON.stringify(data) })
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
    const repo = await api("/repos/fixture/books")
    assert.equal(repo.full_name,"fixture/books")
    assert.equal((await api("/repos/fixture/books/pulls/1")).title,"Index the library")
    const file = await api("/repos/fixture/books/contents/intro.txt")
    assert.equal(new URL(file.download_url).origin,origin)
    assert.equal(await (await request(file.download_url)).text(),"An offline library")
    const remark = await api("/repos/fixture/books/issues/1/comments",{body:"Looks good"},201,auth)
    assert.equal(remark.body,"Looks good")
    assert.equal((await api("/repos/fixture/books/issues/1/comments"))[0].body,remark.body)
    await request("/user",undefined,401,{authorization:"Bearer synthetic-invalid"})
    await request("/login/oauth/authorize",undefined,404)
    await request("/__control/webhook",{event:"push",payload:{}},404)
    const calls = await api("/__control/calls")
    assert.ok(calls.githubRequests.length > 0)
    assert.ok(!JSON.stringify(calls).includes(seeded.tokens.fixture))
  }
  await api("/__control/reset",{})
  await request(path+"intro.txt",undefined,404)
}

async function provider({api,request},service) {
  const path = service === "orbio" ? "/v1/messages" : "/anthropic/v1/messages"
  const message = {model:"fixture",max_tokens:200,messages:[{role:"user",content:[{type:"text",text:"offline sample"}]}]}
  await request("/unsupported?test=local-omitted",{},599)
  await request(path,{model:"missing fields"},400)
  await request(path,message,500)
  assert.equal((await api("/__control/reply",{match:"sample",text:"local response",usage:{costMicro:8,input:7,output:2}})).scripted,1)
  await request(path+"?run=other",message,500)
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
  }
  const calls = await api("/__control/calls")
  assert.equal(calls.unanswered.length,1)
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
