import { createHash } from "node:crypto";

export const Bytes: Pick<typeof Buffer, "alloc" | "from" | "concat" | "byteLength"> = Buffer;
export const sha256Hex = (seed: string | Uint8Array) => createHash("sha256").update(seed).digest("hex");
export const md5 = (data: Uint8Array) => createHash("md5").update(data).digest();
export const isFile = (value: unknown): value is File => value instanceof File;
export const isBlob = (value: unknown): value is Blob => value instanceof Blob;
export const bigint = (value: number) => BigInt(value);
/** @throws {never} */
export const utf16 = (bytes: Uint8Array, bigEndian: boolean) => new TextDecoder(bigEndian ? "utf-16be" : "utf-16le").decode(bytes);
