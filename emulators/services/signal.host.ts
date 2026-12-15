export const utf8Bytes = (text: string): Uint8Array => Buffer.from(text)
export const utf8Length = (text: string) => Buffer.byteLength(text)
