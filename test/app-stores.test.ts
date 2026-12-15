// spec/index.md, "Story: Enter a simulation"
import { createHash } from "node:crypto"
import { expect, test } from "vitest"
import { startProvider } from "../emulators/providers.ts"

type Document = {data:{id:string}}
type Edit = {id:string,expiryTimeSeconds:string}
const ref = (type:string,id:string) => ({data:{type,id}})
const app = ref("apps","1000000001")
const apps = "/v1/apps/1000000001"
const versions = "/v1/appStoreVersions"
const reviews = "/v1/reviewSubmissions"
const items = "/v1/reviewSubmissionItems"
const edits = "/androidpublisher/v3/applications/test.example.orbit/edits"
const versionRequest = (versionString:string,build?:string) => ({data:{type:"appStoreVersions",
  attributes:{versionString,platform:"IOS"},relationships:{app,...build && {build:ref("builds",build)}}}})
const reviewRequest = {data:{type:"reviewSubmissions",attributes:{platform:"IOS"},relationships:{app}}}
const reviewItem = (review:string,version:string) => ({data:{type:"reviewSubmissionItems",
  relationships:{reviewSubmission:ref("reviewSubmissions",review),appStoreVersion:ref("appStoreVersions",version)}}})

function client(origin:string,namespace = "store") {
  return async function call<T=unknown>(path:string,method="GET",body?:unknown,status=200):Promise<T> {
    const upload = typeof body === "string"
    const response = await fetch(origin+path,{method,redirect:"error",
      headers:{"x-vibestack-namespace":namespace,"content-type":upload ? "application/octet-stream" : "application/json"},
      body:upload ? body : JSON.stringify(body)})
    expect(response.status,method+" "+path).toBe(status)
    return (status === 204 ? null : await response.json()) as T
  }
}

test("App Store Connect finds builds, associates a version, reviews it and resets without changing another namespace",async () => {
  const server = await startProvider("appstore")
  try {
    const call = client(server.origin)
    const other = client(server.origin,"other")
    expect(await call("/v1/apps?filter[bundleId]=test.example.orbit&fields[apps]=name,sku")).toMatchObject({
      data:[{...app.data,attributes:{name:"Orbit",sku:"orbit-local"},relationships:{}}],
      links:{self:server.origin+"/v1/apps"},meta:{paging:{total:1}}
    })
    expect(await call("/v1/apps?filter[bundleId]=test.example.none")).toMatchObject({data:[]})
    expect(await call("/v1/apps/999/builds","GET",undefined,404)).toMatchObject({errors:[{code:"NOT_FOUND"}]})
    expect(await call("/v1/builds?filter[app]=1000000001&filter[processingState]=VALID&sort=-uploadedDate&limit=1"))
      .toMatchObject({data:[{id:"2000000002",attributes:{version:"2"}}],meta:{paging:{total:2,limit:1}}})
    const available = await call(apps+"/appStoreVersions?include=build")
    expect(available).toMatchObject({data:[{attributes:{appVersionState:"READY_FOR_DISTRIBUTION",appStoreState:"READY_FOR_SALE"}}],
      included:[{id:"2000000001"}]})
    const draft = await call<Document>(versions,"POST",versionRequest("1.1.0"),201)
    const version = versions+"/"+draft.data.id
    await call(versions,"POST",versionRequest("1.1.0"),409)
    const review = (await call<Document>(reviews,"POST",reviewRequest,201)).data.id
    const submit = {data:{type:"reviewSubmissions",id:review,attributes:{submitted:true}}}
    const entry = reviewItem(review,draft.data.id)
    const submission = reviews+"/"+review
    await call(submission,"PATCH",submit,409)
    await call(items,"POST",entry,409)
    await call(version+"/relationships/build","PATCH",ref("builds","2000000001"),409)
    expect(await call(version+"/build")).toMatchObject({data:null})
    await call(version+"/relationships/build","PATCH",ref("builds","2000000002"),204)
    expect(await call(version+"/relationships/build")).toMatchObject(ref("builds","2000000002"))
    expect(await call("/v1/builds/2000000002/appStoreVersion")).toMatchObject(ref("appStoreVersions",draft.data.id))
    const first = await call<Document>(items,"POST",entry,201)
    expect(await call(version)).toMatchObject({data:{attributes:{appVersionState:"READY_FOR_REVIEW"}}})
    await call(items+"/"+first.data.id,"DELETE",undefined,204)
    expect(await call(version)).toMatchObject({data:{attributes:{appVersionState:"PREPARE_FOR_SUBMISSION"}}})
    const item = await call<Document>(items,"POST",entry,201)
    expect(item.data.id).not.toBe(first.data.id)
    await call(items,"POST",entry,409)
    expect(await call(submission,"PATCH",submit)).toMatchObject({data:{attributes:{state:"WAITING_FOR_REVIEW"}}})
    await call(submission,"PATCH",submit,409)
    await call(items+"/"+item.data.id,"DELETE",undefined,409)
    await call(version+"/relationships/build","PATCH",{data:null},409)
    const advance = "/__control/reviewSubmissions/"+review+"/advance"
    await other(advance,"POST",{},404)
    expect(await call(advance,"POST",{})).toMatchObject({data:{attributes:{state:"IN_REVIEW"}}})
    expect(await call(version)).toMatchObject({data:{attributes:{appStoreState:"IN_REVIEW"}}})
    expect(await call(advance,"POST",{})).toMatchObject({data:{attributes:{state:"COMPLETE"}}})
    expect(await call(version)).toMatchObject({data:{attributes:{appVersionState:"PENDING_DEVELOPER_RELEASE"}}})
    expect(await call(submission+"/items")).toMatchObject({data:[{id:item.data.id,attributes:{state:"APPROVED"}}]})
    expect(await other(apps+"/appStoreVersions?include=build")).toEqual(available)
    await other(reviews,"POST",reviewRequest,201)
    await call("/__control/reset","POST",{})
    expect(await call(apps+"/appStoreVersions?include=build")).toEqual(available)
    expect(await call(reviews)).toMatchObject({data:[]})
    expect(await other(apps+"/reviewSubmissions")).toMatchObject({data:[{attributes:{state:"READY_FOR_REVIEW"}}]})
  } finally { await server.stop() }
})

