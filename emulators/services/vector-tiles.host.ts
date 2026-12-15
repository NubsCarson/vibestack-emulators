export const utf8 = (value: string): Buffer => Buffer.from(value, "utf8")
export const toBuffer = (bytes: readonly number[]): Buffer => Buffer.from(bytes)
export const decodeComponent = (text: string) => decodeURIComponent(text)
