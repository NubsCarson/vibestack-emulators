import { checkPrimeSync, createCipheriv, createDecipheriv, createHash, createPublicKey, randomBytes, type Cipheriv, type Decipheriv } from "node:crypto";
import { createServer as createNetServer, connect, type Socket } from "node:net";
import { crc32, unzipSync } from "node:zlib";
import type { RunningEmulator } from "vibestack/emulate";

export type TlObject = { readonly _: string; readonly [field: string]: unknown };
type Param = { readonly name: string; readonly type: string; readonly flag?: readonly [string, number] };
type Ctor = { readonly name: string; readonly id: number; readonly params: readonly Param[]; readonly result: string };

export class RpcError extends Error {
  readonly code: number;
  constructor(code: number, text: string) {
    super(text);
    this.code = code;
  }
}
/** @throws {never} */
export const rpcError = (code: number, text: string) => new RpcError(code, text);

const VECTOR = 0x1cb5c415, GZIP = 0x3072cfa1, CONTAINER = 0x73f1f8dc, RPC_RESULT = 0xf35c6d01, BOOL_TRUE = 0x997275b5, BOOL_FALSE = 0xbc799737, FUTURE_SALTS = 0xae500895;
export const DH_PRIME = BigInt("0xC71CAEB9C6B1C9048E6C522F70F13F73980D40238E3E21C14934D037563D930F48198A0AA7C14058229493D22530F4DBFA336F6E0AC925139543AED44CCE7C3720FD51F69458705AC68CD4FE6B6B13ABDC9746512969328454F18FAF8C595F642477FE96BB2A941D5BCD1D4AC8CC49880708FA9B378E3C4F3A9060BEE67CF9A4A4A695811051907E162753B56B0F6B410DBA74D8A84B2A14B3144E0EF1284754FD17ED950D5965B4B9DD46582DB1178D169C6BC465B0D6FF9CA3928FEF5B9AE4E418FC15E83EBEA0F87FA9FF5EED70050DED2849F47BF959D956850CE929851F0D8115F635B105EE2E4E15D04B2454BF6F4FADF034B10403119CD8E3B92FCC5B");
const PQ = 0x17ed48941a08f981n;
export const MAX_PACKET = 2 * 1024 * 1024;
const SAFETY = 2n ** 1984n;

export const big = (bytes: Buffer) => BigInt("0x" + (bytes.toString("hex") || "0"));
export function bytesOf(value: bigint, length = 0): Buffer {
  const hex = value.toString(16);
  const bytes = Buffer.from(hex.length % 2 ? "0" + hex : hex, "hex");
  return length > bytes.length ? Buffer.concat([Buffer.alloc(length - bytes.length), bytes]) : bytes;
}
export function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  for (let b = base % modulus, e = exponent; e > 0n; e >>= 1n, b = b * b % modulus) if (e & 1n) result = result * b % modulus;
  return result;
}
export const sha256 = (...parts: Buffer[]) => createHash("sha256").update(Buffer.concat(parts)).digest();
const sha1 = (...parts: Buffer[]) => createHash("sha1").update(Buffer.concat(parts)).digest();
export const xor = (a: Buffer, b: Buffer) => Buffer.from(a.map((byte, i) => byte ^ (b[i] ?? 0)));

function ige(data: Buffer, key: Buffer, iv: Buffer, encrypt: boolean): Buffer {
  const cipher = encrypt ? createCipheriv("aes-256-ecb", key, null) : createDecipheriv("aes-256-ecb", key, null);
  cipher.setAutoPadding(false);
  const out = Buffer.alloc(data.length);
  let [x, y] = encrypt ? [iv.subarray(0, 16), iv.subarray(16, 32)] : [iv.subarray(16, 32), iv.subarray(0, 16)];
  for (let i = 0; i < data.length; i += 16) {
    const block = data.subarray(i, i + 16);
    const result = xor(cipher.update(xor(block, x)), y);
    result.copy(out, i);
    [x, y] = [result, block];
  }
  return out;
}

export class TlSchema {
  readonly byId = new Map<number, Ctor>();
  readonly byName = new Map<string, Ctor>();
  adapt?: (value: TlObject) => TlObject | undefined;
  constructor(text: string) {
    for (const line of text.split("\n")) {
      const match = /^([\w.]+)#([0-9a-f]{8}) (.*?)\s*= (.+)$/.exec(line.trim());
      if (!match) continue;
      const params = (match[3] ?? "").split(" ").filter((token) => token && !token.startsWith("{")).map((token): Param => {
        const [name = "", type = ""] = [token.slice(0, token.indexOf(":")), token.slice(token.indexOf(":") + 1)];
        const flag = /^(\w+)\.(\d+)\?(.+)$/.exec(type);
        return flag ? { name, type: flag[3] ?? "", flag: [flag[1] ?? "", Number(flag[2])] } : { name, type };
      });
      const ctor = { name: match[1] ?? "", id: Number.parseInt(match[2] ?? "", 16), params, result: match[4] ?? "" };
      this.byId.set(ctor.id, ctor);
      this.byName.set(ctor.name, ctor);
    }
  }
}

