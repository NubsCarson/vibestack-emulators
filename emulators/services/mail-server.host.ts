import { createServer, type AddressInfo, type Server, type Socket } from "node:net"

const LOOPBACK = /^(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|::1|::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3})$/

export interface Wire {
  readonly ended: () => boolean
  readonly write: (text: string) => void
  readonly end: (text: string, destroy?: boolean) => void
  readonly onData: (handler: (chunk: string) => void) => void
  readonly onClose: (handler: () => void) => void
}

function wire(socket: Socket): Wire {
  return {
    ended: () => socket.writableEnded,
    write: text => { if (text && !socket.writableEnded) socket.write(text, "latin1") },
    end: (text, destroy = false) => { socket.end(text, "latin1", () => { if (destroy) socket.destroy() }) },
    onData: handler => { socket.on("data", (chunk: Buffer) => handler(chunk.toString("latin1"))) },
    onClose: handler => { socket.on("close", handler) },
  }
}

export function lineListeners(host: string) {
  const sockets = new Set<Socket>()
  const servers: Server[] = []
  const listen = async (port: number, start: (wire: Wire) => void) => {
    const server = createServer(socket => {
      if (!LOOPBACK.test(socket.remoteAddress ?? "")) return socket.destroy()
      sockets.add(socket)
      socket.on("close", () => sockets.delete(socket))
      socket.on("error", () => socket.destroy())
      start(wire(socket))
    })
    servers.push(server)
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(port, host, () => resolve()))
    return (server.address() as AddressInfo).port
  }
  const close = async () => {
    for (const socket of sockets) socket.destroy()
    await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))))
  }
  return { listen, close }
}
