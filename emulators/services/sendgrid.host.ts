import { createECDH, createHash, createPrivateKey, createPublicKey, sign } from "node:crypto"

const seed = createHash("sha256").update("sim-sendgrid-event-webhook-key").digest()
const ecdh = createECDH("prime256v1")
ecdh.setPrivateKey(seed)
const point = ecdh.getPublicKey()
const signingKey = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: seed.toString("base64url"),
  x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } })
export const sendgridPublicKey = createPublicKey(signingKey).export({ type: "spki", format: "der" }).toString("base64")
export const signEvent = (payload: string) => sign("sha256", Buffer.from(payload), signingKey).toString("base64")