export class TlReader {
  pos = 0;
  readonly schema: TlSchema;
  readonly buf: Buffer;
  readonly unpacked: { left: number; depth: number };
  constructor(schema: TlSchema, buf: Buffer, unpacked = { left: 8 * MAX_PACKET, depth: 0 }) {
    this.schema = schema;
    this.buf = buf;
    this.unpacked = unpacked;
  }
  raw(length: number) {
    if (this.pos + length > this.buf.length) throw new RpcError(400, "INPUT_REQUEST_INVALID");
    this.pos += length;
    return Buffer.from(this.buf.subarray(this.pos - length, this.pos));
  }
  int() { return this.raw(4).readInt32LE(0); }
  uint() { return this.raw(4).readUInt32LE(0); }
  long() { return this.raw(8).readBigInt64LE(0); }
  bytes() {
    const short = this.raw(1)[0] ?? 0;
    const length = short === 254 ? this.raw(3).readUIntLE(0, 3) : short;
    const value = this.raw(length);
    this.raw((4 - ((short === 254 ? 4 : 1) + length) % 4) % 4);
    return value;
  }
  value(type: string): unknown {
    switch (type) {
      case "#": case "int": return this.int();
      case "long": return this.long();
      case "int53": return Number(this.long());
      case "double": return this.raw(8).readDoubleLE(0);
      case "int128": return this.raw(16);
      case "int256": return this.raw(32);
      case "bytes": return this.bytes();
      case "string": return this.bytes().toString("utf8");
      case "Bool": return this.uint() === BOOL_TRUE;
      case "true": return true;
    }
    const vector = /^Vector<(.+)>$/.exec(type)?.[1];
    if (vector === undefined) return this.object(type === "!X");
    if (this.uint() !== VECTOR) throw new RpcError(400, "INPUT_CONSTRUCTOR_INVALID");
    return Array.from({ length: this.uint() }, () => this.value(vector));
  }
  object(method = false): TlObject {
    const id = this.uint();
    if (id === GZIP) {
      const budget = this.unpacked;
      if (budget.depth >= 2) throw new RpcError(400, "INPUT_REQUEST_TOO_LONG");
      let data: Buffer;
      try {
        data = unzipSync(this.bytes(), { maxOutputLength: Math.max(1, budget.left) });
      } catch (cause) {
        throw new RpcError(400, cause instanceof RangeError ? "INPUT_REQUEST_TOO_LONG" : "INPUT_REQUEST_INVALID");
      }
      budget.left -= data.length;
      budget.depth += 1;
      try {
        return new TlReader(this.schema, data, budget).object(method);
      } finally {
        budget.depth -= 1;
      }
    }
    const ctor = this.schema.byId.get(id);
    if (!ctor) throw new RpcError(400, method ? "INPUT_METHOD_INVALID_" + String(id) : "INPUT_CONSTRUCTOR_INVALID");
    const out: Record<string, unknown> = { _: ctor.name };
    for (const p of ctor.params) if (!p.flag || (Number(out[p.flag[0]]) >>> p.flag[1]) & 1) out[p.name] = this.value(p.type);
    return out as TlObject;
  }
}

const present = (p: Param, value: unknown) => value !== undefined && value !== null && (p.type !== "true" || value === true);

export class TlWriter {
  readonly parts: Buffer[] = [];
  readonly schema: TlSchema;
  constructor(schema: TlSchema) {
    this.schema = schema;
  }
  raw(bytes: Buffer) { this.parts.push(bytes); return this; }
  int(value: number) { const b = Buffer.alloc(4); b.writeInt32LE(value | 0); return this.raw(b); }
  uint(value: number) { const b = Buffer.alloc(4); b.writeUInt32LE(value >>> 0); return this.raw(b); }
  long(value: unknown) { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt.asIntN(64, BigInt(value as bigint))); return this.raw(b); }
  bytes(value: Buffer) {
    const head = value.length < 254 ? Buffer.from([value.length]) : Buffer.from([254, value.length & 255, (value.length >> 8) & 255, value.length >> 16]);
    return this.raw(head).raw(value).raw(Buffer.alloc((4 - (head.length + value.length) % 4) % 4));
  }
  value(type: string, value: unknown): this {
    switch (type) {
      case "#": case "int": return this.int(Number(value));
      case "long": case "int53": return this.long(value);
      case "double": { const b = Buffer.alloc(8); b.writeDoubleLE(Number(value)); return this.raw(b); }
      case "int128": case "int256": return this.raw(value as Buffer);
      case "bytes": return this.bytes(value as Buffer);
      case "string": return this.bytes(Buffer.from(String(value), "utf8"));
      case "Bool": return this.uint(value === true ? BOOL_TRUE : BOOL_FALSE);
      case "true": return this;
    }
    const vector = /^Vector<(.+)>$/.exec(type)?.[1];
    if (vector === undefined) return this.object(value as TlObject);
    const items = value as readonly unknown[];
    this.uint(VECTOR).uint(items.length);
    for (const item of items) this.value(vector, item);
    return this;
  }
  object(value: TlObject): this {
    const ctor = this.schema.byName.get(value._);
    const adapted = ctor ? undefined : this.schema.adapt?.(value);
    if (adapted) return this.object(adapted);
    if (!ctor) throw new Error("No TL constructor " + value._);
    this.uint(ctor.id);
    for (const p of ctor.params) {
      if (p.type === "#") this.uint(ctor.params.reduce((flags, q) => q.flag?.[0] === p.name && present(q, value[q.name]) ? flags | (1 << q.flag[1]) : flags, 0));
      else if (!p.flag || present(p, value[p.name])) this.value(p.type, value[p.name]);
    }
    return this;
  }
  result() { return Buffer.concat(this.parts); }
}

