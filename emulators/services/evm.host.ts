import { createECDH } from "node:crypto";

export function secp256k1PublicKey(privateKeyHex: string): Buffer {
  const ecdh = createECDH("secp256k1");
  ecdh.setPrivateKey(Buffer.from(privateKeyHex.replace(/^0x/, ""), "hex"));
  return ecdh.getPublicKey().subarray(1);
}
