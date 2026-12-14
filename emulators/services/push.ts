import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asNumber, asRecord, asString, bearerToken, sendJson, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker, markerValue } from "../data/markers.ts";
import { decodeJwt, isLoopbackHost, nowSeconds, seededP256, servePriorKnowledgeHttp2, verifyJwt } from "./infra.ts";

type Delivery = { id: string; token: string; at: string; payload: unknown; [header: string]: unknown };

export interface ApnsEmulatorState {
  deliveries: Delivery[];
  unregistered: Record<string, number>;
}

export interface FcmEmulatorState {
  accessTokens: Record<string, { expires: number; project: string }>;
  deliveries: Delivery[];
  unregistered: string[];
}

export const APNS_KEY_ID = markerValue("apns", "kid") ?? "";
export const APNS_TEAM_ID = markerValue("apns", "iss") ?? "";
export const APNS_KEY_SEED = "sim-apns-auth-key";
export const FCM_PROJECT_ID = "sim-fcm-project";
const apnsKey = seededP256(APNS_KEY_SEED);
const PUSH_TYPES = ["alert", "background", "location", "voip", "complication", "fileprovider", "mdm", "liveactivity", "pushtotalk", "widgets", "controls"];

function unregister(req: ParsedRequest, res: ServerResponse, apply: (token: string) => void): boolean {
  const token = asString(asRecord(req.body)?.token);
  if (!token) sendJson(res, 400, { ok: false, error: "Send the device token to unregister" });
  else {
    apply(token);
    sendJson(res, 200, { ok: true, token });
  }
  return true;
}

export async function createApnsEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<ApnsEmulatorState>> {
  return servePriorKnowledgeHttp2(options, (inner) => createFixtureServer<ApnsEmulatorState>({
    options: inner,
    createInitial: () => ({ deliveries: [], unregistered: {} }),
    onControl: (req, res, ctx) => {
      if (req.method === "GET" && req.pathname === "/__control/apns/key") {
        sendJson(res, 200, { keyId: APNS_KEY_ID, teamId: APNS_TEAM_ID, privateKey: apnsKey.privateKey.export({ type: "pkcs8", format: "pem" }) });
        return true;
      }
      if (req.method !== "POST" || req.pathname !== "/__control/apns/unregister") return false;
      return unregister(req, res, (token) => { ctx.getState().unregistered[token.toLowerCase()] = Date.now(); });
    },
    onRequest: (req, res, ctx) => {
      const apnsId = req.headers["apns-id"] ?? randomUUID();
      const fail = (status: number, reason: string, extra: Record<string, unknown> = {}) =>
        sendJson(res, status, { reason, ...extra }, { "apns-id": apnsId });
      if (!isLoopbackHost(req, res)) return fail(403, "Forbidden");
      const path = /^\/3\/device\/([^/]*)$/.exec(req.pathname);
      if (!path) return fail(404, "BadPath");
      if (req.method !== "POST") return fail(405, "MethodNotAllowed");
      const auth = /^bearer (.+)$/i.exec(req.headers.authorization ?? "")?.[1];
      if (!auth) return fail(403, "MissingProviderToken");
      const jwt = decodeJwt(auth);
      const iat = asNumber(jwt?.claims.iat);
      if (!jwt || jwt.header.alg !== "ES256" || iat === undefined || !verifyJwt(jwt, apnsKey.publicKey)) return fail(403, "InvalidProviderToken");
      if (!isMarker("apns", req.method, req.pathname, "kid", jwt.header.kid)) return fail(403, "InvalidProviderToken");
      if (!isMarker("apns", req.method, req.pathname, "iss", jwt.claims.iss)) return fail(403, "InvalidProviderToken");
      if (iat > nowSeconds() + 300) return fail(403, "InvalidProviderToken");
      if (iat < nowSeconds() - 3600) return fail(403, "ExpiredProviderToken");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(apnsId)) return fail(400, "BadMessageId");
      const token = path[1] ?? "";
      if (!token) return fail(400, "MissingDeviceToken");
      const topic = req.headers["apns-topic"];
      if (!topic) return fail(400, "MissingTopic");
      if (!/^[A-Za-z0-9.-]+$/.test(topic)) return fail(400, "BadTopic");
      const pushType = req.headers["apns-push-type"] ?? "alert";
      if (!PUSH_TYPES.includes(pushType)) return fail(400, "InvalidPushType");
      if ((pushType === "voip" && !topic.endsWith(".voip")) || (pushType === "liveactivity" && !topic.endsWith(".push-type.liveactivity"))) return fail(400, "TopicDisallowed");
      const priority = req.headers["apns-priority"] ?? (pushType === "background" ? "5" : "10");
      if (!["1", "5", "10"].includes(priority)) return fail(400, "BadPriority");
      const expiration = req.headers["apns-expiration"];
      if (expiration !== undefined && !/^\d+$/.test(expiration)) return fail(400, "BadExpirationDate");
      const collapseId = req.headers["apns-collapse-id"];
      if (collapseId !== undefined && Buffer.byteLength(collapseId) > 64) return fail(400, "BadCollapseId");
      if (req.rawBytes.length === 0) return fail(400, "PayloadEmpty");
      if (req.rawBytes.length > (pushType === "voip" ? 5120 : 4096)) return fail(413, "PayloadTooLarge");
      const payload = asRecord(req.body);
      if (!payload) return fail(400, "BadRequest");
      if (!/^[0-9a-f]{64,200}$/i.test(token)) return fail(400, "BadDeviceToken");
      const state = ctx.getState();
      const gone = state.unregistered[token.toLowerCase()];
      if (gone !== undefined) return fail(410, "Unregistered", { timestamp: gone });
      state.deliveries.push({ id: apnsId, token: token.toLowerCase(), at: new Date().toISOString(), topic, pushType, priority: Number(priority), collapseId, expiration, payload });
      res.writeHead(200, { "apns-id": apnsId, "apns-unique-id": randomUUID(), "content-length": "0" });
      res.end();
    },
  }));
}

