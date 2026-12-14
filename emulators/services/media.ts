import { createHash } from "node:crypto";
import { createPngFixture, extractWavTranscriptTag } from "vibestack/emulate";
import { mp3, synthesize, wav, type Format, type Word } from "./cartesia.ts";

export type Rgb = readonly [number, number, number];

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;
const u32 = (value: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(value >>> 0); return b; };
const u16 = (value: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(value & 0xffff); return b; };
const le32 = (value: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(value >>> 0); return b; };

export const digest = (seed: string | Buffer) => createHash("sha256").update(seed).digest("hex");
export const colorOf = (seed: string): Rgb => {
  const hash = createHash("sha256").update(seed).digest();
  return [64 + (hash[0] ?? 0) % 160, 64 + (hash[1] ?? 0) % 160, 64 + (hash[2] ?? 0) % 160];
};

export const hex = ([r, g, b]: Rgb) => [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string): Rgb => [Number.parseInt(h.slice(0, 2), 16), Number.parseInt(h.slice(2, 4), 16), Number.parseInt(h.slice(4, 6), 16)];

export function characterTimeline(text: string, perCharacter = 0.06) {
  const starts = [...text].map((_, i) => round(i * perCharacter));
  const ends = starts.map((start) => round(start + perCharacter));
  const words: Word[] = [];
  for (const match of text.matchAll(/\S+/g)) {
    const from = [...text.slice(0, match.index)].length;
    const length = [...match[0]].length;
    words.push({ word: match[0], start: starts[from] ?? 0, end: ends[from + length - 1] ?? 0 });
  }
  return { characters: [...text], starts, ends, words, seconds: round([...text].length * perCharacter) };
}

const syncsafe = (n: number) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);

function id3(transcript: string): Buffer {
  const body = Buffer.concat([Buffer.from([3]), Buffer.from("eng\0", "latin1"), Buffer.from(transcript)]);
  const frame = Buffer.concat([Buffer.from("USLT"), syncsafe(body.length), Buffer.alloc(2), body]);
  return Buffer.concat([Buffer.from("ID3"), Buffer.from([4, 0, 0]), syncsafe(frame.length), frame]);
}

function oggCrc(data: Buffer) {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte << 24;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
  }
  return crc >>> 0;
}

function ogg(packets: readonly Buffer[], granules: readonly number[], serial: number): Buffer {
  return Buffer.concat(packets.map((packet, i) => {
    const lacing = [...Array<number>(Math.floor(packet.length / 255)).fill(255), packet.length % 255];
    const head = Buffer.alloc(27);
    head.write("OggS", 0, "latin1");
    head[5] = (i === 0 ? 2 : 0) | (i === packets.length - 1 ? 4 : 0);
    head.writeBigInt64LE(BigInt(granules[i] ?? 0), 6);
    head.writeUInt32LE(serial, 14);
    head.writeUInt32LE(i, 18);
    head[26] = lacing.length;
    const page = Buffer.concat([head, Buffer.from(lacing), packet]);
    page.writeUInt32LE(oggCrc(page), 22);
    return page;
  }));
}

const vorbisComment = (transcript: string) => {
  const vendor = Buffer.from("vibestack-emulators");
  const comment = Buffer.from(`LYRICS=${transcript}`);
  return Buffer.concat([le32(vendor.length), vendor, le32(1), le32(comment.length), comment]);
};

function opus(seconds: number, transcript: string, sampleRate: number): Buffer {
  const head = Buffer.alloc(19);
  head.write("OpusHead", "latin1");
  head[8] = 1;
  head[9] = 1;
  head.writeUInt16LE(312, 10);
  head.writeUInt32LE(sampleRate, 12);
  const frames = Math.max(1, Math.ceil(seconds / 0.02));
  const audio = Array.from({ length: frames }, () => Buffer.from([0xf8, 0xff, 0xfe]));
  return ogg([head, Buffer.concat([Buffer.from("OpusTags"), vorbisComment(transcript)]), ...audio],
    [0, 0, ...audio.map((_, i) => 312 + (i + 1) * 960)], Number.parseInt(digest(transcript).slice(0, 8), 16));
}

function crc8(data: Buffer) {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
  }
  return crc;
}

function crc16(data: Buffer) {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x8005) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

const utf8Number = (n: number) => n < 0x80 ? [n] : n < 0x800 ? [0xc0 | (n >> 6), 0x80 | (n & 63)]
  : [0xe0 | (n >> 12), 0x80 | ((n >> 6) & 63), 0x80 | (n & 63)];

