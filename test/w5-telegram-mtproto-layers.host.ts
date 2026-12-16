import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { MemoryStorage, tl as tl233 } from "mtcute-core-layer233"
import { addPublicKey } from "mtcute-core-layer233/utils.js"
import { TelegramClient, WebCryptoProvider, WebSocketTransport } from "mtcute-web-layer233"
import { tl as tl236 } from "@mtcute/core"
import { API_HASH, API_ID } from "./w4-telegram-mtproto-wave4.host.ts"

type Server = { readonly origin: string, readonly port: number }
type Named = { readonly displayName: string }
type Texted = { readonly text: string }
export type Reader = {
  sendCode(params: { phone: string }): Promise<unknown>
  start(params: { phone: string, code: () => string, password?: () => string, codeSentCallback: () => void }): Promise<{ readonly id: number, readonly username: string | null }>
  iterDialogs(): AsyncIterable<{ readonly peer: Named }>
  getHistory(peer: string): Promise<readonly Texted[]>
  getFullUser(peer: string): Promise<{ readonly bio: string | null }>
  sendText(peer: string, text: string): Promise<Texted>
  destroy(): Promise<void>
}

export const LAYERS = { legacy: (tl233 as unknown as { LAYER: number }).LAYER, current: (tl236 as unknown as { LAYER: number }).LAYER }

const nested = createRequire(createRequire(import.meta.url).resolve("mtcute-web-layer233"))
const wasmInput = new WebAssembly.Module(readFileSync(nested.resolve("@mtcute/wasm/mtcute.wasm")))

export async function legacyClient(server: Server) {
  const crypto = new WebCryptoProvider({ wasmInput })
  await crypto.initialize()
  addPublicKey(crypto, await (await fetch(server.origin + "/mtproto/server-key.pem")).text())
  const origin = server.origin.replace("http", "ws")
  class LoopbackSocket extends WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(String(url).replace(/^wss:\/\/[^/]+/, origin), protocols)
    }
  }
  return new TelegramClient({ apiId: API_ID, apiHash: API_HASH, storage: new MemoryStorage(), crypto, transport: new WebSocketTransport({ ws: LoopbackSocket }), testMode: true, logLevel: 0 })
}

export async function dialogNames(client: Reader) {
  const names: string[] = []
  for await (const dialog of client.iterDialogs()) names.push(dialog.peer.displayName)
  return names
}

export const signInAs = (client: Reader, phone: string, password?: string) =>
  client.start({ phone, code: () => phone.charAt(5).repeat(5), ...(password ? { password: () => password } : {}), codeSentCallback: () => {} })

/** @throws {never} */
export const unknownObject = (cause: unknown) => {
  const id = (cause as { objectId?: unknown }).objectId
  return typeof id === "number" ? id.toString(16).padStart(8, "0") : undefined
}

export function manifestNotes(service: string) {
  const manifest = JSON.parse(readFileSync(new URL("../emulators/manifest.json", import.meta.url), "utf8")) as { entries: { service: string, notes: string }[] }
  return manifest.entries.find((entry) => entry.service === service)?.notes ?? ""
}
