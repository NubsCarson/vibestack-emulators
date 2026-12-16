import { createCipheriv, createDecipheriv, createECDH, createHash, createHmac, generateKeyPairSync, randomBytes, sign } from "node:crypto"
import { createSocket } from "node:dgram"
import { fileURLToPath } from "node:url"
import puppeteer, { type Page } from "puppeteer-core"
import { enc, signal, str } from "./w4-realtime-voice-wave4.host.ts"

export type LiveKitEvent = { event:string, room:{ name:string }, participant?:{ identity:string, state?:string, disconnectReason?:string } }
type Received = { text:string, from:string | null, kind:number, topic:string | null }
type Room = {
  state:string
  connect:(url:string, token:string) => Promise<void>
  disconnect:() => Promise<void>
  on:(event:string, handler:(payload:Uint8Array, participant?:{ identity:string }, kind?:number, topic?:string) => void) => void
  localParticipant:{ publishData:(data:Uint8Array, options:{ reliable?:boolean, topic?:string, destinationIdentities?:string[] }) => Promise<void> }
}
type Client = { Room:new () => Room, RoomEvent:{ DataReceived:string } }
type Lab = { LivekitClient:Client, rooms?:Record<string, Room>, inbox?:Record<string, Received[]> }

const MAGIC = 0x2112a442
const SDK = fileURLToPath(new URL("../node_modules/livekit-client/dist/livekit-client.umd.js", import.meta.url))

export const webhookEvents = (hits:readonly { body:string }[]) => hits.map(hit => JSON.parse(hit.body) as LiveKitEvent)

export const chrome = () => puppeteer.launch({ ...(process.env.CHROME ? { executablePath:process.env.CHROME } : { channel:"chrome" as const }), args:["--allow-loopback-in-peer-connection"] })

export async function openClient(page:Page, origin:string) {
  await page.goto(origin + "/rtc/validate")
  await page.addScriptTag({ path:SDK })
}

export async function join(url:string, tokens:Record<string, string>) {
  const lab = window as unknown as Lab
  const client = lab.LivekitClient
  lab.rooms = {}
  lab.inbox = {}
  const states: Record<string, string> = {}
  for (const [identity,token] of Object.entries(tokens)) {
    const room = new client.Room()
    const inbox: Received[] = []
    lab.inbox[identity] = inbox
    room.on(client.RoomEvent.DataReceived,(payload,participant,kind,topic) => inbox.push({ text:new TextDecoder().decode(payload), from:participant?.identity ?? null, kind:kind ?? -1, topic:topic ?? null }))
    await room.connect(url,token)
    lab.rooms[identity] = room
    states[identity] = room.state
  }
  return states
}

export async function publish(identity:string, text:string, options:{ reliable?:boolean, topic?:string, destinationIdentities?:string[] }) {
  await (window as unknown as Lab).rooms?.[identity]?.localParticipant.publishData(new TextEncoder().encode(text),options)
}

export async function leave(identity:string) {
  await (window as unknown as Lab).rooms?.[identity]?.disconnect()
}

export const received = (identity:string) => (window as unknown as Lab).inbox?.[identity] ?? []
export const holds = (identity:string, count:number) => ((window as unknown as Lab).inbox?.[identity] ?? []).length >= count

export async function waitFor(page:Page, identity:string, count:number) {
  await page.waitForFunction(holds,{ timeout:15000 },identity,count)
  return page.evaluate(received,identity)
}