const googleError = (res: ServerResponse, code: number, status: string, message: string, fcm?: string, violation?: string) =>
  sendJson(res, code, {
    error: {
      code, message, status,
      ...(fcm ? { details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: fcm },
        ...(violation ? [{ "@type": "type.googleapis.com/google.rpc.BadRequest", fieldViolations: [{ field: violation, description: message }] }] : [])] } : {}),
    },
  });

function messageProblem(message: Record<string, unknown> | undefined): [string, string] | undefined {
  if (!message) return ["message", "Request contains an invalid argument."];
  const targets = ["token", "topic", "condition"].filter((k) => message[k] !== undefined);
  if (targets.length === 0) return ["message", "Recipient of the message is not set."];
  if (targets.length > 1) return ["message", `Invalid value at 'message' (oneof), oneof field 'target' is already set. Cannot set '${targets[1] ?? ""}'`];
  if (message.token !== undefined && !/^[\w:-]{20,4096}$/.test(asString(message.token) ?? "")) return ["message.token", "The registration token is not a valid FCM registration token"];
  if (message.topic !== undefined && !/^(?:\/topics\/)?[\w.~%-]{1,900}$/.test(asString(message.topic) ?? "")) return ["message.topic", "Invalid topic name"];
  if (message.condition !== undefined && !/'[\w.~%-]+' in topics/.test(asString(message.condition) ?? "")) return ["message.condition", "Invalid condition expression"];
  const data = message.data === undefined ? {} : asRecord(message.data);
  if (!data) return ["message.data", "Invalid value at 'message.data' (type.googleapis.com/google.firebase.fcm.v1.Message.DataEntry)"];
  const entries = Object.entries(data);
  const bad = entries.findIndex(([, v]) => typeof v !== "string");
  if (bad >= 0) return [`message.data[${String(bad)}].value`, `Invalid value at 'message.data[${String(bad)}].value' (TYPE_STRING), ${JSON.stringify(entries[bad]?.[1])}`];
  const reserved = entries.find(([k]) => /^(?:from|notification|message_type)$|^(?:google|gcm)\./.test(k));
  if (reserved) return ["message.data", `Invalid data payload key: ${reserved[0]}`];
  const notification = message.notification === undefined ? {} : asRecord(message.notification);
  if (!notification || Object.values(notification).some((v) => typeof v !== "string")) return ["message.notification", "Invalid value at 'message.notification'"];
  const android = asRecord(message.android) ?? {};
  if (android.priority !== undefined && !["normal", "high", "NORMAL", "HIGH"].includes(String(android.priority))) return ["message.android.priority", `Invalid value at 'message.android.priority' (type.googleapis.com/google.firebase.fcm.v1.AndroidMessagePriority), "${String(android.priority)}"`];
  if (android.ttl !== undefined && !/^\d+(?:\.\d{1,9})?s$/.test(String(android.ttl))) return ["message.android.ttl", "Invalid value at 'message.android.ttl' (type.googleapis.com/google.protobuf.Duration)"];
  if (Buffer.byteLength(JSON.stringify({ data, notification })) > 4096) return ["message", "Android message is too big"];
  return undefined;
}

