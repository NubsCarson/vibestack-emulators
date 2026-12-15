import { createHash } from "node:crypto";

/** @throws {never} */
export function hasher(algorithm: "sha1" | "sha256") {
  const hash = createHash(algorithm);
  return { update: (data: string | Uint8Array) => void hash.update(data), hex: () => hash.digest("hex") };
}

/** @throws {never} */
export function hashChain(seed: string, count: number): Buffer {
  const parts: Buffer[] = [];
  for (let i = 0, last = Buffer.from(seed); i < count; i += 1) parts.push((last = createHash("sha256").update(last).digest()));
  return Buffer.concat(parts);
}