/** @throws {never} */
const crc32 = (bytes:Uint8Array) => {
  let c = 0xffffffff
  for (const b of bytes) {
    c ^= b
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  return (c ^ 0xffffffff) >>> 0
}

/** @throws {never} */
function attribute(type:number, value:Buffer) {
  const head = Buffer.alloc(4)
  head.writeUInt16BE(type,0)
  head.writeUInt16BE(value.length,2)
  return Buffer.concat([head,value,Buffer.alloc((4 - (value.length % 4)) % 4)])
}

/** @throws {never} */
export function binding(username:string, pwd:string | undefined, nominate = false) {
  const tx = randomBytes(12)
  const header = (length:number) => {
    const out = Buffer.alloc(20)
    out.writeUInt16BE(1,0)
    out.writeUInt16BE(length,2)
    out.writeUInt32BE(MAGIC,4)
    tx.copy(out,8)
    return out
  }
  let body = Buffer.concat([attribute(0x0006,Buffer.from(username)),attribute(0x8029,randomBytes(8)),...(nominate ? [attribute(0x0025,Buffer.alloc(0))] : [])])
  if (pwd !== undefined) body = Buffer.concat([body,attribute(0x0008,createHmac("sha1",pwd).update(Buffer.concat([header(body.length + 24),body])).digest())])
  const fingerprint = Buffer.alloc(4)
  fingerprint.writeUInt32BE((crc32(Buffer.concat([header(body.length + 8),body])) ^ 0x5354554e) >>> 0)
  return { tx:tx.toString("hex"), bytes:Buffer.concat([header(body.length + 8),body,attribute(0x8028,fingerprint)]) }
}

/** @throws {never} */
export function readStun(bytes:Buffer, pwd:string) {
  const attributes = new Map<number, { at:number, value:Buffer }>()
  for (let at = 20; at + 4 <= bytes.length;) {
    const length = bytes.readUInt16BE(at + 2)
    attributes.set(bytes.readUInt16BE(at),{ at, value:bytes.subarray(at + 4,at + 4 + length) })
    at += 4 + length + ((4 - (length % 4)) % 4)
  }
  const signed = (at:number, extra:number) => {
    const head = Buffer.from(bytes.subarray(0,at))
    head.writeUInt16BE(at + extra - 20,2)
    return head
  }
  const integrity = attributes.get(0x0008)
  const fingerprint = attributes.get(0x8028)
  const mapped = attributes.get(0x0020)?.value
  const error = attributes.get(0x0009)?.value
  return {
    type:bytes.readUInt16BE(0),
    tx:bytes.subarray(8,20).toString("hex"),
    integrity:integrity ? createHmac("sha1",pwd).update(signed(integrity.at,24)).digest().equals(integrity.value) : null,
    fingerprint:fingerprint ? ((crc32(signed(fingerprint.at,8)) ^ 0x5354554e) >>> 0) === fingerprint.value.readUInt32BE(0) : null,
    mapped:mapped ? { port:mapped.readUInt16BE(2) ^ (MAGIC >>> 16), address:[...mapped.subarray(4,8)].map((b,i) => b ^ ((MAGIC >>> (24 - i * 8)) & 0xff)).join(".") } : null,
    error:error ? (error[2] ?? 0) * 100 + (error[3] ?? 0) : null,
  }
}

export async function udp() {
  const socket = createSocket("udp4")
  const inbox: Buffer[] = []
  const waiters: (() => void)[] = []
  socket.on("message",message => {
    inbox.push(message)
    for (const wake of waiters.splice(0)) wake()
  })
  await new Promise<void>(resolve => socket.bind(0,"127.0.0.1",resolve))
  const next = async (): Promise<Buffer> => {
    for (;;) {
      const message = inbox.shift()
      if (message) return message
      await new Promise<void>(resolve => waiters.push(resolve))
    }
  }
  return {
    port:socket.address().port,
    send:(bytes:Uint8Array, port:number) => new Promise<void>(resolve => socket.send(bytes,port,"127.0.0.1",() => resolve())),
    next,
    close:() => new Promise<void>(resolve => socket.close(() => resolve())),
  }
}

export type ClientFlight = "verified" | "no-certificate" | "empty-certificate" | "foreign-certificate" | "verify-before-key-exchange"
export type SctpChunk = { type:number, flags:number, value:Buffer }

const be = (bytes:number, n:number) => {
  const out = Buffer.alloc(bytes)
  out.writeUIntBE(n,0,bytes)
  return out
}
const u16 = (n:number) => be(2,n)
const u24 = (n:number) => be(3,n)
const u32 = (n:number) => be(4,n >>> 0)
const u48 = (n:number) => be(6,n)
const tlv = (tag:number, body:Buffer) => Buffer.concat([Buffer.of(tag),body.length < 0x80 ? Buffer.of(body.length) : body.length < 0x100 ? Buffer.of(0x81,body.length) : Buffer.of(0x82,body.length >>> 8,body.length & 0xff),body])
const handshake = (type:number, seq:number, body:Buffer) => Buffer.concat([Buffer.of(type),u24(body.length),u16(seq),u24(0),u24(body.length),body])
const record = (type:number, epoch:number, seq:number, body:Buffer) => Buffer.concat([Buffer.of(type),u16(0xfefd),u16(epoch),u48(seq),u16(body.length),body])
const prf = (secret:Buffer, label:string, seed:Buffer, size:number) => {
  const labelled = Buffer.concat([Buffer.from(label),seed])
  const out: Buffer[] = []
  let a: Buffer = labelled
  for (let made = 0; made < size; made += 32) {
    a = createHmac("sha256",secret).update(a).digest()
    out.push(createHmac("sha256",secret).update(Buffer.concat([a,labelled])).digest())
  }
  return Buffer.concat(out).subarray(0,size)
}
const CRC32C = Array.from({ length:256 },(_,n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32c = (bytes:Buffer) => {
  let c = 0xffffffff
  for (const b of bytes) c = (CRC32C[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** @throws {never} */
export const sctpChunk = (type:number, flags:number, value:Buffer) => Buffer.concat([Buffer.of(type,flags),u16(value.length + 4),value])
/** @throws {never} */
export const dataChunk = (tsn:number, flags = 7, payload = Buffer.of(1)) => sctpChunk(0,flags,Buffer.concat([u32(tsn),u16(9),u16(0),u32(53),payload]))
/** @throws {never} */
export const sackChunk = (cumulative:number, blocks:[number, number][]) => sctpChunk(3,0,Buffer.concat([u32(cumulative),u32(1 << 20),u16(blocks.length),u16(0),...blocks.map(([start,end]) => Buffer.concat([u16(start),u16(end)]))]))
/** @throws {never} */
export const forwardTsnChunk = (tsn:number) => sctpChunk(192,0,u32(tsn))
/** @throws {never} */
export const heartbeatChunk = () => sctpChunk(4,0,Buffer.concat([u16(1),u16(8),Buffer.from("ping")]))
/** @throws {never} */
export const dcepOpen = (tsn:number, sid:number, label:string) => sctpChunk(0,3,Buffer.concat([u32(tsn),u16(sid),u16(0),u32(50),Buffer.of(0x03,0,0,0,0,0,0,0),u16(label.length),u16(0),Buffer.from(label)]))

/** @throws {never} */
export function readSack(chunk:SctpChunk) {
  const v = chunk.value
  const gaps = v.readUInt16BE(8)
  const dups = v.readUInt16BE(10)
  return {
    cumulative:v.readUInt32BE(0),
    gaps:Array.from({ length:gaps },(_,i) => [v.readUInt16BE(12 + i * 4),v.readUInt16BE(14 + i * 4)]),
    duplicates:Array.from({ length:dups },(_,i) => v.readUInt32BE(12 + gaps * 4 + i * 4)),
  }
}

function clientCertificate() {
  const { privateKey, publicKey } = generateKeyPairSync("ec",{ namedCurve:"prime256v1" })
  const ecdsa = tlv(0x30,Buffer.of(0x06,0x08,0x2a,0x86,0x48,0xce,0x3d,0x04,0x03,0x02))
  const name = tlv(0x30,tlv(0x31,tlv(0x30,Buffer.concat([Buffer.of(0x06,0x03,0x55,0x04,0x03),tlv(0x0c,Buffer.from("client"))]))))
  const validity = tlv(0x30,Buffer.concat([tlv(0x17,Buffer.from("250101000000Z")),tlv(0x17,Buffer.from("491231235959Z"))]))
  const tbs = tlv(0x30,Buffer.concat([tlv(0xa0,Buffer.of(0x02,0x01,0x02)),tlv(0x02,Buffer.of(0x01,...randomBytes(8))),ecdsa,name,validity,name,publicKey.export({ type:"spki", format:"der" })]))
  const der = tlv(0x30,Buffer.concat([tbs,ecdsa,tlv(0x03,Buffer.concat([Buffer.of(0),sign("sha256",tbs,privateKey)]))]))
  return { der, fingerprint:[...createHash("sha256").update(der).digest()].map(b => b.toString(16).padStart(2,"0").toUpperCase()).join(":"), sign:(data:Buffer) => sign("sha256",data,privateKey) }
}

export async function rawTransport(ws:string, token:string, flight:ClientFlight, options:{ fingerprint?:boolean } = {}) {
  const certificate = clientCertificate()
  const advertised = flight === "foreign-certificate" ? clientCertificate().fingerprint : certificate.fingerprint
  const peer = await signal(`${ws}/rtc?access_token=${token}&protocol=2&auto_subscribe=0`)
  await peer.response(1)
  const offer = ["v=0","o=- 1 2 IN IP4 127.0.0.1","s=-","t=0 0","a=group:BUNDLE 0","m=application 9 UDP/DTLS/SCTP webrtc-datachannel","c=IN IP4 0.0.0.0","a=ice-ufrag:raw1","a=ice-pwd:rawpasswordrawpasswordraw",
    ...(options.fingerprint === false ? [] : ["a=fingerprint:sha-256 " + advertised]),"a=setup:actpass","a=mid:0","a=sctp-port:5000",""].join("\r\n")
  peer.send(enc([1,enc([1,"offer"],[2,offer],[3,1])]))
  const answer = str(await peer.response(2),2)
  const port = Number(/a=candidate:\S+ 1 udp \d+ 127\.0\.0\.1 (\d+)/.exec(answer)?.[1])
  const ufrag = /a=ice-ufrag:(\S+)/.exec(answer)?.[1] ?? ""
  const pwd = /a=ice-pwd:(\S+)/.exec(answer)?.[1] ?? ""
  const socket = await udp()
  await socket.send(binding(`${ufrag}:raw1`,pwd,true).bytes,port)
  await socket.next()

  const ecdh = createECDH("prime256v1")
  const ours = ecdh.generateKeys()
  const clientRandom = randomBytes(32)
  const extension = (type:number, value:Buffer) => Buffer.concat([u16(type),u16(value.length),value])
  const extensions = Buffer.concat([extension(0x000a,Buffer.concat([u16(2),u16(0x17)])),extension(0x000b,Buffer.of(1,0)),extension(0x000d,Buffer.concat([u16(2),u16(0x0403)])),extension(0x000e,Buffer.concat([u16(2),u16(7),Buffer.of(0)])),extension(0x0017,Buffer.alloc(0)),extension(0xff01,Buffer.of(0))])
  const hello = Buffer.concat([u16(0xfefd),clientRandom,Buffer.of(0,0),u16(2),u16(0xc02b),Buffer.of(1,0),u16(extensions.length),extensions])
  const transcript: Buffer[] = [handshake(1,0,hello)]
  let epoch0 = 0
  await socket.send(record(22,0,epoch0++,handshake(1,0,hello)),port)
  const server = new Map<number, Buffer>()
  while (!server.has(14)) {
    const datagram = await socket.next()
    for (let at = 0; at + 13 <= datagram.length;) {
      const length = datagram.readUInt16BE(at + 11)
      const body = datagram.subarray(at + 13,at + 13 + length)
      if (datagram[at] === 22) {
        server.set(body[0] ?? 0,body)
        transcript.push(body)
      }
      at += 13 + length
    }
  }
  const serverRandom = (server.get(2) ?? Buffer.alloc(0)).subarray(14,46)
  const exchange = (server.get(12) ?? Buffer.alloc(0)).subarray(12)
  const theirs = exchange.subarray(4,4 + (exchange[3] ?? 0))
  let seq = 1
  const out: Buffer[] = []
  const add = (type:number, body:Buffer) => {
    const message = handshake(type,seq++,body)
    transcript.push(message)
    out.push(record(22,0,epoch0++,message))
  }
  const verify = () => {
    const signature = certificate.sign(Buffer.concat(transcript))
    add(15,Buffer.concat([u16(0x0403),u16(signature.length),signature]))
  }
  if (flight === "verified" || flight === "foreign-certificate" || flight === "verify-before-key-exchange") add(11,Buffer.concat([u24(certificate.der.length + 3),u24(certificate.der.length),certificate.der]))
  if (flight === "empty-certificate") add(11,u24(0))
  if (flight === "verify-before-key-exchange") verify()
  add(16,Buffer.concat([Buffer.of(ours.length),ours]))
  const hashed = () => createHash("sha256").update(Buffer.concat(transcript)).digest()
  const master = prf(ecdh.computeSecret(theirs),"extended master secret",hashed(),48)
  if (flight === "verified" || flight === "foreign-certificate") verify()
  out.push(record(20,0,epoch0++,Buffer.of(1)))
  const block = prf(master,"key expansion",Buffer.concat([serverRandom,clientRandom]),40)
  const keys = { client:block.subarray(0,16), server:block.subarray(16,32), clientIv:block.subarray(32,36), serverIv:block.subarray(36,40) }
  let epoch1 = 0
  const seal = (type:number, body:Buffer) => {
    const sequence = epoch1++
    const explicit = Buffer.concat([u16(1),u48(sequence)])
    const cipher = createCipheriv("aes-128-gcm",keys.client,Buffer.concat([keys.clientIv,explicit])).setAAD(Buffer.concat([explicit,Buffer.of(type),u16(0xfefd),u16(body.length)]))
    return record(type,1,sequence,Buffer.concat([explicit,cipher.update(body),cipher.final(),cipher.getAuthTag()]))
  }
  const open = (datagram:Buffer) => {
    const records: { type:number, body:Buffer }[] = []
    for (let at = 0; at + 13 <= datagram.length;) {
      const type = datagram[at] ?? 0
      const length = datagram.readUInt16BE(at + 11)
      const header = datagram.subarray(at + 3,at + 11)
      const body = datagram.subarray(at + 13,at + 13 + length)
      at += 13 + length
      if (datagram.readUInt16BE(at - 13 - length + 3) !== 1) {
        records.push({ type, body })
        continue
      }
      const decipher = createDecipheriv("aes-128-gcm",keys.server,Buffer.concat([keys.serverIv,body.subarray(0,8)])).setAAD(Buffer.concat([header,Buffer.of(type),u16(0xfefd),u16(length - 24)])).setAuthTag(body.subarray(length - 16))
      records.push({ type, body:Buffer.concat([decipher.update(body.subarray(8,length - 16)),decipher.final()]) })
    }
    return records
  }
  out.push(seal(22,handshake(20,seq++,prf(master,"client finished",hashed(),12))))
  await socket.send(Buffer.concat(out),port)
  const reply = open(await socket.next())
  const alert = reply.find(r => r.type === 21)
  const outcome = { alert:alert ? alert.body[1] ?? 0 : null, finished:reply.some(r => r.type === 22 && r.body[0] === 20) }

  const inbox: SctpChunk[] = []
  const send = (tag:number, chunks:Buffer[]) => {
    const body = Buffer.concat([u16(5000),u16(5000),u32(tag),u32(0),...chunks.map(c => c.length % 4 ? Buffer.concat([c,Buffer.alloc(4 - (c.length % 4))]) : c)])
    body.writeUInt32LE(crc32c(body),8)
    return socket.send(seal(23,body),port)
  }
  const until = async (type:number): Promise<SctpChunk[]> => {
    for (;;) {
      const at = inbox.findIndex(c => c.type === type)
      if (at >= 0) return inbox.splice(0,at + 1)
      for (const r of open(await socket.next())) {
        if (r.type !== 23) continue
        for (let at = 12; at + 4 <= r.body.length;) {
          const length = r.body.readUInt16BE(at + 2)
          inbox.push({ type:r.body[at] ?? 0, flags:r.body[at + 1] ?? 0, value:r.body.subarray(at + 4,at + length) })
          at += length + ((4 - (length % 4)) % 4)
        }
      }
    }
  }
  const next = async (type:number) => (await until(type)).filter(c => c.type === type)[0] ?? { type, flags:0, value:Buffer.alloc(0) }
  const initialTsn = 1000
  const associate = async () => {
    await send(0,[sctpChunk(1,0,Buffer.concat([u32(0x11223344),u32(1 << 20),u16(65535),u16(65535),u32(initialTsn)]))])
    const ack = await next(2)
    const tag = ack.value.readUInt32BE(0)
    const cookie = ack.value.subarray(20,16 + ack.value.readUInt16BE(18))
    await send(tag,[sctpChunk(10,0,cookie)])
    await next(11)
    return { tag, initialTsn }
  }
  return { ...outcome, signal:peer, associate, send, next, until, close:() => socket.close() }
}
