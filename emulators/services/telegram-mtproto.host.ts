import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { big, bytesOf, DH_PRIME, modPow, sha256, xor } from "./mtproto.host.ts";

/** @throws {never} */
export const hashOf = (seed: string) => String(createHash("sha256").update(seed).digest().readBigInt64LE(0));
/** @throws {never} */
export const digestHex = (text: string, size: number) => sha256(Buffer.from(text)).subarray(0, size).toString("hex");
/** @throws {never} */
export const long = (value: string | number) => BigInt(value);
/** @throws {never} */
export const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
/** @throws {never} */
export const fromHex = (hex: string): Uint8Array => Buffer.from(hex, "hex");
/** @throws {never} */
export const utf8 = (text: string): Buffer => Buffer.from(text, "utf8");
/** @throws {never} */
export const fromUtf8 = (bytes: Uint8Array) => Buffer.from(bytes).toString("utf8");
/** @throws {never} */
export const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
/** @throws {never} */
export const fromBase64 = (text: string): Uint8Array => Buffer.from(text, "base64");
/** @throws {never} */
export const fromBase64Url = (text: string): Uint8Array => Buffer.from(text, "base64url");
/** @throws {never} */
export const sameBytes = (a: unknown, b: Uint8Array) => a instanceof Uint8Array && Buffer.from(a).equals(b);
/** @throws {never} */
export const isBytes = (value: unknown): value is Uint8Array => value instanceof Uint8Array;
/** @throws {never} */
export const random = (size: number): Uint8Array => randomBytes(size);
/** @throws {never} */
export const randomHex = (size: number) => randomBytes(size).toString("hex");
/** @throws {never} */
export const md5Hex = (bytes: Uint8Array) => createHash("md5").update(bytes).digest("hex");
/** @throws {never} */
export const randomLong = () => randomBytes(8).readBigInt64LE(0);

/** @throws {never} */
export function webAppData(token: string, fields: Readonly<Record<string, string>>, query = true) {
  const queryId = randomBytes(8);
  const data = new URLSearchParams({ ...(query ? { query_id: queryId.toString("base64url") } : {}), ...fields });
  const check = [...data].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
  data.set("hash", createHmac("sha256", createHmac("sha256", "WebAppData").update(token).digest()).update(check).digest("hex"));
  return { queryId: queryId.readBigInt64LE(0), data };
}

/** @throws {never} */
export const passwordAlgo = (salt1: string, salt2: string) => ({ _: "passwordKdfAlgoSHA256SHA256PBKDF2HMACSHA512iter100000SHA256ModPow", salt1: Buffer.from(salt1, "hex"), salt2: Buffer.from(salt2, "hex"), g: 3, p: bytesOf(DH_PRIME) });

const verifiers = new Map<string, bigint>();
function verifier(password: string, salt1: string, salt2: string): bigint {
  const id = [password, salt1, salt2].join(":");
  const cached = verifiers.get(id);
  if (cached !== undefined) return cached;
  const [s1, s2] = [Buffer.from(salt1, "hex"), Buffer.from(salt2, "hex")];
  const sh = (data: Buffer, salt: Buffer) => sha256(salt, data, salt);
  const x = big(sh(pbkdf2Sync(sh(sh(Buffer.from(password), s1), s2), s1, 100000, 64, "sha512"), s2));
  const v = modPow(3n, x, DH_PRIME);
  verifiers.set(id, v);
  return v;
}

/** @throws {never} */
export function srpChallenge(password: string, salt1: string, salt2: string) {
  const b = big(randomBytes(256)), k = big(sha256(bytesOf(DH_PRIME), bytesOf(3n, 256)));
  const B = (k * verifier(password, salt1, salt2) + modPow(3n, b, DH_PRIME)) % DH_PRIME;
  return { b, B, srp_B: bytesOf(B, 256) };
}

/** @throws {never} */
export function srpCheck(password: string, salt1: string, salt2: string, srp: { readonly b: bigint; readonly B: bigint }, inputA: Uint8Array, m1: Uint8Array): "SRP_A_INVALID" | "PASSWORD_HASH_INVALID" | undefined {
  const A = big(Buffer.from(inputA)), v = verifier(password, salt1, salt2), [s1, s2] = [Buffer.from(salt1, "hex"), Buffer.from(salt2, "hex")];
  if (A <= 1n || A >= DH_PRIME - 1n) return "SRP_A_INVALID";
  const [pA, pB] = [bytesOf(A, 256), bytesOf(srp.B, 256)];
  const S = modPow(A * modPow(v, big(sha256(pA, pB)), DH_PRIME) % DH_PRIME, srp.b, DH_PRIME);
  const expected = sha256(xor(sha256(bytesOf(DH_PRIME)), sha256(bytesOf(3n, 256))), sha256(s1), sha256(s2), pA, pB, sha256(bytesOf(S, 256)));
  return expected.equals(m1) ? undefined : "PASSWORD_HASH_INVALID";
}

const DH_SAFETY = 2n ** 1984n;
/** @throws {never} */
export const dhPrimeBytes = () => bytesOf(DH_PRIME);
/** @throws {never} */
export const dhValueValid = (value: unknown) => value instanceof Uint8Array && value.length > 0 && value.length <= 256 && ((x) => x > DH_SAFETY && x < DH_PRIME - DH_SAFETY)(big(Buffer.from(value)));
