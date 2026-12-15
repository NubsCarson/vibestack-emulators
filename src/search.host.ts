import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

const base = new URL("../emulators/controls/", import.meta.url)
export const controlText = (file: string) => readFileSync(new URL(file, base), "utf8")
export const controlIndex = <T>(): T => JSON.parse(controlText("index.json")) as T
export const sha256Hex = (text: string) => createHash("sha256").update(text).digest("hex")
export function refuse(message: string): never { throw new Error(message) }
