import type { Duplex } from "node:stream"
import type { EmulatorWebSocket } from "vibestack/emulate"

/** @throws {never} */
export function answerPings(socket: Duplex, ws: () => EmulatorWebSocket | undefined) {
  socket.on("data", (chunk: Buffer) => {
    const link = ws()
    if (chunk[0] === 0x89 && link?.isOpen) link.ping(Buffer.from("ping"))
  })
}
