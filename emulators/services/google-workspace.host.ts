import { createHash } from "node:crypto"

export const bytesOf = (text: string, encoding?: "base64" | "base64url" | "hex"): Buffer => Buffer.from(text, encoding)
export const concatBytes = (list: readonly Uint8Array[]): Buffer => Buffer.concat(list)
export const hash = (algorithm: "md5" | "sha1" | "sha256", data: string | Uint8Array, encoding: "hex" | "base64url"): string =>
  createHash(algorithm).update(data).digest(encoding)
export const hexToDecimal = (hex: string): string => BigInt(`0x${hex}`).toString()
