// spec/index.md, "Story: Enter a simulation"
import { asRecord, asString, sendJson, type EmulatorOptions } from "vibestack/emulate"
import { createLocalFixtureServer } from "../data/fixture-server.ts"
import { isLoopbackUrl } from "./infra.ts"

type Identity = { did: string, handle: string, pds?: string }
type Directory = { identities: Identity[] }

const identifier = /^did:plc:[a-z2-7]{24}$/
const handlePattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:test|example|example\.com)$/
const publicKey = "zDnaejXXrGb6iah7KdHFosxXXtRT6EJz5vCUSUT9zetv19m8h"
const rotationKey = "did:key:zDnaeSj6qpNdAbmUzp9Xbibne1funTFpPrxhGndrf81Qbjp5f"
const pdsType = "AtprotoPersonalDataServer"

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
    createInitial:() => ({ identities:[{ did:"did:plc:abcdefghijklmnopqrstuvwx", handle:"operator.example.com" }] }),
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
