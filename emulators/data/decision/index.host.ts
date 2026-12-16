import { createHash } from "node:crypto"

export const sha256 = (text: string): Uint8Array => createHash("sha256").update(text).digest()
/** @throws {never} */
export const base64Bytes = (text: string): Uint8Array => Buffer.from(text, "base64")
