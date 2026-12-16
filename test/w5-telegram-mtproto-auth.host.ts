import { createHash, createPublicKey, randomBytes } from "node:crypto"
import { once } from "node:events"
import { connect, type Socket } from "node:net"
import { Long, type tl } from "@mtcute/core"
import { TlBinaryReader, TlBinaryWriter, __tlReaderMap, __tlWriterMap, createAesIgeForMessage, createAesIgeForMessageOld, factorizePQSync, generateKeyAndIvFromNonce, type ICryptoProvider } from "@mtcute/core/utils.js"
import { API_HASH, API_ID, cryptoFor } from "./w4-telegram-mtproto-wave4.host.ts"

type Server = { readonly origin: string, readonly port: number }
type Tl = { readonly _: string, readonly [field: string]: unknown }
export type AuthKey = { readonly key: Buffer, readonly id: Buffer, readonly salt: Buffer }
export type Answer = { readonly value?: unknown, readonly error?: { readonly code: number, readonly text: string }, readonly transport?: number }

const LONGS = new Set(["messages.receivedQueue"])
const RPC_RESULT = 0xf35c6d01, RPC_ERROR = 0x2144ca19, VECTOR = 0x1cb5c415, BOOL_TRUE = 0x997275b5, BOOL_FALSE = 0xbc799737, READS = 200
const sha1 = (...parts: Uint8Array[]) => createHash("sha1").update(Buffer.concat(parts)).digest()
const sha256 = (...parts: Uint8Array[]) => createHash("sha256").update(Buffer.concat(parts)).digest()
const big = (bytes: Uint8Array) => BigInt("0x" + (Buffer.from(bytes).toString("hex") || "0"))
const xor = (a: Uint8Array, b: Uint8Array) => Buffer.from(a.map((byte, i) => byte ^ (b[i] ?? 0)))
const serialize = (value: Tl) => Buffer.from(TlBinaryWriter.serializeObject(__tlWriterMap, value as { _: string }))
const longOf = (bytes: Uint8Array) => Long.fromBytesLE([...bytes])
const int32 = (value: number) => { const b = Buffer.alloc(4); b.writeInt32LE(value); return b }
const int64 = (value: bigint) => { const b = Buffer.alloc(8); b.writeBigInt64LE(value); return b }

function bytesOf(value: bigint, length: number) {
  const hex = value.toString(16).padStart(length * 2, "0")
  return Buffer.from(hex, "hex")
}

function modPow(base: bigint, exponent: bigint, modulus: bigint) {
  let result = 1n
  for (let b = base % modulus, e = exponent; e > 0n; e >>= 1n, b = b * b % modulus) if (e & 1n) result = result * b % modulus
  return result
}

let lastMsgId = 0n
/** @throws {never} */
export function nextMsgId() {
  const ms = BigInt(Date.now())
  let id = (((ms / 1000n) << 32n) | (((ms % 1000n) << 32n) / 1000n)) & ~3n
  if (id <= lastMsgId) id = lastMsgId + 4n
  lastMsgId = id
  return id
}

class Wire {
  private pending = Buffer.alloc(0)
  private ended = false
  private wake = () => {}
  readonly socket: Socket
  constructor(socket: Socket) {
    this.socket = socket
    socket.on("data", (chunk: Buffer) => { this.pending = Buffer.concat([this.pending, chunk]); this.wake() })
    socket.on("close", () => { this.ended = true; this.wake() })
  }
  send(payload: Uint8Array) {
    this.socket.write(Buffer.concat([int32(payload.length), payload]))
  }
  async packet() {
    for (let read = 0; read < READS; read += 1) {
      const size = this.pending.length >= 4 ? this.pending.readUInt32LE(0) : -1
      if (size >= 0 && this.pending.length >= 4 + size) {
        const packet = this.pending.subarray(4, 4 + size)
        this.pending = this.pending.subarray(4 + size)
        return packet
      }
      if (this.ended) throw new Error("connection closed")
      await new Promise<void>((resolve) => { this.wake = resolve })
    }
    throw new Error("no complete packet")
  }
}

