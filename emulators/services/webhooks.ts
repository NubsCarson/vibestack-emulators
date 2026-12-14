import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { sendJson, type ParsedRequest } from "vibestack/emulate";

export interface Delivery {
  readonly event: string;
  readonly url: string;
  readonly status: number | null;
  readonly error?: string;
}

export interface Delivered extends Delivery {
  readonly text: string;
}

const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function loopbackUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && loopbackHosts.has(url.hostname) && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function foreignHost(req: ParsedRequest, res: ServerResponse): boolean {
  const port = res.socket?.localPort;
  const host = req.headers.host ?? "";
  if ([...loopbackHosts].some((name) => host === `${name}:${String(port)}`)) return false;
  sendJson(res, 403, { error: "Local requests only" });
  return true;
}

export const stableHex = (seed: string, length = 32) => createHash("sha256").update(seed).digest("hex").slice(0, length);

export const stableUuid = (seed: string) => {
  const hex = stableHex(seed);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

export async function deliver(event: string, url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<Delivered> {
  try {
    const response = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(15000) });
    return { event, url, status: response.status, text: await response.text() };
  } catch (cause) {
    return { event, url, status: null, error: cause instanceof Error ? cause.name : "Error", text: "" };
  }
}

export const logged = ({ event, url, status, error }: Delivered): Delivery => (error ? { event, url, status, error } : { event, url, status });
