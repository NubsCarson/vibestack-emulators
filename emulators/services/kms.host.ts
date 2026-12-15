import { constants, createCipheriv, createDecipheriv, createHash, generateKeyPairSync, privateDecrypt, privateEncrypt, publicDecrypt, publicEncrypt, randomBytes, randomUUID, sign, verify, type KeyObject } from "node:crypto";
import * as emulate from "vibestack/emulate";
import { safeEqual } from "./infra.host.ts";

const DIGEST_INFO: Readonly<Record<string, string>> = {
  sha256: "3031300d060960864801650304020105000420", sha384: "3041300d060960864801650304020205000430", sha512: "3051300d060960864801650304020305000440",
};
const pssOptions = (pss: boolean) => pss ? { padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST } : {};
const oaepOptions = (hash: string) => ({ padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: hash });

/** @throws {never} */
export const uuid = () => randomUUID();
/** @throws {never} */
export const randomBuffer = (size: number) => randomBytes(size);
/** @throws {never} */
export const fromBase64 = (text: string) => Buffer.from(text, "base64");
/** @throws {never} */
export const digestLength = (hash: string) => createHash(hash).digest().length;
/** @throws {never} */
export const bytesToBigInt = (bytes: Buffer) => BigInt("0x" + (bytes.toString("hex") || "0"));
/** @throws {never} */
export const digestInt = (n: bigint, digest: Buffer) => bytesToBigInt(digest) >> BigInt(Math.max(0, digest.length * 8 - n.toString(2).length));
/** @throws {never} */
export const asString = (value: unknown) => emulate.asString(value);
/** @throws {never} */
export const asNumber = (value: unknown) => emulate.asNumber(value);

export function keyPair(shape: { bits?: number; curve?: string }) {
  return shape.bits ? generateKeyPairSync("rsa", { modulusLength: shape.bits }) : shape.curve ? generateKeyPairSync("ec", { namedCurve: shape.curve }) : undefined;
}

export const spkiBase64 = (publicKey: KeyObject) => publicKey.export({ type: "spki", format: "der" }).toString("base64");

export function seal(secret: Buffer | undefined, id: string, plaintext: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret ?? Buffer.alloc(32), iv).setAAD(Buffer.from(aad));
  const sealed = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), Buffer.from(id), iv, cipher.getAuthTag(), sealed]).toString("base64");
}

export function unseal(secret: Buffer | undefined, ciphertext: Buffer, aad: string): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", secret ?? Buffer.alloc(32), ciphertext.subarray(37, 49)).setAAD(Buffer.from(aad));
  decipher.setAuthTag(ciphertext.subarray(49, 65));
  return Buffer.concat([decipher.update(ciphertext.subarray(65)), decipher.final()]);
}

export const oaepEncrypt = (key: KeyObject, hash: string, plaintext: Buffer) => publicEncrypt({ key, ...oaepOptions(hash) }, plaintext).toString("base64");
export const oaepDecrypt = (key: KeyObject, hash: string, ciphertext: Buffer) => privateDecrypt({ key, ...oaepOptions(hash) }, ciphertext).toString("base64");
export const signMessage = (hash: string, message: Buffer, key: KeyObject, pss: boolean) => sign(hash, message, { key, ...pssOptions(pss) });
export const verifyMessage = (hash: string, message: Buffer, key: KeyObject, pss: boolean, signature: Buffer) => verify(hash, message, { key, ...pssOptions(pss) }, signature);

const derInt = (value: bigint) => {
  const bytes = Buffer.from(value.toString(16).padStart(Math.ceil(value.toString(16).length / 2) * 2, "0"), "hex");
  return (bytes[0] ?? 0) & 0x80 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes;
};
const tlv = (tag: number, body: Buffer) => Buffer.concat([Buffer.from(body.length < 128 ? [tag, body.length] : [tag, 0x81, body.length]), body]);

/** @throws {never} */
export const derSignature = (r: bigint, s: bigint) => tlv(0x30, Buffer.concat([tlv(2, derInt(r)), tlv(2, derInt(s))]));

/** @throws {never} */
export function derIntegers(signature: Buffer): bigint[] {
  let at = signature[1] === 0x81 ? 3 : 2;
  const values: bigint[] = [];
  while (signature[0] === 0x30 && values.length < 2 && signature[at] === 2) {
    const length = signature[at + 1] ?? 0;
    values.push(bytesToBigInt(signature.subarray(at + 2, at + 2 + length)));
    at += 2 + length;
  }
  return values.length === 2 && at === signature.length ? values : [];
}

const mgf1 = (seed: Buffer, length: number, hash: string) =>
  Buffer.concat(Array.from({ length: Math.ceil(length / createHash(hash).digest().length) }, (_, i) => createHash(hash).update(seed).update(Buffer.from([i >>> 24, (i >>> 16) & 255, (i >>> 8) & 255, i & 255])).digest())).subarray(0, length);
const pssEncode = (digest: Buffer, hash: string, bits: number, salt: Buffer) => {
  const length = Math.ceil(bits / 8);
  const h = createHash(hash).update(Buffer.alloc(8)).update(digest).update(salt).digest();
  const mask = mgf1(h, length - h.length - 1, hash);
  const db = Buffer.concat([Buffer.alloc(length - salt.length - h.length - 2), Buffer.from([1]), salt]).map((byte, i) => byte ^ (mask[i] ?? 0));
  db[0] = (db[0] ?? 0) & (0xff >> (8 * length - (bits - 1)));
  return Buffer.concat([db, h, Buffer.from([0xbc])]);
};

export function rsaSignDigest(privateKey: KeyObject, hash: string, message: Buffer, pss: boolean): Buffer {
  if (!pss) return privateEncrypt({ key: privateKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.concat([Buffer.from(DIGEST_INFO[hash] ?? "", "hex"), message]));
  const bits = privateKey.asymmetricKeyDetails?.modulusLength ?? 0;
  return privateEncrypt({ key: privateKey, padding: constants.RSA_NO_PADDING }, pssEncode(message, hash, bits, randomBytes(message.length)));
}

export function rsaVerifyDigest(publicKey: KeyObject, hash: string, message: Buffer, pss: boolean, signature: Buffer): boolean {
  if (!pss) return safeEqual(publicDecrypt({ key: publicKey, padding: constants.RSA_PKCS1_PADDING }, signature), Buffer.concat([Buffer.from(DIGEST_INFO[hash] ?? "", "hex"), message]));
  const bits = publicKey.asymmetricKeyDetails?.modulusLength ?? 0;
  const em = publicDecrypt({ key: publicKey, padding: constants.RSA_NO_PADDING }, signature).subarray(-Math.ceil(bits / 8));
  const h = em.subarray(-message.length - 1, -1);
  const mask = mgf1(h, em.length - message.length - 1, hash);
  const salt = Buffer.from(em.subarray(0, -message.length - 1).map((byte, i) => byte ^ (mask[i] ?? 0))).subarray(-message.length);
  return safeEqual(pssEncode(message, hash, bits, salt), em);
}
