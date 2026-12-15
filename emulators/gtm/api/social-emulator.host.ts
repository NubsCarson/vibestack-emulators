import { createHash } from "node:crypto";
import type { Server } from "node:http";

/** @throws {never} */
export const sha256Stream = () => createHash("sha256");
export type Digest = ReturnType<typeof sha256Stream>;
/** @throws {never} */
export const listen = (server: Server, port: number) => new Promise<void>((resolve, reject) => {
  server.once("error", reject);
  server.listen(port, "127.0.0.1", resolve);
});
/** @throws {never} */
export const shut = (server: Server) => new Promise<void>((resolve, reject) => {
  server.close(error => error ? reject(error) : resolve());
  server.closeAllConnections();
});
