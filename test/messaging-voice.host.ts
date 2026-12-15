import { readFileSync } from "node:fs"

const manifest = JSON.parse(readFileSync(new URL("../emulators/manifest.json", import.meta.url), "utf8")) as { entries: { service: string, notes: string }[] }

/** @throws {never} */
export const note = (service: string, pattern: RegExp) => pattern.exec(manifest.entries.find(e => e.service === service)?.notes ?? "")?.[1] ?? ""
