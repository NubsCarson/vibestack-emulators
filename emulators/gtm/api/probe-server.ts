import { createServer, type IncomingHttpHeaders, type RequestListener, type ServerResponse } from "node:http";
import { apolloApiKey } from "./apollo-query.ts";

type Provider = "apollo" | "boards" | "x" | "instagram" | "threads" | "youtube" | "tiktok" | "upload";
type Observation = { verb: string; url: string; size: number; headers: IncomingHttpHeaders };
type Request = { route: string; url: URL };

export async function listenFixture(listener: RequestListener) {
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, listener);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture address");
  return {
    origin: "http://127.0.0.1:" + address.port,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

function authenticated(provider: Provider, { route, url }: Request, headers: IncomingHttpHeaders) {
  if (headers["x-api-key"] !== (provider === "apollo" ? apolloApiKey : undefined)) return false;
  if (provider === "apollo" || provider === "boards" || (provider === "upload" && route === "PUT /video/")) {
    return headers.authorization === undefined;
  }
  const channel = provider === "upload" ? (url.pathname.startsWith("/v2/") ? "tiktok" : "youtube") : provider;
  return headers.authorization === "Bearer rehearsal-" + channel;
}

export async function probe<const Cases extends Record<string, unknown>>(
  provider: Provider, variants: Cases, initial: keyof Cases,
  respond: (request: Request, response: ServerResponse, variant: Cases[keyof Cases]) => void,
) {
  let selected = initial;
  let attempts = 0;
  const requests: Observation[] = [];
  const server = await listenFixture((req, res) => {
    attempts++;
    const { method: verb = "", url: path = "", headers } = req;
    const url = URL.parse(path, server.origin);
    if (headers.host !== url?.host || headers.origin !== undefined || headers.cookie !== undefined || !path.startsWith("/") ||
        path.startsWith("//") || !url || url.origin !== server.origin || url.username || url.password) {
      req.resume();
      res.writeHead(403).end();
      return;
    }
    const request = { route: verb + " " + url.pathname, url };
    if (!authenticated(provider, request, headers)) {
      req.resume();
      res.writeHead(401).end();
      return;
    }
    let size = 0;
    req.on("data", (chunk: Buffer) => { size += chunk.length; });
    req.on("end", () => {
      if (size > 1024 * 1024 || attempts > 128) {
        res.writeHead(413).end();
        return;
      }
      requests.push({ verb, url: path, size, headers });
      res.setHeader("cache-control", "no-store");
      res.setHeader("content-type", "application/json");
      respond(request, res, variants[selected]);
    });
  });
  return {
    ...server,
    get attempts() { return attempts; },
    get requests() { return requests.slice(); },
    select(next: keyof Cases) {
      if (!Object.hasOwn(variants, next)) throw new Error("Unknown provider fixture");
      selected = next;
      attempts = 0;
      requests.length = 0;
    },
  };
}

export async function statusReplay<const Cases extends Record<string, object>>(
  channel: "Mastodon" | "Bluesky", identity: string, profile: object, status: string, cases: Cases, initial: keyof Cases,
) {
  const routes: string[] = [];
  let selected = initial;
  let attempts = 0;
  const authorization = "Bearer rehearsal-" + channel.toLowerCase();
  const server = await listenFixture((req, res) => {
    attempts++;
    req.resume();
    if ("http://" + req.headers.host !== server.origin || req.headers.origin !== undefined || req.headers.cookie !== undefined ||
        req.headers["x-api-key"] !== undefined || req.method !== "GET" || req.headers.authorization !== authorization ||
        (req.url !== identity && req.url !== status)) {
      res.writeHead(404).end();
      return;
    }
    routes.push(req.url);
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(req.url === identity ? profile : cases[selected]));
  });
  return {
    ...server,
    get routes() { return [...routes]; },
    get attempts() { return attempts; },
    select(next: keyof Cases) {
      if (!Object.hasOwn(cases, next)) throw new Error("Unknown " + channel + " replay case");
      routes.length = 0;
      attempts = 0;
      selected = next;
    },
  };
}