const MTP = `
resPQ#05162463 nonce:int128 server_nonce:int128 pq:bytes server_public_key_fingerprints:Vector<long> = ResPQ
p_q_inner_data#83c95aec pq:bytes p:bytes q:bytes nonce:int128 server_nonce:int128 new_nonce:int256 = P_Q_inner_data
p_q_inner_data_dc#a9f55f95 pq:bytes p:bytes q:bytes nonce:int128 server_nonce:int128 new_nonce:int256 dc:int = P_Q_inner_data
p_q_inner_data_temp_dc#56fddf88 pq:bytes p:bytes q:bytes nonce:int128 server_nonce:int128 new_nonce:int256 dc:int expires_in:int = P_Q_inner_data
server_DH_params_ok#d0e8075c nonce:int128 server_nonce:int128 encrypted_answer:bytes = Server_DH_Params
server_DH_inner_data#b5890dba nonce:int128 server_nonce:int128 g:int dh_prime:bytes g_a:bytes server_time:int = Server_DH_inner_data
client_DH_inner_data#6643b654 nonce:int128 server_nonce:int128 retry_id:long g_b:bytes = Client_DH_Inner_Data
dh_gen_ok#3bcbf734 nonce:int128 server_nonce:int128 new_nonce_hash1:int128 = Set_client_DH_params_answer
dh_gen_retry#46dc1fb9 nonce:int128 server_nonce:int128 new_nonce_hash2:int128 = Set_client_DH_params_answer
rpc_error#2144ca19 error_code:int error_message:string = RpcError
rpc_answer_unknown#5e2ad36e = RpcDropAnswer
pong#347773c5 msg_id:long ping_id:long = Pong
destroy_session_ok#e22045fc session_id:long = DestroySessionRes
destroy_session_none#62d350c9 session_id:long = DestroySessionRes
new_session_created#9ec20908 first_msg_id:long unique_id:long server_salt:long = NewSession
msgs_ack#62d6b459 msg_ids:Vector<long> = MsgsAck
bad_msg_notification#a7eff811 bad_msg_id:long bad_msg_seqno:int error_code:int = BadMsgNotification
bad_server_salt#edab447b bad_msg_id:long bad_msg_seqno:int error_code:int new_server_salt:long = BadMsgNotification
msgs_state_req#da69fb52 msg_ids:Vector<long> = MsgsStateReq
destroy_auth_key_ok#f660e1d4 = DestroyAuthKeyRes
http_wait#9299359f max_delay:int wait_after:int max_wait:int = HttpWait
bind_auth_key_inner#75a3f765 nonce:long temp_auth_key_id:long perm_auth_key_id:long temp_session_id:long expires_at:int = BindAuthKeyInner
req_pq#60469778 nonce:int128 = ResPQ
req_pq_multi#be7e8ef1 nonce:int128 = ResPQ
req_DH_params#d712e4be nonce:int128 server_nonce:int128 p:bytes q:bytes public_key_fingerprint:long encrypted_data:bytes = Server_DH_Params
set_client_DH_params#f5045f1f nonce:int128 server_nonce:int128 encrypted_data:bytes = Set_client_DH_params_answer
rpc_drop_answer#58e4a740 req_msg_id:long = RpcDropAnswer
get_future_salts#b921bd04 num:int = FutureSalts
ping#7abe77ec ping_id:long = Pong
ping_delay_disconnect#f3427b8c ping_id:long disconnect_delay:int = Pong
destroy_session#e7512126 session_id:long = DestroySessionRes
destroy_auth_key#d1435160 = DestroyAuthKeyRes
`;
const mtp = new TlSchema(MTP);
/** @throws {never} */
export const mtprotoSchema = (api: string) => new TlSchema(MTP + api);

