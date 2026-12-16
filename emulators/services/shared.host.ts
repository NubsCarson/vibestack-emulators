import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto"
import { STATUS_CODES } from "node:http"

export const Bytes: Pick<typeof Buffer, "alloc" | "from" | "concat" | "byteLength" | "isBuffer"> = Buffer
/** @throws {never} */
export const sha256 = (data: string | Uint8Array): Uint8Array => createHash("sha256").update(data).digest()
export const uuid = () => randomUUID()
type Text = "hex" | "base64" | "base64url"
/** @throws {never} */
export const digest = (algorithm: "md5" | "sha1" | "sha256", value: string | Uint8Array, encoding: Text = "hex") => createHash(algorithm).update(value).digest(encoding)
/** @throws {never} */
export const randomText = (size: number, encoding: Text) => randomBytes(size).toString(encoding)
/** @throws {never} */
export const randomBelow = (max: number, min = 0) => randomInt(min, max)
/** @throws {never} */
export const decodeBase64 = (text: string, encoding: "base64" | "base64url"): Uint8Array => Buffer.from(text, encoding)
export const statusText = (status: number) => STATUS_CODES[status]
export const formData = (bytes: Uint8Array, contentType: string) => new Response(new Uint8Array(bytes), { headers: { "content-type": contentType } }).formData()
export async function postJson(url: string, body: string, headers: Readonly<Record<string, string>>, deadlineMs?: number) {
  try {
    const signal = deadlineMs === undefined ? undefined : AbortSignal.timeout(deadlineMs);
    const response = await fetch(url, { method: "POST", redirect: "manual", headers: { "content-type": "application/json", ...headers }, body, signal });
    return { status: response.status, text: await response.text(), headers: Object.fromEntries(response.headers) as Readonly<Record<string, string>>, error: undefined, timedOut: false };
  } catch (cause) {
    return { status: 0, text: "", headers: {} as Readonly<Record<string, string>>, error: cause instanceof Error ? cause.message : String(cause), timedOut: cause instanceof Error && cause.name === "TimeoutError" };
  }
}