test("App Store Connect rejects failed, processing and mismatched builds before changing a version",async () => {
  const server = await startProvider("appstore")
  try {
    const call = client(server.origin)
    for (const version of ["5","6"]) {
      const next = {version,versionString:"2.0.0"}
      const created = await call<Document>("/__control/builds","POST",next,201)
      await call("/__control/builds","POST",next,409)
      const attempt = versionRequest("2.0.0",created.data.id)
      await call(versions,"POST",attempt,409)
      const advance = "/__control/builds/"+created.data.id+"/advance"
      await call(advance,"POST",{failed:version === "5"})
      await call(advance,"POST",{},409)
      if (version === "5") await call(versions,"POST",attempt,409)
      else {
        await call(versions,"POST",versionRequest("3.0.0",created.data.id),409)
        await call(versions,"POST",attempt,201)
      }
    }
    expect(await call("/v1/builds?filter[preReleaseVersion.version]=2.0.0&filter[processingState]=VALID")).toMatchObject({data:[{attributes:{version:"6"}}]})
    expect(await call(apps+"/appStoreVersions?filter[versionString]=2.0.0")).toMatchObject({data:[{attributes:{appStoreState:"PREPARE_FOR_SUBMISSION"}}]})
  } finally { await server.stop() }
})

test("Android Publisher commits listings and a staged release only after validating the working edit",async () => {
  const server = await startProvider("play")
  try {
    const call = client(server.origin)
    const other = client(server.origin,"other")
    await call(edits.replace("orbit","unknown"),"POST",{},404)
    const open = await call<Edit>(edits,"POST",{})
    expect(open.expiryTimeSeconds).toMatch(/^\d+$/)
    const edit = edits+"/"+open.id
    expect(await call(edit)).toEqual(open)
    const original = await call(edit+"/listings")
    expect(original).toMatchObject({kind:"androidpublisher#listingsListResponse",listings:[{language:"en-US",title:"Orbit"}]})
    const es = {language:"es-ES",title:"Órbita",shortDescription:"El cielo",fullDescription:"Un recorrido por los planetas."}
    expect(await call(edit+"/listings/es-ES","PUT",es)).toEqual(es)
    await call(edit+"/listings/en-US","PATCH",{title:"Orbit Preview"})
    await call(edit+"/listings/en-US","PATCH",{title:""},400)
    expect(await call(edit+"/listings/en-US")).toMatchObject({title:"Orbit Preview",shortDescription:"Explore the sky"})
    const payload = "synthetic archive contents"
    const url = "/upload"+edit+"/bundles?uploadType=media"
    const bundle = await call(url,"POST",payload)
    expect(bundle).toEqual({versionCode:2,sha1:createHash("sha1").update(payload).digest("hex"),sha256:createHash("sha256").update(payload).digest("hex")})
    await call(url,"POST",payload,409)
    expect(await call(edit+"/bundles")).toMatchObject({kind:"androidpublisher#bundlesListResponse",bundles:[{versionCode:1},bundle]})
    const production = edit+"/tracks/production"
    const before = await call(production)
    const release = {name:"1.1.0",status:"inProgress",versionCodes:["2"],userFraction:0.15,releaseNotes:[{language:"en-US",text:"New sky map"}]}
    for (const bad of [{versionCodes:["3"]},{versionCodes:[2]},{userFraction:1},{status:"completed"},{inAppUpdatePriority:7}])
      await call(production,"PUT",{releases:[{...release,...bad}]},400)
    expect(await call(production)).toEqual(before)
    const track = {track:"production",releases:[release]}
    expect(await call(production,"PUT",track)).toEqual(track)
    expect(await call(edit+":validate","POST")).toEqual(open)
    const published = await call<{state:{published:unknown}}>("/__control/state")
    expect(published.state.published).toMatchObject({bundles:[{versionCode:1}]})
    expect(JSON.stringify(published)).not.toContain(payload)
    const untouched = edits+"/"+(await other<Edit>(edits,"POST",{})).id
    expect(await other(untouched+"/listings")).toEqual(original)
    expect(await call(edit+":commit","POST")).toEqual(open)
    await call(edit+":commit","POST",undefined,404)
    await call(edit,"GET",undefined,404)
    const next = edits+"/"+(await call<Edit>(edits,"POST",{})).id
    expect(await call(next+"/listings/es-ES")).toEqual(es)
    expect(await call(next+"/tracks/production")).toEqual(track)
    expect(await other(untouched+"/tracks/production")).toEqual(before)
    await call("/__control/reset","POST",{})
    await call(next,"GET",undefined,404)
    const clean = edits+"/"+(await call<Edit>(edits,"POST",{})).id
    expect(await call(clean+"/listings")).toEqual(original)
    expect(await call(clean+"/tracks/production")).toEqual(before)
    expect(await other(untouched+"/listings")).toEqual(original)
  } finally { await server.stop() }
})

