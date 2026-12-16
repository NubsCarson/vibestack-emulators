import { createHash, randomBytes } from "node:crypto";
import { crc32 } from "node:zlib";

/** @throws {never} */
export const bytesOf = (body?: Uint8Array | string) => body === undefined ? Buffer.alloc(0) : Buffer.from(body);
/** @throws {never} */
export const concatBytes = (chunks: readonly Buffer[]) => Buffer.concat(chunks);
/** @throws {never} */
export const randomText = (size: number, encoding: "hex" | "base64" | "base64url") => randomBytes(size).toString(encoding);
/** @throws {never} */
export const md5 = (data: Buffer) => createHash("md5").update(data).digest();
/** @throws {never} */
export const digestBase64 = (algorithm: "sha1" | "sha256", data: Buffer) => createHash(algorithm).update(data).digest("base64");
/** @throws {never} */
export const crc32Base64 = (data: Buffer) => { const b = Buffer.alloc(4); b.writeUInt32BE(crc32(data)); return b.toString("base64"); };
/** @throws {never} */
export const base64Bytes = (text: string) => Buffer.from(text, "base64");
/** @throws {never} */
export const base64urlText = (text: string) => Buffer.from(text, "base64url").toString("utf8");
/** @throws {never} */
export const textBase64url = (text: string) => Buffer.from(text).toString("base64url");
export const decodeComponent = (value: string) => decodeURIComponent(value);
/** @throws {never} */
export const compareUtf8 = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));
/** @throws {never} */
export const codePoint = (point: number) => String.fromCodePoint(point);
