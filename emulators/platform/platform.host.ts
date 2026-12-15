import { type KeyObject, createHash, createSign, randomInt, randomUUID, verify } from "node:crypto";

export type Alphabet = "base64" | "base64url";

export const respond = (body: BodyInit | Uint8Array | null, init?: ResponseInit): Response => new Response(body instanceof Uint8Array ? Buffer.from(body) : body, init);
export const respondJson = (body: unknown, init?: ResponseInit): Response => Response.json(body, init);
export const request = (input: string | URL | Request, init?: RequestInit): Request => new Request(input, init);
export const headers = (init: Iterable<[string, string]>): Headers => new Headers([...init]);
export const encodeBase64 = (bytes: Uint8Array | string, alphabet: Alphabet): string => Buffer.from(bytes).toString(alphabet);
export const decodeBase64 = (text: string, alphabet: Alphabet): Uint8Array => Buffer.from(text, alphabet);
export const sha256 = (data: Uint8Array | string): Uint8Array => createHash("sha256").update(data).digest();
export const sha256Hex = (data: Uint8Array | string): string => createHash("sha256").update(data).digest("hex");
export const uuid = (): string => randomUUID();
export const randomBelow = (max: number): number => randomInt(max);
export const signRs256 = (data: string, privateKeyPem: string): string => createSign("RSA-SHA256").update(data).sign(privateKeyPem, "base64url");
export const verifyRs256 = (data: string, publicKey: KeyObject, signature: Uint8Array): boolean => verify("sha256", Buffer.from(data), publicKey, signature);
export function held(signal: AbortSignal, holdMs: number): Promise<void> {
  const until = AbortSignal.any([signal, AbortSignal.timeout(holdMs)]);
  return new Promise((resolve) => {
    if (until.aborted) resolve();
    else until.addEventListener("abort", () => resolve(), { once: true });
  });
}
