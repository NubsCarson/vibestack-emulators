import type { ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { sendJson } from "vibestack/emulate";
import { compileScript, RedisError, runScript, type Reply } from "./redis-script.ts";

export interface RedisEntry {
  readonly value: string;
  readonly expiresAtMs?: number;
}

export interface RedisRestEmulatorState {
  store: Record<string, RedisEntry>;
  hashes: Record<string, Record<string, string>>;
  hashExpiry: Record<string, number>;
  scripts: Record<string, string>;
  commands: number;
  bytes: number;
}

export function emptyCache(): RedisRestEmulatorState {
  return { store: Object.create(null), hashes: Object.create(null), hashExpiry: Object.create(null), scripts: Object.create(null), bytes: 0, commands: 0 };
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

function hashOf(state: RedisRestEmulatorState, key: string): Record<string, string> | undefined {
  if (Object.hasOwn(state.hashExpiry, key) && Date.now() >= state.hashExpiry[key]) {
    delete state.hashes[key];
    delete state.hashExpiry[key];
  }
  return Object.hasOwn(state.hashes, key) ? state.hashes[key] : undefined;
}

function argStr(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

const sha1 = (script: string) => createHash("sha1").update(script).digest("hex");
const writes = new Set(["SET", "DEL", "INCR", "INCRBY", "DECR", "DECRBY", "EXPIRE", "PEXPIRE", "HSET", "HSETNX"]);
function expire(state: RedisRestEmulatorState, key: string, ms: number): number {
  const current = readEntry(state.store, key);
  if (current !== null) {
    state.store[key] = { value: current, expiresAtMs: Date.now() + ms };
    return 1;
  }
  if (hashOf(state, key) === undefined) return 0;
  state.hashExpiry[key] = Date.now() + ms;
  return 1;
}

function remaining(state: RedisRestEmulatorState, key: string): number {
  const value = readEntry(state.store, key);
  const at = value !== null ? state.store[key]?.expiresAtMs : hashOf(state, key) !== undefined ? state.hashExpiry[key] : undefined;
  if (value === null && hashOf(state, key) === undefined) return -2;
  return at === undefined ? -1 : Math.max(0, at - Date.now());
}

function evaluate(state: RedisRestEmulatorState, args: readonly unknown[], source: string, readOnly: boolean): Reply {
  const count = Number(args[2]);
  const rest = args.slice(3).map(argStr);
  state.scripts[sha1(source)] = source;
  return runScript(compileScript(source), rest.slice(0, count), rest.slice(count), (inner) => {
    const reason = refusal(inner, false);
    if (reason !== undefined) throw new RedisError(reason);
    if (readOnly && writes.has(inner[0].toUpperCase())) throw new RedisError("ERR Write commands are not allowed from read-only scripts.");
    if (state.commands >= 4096) throw new RedisError("ERR Reset this cache before continuing");
    const result = executeInMemoryCommand(state, inner);
    return result === "OK" || result === "PONG" ? { ok: result } : result;
  });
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
        delete state.hashExpiry[key];
        removed += 1;
      }
    }
    return removed;
  }
  if (["INCR", "INCRBY", "DECR", "DECRBY"].includes(cmd)) {
    const key = argStr(args[1]);
    const step = (cmd.startsWith("DECR") ? -1 : 1) * (cmd.endsWith("BY") ? Number(args[2]) : 1);
    const current = Number(readEntry(state.store, key) ?? "0");
    if (!Number.isSafeInteger(current) || !Number.isSafeInteger(step)) throw new RedisError("ERR value is not an integer or out of range");
    const next = current + step;
    const existing = state.store[key];
    state.store[key] =
      existing?.expiresAtMs !== undefined
        ? { value: String(next), expiresAtMs: existing.expiresAtMs }
        : { value: String(next) };
    return next;
  }
  if (cmd === "EXPIRE" || cmd === "PEXPIRE") {
    const ttl = Number(args[2]);
    return Number.isFinite(ttl) ? expire(state, argStr(args[1]), cmd === "EXPIRE" ? ttl * 1000 : ttl) : 0;
  }
  if (cmd === "TTL" || cmd === "PTTL") {
    const ms = remaining(state, argStr(args[1]));
    return ms < 0 || cmd === "PTTL" ? ms : Math.ceil(ms / 1000);
  }
  if (cmd === "EXISTS") {
    const key = argStr(args[1]);
    return readEntry(state.store, key) !== null || hashOf(state, key) !== undefined ? 1 : 0;
  }
  if (cmd === "HSET") {
    const key = argStr(args[1]);
    const hash = hashOf(state, key) ?? (state.hashes[key] = Object.create(null) as Record<string, string>);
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
    const hash = hashOf(state, key) ?? (state.hashes[key] = Object.create(null) as Record<string, string>);
    if (Object.hasOwn(hash, field)) return 0;
    hash[field] = value;
    return 1;
  }
  if (cmd === "HGET") {
    const hash = hashOf(state, argStr(args[1]));
    const field = argStr(args[2]);
    return hash !== undefined && Object.hasOwn(hash, field) ? hash[field] : null;
  }
  if (cmd === "HMGET") {
    const hash = hashOf(state, argStr(args[1])) ?? {};
    const out: (string | null)[] = [];
    for (let i = 2; i < args.length; i += 1) {
      const field = argStr(args[i]);
      out.push(Object.hasOwn(hash, field) ? hash[field] : null);
    }
    return out;
  }
  if (cmd === "EVAL" || cmd === "EVAL_RO") return evaluate(state, args, argStr(args[1]), cmd === "EVAL_RO");
  if (cmd === "EVALSHA" || cmd === "EVALSHA_RO") {
    const sha = argStr(args[1]).toLowerCase();
    if (!Object.hasOwn(state.scripts, sha)) throw new RedisError("NOSCRIPT No matching script. Please use EVAL.");
    return evaluate(state, args, state.scripts[sha], cmd === "EVALSHA_RO");
  }
  const sub = argStr(args[1]).toUpperCase();
  if (sub === "LOAD") {
    const source = argStr(args[2]);
    state.scripts[sha1(source)] = source;
    return sha1(source);
  }
  if (sub === "EXISTS") return args.slice(2).map((sha) => Object.hasOwn(state.scripts, argStr(sha).toLowerCase()) ? 1 : 0);
  state.scripts = Object.create(null);
  return "OK";
}

