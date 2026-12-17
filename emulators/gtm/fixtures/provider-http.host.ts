import { request, type IncomingMessage, type ServerResponse } from "node:http";

/** @throws {never} */
export function proxyTo(upstream: URL, req: IncomingMessage, res: ServerResponse, path: string): void {
  req.pipe(request({ host: upstream.hostname, port: upstream.port, method: req.method, path, headers: { ...req.headers, host: upstream.host } },
    reply => {
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    }).once("error", () => res.destroy()));
}
