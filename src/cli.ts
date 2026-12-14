import { startTwins } from "./server.ts"

const port = Number(process.env.PORT ?? 4319)
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid PORT")
const server = await startTwins({ port })
process.stdout.write(`Vibestack simulations · ${server.origin}/\n`)
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => { void server.close() })
