import { generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";

/** @throws {never} */
export const rsaKeyPair = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
/** @throws {never} */
export const pkcs8Pem = (key: KeyObject) => key.export({ type: "pkcs8", format: "pem" });
/** @throws {never} */
export const randomUint24 = () => randomBytes(3).readUIntBE(0, 3);