export async function createFcmEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<FcmEmulatorState>> {
  const account = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keyId = randomBytes(20).toString("hex");
  const clientEmail = `firebase-adminsdk-sim@${FCM_PROJECT_ID}.iam.gserviceaccount.com`;
  return createFixtureServer<FcmEmulatorState>({
    options,
    createInitial: () => ({ accessTokens: {}, deliveries: [], unregistered: [] }),
    serializeState: (state) => ({ accessTokens: Object.keys(state.accessTokens).length, deliveries: state.deliveries, unregistered: state.unregistered }),
    onControl: (req, res, ctx) => {
      if (req.method === "GET" && req.pathname === "/__control/service-account") {
        const origin = "http://" + (req.headers.host ?? "127.0.0.1");
        sendJson(res, 200, {
          type: "service_account", project_id: FCM_PROJECT_ID, private_key_id: keyId, private_key: account.privateKey.export({ type: "pkcs8", format: "pem" }),
          client_email: clientEmail, client_id: "100000000000000000001", auth_uri: origin + "/o/oauth2/auth", token_uri: origin + "/token",
          auth_provider_x509_cert_url: origin + "/oauth2/v1/certs", universe_domain: "googleapis.com",
        });
        return true;
      }
      if (req.method !== "POST" || req.pathname !== "/__control/fcm/unregister") return false;
      return unregister(req, res, (token) => { ctx.getState().unregistered.push(token); });
    },
    onRequest: (req, res, ctx) => {
      if (!isLoopbackHost(req, res)) return googleError(res, 403, "PERMISSION_DENIED", "Local requests only");
      const state = ctx.getState();
      const origin = "http://" + (req.headers.host ?? "");
      if (req.pathname === "/token") {
        const body = asRecord(req.body) ?? {};
        const oauth = (status: number, error: string, description: string) => sendJson(res, status, { error, error_description: description });
        if (req.method !== "POST") return oauth(405, "invalid_request", "Method not allowed");
        const grant = asString(body.grant_type);
        const issue = (scope?: string) => {
          const token = "ya29.sim-" + randomBytes(32).toString("base64url");
          state.accessTokens[token] = { expires: Date.now() + 3599_000, project: FCM_PROJECT_ID };
          return sendJson(res, 200, { access_token: token, expires_in: 3599, token_type: "Bearer", ...(scope ? { scope } : {}) });
        };
        if (grant === "urn:ietf:params:oauth:grant-type:jwt-bearer") {
          const jwt = decodeJwt(asString(body.assertion));
          if (!jwt) return oauth(400, "invalid_grant", "Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe. Check your iat and exp values in the JWT claim.");
          if (jwt.header.alg !== "RS256" || !verifyJwt(jwt, account.publicKey)) return oauth(400, "invalid_grant", "Invalid JWT Signature.");
          const [iat, exp, now] = [asNumber(jwt.claims.iat) ?? 0, asNumber(jwt.claims.exp) ?? 0, nowSeconds()];
          if (exp <= now || iat > now + 300 || exp - iat > 3600) return oauth(400, "invalid_grant", "Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe. Check your iat and exp values in the JWT claim.");
          if (jwt.claims.iss !== clientEmail) return oauth(400, "invalid_grant", "Invalid grant: account not found");
          if (![origin + "/token", "https://oauth2.googleapis.com/token"].includes(String(jwt.claims.aud))) return oauth(400, "invalid_grant", "Invalid JWT: Failed audience check.");
          const scopes = String(jwt.claims.scope ?? "").split(" ");
          if (!scopes.some((s) => ["https://www.googleapis.com/auth/firebase.messaging", "https://www.googleapis.com/auth/cloud-platform"].includes(s))) {
            return oauth(400, "invalid_scope", "Invalid OAuth scope or ID token audience provided.");
          }
          return issue();
        }
        if (grant === "refresh_token") {
          if (!isMarker("fcm", req.method, req.pathname, "client_id", body.client_id) || !isMarker("fcm", req.method, req.pathname, "client_secret", body.client_secret)) {
            return oauth(401, "invalid_client", "The OAuth client was not found.");
          }
          if (!isMarker("fcm", req.method, req.pathname, "refresh_token", body.refresh_token)) return oauth(400, "invalid_grant", "Bad Request");
          return issue("https://www.googleapis.com/auth/firebase.messaging");
        }
        return oauth(400, "unsupported_grant_type", "Invalid grant_type: " + (grant ?? ""));
      }
      const send = /^\/v1\/projects\/([^/]+)\/messages:send$/.exec(req.pathname);
      if (!send) return googleError(res, 404, "NOT_FOUND", `The requested URL ${req.pathname} was not found on this server.`);
      if (req.method !== "POST") return googleError(res, 405, "METHOD_NOT_ALLOWED", "Method not allowed");
      const grant = state.accessTokens[bearerToken(req.headers) ?? ""];
      if (!grant || grant.expires < Date.now()) {
        return googleError(res, 401, "UNAUTHENTICATED", "Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential. See https://developers.google.com/identity/sign-in/web/devconsole-project.");
      }
      const project = send[1] ?? "";
      if (project !== grant.project) {
        return googleError(res, 403, "PERMISSION_DENIED", `Permission 'cloudmessaging.messages.create' denied on resource '//cloudresourcemanager.googleapis.com/projects/${project}' (or it may not exist).`);
      }
      const body = asRecord(req.body);
      const message = asRecord(body?.message);
      const problem = messageProblem(message);
      if (problem || !message) return googleError(res, 400, "INVALID_ARGUMENT", problem?.[1] ?? "", "INVALID_ARGUMENT", problem?.[0]);
      const token = asString(message.token);
      if (token && state.unregistered.includes(token)) return googleError(res, 404, "NOT_FOUND", "Requested entity was not found.", "UNREGISTERED");
      if (body?.validate_only === true) return sendJson(res, 200, { name: `projects/${project}/messages/fake_message_id` });
      const id = `0:${String(Date.now())}${randomBytes(3).readUIntBE(0, 3).toString().padStart(8, "0")}%${randomBytes(8).toString("hex")}`;
      state.deliveries.push({ id, token: token ?? "", at: new Date().toISOString(), topic: asString(message.topic)?.replace(/^\/topics\//, ""), condition: message.condition, payload: message });
      return sendJson(res, 200, { name: `projects/${project}/messages/${id}` });
    },
  });
}