function flac(seconds: number, transcript: string, sampleRate: number): Buffer {
  const total = Math.max(1, Math.round(seconds * sampleRate));
  const info = Buffer.alloc(34);
  info.writeUInt16BE(4096, 0);
  info.writeUInt16BE(4096, 2);
  info.writeBigUInt64BE((BigInt(sampleRate) << 44n) | (15n << 36n) | BigInt(total), 10);
  createHash("md5").update(Buffer.alloc(total * 2)).digest().copy(info, 18);
  const block = (type: number, last: boolean, data: Buffer) =>
    Buffer.concat([Buffer.from([(last ? 0x80 : 0) | type, (data.length >> 16) & 0xff, (data.length >> 8) & 0xff, data.length & 0xff]), data]);
  const frames = Array.from({ length: Math.ceil(total / 4096) }, (_, n) => {
    const head = Buffer.from([0xff, 0xf8, 0x70, 0x08, ...utf8Number(n), ...u16(Math.min(4096, total - n * 4096) - 1)]);
    const frame = Buffer.concat([head, Buffer.from([crc8(head), 0, 0, 0])]);
    return Buffer.concat([frame, u16(crc16(frame))]);
  });
  return Buffer.concat([Buffer.from("fLaC"), block(0, false, info), block(4, true, vorbisComment(transcript)), ...frames]);
}

const aacRates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000];

function aac(seconds: number, transcript: string, sampleRate: number): Buffer {
  const index = Math.max(0, aacRates.indexOf(sampleRate));
  const frame = Buffer.from([0xff, 0xf1, (1 << 6) | (index << 2), 1 << 6, (11 >> 3) & 0xff, ((11 & 7) << 5) | 0x1f, 0xfc, 0, 0, 0, 7]);
  return Buffer.concat([id3(transcript), ...Array.from({ length: Math.max(1, Math.ceil((seconds * sampleRate) / 1024)) }, () => frame)]);
}

export const audioTypes: Readonly<Record<string, string>> = {
  mp3: "audio/mpeg", wav: "audio/wav", opus: "audio/ogg", aac: "audio/aac", flac: "audio/flac", pcm: "audio/pcm",
  ulaw: "audio/basic", alaw: "audio/basic",
};

export function speech(container: string, words: readonly Word[], transcript: string, sampleRate: number, bitRate = 128000): Buffer {
  const seconds = words.at(-1)?.end ?? 0;
  const format = (encoding: string): Format => ({ container, encoding, sampleRate, bitRate });
  if (container === "mp3") return Buffer.concat([id3(transcript), mp3(seconds, format("pcm_s16le"))]);
  if (container === "wav") return wav(synthesize(words, format("pcm_s16le")), format("pcm_s16le"), transcript);
  if (container === "opus") return opus(seconds, transcript, sampleRate);
  if (container === "flac") return flac(seconds, transcript, sampleRate);
  if (container === "aac") return aac(seconds, transcript, sampleRate);
  return synthesize(words, format(container === "ulaw" ? "pcm_mulaw" : container === "alaw" ? "pcm_alaw" : "pcm_s16le"));
}

function id3Transcript(audio: Buffer): [string | undefined, number] {
  if (audio.toString("latin1", 0, 3) !== "ID3" || audio.length < 10) return [undefined, 0];
  const size = 10 + ((audio[6] ?? 0) << 21 | (audio[7] ?? 0) << 14 | (audio[8] ?? 0) << 7 | (audio[9] ?? 0));
  for (let at = 10; at + 10 <= size;) {
    const length = ((audio[at + 4] ?? 0) << 21) | ((audio[at + 5] ?? 0) << 14) | ((audio[at + 6] ?? 0) << 7) | (audio[at + 7] ?? 0);
    if (audio.toString("latin1", at, at + 4) === "USLT") {
      const body = audio.subarray(at + 10, at + 10 + length);
      return [body.subarray(body.indexOf(0, 4) + 1).toString("utf8"), size];
    }
    at += 10 + length;
  }
  return [undefined, size];
}

function mp3Seconds(audio: Buffer, from: number) {
  const header = audio.readUInt32BE(from);
  if (header >>> 21 !== 0x7ff) return undefined;
  const mpeg1 = ((header >>> 19) & 3) === 3;
  const rates = mpeg1 ? [44100, 48000, 32000] : ((header >>> 19) & 3) === 2 ? [22050, 24000, 16000] : [11025, 12000, 8000];
  const kilobits = mpeg1 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
    : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const rate = rates[(header >>> 10) & 3] ?? 44100;
  const length = Math.floor(((mpeg1 ? 144 : 72) * (kilobits[(header >>> 12) & 15] ?? 128) * 1000) / rate);
  return length ? round((Math.floor((audio.length - from) / length) * (mpeg1 ? 1152 : 576)) / rate) : undefined;
}

