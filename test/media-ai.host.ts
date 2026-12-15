/** @throws {never} */
export const concat = (parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts))
export const uint32 = (data: Uint8Array, offset: number) => Buffer.from(data.buffer, data.byteOffset, data.byteLength).readUInt32BE(offset)
