import { constants, createHash, createHmac, createPublicKey, sign, type KeyObject } from "node:crypto"
import { once } from "node:events"
import { createServer, request } from "node:http"
import { connect } from "node:http2"
import { crc32 } from "node:zlib"
import puppeteer from "puppeteer-core"
import { sigV4Signature } from "../emulators/services/infra.vibe"

export type Reply = { status: number, headers: Record<string, string | string[] | undefined>, body: Buffer, text: string }
export const ACCESS = "AKIASIMULATEDKEY0001"
const SECRET = "sim-aws-secret-access-key"
const sha = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex")
/** @throws {never} */
export const b64 = (data: Uint8Array | string) => Buffer.from(data).toString("base64")
/** @throws {never} */
export const alloc = (size: number, fill: number | string = 0) => Buffer.alloc(size, fill)
/** @throws {never} */
export const buffer = (values: number[]) => Buffer.from(values)
/** @throws {never} */
export function crc(text: string) {
  const value = Buffer.alloc(4)
  value.writeUInt32BE(crc32(Buffer.from(text)))
  return value.toString("base64")
}
const amz = (date = new Date()) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")
export const jwt = (header: object, claims: object, signer: (input: string) => Buffer) => {
  const input = [header, claims].map(part => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".")
  return input + "." + signer(input).toString("base64url")
}
export const es256 = (key: KeyObject) => (input: string) => sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" })
export const rs256 = (key: KeyObject | string) => (input: string) => sign("sha256", Buffer.from(input), key)
export const hs256 = (secret: string) => (input: string) => createHmac("sha256", secret).update(input).digest()
export const spki = (der: string) => createPublicKey({ key: Buffer.from(der, "base64"), format: "der", type: "spki" })
export const pss = (key: KeyObject) => ({ key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 })

export function raw(origin: string, method: string, path: string, headers: Record<string, string> = {}, body: Uint8Array | string = ""): Promise<Reply> {
  const { port } = new URL(origin)
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: "127.0.0.1:" + port, ...headers } }, res => {
      const chunks: Buffer[] = []
      res.on("data", (chunk: Buffer) => chunks.push(chunk))
      res.on("end", () => {
        const data = Buffer.concat(chunks)
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data, text: data.toString("utf8") })
      })
    })
    req.on("error", reject)
    req.end(body)
  })
}

export type Signed = { method: string, path: string, headers?: Record<string, string>, body?: Uint8Array | string, service?: string, region?: string,
  secret?: string, key?: string, date?: Date, payload?: string | null, ns?: string }
export function aws(origin: string, { method, path, headers = {}, body = "", service = "s3", region = "us-east-1", secret = SECRET, key = ACCESS, date, payload, ns = "aws" }: Signed) {
  const url = new URL(origin + path)
  const amzDate = amz(date)
  const all: Record<string, string> = { host: headers.host ?? url.host, "x-amz-date": amzDate, "x-vibestack-namespace": ns, ...headers }
  const payloadHash = payload === undefined ? sha(body) : payload
  if (payloadHash !== null) all["x-amz-content-sha256"] = payloadHash
  const names = Object.keys(all).map(n => n.toLowerCase()).sort()
  const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), v]))
  const signature = sigV4Signature({ method, path: url.pathname, query: [...url.searchParams], headers: lower, signedHeaders: names, payloadHash: payloadHash ?? sha(body), amzDate, region, service, secret })
  return { headers: { ...lower, authorization: `AWS4-HMAC-SHA256 Credential=${key}/${amzDate.slice(0, 8)}/${region}/${service}/aws4_request, SignedHeaders=${names.join(";")}, Signature=${signature}` }, amzDate, signature, region }
}
export const s3 = (origin: string, options: Signed) => raw(origin, options.method, options.path, aws(origin, options).headers, options.body ?? "")

export function presign(origin: string, method: string, path: string, expires = 300, date = new Date()) {
  const url = new URL(origin + path)
  const amzDate = amz(date)
  url.searchParams.set("X-Amz-Algorithm", "AWS4-HMAC-SHA256")
  url.searchParams.set("X-Amz-Credential", `${ACCESS}/${amzDate.slice(0, 8)}/auto/s3/aws4_request`)
  url.searchParams.set("X-Amz-Date", amzDate)
  url.searchParams.set("X-Amz-Expires", String(expires))
  url.searchParams.set("X-Amz-SignedHeaders", "host")
  const signature = sigV4Signature({ method, path: url.pathname, query: [...url.searchParams], headers: { host: url.host }, signedHeaders: ["host"], payloadHash: "UNSIGNED-PAYLOAD", amzDate, region: "auto", service: "s3", secret: SECRET })
  url.searchParams.set("X-Amz-Signature", signature)
  return url.pathname + url.search
}

const chunks = [Buffer.alloc(70_000, "a"), Buffer.from("tail")]
export const streamedBytes = Buffer.concat(chunks)
export function streamed(origin: string, tamper: boolean) {
  const headers = { "content-encoding": "aws-chunked", "x-amz-decoded-content-length": String(chunks[0]!.length + chunks[1]!.length) }
  const signed = aws(origin, { method: "PUT", path: "/photos/streamed.txt", headers, payload: "STREAMING-AWS4-HMAC-SHA256-PAYLOAD" })
  const day = signed.amzDate.slice(0, 8)
  const key = [day, "us-east-1", "s3", "aws4_request"].reduce<Buffer>((k, part) => createHmac("sha256", k).update(part).digest(), Buffer.from("AWS4" + SECRET))
  let previous = signed.signature
  const frames = [...chunks, Buffer.alloc(0)].map(data => {
    const toSign = ["AWS4-HMAC-SHA256-PAYLOAD", signed.amzDate, `${day}/us-east-1/s3/aws4_request`, previous, sha(""), sha(data)].join("\n")
    previous = createHmac("sha256", key).update(toSign).digest("hex")
    return Buffer.concat([Buffer.from(`${data.length.toString(16)};chunk-signature=${previous}\r\n`), tamper && data.length === 4 ? Buffer.from("TAIL") : data, Buffer.from("\r\n")])
  })
  return raw(origin, "PUT", "/photos/streamed.txt", signed.headers, Buffer.concat(frames))
}

export function h2(origin: string) {
  const session = connect(origin)
  return {
    post: (path: string, headers: Record<string, string>, body: string) => new Promise<[number, string | string[] | undefined, string]>((resolve, reject) => {
      const stream = session.request({ ":method": "POST", ":path": path, ...headers })
      let text = ""
      stream.on("response", reply => stream.on("data", (chunk: Buffer) => { text += chunk.toString() }).on("end", () => resolve([Number(reply[":status"]), reply["apns-id"], text])))
      stream.on("error", reject)
      stream.end(body)
    }),
    close: () => { session.close() }
  }
}

export async function serve(html: string) {
  const app = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" })
    res.end(html)
  })
  app.listen(0, "127.0.0.1")
  await once(app, "listening")
  return { port: (app.address() as { port: number }).port, close: () => { app.close() } }
}

export const browser = () => puppeteer.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" })
export const labelText = (label: Element) => label.textContent
export const inputValue = (input: Element) => (input as HTMLInputElement).value
export const datasetToken = () => document.body.dataset.token
export const widgetResponse = () => (window as unknown as { turnstile: { getResponse(): string } }).turnstile.getResponse()
