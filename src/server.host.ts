import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { createServer as secureServer } from "node:https"
import { readFileSync } from "node:fs"
import { once } from "node:events"

export type Tls = { cert: Buffer, key: Buffer }

export const sourceBytes = (files: string[]): Uint8Array => Buffer.concat(files.map(file => readFileSync(new URL(file, import.meta.url))))
export const sourceText = (files: string[]) => files.map(file => readFileSync(new URL(file, import.meta.url), "utf8")).join("\n")

export async function requestBody(req: IncomingMessage, limit: number) {
  let text = ""
  for await (const chunk of req.setEncoding("utf8")) {
    text += chunk
    if (text.length > limit) return undefined
  }
  return text
}

export async function listen(port: number, tls: Tls | undefined, serve: (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
  const server = tls ? secureServer(tls, serve) : createServer(serve)
  server.listen(port, "127.0.0.1")
  await once(server, "listening")
  const bound = server.address()
  if (!bound || typeof bound === "string") throw new Error("Expected a loopback port.")
  return {
    port: bound.port,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
      server.closeAllConnections()
    })
  }
}
