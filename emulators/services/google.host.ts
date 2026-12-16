import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto"

export const decodeBase64 = (text: string, alphabet: "base64" | "base64url"): Uint8Array => Buffer.from(text, alphabet)
export const decodeBase64Text = (text: string): string => Buffer.from(text, "base64").toString("utf8")
export function rsaKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const { n = "", e = "" } = publicKey.export({ format: "jwk" })
  return { privateKey, publicKey, n, e }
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
/** @throws {never} */
export function rsaPrivateKey(jwk: JsonWebKey): KeyObject | undefined {
  try {
    return createPrivateKey({ key: jwk, format: "jwk" })
  } catch {
    return undefined
  }
}
/** @throws {never} */
export function rsaPublicKey(n: string, e: string): KeyObject | undefined {
  try {
    return createPublicKey({ key: { kty: "RSA", n, e }, format: "jwk" })
  } catch {
    return undefined
  }
}