export class RawClient {
  readonly crypto: ICryptoProvider
  readonly wire: Wire
  readonly modulus: bigint
  constructor(crypto: ICryptoProvider, wire: Wire, modulus: bigint) {
    this.crypto = crypto
    this.wire = wire
    this.modulus = modulus
  }

  static async open(server: Server) {
    const crypto = await cryptoFor(server)
    const pem = await (await fetch(server.origin + "/mtproto/server-key.pem")).text()
    const jwk = createPublicKey(pem).export({ format: "jwk" })
    const socket = connect(server.port, "127.0.0.1")
    await once(socket, "connect")
    socket.write(Buffer.from([0xee, 0xee, 0xee, 0xee]))
    return new RawClient(crypto, new Wire(socket), big(Buffer.from(String(jwk.n), "base64url")))
  }

  /** @throws {never} */
  close() {
    this.wire.socket.destroy()
  }

  private async plain(value: Tl) {
    const body = serialize(value), head = Buffer.alloc(20)
    head.writeBigInt64LE(nextMsgId(), 8)
    head.writeUInt32LE(body.length, 16)
    this.wire.send(Buffer.concat([head, body]))
    const reply = await this.wire.packet()
    if (reply.length === 4) throw new Error("transport error " + String(reply.readInt32LE(0)))
    return TlBinaryReader.deserializeObject<Tl>(__tlReaderMap, reply, 20)
  }

  private rsaPad(data: Buffer) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const padded = Buffer.concat([data, randomBytes(192 - data.length)]), tempKey = randomBytes(32)
      const withHash = Buffer.concat([Buffer.from(padded).reverse(), sha256(tempKey, padded)])
      const aesEncrypted = Buffer.from(this.crypto.createAesIge(tempKey, Buffer.alloc(32)).encrypt(withHash))
      const keyAes = Buffer.concat([xor(tempKey, sha256(aesEncrypted)), aesEncrypted])
      if (big(keyAes) < this.modulus) return bytesOf(modPow(big(keyAes), 65537n, this.modulus), 256)
    }
    throw new Error("RSA padding did not fit the modulus")
  }

  async handshake(expiresIn?: number): Promise<AuthKey> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const nonce = randomBytes(16), newNonce = randomBytes(32)
      const res = await this.plain({ _: "mt_req_pq_multi", nonce }) as Tl & { serverNonce: Uint8Array, pq: Uint8Array, serverPublicKeyFingerprints: Long[] }
      const [p, q] = factorizePQSync(this.crypto, res.pq)
      const inner = serialize({ _: expiresIn === undefined ? "mt_p_q_inner_data_dc" : "mt_p_q_inner_data_temp_dc", pq: res.pq, p, q, nonce, serverNonce: res.serverNonce, newNonce, dc: 10002, ...(expiresIn === undefined ? {} : { expiresIn }) })
      const dh = await this.plain({ _: "mt_req_DH_params", nonce, serverNonce: res.serverNonce, p, q, publicKeyFingerprint: res.serverPublicKeyFingerprints[0], encryptedData: this.rsaPad(inner) }) as Tl & { encryptedAnswer: Uint8Array }
      const [key, iv] = generateKeyAndIvFromNonce(this.crypto, res.serverNonce, newNonce)
      const answer = this.crypto.createAesIge(key, iv).decrypt(dh.encryptedAnswer)
      const server = TlBinaryReader.deserializeObject<{ g: number, dhPrime: Uint8Array, gA: Uint8Array }>(__tlReaderMap, answer, 20)
      const prime = big(server.dhPrime), b = big(randomBytes(256))
      const client = serialize({ _: "mt_client_DH_inner_data", nonce, serverNonce: res.serverNonce, retryId: Long.ZERO, gB: bytesOf(modPow(BigInt(server.g), b, prime), 256) })
      const withHash = Buffer.concat([sha1(client), client])
      const padded = Buffer.concat([withHash, randomBytes((16 - withHash.length % 16) % 16)])
      const result = await this.plain({ _: "mt_set_client_DH_params", nonce, serverNonce: res.serverNonce, encryptedData: this.crypto.createAesIge(key, iv).encrypt(padded) })
      const authKey = bytesOf(modPow(big(server.gA), b, prime), 256)
      if (result._ === "mt_dh_gen_ok") return { key: authKey, id: sha1(authKey).subarray(12, 20), salt: xor(newNonce.subarray(0, 8), res.serverNonce.subarray(0, 8)) }
    }
    throw new Error("handshake kept retrying")
  }

  /** @throws {never} */
  session(key: AuthKey) {
    return new RawSession(this, key)
  }
}

