import { createHmac } from "node:crypto"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { request } from "node:http"
import { createRequire } from "node:module"
import { connect } from "node:net"
import { gzipSync } from "node:zlib"
import { Document, IntermediatePacketCodec, MemoryStorage, SentCode, type Message, type TelegramTransport, type ITelegramConnection, type tl } from "@mtcute/core"
import { addPublicKey } from "@mtcute/core/utils.js"
import { TelegramClient, WebCryptoProvider, WebSocketTransport } from "@mtcute/web"

export const API_ID = 1000001
export const API_HASH = "5ea1c0de5ea1c0de5ea1c0de5ea1c0de"
const nested = createRequire(createRequire(import.meta.url).resolve("@mtcute/web"))
const wasmInput = new WebAssembly.Module(readFileSync(nested.resolve("@mtcute/wasm/mtcute.wasm")))

type Server = { readonly origin: string, readonly port: number }

export async function cryptoFor(server: Server) {
  const crypto = new WebCryptoProvider({ wasmInput })
  await crypto.initialize()
  addPublicKey(crypto, await (await fetch(server.origin + "/mtproto/server-key.pem")).text())
  return crypto
}

export async function webClient(server: Server, apiHash = API_HASH, usePfs = false) {
  const origin = server.origin.replace("http", "ws")
  class LoopbackSocket extends WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(String(url).replace(/^wss:\/\/[^/]+/, origin), protocols)
    }
  }
  return new TelegramClient({ apiId: API_ID, apiHash, storage: new MemoryStorage(), crypto: await cryptoFor(server), transport: new WebSocketTransport({ ws: LoopbackSocket }), testMode: true, logLevel: 0, network: { usePfs } })
}

function tcpTransport(port: number): TelegramTransport {
  return {
    packetCodec: () => new IntermediatePacketCodec(),
    connect: async (): Promise<ITelegramConnection> => {
      const socket = connect(port, "127.0.0.1")
      await once(socket, "connect")
      let pending = Buffer.alloc(0), ended = false, wake = () => {}
      socket.on("data", (chunk: Buffer) => { pending = Buffer.concat([pending, chunk]); wake() })
      socket.on("close", () => { ended = true; wake() })
      return {
        localAddress: null, remoteAddress: null, close: () => socket.destroy(),
        write: (bytes) => new Promise((resolve, reject) => socket.write(bytes, (error) => error ? reject(error) : resolve())),
        read: async (into) => {
          while (!pending.length && !ended) await new Promise<void>((resolve) => { wake = resolve })
          if (!pending.length) throw new Error("connection closed")
          const size = Math.min(into.length, pending.length)
          into.set(pending.subarray(0, size))
          pending = pending.subarray(size)
          return size
        },
      }
    },
  }
}

export async function tcpClient(server: Server, overrideLayer?: number) {
  return new TelegramClient({ apiId: API_ID, apiHash: API_HASH, storage: new MemoryStorage(), crypto: await cryptoFor(server), transport: tcpTransport(server.port), testMode: true, logLevel: 0, ...(overrideLayer ? { overrideLayer } : {}) })
}

export async function wrappingClient(server: Server) {
  const crypto = await cryptoFor(server)
  const gzip = crypto.gzip.bind(crypto)
  let wrap: ((data: Buffer) => Buffer) | undefined
  crypto.gzip = (data, max) => wrap ? gzipSync(wrap(Buffer.from(data))) : gzip(data, max)
  const client = new TelegramClient({ apiId: API_ID, apiHash: API_HASH, storage: new MemoryStorage(), crypto, transport: tcpTransport(server.port), testMode: true, logLevel: 0 })
  const modes = { packed, twice: (data: Buffer) => packed(packed(data)), oversized: (data: Buffer) => Buffer.concat([data, Buffer.alloc(17 * 1024 * 1024)]) }
  /** @throws {never} */
  const choose = (mode?: keyof typeof modes) => { wrap = mode && modes[mode] }
  return { client, wrap: choose }
}

export async function sendCode(client: TelegramClient, phone: string) {
  const sent = await client.sendCode({ phone })
  if (!(sent instanceof SentCode)) throw new Error("expected a sent code")
  return sent
}

export const signIn = (client: TelegramClient, phone: string) => client.start({ phone, code: () => phone.charAt(5).repeat(5), codeSentCallback: () => {} })

export async function rejection(run: () => Promise<unknown>) {
  try {
    await run()
  } catch (cause) {
    return cause
  }
  throw new Error("expected a rejection")
}

export function documentOf(message: Message | undefined) {
  const media = message?.media
  if (!(media instanceof Document)) throw new Error("expected a document")
  return media
}

