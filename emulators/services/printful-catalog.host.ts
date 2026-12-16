import { readFileSync, writeFileSync } from "node:fs"

const snapshot = new URL("../fixtures/printful-catalog.json", import.meta.url)

export const snapshotText = (): string => readFileSync(snapshot, "utf8")
export const writeSnapshot = (text: string): void => { writeFileSync(snapshot, text) }
export const print = (line: string): void => { process.stdout.write(line) }

export async function getJson(url: string): Promise<{ status: number, remaining: number, wait: number, body: unknown }> {
  const response = await fetch(url, { headers: { accept: "application/json" } })
  const header = (name: string) => Number(response.headers.get(name) ?? Number.NaN)
  const body: unknown = response.status === 200 ? await response.json() : undefined
  return { status: response.status, remaining: header("x-ratelimit-remaining"), wait: header("retry-after") || header("x-ratelimit-reset") || 60, body }
}
