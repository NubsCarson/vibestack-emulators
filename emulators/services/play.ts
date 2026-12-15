// spec/index.md, "Story: Enter a simulation"
import { createHash } from "node:crypto"
import { asRecord, asString, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate"
import { createLocalFixtureServer } from "../data/fixture-server.ts"

const packageName = "test.example.orbit"
const base = "/androidpublisher/v3/applications/"+packageName+"/edits"
const languageTag = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/
type Listing = {language:string,title:string,shortDescription:string,fullDescription:string}
type Notes = {language:string,text:string}
type Release = {status:string,versionCodes:string[],name?:string,releaseNotes?:Notes[],userFraction?:number,inAppUpdatePriority?:number}
type Track = {track:string,releases:Release[]}
type Bundle = {versionCode:number,sha1:string,sha256:string}
type Publication = {defaultLanguage:string,listings:Listing[],tracks:Track[],bundles:Bundle[]}
type Edit = {id:string,expiryTimeSeconds:string}
type Store = {packageName:string,published:Publication,edit?:{ref:Edit,working:Publication},next:number}

function digest(versionCode:number,bytes:Buffer):Bundle {
  return {versionCode,sha1:createHash("sha1").update(bytes).digest("hex"),sha256:createHash("sha256").update(bytes).digest("hex")}
}
function seed():Store {
  return {packageName,next:1,published:{
    defaultLanguage:"en-US",
    listings:[{language:"en-US",title:"Orbit",shortDescription:"Explore the sky",fullDescription:"A local guide to the planets."}],
    bundles:[digest(1,Buffer.from("Orbit version 1"))],
    tracks:["internal","alpha","beta","production"].map(track=>({track,releases:track === "production"
      ? [{name:"1.0.0",versionCodes:["1"],status:"completed"}] : []}))
  }}
}
function listing(body:Record<string,unknown>,language:string,previous?:Listing):Listing|undefined {
  if (body.language !== undefined && body.language !== language) return
  const fields = {...previous,...body}
  const title = asString(fields.title)
  const shortDescription = asString(fields.shortDescription)
  const fullDescription = asString(fields.fullDescription)
  if (!title?.trim() || title.length > 30 || !shortDescription?.trim() || shortDescription.length > 80 ||
      !fullDescription?.trim() || fullDescription.length > 4000) return
  return {language,title,shortDescription,fullDescription}
}
function release(value:unknown,bundles:Bundle[]):Release|undefined {
  const data = asRecord(value)
  const status = asString(data?.status)
  if (!data || !status || !["draft","inProgress","halted","completed"].includes(status)) return
  if (!Array.isArray(data.versionCodes) || !data.versionCodes.length) return
  const versionCodes:string[] = []
  for (const item of data.versionCodes) {
    if (typeof item !== "string" || !bundles.some(b=>String(b.versionCode) === item) || versionCodes.includes(item)) return
    versionCodes.push(item)
  }
  const result:Release = {status,versionCodes}
  if (data.name !== undefined) {
    if (typeof data.name !== "string") return
    result.name = data.name
  }
  if (data.userFraction !== undefined || status === "inProgress") {
    const fraction = data.userFraction
    if (typeof fraction !== "number" || !(fraction > 0 && fraction < 1) || !["inProgress","halted"].includes(status)) return
    result.userFraction = fraction
  }
  if (data.inAppUpdatePriority !== undefined) {
    const priority = data.inAppUpdatePriority
    if (typeof priority !== "number" || !Number.isInteger(priority) || priority < 0 || priority > 5) return
    result.inAppUpdatePriority = priority
  }
  if (data.releaseNotes !== undefined) {
    if (!Array.isArray(data.releaseNotes)) return
    const notes:Notes[] = []
    for (const item of data.releaseNotes) {
      const record = asRecord(item)
      const language = asString(record?.language)
      const text = asString(record?.text)
      if (!language || !languageTag.test(language) || !text || text.length > 500 || notes.some(note=>note.language === language)) return
      notes.push({language,text})
    }
    result.releaseNotes = notes
  }
  return result
}
function trackUpdate(data:Record<string,unknown>,track:string,bundles:Bundle[]):Track|undefined {
  if (data.track !== undefined && data.track !== track || !Array.isArray(data.releases)) return
  const releases:Release[] = []
  for (const value of data.releases) {
    const next = release(value,bundles)
    if (!next || releases.some(r=>r.versionCodes.some(code=>next.versionCodes.includes(code)))) return
    releases.push(next)
  }
  return {track,releases}
}

export async function createPlayEmulator(options:EmulatorOptions = {}):Promise<RunningEmulator<Store>> {
  return createLocalFixtureServer<Store>({
    options:{...options,host:"127.0.0.1"},
    createInitial:seed,
    onRequest(req,res,ctx) {
      const state = ctx.getState()
      const {method,pathname} = req
      const ok = (body:unknown) => sendJson(res,200,body)
      const error = (code:number,status:string,message:string) => sendJson(res,code,{error:{code,status,message}})
      const missing = () => error(404,"NOT_FOUND","Application, edit or resource not found")
      const invalid = (message:string) => error(400,"INVALID_ARGUMENT",message)
      if (req.headers.authorization || req.headers["x-goog-api-key"] || req.query.access_token || req.query.key)
        return invalid("Local fixture requests must omit credentials")
      const upload = pathname.startsWith("/upload/")
      const path = upload ? pathname.slice("/upload".length) : pathname
      if (!path.startsWith(base)) return missing()
      const route = path.slice(base.length)
      const body = asRecord(req.body)
      const now = Math.floor(Date.now()/1000)
      if (!route && !upload && method === "POST") {
        if (req.rawBytes.length && !body) return invalid("Expected an app edit object")
        const ref:Edit = {id:String(state.next++),expiryTimeSeconds:String(now+3600)}
        state.edit = {ref,working:structuredClone(state.published)}
        return ok(ref)
      }
      const match = /^\/(\d+)(?::(validate|commit)|\/(details|bundles|listings|tracks)(?:\/([^/]+))?)?$/.exec(route)
      const edit = state.edit
      if (!match || !edit || match[1] !== edit.ref.id) return missing()
      if (now >= Number(edit.ref.expiryTimeSeconds)) {
        delete state.edit
        return error(409,"ABORTED","The edit expired")
      }
      const {ref,working} = edit
      const [, ,action,resource,key] = match
      if (upload && (resource !== "bundles" || method !== "POST" || key)) return missing()
      if (action) {
        if (method !== "POST") return missing()
        if (!working.listings.some(row=>row.language === working.defaultLanguage))
          return error(400,"FAILED_PRECONDITION","Add a listing for the default language")
        if (action === "commit") {
          state.published = working
          delete state.edit
        }
        return ok(ref)
      }
      if (!resource) {
        if (method === "GET") return ok(ref)
        if (method === "DELETE") {
          delete state.edit
          res.writeHead(204).end()
          return
        }
      }
      const update = method === "PUT" || method === "PATCH"
      if (resource === "details" && !key) {
        if (update) {
          const language = asString(body?.defaultLanguage)
          if (!language || !languageTag.test(language)) return invalid("Expected a defaultLanguage")
          working.defaultLanguage = language
        }
        if (update || method === "GET") return ok({defaultLanguage:working.defaultLanguage})
      }
      if (resource === "bundles" && !key) {
        if (method === "GET") return ok({kind:"androidpublisher#bundlesListResponse",bundles:working.bundles})
        if (method === "POST") {
          if (req.query.uploadType && req.query.uploadType !== "media") return invalid("Use a simple media upload")
          if (!req.rawBytes.length) return invalid("Missing fixture bytes")
          const bundle = digest(working.bundles.length+1,req.rawBytes)
          if (working.bundles.some(b=>b.sha256 === bundle.sha256)) return error(409,"ALREADY_EXISTS","Bundle already uploaded")
          working.bundles.push(bundle)
          return ok(bundle)
        }
      }
      if (resource === "listings") {
        if (!key && method === "GET") return ok({kind:"androidpublisher#listingsListResponse",listings:working.listings})
        if (!key || !languageTag.test(key)) return missing()
        const index = working.listings.findIndex(l=>l.language === key)
        const current = working.listings[index]
        if (update) {
          const next = body && listing(body,key,method === "PATCH" ? current : undefined)
          if (!next) return invalid("Supply a matching language, title, shortDescription and fullDescription")
          if (index < 0) working.listings.push(next)
          else working.listings[index] = next
          return ok(next)
        }
        if (!current) return missing()
        if (method === "GET") return ok(current)
        if (method === "DELETE") {
          working.listings.splice(index,1)
          res.writeHead(204).end()
          return
        }
      }
      if (resource === "tracks") {
        if (!key && method === "GET") return ok({kind:"androidpublisher#tracksListResponse",tracks:working.tracks})
        const index = working.tracks.findIndex(t=>t.track === key)
        if (!key || index < 0) return missing()
        if (method === "GET") return ok(working.tracks[index])
        if (update) {
          const next = body && trackUpdate(body,key,working.bundles)
          if (!next) return invalid("Use a matching track, uploaded version codes and a valid rollout")
          working.tracks[index] = next
          return ok(next)
        }
      }
      return missing()
    }
  })
}
