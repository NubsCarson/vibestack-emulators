import { createHash } from "node:crypto"
import * as emulate from "vibestack/emulate"

/** @throws {never} */
export const utf8Length = (text: string) => Buffer.byteLength(text)
/** @throws {never} */
export const fromBase64 = (text: string): Uint8Array => Buffer.from(text, "base64")
/** @throws {never} */
export const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64")
/** @throws {never} */
export const sha512Base64Url = (text: string) => createHash("sha512").update(text).digest("base64url")
/** @throws {never} */
export const sha256Uint64 = (text: string) => createHash("sha256").update(text).digest().readBigUInt64BE()
/** @throws {never} */
export const isFile = (value: unknown): value is File => value instanceof File
/** @throws {never} */
export const fileBytes = async (file: File): Promise<Uint8Array> => Buffer.from(await file.arrayBuffer())
/** @throws {never} */
export const asRecord = (value: unknown) => emulate.asRecord(value)
/** @throws {never} */
export const asString = (value: unknown) => emulate.asString(value)
/** @throws {never} */
export const asNumber = (value: unknown) => emulate.asNumber(value)

export function imageSize(data: Uint8Array): [number, number] | undefined {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
  if (bytes.subarray(0, 4).toString("latin1") === "GIF8") return [bytes.readUInt16LE(6), bytes.readUInt16LE(8)]
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined
  for (let at = 2; at + 9 < bytes.length;) {
    if (bytes[at] !== 0xff) return undefined
    const marker = bytes[at + 1] ?? 0
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)]
    at += 2 + bytes.readUInt16BE(at + 2)
  }
  return undefined
}
