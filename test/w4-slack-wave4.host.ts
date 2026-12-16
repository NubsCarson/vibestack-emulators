import { createHmac, randomBytes } from "node:crypto"
import { once } from "node:events"
import { connect } from "node:net"
import type { Answer, Hit } from "./journeys.host.ts"

type Json = ReturnType<typeof JSON.parse>

/** @throws {never} */
export const slackSignature = (secret: string, hit: Pick<Hit, "headers" | "body">) =>
  "v0=" + createHmac("sha256", secret).update(`v0:${String(hit.headers["x-slack-request-timestamp"])}:${hit.body}`).digest("hex")

/** @throws {never} */
export const eventsEndpoint = (secret: string, failing: () => boolean) => /** @throws {never} */ (hit: Hit): Answer => {
  if (hit.headers["x-slack-signature"] !== slackSignature(secret, hit)) return { status: 401, headers: { "content-type": "text/plain" }, body: "invalid signature" }
  const body = JSON.parse(hit.body) as Json
  if (body.type === "url_verification") return { status: 200, headers: { "content-type": "text/plain" }, body: String(body.challenge) }
  return { status: failing() ? 500 : 200, headers: { "content-type": "text/plain" }, body: "" }
}

export async function pingLink(url: string) {
  const link = new URL(url)
  const raw = connect(Number(link.port), "127.0.0.1")
  try {
    await once(raw, "connect")
    raw.write(`GET ${link.pathname}${link.search} HTTP/1.1\r\nHost: ${link.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\nSec-WebSocket-Version: 13\r\n\r\n`)
    let received = Buffer.alloc(0)
    const until = async (done: (bytes: Buffer) => boolean) => {
      while (!done(received)) received = Buffer.concat([received, (await once(raw, "data"))[0] as Buffer])
    }
    await until(bytes => bytes.includes("connection_info"))
    const start = received.length
    raw.write(Buffer.from([0x89, 0x84, 1, 2, 3, 4, 0x71 ^ 1, 0x6c ^ 2, 0x6e ^ 3, 0x67 ^ 4]))
    const frame = (opcode: number, text: string) => Buffer.concat([Buffer.from([opcode, text.length]), Buffer.from(text)])
    await until(bytes => bytes.subarray(start).includes(frame(0x8a, "qlng")) && bytes.subarray(start).includes(frame(0x89, "ping")))
    return true
  } finally {
    raw.destroy()
  }
}
