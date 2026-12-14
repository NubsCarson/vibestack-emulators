import { createECDH, createHash, createHmac, createPrivateKey, createPublicKey, timingSafeEqual, verify, type KeyObject } from "node:crypto";
import { createServer as createHttpServer, request, type IncomingHttpHeaders, type OutgoingHttpHeaders, type ServerResponse } from "node:http";
import { createServer as createHttp2Server } from "node:http2";
import { createServer as createTcpServer, type AddressInfo, type Socket } from "node:net";
import { Duplex, type Readable, type Writable } from "node:stream";
import { asRecord, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";

export const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
export const digestId = (seed: string, length = 32) => sha256(seed).slice(0, length);
export const nowSeconds = () => Math.floor(Date.now() / 1000);

export function isLoopbackHost(req: ParsedRequest, res: ServerResponse, subdomains = false): boolean {
  const port = String(res.socket?.localPort ?? "");
  const host = (req.headers.host ?? "").toLowerCase();
  const name = host.endsWith(":" + port) ? host.slice(0, -port.length - 1) : "";
  return ["127.0.0.1", "localhost", "[::1]"].includes(name) || (subdomains && /^[a-z0-9][a-z0-9.-]*\.localhost$/.test(name));
}

export const isLoopbackUrl = (value: unknown) => {
  if (typeof value !== "string" || !URL.canParse(value)) return false;
  const url = new URL(value);
  return ["http:", "https:"].includes(url.protocol) && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
};

export type Jwt = { header: Record<string, unknown>; claims: Record<string, unknown>; input: string; signature: Buffer };

export function encodeJwt(header: Record<string, unknown>, claims: Record<string, unknown>, sign: (input: string) => Buffer): string {
  const input = [header, claims].map((part) => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".");
  return input + "." + sign(input).toString("base64url");
}

export function decodeJwt(token: string | undefined): Jwt | undefined {
  const parts = token?.split(".") ?? [];
  if (parts.length !== 3 || parts.some((part) => !/^[\w-]*$/.test(part))) return undefined;
  try {
    const [header, claims] = parts.slice(0, 2).map((part) => asRecord(JSON.parse(Buffer.from(part, "base64url").toString("utf8"))));
    return header && claims ? { header, claims, input: parts[0] + "." + parts[1], signature: Buffer.from(parts[2] ?? "", "base64url") } : undefined;
  } catch {
    return undefined;
  }
}

export const hmacSha256 = (secret: string, input: string) => createHmac("sha256", secret).update(input).digest();

export const safeEqual = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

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

const awsEncode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

export type SigV4Input = {
  readonly method: string;
  readonly path: string;
  readonly query: readonly (readonly [string, string])[];
  readonly headers: Readonly<Record<string, string>>;
  readonly signedHeaders: readonly string[];
  readonly payloadHash: string;
  readonly amzDate: string;
  readonly region: string;
  readonly service: string;
  readonly secret: string;
};

export function sigV4Signature(input: SigV4Input): string {
  const uri = input.path.split("/").map((segment) => awsEncode(decodeURIComponentSafe(segment))).join("/");
  const query = input.query.map(([k, v]) => [awsEncode(k), awsEncode(v)] as const)
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0)).map(([k, v]) => k + "=" + v).join("&");
  const headers = input.signedHeaders.map((name) => name + ":" + (input.headers[name] ?? "").trim().replace(/\s+/g, " ") + "\n").join("");
  const canonical = [input.method, uri || "/", query, headers, input.signedHeaders.join(";"), input.payloadHash].join("\n");
  const scope = [input.amzDate.slice(0, 8), input.region, input.service, "aws4_request"].join("/");
  const toSign = ["AWS4-HMAC-SHA256", input.amzDate, scope, sha256(canonical)].join("\n");
  const key = [input.amzDate.slice(0, 8), input.region, input.service, "aws4_request"]
    .reduce<Buffer>((k, part) => createHmac("sha256", k).update(part).digest(), Buffer.from("AWS4" + input.secret));
  return createHmac("sha256", key).update(toSign).digest("hex");
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export type SigV4Failure = "missing" | "malformed" | "unknownKey" | "skew" | "expired" | "mismatch" | "contentHash";
export type SigV4Grant = {
  readonly accessKeyId: string;
  readonly region: string;
  readonly payloadHash: string;
  readonly amzDate: string;
  readonly presigned: boolean;
  readonly signature: string;
  readonly signingKey: Buffer;
  readonly scope: string;
};