const arity = new Map(Object.entries({
  PING: 1, GET: 2, INCR: 2, DECR: 2, INCRBY: 3, DECRBY: 3, TTL: 2, PTTL: 2, EXPIRE: 3, PEXPIRE: 3, EXISTS: 2, HGET: 3, HSETNX: 4,
  SET: 3, MGET: 2, DEL: 2, HSET: 4, HMGET: 3, EVAL: 3, EVAL_RO: 3, EVALSHA: 3, EVALSHA_RO: 3, SCRIPT: 2,
}));
const scripted = new Set(["EVAL", "EVAL_RO", "EVALSHA", "EVALSHA_RO", "SCRIPT"]);
const unsupported = "Use supported synthetic cache commands";

function refusal(args: unknown, outer = true): string | undefined {
  if (!Array.isArray(args) || args.length > 64 || typeof args[0] !== "string") return unsupported;
  const cmd = args[0].toUpperCase();
  const source = cmd === "EVAL" || cmd === "EVAL_RO" ? 1 : cmd === "SCRIPT" && String(args[1]).toUpperCase() === "LOAD" ? 2 : -1;
  if (!args.every((value, index) => typeof value === "string" ? value.length <= (index === source ? 8192 : 1024) : Number.isFinite(value))) return unsupported;
  const needed = arity.get(cmd);
  if (!needed || args.length < needed || (!outer && scripted.has(cmd))) return unsupported;
  if (cmd === "HSET") return args.length % 2 === 0 ? undefined : unsupported;
  if (cmd === "SET") {
    const flags = args.slice(3).map(value => String(value).toUpperCase());
    if (flags.includes("NX")) flags.splice(flags.indexOf("NX"),1);
    return !flags.length || (flags.length === 2 && ["EX","PX"].includes(flags[0]) && Number.isSafeInteger(Number(flags[1]))) ? undefined : unsupported;
  }
  if (["EXPIRE", "PEXPIRE", "INCRBY", "DECRBY"].includes(cmd) && !Number.isSafeInteger(Number(args[2]))) return unsupported;
  if (cmd === "SCRIPT") {
    const sub = String(args[1]).toUpperCase();
    if (sub === "FLUSH") return args.length === 2 || (args.length === 3 && ["ASYNC", "SYNC"].includes(String(args[2]).toUpperCase())) ? undefined : unsupported;
    if (sub === "EXISTS") return args.length >= 3 ? undefined : "ERR wrong number of arguments for 'script|exists' command";
    if (sub !== "LOAD" || args.length !== 3) return unsupported;
  }
  if (scripted.has(cmd) && cmd !== "SCRIPT") {
    const count = Number(args[2]);
    if (!Number.isSafeInteger(count)) return "ERR value is not an integer or out of range";
    if (count < 0) return "ERR Number of keys can't be negative";
    if (count > args.length - 3) return "ERR Number of keys can't be greater than number of args";
    if (cmd.startsWith("EVALSHA") && !/^[0-9a-fA-F]{40}$/.test(String(args[1]))) return "NOSCRIPT No matching script. Please use EVAL.";
  }
  if (source > 0) {
    try {
      compileScript(String(args[source]));
    } catch (error) {
      return error instanceof RedisError ? error.message : unsupported;
    }
  }
  return ["DEL", "MGET", "HMGET", "EVAL", "EVAL_RO", "EVALSHA", "EVALSHA_RO", "SCRIPT"].includes(cmd) || args.length === needed ? undefined : unsupported;
}

function attempt(state: RedisRestEmulatorState, args: unknown[]): { result: unknown } | { error: string } {
  try {
    const result = executeInMemoryCommand(state, args);
    return { result: typeof result === "object" && result !== null && "ok" in result ? result.ok : result };
  } catch (error) {
    if (error instanceof RedisError) return { error: error.message };
    throw error;
  }
}

export function cacheRequest(state: RedisRestEmulatorState, res: ServerResponse, method: string, path: string, payload: unknown, bytes: number) {
  if (method !== "POST" || !["/","/pipeline"].includes(path)) return sendJson(res,404,{error:"Unknown cache route"});
  const batch = path === "/pipeline" ? payload : [payload];
  const reason = Array.isArray(batch) && batch.length && batch.length <= 64 ? batch.map(args => refusal(args)).find(Boolean) : unsupported;
  if (!Array.isArray(batch) || reason !== undefined) return sendJson(res,400,{error:reason});
  if (state.bytes + bytes > 262144 || state.commands + batch.length > 4096) {
    return sendJson(res,429,{error:"Reset this cache before continuing"});
  }
  state.bytes += bytes;
  const results = batch.map(args => attempt(state,args));
  if (path === "/pipeline") return sendJson(res,200,results);
  sendJson(res,"error" in results[0] ? 400 : 200,results[0]);
}
