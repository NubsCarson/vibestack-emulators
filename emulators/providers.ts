import { readFileSync } from "node:fs"
import { createDecisionServer } from "./data/decision/index.ts"
import { createSlackServer } from "./data/slack/index.ts"
import { dataProviders } from "./data/index.ts"
import { baseUrlNames, baseUrlPaths } from "./environment.ts"
import { createGoogleEmulator } from "./services/google.ts"
import { createGroceryEmulator } from "./services/grocery.ts"
import { createGooglePlacesEmulator } from "./services/google-places.ts"
import { createRideDispatchEmulator } from "./services/shared.ts"
import { createCartesiaEmulator } from "./services/cartesia.ts"
import { createOpenAiEmulator } from "./services/openai.ts"
import { createCerebrasEmulator } from "./services/cerebras.ts"
import { createCloudflareAiEmulator } from "./services/cloudflare-ai.ts"
import { createAnthropicEmulator } from "./services/anthropic.ts"
import { createUberHealthEmulator } from "./services/uber-health.ts"
import { createOpenFdaEmulator, createRxNavEmulator } from "./services/drugs.ts"
import { createVectorTileEmulator } from "./services/vector-tiles.ts"
import { createTwilioEmulator } from "./services/twilio.ts"
import { createTelnyxEmulator } from "./services/telnyx.ts"
import { createBlooioEmulator } from "./services/blooio.ts"
import { createResendEmulator } from "./services/resend.ts"
import { createSendGridEmulator } from "./services/sendgrid.ts"
import { createPostmarkEmulator } from "./services/postmark.ts"
import { createAgentMailEmulator } from "./services/agentmail.ts"
import { createMicrosoftGraphEmulator } from "./services/microsoft-graph.ts"
import { createMailAutoconfigEmulator } from "./services/mail-autoconfig.ts"
import { createStripeEmulator } from "./services/stripe.ts"
import { createPlaidEmulator } from "./services/plaid.ts"
import { createCheckbookEmulator } from "./services/checkbook.ts"
import { createTremendousEmulator } from "./services/tremendous.ts"
import { createDiscordEmulator } from "./services/discord.ts"
import { createTelegramEmulator } from "./services/telegram.ts"
import { createSignalEmulator } from "./services/signal.ts"
import { createRedditEmulator } from "./services/reddit.ts"
import { createCloudflareEmulator } from "./services/cloudflare.ts"
import { createTurnstileEmulator } from "./services/turnstile.ts"
import { createS3Emulator } from "./services/s3.ts"
import { createKmsEmulator } from "./services/kms.ts"
import { createAppStoreEmulator } from "./services/appstore.ts"
import { createPlayEmulator } from "./services/play.ts"
import { createWebhookSink } from "./services/webhook-sink.ts"
import { createApnsEmulator, createFcmEmulator } from "./services/push.ts"
import { createLiveKitEmulator } from "./services/livekit.ts"
import { createDailyEmulator } from "./services/daily.ts"
import { createGoogleDnsEmulator } from "./services/google-dns.ts"
import { createPlcEmulator } from "./services/plc.ts"
import { createRailwayEmulator } from "./services/railway.ts"
import { createDubEmulator } from "./services/dub.ts"
import { createPrintfulEmulator } from "./services/printful.ts"
import { createLobEmulator } from "./services/lob.ts"
import { createFourOverEmulator } from "./services/fourover.ts"
import { createMetaAdsEmulator } from "./services/meta-ads.ts"
import { createGoogleAdsEmulator } from "./services/google-ads.ts"
import { createTikTokAdsEmulator } from "./services/tiktok-ads.ts"
import { createRedditAdsEmulator } from "./services/reddit-ads.ts"
import { createXAdsEmulator } from "./services/x-ads.ts"
import { createElevenLabsEmulator } from "./services/elevenlabs.ts"
import { exampleProviders } from "./services/examples.ts"
import { createVideoEmulator } from "./services/video.ts"

