import { createHash, createHmac, randomBytes } from "node:crypto"

/** @throws {never} */
export function sdkForm(fields: Record<string, string | Uint8Array>) {
  const boundary = "--------------------------" + [...randomBytes(24)].map(byte => (byte % 10).toString(16)).join("")
  const parts = Object.entries(fields).flatMap(([name, value]) => [Buffer.from("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + name + "\"\r\n" +
    (typeof value === "string" ? "" : "Content-Type: application/octet-stream\r\n") + "\r\n"), Buffer.from(value), Buffer.from("\r\n")])
  return { body: new Uint8Array(Buffer.concat([...parts, Buffer.from("--" + boundary + "--\r\n")])), type: "multipart/form-data; boundary=" + boundary }
}

/** @throws {never} */
export function pkce() {
  const verifier = randomBytes(32).toString("base64url")
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") }
}

/** @throws {never} */
export const basic = (user: string, secret: string) => "Basic " + Buffer.from(user + ":" + secret).toString("base64")

const percent = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase())
/** @throws {never} */
export function oauth1(method: string, url: string) {
  const target = new URL(url)
  const fields: Record<string, string> = { oauth_consumer_key: "sim-x-api-key", oauth_token: "101-sim-x-access-token", oauth_nonce: randomBytes(8).toString("hex"),
    oauth_signature_method: "HMAC-SHA1", oauth_timestamp: String(Math.floor(Date.now() / 1000)), oauth_version: "1.0" }
  const params = [...Object.entries(fields), ...target.searchParams].map(([k, v]) => [percent(k), percent(v)]).sort(([a, x], [b, y]) => a.localeCompare(b) || x.localeCompare(y))
  const base = [method, percent(target.origin + target.pathname), percent(params.map(([k, v]) => k + "=" + v).join("&"))].join("&")
  fields.oauth_signature = createHmac("sha1", "sim-x-api-key-secret&sim-x-access-token-secret").update(base).digest("base64")
  return "OAuth " + Object.entries(fields).map(([k, v]) => percent(k) + '="' + percent(v) + '"').join(", ")
}

/** @throws {never} */
export const isForm = (value: unknown): value is FormData => value instanceof FormData
