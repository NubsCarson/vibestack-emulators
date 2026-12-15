/** @throws {never} */
export const decodeBase64 = (text: string) => Buffer.from(text, "base64").toString("utf8")
