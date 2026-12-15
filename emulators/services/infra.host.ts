import { createECDH, createHash, createHmac, createPrivateKey, createPublicKey, timingSafeEqual, verify, type KeyObject } from "node:crypto";
import { createServer as createHttpServer, request, type IncomingHttpHeaders, type OutgoingHttpHeaders } from "node:http";
import { createServer as createHttp2Server } from "node:http2";
import { createServer as createTcpServer, type AddressInfo, type Socket } from "node:net";
import { Duplex, type Readable, type Writable } from "node:stream";
import type { EmulatorOptions, RunningEmulator } from "vibestack/emulate";

export type Jwt = { header: Record<string, unknown>; claims: Record<string, unknown>; input: string; signature: Buffer };

/** @throws {never} */
export const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
/** @throws {never} */
export const hmacSha256 = (secret: string, input: string) => createHmac("sha256", secret).update(input).digest();
/** @throws {never} */
export const safeEqual = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
/** @throws {never} */
export const safeEqualText = (a: string, b: string) => safeEqual(Buffer.from(a), Buffer.from(b));
/** @throws {never} */
export const base64url = (data: string | Uint8Array) => Buffer.from(data).toString("base64url");
/** @throws {never} */
export const fromBase64url = (text: string) => Buffer.from(text, "base64url");

/** @throws {never} */
export function signingKey(secret: string, parts: readonly string[]): Buffer {
  return parts.reduce<Buffer>((k, part) => createHmac("sha256", k).update(part).digest(), Buffer.from("AWS4" + secret));
}

/** @throws {never} */
export const hmacHex = (key: Buffer, data: string) => createHmac("sha256", key).update(data).digest("hex");

export function verifyJwt(jwt: Jwt, key: KeyObject | string): boolean {
  const alg = jwt.header.alg;
  if (alg === "HS256") return typeof key === "string" && safeEqual(hmacSha256(key, jwt.input), jwt.signature);
  if (typeof key === "string") return false;
  if (alg === "RS256") return verify("sha256", Buffer.from(jwt.input), key, jwt.signature);
  if (alg === "ES256") return verify("sha256", Buffer.from(jwt.input), { key, dsaEncoding: "ieee-p1363" }, jwt.signature);
  return false;
}

export function seededP256(seed: string): { privateKey: KeyObject; publicKey: KeyObject } {
  const d = createHash("sha256").update(seed).digest();
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(d);
  const point = ecdh.getPublicKey();
  const jwk = { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") };
  return { privateKey: createPrivateKey({ key: { ...jwk, d: d.toString("base64url") }, format: "jwk" }), publicKey: createPublicKey({ key: jwk, format: "jwk" }) };
}

const hopByHop = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "host", "http2-settings", "te"]);
type Incoming = Readable & { headers: IncomingHttpHeaders; method?: string; url?: string };
type Outgoing = Writable & { headersSent: boolean; writeHead(status: number, headers: OutgoingHttpHeaders): unknown };

export async function servePriorKnowledgeHttp2<S>(options: EmulatorOptions, start: (inner: EmulatorOptions) => Promise<RunningEmulator<S>>): Promise<RunningEmulator<S>> {
  const inner = await start({ ...options, host: "127.0.0.1", port: 0 });
  const sockets = new Set<Socket>();
  let port = 0;
  const forward = (req: Incoming, res: Outgoing) => {
    const authority = String(req.headers[":authority"] ?? req.headers.host ?? "");
    const suffix = ":" + String(port);
    const host = authority.endsWith(suffix) ? authority.slice(0, -suffix.length) + ":" + String(inner.port) : "invalid";
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !name.startsWith(":") && !hopByHop.has(name)));
    const upstream = request({ host: "127.0.0.1", port: inner.port, method: req.method, path: req.url, headers: { ...headers, host } }, (reply) => {
      res.writeHead(reply.statusCode ?? 502, Object.fromEntries(Object.entries(reply.headers).filter(([name]) => !hopByHop.has(name))));
      reply.pipe(res);
    });
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502, {});
      res.end();
    });
    req.pipe(upstream);
  };
  const [http1, http2] = [createHttpServer(forward), createHttp2Server(forward)];
  const front = createTcpServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.once("data", (chunk: Buffer) => {
      socket.pause();
      if (chunk.subarray(0, 4).toString("latin1") !== "PRI ") {
        socket.unshift(chunk);
        http1.emit("connection", socket);
        socket.resume();
        return;
      }
      const tunnel = new Duplex({
        read: () => { socket.resume(); },
        write: (data: Buffer, _encoding, done) => { socket.write(data, done); },
        final: (done) => { socket.end(done); },
        destroy: (error, done) => { socket.destroy(error ?? undefined); done(error); },
      });
      tunnel.push(chunk);
      socket.on("data", (data: Buffer) => { if (!tunnel.push(data)) socket.pause(); }).on("end", () => tunnel.push(null)).on("close", () => tunnel.destroy());
      http2.emit("connection", tunnel);
    });
  });
  await new Promise<void>((resolve, reject) => front.once("error", reject).listen(options.port ?? 0, options.host ?? "127.0.0.1", resolve));
  port = (front.address() as AddressInfo).port;
  return {
    ...inner, port, origin: inner.origin.replace(/:\d+$/, ":" + String(port)),
    stop: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => front.close(resolve));
      await inner.stop();
    },
  };
}
