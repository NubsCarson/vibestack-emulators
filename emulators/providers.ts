import { dataProviders } from "./data/index.ts"
import { createGoogleEmulator } from "./grace/google.ts"
import { createGroceryEmulator } from "./grace/grocery.ts"
import { createGooglePlacesEmulator } from "./grace/google-places.ts"
import { createRideDispatchEmulator } from "./grace/shared.ts"
import { createCartesiaEmulator } from "./grace/cartesia.ts"
import { createOpenAiEmulator } from "./grace/openai.ts"
import { createCerebrasEmulator } from "./grace/cerebras.ts"
import { createCloudflareAiEmulator } from "./grace/cloudflare-ai.ts"

export const providers = {
  ...dataProviders,
  google: createGoogleEmulator,
  grocery: createGroceryEmulator,
  "google-places": createGooglePlacesEmulator,
  rides: (options: { host: string, port: number }) => createRideDispatchEmulator({
    label: "Demo rides", tripPrefix:"ride", defaultProvider:"Uber"
  }, options),
  cartesia: createCartesiaEmulator,
  openai: createOpenAiEmulator,
  cerebras: createCerebrasEmulator,
  "cloudflare-ai": createCloudflareAiEmulator
}

export async function startProvider(id: string, port = 0) {
  if (!Object.hasOwn(providers, id)) throw new Error("Choose a provider: " + Object.keys(providers).join(", "))
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid PORT")
  return providers[id as keyof typeof providers]({ host:"127.0.0.1", port })
}

if (import.meta.main) {
  const service = await startProvider(process.argv[2],Number(process.env.PORT ?? 0))
  process.stdout.write(`${process.argv[2]} · ${service.origin}\n`)
  for (const signal of ["SIGINT","SIGTERM"]) process.once(signal, () => { void service.stop() })
}
