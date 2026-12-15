import { once } from "node:events"
import { createServer, request, type IncomingHttpHeaders } from "node:http"
import type { AddressInfo } from "node:net"

export type Hook = { headers: IncomingHttpHeaders, body: string }
export type Parsed = ReturnType<typeof JSON.parse>

export async function receiver() {
  const received: Hook[] = []
  const waiting: [(hook: Hook) => boolean, (hook: Hook) => void][] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on("data", chunk => chunks.push(chunk))
    req.on("end", () => {
      const hook = { headers: req.headers, body: Buffer.concat(chunks).toString("utf8") }
      received.push(hook)
      res.writeHead(200).end()
      for (const entry of waiting.splice(0)) if (entry[0](hook)) entry[1](hook); else waiting.push(entry)
    })
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/hooks`, received,
    until: (match: (event: Parsed) => boolean) => {
      const matches = (hook: Hook) => match(JSON.parse(hook.body))
      const found = received.find(matches)
      return found ? Promise.resolve(found) : new Promise<Hook>(resolve => waiting.push([matches, resolve]))
    },
    close: () => {
      server.closeAllConnections()
      return new Promise(resolve => server.close(resolve))
    }
  }
}

export function foreignHost(origin: string, path: string) {
  const { port } = new URL(origin)
  return new Promise<number>((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, headers: { host: "payments.example.com" } }, res => {
      res.resume()
      resolve(res.statusCode ?? 0)
    }).on("error", reject).end()
  })
}
