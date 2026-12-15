import { createHash } from "node:crypto";

/** @throws {never} */
export const hexHash = (algorithm: "sha1" | "sha256", data: string | Uint8Array) => createHash(algorithm).update(data).digest("hex");
