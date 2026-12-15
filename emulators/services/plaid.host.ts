import { Buffer } from "node:buffer";

/** @throws {never} */
export const encodeBase64Url = (text: string): string => Buffer.from(text).toString("base64url");
/** @throws {never} */
export const decodeBase64Url = (text: string): string => Buffer.from(text, "base64url").toString("utf8");
