import { once } from "node:events";
import type { Server } from "node:http";
import { type Duplex, duplexPair } from "node:stream";

const connections = new WeakMap<object, () => Duplex>();

export const connection = (transport: object) => connections.get(transport);

export async function listening(server: Server, port: number) {
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
}

export function pairConnections(server: Server, transport: object) {
  const sessions = new Set<Duplex>();
  connections.set(transport, () => {
    if (!connections.has(transport)) throw new Error("Closed mail rehearsal");
    const [client, service] = duplexPair();
    sessions.add(service);
    service.once("close", () => {
      sessions.delete(service);
      client.destroy();
    });
    client.once("close", () => service.destroy());
    server.emit("connection", service);
    return client;
  });
  return () => {
    connections.delete(transport);
    for (const session of sessions) session.destroy();
  };
}