function prime(seed: string): bigint {
  let candidate = big(Buffer.concat([0, 1].map((i) => createHash("sha512").update(seed + String(i)).digest()))) | (3n << 1022n) | 1n;
  while ((candidate - 1n) % 65537n === 0n || !checkPrimeSync(candidate)) candidate += 2n;
  return candidate;
}

function inverse(value: bigint, modulus: bigint): bigint {
  let [a, b, x, y] = [value % modulus, modulus, 1n, 0n];
  while (b) [a, b, x, y] = [b, a % b, y, x - (a / b) * y];
  return ((x % modulus) + modulus) % modulus;
}

let rsa: { readonly n: bigint; readonly d: bigint; readonly fingerprint: bigint; readonly pem: string } | undefined;
export function serverKey(seed: string) {
  if (rsa) return rsa;
  const p = prime(seed + " p"), q = prime(seed + " q"), n = p * q;
  const tl = new TlWriter(mtp).bytes(bytesOf(n)).bytes(bytesOf(65537n)).result();
  const b64 = (value: bigint) => bytesOf(value).toString("base64url");
  const pem = createPublicKey({ key: { kty: "RSA", n: b64(n), e: b64(65537n) }, format: "jwk" }).export({ type: "pkcs1", format: "pem" }).toString();
  rsa = { n, d: inverse(65537n, (p - 1n) * (q - 1n)), fingerprint: sha1(tl).readBigInt64LE(12), pem };
  return rsa;
}

function rsaDecrypt(seed: string, data: Buffer): TlObject | undefined {
  const { n, d } = serverKey(seed);
  if (big(data) >= n) return undefined;
  try {
    return rsaPad(n, d, data);
  } catch {
    return undefined;
  }
}

function rsaPad(n: bigint, d: bigint, data: Buffer): TlObject | undefined {
  const plain = bytesOf(modPow(big(data), d, n), 256);
  const aesEncrypted = plain.subarray(32);
  const key = xor(plain.subarray(0, 32), sha256(aesEncrypted));
  const withHash = ige(aesEncrypted, key, Buffer.alloc(32), false);
  const padded = Buffer.from(withHash.subarray(0, 192)).reverse();
  if (sha256(key, padded).equals(withHash.subarray(192))) return new TlReader(mtp, padded).object();
  const reader = new TlReader(mtp, plain.subarray(21));
  const inner = reader.object();
  return sha1(plain.subarray(21, 21 + reader.pos)).equals(plain.subarray(1, 21)) ? inner : undefined;
}

const tmpKey = (serverNonce: Buffer, newNonce: Buffer) => {
  const [a, b, c] = [sha1(newNonce, serverNonce), sha1(serverNonce, newNonce), sha1(newNonce, newNonce)];
  return [Buffer.concat([a, b.subarray(0, 12)]), Buffer.concat([b.subarray(12, 20), c, newNonce.subarray(0, 4)])] as const;
};

function kdf(authKey: Buffer, msgKey: Buffer, x: number) {
  const a = sha256(msgKey, authKey.subarray(x, x + 36));
  const b = sha256(authKey.subarray(40 + x, 76 + x), msgKey);
  return [Buffer.concat([a.subarray(0, 8), b.subarray(8, 24), a.subarray(24, 32)]), Buffer.concat([b.subarray(0, 8), a.subarray(8, 24), b.subarray(24, 32)])] as const;
}

type Mode = "abridged" | "intermediate" | "padded" | "full";
const TAGS: Readonly<Record<string, Mode>> = { efefefef: "abridged", eeeeeeee: "intermediate", dddddddd: "padded" };