export function inspectAudio(audio: Buffer): { readonly transcript?: string; readonly seconds?: number } {
  const lyric = audio.indexOf("LYRICS=");
  const comment = lyric >= 4 ? audio.subarray(lyric + 7, lyric + audio.readUInt32LE(lyric - 4)).toString("utf8") : undefined;
  if (audio.toString("latin1", 0, 4) === "RIFF") {
    let byteRate = 0;
    for (let at = 12; at + 8 <= audio.length;) {
      const size = audio.readUInt32LE(at + 4);
      if (audio.toString("latin1", at, at + 4) === "fmt " && at + 20 <= audio.length) byteRate = audio.readUInt32LE(at + 16);
      if (audio.toString("latin1", at, at + 4) === "data" && byteRate) {
        return { transcript: extractWavTranscriptTag(audio), seconds: round(Math.min(size, audio.length - at - 8) / byteRate) };
      }
      at += 8 + size + (size % 2);
    }
    return { transcript: extractWavTranscriptTag(audio) };
  }
  if (audio.toString("latin1", 0, 4) === "fLaC") {
    const packed = audio.readBigUInt64BE(18);
    return { transcript: comment, seconds: round(Number(packed & 0xfffffffffn) / Number(packed >> 44n)) };
  }
  if (audio.toString("latin1", 0, 4) === "OggS") {
    const last = audio.lastIndexOf("OggS");
    return { transcript: comment, seconds: round(Math.max(0, Number(audio.readBigInt64LE(last + 6)) - 312) / 48000) };
  }
  const [transcript, from] = id3Transcript(audio);
  if (from + 7 > audio.length) return { transcript };
  if (audio.readUInt16BE(from) >>> 4 === 0xfff && ((audio[from + 1] ?? 0) & 6) === 0) {
    const rate = aacRates[((audio[from + 2] ?? 0) >> 2) & 15] ?? 24000;
    const length = (((audio[from + 3] ?? 0) & 3) << 11) | ((audio[from + 4] ?? 0) << 3) | ((audio[from + 5] ?? 0) >> 5);
    return { transcript, ...(length ? { seconds: round((Math.floor((audio.length - from) / length) * 1024) / rate) } : {}) };
  }
  return { transcript, seconds: mp3Seconds(audio, from) };
}

class Bits {
  readonly bytes: number[] = [];
  private current = 0;
  private filled = 0;
  private readonly lsbFirst: boolean;
  constructor(lsbFirst = false) {
    this.lsbFirst = lsbFirst;
  }
  put(value: number, count: number) {
    for (let i = 0; i < count; i += 1) {
      const bit = this.lsbFirst ? (value >>> i) & 1 : (value >>> (count - 1 - i)) & 1;
      this.current |= this.lsbFirst ? bit << this.filled : bit << (7 - this.filled);
      this.filled += 1;
      if (this.filled === 8) this.flush();
    }
    return this;
  }
  ue(value: number) {
    const code = value + 1;
    const length = Math.floor(Math.log2(code));
    return this.put(0, length).put(code, length + 1);
  }
  se(value: number) {
    return this.ue(value > 0 ? 2 * value - 1 : -2 * value);
  }
  get aligned() {
    return this.filled === 0;
  }
  flush() {
    this.bytes.push(this.current);
    this.current = 0;
    this.filled = 0;
  }
  pad(ones = false) {
    while (this.filled) this.put(ones ? 1 : 0, 1);
    return this;
  }
  done() {
    return Buffer.from(this.pad().bytes);
  }
}

