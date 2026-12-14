import { computeContractHash } from "vibestack/emulate"
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")
const shared = "shared"
const catalog = [
  ["google", "http", "GOOGLE_API_BASE_URL", ["google","google-mime","calendar","seed-data",shared]],
  ["grocery", "http", "GROCERY_API_URL", ["grocery","seed-data",shared]],
  ["rides", "http", "RIDES_API_URL", [shared]],
  ["google-places", "maps", "GOOGLE_PLACES_BASE_URL", ["google-places"]],
  ["cloudflare-ai", "llm", "CLOUDFLARE_AI_BASE_URL", ["cloudflare-ai",shared]],
  ["cartesia", "voice", "CARTESIA_BASE_URL", ["cartesia",shared]],
  ["openai", "llm", "OPENAI_BASE_URL", ["openai",shared]],
  ["cerebras", "llm", "CEREBRAS_BASE_URL", ["cerebras",shared]]
]
const entries = [{
  service:"websites", kind:"http", baseUrlEnv:"VIBESTACK_TWINS_URL", startCommand:"node src/cli.ts",
  port:4319, healthPath:"/health", notes:"Browser directory and JSON API at /api/catalog. Set ?run=NAME for isolation.",
  files:["spec/index.md","src/cli.ts","src/catalog.ts","src/server.ts","src/bridge.ts","src/illustrations.ts","src/media.ts",...["solar.webm","sky.webm","eclipse.webm","moon.ogg","summer.ogg","blue.ogg"].map(f => "src/media/" + f),"src/registry.ts","src/page.ts","src/tasks.ts","src/buttons.html","src/styles.css","src/workspace.ts","emulators/projects.json","emulators/upstream.json","emulators/sources.json"]
}, ...catalog.map(([service,kind,baseUrlEnv,modules],index) => ({
  service, kind, baseUrlEnv, startCommand:"node emulators/providers.ts " + service, port:4320 + index, healthPath:"/__control/state",
  files:["emulators/providers.ts",...modules.map(id => "emulators/grace/" + id + ".ts")],
  notes:"Adapted from Grace. Synthetic API fixtures only. Supply a local namespace via x-vibestack-namespace."
}))].map(entry => ({...entry, provider:"vibestack-custom", status:"unverified", contractHash:computeContractHash(root,entry.files)}))
const file = new URL("./manifest.json", import.meta.url)
const output = JSON.stringify({version:1,entries}, null, 2) + "\n"
if (process.argv.includes("--check")) {
  if (readFileSync(file,"utf8") !== output) throw new Error("Refresh emulator hashes with pnpm manifest.")
} else writeFileSync(file,output)
