import { readFileSync } from "node:fs"

export const repoFile = (path: string): Uint8Array => readFileSync(new URL("../" + path, import.meta.url))
export const repoText = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8")
export const uuid = () => crypto.randomUUID()
export const base64url = (text: string) => Buffer.from(text).toString("base64url")
export const fromBase64url = (raw: string) => Buffer.from(raw, "base64url").toString("utf8")
