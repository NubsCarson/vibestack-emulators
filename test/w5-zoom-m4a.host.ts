type Box = { type: string, start: number, end: number }

const boxes = (data: Buffer, from: number, to: number) => {
  const found: Box[] = []
  for (let at = from; at + 8 <= to;) {
    const size = data.readUInt32BE(at)
    if (size < 8 || at + size > to) break
    found.push({ type: data.toString("latin1", at + 4, at + 8), start: at + 8, end: at + size })
    at += size
  }
  return found
}

const find = (data: Buffer, path: string[], from = 0, to = data.length): Box | undefined => {
  const [head, ...rest] = path
  const hit = boxes(data, from, to).find(b => b.type === head)
  return hit && rest.length ? find(data, rest, hit.start, hit.end) : hit
}

const table = (data: Buffer, box: Box | undefined, width: number, skip = 0) => {
  if (!box) return []
  const count = data.readUInt32BE(box.start + 4 + skip)
  return Array.from({ length: Math.min(count, 100_000) }, (_, i) =>
    Array.from({ length: width }, (_, j) => data.readUInt32BE(box.start + 8 + skip + (i * width + j) * 4)))
}

const descriptors = (data: Buffer, from: number, to: number) => {
  const found: { tag: number, body: Buffer }[] = []
  for (let at = from; at + 2 <= to;) {
    const tag = data[at] ?? 0
    let length = 0
    let cursor = at + 1
    for (let i = 0; i < 4; i += 1) {
      const byte = data[cursor] ?? 0
      cursor += 1
      length = (length << 7) | (byte & 0x7f)
      if (!(byte & 0x80)) break
    }
    found.push({ tag, body: data.subarray(cursor, cursor + length) })
    if (tag === 3) found.push(...descriptors(data, cursor + 3, cursor + length))
    else if (tag === 4) found.push(...descriptors(data, cursor + 13, cursor + length))
    at = cursor + length
  }
  return found
}

/** @throws {never} */
export function m4aLayout(bytes: Uint8Array) {
  const data = Buffer.from(bytes)
  const ftyp = find(data, ["ftyp"])
  const trak = ["moov", "trak", "mdia"]
  const stbl = [...trak, "minf", "stbl"]
  const mvhd = find(data, ["moov", "mvhd"])
  const mdhd = find(data, [...trak, "mdhd"])
  const hdlr = find(data, [...trak, "hdlr"])
  const stsd = find(data, [...stbl, "stsd"])
  const entry = stsd ? boxes(data, stsd.start + 8, stsd.end)[0] : undefined
  const esds = entry ? find(data, ["esds"], entry.start + 28, entry.end) : undefined
  const parts = esds ? descriptors(data, esds.start + 4, esds.end) : []
  const decoder = parts.find(d => d.tag === 4)?.body
  const mdat = find(data, ["mdat"])
  const lyrics = find(data, ["moov", "udta", "meta"])
  const lyric = lyrics ? find(data, ["ilst", "©lyr", "data"], lyrics.start + 4, lyrics.end) : undefined
  return {
    brands: ftyp ? [data.toString("latin1", ftyp.start, ftyp.start + 4), ...Array.from({ length: (ftyp.end - ftyp.start - 8) / 4 }, (_, i) => data.toString("latin1", ftyp.start + 8 + i * 4, ftyp.start + 12 + i * 4))] : [],
    order: boxes(data, 0, data.length).map(b => b.type),
    tracks: boxes(data, find(data, ["moov"])?.start ?? 0, find(data, ["moov"])?.end ?? 0).filter(b => b.type === "trak").length,
    movie: mvhd ? { timescale: data.readUInt32BE(mvhd.start + 12), duration: data.readUInt32BE(mvhd.start + 16) } : undefined,
    media: mdhd ? { timescale: data.readUInt32BE(mdhd.start + 12), duration: data.readUInt32BE(mdhd.start + 16) } : undefined,
    handler: hdlr ? data.toString("latin1", hdlr.start + 8, hdlr.start + 12) : undefined,
    entry: entry ? { type: entry.type, channels: data.readUInt16BE(entry.start + 16), rate: data.readUInt32BE(entry.start + 24) >>> 16 } : undefined,
    decoder: decoder ? { objectType: decoder[0], streamType: (decoder[1] ?? 0) >> 2 } : undefined,
    config: [...(parts.find(d => d.tag === 5)?.body ?? [])],
    sl: [...(parts.find(d => d.tag === 6)?.body ?? [])],
    stts: table(data, find(data, [...stbl, "stts"]), 2),
    stsc: table(data, find(data, [...stbl, "stsc"]), 3),
    stsz: (() => { const box = find(data, [...stbl, "stsz"]); return box ? { uniform: data.readUInt32BE(box.start + 4), sizes: table(data, box, 1, 4).map(([n]) => n ?? 0) } : undefined })(),
    stco: table(data, find(data, [...stbl, "stco"]), 1).map(([n]) => n ?? 0),
    mdat: mdat ? { start: mdat.start, length: mdat.end - mdat.start, head: [...data.subarray(mdat.start, mdat.start + 2)] } : undefined,
    lyrics: lyric ? data.toString("utf8", lyric.start + 8, lyric.end) : undefined,
  }
}