class Framer {
  mode?: Mode;
  decipher?: Decipheriv;
  cipher?: Cipheriv;
  chunks: Buffer[] = [];
  size = 0;
  need = 1;
  sent = 0;
  push(chunk: Buffer): Buffer[] | undefined {
    const data = this.mode && this.decipher ? this.decipher.update(chunk) : chunk;
    this.chunks.push(data);
    this.size += data.length;
    if (this.size < this.need) return [];
    let b = this.chunks.length === 1 ? data : Buffer.concat(this.chunks, this.size);
    if (!this.mode) {
      const tag = b.subarray(0, 4).toString("hex");
      if (b[0] === 0xef) [this.mode, b] = ["abridged", b.subarray(1)];
      else if (b.length < 8) return this.keep(b, 8, []);
      else if (TAGS[tag] && tag !== "efefefef") [this.mode, b] = [TAGS[tag], b.subarray(4)];
      else if (b.readUInt32LE(4) === 0) this.mode = "full";
      else {
        if (b.length < 64) return this.keep(b, 64, []);
        const init = b.subarray(0, 64), reversed = Buffer.from(init.subarray(8, 56)).reverse();
        this.decipher = createDecipheriv("aes-256-ctr", init.subarray(8, 40), init.subarray(40, 56));
        this.cipher = createCipheriv("aes-256-ctr", reversed.subarray(0, 32), reversed.subarray(32, 48));
        this.mode = TAGS[this.decipher.update(init).subarray(56, 60).toString("hex")];
        if (!this.mode) return undefined;
        b = this.decipher.update(b.subarray(64));
      }
    }
    const packets: Buffer[] = [];
    for (;;) {
      const tail = this.mode === "full" ? 4 : 0;
      const [head, length] = this.mode === "abridged"
        ? (b.length < 1 ? [1, -1] : ((b[0] ?? 0) & 0x7f) < 0x7f ? [1, ((b[0] ?? 0) & 0x7f) * 4] : b.length < 4 ? [4, -1] : [4, b.readUIntLE(1, 3) * 4])
        : b.length < 4 ? [4, -1] : this.mode === "full" ? [8, b.readUInt32LE(0) - 12] : [4, b.readUInt32LE(0) & 0x7fffffff];
      if (length > MAX_PACKET || (this.mode === "full" && b.length >= 4 && length < 0)) return undefined;
      const total = length < 0 ? head : head + length + tail;
      if (b.length < total) return this.keep(b, total, packets);
      packets.push(b.subarray(head, head + length));
      b = b.subarray(total);
    }
  }
  private keep(rest: Buffer, need: number, packets: Buffer[]) {
    [this.chunks, this.size, this.need] = [rest.length ? [rest] : [], rest.length, need];
    return packets;
  }
  frame(payload: Buffer): Buffer {
    const length = Buffer.alloc(4);
    let framed: Buffer;
    if (this.mode === "abridged") framed = Buffer.concat([payload.length / 4 < 0x7f ? Buffer.from([payload.length / 4]) : Buffer.from([0x7f, (payload.length / 4) & 255, (payload.length / 1024) & 255, payload.length >> 18]), payload]);
    else if (this.mode === "full") {
      const head = Buffer.alloc(8);
      head.writeUInt32LE(payload.length + 12, 0);
      head.writeUInt32LE(this.sent++, 4);
      const body = Buffer.concat([head, payload]);
      length.writeUInt32LE(crc32(body));
      framed = Buffer.concat([body, length]);
    } else {
      const padding = this.mode === "padded" ? randomBytes((randomBytes(1)[0] ?? 0) & 15) : Buffer.alloc(0);
      length.writeUInt32LE(payload.length + padding.length);
      framed = Buffer.concat([length, payload, padding]);
    }
    return this.cipher ? this.cipher.update(framed) : framed;
  }
}

export interface AuthKeyRecord { key: string; salt: string; test: boolean; created: number; expires?: number }

export interface MtprotoHost {
  readonly seed: string;
  schema(layer: number): TlSchema | undefined;
  now(): number;
  key(id: string): AuthKeyRecord | undefined;
  saveKey(id: string, record: AuthKeyRecord): void;
  dropKey(id: string): void;
  call(conn: MtConnection, query: TlObject): unknown;
}

type Handshake = { nonce: Buffer; serverNonce: Buffer; newNonce?: Buffer; a?: bigint; test?: boolean; expiresIn?: number };
const sessions = new WeakMap<MtprotoHost, Map<string, { seq: number; last: bigint }>>();

/** @throws {never} */
export const openConnection = (host: MtprotoHost, schema: TlSchema, write: (bytes: Uint8Array) => void, close: () => void) => new MtConnection(host, schema, write, close);

export class MtConnection {
  readonly host: MtprotoHost;
  schema: TlSchema;
  readonly write: (bytes: Uint8Array) => void;
  readonly close: () => void;
  readonly framer = new Framer();
  handshake?: Handshake;
  keyId?: string;
  session?: Buffer;
  layer = 0;
  request = 0n;
  client?: TlObject;
  closed = false;
  constructor(host: MtprotoHost, schema: TlSchema, write: (bytes: Uint8Array) => void, close: () => void) {
    this.host = host;
    this.schema = schema;
    this.write = write;
    this.close = () => {
      if (this.closed) return;
      this.closed = true;
      close();
    };
  }

  feed(chunk: Buffer) {
    if (this.closed) return;
    const packets = this.framer.push(chunk);
    if (!packets) {
      if (this.framer.mode) this.transportError(429);
      return this.close();
    }
    for (const packet of packets) {
      if (packet.length < 20) continue;
      const plain = packet.readBigUInt64LE(0) === 0n;
      const exact = this.framer.mode !== "padded" ? packet : packet.subarray(0, plain ? 20 + packet.readUInt32LE(16) : 24 + Math.floor((packet.length - 24) / 16) * 16);
      try {
        if (plain) this.plain(exact);
        else this.encrypted(exact);
      } catch {
        this.close();
      }
      if (this.closed) return;
    }
  }

  private send(payload: Buffer) { this.write(this.framer.frame(payload)); }

