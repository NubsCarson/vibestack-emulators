// spec/index.md, "Story: Enter a simulation / Only this machine reaches a site, by a loopback name or a hostname the catalog lists"
import "vibelang/register"

export async function startFrameTwins(origin, run) {
  const { startTwins } = await import("../src/server.vibe")
  const server = await startTwins({port:0,frame:{origin,run}})
  const url = new URL(server.origin)
  url.hostname = new URL(origin).hostname
  return {origin:url.origin,parent:origin,run,directory:url.origin+"/?run="+run,close:server.close}
}

if (import.meta.main) {
  if (process.argv.length !== 4) throw new Error("Usage: pnpm start:frame http://127.0.0.1:5173 demo")
  const server = await startFrameTwins(...process.argv.slice(2))
  process.stdout.write(JSON.stringify(server)+"\n")
  for (const signal of ["SIGTERM","SIGINT"]) process.once(signal,() => { void server.close() })
}
