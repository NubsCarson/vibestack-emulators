import { createHmac, timingSafeEqual } from "node:crypto";

export const hmacSha256 = (key: string, data: string) => createHmac("sha256", key).update(data).digest();
export const sameBytes = (a: Uint8Array, b: Uint8Array) => timingSafeEqual(a, b);

export function postJson(url: string, body: string, headers: Readonly<Record<string, string>>, done: (status: number) => void): void {
  void fetch(url, { method: "POST", redirect: "error", body, headers: { "content-type": "application/json", ...headers } })
    .then(async (response) => {
      done(response.status);
      await response.body?.cancel();
    }, () => { done(0); });
}
