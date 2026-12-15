import { createHash, createHmac } from "node:crypto";

/** @throws {never} */
export const sha512 = (seed: string): Uint8Array => createHash("sha512").update(seed).digest();

/** @throws {never} */
export const hmacHex = (secret: string, payload: string) => createHmac("sha256", secret).update(payload).digest("hex");

/** @throws {never} */
export async function postCallback(url: string, body: string, headers: Readonly<Record<string, string>>): Promise<number> {
  try {
    const response = await fetch(url, {
      method: "POST",
      body,
      redirect: "manual",
      headers: { "content-type": "application/json; charset=utf-8", ...headers },
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    return response.status;
  } catch {
    return 0;
  }
}
