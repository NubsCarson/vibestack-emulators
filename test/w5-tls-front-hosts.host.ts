import { execFile } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { tunnel } from "./w4-tls-front-wave4.host.ts"

const run = promisify(execFile)

export type Curled = { status: number, headers: Record<string, string>, body: string, redirect: string }
export type CurlCall = { method?: string, headers?: Record<string, string>, body?: string }

export async function curl(front: string, caFile: string, url: string, call: CurlCall = {}): Promise<Curled> {
  const dir = mkdtempSync(join(tmpdir(), "curl-"))
  try {
    const args = ["-sS", "--max-time", "20", "--noproxy", "", "--proxy", front, "--cacert", caFile, "-o", join(dir, "body"), "-D", join(dir, "head"),
      "-w", "%{http_code} %{redirect_url}", ...(call.method === "HEAD" ? ["-I"] : call.method ? ["-X", call.method] : []),
      ...Object.entries(call.headers ?? {}).flatMap(([name, value]) => ["-H", `${name}: ${value}`]), ...(call.body === undefined ? [] : ["--data-raw", call.body]), url]
    const { stdout } = await run("curl", args, { env: { PATH: process.env.PATH ?? "" } })
    const [code = "0", redirect = ""] = stdout.split(" ")
    const blocks = readFileSync(join(dir, "head"), "latin1").split(/\r\n\r\n/).filter(Boolean)
    const headers = Object.fromEntries((blocks.at(-1) ?? "").split("\r\n").slice(1).map(line => {
      const at = line.indexOf(":")
      return [line.slice(0, at).toLowerCase(), line.slice(at + 1).trim()]
    }))
    return { status: Number(code), headers, body: existsSync(join(dir, "body")) ? readFileSync(join(dir, "body"), "utf8") : "", redirect }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function curlRefused(front: string, caFile: string, url: string) {
  return run("curl", ["-sS", "--max-time", "20", "--noproxy", "", "--proxy", front, "--cacert", caFile, "-o", "/dev/null", url], { env: { PATH: process.env.PATH ?? "" } })
    .then(() => "connected", (error: { stderr?: string }) => error.stderr ?? "failed")
}

const frame = (text: string) => {
  const payload = Buffer.from(text)
  const mask = randomBytes(4)
  const head = payload.length < 126 ? Buffer.from([0x81, 0x80 | payload.length]) : Buffer.from([0x81, 0x80 | 126, payload.length >> 8, payload.length & 255])
  return Buffer.concat([head, mask, payload.map((byte, index) => byte ^ (mask[index % 4] ?? 0))])
}

export async function websocketRpc(port: number, ca: string, host: string, path: string, message: string) {
  const secure = await tunnel(port, ca, host)
  const key = randomBytes(16).toString("base64")
  return new Promise<{ head: string, reply: string }>((resolve, reject) => {
    let seen = Buffer.alloc(0)
    let head = ""
    const finish = (reply: string) => {
      secure.destroy()
      resolve({ head, reply })
    }
    secure.on("data", (chunk: Buffer) => {
      seen = Buffer.concat([seen, chunk])
      if (!head) {
        const end = seen.indexOf("\r\n\r\n")
        if (end < 0) return
        head = seen.subarray(0, end).toString("latin1")
        seen = seen.subarray(end + 4)
        if (!head.startsWith("HTTP/1.1 101")) return finish("")
        secure.write(frame(message))
      }
      const length = (seen[1] ?? 0) & 127
      const offset = length === 126 ? 4 : 2
      const size = length === 126 ? seen.readUInt16BE(2) : length
      if (seen.length >= offset + size) finish(seen.subarray(offset, offset + size).toString())
    })
    secure.on("error", reject)
    secure.on("end", () => finish(""))
    secure.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`)
  })
}

/** @throws {never} */
export function parsed(text: string): ReturnType<typeof JSON.parse> {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
