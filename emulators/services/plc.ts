// spec/index.md, "Story: Enter a simulation"
import type { ServerResponse } from "node:http"
import { asRecord, asString, sendJson, type EmulatorOptions, type ParsedRequest } from "vibestack/emulate"
import { createLocalFixtureServer } from "../data/fixture-server.ts"
import { digestId, isLoopbackUrl } from "./infra.ts"

type Identity = { did: string, handle: string, pds?: string }
type Directory = { identities: Identity[] }

const identifier = /^did:plc:[a-z2-7]{24}$/
const handlePattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:test|example|example\.com)$/
const publicKey = "zDnaejXXrGb6iah7KdHFosxXXtRT6EJz5vCUSUT9zetv19m8h"
const rotationKey = "did:key:zDnaeSj6qpNdAbmUzp9Xbibne1funTFpPrxhGndrf81Qbjp5f"
const pdsType = "AtprotoPersonalDataServer"
const operator = "did:plc:abcdefghijklmnopqrstuvwx"
const filters = ["posts_with_replies","posts_no_replies","posts_with_media","posts_with_video","posts_and_author_threads","posts_and_replies_only"]

function actor(identities: Identity[], name: string) {
  const handle = name.toLowerCase()
  return identities.find(item => item.did === name || item.handle === handle)
}

function posts({did,handle}: Identity) {
  const author = {did,handle,labels:[]}
  const post = (key: string, cid: string, createdAt: string, text: string, replyCount = 0, parent?: {uri:string,cid:string}) => ({
    uri:"at://"+did+"/app.bsky.feed.post/"+key,cid,author,indexedAt:createdAt,replyCount,likeCount:0,repostCount:0,labels:[],
    record:{$type:"app.bsky.feed.post",text,createdAt,...(parent ? {reply:{root:parent,parent}} : {})}
  })
  const first = post("3mfyi6cjm2225","bafyreib3r5siclyibveipndcrp4q443t46ztvo5aqwvemvwxdifekxahgq",
    "2026-03-01T10:00:00.000Z","The first tomato seedlings are up.")
  if (did !== operator) return [{post:first}]
  const root = post("3mg5j45h42225","bafyreicu7hv2rq7tp3nc3h5a5thehmqt3jbrzogvstjiizsizq6u52zbda",
    "2026-03-03T10:00:00.000Z","Join us for a seed swap at the community garden on Saturday.",1)
  const reply = post("3mg5jwxqwc225","bafyreiggzqv63nuo4ebz32r5a5iua6xzg6t6hhp6bqexmxj7tppmrxpx74",
    "2026-03-03T10:15:00.000Z","Meet at the blue gate at ten. We have spare envelopes.",0,{uri:root.uri,cid:root.cid})
  return [{post:reply,reply:{root,parent:root}},{post:root},{post:first}]
}

const bounded = (value: string, min: number, max: number) => /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max
const invalid = (res: ServerResponse, message: string) => sendJson(res,400,{error:"InvalidRequest",message})

function authorFeed(req: ParsedRequest, res: ServerResponse, identities: Identity[]) {
  const {actor:name,filter = "posts_with_replies",includePins = "false",limit = "50",cursor} = req.query
  if (!name || !filters.includes(filter) || !["true","false"].includes(includePins) || !bounded(limit,1,100)) {
    return invalid(res,"Expected an actor and valid feed parameters")
  }
  const found = actor(identities,name)
  if (!found) return invalid(res,"Profile not found")
  const rows = posts(found).filter(item => filter !== "posts_with_media" && filter !== "posts_with_video" &&
    (filter !== "posts_no_replies" || !item.post.record.reply))
  const token = (uri: string) => digestId(JSON.stringify([req.namespace,found.did,filter,includePins,uri]))
  const start = cursor === undefined ? 0 : rows.findIndex(row => token(row.post.uri) === cursor) + 1
  if (cursor !== undefined && !start) return invalid(res,"Invalid feed cursor")
  const end = start + Number(limit)
  return sendJson(res,200,{feed:rows.slice(start,end),...(end < rows.length ? {cursor:token(rows[end-1].post.uri)} : {})})
}

