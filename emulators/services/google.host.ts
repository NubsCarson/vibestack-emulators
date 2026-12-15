import { generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto"

export const decodeBase64 = (text: string, alphabet: "base64" | "base64url"): Uint8Array => Buffer.from(text, alphabet)
export const decodeBase64Text = (text: string): string => Buffer.from(text, "base64").toString("utf8")
export function rsaKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const { n = "", e = "" } = publicKey.export({ format: "jwk" })
  return { privateKey, publicKey, pem: publicKey.export({ format: "pem", type: "spki" }).toString(), n, e }
}
export const signRsaSha256 = (data: Uint8Array, key: KeyObject): Uint8Array => sign("RSA-SHA256", data, key)
/** @throws {never} */
export function verifyRsaSha256(data: Uint8Array, key: KeyObject, signature: Uint8Array): boolean {
  try {
    return verify("RSA-SHA256", data, key, signature)
  } catch {
    return false
  }
}
