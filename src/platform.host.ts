import { readFileSync } from "node:fs"

export const repoFile = (path: string): Uint8Array => readFileSync(new URL("../" + path, import.meta.url))
export const repoText = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8")
export const uuid = () => crypto.randomUUID()
export const base64url = (text: string) => Buffer.from(text).toString("base64url")
export const fromBase64url = (raw: string) => Buffer.from(raw, "base64url").toString("utf8")
/** @throws {never} */
export const jsonText = (value: unknown, replacer?: (key: string, value: unknown) => unknown, space?: number): string =>
  JSON.stringify(value, replacer, space)
/** @throws {never} */
export const encodeUrl = (value: string): string => encodeURIComponent(value)
/** @throws {never} */
export const repeatText = (value: string, count: number): string => value.repeat(count)
/** @throws {never} */
export const fixed2 = (value: number): string => value.toFixed(2)
/** @throws {never} */
export const callSync = <A, B>(fn: (arg: A) => B, arg: A): B => fn(arg)
