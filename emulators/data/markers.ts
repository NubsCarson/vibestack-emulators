type Marker = { service: string, route: RegExp, name: string, values: readonly string[] }

const bearer = (service: string, route: RegExp, token: string): Marker =>
  ({ service, route, name: "authorization", values: ["Bearer " + token] })

export const twilioAccount = {
  sid: "AC5ea1c0de5ea1c0de5ea1c0de5ea1c0de", authToken: "sim-twilio-auth-token",
  apiKey: "SK5ea1c0de5ea1c0de5ea1c0de5ea1c0de", apiSecret: "sim-twilio-api-key-secret"
} as const
export const awsKeys = [["AKIASIMULATEDKEY0001", "sim-aws-secret-access-key"]] as const
export const awsSecret = (accessKeyId: string) => awsKeys.find(([id]) => id === accessKeyId)?.[1]
export const turnstileSecrets = ["1x0000000000000000000000000000000AA", "2x0000000000000000000000000000000AA", "3x0000000000000000000000000000000AA", "0x4AAAAAAAsimTurnstileSecretKey"]
export const turnstileSitekeys = ["1x00000000000000000000AA", "2x00000000000000000000AB", "1x00000000000000000000BB", "2x00000000000000000000BB", "3x00000000000000000000FF", "0x4AAAAAAAsimTurnstileSite"]

