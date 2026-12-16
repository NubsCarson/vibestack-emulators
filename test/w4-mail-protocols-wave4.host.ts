import { connect, type Socket } from "node:net"
import { networkInterfaces } from "node:os"

/** @throws {never} */
export const outsideAddress = () => Object.values(networkInterfaces()).flat().find(n => n?.family === "IPv4" && !n.internal)?.address

/** @throws {never} */
export function lenient(text: string): ReturnType<typeof JSON.parse> {
  try { return JSON.parse(text) } catch { return undefined }
}

/** @throws {never} */
export function wire(port: number, host = "127.0.0.1") {
  const socket: Socket = connect(port, host)
  let buffer = ""
  const closed = new Promise<string>(resolve => socket.on("close", () => resolve(buffer)))
  socket.on("error", () => socket.destroy())
  let waiter: { pattern: RegExp, resolve: (text: string) => void } | undefined
  const check = () => {
    const match = waiter?.pattern.exec(buffer)
    if (!waiter || !match) return
    const text = buffer.slice(0, match.index + match[0].length)
    buffer = buffer.slice(match.index + match[0].length)
    const { resolve } = waiter
    waiter = undefined
    resolve(text)
  }
  socket.on("data", (chunk: Buffer) => { buffer += chunk.toString("latin1"); check() })
  return {
    until: (pattern: RegExp) => new Promise<string>(resolve => { waiter = { pattern, resolve }; check() }),
    /** @throws {never} */
    send: (text: string) => { socket.write(text, "latin1") },
    closed,
    /** @throws {never} */
    close: () => { socket.destroy() },
  }
}
