import { createHash } from "node:crypto"

/** @throws {never} */
export const respond = (body: BodyInit | null, init?: ResponseInit) => new Response(body, init)
/** @throws {never} */
export const md5Hex = (raw: string | Uint8Array) => createHash("md5").update(raw).digest("hex")
