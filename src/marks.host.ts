import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"

export const emulatorFile = (path: string): Uint8Array => readFileSync(new URL("../emulators/" + path, import.meta.url))
export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
export const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64")
export function refuseAsset(message: string): never { throw new Error(message) }
export function parseAsset<T>(bytes: Uint8Array, message: string): T {
  try { return JSON.parse(new TextDecoder().decode(bytes)) as T } catch { return refuseAsset(message) }
}
