import { createHash } from "node:crypto"

export const sha256 = (text: string): Uint8Array => createHash("sha256").update(text).digest()

/** @throws {never} */
export const etagOf = (body: Uint8Array) => createHash("sha256").update(body).digest("base64url").slice(0, 27)