const amzTime = (value: string | undefined) => {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value ?? "");
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) : undefined;
};

export function verifySigV4(req: ParsedRequest, service: string, secretFor: (accessKeyId: string) => string | undefined, bodyHash: string | undefined):
  SigV4Grant | SigV4Failure {
  const params = req.url.searchParams;
  const presigned = params.has("X-Amz-Algorithm");
  let credential: string | undefined;
  let signedHeaders: string | undefined;
  let signature: string | undefined;
  let amzDate: string | undefined;
  let payloadHash: string;
  if (presigned) {
    if (params.get("X-Amz-Algorithm") !== "AWS4-HMAC-SHA256") return "malformed";
    [credential, signedHeaders, signature, amzDate] = ["Credential", "SignedHeaders", "Signature", "Date"].map((k) => params.get("X-Amz-" + k) ?? undefined);
    const expires = Number(params.get("X-Amz-Expires"));
    const issued = amzTime(amzDate);
    if (!Number.isInteger(expires) || expires < 1 || expires > 604800 || issued === undefined) return "malformed";
    if (Date.now() > issued + expires * 1000) return "expired";
    if (issued - Date.now() > 900_000) return "skew";
    payloadHash = req.headers["x-amz-content-sha256"] ?? "UNSIGNED-PAYLOAD";
  } else {
    const auth = req.headers.authorization;
    if (!auth) return "missing";
    const m = /^AWS4-HMAC-SHA256 Credential=([^,\s]+),\s*SignedHeaders=([^,\s]+),\s*Signature=([0-9a-f]{64})$/.exec(auth.trim());
    if (!m) return "malformed";
    [, credential, signedHeaders, signature] = m;
    amzDate = req.headers["x-amz-date"];
    const issued = amzTime(amzDate);
    if (issued === undefined) return "malformed";
    if (Math.abs(Date.now() - issued) > 900_000) return "skew";
    const declared = req.headers["x-amz-content-sha256"];
    payloadHash = declared ?? bodyHash ?? "";
    if (!payloadHash) return "contentHash";
    if (/^[0-9a-f]{64}$/.test(payloadHash) && payloadHash !== sha256(req.rawBytes)) return "contentHash";
  }
  const scope = credential?.split("/") ?? [];
  const [accessKeyId = "", day, region = "", scopeService, terminator] = scope;
  if (scope.length !== 5 || terminator !== "aws4_request" || !signedHeaders || !signature || !amzDate) return "malformed";
  const secret = secretFor(accessKeyId);
  if (secret === undefined) return "unknownKey";
  if (day !== amzDate.slice(0, 8) || scopeService !== service) return "mismatch";
  const names = signedHeaders.split(";");
  if (!names.includes("host")) return "mismatch";
  const query = [...params].filter(([k]) => k !== "X-Amz-Signature");
  const expected = sigV4Signature({ method: req.method, path: req.url.pathname, query, headers: req.headers, signedHeaders: names, payloadHash, amzDate, region, service, secret });
  if (!safeEqual(Buffer.from(expected), Buffer.from(signature))) return "mismatch";
  const signingKey = [amzDate.slice(0, 8), region, service, "aws4_request"]
    .reduce<Buffer>((k, part) => createHmac("sha256", k).update(part).digest(), Buffer.from("AWS4" + secret));
  return { accessKeyId, region, payloadHash, amzDate, presigned, signature, signingKey, scope: scope.slice(1).join("/") };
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
