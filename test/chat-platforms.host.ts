import { createPublicKey, verify } from "node:crypto"
import type { Answer, Hit } from "./journeys.host.ts"

type Json = Awaited<ReturnType<Response["json"]>>

/** @throws {never} */
export const reply = (status: number, body?: unknown): Answer => ({ status, headers: { "content-type": "application/json" }, body: body === undefined ? "" : JSON.stringify(body) })

export function signedEndpoint(verifyKey: string) {
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(verifyKey, "hex").toString("base64url") }, format: "jwk" })
  /** @throws {never} */
  return (hit: Hit) => {
    const valid = verify(null, Buffer.from(String(hit.headers["x-signature-timestamp"]) + hit.body), key, Buffer.from(String(hit.headers["x-signature-ed25519"]), "hex"))
    if (!valid) return reply(401, { error: "invalid request signature" })
    const interaction = JSON.parse(hit.body) as Json
    return reply(200, interaction.type === 1 ? { type: 1 } : { type: 4, data: { content: "pong over HTTP" } })
  }
}

/** @throws {never} */
export const echoBot = (failing: () => boolean) => /** @throws {never} */ (hit: Hit) => {
  if (failing()) return reply(500, { error: "down" })
  const update = JSON.parse(hit.body) as Json
  return reply(200, update.message ? { method: "sendMessage", chat_id: update.message.chat.id, text: "echo: " + update.message.text } : {})
}

/** @throws {never} */
export function png() {
  const png = Buffer.alloc(33)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png)
  png.writeUInt32BE(13, 8)
  png.write("IHDR", 12, "latin1")
  png.writeUInt32BE(640, 16)
  png.writeUInt32BE(480, 20)
  return new Uint8Array(png)
}

export function eventStream(response: Response) {
  if (!response.body) throw new Error("Event stream not available")
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ""
  return async () => {
    for (;;) {
      const end = pending.indexOf("\n\n")
      if (end === -1) {
        const { value, done } = await reader.read()
        if (done) return null
        pending += decoder.decode(value, { stream: true })
        continue
      }
      const block = pending.slice(0, end)
      pending = pending.slice(end + 2)
      if (block.startsWith(":")) continue
      const [id, event, data] = block.split("\n")
      return { id: id.slice(4), event: event.slice(7), data: JSON.parse(data.slice(6)) as Json }
    }
  }
}
