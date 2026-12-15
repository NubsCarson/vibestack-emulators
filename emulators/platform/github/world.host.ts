import { type KeyObject, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from "node:crypto";
import { crc32 } from "node:zlib";

export const sha1Hex = (...parts: ReadonlyArray<string | Uint8Array>): string => parts.reduce((hash, part) => hash.update(part), createHash("sha1")).digest("hex");
export const checksum = (bytes: Uint8Array): number => crc32(bytes);
export const randomHex = (size: number): string => randomBytes(size).toString("hex");
export const generatePrivateKeyPem = (): string => generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();
export const publicKeyOf = (privateKeyPem: string): KeyObject => createPublicKey(createPrivateKey(privateKeyPem));
export function refuse(message: string): never { throw new Error(message); }
