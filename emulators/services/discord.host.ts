import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import * as emulate from "vibestack/emulate";

const signingKey = createPrivateKey({
  key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), createHash("sha256").update("sim-discord-interactions-signing-key").digest()]),
  format: "der",
  type: "pkcs8",
});
export const DISCORD_VERIFY_KEY = createPublicKey(signingKey).export({ format: "der", type: "spki" }).subarray(-32).toString("hex");

export const BOT_PERMISSIONS = [0, 1, 2, 4, 6, 10, 11, 13, 14, 15, 16, 28, 34, 35, 36, 38, 40].reduce((all, bit) => all | (1n << BigInt(bit)), 0n);

/** @throws {never} */
export const signHex = (text: string) => sign(null, Buffer.from(text), signingKey).toString("hex");
/** @throws {never} */
export const isFile = (value: unknown): value is File => value instanceof File;
/** @throws {never} */
export const fileBase64 = async (file: File) => Buffer.from(await file.arrayBuffer()).toString("base64");
/** @throws {never} */
export const asNumber = (value: unknown) => emulate.asNumber(value);
/** @throws {never} */
export const asRecord = (value: unknown) => emulate.asRecord(value);
/** @throws {never} */
export const asString = (value: unknown) => emulate.asString(value);
