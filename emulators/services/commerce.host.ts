import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** @throws {never} */
export const hexHash = (algorithm: string, data: string) => createHash(algorithm).update(data).digest("hex");
/** @throws {never} */
export const hmac = (algorithm: string, key: string | Buffer, data: string, encoding: "hex" | "base64" = "hex") =>
  createHmac(algorithm, key).update(data).digest(encoding);
/** @throws {never} */
export const sameText = (given: string, expected: string) => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};
/** @throws {never} */
export const decodeBase64Text = (text: string) => Buffer.from(text, "base64").toString("utf8");
/** @throws {never} */
export const postWebhook = (url: string, headers: Readonly<Record<string, string>>, payload: string): Promise<number> =>
  fetch(url, { method: "POST", redirect: "error", headers: { "content-type": "application/json", "user-agent": "vibestack-emulator-webhooks", ...headers }, body: payload })
    .then(async (response) => {
      await response.body?.cancel();
      return response.status;
    }, () => 0);
