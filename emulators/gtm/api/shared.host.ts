import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerOptions, type ServerResponse } from "node:http";

type Text = "hex" | "base64" | "base64url";

/** @throws {never} */
export const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
/** @throws {never} */
export const digest = (algorithm: "md5" | "sha256", value: string | Uint8Array, encoding: Text = "hex") =>
  createHash(algorithm).update(value).digest(encoding);
/** @throws {never} */
export const randomText = (size: number, encoding: Text) => randomBytes(size).toString(encoding);
/** @throws {never} */
export const decodeBase64 = (text: string, encoding: "base64" | "base64url"): Uint8Array => Buffer.from(text, encoding);
/** @throws {never} */
export const encodeBase64 = (value: string | Uint8Array, encoding: "base64" | "base64url") => Buffer.from(value).toString(encoding);
export const fixtureText = (name: string) => readFileSync(new URL("./fixtures/" + name + ".json", import.meta.url), "utf8");
/** @throws {never} */
export const httpServer = (options: ServerOptions, listener: (req: IncomingMessage, res: ServerResponse) => void) =>
  createServer(options, listener);
export const listen = (server: Server, port: number) => new Promise<void>((resolve, reject) => {
  server.once("error", reject);
  server.listen(port, "127.0.0.1", resolve);
});
export const closeServer = (server: Server) => new Promise<void>((resolve, reject) => {
  server.close(error => error ? reject(error) : resolve());
  server.closeAllConnections();
});

/** @throws {never} */
export const jsonText = (value: unknown, replacer?: (key: string, value: unknown) => unknown, space?: number): string =>
  JSON.stringify(value, replacer, space);
/** @throws {never} */
export const encodeUrl = (value: string): string => encodeURIComponent(value);
/** @throws {never} */
export const repeatText = (value: string, count: number): string => value.repeat(count);
/** @throws {never} */
export const callSync = <A, B>(fn: (arg: A) => B, arg: A): B => fn(arg);
/** @throws {never} */
export function failError(why: string): never {
  throw new Error(why);
}

export { ApiError } from "./api-error.host.ts";
