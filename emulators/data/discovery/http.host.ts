import { createHash, createHmac, randomBytes } from "node:crypto"

/** @throws {never} */
export const respond = (body: BodyInit | null, init?: ResponseInit) => new Response(body, init)
/** @throws {never} */
export const md5Hex = (raw: string | Uint8Array) => createHash("md5").update(raw).digest("hex")
/** @throws {never} */
export const sha256Hex = (raw: string) => createHash("sha256").update(raw).digest("hex")
/** @throws {never} */
export const hmacSha256Hex = (secret: string, raw: string) => createHmac("sha256", secret).update(raw).digest("hex")
/** @throws {never} */
export const randomToken = (size: number) => randomBytes(size).toString("base64url")
