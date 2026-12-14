// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
// spec/index.md, "Story: Review and confirm"
import { afterAll, beforeAll, expect, test } from "vitest"
import { startTwins } from "../src/server.ts"

let server: Awaited<ReturnType<typeof startTwins>>
beforeAll(async () => { server = await startTwins({port:0}) })
afterAll(async () => { await server.close() })
const post = (site:string, run:string, data:unknown, operation="actions", origin?:string) =>
  fetch(server.origin + "/api/" + site + "/" + operation + "?run=" + run,{
    method:"POST", body: JSON.stringify(data), redirect:"error",
    headers: { "content-type":"application/json", ...(origin ? {origin} : {}) }
  })
async function read(site:string, run:string) {
  return (await fetch(server.origin + "/api/" + site + "/state?run=" + run)).json() as Promise<{
    phase:string, version:string, history:unknown[], query:string, receipts:unknown[]
  }>
}
async function login(id:string, run:string) {
  expect((await post(id,run,{action:"signIn"})).status).toBe(200)
  expect((await post(id,run,{action:"verify",approved:true})).status).toBe(200)
}

test("all 17 services hold sign-in, approval, history and reset in their own run", async () => {
  const {sites} = await (await fetch(server.origin + "/api/catalog")).json() as {
    sites: { id:string, path:string, apiPath:string, actions:string[] }[]
  }
  expect(sites).toHaveLength(17)
  expect(new Set(sites.map(s => s.id)).size).toBe(17)
  for (const {id,path,apiPath,actions} of sites) {
    expect(path).toBe("/sites/" + id + "/")
    expect(apiPath).toBe("/api/" + id)
    expect(new Set(actions).size).toBe(actions.length)
    const initial = await read(id,"a")
    expect(initial.phase).toBe("guest")
    expect((await post(id,"a",{action:"verify",approved:true})).status).toBe(409)
    expect((await post(id,"a",{action:"search",q:"not signed in"})).status).toBe(403)
    expect((await post(id,"a",{action:"signIn",password:"test-canary"})).status).toBe(400)
    expect((await post(id,"a",{action:"signIn"},"actions","https://example.invalid")).status).toBe(403)
    expect(await read(id,"a")).toEqual(initial)
    await login(id,"a")
    expect((await post(id,"a",{action:"search",q:"<script>alert(1)</script>"})).status).toBe(200)
    const html = await (await fetch(server.origin + path + "?run=a")).text()
    expect(html).toContain("&lt;script&gt;")
    expect(html).not.toContain("<script>")
    expect(await read(id,"b")).toEqual({...initial,run:"b"})
    expect((await post(id,"a",{action:"unknown"})).status).toBe(422)
    expect((await post(id,"a",{},"reset")).status).toBe(200)
    expect((await post(id,"a",{},"reset")).status).toBe(200)
    expect(await read(id,"a")).toEqual(initial)
  }
}, 90000)

test("concurrent edits and stale pages cannot resurrect a reset session", async () => {
  await login("x","race")
  const version = (await read("x","race")).version
  const writes = Array.from({length:10},(_,i) => post("x","race",{action:"post",text:"news " + i,version}))
  const responses = await Promise.all(writes)
  expect(responses.filter(r => r.status === 200)).toHaveLength(1)
  expect(responses.filter(r => r.status === 409)).toHaveLength(9)
  expect((await read("x","race")).history).toHaveLength(1)
  expect((await read("facebook","race")).phase).toBe("guest")
  await post("x","race",{},"reset")
  expect((await post("x","race",{action:"post",text:"late",version})).status).toBe(409)
  expect((await read("x","race")).history).toEqual([])
}, 30000)

test("no reply without an open thread, no payment without review, no repeat checkout", async () => {
  await login("gmail","mail")
  expect((await post("gmail","mail",{action:"reply",text:"Hi!"})).status).toBe(409)
  expect((await post("gmail","mail",{action:"writeMessage",item:"stranger@example.test",text:"Hi!"})).status).toBe(400)
  expect((await read("gmail","mail")).history).toHaveLength(0)
  await login("instacart","basket")
  const call = (data:unknown) => post("instacart","basket",data)
  expect((await call({action:"checkout"})).status).toBe(409)
  expect((await call({action:"addToCart",item:"missing"})).status).toBe(404)
  expect((await call({action:"addToCart",item:"apples",price:0})).status).toBe(400)
  expect((await call({action:"addToCart",item:"apples"})).status).toBe(200)
  const review = {action:"review",slot:"Today 4–6 pm"}
  expect((await call(review)).status).toBe(200)
  expect((await call({action:"addToCart",item:"milk"})).status).toBe(200)
  expect((await call({action:"checkout"})).status).toBe(409)
  expect((await call(review)).status).toBe(200)
  const pair = await Promise.all([call({action:"checkout"}),call({action:"checkout"})])
  expect(pair.map(r => r.status).sort()).toEqual([200,409])
  expect((await read("instacart","basket")).receipts).toMatchObject([{total:778}])
}, 30000)

test("malformed requests, ambiguous scopes and oversized inputs are refused",async () => {
  for (const scope of ["bad/name","a&run=b","%00","x".repeat(65)])
    expect((await post("google",scope,{action:"signIn"})).status).toBe(400)
  const url = server.origin + "/api/google/actions"
  expect((await fetch(url,{method:"POST",body:"{}"})).status).toBe(415)
  for (const data of [null,42,[],{action:"signIn",nested:{}},{action:"search",q:"a".repeat(1601)}])
    expect((await post("google","bad",data)).status).toBe(400)
  expect((await post("google","bad",{action:"search",q:"a".repeat(17000)})).status).toBe(413)
  expect((await read("google","bad")).phase).toBe("guest")
})
