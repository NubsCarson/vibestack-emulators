/** @throws {never} */
export const isForm = (value: unknown): value is FormData => value instanceof FormData

const le32 = (value: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(value); return b }
const comments = (tags: string[]) => Buffer.concat([le32(4), Buffer.from("Lavf"), le32(tags.length), ...tags.flatMap(tag => [le32(Buffer.byteLength(tag)), Buffer.from(tag)])])

/** @throws {never} */
export function oggOpus(seconds: number, tags: string[]) {
  const page = (packet: Buffer, granule: bigint, sequence: number, flags: number) => {
    const head = Buffer.alloc(27)
    head.write("OggS", 0, "latin1")
    head[5] = flags
    head.writeBigInt64LE(granule, 6)
    head.writeUInt32LE(7, 14)
    head.writeUInt32LE(sequence, 18)
    head[26] = 1
    return Buffer.concat([head, Buffer.from([packet.length]), packet])
  }
  const opusHead = Buffer.alloc(19)
  opusHead.write("OpusHead", 0, "latin1")
  opusHead[8] = 1
  opusHead[9] = 1
  opusHead.writeUInt16LE(312, 10)
  opusHead.writeUInt32LE(48000, 12)
  return Buffer.concat([page(opusHead, 0n, 0, 2), page(Buffer.concat([Buffer.from("OpusTags"), comments(tags)]), 0n, 1, 0),
    page(Buffer.from([0xf8, 0xff, 0xfe]), BigInt(312 + Math.round(seconds * 48000)), 2, 4)])
}

/** @throws {never} */
export function flac(seconds: number, tags: string[]) {
  const info = Buffer.alloc(34)
  info.writeBigUInt64BE((16000n << 44n) | (15n << 36n) | BigInt(Math.round(seconds * 16000)), 10)
  const comment = comments(tags)
  return Buffer.concat([Buffer.from("fLaC"), Buffer.from([0, 0, 0, 34]), info, Buffer.from([0x84, 0, 0, comment.length]), comment])
}

/** @throws {never} */
export function id3v23Comment(text: string) {
  const body = Buffer.concat([Buffer.from([0]), Buffer.from("eng\0", "latin1"), Buffer.from(text, "latin1")])
  const frame = Buffer.concat([Buffer.from("COMM"), Buffer.alloc(4), Buffer.alloc(2), body])
  frame.writeUInt32BE(body.length, 4)
  return Buffer.concat([Buffer.from("ID3"), Buffer.from([3, 0, 0, 0, 0, 0, frame.length]), frame])
}

/** @throws {never} */
export function id3Txxx(description: string, value: string, utf16: boolean) {
  const encode = (text: string) => utf16 ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text + "\0", "utf16le")]) : Buffer.from(text + "\0", "latin1")
  const body = Buffer.concat([Buffer.from([utf16 ? 1 : 0]), encode(description), encode(value)])
  const size = (n: number) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f])
  const frame = Buffer.concat([Buffer.from("TXXX"), size(body.length), Buffer.alloc(2), body])
  return Buffer.concat([Buffer.from("ID3"), Buffer.from([4, 0, 0]), size(frame.length), frame])
}

/** @throws {never} */
export const truncatedContainers = () => [Buffer.from("664c61430000002201020300", "hex").subarray(0, 11), Buffer.from("OggS\0\x02", "latin1"),
  Buffer.from("ID3\x04\0\0\0\0\x01\x7fTXXX", "latin1"), Buffer.from("RIFF\x10\0\0\0WAVEfmt ", "latin1")]
