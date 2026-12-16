import { createHmac, randomBytes } from "node:crypto"
import { createSocket } from "node:dgram"
import { fileURLToPath } from "node:url"
import puppeteer, { type Page } from "puppeteer-core"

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