export class RawSession {
  readonly client: RawClient
  readonly key: AuthKey
  readonly id = randomBytes(8)
  readonly inbox: Tl[] = []
  private seq = 0
  constructor(client: RawClient, key: AuthKey) {
    this.client = client
    this.key = key
  }

  async invoke(value: Tl, msgId = nextMsgId()): Promise<Answer> {
    const body = serialize(value)
    const head = Buffer.concat([this.key.salt, this.id, int64(msgId), int32(this.seq++ * 2 + 1), int32(body.length)])
    const unpadded = head.length + body.length
    const plain = Buffer.concat([head, body, randomBytes(12 + (16 - (unpadded + 12) % 16) % 16)])
    const msgKey = sha256(this.key.key.subarray(88, 120), plain).subarray(8, 24)
    this.client.wire.send(Buffer.concat([this.key.id, msgKey, createAesIgeForMessage(this.client.crypto, this.key.key, msgKey, true).encrypt(plain)]))
    for (let read = 0; read < READS; read += 1) {
      const message = await this.receive()
      if (typeof message === "number") return { transport: message }
      if (message.readUInt32LE(0) !== RPC_RESULT || message.readBigInt64LE(4) !== msgId) {
        this.keep(message)
        continue
      }
      const result = message.subarray(12), id = result.readUInt32LE(0)
      if (id === RPC_ERROR) {
        const reader = TlBinaryReader.manual(result, 4)
        return { error: { code: reader.int(), text: reader.string() } }
      }
      if (id === BOOL_TRUE || id === BOOL_FALSE) return { value: id === BOOL_TRUE }
      const reader = new TlBinaryReader(__tlReaderMap, result)
      return { value: id === VECTOR ? reader.vector(LONGS.has(value._) ? () => reader.long() : undefined) : reader.object() }
    }
    throw new Error("no answer")
  }

  private async receive() {
    const packet = await this.client.wire.packet()
    if (packet.length === 4) return packet.readInt32LE(0)
    const decrypted = Buffer.from(createAesIgeForMessage(this.client.crypto, this.key.key, packet.subarray(8, 24), false).decrypt(packet.subarray(24)))
    return decrypted.subarray(32, 32 + decrypted.readUInt32LE(28))
  }

  private keep(message: Buffer) {
    if (message.readUInt32LE(0) === RPC_RESULT) return
    const value = new TlBinaryReader(__tlReaderMap, message).object() as Tl
    if (value._ === "updateShort") this.inbox.push(value.update as Tl)
    if (value._ === "updates") this.inbox.push(...value.updates as Tl[])
  }

  async nextUpdate(kind: string) {
    for (let read = 0; read < READS; read += 1) {
      const index = this.inbox.findIndex((update) => update._ === kind)
      if (index >= 0) return this.inbox.splice(index, 1)[0] as Tl
      const message = await this.receive()
      if (typeof message === "number") throw new Error("transport error " + String(message))
      this.keep(message)
    }
    throw new Error("no " + kind)
  }

