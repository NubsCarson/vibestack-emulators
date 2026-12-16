import { randomBytes } from "node:crypto"
import { request } from "node:http"

export function upgrade(origin: string, path: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number, text: string }>((resolve, reject) => {
    const req = request(origin + path, { headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": randomBytes(16).toString("base64"), ...headers } })
    req.on("response", async res => {
      const chunks: Buffer[] = []
      for await (const chunk of res) chunks.push(chunk as Buffer)
      resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") })
    })
    req.on("upgrade", (_res, socket) => {
      socket.destroy()
      resolve({ status: 101, text: "" })
    })
    req.on("error", reject)
    req.end()
  })
}
