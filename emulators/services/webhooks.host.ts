import { createHash } from "node:crypto";
import type { Delivered } from "./webhooks.vibe";

/** @throws {never} */
export const sha256Hex = (seed: string) => createHash("sha256").update(seed).digest("hex");

const responseLimit = 64 * 1024;

async function bounded(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader && size < responseLimit) {
    const next = await reader.read();
    if (next.done) break;
    chunks.push(next.value);
    size += next.value.byteLength;
  }
  await reader?.cancel();
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, responseLimit));
}

/** @throws {never} */
export async function deliver(event: string, url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<Delivered> {
  try {
    const response = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(15000) });
    return { event, url, status: response.status, text: await bounded(response) };
  } catch (cause) {
    return { event, url, status: null, error: cause instanceof Error ? cause.name : "Error", text: "" };
  }
}