  private transportError(code: number) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(-code);
    this.send(b);
  }

  private msgId(state: { last: bigint }, response: boolean) {
    const ms = BigInt(Math.floor(this.host.now()));
    let id = (((ms / 1000n) << 32n) | (((ms % 1000n) << 32n) / 1000n)) & ~3n;
    if (id <= state.last) id = (state.last + 4n) & ~3n;
    state.last = id;
    return id | (response ? 1n : 3n);
  }

  private plain(packet: Buffer) {
    const length = packet.length >= 20 ? packet.readUInt32LE(16) : 0;
    const query = new TlReader(mtp, packet.subarray(20, 20 + length)).object(true);
    const reply = (value: TlObject) => {
      const body = new TlWriter(mtp).object(value).result();
      const head = Buffer.alloc(20);
      head.writeBigInt64LE(this.msgId({ last: 0n }, true), 8);
      head.writeUInt32LE(body.length, 16);
      this.send(Buffer.concat([head, body]));
    };
    const hs = this.handshake;
    const nonces = (q: TlObject) => hs !== undefined && hs.nonce.equals(q.nonce as Buffer) && hs.serverNonce.equals(q.server_nonce as Buffer);
    if (query._ === "req_pq_multi" || query._ === "req_pq") {
      this.handshake = { nonce: query.nonce as Buffer, serverNonce: randomBytes(16) };
      return reply({ _: "resPQ", nonce: query.nonce, server_nonce: this.handshake.serverNonce, pq: bytesOf(PQ), server_public_key_fingerprints: [serverKey(this.host.seed).fingerprint] });
    }
    if (query._ === "req_DH_params" && hs && nonces(query)) {
      const inner = query.public_key_fingerprint === serverKey(this.host.seed).fingerprint && big(query.p as Buffer) * big(query.q as Buffer) === PQ ? rsaDecrypt(this.host.seed, query.encrypted_data as Buffer) : undefined;
      if (!inner || !nonces(inner) || big(inner.pq as Buffer) !== PQ || (inner._ === "p_q_inner_data_temp_dc" && !(Number(inner.expires_in) > 0))) return this.close();
      hs.newNonce = inner.new_nonce as Buffer;
      hs.expiresIn = inner._ === "p_q_inner_data_temp_dc" ? Number(inner.expires_in) : undefined;
      hs.test = Math.abs(Number(inner.dc ?? 0)) > 10000;
      let gA = 0n;
      while (gA <= SAFETY || gA >= DH_PRIME - SAFETY) [hs.a, gA] = ((a) => [a, modPow(3n, a, DH_PRIME)])(big(randomBytes(256)));
      const answer = new TlWriter(mtp).object({ _: "server_DH_inner_data", nonce: hs.nonce, server_nonce: hs.serverNonce, g: 3, dh_prime: bytesOf(DH_PRIME), g_a: bytesOf(gA, 256), server_time: Math.floor(this.host.now() / 1000) }).result();
      const withHash = Buffer.concat([sha1(answer), answer]);
      const [key, iv] = tmpKey(hs.serverNonce, hs.newNonce);
      return reply({ _: "server_DH_params_ok", nonce: hs.nonce, server_nonce: hs.serverNonce, encrypted_answer: ige(Buffer.concat([withHash, randomBytes((16 - withHash.length % 16) % 16)]), key, iv, true) });
    }
    if (query._ === "set_client_DH_params" && hs?.newNonce && hs.a !== undefined && nonces(query)) {
      const [key, iv] = tmpKey(hs.serverNonce, hs.newNonce);
      const plain = ige(query.encrypted_data as Buffer, key, iv, false);
      const reader = new TlReader(mtp, plain.subarray(20));
      const inner = reader.object();
      const gB = big(inner.g_b as Buffer);
      if (!sha1(plain.subarray(20, 20 + reader.pos)).equals(plain.subarray(0, 20)) || !nonces(inner) || gB <= SAFETY || gB >= DH_PRIME - SAFETY) return this.close();
      const authKey = bytesOf(modPow(gB, hs.a, DH_PRIME));
      const hash = sha1(authKey);
      const id = hash.subarray(12, 20).toString("hex");
      if (authKey.length < 256 || this.host.key(id)) return reply({ _: "dh_gen_retry", nonce: hs.nonce, server_nonce: hs.serverNonce, new_nonce_hash2: sha1(hs.newNonce, Buffer.from([2]), hash.subarray(0, 8)).subarray(4, 20) });
      const created = Math.floor(this.host.now() / 1000);
      this.host.saveKey(id, { key: authKey.toString("hex"), salt: xor(hs.newNonce.subarray(0, 8), hs.serverNonce.subarray(0, 8)).toString("hex"), test: hs.test ?? false, created, ...(hs.expiresIn === undefined ? {} : { expires: created + hs.expiresIn }) });
      reply({ _: "dh_gen_ok", nonce: hs.nonce, server_nonce: hs.serverNonce, new_nonce_hash1: sha1(hs.newNonce, Buffer.from([1]), hash.subarray(0, 8)).subarray(4, 20) });
      this.handshake = undefined;
      return;
    }
    this.close();
  }

  private sessionState() {
    const map = sessions.get(this.host) ?? sessions.set(this.host, new Map()).get(this.host) ?? new Map<string, { seq: number; last: bigint }>();
    const id = String(this.keyId) + (this.session?.toString("hex") ?? "");
    return map.get(id) ?? map.set(id, { seq: 0, last: 0n }).get(id) ?? { seq: 0, last: 0n };
  }

  private encrypted(packet: Buffer) {
    const id = packet.subarray(0, 8).toString("hex");
    const record = this.host.key(id);
    const expired = record?.expires !== undefined && this.host.now() / 1000 > record.expires;
    if (expired) this.host.dropKey(id);
    if (!record || expired || packet.length < 24 + 32 || (packet.length - 24) % 16) return this.transportError(404);
    const authKey = Buffer.from(record.key, "hex"), msgKey = packet.subarray(8, 24);
    const [key, iv] = kdf(authKey, msgKey, 0);
    const plain = ige(packet.subarray(24), key, iv, false);
    if (!sha256(authKey.subarray(88, 120), plain).subarray(8, 24).equals(msgKey)) return this.transportError(404);
    const session = plain.subarray(8, 16), msgId = plain.readBigInt64LE(16), seqno = plain.readInt32LE(24);
    const body = plain.subarray(32, 32 + plain.readUInt32LE(28));
    const fresh = !sessions.get(this.host)?.has(id + session.toString("hex"));
    [this.keyId, this.session] = [id, Buffer.from(session)];
    const salt = Buffer.from(record.salt, "hex").readBigInt64LE(0);
    if (fresh) this.post({ _: "new_session_created", first_msg_id: msgId, unique_id: randomBytes(8).readBigInt64LE(0), server_salt: salt }, false);
    const seconds = Number(msgId >> 32n), now = this.host.now() / 1000;
    const bad = msgId % 4n !== 0n ? 18 : seconds < now - 300 ? 16 : seconds > now + 30 ? 17 : 0;
    if (bad) return this.post({ _: "bad_msg_notification", bad_msg_id: msgId, bad_msg_seqno: seqno, error_code: bad }, true);
    if (plain.readBigInt64LE(0) !== salt) return this.post({ _: "bad_server_salt", bad_msg_id: msgId, bad_msg_seqno: seqno, error_code: 48, new_server_salt: salt }, true);
    this.message(msgId, body);
  }

  /** @throws {never} */
  post(value: TlObject | Buffer, response: boolean) {
    try {
      this.deliver(value, response);
    } catch {
      this.close();
    }
  }

  private deliver(value: TlObject | Buffer, response: boolean) {
    const record = this.keyId ? this.host.key(this.keyId) : undefined;
    if (!record || !this.keyId || !this.session) return;
    const body = Buffer.isBuffer(value) ? value : new TlWriter(this.schema).object(value).result();
    const state = this.sessionState();
    const head = Buffer.alloc(32);
    Buffer.from(record.salt, "hex").copy(head, 0);
    this.session.copy(head, 8);
    head.writeBigInt64LE(this.msgId(state, response), 16);
    head.writeInt32LE(state.seq++ * 2 + 1, 24);
    head.writeUInt32LE(body.length, 28);
    const unpadded = 32 + body.length;
    const plain = Buffer.concat([head, body, randomBytes(12 + (16 - (unpadded + 12) % 16) % 16)]);
    const authKey = Buffer.from(record.key, "hex");
    const msgKey = sha256(authKey.subarray(96, 128), plain).subarray(8, 24);
    const [key, iv] = kdf(authKey, msgKey, 8);
    this.send(Buffer.concat([Buffer.from(this.keyId, "hex"), msgKey, ige(plain, key, iv, true)]));
  }

  private message(msgId: bigint, body: Buffer) {
    const constructor = body.length >= 4 ? body.readUInt32LE(0) : 0;
    if (constructor === CONTAINER) {
      for (let pos = 8, i = 0; i < body.readUInt32LE(4) && pos + 16 <= body.length; i += 1) {
        const length = body.readUInt32LE(pos + 12);
        this.message(body.readBigInt64LE(pos), body.subarray(pos + 16, pos + 16 + length));
        pos += 16 + length;
      }
      return;
    }
    let query: TlObject;
    try {
      query = new TlReader(this.schema, body).object(true);
    } catch (cause) {
      return this.result(msgId, cause);
    }
    switch (query._) {
      case "msgs_ack": case "http_wait": case "msgs_state_req": return;
      case "ping": case "ping_delay_disconnect": return this.post({ _: "pong", msg_id: msgId, ping_id: query.ping_id }, true);
      case "rpc_drop_answer": return this.result(msgId, { _: "rpc_answer_unknown" });
      case "destroy_session": return this.post({ _: query.session_id === this.session?.readBigInt64LE(0) ? "destroy_session_none" : "destroy_session_ok", session_id: query.session_id }, true);
      case "destroy_auth_key":
        this.post({ _: "destroy_auth_key_ok" }, true);
        if (this.keyId) this.host.dropKey(this.keyId);
        return;
      case "get_future_salts": {
        const now = Math.floor(this.host.now() / 1000), count = Math.min(64, Math.max(1, Number(query.num)));
        const salt = Buffer.from(this.host.key(this.keyId ?? "")?.salt ?? "", "hex");
        const w = new TlWriter(this.schema).uint(FUTURE_SALTS).long(msgId).int(now).int(count);
        for (let i = 0; i < count; i += 1) w.int(now + i * 3600).int(now + (i + 1) * 3600).raw(salt);
        return this.post(w.result(), true);
      }
    }
    for (;;) {
      if (query._ === "invokeWithLayer") {
        const schema = this.host.schema(Number(query.layer));
        if (!schema) return this.result(msgId, new RpcError(400, "CONNECTION_LAYER_INVALID"));
        [this.layer, this.schema] = [Number(query.layer), schema];
      }
      else if (query._ === "initConnection") this.client = query;
      else if (!["invokeAfterMsg", "invokeAfterMsgs", "invokeWithoutUpdates"].includes(query._)) break;
      query = query.query as TlObject;
    }
    let value: unknown;
    this.request = msgId;
    try {
      value = this.host.call(this, query);
    } catch (cause) {
      return this.result(msgId, cause);
    }
    this.result(msgId, value, this.schema.byName.get(query._)?.result);
  }

  private result(msgId: bigint, value: unknown, type = "Object") {
    const w = new TlWriter(this.schema).uint(RPC_RESULT).long(msgId);
    if (value instanceof RpcError) w.object({ _: "rpc_error", error_code: value.code, error_message: value.message });
    else if (value instanceof Error) w.object({ _: "rpc_error", error_code: 500, error_message: "INTERNAL_SERVER_ERROR" });
    else w.value(type, value);
    this.post(w.result(), true);
  }
}

