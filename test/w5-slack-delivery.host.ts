import { once } from "node:events"
import { createServer, request } from "node:http"
import type { AddressInfo } from "node:net"
import type { Hit } from "./journeys.host.ts"
import { slackSignature } from "./w4-slack-wave4.host.ts"

export type Outcome = "ok" | "fail" | "drop" | "hang" | "refuse" | "redirect"

export async function callbackEndpoint(secret: string, outcomes: Outcome[]) {
  const hits: Hit[] = []
  const waiting: { ready: () => boolean, resolve: () => void }[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const hit = { method: req.method ?? "GET", path: req.url ?? "/", headers: req.headers, body: Buffer.concat(chunks).toString("utf8") }
    const parsed = JSON.parse(hit.body) as { type?: string, challenge?: string }
    if (hit.headers["x-slack-signature"] !== slackSignature(secret, hit)) res.writeHead(401).end()
    else if (parsed.type === "url_verification") res.writeHead(200, { "content-type": "text/plain" }).end(String(parsed.challenge))
    else {
      hits.push(hit)
      const outcome = outcomes.shift() ?? "ok"
      if (outcome === "drop") req.socket.destroy()
      else if (outcome === "refuse") res.writeHead(500, { "content-type": "text/plain", "x-slack-no-retry": "1" }).end("")
      else if (outcome === "redirect") res.writeHead(302, { location: `http://${req.headers.host ?? ""}/next` }).end("")
      else if (outcome !== "hang") res.writeHead(outcome === "ok" ? 200 : 503, { "content-type": "text/plain" }).end("")
    }
    for (const waiter of waiting.filter(w => w.ready())) {
      waiting.splice(waiting.indexOf(waiter), 1)
      waiter.resolve()
    }
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/slack/events`,
    hits,
    until: (count: number) => hits.length >= count ? Promise.resolve() : new Promise<void>(resolve => waiting.push({ ready: () => hits.length >= count, resolve })),
    close: async () => {
      server.closeAllConnections()
      server.close()
      await once(server, "close")
    },
  }
}

export function openUpload(url: string, length: number) {
  const req = request(url, { method: "PUT", headers: { "content-length": String(length), expect: "100-continue" } })
  const continued = new Promise<void>(resolve => req.once("continue", () => resolve()))
  const answered = new Promise<number>(resolve => {
    req.once("response", res => (res.resume(), resolve(res.statusCode ?? 0)))
    req.on("error", () => resolve(0))
  })
  req.flushHeaders()
  return {
    started: Promise.race([continued.then(() => 100), answered]),
    answered,
    close: () => req.destroy(),
  }
}
