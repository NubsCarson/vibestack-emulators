#!/usr/bin/env node
import { parseArgs } from "node:util";
import { getLayer2State } from "./seeds/index.ts";
import { getCitizensRegistry } from "./services/citizens.ts";
import { bootSimulationMode } from "./sim-mode.ts";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: process.env.MOCK_SERVICES_PORT ?? process.env.PORT ?? "4900" },
    host: { type: "string", default: process.env.MOCK_SERVICES_HOST ?? "127.0.0.1" },
    seed: { type: "string", default: process.env.MOCK_SERVICES_SEED ?? "1" },
    json: { type: "boolean", default: false },
    "s3-dir": { type: "string" },
  },
});

const port = Number.parseInt(values.port ?? "4900", 10);
const seed = Number.parseInt(values.seed ?? "1", 10);
const hostname = values.host ?? "127.0.0.1";

const wallClock = { now: Date.now };
const sim = await bootSimulationMode({
  clock: wallClock,
  authClock: wallClock,
  hostname,
  port: Number.isFinite(port) ? port : 4900,
  seed: Number.isFinite(seed) ? seed : 1,
  s3Dir: values["s3-dir"],
  rootListeners: true,
  installGlobalFetch: false,
});

const defaultState = sim.mock.registry.session("default");
getLayer2State(defaultState);
const citizensReg = getCitizensRegistry(defaultState);

process.stdout.write(values.json
  ? JSON.stringify({ origin: sim.mock.url, catalog: sim.mock.url + "/_mock/catalog", env: sim.env }) + "\n"
  : `[mock-services] listening on ${sim.mock.url} (seed=${seed}, citizens=${citizensReg.citizens.size}, r2=${sim.r2Endpoint}, cloud=${sim.cloudOrigin}, catalog: ${sim.mock.url}/_mock/catalog)\n`,
);

const shutdown = async () => {
  await sim.stop(true);
  process.exit(0);
};

process.on("SIGINT", () => {
  void shutdown();
});
process.on("SIGTERM", () => {
  void shutdown();
});
