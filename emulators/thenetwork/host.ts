import type { HostCommand, HostReply } from "./process.ts";
import type { Clock } from "./primitives.ts";
import { getLastTwilioOtp } from "./services/twilio.ts";
import { bootSimulationMode, type SimulationModeRuntime } from "./sim-mode.ts";

if (!process.send) throw new Error("Use startEmulatorProcess to start the emulator host");

const wallClock: Clock = { now: Date.now };
let boot: Promise<SimulationModeRuntime> | undefined;
let running: SimulationModeRuntime | undefined;
let stopping = false;

async function stop(force = true) {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(1), 5_000).unref();
  try {
    const runtime = await boot?.catch(() => undefined);
    await runtime?.stop(force);
  } finally {
    if (process.connected) process.disconnect?.();
  }
}

function reply(message: HostReply) {
  if (!process.connected) return void stop();
  process.send?.(message, (error: Error | null) => {
    if (error) void stop();
  });
}

process.once("disconnect", () => void stop());
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
process.on("message", (command: HostCommand) => {
  if (stopping) return;
  if (command.type === "stop") return void stop(command.force);
  if (command.type === "otp" && running) {
    const state = running.mock.registry.session("default");
    const code = command.phone ? getLastTwilioOtp(state, command.phone)?.code : undefined;
    reply({ type: "otp", id: command.id, code });
  }
  if (command.type !== "start" || boot) return;
  const { port, seed, startMs, realtime, livingWorld, verifyTtlMs } = command.options;
  if (verifyTtlMs !== undefined) process.env.MOCK_TWILIO_VERIFY_TTL_MS = String(verifyTtlMs);
  boot = bootSimulationMode({
    hostname: "127.0.0.1",
    port,
    seed,
    startMs,
    clock: realtime ? wallClock : undefined,
    authClock: realtime ? wallClock : undefined,
    livingWorld,
    rootListeners: true,
    installGlobalFetch: false,
  });
  void boot.then(runtime => {
    if (stopping) return;
    running = runtime;
    const { mock, r2Endpoint, cloudOrigin, env } = runtime;
    reply({ type: "ready", origins: { url: mock.url, r2Endpoint, cloudOrigin, env } });
  }, error => {
    reply({ type: "error", message: error instanceof Error ? error.message : "Emulator startup failed" });
    void stop();
  });
});
