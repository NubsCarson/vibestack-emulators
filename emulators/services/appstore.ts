// spec/index.md, "Story: Enter a simulation"
import { asRecord, asString, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate"
import { createLocalFixtureServer } from "../data/fixture-server.ts"

const appId = "1000000001"
const app = { name:"Orbit", bundleId:"test.example.orbit", primaryLocale:"en-US", sku:"orbit-local" }
const platform = "IOS"
const versionPattern = /^\d{1,9}(?:\.\d{1,9}){0,2}$/
type Build = { id:string, version:string, versionString:string, processingState:"PROCESSING"|"VALID"|"FAILED", uploadedDate:string }
type Version = { id:string, versionString:string, build:string|null, createdDate:string, releaseType:"MANUAL"|"AFTER_APPROVAL",
  state:"PREPARE_FOR_SUBMISSION"|"READY_FOR_REVIEW"|"WAITING_FOR_REVIEW"|"IN_REVIEW"|"PENDING_DEVELOPER_RELEASE"|"READY_FOR_DISTRIBUTION"|"REPLACED_WITH_NEW_VERSION" }
type Submission = { id:string, state:"READY_FOR_REVIEW"|"WAITING_FOR_REVIEW"|"IN_REVIEW"|"COMPLETE", submittedDate?:string,
  item?:{id:string,version:string} }
type Store = { builds:Build[], versions:Version[], submissions:Submission[], nextItem:number }
type Link = { type:string,id:string }
type Resource = Link & { attributes:Record<string,unknown>, relationships:Record<string,{data:Link|Link[]|null}> }
const link = (type:string,id:string) => ({type,id})
const relation = (type:string,id:string|null) => ({data:id ? link(type,id) : null})
const parent = relation("apps",appId)
const draft = "PREPARE_FOR_SUBMISSION"
const ready = "READY_FOR_REVIEW"
const waiting = "WAITING_FOR_REVIEW"
const published = "READY_FOR_DISTRIBUTION"

function seed():Store {
  return {
    builds:[
      {id:"2000000001",version:"1",versionString:"1.0.0",processingState:"VALID",uploadedDate:"2026-01-01T00:00:00Z"},
      {id:"2000000002",version:"2",versionString:"1.1.0",processingState:"VALID",uploadedDate:"2026-02-01T00:00:00Z"}
    ],
    versions:[{id:"3000000001",versionString:"1.0.0",state:published,build:"2000000001",releaseType:"MANUAL",createdDate:"2026-01-02T00:00:00Z"}],
    submissions:[],nextItem:1
  }
}

function versionRow(v:Version):Resource {
  return {type:"appStoreVersions",id:v.id,attributes:{platform,versionString:v.versionString,createdDate:v.createdDate,
    releaseType:v.releaseType,appVersionState:v.state,appStoreState:v.state === published ? "READY_FOR_SALE" : v.state},
    relationships:{app:parent,build:relation("builds",v.build)}}
}
function submissionRow(s:Submission):Resource {
  return {type:"reviewSubmissions",id:s.id,attributes:{platform,state:s.state,submittedDate:s.submittedDate ?? null},
    relationships:{app:parent,items:{data:s.item ? [link("reviewSubmissionItems",s.item.id)] : []},
      appStoreVersionForReview:relation("appStoreVersions",s.item?.version ?? null)}}
}
function buildRow(b:Build,state:Store):Resource {
  return {type:"builds",id:b.id,attributes:{version:b.version,uploadedDate:b.uploadedDate,processingState:b.processingState,expired:false},
    relationships:{app:parent,appStoreVersion:relation("appStoreVersions",state.versions.find(v=>v.build === b.id)?.id ?? null)}}
}
function buildChoice(value:unknown) {
  if (value === null) return null
  const ref = asRecord(value)
  return ref?.type === "builds" && asString(ref.id) ? asString(ref.id) : undefined
}
function relationship(data:unknown,key:string,type:string) {
  const value = asRecord(asRecord(asRecord(data)?.[key])?.data)
  return value?.type === type ? asString(value.id) : undefined
}

export async function createAppStoreEmulator(options:EmulatorOptions = {}):Promise<RunningEmulator<Store>> {
  return createLocalFixtureServer<Store>({
    options:{ ...options,host:"127.0.0.1" },
    createInitial:seed,
    onControl(req,res,ctx) {
      if (req.method !== "POST") return false
      const state = ctx.getState()
      const body = asRecord(req.body)
      if (req.pathname === "/__control/builds") {
        const version = asString(body?.version)
        const versionString = asString(body?.versionString)
        if (!version || !versionPattern.test(version) || !versionString || !versionPattern.test(versionString))
          sendJson(res,400,{error:"Supply a build version and a marketing versionString"})
        else if (state.builds.some(b=>b.version === version)) sendJson(res,409,{error:"Build already exists"})
        else {
          const build:Build = {id:String(2000000001+state.builds.length),version,versionString,processingState:"PROCESSING",uploadedDate:new Date().toISOString()}
          state.builds.push(build)
          sendJson(res,201,{data:buildRow(build,state)})
        }
        return true
      }
      const advance = /^\/__control\/(builds|reviewSubmissions)\/(\d+)\/advance$/.exec(req.pathname)
      if (!advance) return false
      if (advance[1] === "builds") {
        const build = state.builds.find(b=>b.id === advance[2])
        if (!build) sendJson(res,404,{error:"Unknown build"})
        else if (build.processingState !== "PROCESSING") sendJson(res,409,{error:"Build has finished processing"})
        else {
          build.processingState = body?.failed === true ? "FAILED" : "VALID"
          sendJson(res,200,{data:buildRow(build,state)})
        }
      } else {
        const submission = state.submissions.find(s=>s.id === advance[2])
        const version = state.versions.find(v=>v.id === submission?.item?.version)
        if (!submission) sendJson(res,404,{error:"Unknown submission"})
        else if (!version || submission.state !== waiting && submission.state !== "IN_REVIEW")
          sendJson(res,409,{error:"Submit a version for review first"})
        else {
          if (submission.state === waiting) {
            submission.state = "IN_REVIEW"
            version.state = "IN_REVIEW"
          } else {
            submission.state = "COMPLETE"
            if (version.releaseType === "AFTER_APPROVAL") {
              for (const v of state.versions) if (v.state === published) v.state = "REPLACED_WITH_NEW_VERSION"
              version.state = published
            } else version.state = "PENDING_DEVELOPER_RELEASE"
          }
          sendJson(res,200,{data:submissionRow(submission)})
        }
      }
      return true
    },
    onRequest(req,res,ctx) {
      const {method,pathname:path,query} = req
      const state = ctx.getState()
      const fail = (status:number,code:string,detail:string) => sendJson(res,status,{errors:[{status:String(status),code,title:code.replaceAll("_"," "),detail}]})
      const missing = () => fail(404,"NOT_FOUND","No matching resource")
      const invalid = (message:string) => fail(400,"PARAMETER_ERROR",message)
      const conflict = (message:string) => fail(409,"STATE_ERROR",message)
      if (req.headers.authorization || req.query.access_token) return invalid("Local fixture requests must omit credentials")
      const data = asRecord(asRecord(req.body)?.data)
      const attrs = asRecord(data?.attributes)
      const rels = asRecord(data?.relationships)
      const self = "http://" + req.headers.host + path
      const present = (row:Resource) => {
        const fields = query["fields["+row.type+"]"]?.split(",")
        const pick = (obj:Record<string,unknown>) => fields ? Object.fromEntries(Object.entries(obj).filter(([k])=>fields.includes(k))) : obj
        return {...row,attributes:pick(row.attributes),relationships:pick(row.relationships),links:{self:"http://"+req.headers.host+"/v1/"+row.type+"/"+row.id}}
      }
      const one = (row:Resource,status=200) => sendJson(res,status,{data:present(row),links:{self}})
      const matches = (field:string,value:unknown) => {
        const filter = query["filter["+field+"]"]
        return filter === undefined || filter.split(",").includes(String(value))
      }
      const list = (records:Resource[]) => {
        const limit = Number(query.limit ?? 50)
        if (!Number.isInteger(limit) || limit<1 || limit>200) return invalid("Use a limit from 1 to 200")
        const rows = records.filter(row => matches("id",row.id) && matches("app",appId) &&
          Object.entries(row.attributes).every(([k,v])=>matches(k,v)))
        const sort = query.sort
        if (sort) {
          const field = sort.replace(/^-/,"")
          const direction = sort.startsWith("-") ? -1 : 1
          rows.sort((a,b)=>direction*String(a.attributes[field]).localeCompare(String(b.attributes[field]),"en",{numeric:true}))
        }
        const page = rows.slice(0,limit)
        const response = {data:page.map(present),meta:{paging:{total:rows.length,limit}},links:{self}}
        if (query.include?.split(",").includes("build")) {
          const included = state.builds.filter(b=>page.some(v=>asRecord(v.relationships.build?.data)?.id === b.id)).map(b=>present(buildRow(b,state)))
          return sendJson(res,200,{...response,included})
        }
        sendJson(res,200,response)
      }
      const application:Resource = {type:"apps",id:appId,attributes:app,relationships:{
        builds:{data:state.builds.map(b=>link("builds",b.id))},
        appStoreVersions:{data:state.versions.map(v=>link("appStoreVersions",v.id))},
        reviewSubmissions:{data:state.submissions.map(s=>link("reviewSubmissions",s.id))}
      }}
      const appRoute = "/v1/apps/"+appId
      const resource = /^\/v1\/(builds|appStoreVersions|reviewSubmissions)\/(\d+)(\/.*)?$/.exec(path)
      const id = resource?.[2]
      const more = resource?.[3] ?? ""
      const build = resource?.[1] === "builds" ? state.builds.find(b=>b.id === id) : undefined
      const version = resource?.[1] === "appStoreVersions" ? state.versions.find(v=>v.id === id) : undefined
      const submission = resource?.[1] === "reviewSubmissions" ? state.submissions.find(s=>s.id === id) : undefined
      if (method === "GET") {
        if (path === "/v1/apps") return list([application])
        if (path === appRoute) return one(application)
        if (path === "/v1/builds" || path === appRoute+"/builds")
          return list(state.builds.filter(b=>matches("preReleaseVersion.version",b.versionString) && matches("preReleaseVersion.platform",platform) &&
            matches("appStoreVersion",state.versions.find(v=>v.build === b.id)?.id)).map(b=>buildRow(b,state)))
        if (path === appRoute+"/appStoreVersions") return list(state.versions.map(versionRow))
        if (path === "/v1/reviewSubmissions" || path === appRoute+"/reviewSubmissions") return list(state.submissions.map(submissionRow))
        if (build && !more) return one(buildRow(build,state))
        if (build && more === "/appStoreVersion") {
          const assigned = state.versions.find(v=>v.build === build.id)
          return assigned ? one(versionRow(assigned)) : sendJson(res,200,{data:null,links:{self}})
        }
        if (version && !more) return one(versionRow(version))
        if (version && more === "/relationships/build") return sendJson(res,200,{...relation("builds",version.build),links:{self}})
        if (version && more === "/build") {
          const assigned = state.builds.find(b=>b.id === version.build)
          return assigned ? one(buildRow(assigned,state)) : sendJson(res,200,{data:null,links:{self}})
        }
        if (submission && !more) return one(submissionRow(submission))
        if (submission && more === "/items") return list(submission.item ? [{type:"reviewSubmissionItems",id:submission.item.id,
          attributes:{state:submission.state === "COMPLETE" ? "APPROVED" : ready},
          relationships:{appStoreVersion:relation("appStoreVersions",submission.item.version)}}] : [])
        return missing()
      }
      const create = method === "POST" && path === "/v1/appStoreVersions"
      if (create || method === "PATCH" && version && (!more || more === "/relationships/build")) {
        if (more !== "/relationships/build" && (data?.type !== "appStoreVersions" || version && data.id !== id))
          return invalid("Expected an appStoreVersions resource with a matching identifier")
        if (create && (attrs?.platform !== platform || relationship(rels,"app","apps") !== appId)) return invalid("Select the local iOS app")
        if (version && version.state !== draft) return conflict("Only draft versions are editable")
        if (create && state.versions.some(v=>v.state !== published && v.state !== "REPLACED_WITH_NEW_VERSION")) return conflict("An unreleased version already exists")
        const name = attrs?.versionString === undefined ? version?.versionString : asString(attrs.versionString)
        if (!name || !versionPattern.test(name)) return invalid("Supply a versionString")
        if (state.versions.some(v=>v.id !== id && v.versionString === name)) return conflict("Version already exists")
        const releaseType = attrs?.releaseType ?? version?.releaseType ?? "MANUAL"
        if (releaseType !== "MANUAL" && releaseType !== "AFTER_APPROVAL") return invalid("Expected MANUAL or AFTER_APPROVAL")
        const selected = more === "/relationships/build" ? buildChoice(asRecord(req.body)?.data)
          : rels && Object.hasOwn(rels,"build") ? buildChoice(asRecord(rels.build)?.data) : version?.build ?? null
        if (selected === undefined) return invalid("Expected a builds identifier or null")
        if (selected !== null && !state.builds.some(b=>b.id === selected && b.versionString === name && b.processingState === "VALID"))
          return conflict("The build must be valid and match the marketing version")
        if (version) {
          Object.assign(version,{versionString:name,releaseType,build:selected})
          if (more) { res.writeHead(204).end(); return }
          return one(versionRow(version))
        }
        const next:Version = {id:String(3000000001+state.versions.length),state:draft,versionString:name,releaseType,build:selected,createdDate:new Date().toISOString()}
        state.versions.push(next)
        return one(versionRow(next),201)
      }
      if (method === "POST" && path === "/v1/reviewSubmissions") {
        if (data?.type !== "reviewSubmissions" || (attrs?.platform ?? platform) !== platform || relationship(rels,"app","apps") !== appId)
          return invalid("Select the local iOS app for review")
        if (state.submissions.some(s=>s.state !== "COMPLETE")) return conflict("A review submission already exists")
        const next:Submission = {id:String(4000000001+state.submissions.length),state:ready}
        state.submissions.push(next)
        return one(submissionRow(next),201)
      }
      if (method === "POST" && path === "/v1/reviewSubmissionItems") {
        if (data?.type !== "reviewSubmissionItems") return invalid("Expected a reviewSubmissionItems resource")
        const review = state.submissions.find(s=>s.id === relationship(rels,"reviewSubmission","reviewSubmissions"))
        const target = state.versions.find(v=>v.id === relationship(rels,"appStoreVersion","appStoreVersions"))
        if (!review || !target) return missing()
        if (review.state !== ready || review.item || target.state !== draft || !target.build) return conflict("Choose a draft with a valid build for an empty review")
        review.item = {id:String(5000000000+state.nextItem++),version:target.id}
        target.state = ready
        return one({type:"reviewSubmissionItems",id:review.item.id,attributes:{state:ready},
          relationships:{appStoreVersion:relation("appStoreVersions",target.id)}},201)
      }
      if (method === "DELETE" && path.startsWith("/v1/reviewSubmissionItems/")) {
        const review = state.submissions.find(s=>s.item && path === "/v1/reviewSubmissionItems/"+s.item.id)
        const target = state.versions.find(v=>v.id === review?.item?.version)
        if (!review || !target) return missing()
        if (review.state !== ready) return conflict("Review is already submitted")
        delete review.item
        target.state = draft
        res.writeHead(204).end()
        return
      }
      if (method === "PATCH" && submission && !more) {
        if (data?.type !== "reviewSubmissions" || data.id !== id || attrs?.submitted !== true) return invalid("Expected a matching submitted review")
        const target = state.versions.find(v=>v.id === submission.item?.version)
        if (!target || submission.state !== ready) return conflict("Choose an unsubmitted review containing a version")
        submission.state = waiting
        submission.submittedDate = new Date().toISOString()
        target.state = waiting
        return one(submissionRow(submission))
      }
      return missing()
    }
  })
}
