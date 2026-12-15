import { createHmac } from "node:crypto"

export const hmacSha1Base64 = (key: string, data: string) => createHmac("sha1", key).update(data, "utf8").digest("base64")
export const decodeBase64Utf8 = (text: string) => Buffer.from(text, "base64").toString("utf8")
