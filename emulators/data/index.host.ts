import { createHash } from "node:crypto"
import { once } from "node:events"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"

/** @throws {never} */
export const sha1 = (text: string) => createHash("sha1").update(text).digest("hex")

/** @throws {never} */
export const base64 = (text: string) => Buffer.from(text).toString("base64")

export async function listen(port: number, handle: (req: IncomingMessage, res: ServerResponse) => unknown) {
  const server = createServer(handle)
  server.listen(port, "127.0.0.1")
  await once(server, "listening")
  const close = async () => {
    if (!server.listening) return false
    const stopped = once(server, "close")
    server.close()
    server.closeAllConnections()
    await stopped
    return true
  }
  return { address: server.address(), close }
}
