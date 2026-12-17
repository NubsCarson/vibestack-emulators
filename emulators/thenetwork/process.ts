import { fork } from "node:child_process";
import type { MockServicesOptions } from "./index.ts";

export interface EmulatorProcessOptions {
  port?: number;
  seed?: number;
  startMs?: number;
  realtime?: boolean;
  livingWorld?: MockServicesOptions["livingWorld"];
  verifyTtlMs?: number;
}

interface Origins {
  readonly url: string;
  readonly r2Endpoint: string;
  readonly cloudOrigin: string;
  readonly env: Record<string, string>;
}

export interface EmulatorProcess extends Origins {
  readonly pid: number;
  stop(force?: boolean): Promise<void>;
  lastOtp(phone: string): Promise<string | undefined>;
}

export type HostCommand =
  | { type: "start"; options: EmulatorProcessOptions }
  | { type: "otp"; id: number; phone: string }
  | { type: "stop"; force: boolean };

export type HostReply =
  | { type: "ready"; origins: Origins }
  | { type: "otp"; id: number; code?: string }
  | { type: "error"; message: string };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, resolve, reject };
}

export async function startEmulatorProcess(options: EmulatorProcessOptions = {}): Promise<EmulatorProcess> {
  const { port = 0, seed = 1, startMs, realtime, livingWorld, verifyTtlMs } = options;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError("Invalid emulator port");
  if (!Number.isFinite(seed) || (startMs !== undefined && !Number.isFinite(startMs))) {
    throw new RangeError("Invalid emulator seed or start time");
  }
  if (verifyTtlMs !== undefined && (!Number.isFinite(verifyTtlMs) || verifyTtlMs < 1)) {
    throw new RangeError("Invalid verification lifetime");
  }
  if (livingWorld?.population) throw new TypeError("Use seed and cities to build the population in the emulator process");

  const host = new URL("./host.ts", import.meta.url);
  const child = fork(host, [], {
    execArgv: host.pathname.includes("/node_modules/") ? ["--import", "tsx"] : [],
    env: { PATH: process.env.PATH, NODE_ENV: "test", TZ: "UTC" },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const ready = deferred<Origins>();
  const closed = deferred<void>();
  const pending = new Map<number, ReturnType<typeof deferred<string | undefined>>>();
  let nextId = 0;
  let stopped: Error | undefined;

  function finish(error: Error) {
    if (stopped) return;
    stopped = error;
    child.ref();
    const deadline = setTimeout(() => child.kill("SIGKILL"), 5_000);
    void closed.promise.then(() => clearTimeout(deadline));
    ready.reject(error);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }

  function send(command: HostCommand) {
    try {
      child.send(command, (error) => {
        if (!error) return;
        finish(error);
        child.kill();
      });
    } catch (error) {
      finish(error instanceof Error ? error : new Error("Emulator IPC failed"));
      child.kill();
    }
  }

  function stop(force = false): Promise<void> {
    if (!stopped) {
      finish(new Error("Emulator stopped"));
      if (child.connected) send({ type: "stop", force });
      else child.kill();
    }
    return closed.promise;
  }

  async function lastOtp(phone: string): Promise<string | undefined> {
    if (stopped) throw stopped;
    if (!phone?.trim()) return undefined;
    const id = ++nextId;
    const request = deferred<string | undefined>();
    pending.set(id, request);
    const timer = setTimeout(() => request.reject(new Error("Emulator OTP lookup timed out")), 5_000);
    try {
      send({ type: "otp", id, phone });
      return await request.promise;
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  }

  child.on("message", (reply: HostReply) => {
    if (reply.type === "ready") ready.resolve(reply.origins);
    if (reply.type === "otp") pending.get(reply.id)?.resolve(reply.code);
    if (reply.type === "error") ready.reject(new Error(reply.message));
  });
  child.on("error", finish);
  child.once("disconnect", () => finish(new Error("Emulator IPC disconnected")));
  child.once("close", (code, signal) => {
    finish(new Error("Emulator closed: " + (signal ?? code)));
    closed.resolve();
  });

  const startup = setTimeout(() => ready.reject(new Error("Emulator startup timed out")), 30_000);
  try {
    send({ type: "start", options: { port, seed, startMs, realtime, livingWorld, verifyTtlMs } });
    const origins = await ready.promise;
    if (!child.pid || stopped) throw stopped ?? new Error("Missing emulator PID");
    child.unref();
    child.channel?.unref();
    return { ...origins, pid: child.pid, stop, lastOtp };
  } catch (error) {
    await stop(true);
    throw error;
  } finally {
    clearTimeout(startup);
  }
}
