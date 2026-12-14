import { createHash, createHmac } from "node:crypto";
import type { ServerResponse } from "node:http";
import { escapeHtml, sendHtml, type ParsedRequest } from "vibestack/emulate";

export type Obj = Record<string, unknown>;

const loopbackHosts = ["127.0.0.1", "localhost", "[::1]"];
const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export function isLoopbackUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && loopbackHosts.includes(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isLocalHost(req: ParsedRequest, res: ServerResponse): boolean {
  const port = String(res.socket?.localPort ?? "");
  return loopbackHosts.some((host) => req.headers.host === `${host}:${port}`);
}

export function token(seed: string, length = 24, chars = alphabet): string {
  const bytes = createHash("sha512").update(seed).digest();
  return Array.from({ length }, (_, i) => chars[(bytes[i % bytes.length] ?? 0) % chars.length]).join("");
}

export const hmacHex = (secret: string, payload: string) => createHmac("sha256", secret).update(payload).digest("hex");

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export function pageNamespace(req: ParsedRequest): string {
  const run = req.query.run?.trim();
  return run && /^[\w.-]{1,64}$/.test(run) ? run : req.namespace;
}

export const withRun = (path: string, namespace: string, fallback: string) =>
  namespace === fallback ? path : `${path}${path.includes("?") ? "&" : "?"}run=${encodeURIComponent(namespace)}`;

export async function postCallback(url: string, body: string, headers: Readonly<Record<string, string>>): Promise<number> {
  try {
    const response = await fetch(url, {
      method: "POST",
      body,
      redirect: "manual",
      headers: { "content-type": "application/json; charset=utf-8", ...headers },
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    return response.status;
  } catch {
    return 0;
  }
}

export function sendPage(res: ServerResponse, status: number, title: string, body: string): void {
  sendHtml(res, status, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>` +
    `<style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:2rem auto;padding:0 1rem;color:#1a1f36}table{width:100%;border-collapse:collapse}td,th{padding:.4rem 0;text-align:left;border-bottom:1px solid #e3e8ee}` +
    `fieldset{border:1px solid #e3e8ee;border-radius:.5rem;margin:1rem 0}label{display:block;margin:.4rem 0}input[type=email],input[type=text]{width:100%;padding:.5rem;box-sizing:border-box}` +
    `button{background:#635bff;color:#fff;border:0;border-radius:.4rem;padding:.6rem 1.2rem;font:inherit;cursor:pointer}.secondary{background:#e3e8ee;color:#1a1f36}[role=alert]{color:#df1b41}</style>` +
    `<main>${body}</main></html>`);
}