test("Android Publisher discards stale and deleted edits and refuses incomplete default listings",async () => {
  const server = await startProvider("play")
  try {
    const call = client(server.origin)
    const first = edits+"/"+(await call<Edit>(edits,"POST",{})).id
    await call(first+"/listings/en-US","PATCH",{title:"Discard me"})
    const second = edits+"/"+(await call<Edit>(edits,"POST",{})).id
    await call(first+":commit","POST",undefined,404)
    expect(await call(second+"/listings/en-US")).toMatchObject({title:"Orbit"})
    await call(second+"/listings/en-US","DELETE",undefined,204)
    for (const op of [":validate",":commit"]) await call(second+op,"POST",undefined,400)
    await call(second,"DELETE",undefined,204)
    await call(second,"GET",undefined,404)
    const last = edits+"/"+(await call<Edit>(edits,"POST",{})).id
    expect(await call(last+"/details")).toEqual({defaultLanguage:"en-US"})
    expect(await call(last+"/listings/en-US")).toMatchObject({title:"Orbit"})
    const tracks = await call<{tracks:{track:string}[]}>(last+"/tracks")
    expect(tracks.tracks.map(track=>track.track)).toEqual(["internal","alpha","beta","production"])
  } finally { await server.stop() }
})

test.each([["appstore","/v1/apps"],["play",edits]])("%s is loopback only and declines credentials",async (id,path) => {
  const server = await startProvider(id)
  try {
    const method = id === "play" ? "POST" : "GET"
    const foreign = await fetch(server.origin+path,{method,headers:{origin:"https://outside.invalid"}})
    expect(foreign.status).toBe(403)
    await foreign.body?.cancel()
    const refused = await fetch(server.origin+path,{method,headers:{authorization:"invalid"}})
    expect(refused.status).toBe(400)
    await refused.body?.cancel()
    expect(JSON.stringify(await client(server.origin)("/__control/requests"))).not.toContain("invalid")
  } finally { await server.stop() }
})
