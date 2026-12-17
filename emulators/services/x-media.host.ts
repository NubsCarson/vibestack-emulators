import { createHash } from "node:crypto"
import { ApiError } from "./api-error.host.ts"

export class XProblem extends ApiError {
  /** @throws {never} */
  constructor(status: number, body: object) {
    super(status, body)
  }
}

const view = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const latin1 = (bytes: Uint8Array, start: number, end: number) => view(bytes).toString("latin1", start, end)
const word = (bytes: Uint8Array) => bytes.length >= 4 ? view(bytes).readUInt32BE(0) : -1
const mp4 = (bytes: Uint8Array) => latin1(bytes, 4, 8) === "ftyp"
const jpeg = (bytes: Uint8Array) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
const sniffers: Record<string, (bytes: Uint8Array) => boolean> = {
  "image/jpeg": jpeg, "image/pjpeg": jpeg,
  "image/png": bytes => word(bytes) === 0x89504e47,
  "image/webp": bytes => latin1(bytes, 0, 4) === "RIFF" && latin1(bytes, 8, 12) === "WEBP",
  "image/bmp": bytes => latin1(bytes, 0, 2) === "BM",
  "image/tiff": bytes => ["II*\0", "MM\0*"].includes(latin1(bytes, 0, 4)),
  "image/gif": bytes => latin1(bytes, 0, 4) === "GIF8",
  "video/mp4": mp4, "video/quicktime": mp4,
  "video/webm": bytes => word(bytes) === 0x1a45dfa3, "video/mp2t": bytes => bytes[0] === 0x47,
}

/** @throws {never} */
export const xSniff = (mime: string, bytes: Uint8Array) => sniffers[mime]?.(bytes) ?? false

/** @throws {never} */
export function xDimensions(bytes: Uint8Array): { width?: number; height?: number } {
  const b = view(bytes)
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
  if (b.length >= 10 && b.toString("latin1", 0, 4) === "GIF8") return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) }
  for (let at = 2; jpeg(b) && at + 9 < b.length && b[at] === 0xff; at += 2 + b.readUInt16BE(at + 2)) {
    const marker = b[at + 1]
    if (marker >= 0xc0 && marker <= 0xc3) return { width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) }
  }
  return {}
}

/** @throws {never} */
export const xConcat = (parts: readonly Uint8Array[]): Uint8Array => Buffer.concat(parts)
/** @throws {never} */
export const xBase64Bytes = (text: string): Uint8Array => Buffer.from(text, "base64")
/** @throws {never} */
export const xBytesBase64 = (bytes: Uint8Array): string => view(bytes).toString("base64")
/** @throws {never} */
export const xSha256 = (text: string): string => createHash("sha256").update(text).digest("hex")
/** @throws {never} */
export const xToBase64Url = (text: string): string => Buffer.from(text, "latin1").toString("base64url")
/** @throws {never} */
export const xFromBase64Url = (text: string): string => Buffer.from(text, "base64url").toString("latin1")
/** @throws {never} */
export const xUtf8 = (bytes: Uint8Array): string => view(bytes).toString("utf8")

/** @throws {never} */
export function xMultipart(bytes: Uint8Array, type: string): Record<string, string | Uint8Array> | undefined {
  const boundary = /^multipart\/form-data\s*;.*?\bboundary=(?:"([^"]+)"|([^;\s]+))/i.exec(type)
  if (!boundary) return undefined
  const all = view(bytes)
  const open = Buffer.from("--" + (boundary[1] ?? boundary[2]))
  const close = Buffer.concat([Buffer.from("\r\n"), open])
  const fields: Record<string, string | Uint8Array> = {}
  for (let at = all.indexOf(open), start = at + open.length; at >= 0 && all.toString("latin1", start, start + 2) !== "--";
    start = at + close.length) {
    at = all.indexOf(close, start)
    const part = all.subarray(start, Math.max(start, at))
    const split = part.indexOf("\r\n\r\n")
    const head = part.toString("latin1", 0, Math.max(0, split))
    const name = /\bname="([^"]*)"/i.exec(head)?.[1]
    const body = part.subarray(split + 4)
    const kind = /^content-type:\s*([^\s;]+)/im.exec(head)?.[1]
    const binary = /\bfilename\*?=/i.test(head) || (kind !== undefined && !/^text\//i.test(kind)) ||
      (name === "media" && !/^[A-Za-z0-9+/=\s]*$/.test(body.toString("latin1")))
    if (at >= 0 && split >= 0 && name !== undefined) fields[name] = binary ? Buffer.from(body) : body.toString("utf8")
  }
  return fields
}

/** @throws {never} */
export const xCallSync = <A, B>(fn: (arg: A) => B, arg: A): B => fn(arg)

/** @throws {never} */
export const xBasicPair = (text: string): string[] => text.split(":").map(part => {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
})
