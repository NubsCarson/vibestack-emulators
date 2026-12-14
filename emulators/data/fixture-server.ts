import { createEmulatorServer, type EmulatorServerConfig } from "vibestack/emulate"

export async function createFixtureServer<S>(config: EmulatorServerConfig<S>) {
  const server = await createEmulatorServer(config)
  const log = server.requests
  const record = log.record.bind(log)
  log.record = request => record({ ...request, headers:{}, query:{}, body:undefined })
  return server
}
