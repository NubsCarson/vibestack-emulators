function reflected(data: Uint8Array | string, width: bigint, poly: bigint) {
  const mask = (1n << width) - 1n
  let crc = mask
  for (const byte of Buffer.from(data)) {
    crc ^= BigInt(byte)
    for (let bit = 0; bit < 8; bit++) crc = crc & 1n ? (crc >> 1n) ^ poly : crc >> 1n
  }
  const out = Buffer.alloc(Number(width / 8n))
  let value = crc ^ mask
  for (let at = out.length - 1; at >= 0; at--) {
    out[at] = Number(value & 0xffn)
    value >>= 8n
  }
  return out
}
/** @throws {never} */
export const crc32c = (data: Uint8Array | string) => reflected(data, 32n, 0x82f63b78n)
/** @throws {never} */
export const crc64nvme = (data: Uint8Array | string) => reflected(data, 64n, 0x9a6c9329ac4bc9b5n)
/** @throws {never} */
export const base64 = (data: Uint8Array) => Buffer.from(data).toString("base64")
/** @throws {never} */
export const hex = (data: Uint8Array) => Buffer.from(data).toString("hex")
/** @throws {never} */
export const byteLength = (text: string) => Buffer.byteLength(text)