function nal(type: number, rbsp: Buffer) {
  const out = [0x60 | type];
  let zeros = 0;
  for (const byte of rbsp) {
    if (zeros >= 2 && byte <= 3) {
      out.push(3);
      zeros = 0;
    }
    out.push(byte);
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  return Buffer.from(out);
}

const box = (type: string, ...parts: readonly Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, "latin1"), body]);
};
const full = (type: string, version: number, flags: number, ...parts: readonly Buffer[]) => box(type, u32((version << 24) | flags), ...parts);
const matrix = Buffer.concat([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(u32));

export function videoSize(ratio: string): readonly [number, number] {
  const [w = 16, h = 9] = ratio.split(/[:x]/).map(Number);
  const even = (n: number) => Math.max(16, 2 * Math.round(n / 2));
  return w >= h ? [64, even((64 * h) / w)] : [even((64 * w) / h), 64];
}

export function mp4(width: number, height: number, seconds: number, color: Rgb): Buffer {
  const mbWidth = Math.ceil(width / 16);
  const mbHeight = Math.ceil(height / 16);
  const sps = nal(7, new Bits().put(66, 8).put(0, 8).put(30, 8).ue(0).ue(0).ue(2).ue(1).put(0, 1).ue(mbWidth - 1).ue(mbHeight - 1)
    .put(1, 1).put(1, 1).put(1, 1).ue(0).ue((mbWidth * 16 - width) / 2).ue(0).ue((mbHeight * 16 - height) / 2).put(0, 1).put(1, 1).done());
  const pps = nal(8, new Bits().ue(0).ue(0).put(0, 1).put(0, 1).ue(0).ue(0).ue(0).put(0, 1).put(0, 2).se(0).se(0).se(0)
    .put(0, 1).put(0, 1).put(0, 1).put(1, 1).done());
  const [r, g, b] = color;
  const frames = Math.max(1, Math.round(seconds));
  const samples = Array.from({ length: frames }, (_, index) => {
    const shade = (index * 24) % 96;
    const luma = Math.min(235, Math.max(16, Math.round(0.257 * r + 0.504 * g + 0.098 * b + 16) + shade - 48));
    const cb = Math.min(240, Math.max(16, Math.round(-0.148 * r - 0.291 * g + 0.439 * b + 128)));
    const cr = Math.min(240, Math.max(16, Math.round(0.439 * r - 0.368 * g - 0.071 * b + 128)));
    const bits = new Bits().ue(0).ue(7).ue(0).put(0, 4).ue(index % 2).put(0, 1).put(0, 1).se(0);
    for (let mb = 0; mb < mbWidth * mbHeight; mb += 1) {
      bits.ue(25).pad();
      for (let i = 0; i < 256; i += 1) bits.put(luma, 8);
      for (let i = 0; i < 64; i += 1) bits.put(cb, 8);
      for (let i = 0; i < 64; i += 1) bits.put(cr, 8);
    }
    const slice = nal(5, Buffer.concat([Buffer.from(bits.put(1, 1).pad().bytes)]));
    return Buffer.concat([u32(slice.length), slice]);
  });
  const timescale = 1000;
  const duration = frames * timescale;
  const avcC = box("avcC", Buffer.from([1, 66, 0, 30, 0xff, 0xe1]), u16(sps.length), sps, Buffer.from([1]), u16(pps.length), pps);
  const avc1 = box("avc1", Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(width), u16(height), u32(0x480000), u32(0x480000), u32(0), u16(1),
    Buffer.concat([Buffer.from([4]), Buffer.from("H264"), Buffer.alloc(27)]), u16(0x18), u16(0xffff), avcC);
  const moov = (offset: number) => box("moov",
    full("mvhd", 0, 0, u32(0), u32(0), u32(timescale), u32(duration), u32(0x10000), u16(0x100), Buffer.alloc(10), matrix, Buffer.alloc(24), u32(2)),
    box("trak",
      full("tkhd", 0, 3, u32(0), u32(0), u32(1), u32(0), u32(duration), Buffer.alloc(8), u16(0), u16(0), u16(0), u16(0), matrix,
        u32(width << 16), u32(height << 16)),
      box("mdia",
        full("mdhd", 0, 0, u32(0), u32(0), u32(timescale), u32(duration), u16(0x55c4), u16(0)),
        full("hdlr", 0, 0, u32(0), Buffer.from("vide"), Buffer.alloc(12), Buffer.from("VideoHandler\0")),
        box("minf",
          full("vmhd", 0, 1, Buffer.alloc(8)),
          box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))),
          box("stbl",
            full("stsd", 0, 0, u32(1), avc1),
            full("stts", 0, 0, u32(1), u32(frames), u32(timescale)),
            full("stsc", 0, 0, u32(1), u32(1), u32(frames), u32(1)),
            full("stsz", 0, 0, u32(0), u32(frames), ...samples.map((s) => u32(s.length))),
            full("stco", 0, 0, u32(1), u32(offset)))))));
  const ftyp = box("ftyp", Buffer.from("isom"), u32(512), Buffer.from("isomiso2avc1mp41"));
  const offset = ftyp.length + moov(0).length + 8;
  return Buffer.concat([ftyp, moov(offset), box("mdat", ...samples)]);
}

function huffman(counts: readonly number[], symbols: readonly number[]) {
  const codes = new Map<number, [number, number]>();
  let code = 0;
  let k = 0;
  counts.forEach((count, index) => {
    for (let i = 0; i < count; i += 1) codes.set(symbols[k++] ?? 0, [code++, index + 1]);
    code <<= 1;
  });
  return codes;
}

