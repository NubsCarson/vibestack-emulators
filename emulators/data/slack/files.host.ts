import { type IncomingMessage, type ServerResponse, createServer } from "node:http"
import { sendBytes } from "vibestack/emulate"

/** @throws {never} */
export const sendText = (res: ServerResponse, status: number, body: string) => sendBytes(res, status, Buffer.from(body), "text/plain; charset=utf-8")

/** @throws {never} */
export async function readLimited(req: IncomingMessage, limit: number): Promise<Uint8Array | undefined> {
  const chunks: Buffer[] = []
  const declared = Number(req.headers["content-length"] ?? 0) || 0
  let size = 0
  if (declared <= limit) for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size <= limit) chunks.push(chunk)
  }
  return Math.max(declared, size) > limit ? undefined : Buffer.concat(chunks)
}

/** @throws {never} */
export function refuseLarge(req: IncomingMessage, res: ServerResponse) {
  res.once("finish", () => req.complete || req.socket.destroy())
  res.setHeader("connection", "close")
  sendText(res, 413, "Request Entity Too Large")
}

/** @throws {never} */
export async function filePart(form: FormData | undefined): Promise<Uint8Array | undefined> {
  const part = form ? [...form.values()].find(value => value instanceof File) : undefined
  return part instanceof File ? Buffer.from(await part.arrayBuffer()) : undefined
}

/** @throws {never} */
export async function listenUploads(receive: (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
  const server = createServer((req, res) => void receive(req, res).catch(() => res.headersSent ? res.destroy() : sendText(res, 400, "Bad Request")))
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  return {
    origin: `http://127.0.0.1:${String(typeof address === "object" && address ? address.port : 0)}`,
    stop: () => new Promise<void>(resolve => {
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
}
