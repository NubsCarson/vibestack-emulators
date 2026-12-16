import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import type { Hit } from "./journeys.host.ts"
import { slackSignature } from "./w4-slack-wave4.host.ts"

export type Outcome = "ok" | "fail" | "drop"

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
      else res.writeHead(outcome === "ok" ? 200 : 503, { "content-type": "text/plain" }).end("")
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
