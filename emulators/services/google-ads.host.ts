export const toBase64Url = (text: string): string => Buffer.from(text).toString("base64url")
export const fromBase64Url = (text: string): string => Buffer.from(text, "base64url").toString()