export const providers = {
  ...dataProviders,
  ...exampleProviders,
  jev: createDecisionServer,
  slack: createSlackServer,
  google: createGoogleEmulator,
  grocery: createGroceryEmulator,
  "google-places": createGooglePlacesEmulator,
  rides: (options: { host: string, port: number }) => createRideDispatchEmulator({
    label: "Rides", tripPrefix:"ride", defaultProvider:"Uber"
  }, options),
  cartesia: createCartesiaEmulator,
  openai: createOpenAiEmulator,
  cerebras: createCerebrasEmulator,
  "cloudflare-ai": createCloudflareAiEmulator,
  anthropic: createAnthropicEmulator,
  "uber-health": createUberHealthEmulator,
  rxnav: createRxNavEmulator,
  openfda: createOpenFdaEmulator,
  openfreemap: createVectorTileEmulator,
  twilio: createTwilioEmulator,
  telnyx: createTelnyxEmulator,
  blooio: createBlooioEmulator,
  resend: createResendEmulator,
  sendgrid: createSendGridEmulator,
  postmark: createPostmarkEmulator,
  agentmail: createAgentMailEmulator,
  "microsoft-graph": createMicrosoftGraphEmulator,
  "mail-autoconfig": createMailAutoconfigEmulator,
  stripe: createStripeEmulator,
  plaid: createPlaidEmulator,
  checkbook: createCheckbookEmulator,
  tremendous: createTremendousEmulator,
  discord: createDiscordEmulator,
  telegram: createTelegramEmulator,
  signal: createSignalEmulator,
  reddit: createRedditEmulator,
  cloudflare: createCloudflareEmulator,
  turnstile: createTurnstileEmulator,
  s3: createS3Emulator,
  kms: createKmsEmulator,
  appstore: createAppStoreEmulator,
  play: createPlayEmulator,
  "webhook-sink": createWebhookSink,
  apns: createApnsEmulator,
  fcm: createFcmEmulator,
  livekit: createLiveKitEmulator,
  daily: createDailyEmulator,
  "google-dns": createGoogleDnsEmulator,
  plc: createPlcEmulator,
  railway: createRailwayEmulator,
  dub: createDubEmulator,
  printful: createPrintfulEmulator,
  lob: createLobEmulator,
  "4over": createFourOverEmulator,
  "meta-ads": createMetaAdsEmulator,
  "google-ads": createGoogleAdsEmulator,
  "tiktok-ads": createTikTokAdsEmulator,
  "reddit-ads": createRedditAdsEmulator,
  "x-ads": createXAdsEmulator,
  elevenlabs: createElevenLabsEmulator,
  video: createVideoEmulator
}

export async function startProvider(id: string, port = 0) {
  if (!Object.hasOwn(providers, id)) throw new Error("Choose a provider: " + Object.keys(providers).join(", "))
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid PORT")
  return providers[id as keyof typeof providers]({ host:"127.0.0.1", port })
}

if (import.meta.main) {
  const service = process.argv[2]
  let names: string[] | undefined
  if (process.argv.slice(3).includes("--json")) {
    type Entry = { service:string, baseUrlEnv:string }
    const { entries }: { entries:Entry[] } = JSON.parse(readFileSync(new URL("./manifest.json",import.meta.url),"utf8"))
    const entry = entries.find(e => e.service === service)
    if (!entry) throw new Error("Unregistered provider")
    names = baseUrlNames(entry)
  }
  const server = await startProvider(service,Number(process.env.PORT ?? 0))
  const { origin } = server
  for (const signal of ["SIGINT","SIGTERM"]) process.once(signal, () => { void server.stop() })
  const paths = Object.entries(baseUrlPaths[service] ?? {})
  const line = names ? JSON.stringify({service,origin,environment:Object.fromEntries([
    ...names.map(name => [name,origin]), ...paths.map(([name,path]) => [name,origin+path])
  ])})
    : `${service} · ${origin}`
  process.stdout.write(line + "\n")
}
