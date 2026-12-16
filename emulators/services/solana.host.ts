import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

/** @throws {never} */
export const sha512 = (seed: string): Buffer => createHash("sha512").update(seed).digest();

export function ed25519Keypair(seed: string): { secret: Buffer; publicKey: Buffer; privateKey: KeyObject } {
  const secret = createHash("sha256").update(seed).digest();
  const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), secret]), format: "der", type: "pkcs8" });
  return { secret, publicKey: Buffer.from(createPublicKey(privateKey).export({ format: "jwk" }).x ?? "", "base64url"), privateKey };
}

/** @throws {never} */
export function ed25519Verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(publicKey).toString("base64url") }, format: "jwk" });
    return verify(null, message, key, signature);
  } catch {
    return false;
  }
}

/** @throws {never} */
export const ed25519Sign = (privateKey: KeyObject, message: Uint8Array): Buffer => sign(null, message, privateKey);

/** @throws {never} */
export const unixSeconds = () => Math.floor(Date.now() / 1000);

export function refuse(message: string): never {
  throw new Error(message);
}

export async function listenUpgrades(port: number, host: string, upgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void) {
  const sockets = new Set<Duplex>();
  const server = createServer((req, res) => {
    req.resume();
    res.writeHead(400, { "content-type": "text/plain", connection: "close" }).end("Bad Request");
  });
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    upgrade(req, socket, head);
  });
  const bound = await new Promise<boolean>((resolve) => {
    server.once("error", () => resolve(false));
    server.listen(port, host, () => resolve(true));
  });
  if (!bound) return undefined;
  return {
    close: () => new Promise<void>((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}
