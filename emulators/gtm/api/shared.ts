import { createHash } from "node:crypto";
import { Schema as S } from "effect";

export const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

export function requireThat(value: unknown, why: string): asserts value {
  if (!value) throw new Error(why);
}

export function fingerprint(value: unknown): string {
  const ordered = JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : item);
  return sha256(ordered);
}

export function parse<T>(schema: S.Decoder<T>, input: unknown): T {
  return S.decodeUnknownSync(schema, { onExcessProperty: "error" })(input);
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: object;
  constructor(status: number, body: object) {
    super("Provider error " + status);
    this.status = status;
    this.body = body;
  }
}
