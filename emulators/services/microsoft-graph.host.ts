import { createHash, generateKeyPairSync, sign } from "node:crypto"

const keys = generateKeyPairSync("rsa", { modulusLength: 2048 })
export const KID = createHash("sha256").update(keys.publicKey.export({ format: "der", type: "spki" })).digest("base64url").slice(0, 16)
export const publicJwk = () => keys.publicKey.export({ format: "jwk" })
export const signRs256 = (data: string) => sign("sha256", Buffer.from(data), keys.privateKey).toString("base64url")