function postThread(req: ParsedRequest, res: ServerResponse, identities: Identity[]) {
  const {uri = "",depth = "6",parentHeight = "80"} = req.query
  const match = /^at:\/\/([a-zA-Z0-9.:-]{1,253})\/app\.bsky\.feed\.post\/([a-zA-Z0-9._~:-]{1,512})$/.exec(uri)
  if (!match || match[2] === "." || match[2] === ".." || !bounded(depth,0,1000) || !bounded(parentHeight,0,1000)) {
    return invalid(res,"Expected a post AT URI and valid thread bounds")
  }
  const missing = () => sendJson(res,400,{error:"NotFound",message:"Post not found"})
  const found = actor(identities,match[1])
  if (!found) return missing()
  const rows = posts(found)
  const entry = rows.find(item => item.post.uri.endsWith("/"+match[2]))
  if (!entry) return missing()
  const type = "app.bsky.feed.defs#threadViewPost"
  const replies = Number(depth) === 0 ? [] : rows.filter(item => item.post.record.reply?.parent.uri === entry.post.uri)
    .map(item => ({$type:type,post:item.post}))
  const parent = entry.post.record.reply?.parent.uri
  const above = Number(parentHeight) > 0 && parent ? rows.find(item => item.post.uri === parent) : undefined
  return sendJson(res,200,{thread:{$type:type,post:entry.post,replies,...(above ? {parent:{$type:type,post:above.post}} : {})}})
}

function resolve({ did, handle, pds }: Identity, origin: string, data: boolean) {
  const alsoKnownAs = ["at://" + handle]
  const endpoint = pds ?? origin
  if (data) return {
    did, alsoKnownAs, rotationKeys:[rotationKey], verificationMethods:{ atproto:"did:key:" + publicKey },
    services:{ atproto_pds:{ type:pdsType, endpoint } },
  }
  return {
    "@context":["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1", "https://w3id.org/security/suites/ecdsa-2019/v1"],
    id:did, alsoKnownAs,
    verificationMethod:[{ id:"#atproto", type:"Multikey", controller:did, publicKeyMultibase:publicKey }],
    service:[{ id:"#atproto_pds", type:pdsType, serviceEndpoint:endpoint }],
  }
}

export async function createPlcEmulator(options: EmulatorOptions = {}) {
  return createLocalFixtureServer<Directory>({
    options,
    createInitial:() => ({ identities:[{ did:operator, handle:"operator.example.com" }] }),
    onControl:(req, res, ctx) => {
      if (req.method !== "POST" || req.pathname !== "/__control/seed") return false
      const input = asRecord(req.body)
      const did = asString(input?.did) ?? ""
      const handle = asString(input?.handle)?.toLowerCase() ?? ""
      const pds = asString(input?.pds)
      const { identities } = ctx.getState()
      if (!identifier.test(did) || handle.length > 253 || !handlePattern.test(handle) ||
          (input?.pds !== undefined && (!pds || !isLoopbackUrl(pds) || new URL(pds).origin !== pds))) {
        sendJson(res,400,{ error:"Expected a did:plc identifier, reserved test handle and optional loopback PDS origin" })
      } else if (identities.some(item => item.handle === handle && item.did !== did)) {
        sendJson(res,409,{ error:"Handle is already in use" })
      } else {
        ctx.setState({ identities:[...identities.filter(item => item.did !== did), { did, handle, ...(pds ? { pds } : {}) }] })
        sendJson(res,200,{ ok:true, did })
      }
      return true
    },
    onRequest:(req, res, ctx) => {
      if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res,405,{ message:"Read-only directory" })
      const { identities } = ctx.getState()
      if (req.pathname === "/xrpc/app.bsky.feed.getAuthorFeed") return authorFeed(req,res,identities)
      if (req.pathname === "/xrpc/app.bsky.feed.getPostThread") return postThread(req,res,identities)
      if (req.pathname === "/xrpc/com.atproto.identity.resolveHandle") {
        const found = identities.find(item => item.handle === req.query.handle?.toLowerCase())
        if (!req.query.handle) return sendJson(res,400,{ error:"InvalidRequest", message:"A handle is required" })
        if (!found) return sendJson(res,400,{ error:"HandleNotFound", message:"Unable to resolve handle" })
        return sendJson(res,200,{ did:found.did })
      }
      const match = /^\/([^/]+)(\/data)?$/.exec(req.pathname)
      if (!match) return sendJson(res,404,{ message:"Not found" })
      const did = match[1].replaceAll(/%3A/gi,":")
      if (!identifier.test(did)) return sendJson(res,400,{ message:"Invalid DID" })
      const found = identities.find(item => item.did === did)
      if (!found) return sendJson(res,404,{ message:"DID not found" })
      return sendJson(res,200,resolve(found,"http://" + req.headers.host,Boolean(match[2])))
    },
  })
}
