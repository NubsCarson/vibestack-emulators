import { createCipheriv, createDecipheriv, createECDH, createHash, createHmac, generateKeyPairSync, randomBytes, sign, verify, X509Certificate } from "node:crypto";
import { tracingChannel } from "node:diagnostics_channel";
import { createSocket } from "node:dgram";
import { Server as HttpServer } from "node:http";
import { gunzipSync } from "node:zlib";

export type Datagram = { bytes: Uint8Array; address: string; port: number };
export type Udp = {
  port: number;
  /** @throws {never} */
  send: (bytes: Uint8Array, address: string, port: number) => void;
  close: () => Promise<void>;
};
export type RtcHandlers = {
  connected: () => void;
  message: (label: string, data: Uint8Array) => void;
  closed: () => void;
};
export type Signer = {
  spki: Uint8Array;
  /** @throws {never} */
  sign: (data: Uint8Array) => Uint8Array;
};

const LOOPBACK = /^(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|::1|::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3})$/;

export async function bindUdp(host: string, port: number, receive: (datagram: Datagram) => void): Promise<Udp> {
  const socket = createSocket({ type: host.includes(":") ? "udp6" : "udp4" });
  socket.on("message", (bytes, from) => {
    if (!LOOPBACK.test(from.address)) return;
    try {
      receive({ bytes, address: from.address, port: from.port });
    } catch {
      return;
    }
  });
  socket.on("error", () => undefined);
  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.bind(port, host, () => {
      socket.off("error", reject);
      resolve();
    });
  });
  let open = true;
  return {
    port: socket.address().port,
    send: (bytes, address, to) => {
      if (open) socket.send(bytes, to, address, () => undefined);
    },
    close: () => new Promise<void>((resolve) => {
      if (!open) return resolve();
      open = false;
      socket.close(() => resolve());
    }),
  };
}

/** @throws {never} */
export const random = (size: number): Uint8Array => randomBytes(size);
/** @throws {never} */
export const hash = (algorithm: "sha1" | "sha256", data: Uint8Array): Uint8Array => createHash(algorithm).update(data).digest();
/** @throws {never} */
export const hmac = (algorithm: "sha1" | "sha256", key: Uint8Array, data: Uint8Array): Uint8Array => createHmac(algorithm, key).update(data).digest();

/** @throws {never} */
export function ecdhP256() {
  const ecdh = createECDH("prime256v1");
  const publicKey: Uint8Array = ecdh.generateKeys();
  return {
    publicKey,
    secret: (peer: Uint8Array): Uint8Array | undefined => {
      try {
        return ecdh.computeSecret(peer);
      } catch {
        return undefined;
      }
    },
  };
}

/** @throws {never} */
export function gcmSeal(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, plaintext: Uint8Array): Uint8Array {
  const cipher = createCipheriv("aes-128-gcm", key, nonce).setAAD(aad);
  return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

/** @throws {never} */
export function gcmOpen(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, sealed: Uint8Array): Uint8Array | undefined {
  if (sealed.length < 16) return undefined;
  try {
    const decipher = createDecipheriv("aes-128-gcm", key, nonce).setAAD(aad).setAuthTag(sealed.subarray(sealed.length - 16));
    return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
  } catch {
    return undefined;
  }
}

/** @throws {never} */
export function p256Signer(): Signer {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return {
    spki: new Uint8Array(publicKey.export({ type: "spki", format: "der" })),
    sign: (data: Uint8Array): Uint8Array => sign("sha256", data, privateKey),
  };
}

/** @throws {never} */
export function certificateVerifies(der: Uint8Array, hashName: "sha1" | "sha256" | "sha384" | "sha512", data: Uint8Array, signature: Uint8Array): boolean {
  try {
    return verify(hashName, data, new X509Certificate(der).publicKey, signature);
  } catch {
    return false;
  }
}

/** @throws {never} */
export function gunzip(bytes: Uint8Array, limit: number): Uint8Array | "too large" | undefined {
  try {
    return gunzipSync(bytes, { maxOutputLength: limit });
  } catch (error) {
    return error instanceof RangeError && "code" in error && error.code === "ERR_BUFFER_TOO_LARGE" ? "too large" : undefined;
  }
}

/** @throws {never} */
export function withMaxHeaderSize<T>(bytes: number, listen: () => T): T {
  const channel = tracingChannel<{ server?: unknown }>("net.server.listen");
  const raise = (message: { server?: unknown }) => {
    if (message.server instanceof HttpServer) Object.assign(message.server, { maxHeaderSize: bytes });
  };
  const handlers = { start: () => undefined, end: () => undefined, asyncStart: raise, asyncEnd: () => undefined, error: () => undefined };
  channel.subscribe(handlers);
  try {
    return listen();
  } finally {
    channel.unsubscribe(handlers);
  }
}

/** @throws {never} */
export const fromBase64 = (text: string): Uint8Array => Buffer.from(text, "base64");
