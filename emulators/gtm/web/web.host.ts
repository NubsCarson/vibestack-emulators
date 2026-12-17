import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Effect } from "effect";

export const webText = (name: string) => readFileSync(new URL("./" + name, import.meta.url), "utf8");
export const readBytes = (url: URL): Uint8Array => readFileSync(url);
export const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
export const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
export const runOrThrow = <A, E>(program: Effect.Effect<A, E>): A => Effect.runSync(program);
/** @throws {never} */
export const jsonText = (value: unknown, replacer?: (key: string, value: unknown) => unknown, space?: number): string =>
  JSON.stringify(value, replacer, space);
/** @throws {never} */
export const encodeUrl = (value: string): string => encodeURIComponent(value);
/** @throws {never} */
export const fixed2 = (value: number): string => value.toFixed(2);
/** @throws {never} */
export const callSync = <A, B>(fn: (arg: A) => B, arg: A): B => fn(arg);
export function refuse(error: unknown): never { throw error }
