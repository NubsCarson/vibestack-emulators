import { createHash, createHmac, randomBytes } from "node:crypto"

export const encode = (data: string | Uint8Array, encoding: BufferEncoding) => Buffer.from(data).toString(encoding)
export const decode = (text: string, encoding: BufferEncoding) => Buffer.from(text, encoding).toString("utf8")
export const utf8 = (text: string): Uint8Array => Buffer.from(text)
export const byteLength = (text: string) => Buffer.byteLength(text)
export const randomText = (size: number, encoding: BufferEncoding) => randomBytes(size).toString(encoding)
export const sha256Text = (data: string, encoding: BufferEncoding) => createHash("sha256").update(data).digest(encoding)
export const decodeComponent = (text: string) => decodeURIComponent(text)
export const hmacSha256 = (key: string, data: string) => createHmac("sha256", Buffer.from(key, "base64")).update(data).digest("base64")

export async function postStatus(url: string, body: string, headers: Readonly<Record<string, string>>): Promise<number> {
  try {
    const response = await fetch(url, { method: "POST", redirect: "manual", body, headers: { "content-type": "application/json", ...headers } })
    await response.body?.cancel()
    return response.status
  } catch {
    return 0
  }
}
