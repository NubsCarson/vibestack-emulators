export const toBase64Url = (text: string): string => Buffer.from(text).toString("base64url")
