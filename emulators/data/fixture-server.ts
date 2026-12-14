import { createServer, request, type IncomingMessage } from "node:http"
import { createEmulatorServer, sendJson, type EmulatorServerConfig, type RunningEmulator } from "vibestack/emulate"

const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"]

export async function createFixtureServer<S>(config: EmulatorServerConfig<S>) {
  const server = await createEmulatorServer(config)
  const log = server.requests
  const record = log.record.bind(log)
  log.record = request => record({ ...request, headers:{}, query:{}, body:undefined })
  return server
}

function local(req: IncomingMessage) {
  const origin = req.headers.origin === undefined ? undefined : URL.parse(req.headers.origin)
  return LOOPBACK.some(host => req.headers.host === `${host}:${String(req.socket.localPort)}`) &&
    (origin === undefined || (origin !== null && ["http:", "https:"].includes(origin.protocol) && LOOPBACK.includes(origin.hostname)))
}

export async function createLocalFixtureServer<S>(config: EmulatorServerConfig<S>): Promise<RunningEmulator<S>> {
  const inner = await createFixtureServer({ ...config, options:{ ...config.options, host:"127.0.0.1", port:0 } })
  const front = createServer((req, res) => {
    if (!local(req)) {
      req.resume()
      return sendJson(res, 403, { ok:false, error:"Local requests only" })
    }
    const upstream = request({ host:"127.0.0.1", port:inner.port, method:req.method, path:req.url, agent:false, headers:{ ...req.headers, connection:"close" } }, reply => {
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
  const host = config.options?.host ?? "127.0.0.1"
  await new Promise<void>((resolve, reject) => {
    front.once("error", reject)
    front.listen(config.options?.port ?? 0, host, () => {
      front.off("error", reject)
      resolve()
    })
  })
  const address = front.address()
  const port = typeof address === "object" && address !== null ? address.port : 0
  return {
    ...inner,
    origin:`http://${host}:${String(port)}`,
    port,
    stop:async () => {
      await new Promise<void>(resolve => {
        front.close(() => resolve())
        front.closeAllConnections()
      })
      await inner.stop()
    },
  }
}
