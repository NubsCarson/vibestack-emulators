import { STATUS_CODES } from "node:http";
import type { Duplex } from "node:stream";
import type { Kind, Message, Schema } from "./livekit-signal.vibe";

/** @throws {never} */
export const isEnum = (kind: Kind): kind is readonly string[] => Array.isArray(kind) && typeof kind[0] === "string";
/** @throws {never} */
export const isSchema = (kind: Kind): kind is Schema => Array.isArray(kind) && !isEnum(kind);
/** @throws {never} */
export const defaulted = (value: unknown) => value === undefined || value === null || value === "" || value === 0 || value === "0" || value === false;
const MapEntry: Schema = [[1, "key", "string"], [2, "value", "string"]];

function varint(value: bigint, out: number[]) {
  let v = BigInt.asUintN(64, value);
  while (v > 0x7fn) {
    out.push(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
  }
  out.push(Number(v));
}

function number(kind: Kind, value: unknown): bigint {
  try {
    if (isEnum(kind)) return BigInt(typeof value === "number" ? value : Math.max(0, kind.indexOf(String(value))));
    if (kind === "bool") return value === true ? 1n : 0n;
    return BigInt(typeof value === "number" ? Math.trunc(value) : String(value));
  } catch {
    return 0n;
  }
}

/** @throws {never} */
export function encode(schema: Schema, message: Message): Uint8Array {
  const out: number[] = [];
  const bytes = (field: number, data: Uint8Array) => {
    varint(BigInt((field << 3) | 2), out);
    varint(BigInt(data.length), out);
    for (const b of data) out.push(b);
  };
  for (const [field, name, kind, repeated] of schema) {
    const raw = message[name];
    if (kind === "map") {
      for (const [key, value] of Object.entries((raw ?? {}) as Record<string, string>)) bytes(field, encode(MapEntry, { key, value }));
      continue;
    }
    const values = repeated ? (Array.isArray(raw) ? raw : []) : [raw];
    if (repeated && values.length === 0) continue;
    if (isSchema(kind)) {
      for (const value of values) if (value !== undefined && value !== null) bytes(field, encode(kind, value as Message));
    } else if (kind === "string" || kind === "bytes") {
      for (const value of values) if (repeated || !defaulted(value)) bytes(field, kind === "bytes" ? Buffer.from(String(value), "base64") : Buffer.from(String(value)));
    } else if (repeated) {
      const packed: number[] = [];
      for (const value of values) varint(number(kind, value), packed);
      bytes(field, Uint8Array.from(packed));
    } else if (!defaulted(raw) && number(kind, raw) !== 0n) {
      varint(BigInt(field << 3), out);
      varint(number(kind, raw), out);
    }
  }
  return Uint8Array.from(out);
}

function scalar(kind: Kind, value: bigint): unknown {
  if (isEnum(kind)) return kind[Number(value)] ?? Number(value);
  if (kind === "bool") return value !== 0n;
  if (kind === "int64") return String(BigInt.asIntN(64, value));
  if (kind === "int32") return Number(BigInt.asIntN(32, value));
  return Number(BigInt.asUintN(32, value));
}

function readVarint(data: Uint8Array, cursor: { at: number }): bigint {
  let value = 0n;
  for (let shift = 0n; ; shift += 7n) {
    if (cursor.at >= data.length || shift > 63n) throw new RangeError("truncated varint");
    const b = data[cursor.at++] ?? 0;
    value |= BigInt(b & 0x7f) << shift;
    if (b < 0x80) return value;
  }
}

/** @throws {RangeError} */
export function decode(schema: Schema, data: Uint8Array): Message {
  const message: Message = {};
  const cursor = { at: 0 };
  const read = () => readVarint(data, cursor);
  while (cursor.at < data.length) {
    const tag = read();
    const wire = Number(tag & 7n);
    const def = schema.find(([field]) => BigInt(field) === tag >> 3n);
    let chunk: Uint8Array | undefined;
    let value: bigint | undefined;
    if (wire === 0) value = read();
    else if (wire === 2) {
      const length = Number(read());
      if (cursor.at + length > data.length) throw new RangeError("truncated field");
      chunk = data.subarray(cursor.at, cursor.at + length);
      cursor.at += length;
    } else if (wire === 1 || wire === 5) cursor.at += wire === 1 ? 8 : 4;
    else throw new RangeError("unsupported wire type");
    if (!def) continue;
    const [, name, kind, repeated] = def;
    const put = (v: unknown) => {
      message[name] = repeated ? [...((message[name] as unknown[] | undefined) ?? []), v] : v;
    };
    if (kind === "map" && chunk) {
      const entry = decode(MapEntry, chunk);
      message[name] = { ...((message[name] as Record<string, string> | undefined) ?? {}), [String(entry.key ?? "")]: String(entry.value ?? "") };
    } else if (isSchema(kind) && chunk) put(decode(kind, chunk));
    else if ((kind === "string" || kind === "bytes") && chunk) put(kind === "bytes" ? Buffer.from(chunk).toString("base64") : Buffer.from(chunk).toString("utf8"));
    else if (value !== undefined) put(scalar(kind, value));
    else if (chunk && repeated) {
      const packed = { at: 0 };
      while (packed.at < chunk.length) put(scalar(kind, readVarint(chunk, packed)));
    }
  }
  return message;
}

/** @throws {never} */
export function refuseUpgrade(socket: Duplex, status: number, text: string) {
  socket.end(`HTTP/1.1 ${String(status)} ${STATUS_CODES[status] ?? ""}\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: ${String(Buffer.byteLength(text))}\r\nconnection: close\r\n\r\n${text}`);
}
