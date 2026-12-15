import { Buffer } from "node:buffer";

/** @throws {never} */
export const decodeBase64 = (text: string): string => Buffer.from(text, "base64").toString("utf8");
