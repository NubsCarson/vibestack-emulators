import { execFile } from "node:child_process"
import { createPrivateKey, sign } from "node:crypto"
import { once } from "node:events"
import { connect as connectH2, createServer as createH2cServer, type IncomingHttpHeaders, type ServerHttp2Stream } from "node:http2"
import { connect as connectTcp, type AddressInfo } from "node:net"
import { connect as connectTls, type TLSSocket } from "node:tls"
import { promisify } from "node:util"

const run = promisify(execFile)

export type H2Reply = { status: number, headers: IncomingHttpHeaders, body: string, trailers: IncomingHttpHeaders, alpn: string }
export type H2Call = { method?: string, path: string, headers?: Record<string, string>, body?: string, trailers?: Record<string, string>, authority?: string }

export function secureTunnel(port: number, ca: string, host: string, protocols: readonly string[], connectPort = 443) {
  return new Promise<TLSSocket>((resolve, reject) => {
    const socket = connectTcp(port, "127.0.0.1", () => socket.write(`CONNECT ${host}:${String(connectPort)} HTTP/1.1\r\nHost: ${host}:${String(connectPort)}\r\n\r\n`))
    socket.once("data", chunk => {
      if (!chunk.toString("latin1").startsWith("HTTP/1.1 200")) {
        socket.destroy()
        return reject(new Error(chunk.toString("latin1").split("\r\n")[0]))
      }
      const secure = connectTls({ socket, servername: host, ca, ALPNProtocols: [...protocols] })
      secure.once("secureConnect", () => resolve(secure))
      secure.once("error", reject)
    })
    socket.once("error", reject)
  })
}

export async function negotiated(port: number, ca: string, host: string, protocols: readonly string[]) {
  const secure = await secureTunnel(port, ca, host, protocols)
  const alpn = secure.alpnProtocol === false ? "" : secure.alpnProtocol ?? ""
  secure.destroy()
  return alpn
}

export async function h2(port: number, ca: string, host: string, call: H2Call, connectPort = 443): Promise<H2Reply> {
  const secure = await secureTunnel(port, ca, host, ["h2"], connectPort)
  const alpn = secure.alpnProtocol === false ? "" : secure.alpnProtocol ?? ""
  const session = connectH2("https://" + host, { createConnection: () => secure })
  try {
    return await new Promise<H2Reply>((resolve, reject) => {
      const stream = session.request({ ":method": call.method ?? "GET", ":path": call.path, ":authority": call.authority ?? host, ...call.headers },
        { waitForTrailers: call.trailers !== undefined })
      const chunks: Buffer[] = []
      let headers: IncomingHttpHeaders = {}
      let trailers: IncomingHttpHeaders = {}
      stream.on("wantTrailers", () => stream.sendTrailers(call.trailers ?? {}))
      stream.on("response", reply => { headers = reply })
      stream.on("trailers", sent => { trailers = sent })
      stream.on("data", (chunk: Buffer) => chunks.push(chunk))
      stream.on("end", () => resolve({ status: Number(headers[":status"] ?? 0), headers, body: Buffer.concat(chunks).toString("utf8"), trailers, alpn }))
      stream.on("error", reject)
      if (!stream.writableEnded) stream.end(call.body ?? "")
    })
  } finally {
    session.destroy()
  }
}

/** @throws {never} */
export async function startEcho() {
  const server = createH2cServer()
  server.on("stream", (stream: ServerHttp2Stream, headers: IncomingHttpHeaders) => {
    const chunks: Buffer[] = []
    let trailers: IncomingHttpHeaders = {}
    stream.on("trailers", sent => { trailers = sent })
    stream.on("data", (chunk: Buffer) => chunks.push(chunk))
    stream.on("end", () => {
      stream.respond({ ":status": 200, "content-type": "application/octet-stream", "x-echo": "yes" }, { waitForTrailers: true })
      stream.on("wantTrailers", () => stream.sendTrailers({ "x-echo-checksum": String(Buffer.concat(chunks).length), "x-echo-trailer-count": String(Object.keys(trailers).length) }))
      stream.end(JSON.stringify({ headers, trailers, body: Buffer.concat(chunks).toString("utf8") }))
    })
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const port = (server.address() as AddressInfo).port
  return { origin: `http://127.0.0.1:${String(port)}`, stop: () => new Promise<void>(resolve => server.close(() => resolve())) }
}

export function providerToken(privateKey: string, kid: string, iss: string, iat = Math.floor(Date.now() / 1000)) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")
  const input = encode({ alg: "ES256", kid }) + "." + encode({ iss, iat })
  return input + "." + sign("sha256", Buffer.from(input), { key: createPrivateKey(privateKey), dsaEncoding: "ieee-p1363" }).toString("base64url")
}

export async function curlVersion(front: string, caFile: string, url: string) {
  const { stdout } = await run("curl", ["-sS", "--max-time", "20", "--noproxy", "", "--proxy", front, "--cacert", caFile, "-o", "/dev/null", "-w", "%{http_version} %{http_code}", url],
    { env: { PATH: process.env.PATH ?? "" } })
  const [version = "", code = "0"] = stdout.split(" ")
  return { version, status: Number(code) }
}