export const download = async (client: TelegramClient, document: Document) => Buffer.from(await client.downloadAsBuffer(document))

export const nextMessage = (client: TelegramClient, accept: (message: Message) => boolean) =>
  new Promise<Message>((resolve) => client.onNewMessage.add((message) => { if (accept(message)) resolve(message) }))
export const nextEdit = (client: TelegramClient) => new Promise<Message>((resolve) => client.onEditMessage.add(resolve))
export const nextRead = (client: TelegramClient) => new Promise<number>((resolve) => client.onHistoryRead.add((update) => resolve(update.maxReadId)))
export const nextDelete = (client: TelegramClient) => new Promise<number[]>((resolve) => client.onDeleteMessage.add((update) => resolve(update.messageIds)))

export async function qrLogin(desktop: TelegramClient, phone: TelegramClient) {
  let scanned = ""
  const me = await desktop.start({
    qrCodeHandler: (url) => {
      scanned = url
      void phone.call({ _: "auth.acceptLoginToken", token: Buffer.from(new URL(url).searchParams.get("token") ?? "", "base64url") })
    },
  })
  return { me, scanned }
}

const intermediate = (payload: Buffer) => Buffer.concat([Buffer.from([payload.length & 255, (payload.length >> 8) & 255, 0, 0]), payload])
const reqPq = (nonce: Buffer) => {
  const message = Buffer.alloc(40)
  message.writeBigInt64LE(BigInt(Date.now()) << 22n, 8)
  message.writeUInt32LE(20, 16)
  message.writeUInt32LE(0xbe7e8ef1, 20)
  nonce.copy(message, 24)
  return intermediate(message)
}
const oversized = Buffer.from([0xf0, 0xff, 0xff, 0x7f, 1, 2, 3, 4])
export const NONCE = Buffer.alloc(16, 7)
export const TRANSPORT_ERROR = intermediate(Buffer.from([0x53, 0xfe, 0xff, 0xff]))
export const resPq = (reply: Buffer) => ({ constructor: reply.readUInt32LE(24), nonce: reply.subarray(28, 44), rest: reply.subarray(4 + reply.readUInt32LE(0)) })

export async function oversizedOverTcp(port: number) {
  const socket = connect(port, "127.0.0.1")
  await once(socket, "connect")
  const received: Buffer[] = []
  socket.on("data", (chunk: Buffer) => received.push(chunk))
  const closed = once(socket, "close")
  socket.write(Buffer.concat([Buffer.from([0xee, 0xee, 0xee, 0xee]), reqPq(NONCE)]))
  await new Promise<void>((resolve) => socket.once("data", () => resolve()))
  socket.write(oversized)
  await closed
  return Buffer.concat(received)
}

export async function oversizedOverWebSocket(origin: string) {
  const ws = new WebSocket(origin.replace("http", "ws") + "/apiws", "binary")
  ws.binaryType = "arraybuffer"
  const frames: Buffer[] = []
  ws.addEventListener("message", (event) => frames.push(Buffer.from(event.data as ArrayBuffer)))
  const closed = new Promise<void>((resolve) => ws.addEventListener("close", () => resolve()))
  await new Promise<void>((resolve) => ws.addEventListener("open", () => resolve()))
  ws.send(Buffer.concat([Buffer.from([0xee, 0xee, 0xee, 0xee]), reqPq(NONCE)]))
  await new Promise<void>((resolve) => ws.addEventListener("message", () => resolve(), { once: true }))
  ws.send(oversized)
  await closed
  return Buffer.concat(frames)
}

export const upgrade = (server: Server, origin: string) => new Promise<number>((resolve, reject) => {
  const req = request(server.origin + "/apiws", { headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", "sec-websocket-protocol": "binary", origin } })
  req.on("upgrade", (res, socket) => { socket.destroy(); resolve(res.statusCode ?? 0) })
  req.on("response", (res) => { res.resume(); resolve(res.statusCode ?? 0) })
  req.on("error", reject)
  req.end()
})

const packed = (data: Buffer) => {
  const z = gzipSync(data), head = z.length < 254 ? Buffer.from([z.length]) : Buffer.from([254, z.length & 255, (z.length >> 8) & 255, z.length >> 16])
  const body = Buffer.concat([head, z])
  return Buffer.concat([Buffer.from([0xa1, 0xcf, 0x72, 0x30]), body, Buffer.alloc((4 - body.length % 4) % 4)])
}
export const webAppHash = (token: string, check: string) => createHmac("sha256", createHmac("sha256", "WebAppData").update(token).digest()).update(check).digest("hex")
export function userPeerOf(peer: tl.TypeInputPeer) {
  if (peer._ !== "inputPeerUser") throw new Error("expected a user peer")
  return peer
}