/** @throws {never} */
export const longHex = (value: unknown) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(BigInt.asIntN(64, BigInt(value as bigint)));
  return b.toString("hex");
};

/** @throws {never} */
export function openBinding(permId: string, permKey: string, data: Uint8Array) {
  const bytes = Buffer.from(data), authKey = Buffer.from(permKey, "hex");
  if (bytes.length !== 24 + 80 || bytes.subarray(0, 8).toString("hex") !== permId) return undefined;
  const msgKey = bytes.subarray(8, 24);
  const [a, b, c, d] = [sha1(msgKey, authKey.subarray(0, 32)), sha1(authKey.subarray(32, 48), msgKey, authKey.subarray(48, 64)), sha1(authKey.subarray(64, 96), msgKey), sha1(msgKey, authKey.subarray(96, 128))];
  const plain = ige(bytes.subarray(24), Buffer.concat([a.subarray(0, 8), b.subarray(8, 20), c.subarray(4, 16)]), Buffer.concat([a.subarray(8, 20), b.subarray(0, 8), c.subarray(16, 20), d.subarray(0, 8)]), false);
  if (plain.readUInt32LE(28) !== 40 || !sha1(plain.subarray(0, 72)).subarray(4, 20).equals(msgKey)) return undefined;
  try {
    return { msgId: plain.readBigInt64LE(16), seqno: plain.readInt32LE(24), inner: new TlReader(mtp, plain.subarray(32, 72)).object() };
  } catch {
    return undefined;
  }
}

