import { randomBytes } from "node:crypto"

export const decodeBase64Text = (text: string) => Buffer.from(text, "base64").toString("utf8")
export const randomBase64Url = (size: number) => randomBytes(size).toString("base64url")
