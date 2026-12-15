import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http"
import { sendJson } from "vibestack/emulate"

export async function listenLocalFront(innerPort: number, host: string, port: number, local: (req: IncomingMessage) => boolean, intercept?: (req: IncomingMessage, res: ServerResponse) => boolean) {
  const front = createServer((req, res) => {
    if (!local(req)) {
      req.resume()
      return sendJson(res, 403, { ok:false, error:"Local requests only" })
    }
    if (intercept?.(req, res)) return req.resume()
    const upstream = request({ host:"127.0.0.1", port:innerPort, method:req.method, path:req.url, agent:false, headers:{ ...req.headers, connection:"close" } }, reply => {
      res.writeHead(reply.statusCode ?? 502, Object.fromEntries(Object.entries(reply.headers).filter(([name]) => name !== "connection" && name !== "keep-alive")))
      reply.pipe(res)
    })
    upstream.on("error", () => {
      if (res.headersSent) res.destroy()
      else sendJson(res, 502, { ok:false, error:"upstream_unavailable" })
    })
    res.on("close", () => {
      if (!res.writableFinished) upstream.destroy()
    })
    req.pipe(upstream)
  })
  await new Promise<void>((resolve, reject) => {
    front.once("error", reject)
    front.listen(port, host, () => {
      front.off("error", reject)
      resolve()
    })
  })
  const address = front.address()
  return {
    port: typeof address === "object" && address !== null ? address.port : 0,
    close: () => new Promise<void>(resolve => {
      front.close(() => resolve())
      front.closeAllConnections()
    }),
  }
}
