import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";

export { isIPv4, isIPv6 } from "node:net";

export const randomHex = (size: number) => randomBytes(size).toString("hex");
export const uuid = () => randomUUID();
export const md5Hex = (body: Uint8Array) => createHash("md5").update(body).digest("hex");
export const compareUtf8 = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));
export const utf8Length = (text: string) => Buffer.byteLength(text);

export function accessKeys() {
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { publicKey: keys.publicKey, jwk: keys.publicKey.export({ format: "jwk" }), sign: (input: string) => sign("sha256", Buffer.from(input), keys.privateKey) };
}
