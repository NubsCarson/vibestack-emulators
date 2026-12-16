import { execFile } from "node:child_process"
import { createHash, createPublicKey, createVerify, randomBytes, verify, X509Certificate } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { connect as connectTcp } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { connect as connectTls, createServer as createTlsServer, type TLSSocket } from "node:tls"
import { promisify } from "node:util"

const run = promisify(execFile)

export type Stoppable = { origin: string, stop?: () => Promise<void>, close?: () => Promise<void> }

/** @throws {never} */
export async function startGithub(): Promise<Stoppable> {
  const platform = "../emulators/platform/serve.mjs"
  const { startPlatform } = await import(platform) as { startPlatform: (service: string, port: number) => Promise<Stoppable> }
  return startPlatform("github", 0)
}

export const stopServer = async (server: Stoppable) => { await (server.stop ?? server.close)?.() }

export function caDirectory(ca: string) {
  const dir = mkdtempSync(join(tmpdir(), "tls-front-"))
  const file = join(dir, "ca.pem")
  writeFileSync(file, ca)
  return { file, remove: () => rmSync(dir, { recursive: true, force: true }) }
}

export async function client(front: string, caFile: string, script: string, env: Record<string, string> = {}, trust = true) {
  const { stdout } = await run(process.execPath, ["--input-type=module", "-e", script], {
    env: { PATH: process.env.PATH ?? "", HTTPS_PROXY: front, NODE_USE_ENV_PROXY: "1", ...(trust ? { NODE_EXTRA_CA_CERTS: caFile } : {}), ...env }
  })
  return JSON.parse(stdout) as Record<string, unknown>
}

export function exchange(port: number, request: string) {
  return new Promise<string>((resolve, reject) => {
    const socket = connectTcp(port, "127.0.0.1", () => socket.write(request))
    let text = ""
    socket.on("data", chunk => { text += chunk.toString("latin1") })
    socket.on("end", () => resolve(text))
    socket.on("error", reject)
  })
}

export function tunnel(port: number, ca: string, host: string, servername = host) {
  return new Promise<TLSSocket>((resolve, reject) => {
    const socket = connectTcp(port, "127.0.0.1", () => socket.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`))
    socket.once("data", chunk => {
      if (!chunk.toString("latin1").startsWith("HTTP/1.1 200")) return reject(new Error(chunk.toString("latin1")))
      const secure = connectTls({ socket, servername, ca })
      secure.once("secureConnect", () => resolve(secure))
      secure.once("error", reject)
    })
    socket.once("error", reject)
  })
}

export function peer(secure: TLSSocket, ca: string) {
  const leaf = new X509Certificate(secure.getPeerX509Certificate()?.raw ?? Buffer.alloc(0))
  return { subjectAltName: leaf.subjectAltName, issued: leaf.checkIssued(new X509Certificate(ca)), authorized: secure.authorized }
}

export function direct(port: number, ca: string) {
  return new Promise<string>((resolve, reject) => {
    const socket = connectTls({ host: "127.0.0.1", port, servername: "api.github.com", ca }, () =>
      socket.write("GET /health HTTP/1.1\r\nHost: api.github.com\r\nConnection: close\r\n\r\n"))
    let text = ""
    socket.on("data", chunk => { text += chunk.toString() })
    socket.on("end", () => resolve(text))
    socket.on("error", reject)
  })
}

/** @throws {never} */
export const websocketKey = () => randomBytes(16).toString("base64")
export const websocketAccept = (key: string) => createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")

export function handshake(secure: TLSSocket, query: string, key: string) {
  return new Promise<string>(resolve => {
    secure.write(`GET /tts/websocket?${query} HTTP/1.1\r\nHost: api.cartesia.ai\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`)
    secure.once("data", chunk => resolve(chunk.toString("latin1")))
  })
}

export const isCa = (pem: string) => new X509Certificate(pem).ca

export function attempt(authority: { leafKey: string, leafPem: (host: string) => string, caPem: string }, host: string) {
  return new Promise<string>(resolve => {
    const server = createTlsServer({ key: authority.leafKey, cert: authority.leafPem(host) }, socket => socket.end())
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port
      const socket = connectTls({ host: "127.0.0.1", port, servername: host, ca: authority.caPem }, () => {
        socket.destroy()
        server.close()
        resolve("trusted")
      })
      socket.on("error", error => {
        server.close()
        resolve(error.message)
      })
    })
  })
}

export const segment = (text: string) => JSON.parse(Buffer.from(text, "base64url").toString()) as Record<string, unknown>
export const jwkVerifies = (input: string, jwk: unknown, signature: string) =>
  verify("RSA-SHA256", Buffer.from(input), createPublicKey({ key: jwk as never, format: "jwk" }), Buffer.from(signature, "base64url"))
export const pemVerifies = (input: string, pem: string, signature: string) => createVerify("RSA-SHA256").update(input).verify(pem, signature, "base64url")
export function certificateOf(pem: string) {
  const cert = new X509Certificate(pem)
  return { subject: cert.subject, keyType: cert.publicKey.asymmetricKeyType }
}
/** @throws {never} */
export const randomBase64 = (size: number) => randomBytes(size).toString("base64")
/** @throws {never} */
export const byteLength = (base64: string) => Buffer.from(base64, "base64").length
