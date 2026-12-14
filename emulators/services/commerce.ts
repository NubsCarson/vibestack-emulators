import { createHash, createHmac } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asRecord, asString, sendJson, type EmulatorContext, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";

export type Json = Record<string, unknown>;
export type Delivery = { readonly event: string; readonly url: string; readonly status: number };
export type Hook = { readonly id: string; readonly url: string; readonly events: readonly string[] };
type Handler<S> = (req: ParsedRequest, res: ServerResponse, ctx: EmulatorContext<S>) => Promise<unknown> | unknown;

export const digest = (seed: string, length = 24) => createHash("sha256").update(seed).digest("hex").slice(0, length);
export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
export const hmac = (algorithm: string, key: string | Buffer, data: string, encoding: "hex" | "base64" = "hex") =>
  createHmac(algorithm, key).update(data).digest(encoding);
export const body = (req: ParsedRequest): Json => asRecord(req.body) ?? {};
export const origin = (req: ParsedRequest) => `http://${req.headers.host ?? "127.0.0.1"}`;
export const day = (at: number) => new Date(at).toISOString().slice(0, 10);
export const now = () => new Date().toISOString();
export const omit = (value: Json, keys: readonly string[]) => Object.fromEntries(Object.entries(value).filter(([k]) => !keys.includes(k)));

export function isLoopbackUrl(value: unknown): value is string {
  const url = URL.parse(asString(value) ?? "");
  return url !== null && (url.protocol === "http:" || url.protocol === "https:") &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.username === "" && url.password === "";
}

export function metric(seed: string, low: number, high: number) {
  return low + (Number.parseInt(digest(seed, 8), 16) % (high - low + 1));
}

export function daysBetween(start: string, end: string): string[] {
  const days: string[] = [];
  for (let at = Date.parse(`${start}T00:00:00Z`); days.length < 1000 && at <= Date.parse(`${end}T00:00:00Z`); at += 86_400_000) days.push(day(at));
  return days;
}

export async function deliver(deliveries: Delivery[], event: string, url: string, payload: string, headers: Readonly<Record<string, string>>) {
  const status = await fetch(url, { method: "POST", redirect: "error", headers: { "content-type": "application/json", "user-agent": "vibestack-emulator-webhooks", ...headers }, body: payload })
    .then(async (response) => {
      await response.body?.cancel();
      return response.status;
    }, () => 0);
  deliveries.push({ event, url, status });
  return status;
}

export function registerHook(req: ParsedRequest, res: ServerResponse, hooks: Hook[], prefix: string, events: readonly string[]) {
  const input = body(req);
  const wanted = Array.isArray(input.events) ? input.events.filter((e): e is string => typeof e === "string") : [...events];
  if (!isLoopbackUrl(input.url)) return sendJson(res, 400, { ok: false, error: "Webhook url must be an http(s) loopback URL (127.0.0.1, localhost or [::1])" });
  const unknown = wanted.filter((e) => !events.includes(e));
  if (unknown.length > 0 || wanted.length === 0) return sendJson(res, 400, { ok: false, error: `Unknown events: ${unknown.join(", ")}`, events });
  const hook = { id: `${prefix}${digest(`${req.namespace}:${String(hooks.length)}:${input.url}`, 16)}`, url: input.url, events: wanted };
  hooks.push(hook);
  return sendJson(res, 200, { ok: true, webhook: hook });
}

export async function createLoopbackService<S>(config: {
  readonly options: EmulatorOptions;
  readonly createInitial: () => S;
  readonly onControl?: Handler<S>;
  readonly onRequest: Handler<S>;
}): Promise<RunningEmulator<S>> {
  const local = (req: ParsedRequest, res: ServerResponse) => {
    const port = String(res.socket?.localPort ?? "");
    if (["127.0.0.1", "localhost", "[::1]"].some((host) => req.headers.host === `${host}:${port}`)) return true;
    sendJson(res, 403, { ok: false, error: "Local requests only" });
    return false;
  };
  return createFixtureServer<S>({
    options: config.options,
    createInitial: config.createInitial,
    onControl: async (req, res, ctx) => {
      if (!local(req, res)) return true;
      if (!config.onControl) return false;
      await config.onControl(req, res, ctx);
      return res.headersSent;
    },
    onRequest: async (req, res, ctx) => {
      if (local(req, res)) await config.onRequest(req, res, ctx);
    },
  });
}
