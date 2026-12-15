import { readFileSync } from "node:fs"

export const argv = (): readonly string[] => process.argv.slice(2)
export const env = (name: string): string | undefined => process.env[name]
export const manifestText = (): string => readFileSync(new URL("./manifest.json",import.meta.url),"utf8")
export const print = (line: string) => { process.stdout.write(line) }
export function onStop(stop: () => void) { for (const signal of ["SIGINT","SIGTERM"]) process.once(signal, stop) }
