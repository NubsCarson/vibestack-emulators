import { timingSafeEqual } from "node:crypto"

export const toBase64Url = (text: string): string => Buffer.from(text).toString("base64url")
export const fromBase64Url = (text: string): string => Buffer.from(text, "base64url").toString()
export function sameSignature(expected: string, given: string): boolean {
  const a = Buffer.from(expected)
  const b = Buffer.from(given)
  return a.length === b.length && timingSafeEqual(a, b)
}
