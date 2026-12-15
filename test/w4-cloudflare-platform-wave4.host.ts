import { webcrypto } from "node:crypto"

export type Called = { status: number, headers: Headers, text: string, json: ReturnType<typeof JSON.parse> }

export async function call(url: string, init: { method?: string, headers?: Record<string, string>, body?: unknown } = {}): Promise<Called> {
  const response = await fetch(url, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"), redirect: "manual",
    headers: { ...(init.body !== undefined && !(init.body instanceof FormData) ? { "content-type": "application/json" } : {}), ...init.headers },
    body: init.body === undefined ? undefined : init.body instanceof FormData ? init.body : JSON.stringify(init.body),
  })
  const text = await response.text()
  return { status: response.status, headers: response.headers, text, json: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : undefined }
}

export async function webVerified(jwk: JsonWebKey, signature: Uint8Array, data: Uint8Array) {
  const key = await webcrypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"])
  return webcrypto.subtle.verify("RSASSA-PKCS1-v1_5", key, new Uint8Array(signature), new Uint8Array(data))
}
