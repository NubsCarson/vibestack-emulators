export const baseUrlAliases: Readonly<Record<string,readonly string[]>> = {
  jev:["TYPESAFE_API_BASE_URL"],
  plc:["BLUESKY_API_BASE_URL"],
  "google-places":["GOOGLE_PLACES_API_URL"],
  "connectivity-check":["VITE_CONNECTIVITY_CHECK_BASE_URL"],
  google:["VITE_GOOGLE_API_BASE_URL"],
  grocery:["INSTACART_BASE_URL"],
  "uber-health":["UBER_API_BASE_URL","UBER_AUTH_BASE_URL"],
  reddit:["REDDIT_URL"],
  s3:["AWS_ENDPOINT_URL_S3"],
  kms:["AWS_ENDPOINT_URL_KMS"],
  video:["RUNWAYML_BASE_URL","KLING_BASE_URL","HEYGEN_BASE_URL"]
}

export function baseUrlNames({service,baseUrlEnv}: {service:string,baseUrlEnv:string}) {
  if (!/^[A-Z][A-Z0-9_]*_(URL|ORIGIN)$/.test(baseUrlEnv)) throw new Error("Invalid base URL variable")
  return [baseUrlEnv,...(baseUrlAliases[service] ?? [])]
}

export const baseUrlPaths: Readonly<Record<string,Readonly<Record<string,string>>>> = {
  slack:{ SLACK_API_URL:"/api/" },
  "webhook-sink":{ SLACK_WEBHOOK_URL:"/slack" },
  "cloudflare-ai":{ CLOUDFLARE_API_BASE_URL:"/client/v4" },
  rxnav:{ RXNORM_API_URL:"/REST" },
  openfreemap:{ MAP_STYLE_URL:"/styles/liberty", OPENMAPTILES_TILEJSON_URL:"/planet" },
  telnyx:{ TELNYX_BASE_URL:"/v2" },
  blooio:{ BLOOIO_BASE_URL:"/v4" },
  "microsoft-graph":{ MICROSOFT_GRAPH_API_URL:"/v1.0", MICROSOFT_AUTHORITY_URL:"/common" },
  stripe:{ STRIPE_API_BASE:"" },
  checkbook:{ CHECKBOOK_API_URL:"/v3" },
  tremendous:{ TREMENDOUS_API_URL:"/api/v2" },
  discord:{ DISCORD_API_URL:"/api" },
  telegram:{ TELEGRAM_BOT_API_URL:"/bot", TELEGRAM_FILE_API_URL:"/file/bot" },
  cloudflare:{ CLOUDFLARE_BASE_URL:"/client/v4", CLOUDFLARE_ACCESS_CERTS_URL:"/cdn-cgi/access/certs" },
  turnstile:{ TURNSTILE_SITEVERIFY_URL:"/turnstile/v0/siteverify", TURNSTILE_SCRIPT_URL:"/turnstile/v0/api.js" },
  fcm:{ GOOGLE_OAUTH_TOKEN_URL:"/token" },
  daily:{ DAILY_API_URL:"/v1" },
  "google-dns":{ DOH_RESOLVE_URL:"/resolve" },
  railway:{ RAILWAY_GRAPHQL_URL:"/graphql/v2" },
  lob:{ LOB_API_URL:"/v1" },
  "tiktok-ads":{ TIKTOK_BUSINESS_API_URL:"/open_api/v1.3" },
  "reddit-ads":{ REDDIT_ADS_API_URL:"/api/v3" },
  "x-ads":{ X_ADS_API_URL:"/12" },
  video:{ HEDRA_BASE_URL:"/web-app/public" },
  jev:{
    CLOUDFLARE_AI_GATEWAY_URL:"/client/v4/accounts/acct-1/ai/run",
    CLOUDFLARE_AI_BASE_URL:"/client/v4"
  },
  discovery:{
    GOOGLE_PLACES_BASE_URL:"/google/places/v1",
    YELP_API_BASE_URL:"/venues/yelp/v3",
    YELP_MCP_URL:"/mcp/yelp",
    ATS_GREENHOUSE_BASE_URL:"/ats/greenhouse",
    ATS_LEVER_BASE_URL:"/ats/lever",
    ATS_ASHBY_BASE_URL:"/ats/ashby",
    INDEED_MCP_URL:"/mcp/jobs",
    ADZUNA_API_BASE_URL:"/jobs/adzuna",
    UPWORK_API_BASE_URL:"/exchange/upwork",
    YC_API_BASE_URL:"/jobs/yc",
    TASKRABBIT_API_BASE_URL:"/exchange/taskrabbit/v1",
    HN_ALGOLIA_BASE_URL:"/discovery/hn",
    PUBLIC_EVENTS_FEED_URL:"/public-events/nyc-parks.json",
    MUNICIPAL_OPENDATA_BASE_URL:"/municipal",
    LUMA_API_BASE_URL:"/events/luma",
    EVENTBRITE_API_BASE_URL:"/events/eventbrite",
    MEETUP_GRAPHQL_URL:"/events/meetup/gql-ext",
    OBSERVATORY_TILE_URL:"/tiles/{z}/{x}/{y}.png"
  }
}
