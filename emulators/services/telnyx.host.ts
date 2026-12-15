import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto"

const signingKey = createPrivateKey({
  key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), createHash("sha256").update("sim-telnyx-webhook-signing-key").digest()]),
  format: "der",
  type: "pkcs8",
})
export const telnyxPublicKey = createPublicKey(signingKey).export({ format: "der", type: "spki" }).subarray(-32).toString("base64")
export const signEd25519Base64 = (data: string) => sign(null, Buffer.from(data), signingKey).toString("base64")
export const hexToBase64Url = (hex: string) => Buffer.from(hex, "hex").toString("base64url")
