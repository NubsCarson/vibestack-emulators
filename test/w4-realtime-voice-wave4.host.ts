import { createHmac, randomBytes } from "node:crypto"
import { request } from "node:http"

export type Pb = Map<number, (bigint | Uint8Array)[]>
export type Frame = Uint8Array | string

const KEY = "APIsimLiveKitKey"
const SECRET = "sim-livekit-api-secret"

/** @throws {never} */
export const now = () => Math.floor(Date.now() / 1000)
/** @throws {never} */
export const hmac = (input:string, secret = SECRET) => createHmac("sha256",secret).update(input).digest("base64url")
/** @throws {never} */
export const jwt = (claims:object, secret = SECRET) => {
  const input = [{ alg:"HS256", typ:"JWT" },{ iss:KEY, nbf:now() - 5, exp:now() + 600, ...claims }].map(part => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".")
  return input + "." + hmac(input,secret)
}
/** @throws {never} */
export const fromBase64url = (text:string) => Buffer.from(text,"base64url").toString()

export function pb(buf:Uint8Array): Pb {
  const out: Pb = new Map()
  let i = 0
  const varint = () => {
    let value = 0n
    for (let shift = 0n; ; shift += 7n) {
      const b = buf[i++] ?? 0
      value |= BigInt(b & 127) << shift
      if (b < 128) return value
    }
  }
  while (i < buf.length) {
    const tag = Number(varint())
    let value: bigint | Uint8Array
    if ((tag & 7) === 0) value = varint()
    else if ((tag & 7) === 2) {
      const n = Number(varint())
      value = buf.subarray(i,i + n)
      i += n
    } else throw new Error("unexpected wire type " + String(tag & 7))
    out.set(tag >> 3,[...(out.get(tag >> 3) ?? []),value])
  }
  return out
}
export const all = (m:Pb, n:number) => (m.get(n) ?? []).map(v => pb(v as Uint8Array))
export const sub = (m:Pb, ...path:number[]) => path.reduce((acc,n) => pb((acc.get(n)?.[0] ?? new Uint8Array()) as Uint8Array),m)
/** @throws {never} */
export const str = (m:Pb, n:number) => Buffer.from((m.get(n)?.[0] ?? new Uint8Array()) as Uint8Array).toString("utf8")
/** @throws {never} */
export const num = (m:Pb, n:number) => Number(m.get(n)?.[0] ?? 0n)

/** @throws {never} */
export function enc(...fields:[number, string | number | boolean | Uint8Array][]): Uint8Array<ArrayBuffer> {
  const out: number[] = []
  const varint = (v:number) => {
    for (; v > 127; v = Math.floor(v / 128)) out.push((v % 128) | 128)
    out.push(v)
  }
  for (const [n,value] of fields) {
    if (typeof value === "number" || typeof value === "boolean") {
      varint(n * 8)
      varint(Number(value))
    } else {
      const bytes = typeof value === "string" ? Buffer.from(value) : value
      varint(n * 8 + 2)
      varint(bytes.length)
      out.push(...bytes)
    }
  }
  return new Uint8Array(out)
}

export async function signal(url:string) {
  const ws = new WebSocket(url)
  ws.binaryType = "arraybuffer"
  const inbox: Frame[] = []
  const waiters: (() => void)[] = []
  let closed = false
  const wake = () => {
    for (const resolve of waiters.splice(0)) resolve()
  }
  ws.addEventListener("message",event => {
    inbox.push(typeof event.data === "string" ? event.data : new Uint8Array(event.data as ArrayBuffer))
    wake()
  })
  const closing = new Promise<number>(resolve => ws.addEventListener("close",event => {
    closed = true
    wake()
    resolve(event.code)
  }))
  await new Promise((resolve,reject) => {
    ws.addEventListener("open",resolve)
    ws.addEventListener("error",reject)
  })
  const take = async (match:(frame:Frame) => boolean): Promise<Frame> => {
    for (;;) {
      const at = inbox.findIndex(match)
      if (at >= 0) return inbox.splice(at,1)[0] ?? ""
      if (closed) throw new Error("signal connection closed")
      await new Promise<void>(resolve => waiters.push(resolve))
    }
  }
  const response = async (field:number) => sub(pb(await take(f => typeof f !== "string" && pb(f).has(field)) as Uint8Array),field)
  const json = async (key:string) => JSON.parse(await take(f => typeof f === "string" && key in JSON.parse(f)) as string) as Record<string, Record<string, unknown>>
  const seen = (field:number) => inbox.some(f => typeof f !== "string" && pb(f).has(field))
  return { send:(data:string | Uint8Array<ArrayBuffer>) => ws.send(data), response, json, seen, closing }
}

export function upgrade(origin:string, path:string) {
  return new Promise<{ status:number, text:string }>((resolve,reject) => {
    const req = request(origin + path,{ headers:{ connection:"Upgrade", upgrade:"websocket", "sec-websocket-version":"13", "sec-websocket-key":randomBytes(16).toString("base64") } })
    req.on("response",async res => {
      const chunks: Buffer[] = []
      for await (const chunk of res) chunks.push(chunk as Buffer)
      resolve({ status:res.statusCode ?? 0, text:Buffer.concat(chunks).toString("utf8") })
    })
    req.on("upgrade",(_res,socket) => {
      socket.destroy()
      resolve({ status:101, text:"" })
    })
    req.on("error",reject)
    req.end()
  })
}
