import { createHash, createPrivateKey, createPublicKey, verify, type KeyObject } from "node:crypto";

/** @throws {never} */
export const sha512 = (seed: string): Buffer => createHash("sha512").update(seed).digest();

export function ed25519Keypair(seed: string): { secret: Buffer; publicKey: Buffer; privateKey: KeyObject } {
  const secret = createHash("sha256").update(seed).digest();
  const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), secret]), format: "der", type: "pkcs8" });
  return { secret, publicKey: Buffer.from(createPublicKey(privateKey).export({ format: "jwk" }).x ?? "", "base64url"), privateKey };
}

/** @throws {never} */
export function ed25519Verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(publicKey).toString("base64url") }, format: "jwk" });
    return verify(null, message, key, signature);
  } catch {
    return false;
  }
}

export function refuse(message: string): never {
  throw new Error(message);
}