export const markers: readonly Marker[] = [
  { service: "discovery", route: /^(?:POST \/(?:google\/places|venues\/google)\/v1\/places:(?:searchNearby|searchText)|GET \/(?:google\/places|venues\/google)\/v1\/places\/[\w-]+)$/,
    name: "x-goog-api-key", values: ["sim-google-places-api-key", "mock-twin-google-places-key"] },
  bearer("discovery", /^GET \/venues\/yelp\/v3\/businesses\/[\w-]+$/, "sim-yelp-api-key"),
  bearer("discovery", /^POST \/mcp\/yelp$/, "sim-yelp-mcp-key"),
  bearer("discovery", /^(?:GET|POST) \/(?:events\/meetup\/gql(?:-ext)?|discovery\/meetup(?:\/[\w./-]*)?)$/, "sim-meetup-token"),
  bearer("discovery", /^GET \/events\/eventbrite\/v3\/[\w./-]*$/, "sim-eventbrite-token"),
  bearer("discovery", /^(?:GET \/jobs\/indeed\/v1\/[\w./-]*|POST \/mcp\/jobs)$/, "sim-indeed-token"),
  bearer("discovery", /^GET \/exchange\/taskrabbit\/v1\/[\w./-]*$/, "sim-taskrabbit-token"),
  bearer("discovery", /^(?:GET \/exchange\/upwork\/v1\/[\w./-]*|(?:GET|POST) \/exchange\/upwork\/(?:v1\/)?proposals|POST \/exchange\/upwork\/graphql)$/, "sim-upwork-token"),
  bearer("discovery", /^GET \/exchange\/thumbtack\/v1\/[\w./-]*$/, "sim-thumbtack-token"),
  bearer("discovery", /^GET \/discovery\/github(?:\/[\w./-]*)?$/, "sim-github-token"),
  { service: "discovery", route: /^(?:GET|POST) \/events\/luma\/v1\/[\w./-]*$/, name: "x-luma-api-key", values: ["sim-luma-api-key"] },
  { service: "discovery", route: /^GET \/discovery\/nys_sla(?:_pending)?(?:\/[\w./-]*)?$/, name: "x-app-token", values: ["sim-socrata-app-token"] },
  { service: "discovery", route: /^GET \/jobs\/adzuna\/v1\/[\w./-]*$/, name: "?app_id", values: ["sim-adzuna-app-id"] },
  { service: "discovery", route: /^GET \/jobs\/adzuna\/v1\/[\w./-]*$/, name: "?app_key", values: ["sim-adzuna-app-key"] },
  { service: "google-maps", route: /^(?:GET|POST) \//, name: "x-goog-api-key", values: ["sim-google-maps-key"] },
  { service: "google-maps", route: /^(?:GET|POST) \//, name: "?key", values: ["sim-google-maps-key"] },
  bearer("redis-rest", /^POST \//, "sim-redis-token"),
  { service: "cartesia", route: /^(?:GET|POST) \//, name: "authorization", values: ["Bearer demo-only", "Bearer sim-cartesia-api-key"] },
  { service: "cartesia", route: /^(?:GET|POST) \//, name: "x-api-key", values: ["demo-only", "sim-cartesia-api-key"] },
  ...["?api_key", "?access_token"].map(name => ({ service: "cartesia", route: /^GET \/(?:tts|stt(?:\/turns)?)\/websocket$/,
    name, values: ["demo-only", "sim-cartesia-api-key"] })),
  { service: "anthropic", route: /^(?:GET|POST) \/v1\//, name: "x-api-key", values: ["sim-anthropic-api-key"] },
  bearer("anthropic", /^(?:GET|POST) \/v1\//, "sim-anthropic-auth-token"),
  ...["x-goog-api-key", "?key"].map(name => ({ service: "google-places", route: /^(?:GET \/v1\/places\/[^/]+|POST \/v1\/places:(?:searchText|searchNearby))$/, name,
    values: ["demo-only", "gplaces-test-key", "places-loopback-key", "places-key", "k_places", "sim-google-places-api-key", "sim-google-maps-key"] })),
  bearer("google-places", /^(?:GET \/v1\/places\/[^/]+|POST \/v1\/places:(?:searchText|searchNearby))$/, "demo-only"),
  ...[["?client_id", "sim-uber-health-client-id"], ["?client_secret", "sim-uber-health-client-secret"]].map(([name = "", value = ""]) =>
    ({ service: "uber-health", route: /^POST \/oauth\/v2\/token$/, name, values: [value] })),
  bearer("uber-health", /^(?:GET|POST|DELETE) \/v1\/health\//, "sim-uber-health-access-token"),
  { service: "openfda", route: /^GET \/drug\/label\.json$/, name: "?api_key", values: ["sim-openfda-api-key"] },
  { service: "twilio", route: /^(?:GET|POST|DELETE) \/(?:2010-04-01|v2)\//, name: "basic auth",
    values: [twilioAccount.sid + ":" + twilioAccount.authToken, twilioAccount.apiKey + ":" + twilioAccount.apiSecret] },
  bearer("telnyx", /^(?:GET|POST|PATCH) \/v2\//, "KEYSIMTELNYX_sim-telnyx-api-key"),
  bearer("blooio", /^(?:GET|POST|DELETE) \/v4\//, "sim-blooio-api-key"),
  bearer("resend", /^(?:GET|POST|PATCH|DELETE) \//, "re_sim_resend_api_key"),
  bearer("resend", /^POST \/emails(?:\/batch)?$/, "re_sim_resend_sending_key"),
  bearer("sendgrid", /^(?:GET|POST|PATCH) \/v3\//, "SG.sim-sendgrid.sim-sendgrid-api-key"),
  { service: "postmark", route: /^(?:GET|POST|PUT|DELETE) \//, name: "x-postmark-server-token", values: ["sim-postmark-server-token", "POSTMARK_API_TEST"] },
  bearer("agentmail", /^(?:GET|POST|PATCH|DELETE) \/v0\//, "am_sim_agentmail_api_key"),
  bearer("microsoft-graph", /^(?:GET|POST|PATCH|DELETE) \/v1\.0\//, "sim-graph-access-token"),
  { service: "microsoft-graph", route: /^POST \/[^/]+\/oauth2\/v2\.0\/token$/, name: "client_secret", values: ["sim-graph-client-secret"] },
  { service: "apollo", route: /^(?:GET|POST) \/api\/v1\//, name: "x-api-key", values: ["sim-apollo-api-key"] },
  { service: "stripe", route: /^(?:GET|POST|DELETE) \/v1\//, name: "authorization", values: ["Bearer sk_test_sim_emulator_key", "Bearer rk_test_sim_emulator_key"] },
  { service: "plaid", route: /^POST \//, name: "plaid-client-id", values: ["sim-plaid-client-id"] },
  { service: "plaid", route: /^POST \//, name: "plaid-secret", values: ["sim-plaid-sandbox-secret"] },
  { service: "checkbook", route: /^(?:GET|POST|DELETE) \/v3\//, name: "authorization", values: ["sim-checkbook-key:sim-checkbook-secret"] },
  bearer("tremendous", /^(?:GET|POST) \/api\/v2\//, "TEST_sim-tremendous-api-key"),
  { service: "discord", route: /^(?:GET|POST|PUT|PATCH|DELETE) \/api\/v(?:9|10)\//, name: "authorization",
    values: ["Bot MTEwMDAwMDAwMDAwMDAwMDAwMQ.GsimDc.sim-discord-bot-token-000000000000000000"] },
  { service: "telegram", route: /^(?:GET|POST) \/(?:file\/)?bot\/$/, name: "bot<token>", values: ["7000000001:AAEsimTelegramBotToken-Example12345"] },
  { service: "reddit", route: /^POST \/api\/v1\/access_token$/, name: "authorization",
    values: ["sim-reddit-script-id:sim-reddit-script-secret", "sim-reddit-installed-id:"].map(pair => "Basic " + Buffer.from(pair).toString("base64")) },
  { service: "reddit", route: /^POST \/api\/v1\/access_token$/, name: "?username", values: ["sim_reader"] },
  { service: "reddit", route: /^POST \/api\/v1\/access_token$/, name: "?password", values: ["sim-reddit-password"] },
  bearer("cloudflare", /^(?:GET|POST|PUT|PATCH|DELETE) \/client\/v4\//, "sim-cloudflare-api-token"),
  { service: "turnstile", route: /^POST \/turnstile\/v0\/siteverify$/, name: "secret", values: turnstileSecrets },
  { service: "turnstile", route: /^GET \/turnstile\/v0\/api\.js$/, name: "sitekey", values: turnstileSitekeys },
  ...["s3", "kms"].flatMap(service => [0, 1].map(index => ({ service, route: /^(?:GET|HEAD|PUT|POST|DELETE) \//,
    name: index ? "aws_secret_access_key" : "aws_access_key_id", values: awsKeys.map(pair => pair[index] ?? "") }))),
  { service: "apns", route: /^POST \/3\/device\/[^/]+$/, name: "kid", values: ["SIMKEY0001"] },
  { service: "apns", route: /^POST \/3\/device\/[^/]+$/, name: "iss", values: ["SIMTEAM001"] },
  ...[["client_id", "sim-fcm-client-id.apps.googleusercontent.com"], ["client_secret", "sim-fcm-client-secret"], ["refresh_token", "sim-fcm-refresh-token"]]
    .map(([name, value]) => ({ service: "fcm", route: /^POST \/token$/, name: name ?? "", values: [value ?? ""] })),
  { service: "livekit", route: /^POST \/twirp\//, name: "api_key", values: ["APIsimLiveKitKey"] },
  { service: "livekit", route: /^POST \/twirp\//, name: "api_secret", values: ["sim-livekit-api-secret"] },
  bearer("daily", /^(?:GET|POST|DELETE) \/v1\//, "sim-daily-api-key"),
  bearer("railway", /^POST \/graphql\/v2$/, "sim-railway-api-token"),
  bearer("dub", /^(?:GET|POST|PUT|PATCH|DELETE) \/(?:links|analytics|track)(?:\/[\w.-]*)?$/, "dub_sim_workspace_key"),
  bearer("printful", /^(?:GET|POST|DELETE) \/(?:store|orders|shipping|webhooks)(?:\/[\w@.-]*)*$/, "sim-printful-token"),
  { service: "lob", route: /^(?:GET|POST|DELETE) \/v1\//, name: "basic-auth username", values: ["test_sim_lob_api_key"] },
  { service: "4over", route: /^(?:GET|POST|PUT|PATCH|DELETE) \/(?:printproducts|orders)(?:\/|$)/, name: "?apikey", values: ["sim-4over-public-key"] },
  { service: "4over", route: /^(?:GET|POST|PUT|PATCH|DELETE) \/(?:printproducts|orders)(?:\/|$)/, name: "private key", values: ["sim-4over-private-key"] },
  { service: "meta-ads", route: /^(?:GET|POST|DELETE) \//, name: "access_token", values: ["sim-meta-access-token"] },
  bearer("google-ads", /^(?:GET|POST) \/v\d+\/customers/, "ya29.sim-google-ads-token"),
  { service: "google-ads", route: /^(?:GET|POST) \/v\d+\/customers/, name: "developer-token", values: ["sim-google-ads-developer-token"] },
  { service: "tiktok-ads", route: /^(?:GET|POST) \/open_api\/v1\.3\//, name: "access-token", values: ["sim-tiktok-access-token"] },
  bearer("reddit-ads", /^(?:GET|POST|PATCH) \/api\/v3\//, "sim-reddit-ads-token"),
  ...([["oauth_consumer_key", "sim-x-ads-consumer-key"], ["oauth consumer secret", "sim-x-ads-consumer-secret"], ["oauth_token", "sim-x-ads-access-token"],
    ["oauth token secret", "sim-x-ads-token-secret"]] as const).map(([name, value]) => ({ service: "x-ads", route: /^(?:GET|POST|PUT|DELETE) \/\d+\//, name, values: [value] })),
  { service: "elevenlabs", route: /^(?:GET|POST) \/v[12]\//, name: "xi-api-key", values: ["sim-elevenlabs-api-key"] },
  bearer("video", /^(?:POST \/v1\/image_to_video|(?:GET|DELETE) \/v1\/tasks\/[\w-]+)$/, "sim-runway-api-key"),
  { service: "video", route: /^(?:POST \/v2\/video\/generate|GET \/v1\/video_status\.get|GET \/v2\/(?:avatars|voices)|(?:POST|GET|DELETE) \/v1\/webhook\/endpoint\.(?:add|list|delete))$/,
    name: "x-api-key", values: ["sim-heygen-api-key"] },
  { service: "video", route: /^(?:GET|POST) \/web-app\/public\//, name: "x-api-key", values: ["sim-hedra-api-key"] },
]

export const markerValue = (service: string, name: string, index = 0) =>
  markers.find(marker => marker.service === service && marker.name === name)?.values[index]

export const klingKeys = { accessKey: "sim-kling-access-key", secretKey: "sim-kling-secret-key" } as const

export const isMarker = (service: string, method: string, path: string, name: string, value: unknown) =>
  typeof value === "string" &&
  markers.some(marker => marker.service === service && marker.name === name &&
    marker.route.test(method + " " + path) && marker.values.includes(value))

export const markerNotes = (service: string) => markers.filter(marker => marker.service === service)
  .map(marker => (marker.name.startsWith("?") ? marker.name.slice(1) + "=" : marker.name + ": ") + marker.values.join(" or "))

export const markerValues = (service: string, name: string) =>
  markers.filter(marker => marker.service === service && marker.name === name).flatMap(marker => marker.values)