const dcCounts = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const dcSymbols = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

function jpeg(width: number, height: number, [r, g, b]: Rgb): Buffer {
  const segment = (marker: number, data: Buffer) => Buffer.concat([Buffer.from([0xff, marker]), u16(data.length + 2), data]);
  const levels = [0.299 * r + 0.587 * g + 0.114 * b, 128 - 0.1687 * r - 0.3313 * g + 0.5 * b, 128 + 0.5 * r - 0.4187 * g - 0.0813 * b]
    .map((v) => 8 * (Math.min(255, Math.max(0, Math.round(v))) - 128));
  const dc = huffman(dcCounts, dcSymbols);
  const bits = new Bits();
  const blocks = Math.ceil(width / 8) * Math.ceil(height / 8);
  for (let n = 0; n < blocks; n += 1) {
    for (const level of levels) {
      const diff = n === 0 ? level : 0;
      const size = diff === 0 ? 0 : Math.floor(Math.log2(Math.abs(diff))) + 1;
      const [code = 0, length = 0] = dc.get(size) ?? [];
      bits.put(code, length).put(diff >= 0 ? diff : diff + (1 << size) - 1, size).put(0, 1);
    }
  }
  const scan = Buffer.from(bits.pad(true).bytes.flatMap((byte) => (byte === 0xff ? [0xff, 0] : [byte])));
  return Buffer.concat([Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])),
    segment(0xdb, Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 1)])),
    segment(0xc0, Buffer.concat([Buffer.from([8]), u16(height), u16(width), Buffer.from([3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0])])),
    segment(0xc4, Buffer.from([0x00, ...dcCounts, ...dcSymbols, 0x10, 1, ...Array<number>(15).fill(0), 0])),
    segment(0xda, Buffer.from([3, 1, 0, 2, 0, 3, 0, 0, 63, 0])), scan, Buffer.from([0xff, 0xd9])]);
}

function webp(width: number, height: number, [r, g, b]: Rgb): Buffer {
  const bits = new Bits(true).put(0x2f, 8).put(width - 1, 14).put(height - 1, 14).put(0, 1).put(0, 3).put(0, 1).put(0, 1).put(0, 1);
  for (const value of [g, r, b, 255]) bits.put(1, 1).put(0, 1).put(1, 1).put(value, 8);
  const data = bits.put(1, 1).put(0, 1).put(0, 1).put(0, 1).done();
  const chunk = Buffer.concat([Buffer.from("VP8L"), le32(data.length), data, Buffer.alloc(data.length % 2)]);
  return Buffer.concat([Buffer.from("RIFF"), le32(chunk.length + 4), Buffer.from("WEBP"), chunk]);
}

export const imageTypes: Readonly<Record<string, string>> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };

export function pngSize(bytes: Buffer): readonly [number, number] | undefined {
  return bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.toString("latin1", 12, 16) === "IHDR"
    ? [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] : undefined;
}

export const imageKind = (bytes: Buffer) => pngSize(bytes) ? "png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpeg"
  : bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP" ? "webp" : undefined;

export function sniffMime(bytes: Buffer): string | undefined {
  const kind = imageKind(bytes);
  const at = (from: number, to: number) => bytes.toString("latin1", from, to);
  if (kind) return imageTypes[kind];
  if (at(0, 4) === "GIF8") return "image/gif";
  if (at(0, 4) === "RIFF" && at(8, 12) === "WAVE") return "audio/wav";
  if (at(0, 3) === "ID3" || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0)) return "audio/mpeg";
  if (at(0, 4) === "OggS") return "audio/ogg";
  if (at(0, 4) === "fLaC") return "audio/flac";
  if (at(4, 8) === "ftyp") return /^M4[AB]/.test(at(8, 11)) ? "audio/mp4" : at(8, 10) === "qt" ? "video/quicktime" : "video/mp4";
  if (at(0, 4) === "\x1a\x45\xdf\xa3") return "video/webm";
  return undefined;
}

const EXTENSION_TYPES: Readonly<Record<string, string>> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  wav: "audio/wav", mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
};

export const extensionMime = (name: string): string | undefined => EXTENSION_TYPES[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ""];

export function image(format: string, width: number, height: number, color: Rgb): Buffer {
  if (format === "jpeg") return jpeg(width, height, color);
  if (format === "webp") return webp(width, height, color);
  return createPngFixture({ width, height, rgba: [...color, 255] });
}