  async signIn(phone: string) {
    const sent = await this.invoke({ _: "auth.sendCode", phoneNumber: phone, apiId: API_ID, apiHash: API_HASH, settings: { _: "codeSettings" } })
    const hash = (sent.value as { phoneCodeHash: string }).phoneCodeHash
    return this.invoke({ _: "auth.signIn", phoneNumber: phone, phoneCodeHash: hash, phoneCode: phone.charAt(5).repeat(5) })
  }

  async inputUser(username: string) {
    const resolved = (await this.invoke({ _: "contacts.resolveUsername", username })).value as { users: { id: number, accessHash: Long }[] }
    const user = resolved.users[0]
    if (!user) throw new Error("no user " + username)
    return { _: "inputUser", userId: user.id, accessHash: user.accessHash }
  }

  bind(perm: AuthKey, expiresAt: number, tamper?: "session" | "nonce") {
    const msgId = nextMsgId(), nonce = longOf(randomBytes(8))
    const inner = serialize({ _: "mt_bind_auth_key_inner", nonce: tamper === "nonce" ? nonce.add(1) : nonce, tempAuthKeyId: longOf(this.key.id), permAuthKeyId: longOf(perm.id), tempSessionId: longOf(tamper === "session" ? randomBytes(8) : this.id), expiresAt })
    const message = Buffer.concat([randomBytes(16), int64(msgId), int32(0), int32(inner.length), inner])
    const msgKey = sha1(message).subarray(4, 20)
    const encrypted = createAesIgeForMessageOld(this.client.crypto, perm.key, msgKey, true).encrypt(Buffer.concat([message, randomBytes(8)]))
    return this.invoke({ _: "auth.bindTempAuthKey", permAuthKeyId: longOf(perm.id), nonce, expiresAt, encryptedMessage: Buffer.concat([perm.id, msgKey, encrypted]) }, msgId)
  }
}

/** @throws {never} */
export const userOf = (answer: Answer) => {
  const value = answer.value as { _?: string, user?: tl.TypeUser } | tl.TypeUser[] | undefined
  const user = Array.isArray(value) ? value[0] : value?.user
  return user?._ === "user" ? { kind: Array.isArray(value) ? "vector" : value?._, id: user.id, bot: user.bot ?? false, self: user.self ?? false, username: user.username } : undefined
}

/** @throws {never} */
export const nowSeconds = () => Math.floor(Date.now() / 1000)

/** @throws {never} */
export const keyIdOf = (key: AuthKey) => key.id.toString("hex")

export class SecretParty {
  readonly session: RawSession
  readonly secret = big(randomBytes(256))
  prime = 0n
  g = 0n
  /** @throws {never} */
  constructor(session: RawSession) {
    this.session = session
  }

  async config() {
    const answer = await this.session.invoke({ _: "messages.getDhConfig", version: 0, randomLength: 256 })
    const config = answer.value as { _: string, g: number, p: Uint8Array, version: number, random: Uint8Array }
    this.prime = big(config.p)
    this.g = BigInt(config.g)
    return { kind: config._, g: config.g, bits: this.prime.toString(2).length, version: config.version, random: config.random.length }
  }

  /** @throws {never} */
  publicValue() {
    return bytesOf(modPow(this.g, this.secret, this.prime), 256)
  }

  /** @throws {never} */
  fingerprint(other: Uint8Array) {
    return sha1(bytesOf(modPow(big(other), this.secret, this.prime), 256)).subarray(12, 20)
  }
}

/** @throws {never} */
export const fingerprintLong = (bytes: Uint8Array) => longOf(bytes)
/** @throws {never} */
export const sealedData = (fingerprint: Uint8Array, size: number) => Buffer.concat([fingerprint, Buffer.alloc(16, 9), Buffer.alloc(size, 5)])
/** @throws {never} */
export const randomLong = (value: number) => Long.fromNumber(value)
/** @throws {never} */
export const sameBytes = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(b)
