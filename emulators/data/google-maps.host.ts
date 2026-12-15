import { createHash } from "node:crypto"

export const sha256 = (text: string): Uint8Array => createHash("sha256").update(text).digest()
