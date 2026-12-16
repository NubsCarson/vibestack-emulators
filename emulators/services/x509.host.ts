import { randomBytes, sign, type KeyObject } from "node:crypto"

/** @throws {never} */
export const spki = (key: KeyObject): Uint8Array => new Uint8Array(key.export({ type: "spki", format: "der" }))
/** @throws {never} */
export const signSha256 = (data: Uint8Array, signer: KeyObject): Uint8Array => new Uint8Array(sign("sha256", data, signer))
/** @throws {never} */
export const randomSerial = (): Uint8Array => new Uint8Array(randomBytes(16))