const HTTP = /^(?:GET |POST|HEAD|PUT |DELE|OPTI|PATC|CONN|TRAC)/;

export async function serveMtproto<S>(inner: RunningEmulator<S>, host: string, port: number, accept: (write: (bytes: Uint8Array) => void, close: () => void) => { readonly feed: (chunk: Buffer) => void; readonly end: () => void }): Promise<RunningEmulator<S>> {
  const sockets = new Set<Socket>();
  const front = createNetServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    let head = Buffer.alloc(0);
    const first = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      if (head.length < 4) return;
      socket.off("data", first);
      if (HTTP.test(head.subarray(0, 4).toString("latin1"))) {
        const upstream = connect(inner.port, "127.0.0.1");
        upstream.on("error", () => socket.destroy());
        socket.on("close", () => upstream.destroy());
        upstream.write(head);
        socket.pipe(upstream).pipe(socket);
        return;
      }
      const session = accept((bytes) => socket.write(bytes), () => socket.destroySoon());
      socket.on("data", session.feed);
      socket.on("close", session.end);
      session.feed(head);
    };
    socket.on("data", first);
  });
  await new Promise<void>((resolve, reject) => {
    front.once("error", reject);
    front.listen(port, host, () => resolve());
  });
  const address = front.address();
  const bound = typeof address === "object" && address !== null ? address.port : 0;
  return {
    ...inner,
    origin: `http://${host}:${String(bound)}`,
    port: bound,
    stop: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => front.close(() => resolve()));
      await inner.stop();
    },
  };
}
