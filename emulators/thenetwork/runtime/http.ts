import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { pipeline } from "node:stream/promises";
import { nodeReadable } from "./streams.ts";

export interface HttpServer {
  readonly port: number;
  readonly hostname: string;
  readonly url: URL;
  requestIP(request: Request): AddressInfo | null;
  upgrade(request: Request, options: {data: unknown; headers?: HeadersInit}): boolean;
  publish(topic: string, message: string): void;
  stop(force?: boolean): Promise<void>;
}

export function assertLoopbackHost(host: string): void {
  if (!["127.0.0.1", "::1", "localhost"].includes(host)) {
    throw new Error("The emulator only listens on loopback");
  }
}

async function readBody(message: IncomingMessage) {
  const limit = 128 * 1024 * 1024;
  if (Number(message.headers["content-length"]) > limit) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const value of message.iterator({ destroyOnReturn: false })) {
    const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function writeResponse(response: Response, out: ServerResponse, head: boolean) {
  out.statusCode = response.status;
  for (const [key, value] of response.headers) {
    if (key !== "set-cookie") out.setHeader(key, value);
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length) out.setHeader("set-cookie", cookies);
  if (head || !response.body) out.end();
  else await pipeline(nodeReadable(response.body), out);
}

export async function serveHttp(options: {
  hostname: string;
  port: number;
  idleTimeout?: number;
  fetch(request: Request): Response | Promise<Response>;
}): Promise<HttpServer> {
  const { hostname, port } = options;
  assertLoopbackHost(hostname);
  const peers = new WeakMap<Request, AddressInfo>();
  const http = createServer((incoming, out) => {
    void (async () => {
      const method = incoming.method ?? "GET";
      const host = incoming.headers.host ?? url.host;
      if (!host || /[\s/?#@\\]/.test(host) || !URL.canParse(`http://${host}/`)) {
        out.setHeader("Connection", "close");
        incoming.resume();
        return writeResponse(new Response("Bad Request", { status: 400 }), out, method === "HEAD");
      }
      const body = method !== "GET" && method !== "HEAD" ? await readBody(incoming) : undefined;
      if (body === null) {
        out.setHeader("Connection", "close");
        incoming.resume();
        return writeResponse(new Response("Request body too large", { status: 413 }), out, false);
      }
      const abort = new AbortController();
      out.once("close", () => { if (!out.writableEnded) abort.abort(); });
      const path = incoming.url?.startsWith("/") ? incoming.url : "/";
      const request = new Request(`http://${host}${path}`, {
        method,
        headers: incoming.headers as HeadersInit,
        signal: abort.signal,
        ...(body?.length ? { body: new Uint8Array(body) } : {}),
      });
      const { remoteAddress, remotePort, remoteFamily } = incoming.socket;
      if (remoteAddress && remotePort !== undefined) {
        peers.set(request, { address: remoteAddress, port: remotePort, family: remoteFamily ?? "IPv4" });
      }
      await writeResponse(await options.fetch(request), out, method === "HEAD");
    })().catch(() => {
      if (out.headersSent) out.destroy();
      else { out.statusCode = 500; out.end("Internal Server Error"); }
    });
  });
  http.keepAliveTimeout = (options.idleTimeout ?? 10) * 1000;
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(port, hostname, () => {
      http.off("error", reject);
      resolve();
    });
  });
  const address = http.address() as AddressInfo;
  const url = new URL(`http://${hostname === "::1" ? "[::1]" : hostname}:${address.port}/`);
  let closing: Promise<void> | undefined;
  return {
    hostname, port: address.port, url,
    requestIP: request => peers.get(request) ?? null,
    upgrade: () => false,
    publish: () => {},
    stop(force = false) {
      closing ??= new Promise<void>((resolve, reject) => http.close(error => error ? reject(error) : resolve()));
      if (force) http.closeAllConnections();
      return closing;
    },
  };
}
