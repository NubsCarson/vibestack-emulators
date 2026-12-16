import { computeContractHash } from "vibestack/emulate"
import { existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs"
import { resolve, relative, sep } from "node:path"
import { closure as importClosure } from "../qa/compile.mjs"
import { dataServices } from "./data/index.vibe"
import { klingKeys, markerNotes } from "./data/markers.vibe"
import { platformServices } from "./platform/serve.mjs"
import { socialExamples } from "./gtm/api/social-fixtures.vibe"
import { telnyxPublicKey } from "./services/telnyx.vibe"
import { blooioSigningSecret } from "./services/blooio.vibe"
import { verifyTestCode } from "./services/twilio.vibe"
import { resendSigningSecret } from "./services/resend.vibe"
import { sendgridPublicKey } from "./services/sendgrid.vibe"
import { graphClients, graphTenantId } from "./services/microsoft-graph.vibe"
import { autoconfigServers } from "./services/mail-autoconfig.vibe"
import { DISCORD_VERIFY_KEY } from "./services/discord.vibe"
import { CLOUDFLARE_ACCOUNT_ID } from "./services/cloudflare.vibe"

const root = resolve(import.meta.dirname, "..")
const shared = "shared"
const catalog = [
  ["google", "http", "GOOGLE_API_BASE_URL", ["google","google-mime","calendar","google-workspace","seed-data",shared]],
  ["grocery", "http", "GROCERY_API_URL", ["grocery","seed-data",shared]],
  ["rides", "http", "RIDES_API_URL", [shared]],
  ["google-places", "maps", "GOOGLE_PLACES_BASE_URL", ["google-places"]],
  ["cloudflare-ai", "llm", "CLOUDFLARE_AI_BASE_URL", ["cloudflare-ai",shared], ["emulators/data/decision/index.ts"]],
  ["cartesia", "voice", "CARTESIA_BASE_URL", ["cartesia",shared,"data/markers"]],
  ["openai", "llm", "OPENAI_BASE_URL", ["openai","openai-media","media","cartesia",shared]],
  ["cerebras", "llm", "CEREBRAS_BASE_URL", ["cerebras",shared]]
]
const messaging = [
  ["twilio","http","TWILIO_BASE_URL",4370,[],["Point twilio-node at TWILIO_BASE_URL by setting client.api.baseUrl, client.lookups.baseUrl and client.verify.baseUrl.",
    "Form-encoded /2010-04-01/Accounts/{AccountSid}/Messages.json, Calls.json and IncomingPhoneNumbers.json, Lookup GET /v2/PhoneNumbers/{number}?Fields=line_type_intelligence, and Verify /v2/Services, /v2/Services/{sid}/Verifications and VerificationCheck.",
    "The account owns +12065550100 and +12065550101. Each GET of a message moves it queued, sent, delivered; each GET of a call moves it queued, ringing, in-progress, which fetches TwiML from Url.",
    "POST /__control/advance {Sid, Status?, Digits?} forces a status or answers a <Gather>; POST /__control/inbound {From, To, Body} posts a signed inbound SMS to the number's SmsUrl and queues its <Message> replies.",
    "StatusCallback, Url and SmsUrl must be loopback URLs; requests carry X-Twilio-Signature (HMAC-SHA1 of the URL and sorted parameters, keyed by the auth token).",
    "Verify test code " + verifyTestCode(6) + " (the first CodeLength digits of 1234567890)."]],
  ["telnyx","voice","TELNYX_API_ORIGIN",4371,[],["Call Control v2 at TELNYX_BASE_URL, which the telnyx SDK reads: POST /calls, GET /calls/{call_control_id} and POST /calls/{call_control_id}/actions/answer, hangup, speak, gather_using_speak, playback_start, transfer, transcription_start, transcription_stop or bridge.",
    "transcription_start (transcription_engine, transcription_tracks inbound, outbound or both) emits call.transcription for speak on the outbound track and for far-end speech; a second transcription_start is 422 90054, and a community engine name needs transcription_engine_config.api_key_ref. bridge {call_control_id} (exactly one of call_control_id, queue or video_room_id; queues and video rooms are not emulated) joins two calls with call.bridged on both legs, at once or when a ringing target answers; prevent_double_bridge refuses a target bridged elsewhere, and hanging up one leg of an established bridge hangs up the other unless park_after_unbridge self or hold_after_unbridge keeps the commanding leg, or park_after_unbridge both keeps either leg.",
    "Use connection_id 2000000000000000001 or POST /call_control_applications; set webhook_event_url (or webhook_url on dial) to a loopback URL.",
    "Webhooks carry telnyx-signature-ed25519 over {telnyx-timestamp}|{body}; verify with public key " + telnyxPublicKey + ".",
    "POST /__control/inbound {from, to, connection_id?} rings an incoming call; POST /__control/advance {call_control_id, event: answered, hangup, gather or transcription, digits?, transcript?} acts for the far end."]],
  ["blooio","http","BLOOIO_API_ORIGIN",4372,[shared],["Messaging v4 at BLOOIO_BASE_URL: POST /messages (Idempotency-Key), GET /chats, GET /chats/{chat_id}/messages, POST /chats/{chat_id}/messages, GET /chats/{chat_id}/messages/{message_id}/status and /webhooks.",
    "The channel is +12065550142. Each status GET moves an outbound message queued, sent, delivered; POST /__control/advance {message_id, status?} and POST /__control/inbound {from, text} drive the rest.",
    "Webhooks go only to loopback URLs with X-Blooio-Signature t={unix},v1={hex HMAC-SHA256 of t.body}; the signing_secret is " + blooioSigningSecret + "."]]
]
const payments = [
  ["stripe","STRIPE_BASE_URL",4380,"Stripe API under /v1 with form-encoded bodies, Stripe-Version, Idempotency-Key, expand[] and starting_after pagination: customers, products, prices, Checkout Sessions with a hosted page at the session url, Billing Portal sessions, subscriptions, invoices, payment intents, refunds, balance, Connect accounts, account links and transfers, webhook endpoints and events. stripe-node takes {host:\"127.0.0.1\",port,protocol:\"http\"}; other SDKs take STRIPE_API_BASE as api_base. Test cards pm_card_visa, pm_card_mastercard and pm_card_amex succeed; pm_card_chargeDeclined, pm_card_chargeDeclinedInsufficientFunds and pm_card_chargeDeclinedExpiredCard decline. Redirect and webhook URLs must be loopback; events are signed with the whsec_ secret returned by POST /v1/webhook_endpoints. Documented Stripe parameters the emulator does not model (for example shipping_address_collection or discounts) are accepted and ignored; names Stripe does not define return parameter_unknown. POST /__control/advance with subscription=sub_ID bills the next period or ends a subscription whose cancel_at has passed."],
  ["plaid","PLAID_BASE_URL",4381,"Plaid sandbox: POST /link/token/create, /sandbox/public_token/create (institutions ins_109508 to ins_109512), /item/public_token/exchange, /item/get, /item/remove, /accounts/get, /auth/get, /identity/get, /transactions/sync and /sandbox/transactions/create. Set the client basePath to PLAID_BASE_URL and send client_id and secret in the JSON body or as PLAID-CLIENT-ID and PLAID-SECRET headers."],
  ["checkbook","CHECKBOOK_BASE_URL",4382,"Checkbook digital checks: POST /v3/check/digital, GET /v3/check (page, per_page, status), GET and DELETE /v3/check/{id} with Authorization: KEY:SECRET. POST /__control/checks/{id} with status IN_PROCESS, PAID, EXPIRED, FAILED or REFUNDED moves a check on."],
  ["tremendous","TREMENDOUS_BASE_URL",4383,"Tremendous rewards: GET /api/v2/products, GET /api/v2/funding_sources, POST and GET /api/v2/orders (reward or rewards; a repeated external_id returns the first order with 201), GET /api/v2/rewards/{id}, POST and GET /api/v2/webhooks with a loopback url, and POST /api/v2/webhooks/{id}/simulate. Webhooks carry Tremendous-Webhook-Signature: sha256=HMAC-SHA256 of the body keyed by the webhook private_key."]
]
const infra = [
  ["cloudflare","CLOUDFLARE_ORIGIN",["cloudflare"],"Cloudflare API v4 at CLOUDFLARE_BASE_URL (origin + /client/v4) with the success, errors, messages, result and result_info envelope: GET /user/tokens/verify, /accounts, /zones and /zones/{id}; DNS records list/create/get/put/patch/delete under /zones/{id}/dns_records; R2 bucket list/create/get/patch/delete under /accounts/{account}/r2/buckets with cf-r2-jurisdiction, cf-r2-storage-class and cursor pagination. List objects under /accounts/{account}/r2/buckets/{bucket}/objects with prefix, delimiter and cursor pagination. Append /{key} for binary PUT, conditional GET and DELETE. The default local request limit is 1 MiB. Cloudflare v4 and S3 use separate object stores. POST /graphql supports Wrangler’s getR2StorageMetrics query for object count and payload bytes. Hyperdrive configs list/create/get/put/patch/delete under /accounts/{account}/hyperdrive/configs; Workers custom domains list, attach (PUT) and get/detach under /accounts/{account}/workers/domains. Account " + CLOUDFLARE_ACCOUNT_ID + " with zones example.com and example.org. The origin is also the Access team domain: GET /cdn-cgi/access/certs serves the RS256 JWKS, POST /__control/access/token with email and aud issues an Access JWT for the Cf-Access-Jwt-Assertion header or CF_Authorization cookie, and GET /cdn-cgi/access/get-identity reads it."],
  ["turnstile","TURNSTILE_BASE_URL",["turnstile"],"POST /turnstile/v0/siteverify (form or JSON secret, response, remoteip, idempotency_key) and the GET /turnstile/v0/api.js widget (implicit .cf-turnstile or turnstile.render; add ?run=NAME to keep tokens in a namespace). Test secrets 1x...AA pass, 2x...AA fail and 3x...AA answer timeout-or-duplicate; test sitekeys yield XXXX.DUMMY.TOKEN.XXXX and 2x sitekeys block. Sitekey 0x4AAAAAAAsimTurnstileSite issues single-use tokens, valid for 300 s, that only secret 0x4AAAAAAAsimTurnstileSecretKey accepts."],
  ["s3","S3_ENDPOINT_URL",["s3"],"S3-compatible storage for AWS S3 and Cloudflare R2 clients, path-style or <bucket>.localhost virtual hosts, any region (auto for R2). SigV4 headers, aws-chunked streaming bodies and presigned URLs. ListBuckets, CreateBucket, HeadBucket, DeleteBucket, GetBucketLocation, ListObjects and ListObjectsV2, PutObject (Content-MD5, x-amz-checksum-crc32/sha1/sha256, If-None-Match: *), GetObject and HeadObject (Range, conditionals, response-* overrides), CopyObject, DeleteObject, DeleteObjects (POST ?delete with Content-MD5 or x-amz-checksum-*, Quiet, at most 1000 keys, DeleteResult XML) and multipart create/upload part/complete/abort, with S3 XML errors."],
  ["kms","KMS_ENDPOINT_URL",["kms"],"AWS KMS JSON 1.1: POST / with X-Amz-Target TrentService.CreateKey, DescribeKey, ListKeys, EnableKey, DisableKey, ScheduleKeyDeletion (7-30 days, default 30) and CancelKeyDeletion, CreateAlias, UpdateAlias, DeleteAlias and ListAliases, GetPublicKey, Encrypt, Decrypt, GenerateDataKey, GenerateDataKeyWithoutPlaintext, Sign and Verify. alias/name and alias ARNs resolve wherever AWS accepts them; a key pending deletion answers KMSInvalidStateException and is deleted with its aliases once its DeletionDate passes. POST /__control/clock {advance_ms} advances time. SYMMETRIC_DEFAULT, RSA_2048/3072/4096, ECC_NIST_P256/P384/P521 and ECC_SECG_P256K1 keys in account 111122223333, SigV4 with service kms."],
  ["apns","APNS_BASE_URL",["push"],"APNs provider API over cleartext HTTP/2 with prior knowledge (http2.connect(APNS_BASE_URL)) and HTTP/1.1 on the same port: POST /3/device/{token} with apns-topic, apns-push-type, apns-priority, apns-expiration, apns-collapse-id and authorization: bearer <ES256 provider token>. The test signing key is the P-256 key whose private scalar is SHA-256 of sim-apns-auth-key; GET /__control/apns/key returns it as a .p8 PEM. POST /__control/apns/unregister with a token makes later sends answer 410 Unregistered. Deliveries appear in /__control/state."],
  ["fcm","FCM_BASE_URL",["push"],"FCM HTTP v1: POST /v1/projects/sim-fcm-project/messages:send with an OAuth token from POST /token (a jwt-bearer assertion signed by the service account from GET /__control/service-account, or the refresh_token grant). POST /__control/fcm/unregister with a token makes sends answer UNREGISTERED. Deliveries appear in /__control/state."],
  ["livekit","LIVEKIT_URL",["livekit","livekit-signal","webhooks",shared],"LiveKit RoomService over Twirp JSON: POST /twirp/livekit.RoomService/CreateRoom, ListRooms, DeleteRoom, ListParticipants, RemoveParticipant, MutePublishedTrack, UpdateParticipant and SendData with an HS256 access token (iss is the API key; video grants roomCreate, roomList, roomAdmin). " +
    "RTC signalling: GET /rtc/validate checks a roomJoin token (200 success or 401/400 with the reason); the /rtc (or /rtc/v1) WebSocket with ?access_token= sends a protobuf JoinResponse, answers offers with a synthetic ice-lite SDP, publishes tracks (add_track to track_published), relays mute, update_metadata, ping and leave, and pushes ParticipantUpdate to the room; a client that sends JSON text frames gets protojson replies, as livekit-server does. This is signalling only: no ICE, DTLS, SCTP or media is carried, so livekit-client or rtc-node Room.connect() times out waiting for the peer connection; observe JoinResponse, ParticipantUpdate, track_published and webhooks instead. " +
    "POST /__control/webhooks {urls} posts room_started, participant_joined, track_published, participant_left and room_finished to loopback URLs as application/webhook+json with an Authorization HS256 JWT (iss is the API key; nbf and exp on the wall clock) whose sha256 claim is the base64 SHA-256 of the body. Empty rooms close after departure_timeout (or empty_timeout if nobody joined); POST /__control/clock {advance_ms} moves time. POST /__control/join with a roomJoin token and tracks adds a participant without a socket."],
  ["daily","DAILY_BASE_URL",["daily"],"Daily REST at DAILY_API_URL (origin + /v1): rooms create, list, get, update and delete, and meeting tokens create and validate (HS256 tokens signed with the API key), with Daily error bodies."],
  ["google-dns","GOOGLE_DNS_BASE_URL",["google-dns"],"Google Public DNS JSON API: GET /resolve?name=&type= (A, AAAA, CNAME, MX, NS, SOA, SRV, TXT, ANY) from the fixture zone example.test, following CNAMEs; other names are NXDOMAIN (Status 3). POST /__control/records with name, type, data and ttl adds records to the run namespace."],
  ["plc","PLC_DIRECTORY_BASE_URL",["plc"],"Use PLC_DIRECTORY_BASE_URL for the read-only DID PLC directory. Set BLUESKY_API_BASE_URL to the same loopback origin for public AppView reads of synthetic text posts. GET /xrpc/app.bsky.feed.getAuthorFeed?actor=operator.example.com&limit=20&filter=posts_no_replies lists original posts. Pass a returned AT URI to GET /xrpc/app.bsky.feed.getPostThread?uri={uri}&depth=1&parentHeight=0 to read direct replies. GET /did:plc:abcdefghijklmnopqrstuvwx or append /data for PLC state. GET /xrpc/com.atproto.identity.resolveHandle?handle=operator.example.com returns the social fixture DID. POST /__control/seed with did, reserved handle and optional loopback pds origin adds or replaces a test identity. No signed operations or remote lookups."]
]
const catalogNotes = {
  google:"Synthetic API fixtures only. Gmail, Calendar, Drive v3 (/drive/v3/files with q, fields, orderBy and pageToken; /upload/drive/v3/files with uploadType media, multipart or resumable; alt=media; permissions), People v1 (people:searchContacts, people/me/connections, otherContacts:search) and Meet v2 (spaces, conferenceRecords; POST /__control/meet/conference {space} starts or ends a conference). Bearer ya29.emu-default-token carries the drive, contacts and meet scopes; issued tokens need the matching https://www.googleapis.com/auth/ scope.",
  openai:"Synthetic API fixtures only. Chat, responses, embeddings, POST /v1/images/generations and /v1/images/edits (url or b64_json; png, jpeg or webp), POST /v1/audio/speech (mp3, opus, aac, flac, wav or pcm; stream_format sse) and POST /v1/audio/transcriptions and /v1/audio/translations (json, text, srt, verbose_json or vtt). Audio from /v1/audio/speech transcribes back to its input."
}
const gtm = [
  ["marketing","MARKETING_BASE_URL",47833],["apollo","APOLLO_BASE_URL",47834],
  ["social","SOCIAL_BASE_URL",47835],["boards","BOARDS_BASE_URL",47836],
  ["community","COMMUNITY_BASE_URL",47837],["mail","MAIL_BASE_URL",47838],
  ["page-reels","PAGE_REELS_BASE_URL",47839],["professional","PROFESSIONAL_BASE_URL",47840],
  ["threads","THREADS_BASE_URL",47841],["pinterest","PINS_BASE_URL",47842]
]
const commerce = [
  ["dub","DUB_BASE_URL",4410,"dub","Dub links API (new Dub({ token, serverURL })): POST/GET /links, PATCH/DELETE /links/{linkId|ext_id}, GET /links/info and /links/count, PUT /links/upsert, POST /links/bulk, GET /analytics (event, groupBy, interval, start, end, linkId), POST /track/lead and /track/sale. GET {origin}/{domain}/{key} redirects, records a click and appends dub_id when trackConversion is set. Register loopback webhooks with POST /__control/webhooks {url, events}; payloads carry Dub-Signature, the HMAC-SHA256 hex of the raw body with whsec_sim_dub_signing_secret."],
  ["printful","PRINTFUL_BASE_URL",4411,"printful","Printful v1 (base https://api.printful.com): GET /store/products and /store/products/{id|@external_id}, POST /orders (?confirm=true), GET /orders, GET/DELETE /orders/{id|@external_id}, POST /orders/{id}/confirm, POST /shipping/rates, GET/POST/DELETE /webhooks with loopback URLs (unsigned, as in v1). POST /__control/orders/{id}/ship fulfils a confirmed order and sends package_shipped and order_updated."],
  ["lob","LOB_BASE_URL",4412,"lob","Lob (SDK basePath LOB_API_URL): POST/GET /v1/addresses, POST /v1/us_verifications with the documented test primary_line values, POST/GET /v1/postcards and /v1/letters (Idempotency-Key), GET/DELETE /v1/postcards|letters/{id}. Basic auth with the API key as username. Register loopback webhooks with POST /__control/webhooks {url, events}; POST /__control/{id}/advance adds the next USPS tracking event. Events carry Lob-Signature, the HMAC-SHA256 hex of `${Lob-Signature-Timestamp}.${raw body}` (timestamp in Unix milliseconds) with sim-lob-webhook-secret."],
  ["4over","FOUROVER_BASE_URL",4413,"fourover","4over (base https://api.4over.com): GET /printproducts/categories, /printproducts/categories/{uuid}/products, /printproducts/products, /printproducts/products/{uuid}, /baseprices and /optiongroups (max, offset), POST /orders and GET /orders/{job_id}/status. GET and DELETE sign with ?apikey=&signature=, POST with Authorization: API {public}:{signature}; signature is HMAC-SHA256 of the HTTP method keyed by SHA-256 hex of the private key. POST /__control/jobs/{job_id}/advance moves a job through production."],
  ["meta-ads","META_GRAPH_BASE_URL",4414,"meta-ads","Meta Marketing API on the Graph path (/v{version}/...): GET/POST /act_100000000000001/campaigns, adsets, ads and adcreatives, GET/POST/DELETE /{id}, GET insights on the account or an object (fields, date_preset, time_range, time_increment, level), and the Conversions API POST /200000000000001/events with event_id deduplication. No spend leaves the emulator; insights are deterministic per ad and day."],
  ["google-ads","GOOGLE_ADS_BASE_URL",4415,"google-ads","Google Ads REST (/v{N}/customers/1234567890/...): googleAds:searchStream and googleAds:search with a GAQL subset (customer, campaign, campaign_budget, conversion_action, metrics, segments.date with DURING or BETWEEN), campaigns:mutate and campaignBudgets:mutate (partialFailure, validateOnly), :uploadClickConversions, GET customers:listAccessibleCustomers. Send developer-token and an OAuth bearer token."],
  ["tiktok-ads","TIKTOK_BUSINESS_BASE_URL",4416,"tiktok-ads","TikTok Marketing API (TIKTOK_BUSINESS_API_URL): POST /open_api/v1.3/campaign/create/, GET /campaign/get/, POST /campaign/status/update/, GET /report/integrated/get/ (BASIC, campaign or advertiser level) and the Events API POST /event/track/ with event_id deduplication. Advertiser 7000000000000000001, pixel CSIMPIXEL00000000001; errors return HTTP 200 with a non-zero code."],
  ["reddit-ads","REDDIT_ADS_BASE_URL",4417,"reddit-ads","Reddit Ads API v3 (REDDIT_ADS_API_URL): GET/POST /api/v3/ad_accounts/a2_fictional01/campaigns, GET/PATCH /api/v3/campaigns/{id} and the Conversions API POST /api/v3/pixels/a2_fictionalpx1/conversion_events with metadata.conversion_id deduplication."],
  ["x-ads","X_ADS_BASE_URL",4418,"x-ads","X Ads API v12 (X_ADS_API_URL) with OAuth 1.0a HMAC-SHA1 signatures: GET /12/accounts, /12/accounts/18ce55fict, funding_instruments, GET/POST /campaigns and /line_items, GET/PUT/DELETE /campaigns|line_items/{id}, and POST /12/measurement/conversions/simpx1 with conversion_id deduplication."]
]
const source = path => existsSync(resolve(root,path)) || !path.endsWith(".ts") ? path : path.slice(0,-3) + ".vibe"
const files = name => readdirSync(resolve(root,"emulators",name),{recursive:true,withFileTypes:true})
  .filter(entry => entry.isFile())
  .map(entry => relative(root, resolve(entry.parentPath,entry.name)).split(sep).join("/")).sort()
const mail = [
  ["resend","RESEND_BASE_URL",4350,["resend","mail",shared],"POST /emails (Idempotency-Key), POST /emails/batch (x-batch-validation strict or permissive), GET /emails/{id}, /domains (list, create, get, POST /domains/{id}/verify) and /webhooks (create, list, get, delete; loopback endpoints only). The from domain must be verified: example.com is seeded and resend.dev is always allowed. Recipients delivered@, bounced@, complained@ and suppressed@resend.dev drive email.* webhooks signed with svix-id, svix-timestamp and svix-signature using signing secret " + resendSigningSecret + ". GET /__control/messages lists sent emails; POST /__control/events {id,event} emits another email.* event."],
  ["sendgrid","SENDGRID_BASE_URL",4351,["sendgrid","mail"],"POST /v3/mail/send answers 202 with X-Message-Id (personalizations, content, categories, custom_args, mail_settings.sandbox_mode, dynamic template_id with dynamic_template_data). POST /v3/templates, GET /v3/templates/{id} and POST /v3/templates/{id}/versions. Event Webhook through GET|PATCH /v3/user/webhooks/event/settings (loopback url) and /v3/user/webhooks/event/settings/signed, signed with ECDSA P-256 public key " + sendgridPublicKey + ". Recipients named bounce@ bounce and are suppressed (later sends are dropped); spamreport@ also report spam. GET /__control/messages; POST /__control/events {id,event}. Set the client baseUrl to SENDGRID_BASE_URL."],
  ["postmark","POSTMARK_BASE_URL",4352,["postmark","mail"],"POST /email, /email/batch, /email/withTemplate and /email/batchWithTemplates; /templates (create, list, get by id or alias); /webhooks (create, list, get, edit, delete; loopback Url with HttpAuth and HttpHeaders). Errors carry ErrorCode and Message. Delivery webhooks follow each send; hardbounce@, softbounce@ and bademailaddress@bounce-testing.postmarkapp.com bounce, and a hard bounce makes the recipient inactive (ErrorCode 406). POSTMARK_API_TEST validates without sending. GET /__control/messages; POST /__control/events {id,event} with Open, Click or SpamComplaint."],
  ["agentmail","AGENTMAIL_BASE_URL",4353,["agentmail","mail"],"AgentMail v0: POST|GET /v0/inboxes, GET|DELETE /v0/inboxes/{inbox_id}, POST .../messages/send, GET .../messages, GET|PATCH .../messages/{message_id}, POST .../messages/{message_id}/reply, GET .../threads and .../threads/{thread_id} with limit and page_token. Mail between inboxes in one namespace arrives with labels received and unread. GET /__control/messages; POST /__control/messages {inbox_id,from,subject,text|html} delivers an outside message. Pass AGENTMAIL_BASE_URL as the SDK baseUrl."],
  ["microsoft-graph","MICROSOFT_GRAPH_BASE_URL",4354,["microsoft-graph","mail"],"Local tenant " + graphTenantId + " (or common, organizations): /{tenant}/oauth2/v2.0/authorize (consent page, loopback redirect_uri, PKCE S256 or plain, response_mode query, fragment or form_post), POST /{tenant}/oauth2/v2.0/token (authorization_code, refresh_token with offline_access), /{tenant}/v2.0/.well-known/openid-configuration and /{tenant}/discovery/v2.0/keys. Public client " + graphClients.public + "; confidential client " + graphClients.confidential + ". Graph v1.0 for Avery Quinn: GET /me, GET /me/messages ($top, $skip, $select, $count, $orderby, $filter with eq, ne, gt, ge, lt, le, contains, startswith, endswith joined by and), GET|PATCH|DELETE /me/messages/{id}, POST /me/sendMail, /me/mailFolders[/{id}[/messages]], GET|POST /me/events and GET|DELETE /me/events/{id}. POST /__control/messages {from,subject,text|html} delivers to the inbox. The token endpoint accepts MSAL's form body (client_info=1 returns client_info, return-client-request-id echoes client-request-id), but MSAL itself refuses an http authority (authority_uri_insecure), so drive MICROSOFT_AUTHORITY_URL with a generic OAuth 2.0 client or raw requests. @microsoft/microsoft-graph-client attaches tokens only to https hosts, so give it a custom auth middleware or set the Authorization header yourself."],
  ["mail-autoconfig","MAIL_AUTOCONFIG_BASE_URL",4355,["mail-autoconfig","mail"],"Thunderbird autoconfig: GET /.well-known/autoconfig/mail/config-v1.1.xml?emailaddress=, /mail/config-v1.1.xml?emailaddress= and ISPDB /v1.1/{domain} for reserved example domains (example.com, example.net, example.org, *.example, *.test). Describes IMAP " + autoconfigServers.host + ":" + autoconfigServers.imap + " and SMTP " + autoconfigServers.host + ":" + autoconfigServers.smtp + " (plain, password-cleartext); those servers are not provided."]
]
const fixtureServer = "emulators/data/fixture-server.ts"
const gtmFiles = [fixtureServer,...files("gtm")]
const platformFiles = files("platform")
const providerFiles = ["emulators/providers.ts","emulators/environment.ts"]
const dataFiles = [...providerFiles,"emulators/services/webhooks.ts",...files("data")]
const entries = [{
  service:"websites", kind:"website", baseUrlEnv:"VIBESTACK_TWINS_URL", startCommand:"node src/cli.ts",
  port:4319, healthPath:"/health", notes:"Browser directory and JSON API at /api/catalog. Set ?run=NAME for isolation.",
  files:["emulators/environment.ts","spec/index.md","src/cli.ts","src/catalog.ts","src/surfaces.json","src/server.ts","src/bridge.ts","research/website-routes.json","src/illustrations.ts","src/marks.ts","src/ui.ts",...files("marks"),
    ...files("productivity"),
    ...["portal.mjs","portal.html","portal.css","NOTICE","LICENSE","assets/Wikipedia-logo-v2.png","assets/Wikipedia-logo-v2-2x.png","assets/sprite-e49fbf32.svg","assets/wikipedia-wordmark-en-25.svg","assets/wikipedia-tagline-en-25.svg","assets/enwiki-25.svg","assets/Solar_System_True_Color_EN.png","assets/Solar_System_True_Color_EN-960.png",
      "assets/Plane_of_Ecliptic.jpg","assets/Inner_solar_system_objects_top_view_for_wiki.png","assets/Interstellar_medium_annotated.jpg"].map(f => "emulators/wikipedia/" + f),
    "src/music.ts","src/music.css","src/client/music.js","src/billdesk.ts","src/billdesk.css","src/solar.ts","src/cloudflare.ts","src/cloudflare.css","src/client/cloudflare.js",...files("cloudflare"),"src/reference.ts","src/reference.css","src/client/reference.js","src/media.ts",...["solar.webm","sky.webm","eclipse.webm","meteor.webm","aurora.webm","lunar.webm","moon.ogg","summer.ogg","blue.ogg"].map(f => "src/media/" + f),"src/registry.ts","src/guide.ts","research/observations.json","research/public-surfaces.json","research/profiles.json","research/control-paths.json","research/touch.json","research/classified-directory.json","research/classified-mobile.json","src/page.ts","src/tasks.ts","src/prompt.ts","src/buttons.html","src/client/controls.js","src/conversations.ts","src/conversations.css","src/social.ts","src/jobs.ts","src/social.css","src/client/social.js","src/client/suggestions.js","src/styles.css","src/search.css","src/search.ts","src/classifieds.ts","src/client/tools.js",...files("controls"),"src/video.ts","src/video.css","src/client/video.js","src/market.ts","src/stores.ts","src/market.css","src/client/ride.js",...files("market"),"src/calendar.ts","src/calendar.css","src/client/calendar.js","src/productivity.ts","src/productivity.css","src/client/productivity.js","src/workspace.ts","emulators/projects.json","emulators/upstream.json","emulators/sources.json"]
}, ...catalog.map(([service,kind,baseUrlEnv,modules,extra = []],index) => ({
  service, kind, baseUrlEnv, startCommand:"node emulators/providers.ts " + service, port:4320 + index, healthPath:"/__control/state",
  files:[...providerFiles,fixtureServer,...(service === "google-places" ? ["emulators/data/google-maps.ts","emulators/data/markers.ts"] : []),
    ...modules.map(id => "emulators/" + (id.includes("/") ? id : "services/" + id) + ".ts"),...extra],
  notes:[service === "google-places"
    ? "POST /v1/places:searchText, POST /v1/places:searchNearby and GET /v1/places/{id} with an X-Goog-FieldMask. Synthetic places only."
    : [catalogNotes[service] ?? "Synthetic API fixtures only.","Supply a local namespace via x-vibestack-namespace."].join(" "),
    ...markerNotes(service).map(marker => "Test credential " + marker + ".")].join(" ")
})), {
  service:"jev",kind:"llm",baseUrlEnv:"TYPESAFE_BASE_URL",port:4328,healthPath:"/__control/state",
  startCommand:"node emulators/providers.ts jev",files:[...providerFiles,fixtureServer,...files("data/decision")],
  notes:"Routing decision fixtures. POST /v1/systemone or the Clef path under /client/v4. Local script only."
}, {
  service:"anthropic",kind:"llm",baseUrlEnv:"ANTHROPIC_BASE_URL",port:4342,healthPath:"/__control/state",
  startCommand:"node emulators/providers.ts anthropic",
  files:[...providerFiles,fixtureServer,"emulators/data/markers.ts",...["anthropic",shared].map(id => "emulators/services/" + id + ".ts")],
  notes:["Messages API: POST /v1/messages (JSON or SSE), POST /v1/messages/count_tokens, GET /v1/models. Send anthropic-version: 2023-06-01. POST /__control/script queues replies.",
    ...markerNotes("anthropic").map(marker => "Test credential " + marker + ".")].join(" ")
}, ...[
  ["uber-health","http","UBER_HEALTH_BASE_URL",4360,"uber-health",
    "Uber Health: POST /oauth/v2/token (client_credentials, scope health), GET or POST /v1/health/trips/estimates, POST and GET /v1/health/trips, GET /v1/health/trips/{id}, POST /v1/health/trips/{id}/cancel or DELETE /v1/health/trips/{id}. Idempotency-Key or X-Uber-Idempotency-Key replays a create. UBER_API_BASE_URL and UBER_AUTH_BASE_URL point at the same origin. POST /__control/advance {request_id,status?} moves a trip; /__control/polling {advance:true} advances on each GET; /__control/clock {advance_seconds} ages fares; /__control/webhook {url} registers a loopback callback that receives requests.status_changed events signed with X-Uber-Signature (hex HMAC-SHA256 of the body keyed by the client secret)."],
  ["rxnav","http","RXNAV_BASE_URL",4361,"drugs",
    "RxNorm REST at RXNORM_API_URL (/REST): rxcui.json?name=, drugs.json?name=, approximateTerm.json?term=, spellingsuggestions.json?name=, rxcui/{rxcui}/allrelated.json, properties.json and ndcs.json. JSON only; the retired interaction API is absent. Keyless, like the public API. Synthetic fixtures for six generic ingredients."],
  ["openfda","http","OPENFDA_BASE_URL",4362,"drugs",
    "openFDA GET /drug/label.json with search (field:term, quoted phrases, AND/OR, .exact, _exists_, [a TO b]), limit, skip, sort and count. Keyless; an api_key must be the synthetic marker. Synthetic label text only."],
  ["openfreemap","maps","OPENFREEMAP_BASE_URL",4363,"vector-tiles",
    "OpenFreeMap-style vector maps: GET /styles/liberty|bright|positron (MapLibre style at MAP_STYLE_URL), /planet (TileJSON), /tiles/{z}/{x}/{y}.pbf (OpenMapTiles-schema Mapbox Vector Tiles, z0-14, synthetic town at -122.42,37.77), /fonts/{fontstack}/{start}-{end}.pbf (block-shaped SDF glyphs for 32-126) and /sprites/ofm[@2x].json|png. CORS open for browser maps; Host must be loopback. Keyless."]
].map(([service,kind,baseUrlEnv,port,module,notes]) => ({
  service,kind,baseUrlEnv,port,healthPath:"/__control/state",startCommand:"node emulators/providers.ts " + service,
  files:[...providerFiles,fixtureServer,"emulators/data/markers.ts",...[module,shared].map(id => "emulators/services/" + id + ".ts")],
  notes:[notes,...markerNotes(service).map(marker => "Test credential " + marker + ".")].join(" ")
})), ...messaging.map(([service,kind,baseUrlEnv,port,modules,notes]) => ({
  service,kind,baseUrlEnv,port,healthPath:"/__control/state",startCommand:"node emulators/providers.ts " + service,
  files:[...providerFiles,fixtureServer,"emulators/data/markers.ts",...[service,"webhooks",...modules].map(id => "emulators/services/" + id + ".ts")],
  notes:[...notes,...markerNotes(service).map(marker => "Test credential " + marker + ".")].join(" ")
})), ...mail.map(([service,baseUrlEnv,port,modules,notes]) => ({
  service,kind:"http",baseUrlEnv,port,healthPath:"/__control/state",startCommand:"node emulators/providers.ts " + service,
  files:[...providerFiles,fixtureServer,"emulators/data/markers.ts",...modules.map(id => "emulators/services/" + id + ".ts")],
  notes:[notes,...markerNotes(service).map(marker => "Test credential " + marker + ".")].join(" ")
})), ...payments.map(([service,baseUrlEnv,port,notes]) => ({
  service,kind:"http",baseUrlEnv,port,healthPath:"/__control/state",startCommand:"node emulators/providers.ts " + service,
  files:[...providerFiles,fixtureServer,"emulators/data/markers.ts",...[service,"callbacks",...(service === "stripe" ? [shared] : [])].map(id => "emulators/services/" + id + ".ts")],
  notes:[notes,...markerNotes(service).map(marker => "Test credential " + marker + ".")].join(" ")
})), ...[
  ["discord","DISCORD_BASE_URL",4390,"Discord REST v10 under /api/v10 (point discord.js rest.api at DISCORD_API_URL): users/@me, users, guilds, channels, members, messages with embeds, components and multipart files, DMs, reactions, application commands, interaction callbacks and followup webhooks, with X-RateLimit-* headers for 50 requests per second per route. GET /api/v10/gateway/bot returns the Gateway WebSocket: HELLO, IDENTIFY to READY and GUILD_CREATE, heartbeats, RESUME and MESSAGE_CREATE dispatches. POST /__control/message injects a user message; POST /__control/interaction injects a slash command or component click, sent over the Gateway or, once PATCH /api/v10/applications/@me sets a loopback interactions_endpoint_url that answers the signed PING, posted with X-Signature-Ed25519 from the seed SHA-256(sim-discord-interactions-signing-key), verify_key " + DISCORD_VERIFY_KEY + ". POST /__control/clock with advance_ms advances the 3 second callback and 15 minute token windows. Set freeze to true to pause that namespace, or false to resume from the same instant."],
  ["telegram","TELEGRAM_API_URL",4391,"Bot API at /bot<token>/<method> (telegraf apiRoot, or python-telegram-bot base_url TELEGRAM_BOT_API_URL): getMe, getChat, sendMessage with HTML, MarkdownV2 or Markdown, editMessageText, deleteMessage, sendPhoto and sendDocument (multipart, file_id, or an URL that is recorded without downloading), getFile with /file/bot<token>/<file_path>, getUpdates (timeout treated as 0), setWebhook, deleteWebhook, getWebhookInfo and answerCallbackQuery. POST /__control/message and /__control/callback_query inject updates; a loopback webhook receives them with X-Telegram-Bot-Api-Secret-Token and POST /__control/deliver retries pending ones. POST /__control/clock with advance_ms advances time. Set freeze to true to pause that namespace, or false to resume from the same instant."],
  ["signal","SIGNAL_BRIDGE_URL",4393,[
    "Local Signal-style simulation. Only synthetic contacts and groups. No account registration, encryption or external delivery.",
    "GET /status, /contacts, /contacts/{id}, /search?q=, /messages?thread=river&limit=10&after=m1 and /messages/{id}.",
    "POST /read {messageId} or /send {to,text,replyTo?,clientMessageId?,attachmentIds?}. Retry with the same clientMessageId for a single delivery.",
    "POST /attachments {name,text} stages a .txt file up to 8192 bytes. GET /attachments/{id} downloads it.",
    "POST /__control/message {from,text,group?,replyTo?,attachmentIds?} adds an incoming fixture. GET /events streams message and read events with Last-Event-ID or ?after= for replay.",
    "Use x-vibestack-namespace per run. POST /__control/reset restores the inbox and closes the run's streams."
  ].join(" ")],
  ["reddit","REDDIT_OAUTH_URL",4392,"OAuth2 at POST /api/v1/access_token: Basic sim-reddit-script-id:sim-reddit-script-secret with the password or client_credentials grant, or sim-reddit-installed-id with an empty secret and the installed_client grant; PRAW oauth_url and reddit_url both point here. Bearer tokens it issues reach /api/v1/me, /api/submit, /api/comment, /api/compose, /api/read_message, /message/inbox, unread and sent, /r/{sub}/new, hot and about (.json optional) and /api/info. Send a descriptive User-Agent. POST /__control/message and /__control/comment add inbound mail and replies; POST /__control/seed {subreddits:[{name,title,description,type:public|restricted|private,subscribers}],accounts:[{name}]} (or bare names) creates or updates subreddits and accounts so any target subreddit or recipient exists; POST /__control/clock with advance_ms advances time. Set freeze to true to pause that namespace, or false to resume from the same instant. A static bearer is refused: mint one from /api/v1/access_token first."]
].map(([service,baseUrlEnv,port,notes]) => ({
  service,kind:"http",baseUrlEnv,port,healthPath:"/__control/state",startCommand:"node emulators/providers.ts " + service,
  files:[...providerFiles,fixtureServer,"emulators/data/markers.ts",...[service,shared].map(id => "emulators/services/" + id + ".ts")],
  notes:[notes,...markerNotes(service).map(marker => "Test credential " + marker + ".")].join(" ")
})), ...[
  ["assistant-biller","ASSISTANT_WORLD_BASE_URL",4423,"GET or POST /v1/world/page (Lookalike, Genuine or Unknown). POST /v1/world/bill with request for a single amount of 5. POST /v1/world/perform with delivery and carried for idempotent receipts. Includes the same canned chooser as assistant-model."],
  ["assistant-model","ASSISTANT_MODEL_BASE_URL",4424,"POST /v1/model/choose with seen containing phase, budget, page, waiting and bill (amount, reviewed, paid). Five deterministic rules from the assistant test respond with Lookup, Review, Fill, Pay or Speak. No model connection. The world routes also run here. Use one origin for both clients to share state."],
  ["chat-webhook","CHAT_WEBHOOK_BASE_URL",4425,"POST /v1/chat/messages with handle and text. GET the same path for the current chat history."],
  ["audit-webhook","AUDIT_WEBHOOK_BASE_URL",4426,"POST /webhooks/counter-audit with event, value and totalUpdates. GET /__control/state for deliveries. Only bearer presence is recorded."],
  ["mini-llm-telemetry","MINI_LLM_TELEMETRY_BASE_URL",4427,"POST /v1/metrics with trainStep and lossBp. Use Authorization: Bearer demo-only. POST /__control/fault with status and remaining for retries. GET /__control/requests for this run's numeric metrics and attempts, including refusals."],
  ["leaderboard","LEADERBOARD_BASE_URL",4428,"POST /v1/scores with nonnegative safe integers score, gold and turns. Use Authorization: Bearer demo-only. GET /v1/scores for descending score then fewest turns. DELETE /v1/scores to restart this run."]
].map(([service,baseUrlEnv,port,notes]) => ({
  service,kind:service === "assistant-model" ? "llm" : "http",baseUrlEnv,port,healthPath:"/__control/state",
  startCommand:"node emulators/providers.ts " + service,
  files:[...providerFiles,fixtureServer,"emulators/services/examples.ts","emulators/services/examples.LICENSE"],
  notes:["Vibestack example adapter.",notes,"Use synthetic data only. Scope by x-vibestack-namespace and POST /__control/reset with {} to reset that namespace."].join(" ")
})), ...[
  ["webhook-sink","WEBHOOK_SINK_URL",4396,[
    "Loopback fixture inbox for synthetic alerts. POST /, /alerts or /fixture-log with a JSON object, or POST /slack with text, blocks or attachments for a plain ok response.",
    "Scope clients with x-vibestack-namespace or ?run=NAME. GET /events?after=0&limit=50 reads up to 64 recent attempts with HTTP status and delivery outcome.",
    "The receiver never forwards requests. Readback omits raw headers, query strings and bodies. It retains up to four short, filtered previews with a demo:, test: or fixture: prefix.",
    "POST /__control/response {status,count?,path?,error?,retryAfter?} overrides the next 1 to 10 matching posts. Use status 429 or 503 with retryAfter from 0 to 60 seconds for retries. Redirects and custom headers are refused.",
    "DELETE /__control/response clears the override. POST /__control/reset with {} clears the current run."
  ].join(" ")],
  ["appstore","APPSTORE_API_BASE_URL",4394,"Apple App Store Connect. GET /v1/apps?filter[bundleId]=test.example.orbit and /v1/builds?filter[app]=1000000001. POST /v1/appStoreVersions for IOS 1.1.0 with build 2000000002, POST /v1/reviewSubmissions and /v1/reviewSubmissionItems, then PATCH /v1/reviewSubmissions/{id} with submitted true. POST /__control/builds with version and versionString to add build metadata. POST /__control/builds/{id}/advance or /__control/reviewSubmissions/{id}/advance to advance local state. Synthetic data only. Omit credentials."],
  ["play","PLAY_API_BASE_URL",4395,"Google Play Android Publisher. POST /androidpublisher/v3/applications/test.example.orbit/edits to open a private copy of the local listing. GET details, listings, bundles and tracks under /edits/{editId}. PUT listings/{language} or tracks/{track}, POST /edits/{editId}:validate and :commit, or DELETE the edit. POST synthetic bytes to /upload/androidpublisher/v3/applications/test.example.orbit/edits/{editId}/bundles?uploadType=media for a sequential local versionCode and checksums. No Android binary parsing. Omit credentials."]
].map(([service,baseUrlEnv,port,notes]) => ({
  service,kind:"http",baseUrlEnv,port,healthPath:"/__control/state",startCommand:"node emulators/providers.ts " + service,
  files:[...providerFiles,fixtureServer,"emulators/services/"+service+".ts"],notes
})), ...infra.map(([service,baseUrlEnv,modules,notes],index) => ({
  service,kind:"http",baseUrlEnv,port:4400 + index,healthPath:"/__control/state",
  startCommand:"node emulators/providers.ts " + service,
  files:[...providerFiles,fixtureServer,"emulators/data/markers.ts",...[...modules,"infra"].map(id => "emulators/services/" + id + ".ts")],
  notes:[notes,...markerNotes(service).map(marker => "Test credential " + marker + ".")].join(" ")
})), ...[
  ["elevenlabs","voice","ELEVENLABS_BASE_URL",4420,"Pass the origin as the ElevenLabs SDK baseUrl (ELEVENLABS_BASE_URL). POST /v1/text-to-speech/{voice_id} plus /stream, /with-timestamps and /stream/with-timestamps with ?output_format=mp3_44100_128, pcm_24000, ulaw_8000, opus_48000_64 or wav_24000 return valid generated audio; GET /v1/voices, /v2/voices, /v1/voices/{voice_id}, /v1/models and /v1/user/subscription. Requests must use a loopback Host and no foreign Origin."],
  ["video","http","VIDEO_GENERATION_BASE_URL",4421,"Async video jobs for Runway (RUNWAYML_BASE_URL; POST /v1/image_to_video, GET or DELETE /v1/tasks/{id}, X-Runway-Version: 2024-11-06), Kling (KLING_BASE_URL; /v1/videos/text2video and /v1/videos/image2video with an HS256 JWT signed by access key " + klingKeys.accessKey + " and secret key " + klingKeys.secretKey + "), HeyGen (HEYGEN_BASE_URL; POST /v2/video/generate, GET /v1/video_status.get, /v1/webhook/endpoint.add signs avatar_video events with the returned secret in the Signature header) and Hedra (HEDRA_BASE_URL; assets, uploads, generations and generations/{id}/status). Each status poll advances queued, running, done; POST /__control/video {id,status} sets a job to queued, running, succeeded or failed. Callbacks and webhooks go only to loopback URLs, are sent after the response that causes them and are recorded with their reply status in /__control/state deliveries. Requests must use a loopback Host and no foreign Origin. Results are small valid MP4, PNG and MP3 files served under /media/."]
].map(([service,kind,baseUrlEnv,port,notes]) => ({
  service,kind,baseUrlEnv,port,healthPath:"/__control/state",startCommand:"node emulators/providers.ts " + service,
  files:[...providerFiles,fixtureServer,"emulators/data/markers.ts",...[service,"media","cartesia"].map(id => "emulators/services/" + id + ".ts")],
  notes:[notes,...markerNotes(service).map(marker => "Test credential " + marker + ".")].join(" ")
})), {
  service:"railway",kind:"http",baseUrlEnv:"RAILWAY_API_BASE_URL",port:4422,healthPath:"/__control/state",
  startCommand:"node emulators/providers.ts railway",
  files:[...providerFiles,fixtureServer,"emulators/data/markers.ts","emulators/platform/graphql-language.ts","emulators/services/railway.ts","emulators/services/railway-graphql.ts"],
  notes:["POST /graphql/v2 (RAILWAY_GRAPHQL_URL) with a GraphQL query, variables and optional operationName. Manage local projects, environments, services and per-environment instance settings. serviceInstanceDeployV2 records a synthetic deployment. No builds, commands, credentials or infrastructure are provisioned.",...markerNotes("railway").map(marker => "Test credential " + marker + ".")].join(" ")
}, {
  service:"slack",kind:"http",baseUrlEnv:"SLACK_BASE_URL",port:4329,healthPath:"/__control/state",
  startCommand:"node emulators/providers.ts slack",
  files:[...providerFiles,fixtureServer,"emulators/data/markers.ts",...["shared","callbacks","webhooks"].map(id => "emulators/services/" + id + ".ts"),...files("data/slack")],
  notes:["Messaging and team fixtures. Use SLACK_API_URL with the demo-only marker or a token from GET /oauth/v2/authorize and oauth.v2.access " +
    "(client 1000000001.2000000001, or 1000000001.2000000002 with token rotation; secret demo-only; loopback redirect_uri). Issued tokens use Slack's formats: " +
    "xoxp- and xoxb- with an all-zero team segment, xoxe.xoxp-1-/xoxe.xoxb-1- with rotation and xoxe-1- refresh tokens. POST /__control/apps {client_id, name, " +
    "redirect_urls (any scheme), rotation, request_url, socket_mode, events, bot_scopes, channels, signing_secret (32 hex), verification_token (24 alphanumerics)} " +
    "registers up to 32 apps and returns its client_secret, signing_secret, xapp- app token and an installed bot token; pass the receiver's signing_secret with " +
    "request_url so url_verification is signed with it, or re-register the same client_id later to keep the issued one. files.getUploadURLExternal returns a " +
    "loopback upload_url on a separate upload host (as Slack's files host) for raw or multipart bytes up to the declared length; files.completeUploadExternal " +
    "shares them and url_private serves them with Bearer auth. apps.connections.open takes an app token and returns a ws:// Socket Mode URL that sends hello, then " +
    "events_api envelopes redelivered on reconnect or POST /__control/events/redeliver until acked, with at most 10 connections per app (an 11th gets a " +
    "too_many_websockets disconnect); POST /__control/socket/disconnect sends a disconnect. Apps with a " +
    "loopback request_url get url_verification and event_callback POSTs signed with X-Slack-Signature v0= and X-Slack-Request-Timestamp. POST /__control/messages " +
    "{channel, user, text, thread_ts} posts as a person; bots receive message and app_mention events in channels they belong to; GET /__control/events lists " +
    "connections, pending envelopes and deliveries.",...markerNotes("slack").map(marker => "Test credential " + marker + ".")].join(" ")
}, ...Object.entries(platformServices).map(([service,baseUrlEnv],index) => ({
  service,kind:service.startsWith("github") ? "http" : "llm",baseUrlEnv,port:4330 + index,
  healthPath:"/__control/state",files:platformFiles,startCommand:"node emulators/platform/serve.mjs --service " + service,
  notes:"Synthetic fixtures. POST /__control/seed for GitHub takes users and orgs (profile fields name, bio, company, location, blog, email, hireable, followers, following, createdAt), repos, commits, pulls, installations, runs (workflow runs with id, headSha, headBranch, path, event, status, conclusion, runNumber, runAttempt, actor), artifacts and releases (tag, name, body, draft, prerelease, author, assets given as content, base64 or json); its app.clientId starts the device flow at /login/device/code. The device verification_uri is https://github.com/login/device; approve locally with GET or POST /login/device and the user_code. Every namespace starts with 18 placeholder users (logins such as avery-example, blake-sample, casey-fixture and devon-placeholder; ids 9100001 to 9100018, repos from 9200001), and a seeded user or org with the same id or login replaces one. Release assets download from /{owner}/{repo}/releases/download/{tag}/{name} or the asset API with accept application/octet-stream through a 302 to a five-minute /__release-assets/ link, and /{owner}/{repo}/commits/{branch}.atom serves the commits feed. POST /__control/clock advances GitHub time and /__control/reply scripts provider responses. Use a fresh x-vibestack-namespace header, or ?run= for URL-only clients and browser pages; browser_download_url carries it."
})), ...Object.entries(dataServices).map(([service,[kind,baseUrlEnv,notes]],index) => ({
  service,kind,baseUrlEnv,port:4334 + index,healthPath:"/__control/state",files:dataFiles,
  startCommand:"node emulators/providers.ts " + service,
  notes:[notes,...markerNotes(service).map(marker => "Test credential " + marker + ".")].join(" ")
})), ...commerce.map(([service,baseUrlEnv,port,module,notes]) => ({
  service,kind:"http",baseUrlEnv,port,healthPath:"/__control/state",startCommand:"node emulators/providers.ts " + service,
  files:[...providerFiles,fixtureServer,"emulators/data/markers.ts",...["commerce",module].map(id => "emulators/services/" + id + ".ts")],
  notes:[notes,"Supply a local namespace via x-vibestack-namespace.",...markerNotes(service).map(marker => "Test credential " + marker + ".")].join(" ")
})), ...gtm.map(([service,baseUrlEnv,port]) => ({
  service,kind:"http",baseUrlEnv,port,healthPath:"/health",files:gtmFiles,
  startCommand:"node emulators/gtm/service.ts " + service,
  notes:["Go-to-market loopback simulation. Start with pnpm gtm:provider " + service + ". Restart to clear state.",
    ...markerNotes(service).map(marker => "Test credential " + marker + "."),
    ...(service === "social" ? ["Test credential authorization: " + Object.keys(socialExamples).map(name => "Bearer rehearsal-" + name).join(" or ") +
      " (one per network, for example Bearer rehearsal-x for every X API v2 route)."] : [])].join(" ")
}))].map(entry => {
  const files = importClosure(root,entry.files.map(source))
  return {...entry, startCommand:entry.startCommand.replace(/^node (\S+)/,(_,script) => "node --import vibelang/register " + source(script)),
    files, provider:"vibestack-custom", status:"unverified", contractHash:computeContractHash(root,files)}
})
const file = new URL("./manifest.json", import.meta.url)
const output = JSON.stringify({version:1,entries}, null, 2) + "\n"
if (process.argv.includes("--check")) {
  if (readFileSync(file,"utf8") !== output) throw new Error("Refresh emulator hashes with pnpm manifest.")
} else writeFileSync(file,output)
