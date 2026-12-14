import type { ServerResponse } from "node:http";
import { sendJson } from "vibestack/emulate";

export interface RedisEntry {
  readonly value: string;
  readonly expiresAtMs?: number;
}

export interface RedisRestEmulatorState {
  store: Record<string, RedisEntry>;
  hashes: Record<string, Record<string, string>>;
  commands: number;
  bytes: number;
}

export function emptyCache(): RedisRestEmulatorState {
  return { store: Object.create(null), hashes: Object.create(null), bytes: 0, commands: 0 };
}

function readEntry(store: Record<string, RedisEntry>, key: string): string | null {
  const entry = store[key];
  if (!entry) return null;
  if (entry.expiresAtMs !== undefined && Date.now() >= entry.expiresAtMs) {
    delete store[key];
    return null;
  }
  return entry.value;
}

function argStr(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function executeInMemoryCommand(state: RedisRestEmulatorState, args: readonly unknown[]): unknown {
  state.commands += 1;
  const cmd = argStr(args[0]).toUpperCase();
  if (cmd === "PING") return "PONG";
  if (cmd === "GET") {
    return readEntry(state.store, argStr(args[1]));
  }
  if (cmd === "MGET") {
    const out: (string | null)[] = [];
    for (let i = 1; i < args.length; i += 1) {
      out.push(readEntry(state.store, argStr(args[i])));
    }
    return out;
  }
  if (cmd === "SET") {
    const key = argStr(args[1]);
    const val = argStr(args[2]);
    let expiresAtMs: number | undefined;
    let nx = false;
    for (let i = 3; i < args.length; i += 1) {
      const flag = argStr(args[i]).toUpperCase();
      if (flag === "NX") {
        nx = true;
      } else if (flag === "EX" || flag === "PX") {
        const ttl = Number(args[i + 1]);
        i += 1;
        if (Number.isFinite(ttl)) {
          expiresAtMs = flag === "EX" ? Date.now() + ttl * 1000 : Date.now() + ttl;
        }
      }
    }
    if (nx && readEntry(state.store, key) !== null) return null;
    state.store[key] = expiresAtMs !== undefined ? { value: val, expiresAtMs } : { value: val };
    return "OK";
  }
  if (cmd === "DEL") {
    let removed = 0;
    for (let i = 1; i < args.length; i += 1) {
      const key = argStr(args[i]);
      if (Object.hasOwn(state.store, key)) {
        delete state.store[key];
        removed += 1;
      }
      if (Object.hasOwn(state.hashes, key)) {
        delete state.hashes[key];
        removed += 1;
      }
    }
    return removed;
  }
  if (cmd === "INCR") {
    const key = argStr(args[1]);
    const current = Number(readEntry(state.store, key) ?? "0");
    const next = Number.isFinite(current) ? current + 1 : 1;
    const existing = state.store[key];
    state.store[key] =
      existing?.expiresAtMs !== undefined
        ? { value: String(next), expiresAtMs: existing.expiresAtMs }
        : { value: String(next) };
    return next;
  }
  if (cmd === "EXPIRE") {
    const key = argStr(args[1]);
    const ttl = Number(args[2]);
    const current = readEntry(state.store, key);
    if (current === null || !Number.isFinite(ttl)) return 0;
    state.store[key] = { value: current, expiresAtMs: Date.now() + ttl * 1000 };
    return 1;
  }
  if (cmd === "TTL") {
    const key = argStr(args[1]);
    const current = readEntry(state.store, key);
    if (current === null) return -2;
    const entry = state.store[key];
    if (entry?.expiresAtMs === undefined) return -1;
    return Math.max(0, Math.ceil((entry.expiresAtMs - Date.now()) / 1000));
  }
  if (cmd === "EXISTS") {
    const key = argStr(args[1]);
    return readEntry(state.store, key) !== null || Object.hasOwn(state.hashes, key) ? 1 : 0;
  }
  if (cmd === "HSET") {
    const key = argStr(args[1]);
    const hash = (state.hashes[key] ??= Object.create(null));
    let added = 0;
    for (let i = 2; i + 1 < args.length; i += 2) {
      const field = argStr(args[i]);
      const value = argStr(args[i + 1]);
      if (!Object.hasOwn(hash, field)) added += 1;
      hash[field] = value;
    }
    return added;
  }
  if (cmd === "HSETNX") {
    const key = argStr(args[1]);
    const field = argStr(args[2]);
    const value = argStr(args[3]);
    const hash = (state.hashes[key] ??= Object.create(null));
    if (Object.hasOwn(hash, field)) return 0;
    hash[field] = value;
    return 1;
  }
  if (cmd === "HGET") {
    const key = argStr(args[1]);
    const field = argStr(args[2]);
    return state.hashes[key]?.[field] ?? null;
  }
  if (cmd === "HMGET") {
    const key = argStr(args[1]);
    const hash = state.hashes[key] ?? {};
    const out: (string | null)[] = [];
    for (let i = 2; i < args.length; i += 1) {
      const field = argStr(args[i]);
      out.push(Object.hasOwn(hash, field) ? hash[field] : null);
    }
    return out;
  }
  return null;
}

const arity = new Map(Object.entries({
  PING: 1, GET: 2, INCR: 2, TTL: 2, EXPIRE: 3, EXISTS: 2, HGET: 3, HSETNX: 4,
  SET: 3, MGET: 2, DEL: 2, HSET: 4, HMGET: 3,
}));

function supported(args: unknown): args is (string | number)[] {
  if (!Array.isArray(args) || args.length > 64 || typeof args[0] !== "string") return false;
  if (!args.every(value => typeof value === "string" ? value.length <= 1024 : Number.isFinite(value))) return false;
  const cmd = args[0].toUpperCase();
  const needed = arity.get(cmd);
  if (!needed || args.length < needed) return false;
  if (cmd === "HSET") return args.length % 2 === 0;
  if (cmd === "SET") {
    const flags = args.slice(3).map(value => String(value).toUpperCase());
    if (flags.includes("NX")) flags.splice(flags.indexOf("NX"),1);
    return !flags.length || (flags.length === 2 && ["EX","PX"].includes(flags[0]) && Number.isSafeInteger(Number(flags[1])));
  }
  if (cmd === "EXPIRE" && !Number.isSafeInteger(Number(args[2]))) return false;
  return ["DEL", "MGET", "HMGET"].includes(cmd) || args.length === needed;
}

export function cacheRequest(state: RedisRestEmulatorState, res: ServerResponse, method: string, path: string, payload: unknown, bytes: number) {
  if (method !== "POST" || !["/","/pipeline"].includes(path)) return sendJson(res,404,{error:"Unknown cache route"});
  const batch = path === "/pipeline" ? payload : [payload];
  if (!Array.isArray(batch) || !batch.length || batch.length > 64 || !batch.every(supported)) {
    return sendJson(res,400,{error:"Use supported synthetic cache commands"});
  }
  if (state.bytes + bytes > 262144 || state.commands + batch.length > 4096) {
    return sendJson(res,429,{error:"Reset this cache before continuing"});
  }
  state.bytes += bytes;
  const results = batch.map(args => ({result:executeInMemoryCommand(state,args)}));
  sendJson(res,200,path === "/pipeline" ? results : results[0]);
}
