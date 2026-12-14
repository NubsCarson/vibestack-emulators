import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { createFixtureServer } from "../data/fixture-server.ts";
import type { ServerResponse } from "node:http";
import {
  asBoolean,
  asNumber,
  asRecord,
  asString,
  asStringArray,
  bearerToken,
  createPngFixture,
  escapeHtml,
  ownGet,
  paginateSlice,
  randomToken,
  sendHtml,
  sendJson,
  sendRedirect,
  verifyPkceS256,
  type EmulatorContext,
  type EmulatorOptions,
  type ParsedRequest,
  type RunningEmulator,
} from "vibestack/emulate";
import {
  appendPortalUrlToHtml,
  appendPortalUrlToText,
  decodeBase64Flexible,
  formatGmailMessage,
  matchesGmailQuery,
  parseRawRfc822,
  type GoogleEmailMessage,
  type GoogleMessageAttachment,
  type GoogleMessageSuspicion,
} from "./google-mime.ts";
import {
  createSeedGoogleDrafts,
  createSeedGoogleEvents,
  createSeedGoogleMessages,
} from "./seed-data.ts";
import {
  calendarAccessRoles,
  calendarError,
  calendarItems,
  calendarListEntry,
  calendarResource,
  eventOverlapsWindow,
  eventsEnvelope,
  ownCalendar,
  parseEventOptions,
  parseReminders,
  resolveOccurrence,
  validCalendarEvent,
  validCalendarZone,
  wireEvent,
} from "./calendar.ts";
import { readFormOrJson } from "./shared.ts";
import { createWorkspaceState, handleWorkspaceControl, handleWorkspaceRoutes, type GoogleWorkspaceState } from "./google-workspace.ts";

export type { GoogleEmailMessage, GoogleMessageAttachment, GoogleMessageSuspicion } from "./google-mime.ts";

export interface GoogleInjectAttachmentInput {
  readonly filename?: string;
  readonly name?: string;
  readonly mimeType?: string;
  readonly contentType?: string;
  readonly dataBase64?: string;
  readonly data?: string;
}

export interface GoogleInjectEmailInput {
  readonly to?: string | readonly string[];
  readonly from: string;
  readonly fromName?: string;
  readonly replyTo?: string;
  readonly cc?: string | readonly string[];
  readonly bcc?: string | readonly string[];
  readonly subject: string;
  readonly text?: string;
  readonly body?: string;
  readonly html?: string;
  readonly portalUrl?: string;
  readonly attachments?: readonly GoogleInjectAttachmentInput[];
  readonly labelIds?: readonly string[];
  readonly labels?: readonly string[];
  readonly threadId?: string;
  readonly inReplyTo?: string;
  readonly references?: string;
  readonly episodeId?: string;
  readonly receivedAt?: string | number;
}

export interface GoogleInjectEmailResult {
  readonly ok: true;
  readonly id: string;
  readonly threadId: string;
  readonly historyId: string;
  readonly internalDate: string;
  readonly labelIds: readonly string[];
}

export interface GoogleHistoryMessageRef {
  readonly id: string;
  readonly threadId: string;
  readonly labelIds: readonly string[];
}

export interface GoogleHistoryRecord {
  readonly id: string;
  readonly messagesAdded?: readonly { readonly message: GoogleHistoryMessageRef }[];
  readonly messagesDeleted?: readonly { readonly message: GoogleHistoryMessageRef }[];
  readonly labelsAdded?: readonly { readonly message: GoogleHistoryMessageRef; readonly labelIds: readonly string[] }[];
  readonly labelsRemoved?: readonly { readonly message: GoogleHistoryMessageRef; readonly labelIds: readonly string[] }[];
}

export interface GoogleDraftRecord {
  readonly id: string;
  readonly messageId: string;
}

export interface GoogleCalendarTime {
  readonly dateTime?: string;
  readonly date?: string;
  readonly timeZone?: string;
}

export interface GoogleCalendarAttendee {
  readonly email?: string;
  readonly displayName?: string;
  readonly responseStatus?: string;
  readonly self?: boolean;
  readonly organizer?: boolean;
  readonly optional?: boolean;
}

export interface GoogleCalendarReminders {
  readonly useDefault: boolean;
  readonly overrides?: readonly { readonly method: string; readonly minutes: number }[];
}

export interface GoogleCalendarConference {
  readonly createRequest: { readonly requestId: string; readonly conferenceSolutionKey: { readonly type: string }; readonly status: { readonly statusCode: string } };
  readonly entryPoints: readonly { readonly entryPointType: string; readonly uri: string; readonly label: string }[];
  readonly conferenceSolution: { readonly key: { readonly type: string }; readonly name: string; readonly iconUri: string };
  readonly conferenceId: string;
}

export interface GoogleCalendarEvent {
  readonly id: string;
  readonly calendarId: string;
  readonly summary: string;
  readonly description?: string;
  readonly location?: string;
  readonly status: string;
  readonly etag: string;
  readonly eventType: string;
  readonly start: GoogleCalendarTime;
  readonly end: GoogleCalendarTime;
  readonly organizer?: { readonly email: string; readonly displayName?: string; readonly self?: boolean };
  readonly attendees?: readonly GoogleCalendarAttendee[];
  readonly recurrence?: readonly string[];
  readonly recurringEventId?: string;
  readonly reminders?: GoogleCalendarReminders;
  readonly visibility?: string;
  readonly transparency?: string;
  readonly colorId?: string;
  readonly hangoutLink?: string;
  readonly conferenceData?: GoogleCalendarConference;
  readonly created: string;
  readonly updated: string;
  readonly iCalUID: string;
}

export interface GoogleAccount {
  readonly email: string;
  readonly name: string;
}

export interface GoogleGrant {
  readonly email: string;
  readonly scope: string;
  readonly clientId: string;
  readonly nonce?: string;
}

export interface GoogleAuthCodeRecord extends GoogleGrant {
  readonly redirectUri?: string;
  readonly codeChallenge?: string;
  readonly codeChallengeMethod?: string;
}

export interface GoogleTokenRecord {
  readonly email: string;
  readonly scope: string;
  readonly revoked: boolean;
}

export interface GoogleEmulatorState {
  seq: number;
  historyId: number;
  historyFloor: number;
  email: string;
  name: string;
  accounts: GoogleAccount[];
  authCodes: Record<string, GoogleAuthCodeRecord>;
  tokens: Record<string, GoogleTokenRecord>;
  refreshTokens: Record<string, GoogleGrant>;
  messages: GoogleEmailMessage[];
  history: GoogleHistoryRecord[];
  drafts: GoogleDraftRecord[];
  events: GoogleCalendarEvent[];
  workspace: GoogleWorkspaceState;
}

export interface GoogleEmulatorOptions extends EmulatorOptions {
  readonly defaultEmail?: string;
  readonly defaultName?: string;
  readonly accounts?: readonly GoogleAccount[];
  readonly seedDefaultMessages?: boolean;
}

const SYSTEM_LABELS = ["INBOX", "SENT", "DRAFT", "TRASH", "SPAM", "STARRED", "UNREAD", "IMPORTANT"] as const;
const HISTORY_ID_RE = /^[1-9][0-9]{0,19}$/;
const HISTORY_RETAINED = 500;
const NOT_FOUND = { error: { code: 404, message: "Requested entity was not found.", errors: [{ message: "Requested entity was not found.", domain: "global", reason: "notFound" }], status: "NOT_FOUND" } };

function parseInternalDateMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.floor(value);
  if (typeof value === "string" && value.trim() !== "") {
    if (/^\d+$/.test(value.trim())) return Number(value.trim());
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function joinAddressList(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (Array.isArray(value)) {
    const joined = value.filter((item): item is string => typeof item === "string" && item.trim() !== "").join(", ");
    if (joined !== "") return joined;
  }
  return fallback;
}

function normalizeAttachments(
  raw: unknown,
  msgId: string,
): GoogleMessageAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: GoogleMessageAttachment[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const rec = asRecord(raw[i]);
    if (!rec) continue;
    const filename = (asString(rec.filename) ?? asString(rec.name) ?? `attachment-${String(i + 1)}.bin`).trim();
    const mimeType = (asString(rec.mimeType) ?? asString(rec.contentType) ?? "application/octet-stream").trim();
    const encoded = asString(rec.dataBase64) ?? asString(rec.data) ?? "";
    const bytes = decodeBase64Flexible(encoded);
    out.push({
      partId: String(i + 2),
      attachmentId: `att-${msgId}-${String(i + 1)}`,
      filename,
      mimeType,
      size: bytes.byteLength,
      dataBase64Url: bytes.toString("base64url"),
    });
  }
  return out;
}

function parseSuspicion(raw: unknown): GoogleMessageSuspicion | undefined {
  const text = asString(raw)?.trim();
  if (text) return text;
  const rec = asRecord(raw);
  if (!rec) return undefined;
  const level = asString(rec.level);
  const reasons = asStringArray(rec.reasons) ?? [];
  if (!level && reasons.length === 0) return undefined;
  return reasons.length > 0 ? `${level ?? "suspicious"}: ${reasons.join(", ")}` : (level ?? undefined);
}

function defaultGoogleState(options: GoogleEmulatorOptions): GoogleEmulatorState {
  const email = options.defaultEmail ?? "riley@example.test";
  const name = options.defaultName ?? "Riley Park";
  const seedMessages = options.seedDefaultMessages !== false;
  const messages: GoogleEmailMessage[] = seedMessages ? createSeedGoogleMessages(email) : [];
  const drafts: GoogleDraftRecord[] = seedMessages ? createSeedGoogleDrafts() : [];
  return {
    seq: 20,
    historyId: 100,
    historyFloor: Math.min(100, ...messages.map((m) => Number(m.historyId))),
    email,
    name,
    accounts: [...(options.accounts ?? [{ email: "avery@example.test", name: "Avery Stone" }])],
    authCodes: {},
    tokens: {
      "ya29.emu-default-token": { email, scope: "openid email profile gmail calendar drive contacts meet", revoked: false },
    },
    refreshTokens: {},
    messages,
    history: [],
    drafts,
    events: createSeedGoogleEvents(email, name),
    workspace: createWorkspaceState(),
  };
}

function nextHistoryId(state: GoogleEmulatorState): string {
  state.historyId += 1;
  return String(state.historyId);
}

function recordHistory(state: GoogleEmulatorState, entry: GoogleHistoryRecord): void {
  state.history.push(entry);
  const dropped = state.history.length > HISTORY_RETAINED ? state.history.shift() : undefined;
  if (dropped) state.historyFloor = Number(dropped.id);
}

function historyRef(msg: GoogleEmailMessage): GoogleHistoryMessageRef {
  return { id: msg.id, threadId: msg.threadId, labelIds: [...msg.labelIds] };
}

function insertEmailIntoState(
  state: GoogleEmulatorState,
  input: Record<string, unknown>,
  defaultLabels: readonly string[],
): GoogleEmailMessage {
  state.seq += 1;
  const id = `msg-${String(state.seq)}`;
  const rawField = asString(input.raw);
  const parsedRaw = rawField ? parseRawRfc822(rawField) : undefined;
  const fromName = asString(input.fromName)?.trim();
  const rawFrom = asString(input.from)?.trim() ?? parsedRaw?.from ?? "sender@example.invalid";
  const from = fromName && !rawFrom.includes("<") ? `${fromName} <${rawFrom}>` : rawFrom;
  const to = joinAddressList(input.to, parsedRaw?.to ?? state.email);
  const cc = joinAddressList(input.cc, parsedRaw?.cc ?? "") || undefined;
  const bcc = joinAddressList(input.bcc, parsedRaw?.bcc ?? "") || undefined;
  const replyTo = asString(input.replyTo)?.trim() ?? parsedRaw?.replyTo;
  const subject = asString(input.subject) ?? parsedRaw?.subject ?? "(no subject)";
  const portalUrl = asString(input.portalUrl);
  const rawBodyText = asString(input.text) ?? asString(input.body) ?? parsedRaw?.body ?? "";
  const body = appendPortalUrlToText(rawBodyText, portalUrl);
  const html = appendPortalUrlToHtml(asString(input.html) ?? parsedRaw?.html, portalUrl);
  const inReplyTo = asString(input.inReplyTo)?.trim() ?? parsedRaw?.inReplyTo;
  const references = asString(input.references)?.trim() ?? parsedRaw?.references;
  const matchedParent = inReplyTo
    ? state.messages.find((m) => m.messageIdHeader.toLowerCase() === inReplyTo.toLowerCase())
    : undefined;
  const threadId = asString(input.threadId)?.trim() || matchedParent?.threadId || `thr-${String(state.seq)}`;
  const internalDateMs = parseInternalDateMs(input.receivedAt ?? input.internalDate);
  const rawLabels = asStringArray(input.labelIds) ?? asStringArray(input.labels);
  const labelIds = rawLabels && rawLabels.length > 0 ? [...new Set(rawLabels.map((l) => l.trim().toUpperCase()).filter(Boolean))] : [...defaultLabels];
  const explicitAttachments = normalizeAttachments(input.attachments, id);
  const attachments: GoogleMessageAttachment[] =
    explicitAttachments.length > 0
      ? explicitAttachments
      : (parsedRaw?.attachments ?? []).map((att, idx) => ({
          partId: String(idx + 2),
          attachmentId: `att-${id}-${String(idx + 1)}`,
          filename: att.filename,
          mimeType: att.mimeType,
          size: att.size,
          dataBase64Url: att.dataBase64Url,
        }));
  const suspicion = parseSuspicion(input.suspicion);
  const historyId = nextHistoryId(state);
  const created: GoogleEmailMessage = {
    id,
    threadId,
    historyId,
    internalDate: String(internalDateMs),
    from,
    to,
    ...(cc ? { cc } : {}),
    ...(bcc ? { bcc } : {}),
    ...(replyTo ? { replyTo } : {}),
    subject,
    dateHeader: parsedRaw?.dateHeader ?? new Date(internalDateMs).toUTCString(),
    messageIdHeader: parsedRaw?.messageIdHeader ?? `<${id}@mail.google.emu>`,
    ...(inReplyTo ? { inReplyTo } : {}),
    ...(references ? { references } : {}),
    snippet: body.replace(/\s+/g, " ").trim().slice(0, 140),
    body,
    ...(html ? { html } : {}),
    labelIds,
    attachments,
    ...(parsedRaw?.rawMime ? { rawMime: parsedRaw.rawMime } : {}),
    ...(suspicion ? { suspicion } : {}),
  };
  state.messages.push(created);
  recordHistory(state, { id: historyId, messagesAdded: [{ message: historyRef(created) }] });
  return created;
}

function updateMessageLabels(
  state: GoogleEmulatorState,
  msgIndex: number,
  addIds: readonly string[],
  removeIds: readonly string[],
): GoogleEmailMessage {
  const existing = state.messages[msgIndex];
  const before = new Set(existing.labelIds.map((l) => l.toUpperCase()));
  const next = new Set(before);
  const added: string[] = [];
  const removed: string[] = [];
  for (const label of addIds) {
    const upper = label.trim().toUpperCase();
    if (upper && !next.has(upper)) {
      next.add(upper);
      added.push(upper);
    }
  }
  for (const label of removeIds) {
    const upper = label.trim().toUpperCase();
    if (upper && next.has(upper)) {
      next.delete(upper);
      removed.push(upper);
    }
  }
  const historyId = nextHistoryId(state);
  const updated: GoogleEmailMessage = { ...existing, labelIds: [...next], historyId };
  state.messages[msgIndex] = updated;
  const ref = historyRef(updated);
  if (added.length > 0 || removed.length > 0) {
    recordHistory(state, {
      id: historyId,
      ...(added.length > 0 ? { labelsAdded: [{ message: ref, labelIds: added }] } : {}),
      ...(removed.length > 0 ? { labelsRemoved: [{ message: ref, labelIds: removed }] } : {}),
    });
  }
  return updated;
}

function requireGoogleBearer(req: ParsedRequest, res: ServerResponse, state: GoogleEmulatorState): GoogleTokenRecord | undefined {
  const tok = bearerToken(req.headers);
  if (!tok) {
    sendJson(res, 401, { error: { code: 401, message: "Request is missing required authentication credential.", status: "UNAUTHENTICATED" } });
    return undefined;
  }
  const record = ownGet(state.tokens, tok);
  if (!record || record.revoked) {
    sendJson(res, 401, { error: { code: 401, message: "Invalid Credentials", status: "UNAUTHENTICATED" } });
    return undefined;
  }
  return record;
}

let signingKey: { readonly privateKey: KeyObject; readonly jwk: Readonly<Record<string, string>> } | undefined;

function googleSigningKey() {
  if (!signingKey) {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const { n = "", e = "" } = publicKey.export({ format: "jwk" });
    signingKey = { privateKey, jwk: { kty: "RSA", kid: createHash("sha256").update(n).digest("hex").slice(0, 40), alg: "RS256", use: "sig", n, e } };
  }
  return signingKey;
}

function signJwt(claims: Record<string, unknown>): string {
  const { privateKey, jwk } = googleSigningKey();
  const input = [{ alg: "RS256", kid: jwk.kid, typ: "JWT" }, claims].map((part) => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".");
  return `${input}.${sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url")}`;
}

function issuerOf(req: ParsedRequest): string {
  return `http://${req.headers.host ?? "127.0.0.1"}`;
}

function googleAccounts(state: GoogleEmulatorState): readonly GoogleAccount[] {
  return [{ email: state.email, name: state.name }, ...state.accounts.filter((a) => a.email.toLowerCase() !== state.email.toLowerCase())];
}

function googleProfile(state: GoogleEmulatorState, email: string, issuer: string) {
  const account = googleAccounts(state).find((a) => a.email.toLowerCase() === email.toLowerCase()) ?? { email, name: state.name };
  const [givenName = "", ...family] = account.name.split(" ");
  const digits = BigInt(`0x${createHash("sha256").update(account.email.toLowerCase()).digest("hex").slice(0, 16)}`).toString().padStart(20, "0");
  const sub = `1${digits.slice(0, 20)}`;
  return { sub, email: account.email, name: account.name, givenName, familyName: family.join(" "), picture: `${issuer}/a/${sub}=s96-c` };
}

function basicClientId(header: string | undefined): string | undefined {
  const encoded = /^Basic\s+(\S+)$/i.exec(header ?? "")?.[1];
  const id = encoded ? Buffer.from(encoded, "base64").toString("utf8").split(":")[0] : undefined;
  return id ? decodeURIComponent(id) : undefined;
}

function sendTokens(req: ParsedRequest, res: ServerResponse, state: GoogleEmulatorState, grant: GoogleGrant, refreshToken?: string): void {
  const accessToken = randomToken("ya29.emu", 16);
  state.tokens[accessToken] = { email: grant.email, scope: grant.scope, revoked: false };
  const scopes = new Set(grant.scope.split(/\s+/));
  const profile = googleProfile(state, grant.email, issuerOf(req));
  const iat = Math.floor(Date.now() / 1000);
  const idToken = scopes.has("openid")
    ? signJwt({
        iss: issuerOf(req),
        azp: grant.clientId,
        aud: grant.clientId,
        sub: profile.sub,
        ...(scopes.has("email") ? { email: profile.email, email_verified: true } : {}),
        at_hash: createHash("sha256").update(accessToken).digest().subarray(0, 16).toString("base64url"),
        ...(grant.nonce ? { nonce: grant.nonce } : {}),
        ...(scopes.has("profile") ? { name: profile.name, picture: profile.picture, given_name: profile.givenName, family_name: profile.familyName } : {}),
        iat,
        exp: iat + 3600,
      })
    : undefined;
  sendJson(res, 200, {
    access_token: accessToken,
    expires_in: 3600,
    ...(refreshToken ? { refresh_token: refreshToken } : {}),
    scope: grant.scope,
    token_type: "Bearer",
    ...(idToken ? { id_token: idToken } : {}),
  });
}

const LOOPBACK_REDIRECT_RE = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:[0-9]{1,5})?\//;
const AUTHORIZE_PATH = "/o/oauth2/v2/auth";

function accountChooser(params: Readonly<Record<string, string>>, state: GoogleEmulatorState, selected: string | undefined): string {
  const hidden = Object.entries(params)
    .filter(([key]) => !["decision", "login_hint", "prompt"].includes(key))
    .map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}">`)
    .join("");
  const accounts = googleAccounts(state)
    .map((a, i) => `<label><input type="radio" name="login_hint" value="${escapeHtml(a.email)}"${(selected ? a.email.toLowerCase() === selected.toLowerCase() : i === 0) ? " checked" : ""}> ${escapeHtml(a.name)} &lt;${escapeHtml(a.email)}&gt;</label>`)
    .join("<br>");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Choose an account</title><form method="post" action="${AUTHORIZE_PATH}"><h1>Choose an account</h1>${hidden}<fieldset><legend>Account</legend>${accounts}</fieldset><p>${escapeHtml(params.client_id ?? "This app")} wants access to: ${escapeHtml(params.scope ?? "openid email profile")}</p><button name="decision" value="deny">Deny</button> <button name="decision" value="allow">Allow</button></form></html>`;
}

function handleAuthorize(req: ParsedRequest, res: ServerResponse, state: GoogleEmulatorState): void {
  const params = readFormOrJson(req.params, "");
  const redirectUri = params.redirect_uri;
  if (redirectUri && !LOOPBACK_REDIRECT_RE.test(redirectUri)) {
    sendJson(res, 400, { error: "Loopback callback required" });
    return;
  }
  const hint = params.login_hint?.trim();
  const account = hint ? googleAccounts(state).find((a) => a.email.toLowerCase() === hint.toLowerCase()) : googleAccounts(state)[0];
  const prompt = (params.prompt ?? "").split(/\s+/);
  const denied = params.decision !== undefined && params.decision !== "allow";
  if (!denied && (!account || (!params.decision && (prompt.includes("consent") || prompt.includes("select_account"))))) {
    sendHtml(res, 200, accountChooser(params, state, account?.email));
    return;
  }
  const outcome: Record<string, string> = {};
  if (denied || !account) {
    outcome.error = "access_denied";
  } else {
    const code = randomToken("g_code", 12);
    state.authCodes[code] = {
      email: account.email,
      scope: params.scope ?? "openid email profile",
      clientId: params.client_id ?? "",
      ...(params.nonce ? { nonce: params.nonce } : {}),
      ...(redirectUri ? { redirectUri } : {}),
      ...(params.code_challenge ? { codeChallenge: params.code_challenge } : {}),
      ...(params.code_challenge_method ? { codeChallengeMethod: params.code_challenge_method } : {}),
    };
    outcome.code = code;
  }
  if (params.state) outcome.state = params.state;
  if (redirectUri) {
    const target = new URL(redirectUri);
    for (const [key, value] of Object.entries(outcome)) target.searchParams.set(key, value);
    sendRedirect(res, target.toString());
    return;
  }
  sendHtml(res, 200, `<!doctype html><html lang="en"><meta charset="utf-8"><title>Google OAuth</title><h1>Google OAuth</h1><p><code>${escapeHtml(new URLSearchParams(outcome).toString())}</code></p></html>`);
}

function handleToken(req: ParsedRequest, res: ServerResponse, state: GoogleEmulatorState): void {
  const params = readFormOrJson(req.body, req.rawBody);
  const clientId = params.client_id ?? basicClientId(req.headers.authorization) ?? "";
  const grantType = params.grant_type ?? "authorization_code";
  if (grantType === "refresh_token") {
    const grant = ownGet(state.refreshTokens, params.refresh_token);
    if (!grant) {
      sendJson(res, 400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
      return;
    }
    sendTokens(req, res, state, { email: grant.email, scope: grant.scope, clientId: grant.clientId });
    return;
  }
  const code = params.code ?? "";
  const codeEntry = grantType === "authorization_code" && code ? ownGet(state.authCodes, code) : undefined;
  if (grantType === "authorization_code" && code) {
    if (!codeEntry) {
      sendJson(res, 400, { error: "invalid_grant", error_description: "Unknown authorization code" });
      return;
    }
    if (codeEntry.codeChallenge) {
      const verifier = params.code_verifier ?? "";
      const method = (codeEntry.codeChallengeMethod ?? "S256").toUpperCase();
      const ok = method === "S256" ? verifyPkceS256(verifier, codeEntry.codeChallenge) : verifier === codeEntry.codeChallenge;
      if (!ok) {
        sendJson(res, 400, { error: "invalid_grant", error_description: "PKCE code_verifier mismatch" });
        return;
      }
    }
    delete state.authCodes[code];
  }
  const grant: GoogleGrant = {
    email: codeEntry?.email ?? state.email,
    scope: codeEntry?.scope ?? "openid email profile gmail calendar drive contacts meet",
    clientId: codeEntry?.clientId || clientId,
    ...(codeEntry?.nonce ? { nonce: codeEntry.nonce } : {}),
  };
  const refreshToken = randomToken("1//emu", 16);
  state.refreshTokens[refreshToken] = { email: grant.email, scope: grant.scope, clientId: grant.clientId };
  sendTokens(req, res, state, grant, refreshToken);
}

function handleOAuthRoutes(req: ParsedRequest, res: ServerResponse, state: GoogleEmulatorState): boolean {
  if ((req.method === "GET" || req.method === "POST") && req.pathname === AUTHORIZE_PATH) {
    handleAuthorize(req, res, state);
    return true;
  }

  if (req.method === "POST" && req.pathname === "/token") {
    handleToken(req, res, state);
    return true;
  }

  if (req.method === "POST" && req.pathname === "/revoke") {
    const params = readFormOrJson(req.body, req.rawBody);
    const token = params.token ?? req.query.token ?? "";
    const entry = ownGet(state.tokens, token);
    if (entry) state.tokens[token] = { ...entry, revoked: true };
    if (ownGet(state.refreshTokens, token)) delete state.refreshTokens[token];
    sendJson(res, 200, { revoked: true });
    return true;
  }

  if (req.method === "GET" && req.pathname === "/.well-known/openid-configuration") {
    const issuer = issuerOf(req);
    sendJson(res, 200, {
      issuer,
      authorization_endpoint: `${issuer}${AUTHORIZE_PATH}`,
      token_endpoint: `${issuer}/token`,
      userinfo_endpoint: `${issuer}/v1/userinfo`,
      revocation_endpoint: `${issuer}/revoke`,
      jwks_uri: `${issuer}/oauth2/v3/certs`,
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      scopes_supported: ["openid", "email", "profile"],
      token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
      claims_supported: ["aud", "email", "email_verified", "exp", "family_name", "given_name", "iat", "iss", "name", "picture", "sub"],
      code_challenge_methods_supported: ["plain", "S256"],
      grant_types_supported: ["authorization_code", "refresh_token"],
    });
    return true;
  }

  const avatar = req.method === "GET" ? /^\/a\/(\d{21})(?:=[\w-]+)?$/.exec(req.pathname)?.[1] : undefined;
  if (avatar) {
    const issuer = issuerOf(req);
    const known = googleAccounts(state).some((a) => googleProfile(state, a.email, issuer).sub === avatar);
    if (!known) {
      sendJson(res, 404, NOT_FOUND);
      return true;
    }
    const [r = 0, g = 0, b = 0] = createHash("sha256").update(avatar).digest();
    const png = createPngFixture({ width: 96, height: 96, rgba: [r, g, b, 255] });
    res.writeHead(200, { "content-type": "image/png", "content-length": String(png.byteLength), "cache-control": "public, max-age=86400" });
    res.end(png);
    return true;
  }

  if (req.method === "GET" && req.pathname === "/oauth2/v3/certs") {
    sendJson(res, 200, { keys: [googleSigningKey().jwk] });
    return true;
  }

  if (req.method === "GET" && req.pathname === "/oauth2/v2/userinfo") {
    const record = requireGoogleBearer(req, res, state);
    if (!record) return true;
    const profile = googleProfile(state, record.email, issuerOf(req));
    sendJson(res, 200, { id: profile.sub, email: profile.email, verified_email: true, name: profile.name, given_name: profile.givenName, family_name: profile.familyName, picture: profile.picture });
    return true;
  }

  if (req.method === "GET" && (req.pathname === "/oauth2/v3/userinfo" || req.pathname === "/v1/userinfo")) {
    const tok = bearerToken(req.headers);
    const record = tok ? ownGet(state.tokens, tok) : undefined;
    if (tok && record?.revoked) {
      sendJson(res, 401, { error: "invalid_token" });
      return true;
    }
    const profile = googleProfile(state, record?.email ?? state.email, issuerOf(req));
    sendJson(res, 200, { sub: profile.sub, name: profile.name, given_name: profile.givenName, family_name: profile.familyName, picture: profile.picture, email: profile.email, email_verified: true });
    return true;
  }

  return false;
}

function buildLabelStats(state: GoogleEmulatorState, labelId: string) {
  const upper = labelId.toUpperCase();
  const matching = state.messages.filter((m) => m.labelIds.includes(upper));
  const unread = matching.filter((m) => m.labelIds.includes("UNREAD"));
  const threads = new Set(matching.map((m) => m.threadId));
  const unreadThreads = new Set(unread.map((m) => m.threadId));
  return {
    id: upper,
    name: upper,
    type: "system",
    messagesTotal: matching.length,
    messagesUnread: unread.length,
    threadsTotal: threads.size,
    threadsUnread: unreadThreads.size,
  };
}

function handleGmailHistory(req: ParsedRequest, res: ServerResponse, state: GoogleEmulatorState): void {
  const startId = req.query.startHistoryId ?? "";
  if (!HISTORY_ID_RE.test(startId)) {
    sendJson(res, 400, { error: { code: 400, message: "Invalid startHistoryId" } });
    return;
  }
  const startNum = BigInt(startId);
  const currentNum = BigInt(state.historyId);
  if (startNum > currentNum || startNum < BigInt(state.historyFloor)) {
    sendJson(res, 404, NOT_FOUND);
    return;
  }
  const rawTypes = req.url.searchParams
    .getAll("historyTypes")
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter(Boolean);
  const wantedTypes = new Set(rawTypes.length > 0 ? rawTypes : ["messageAdded", "messageDeleted", "labelAdded", "labelRemoved"]);
  const labelFilter = req.query.labelId?.trim().toUpperCase();
  const filtered: GoogleHistoryRecord[] = [];
  for (const entry of state.history) {
    if (BigInt(entry.id) <= startNum) continue;
    const messagesAdded = wantedTypes.has("messageAdded")
      ? (entry.messagesAdded ?? []).filter((e) => !labelFilter || e.message.labelIds.includes(labelFilter))
      : [];
    const messagesDeleted = wantedTypes.has("messageDeleted")
      ? (entry.messagesDeleted ?? []).filter((e) => !labelFilter || e.message.labelIds.includes(labelFilter))
      : [];
    const labelsAdded = wantedTypes.has("labelAdded")
      ? (entry.labelsAdded ?? []).filter((e) => !labelFilter || e.labelIds.includes(labelFilter) || e.message.labelIds.includes(labelFilter))
      : [];
    const labelsRemoved = wantedTypes.has("labelRemoved")
      ? (entry.labelsRemoved ?? []).filter((e) => !labelFilter || e.labelIds.includes(labelFilter) || e.message.labelIds.includes(labelFilter))
      : [];
    if (messagesAdded.length === 0 && messagesDeleted.length === 0 && labelsAdded.length === 0 && labelsRemoved.length === 0) {
      continue;
    }
    filtered.push({
      id: entry.id,
      ...(messagesAdded.length > 0 ? { messagesAdded } : {}),
      ...(messagesDeleted.length > 0 ? { messagesDeleted } : {}),
      ...(labelsAdded.length > 0 ? { labelsAdded } : {}),
      ...(labelsRemoved.length > 0 ? { labelsRemoved } : {}),
    });
  }
  const maxResults = asNumber(req.query.maxResults) ?? 100;
  const page = paginateSlice(filtered, req.query.pageToken, maxResults);
  sendJson(res, 200, {
    historyId: String(state.historyId),
    ...(page.items.length > 0 ? { history: page.items } : {}),
    ...(page.hasMore ? { nextPageToken: page.nextCursor } : {}),
  });
}

function parseFormatParam(raw: string | undefined): "full" | "metadata" | "minimal" | "raw" {
  if (raw === "metadata" || raw === "minimal" || raw === "raw") return raw;
  return "full";
}

function findMessageIndexOr404(
  state: GoogleEmulatorState,
  rawId: string | undefined,
  res: ServerResponse,
): number | undefined {
  const id = decodeURIComponent(rawId ?? "");
  const idx = state.messages.findIndex((m) => m.id === id);
  if (idx < 0) {
    sendJson(res, 404, { error: { code: 404, message: "Message not found" } });
    return undefined;
  }
  return idx;
}

function handleGmailMessageMutation(req: ParsedRequest, res: ServerResponse, state: GoogleEmulatorState): boolean {
  const modifyMatch = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)\/modify$/.exec(req.pathname);
  if (req.method === "POST" && modifyMatch) {
    const idx = findMessageIndexOr404(state, modifyMatch[1], res);
    if (idx === undefined) return true;
    const body = asRecord(req.body);
    const updated = updateMessageLabels(state, idx, asStringArray(body?.addLabelIds) ?? [], asStringArray(body?.removeLabelIds) ?? []);
    sendJson(res, 200, formatGmailMessage(updated, "full"));
    return true;
  }

  const trashMatch = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)\/(trash|untrash)$/.exec(req.pathname);
  if (req.method === "POST" && trashMatch) {
    const idx = findMessageIndexOr404(state, trashMatch[1], res);
    if (idx === undefined) return true;
    const action = trashMatch[2];
    const updated =
      action === "trash"
        ? updateMessageLabels(state, idx, ["TRASH"], ["INBOX"])
        : updateMessageLabels(state, idx, ["INBOX"], ["TRASH"]);
    sendJson(res, 200, formatGmailMessage(updated, "full"));
    return true;
  }

  const attMatch = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)\/attachments\/([^/]+)$/.exec(req.pathname);
  if (req.method === "GET" && attMatch) {
    const msgId = decodeURIComponent(attMatch[1] ?? "");
    const attId = decodeURIComponent(attMatch[2] ?? "");
    const msg = state.messages.find((m) => m.id === msgId);
    const att = msg?.attachments.find((a) => a.attachmentId === attId);
    if (!msg || !att) {
      sendJson(res, 404, { error: { code: 404, message: "Attachment not found" } });
      return true;
    }
    sendJson(res, 200, { attachmentId: att.attachmentId, size: att.size, data: att.dataBase64Url });
    return true;
  }

  const msgMatch = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)$/.exec(req.pathname);
  if (msgMatch) {
    const idx = findMessageIndexOr404(state, msgMatch[1], res);
    if (idx === undefined) return true;
    if (req.method === "GET") {
      const format = parseFormatParam(req.query.format);
      const metadataHeaders = req.url.searchParams.getAll("metadataHeaders");
      sendJson(res, 200, formatGmailMessage(state.messages[idx], format, metadataHeaders));
      return true;
    }
    if (req.method === "DELETE") {
      const removed = state.messages.splice(idx, 1)[0];
      const historyId = nextHistoryId(state);
      recordHistory(state, { id: historyId, messagesDeleted: [{ message: historyRef(removed) }] });
      res.writeHead(204);
      res.end();
      return true;
    }
  }

  return false;
}

function handleGmailRoutes(req: ParsedRequest, res: ServerResponse, state: GoogleEmulatorState): boolean {
  if (!req.pathname.startsWith("/gmail/v1/users/me")) return false;
  if (!requireGoogleBearer(req, res, state)) return true;

  if (req.method === "GET" && req.pathname === "/gmail/v1/users/me/profile") {
    const threads = new Set(state.messages.map((m) => m.threadId));
    sendJson(res, 200, {
      emailAddress: state.email,
      messagesTotal: state.messages.length,
      threadsTotal: threads.size,
      historyId: String(state.historyId),
    });
    return true;
  }

  if (req.method === "GET" && req.pathname === "/gmail/v1/users/me/history") {
    handleGmailHistory(req, res, state);
    return true;
  }

  if (req.method === "GET" && req.pathname === "/gmail/v1/users/me/labels") {
    sendJson(res, 200, { labels: SYSTEM_LABELS.map((id) => buildLabelStats(state, id)) });
    return true;
  }

  const labelMatch = /^\/gmail\/v1\/users\/me\/labels\/([^/]+)$/.exec(req.pathname);
  if (req.method === "GET" && labelMatch) {
    const labelId = decodeURIComponent(labelMatch[1] ?? "").toUpperCase();
    sendJson(res, 200, buildLabelStats(state, labelId));
    return true;
  }

  const threadMatch = /^\/gmail\/v1\/users\/me\/threads\/([^/]+)$/.exec(req.pathname);
  if (req.method === "GET" && threadMatch) {
    const threadId = decodeURIComponent(threadMatch[1] ?? "");
    const msgs = state.messages
      .filter((m) => m.threadId === threadId)
      .sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    if (msgs.length === 0) {
      sendJson(res, 404, { error: { code: 404, message: "Thread not found" } });
      return true;
    }
    const format = parseFormatParam(req.query.format);
    const metadataHeaders = req.url.searchParams.getAll("metadataHeaders");
    const maxHist = msgs.reduce((max, m) => (BigInt(m.historyId) > max ? BigInt(m.historyId) : max), 1n);
    sendJson(res, 200, {
      id: threadId,
      historyId: String(maxHist),
      messages: msgs.map((m) => formatGmailMessage(m, format, metadataHeaders)),
    });
    return true;
  }

  if (req.pathname === "/gmail/v1/users/me/messages") {
    if (req.method === "GET") {
      const q = req.query.q ?? "";
      const labelFilter = req.url.searchParams
        .getAll("labelIds")
        .flatMap((v) => v.split(","))
        .map((v) => v.trim())
        .filter(Boolean);
      const includeSpamTrash = asBoolean(req.query.includeSpamTrash) ?? false;
      const maxResults = asNumber(req.query.maxResults) ?? 100;
      const visible = state.messages
        .filter((m) => matchesGmailQuery(m, q, labelFilter, includeSpamTrash))
        .sort((a, b) => Number(b.internalDate) - Number(a.internalDate));
      const page = paginateSlice(visible, req.query.pageToken, maxResults);
      sendJson(res, 200, {
        messages: page.items.map((m) => ({ id: m.id, threadId: m.threadId })),
        resultSizeEstimate: visible.length,
        ...(page.hasMore ? { nextPageToken: page.nextCursor } : {}),
      });
      return true;
    }
    if (req.method === "POST") {
      const body = asRecord(req.body) ?? {};
      const created = insertEmailIntoState(state, body, ["INBOX", "UNREAD"]);
      sendJson(res, 200, formatGmailMessage(created, "full"));
      return true;
    }
  }

  if (req.method === "POST" && req.pathname === "/gmail/v1/users/me/messages/send") {
    const body = asRecord(req.body) ?? {};
    const created = insertEmailIntoState(state, { ...body, from: asString(body.from) ?? state.email }, ["SENT"]);
    sendJson(res, 200, formatGmailMessage(created, "full"));
    return true;
  }

  if (handleGmailMessageMutation(req, res, state)) return true;

  return handleGmailDraftsRoutes(req, res, state);
}

function insertDraftMessage(state: GoogleEmulatorState, rawBody: unknown): GoogleEmailMessage {
  const body = asRecord(rawBody) ?? {};
  const msgBody = asRecord(body.message) ?? body;
  const attachments = msgBody.attachments ?? body.attachments;
  return insertEmailIntoState(
    state,
    {
      ...msgBody,
      from: asString(msgBody.from) ?? state.email,
      ...(attachments !== undefined ? { attachments } : {}),
    },
    ["DRAFT"],
  );
}

function handleGmailDraftsRoutes(req: ParsedRequest, res: ServerResponse, state: GoogleEmulatorState): boolean {
  if (req.pathname === "/gmail/v1/users/me/drafts") {
    if (req.method === "GET") {
      const maxResults = asNumber(req.query.maxResults) ?? 100;
      const page = paginateSlice(state.drafts, req.query.pageToken, maxResults);
      sendJson(res, 200, {
        drafts: page.items.map((d) => {
          const msg = state.messages.find((m) => m.id === d.messageId);
          return { id: d.id, message: { id: d.messageId, threadId: msg?.threadId ?? d.messageId } };
        }),
        resultSizeEstimate: state.drafts.length,
        ...(page.hasMore ? { nextPageToken: page.nextCursor } : {}),
      });
      return true;
    }
    if (req.method === "POST") {
      const body = asRecord(req.body);
      const requestedId = asString(body?.id)?.trim();
      const created = insertDraftMessage(state, req.body);
      if (requestedId) {
        const existingIdx = state.drafts.findIndex((d) => d.id === requestedId);
        if (existingIdx >= 0) {
          const oldMsgId = state.drafts[existingIdx].messageId;
          const oldIdx = state.messages.findIndex((m) => m.id === oldMsgId);
          if (oldIdx >= 0) state.messages.splice(oldIdx, 1);
          const draft: GoogleDraftRecord = { id: requestedId, messageId: created.id };
          state.drafts[existingIdx] = draft;
          sendJson(res, 200, { id: draft.id, message: formatGmailMessage(created, "full") });
          return true;
        }
        const draft: GoogleDraftRecord = { id: requestedId, messageId: created.id };
        state.drafts.push(draft);
        sendJson(res, 200, { id: draft.id, message: formatGmailMessage(created, "full") });
        return true;
      }
      state.seq += 1;
      const draft: GoogleDraftRecord = { id: `r-${String(state.seq)}`, messageId: created.id };
      state.drafts.push(draft);
      sendJson(res, 200, { id: draft.id, message: formatGmailMessage(created, "full") });
      return true;
    }
  }

  const draftMatch = /^\/gmail\/v1\/users\/me\/drafts\/([^/]+)$/.exec(req.pathname);
  if (draftMatch) {
    const draftId = decodeURIComponent(draftMatch[1] ?? "");
    const draftIdx = state.drafts.findIndex((d) => d.id === draftId);
    if (draftIdx < 0) {
      sendJson(res, 404, { error: { code: 404, message: "Draft not found" } });
      return true;
    }
    const draft = state.drafts[draftIdx];
    if (req.method === "GET") {
      const msg = state.messages.find((m) => m.id === draft.messageId);
      if (!msg) {
        sendJson(res, 404, { error: { code: 404, message: "Draft message not found" } });
        return true;
      }
      const format = parseFormatParam(req.query.format);
      sendJson(res, 200, { id: draft.id, message: formatGmailMessage(msg, format) });
      return true;
    }
    if (req.method === "PUT") {
      const oldIdx = state.messages.findIndex((m) => m.id === draft.messageId);
      if (oldIdx >= 0) state.messages.splice(oldIdx, 1);
      const updated = insertDraftMessage(state, req.body);
      state.drafts[draftIdx] = { id: draft.id, messageId: updated.id };
      sendJson(res, 200, { id: draft.id, message: formatGmailMessage(updated, "full") });
      return true;
    }
    if (req.method === "DELETE") {
      state.drafts.splice(draftIdx, 1);
      const oldIdx = state.messages.findIndex((m) => m.id === draft.messageId);
      if (oldIdx >= 0) {
        const removed = state.messages.splice(oldIdx, 1)[0];
        const historyId = nextHistoryId(state);
        recordHistory(state, { id: historyId, messagesDeleted: [{ message: historyRef(removed) }] });
      }
      res.writeHead(204);
      res.end();
      return true;
    }
  }

  return false;
}

function parseEventTime(raw: unknown, fallback: GoogleCalendarTime): GoogleCalendarTime {
  const rec = asRecord(raw);
  if (!rec) return fallback;
  const dateTime = asString(rec.dateTime);
  const date = asString(rec.date);
  const timeZone = asString(rec.timeZone);
  return {
    ...(dateTime ? { dateTime } : {}),
    ...(date ? { date } : {}),
    ...(timeZone ? { timeZone } : {}),
  };
}

function parseAttendees(raw: unknown): GoogleCalendarAttendee[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: GoogleCalendarAttendee[] = [];
  for (const item of raw) {
    const rec = asRecord(item);
    if (!rec) continue;
    out.push({
      ...(asString(rec.email) ? { email: asString(rec.email) } : {}),
      ...(asString(rec.displayName) ? { displayName: asString(rec.displayName) } : {}),
      responseStatus: asString(rec.responseStatus) ?? "needsAction",
      self: asBoolean(rec.self) ?? false,
      organizer: asBoolean(rec.organizer) ?? false,
      optional: asBoolean(rec.optional) ?? false,
    });
  }
  return out;
}

function handleCalendarRoutes(req: ParsedRequest, res: ServerResponse, state: GoogleEmulatorState): boolean {
  if (!req.pathname.startsWith("/calendar/v3/")) return false;
  if (!requireGoogleBearer(req, res, state)) return true;
  const notFound = () => {
    sendJson(res, 404, calendarError(404, "notFound", "Not Found"));
    return true;
  };
  const invalid = (message: string, reason = "invalid") => {
    sendJson(res, 400, calendarError(400, reason, message));
    return true;
  };

  if (req.method === "GET" && req.pathname === "/calendar/v3/users/me/calendarList") {
    if (req.query.minAccessRole !== undefined && !calendarAccessRoles.includes(req.query.minAccessRole)) return invalid("Invalid value for: minAccessRole");
    const page = paginateSlice([calendarListEntry(state)], req.query.pageToken, asNumber(req.query.maxResults) ?? 100);
    sendJson(res, 200, { kind: "calendar#calendarList", etag: '"1"', items: page.items, ...(page.hasMore ? { nextPageToken: page.nextCursor } : {}) });
    return true;
  }
  const entryMatch = /^\/calendar\/v3\/(users\/me\/calendarList|calendars)\/([^/]+)$/.exec(req.pathname);
  if (req.method === "GET" && entryMatch) {
    if (!ownCalendar(state, decodeURIComponent(entryMatch[2] ?? ""))) return notFound();
    sendJson(res, 200, entryMatch[1] === "calendars" ? calendarResource(state) : calendarListEntry(state));
    return true;
  }

  const listMatch = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(req.pathname);
  if (listMatch) {
    const calendarId = ownCalendar(state, decodeURIComponent(listMatch[1] ?? ""));
    if (!calendarId) return notFound();
    if (req.method === "GET") {
      const until = req.query.timeMax ? Date.parse(req.query.timeMax) : Infinity;
      const since = req.query.timeMin ? Date.parse(req.query.timeMin) : -Infinity;
      const updatedMin = req.query.updatedMin ? Date.parse(req.query.updatedMin) : undefined;
      if (!(since < until)) return invalid("The specified time range is empty.", "timeRangeEmpty");
      if (!validCalendarZone(req.query.timeZone)) return invalid("Invalid time zone definition for start time.");
      if (updatedMin !== undefined && !Number.isFinite(updatedMin)) return invalid("Invalid value for: updatedMin");
      const items = calendarItems(state, calendarId, req.query.singleEvents === "true", until, req.query.showDeleted === "true" || updatedMin !== undefined, req.query.timeZone)
        .filter((event) => eventOverlapsWindow(event, req.query.timeMin, req.query.timeMax, req.query.timeZone))
        .filter((event) => updatedMin === undefined || Date.parse(event.updated) >= updatedMin);
      if (req.query.orderBy === "startTime") {
        const at = (event: GoogleCalendarEvent) => Date.parse(event.start.dateTime ?? event.start.date ?? "");
        items.sort((a, b) => at(a) - at(b) || a.id.localeCompare(b.id));
      }
      const maxResults = asNumber(req.query.maxResults) ?? 250;
      const page = paginateSlice(items, req.query.pageToken, maxResults);
      sendJson(res, 200, {
        ...eventsEnvelope(state),
        items: page.items.map((event) => wireEvent(event, state.email)),
        ...(page.hasMore ? { nextPageToken: page.nextCursor } : {}),
      });
      return true;
    }
    if (req.method === "POST") {
      const body = asRecord(req.body);
      state.seq += 1;
      const id = asString(body?.id)?.trim() || `evt-${String(state.seq)}`;
      if (state.events.some((event) => event.calendarId === calendarId && event.id === id)) {
        sendJson(res, 409, calendarError(409, "duplicate", "The requested identifier already exists."));
        return true;
      }
      const options = parseEventOptions(body, req.query.conferenceDataVersion, `${calendarId}/${id}`);
      if (typeof options === "string") return invalid(options);
      const nowIso = new Date().toISOString();
      const etag = `"${String(state.seq)}"`;
      const attendees = parseAttendees(body?.attendees);
      const recurrence = asStringArray(body?.recurrence);
      const reminders = parseReminders(body?.reminders);
      const created: GoogleCalendarEvent = {
        id,
        calendarId,
        summary: asString(body?.summary) ?? "Untitled event",
        ...(asString(body?.description) !== undefined ? { description: asString(body?.description) } : {}),
        ...(asString(body?.location) !== undefined ? { location: asString(body?.location) } : {}),
        status: asString(body?.status) ?? "confirmed",
        etag,
        eventType: "default",
        start: parseEventTime(body?.start, { dateTime: "2026-12-11T15:00:00Z", timeZone: "UTC" }),
        end: parseEventTime(body?.end, { dateTime: "2026-12-11T16:00:00Z", timeZone: "UTC" }),
        organizer: { email: state.email, displayName: state.name, self: true },
        ...(attendees ? { attendees } : {}),
        ...(recurrence ? { recurrence } : {}),
        ...(asString(body?.recurringEventId) ? { recurringEventId: asString(body?.recurringEventId) } : {}),
        ...(reminders ? { reminders } : {}),
        ...options,
        created: nowIso,
        updated: nowIso,
        iCalUID: `${id}@google.com`,
      };
      if (!validCalendarEvent(created)) return invalid("Invalid event time or recurrence");
      state.events.push(created);
      sendJson(res, 200, wireEvent(created, state.email), { etag });
      return true;
    }
  }

  const evtMatch = /^\/calendar\/v3\/calendars\/([^/]+)\/events\/([^/]+)$/.exec(req.pathname);
  if (evtMatch) {
    const calendarId = ownCalendar(state, decodeURIComponent(evtMatch[1] ?? ""));
    if (!calendarId) return notFound();
    const id = decodeURIComponent(evtMatch[2] ?? "");
    const idx = state.events.findIndex((e) => e.id === id && e.calendarId === calendarId);
    const current = idx < 0 ? resolveOccurrence(state, calendarId, id) : state.events[idx];
    if (!current) return notFound();
    if (req.method === "GET") {
      sendJson(res, 200, wireEvent(current, state.email), { etag: current.etag });
      return true;
    }
    if (!["PATCH", "PUT", "DELETE"].includes(req.method)) return false;
    if (current.status === "cancelled") {
      if (req.method !== "DELETE") return notFound();
      sendJson(res, 410, calendarError(410, "deleted", "Resource has been deleted"));
      return true;
    }
    const ifMatch = req.headers["if-match"]?.trim();
    if (ifMatch && ifMatch !== "*" && ifMatch !== current.etag) {
      sendJson(res, 412, calendarError(412, "conditionNotMet", "Precondition Failed"));
      return true;
    }
    state.seq += 1;
    const etag = `"${String(state.seq)}"`;
    const updatedAt = new Date().toISOString();
    if (req.method === "PATCH" || req.method === "PUT") {
      const body = asRecord(req.body);
      const options = parseEventOptions(body, req.query.conferenceDataVersion, `${calendarId}/${id}`);
      if (typeof options === "string") return invalid(options);
      const updated: GoogleCalendarEvent = {
        ...current,
        summary: asString(body?.summary) ?? current.summary,
        description: asString(body?.description) ?? current.description,
        location: asString(body?.location) ?? current.location,
        start: body?.start ? parseEventTime(body.start, current.start) : current.start,
        end: body?.end ? parseEventTime(body.end, current.end) : current.end,
        attendees: parseAttendees(body?.attendees) ?? current.attendees,
        recurrence: asStringArray(body?.recurrence) ?? current.recurrence,
        reminders: parseReminders(body?.reminders) ?? current.reminders,
        ...options,
        etag,
        updated: updatedAt,
      };
      if (!validCalendarEvent(updated)) return invalid("Invalid event time or recurrence");
      state.events[idx < 0 ? state.events.length : idx] = updated;
      sendJson(res, 200, wireEvent(updated, state.email), { etag });
      return true;
    }
    if (req.method === "DELETE") {
      const tombstone = (event: GoogleCalendarEvent): GoogleCalendarEvent => ({ ...event, status: "cancelled", etag, updated: updatedAt });
      if (current.recurringEventId) {
        state.events[idx < 0 ? state.events.length : idx] = tombstone(current);
      } else {
        state.events = state.events.map((item) => item.calendarId === calendarId && (item.id === id || item.recurringEventId === id) ? tombstone(item) : item);
      }
      res.writeHead(204);
      res.end();
      return true;
    }
  }

  return false;
}

function handleGoogleControl(
  req: ParsedRequest,
  res: ServerResponse,
  ctx: EmulatorContext<GoogleEmulatorState>,
): boolean {
  const state = ctx.getState();
  if (handleWorkspaceControl(req, res, state.workspace)) return true;
  if (req.method === "POST" && req.pathname === "/__control/inject") {
    const body = asRecord(req.body);
    if (!body) {
      sendJson(res, 400, { ok: false, error: "invalid_inject_payload" });
      return true;
    }
    const created = insertEmailIntoState(state, body, ["INBOX", "UNREAD"]);
    const result: GoogleInjectEmailResult = {
      ok: true,
      id: created.id,
      threadId: created.threadId,
      historyId: created.historyId,
      internalDate: created.internalDate,
      labelIds: created.labelIds,
    };
    sendJson(res, 200, result);
    return true;
  }
  if (req.method === "POST" && req.pathname === "/__control/profile") {
    const body = asRecord(req.body);
    const email = asString(body?.email)?.trim();
    const name = asString(body?.name)?.trim();
    if (email) state.email = email;
    if (name) state.name = name;
    sendJson(res, 200, { ok: true, email: state.email, name: state.name });
    return true;
  }
  return false;
}

export async function createGoogleEmulator(
  options: GoogleEmulatorOptions = {},
): Promise<RunningEmulator<GoogleEmulatorState>> {
  return createFixtureServer<GoogleEmulatorState>({
    options: { maxBodyBytes: 32 * 1024 * 1024, ...options },
    createInitial: () => defaultGoogleState(options),
    onReset: (params, ctx) => {
      if (asBoolean(params.clearMessages) === true || asBoolean(params.empty) === true) {
        const state = ctx.getState();
        state.messages = [];
        state.history = [];
        state.drafts = [];
      }
    },
    onControl: handleGoogleControl,
    onRequest: (req, res, ctx) => {
      const state = ctx.getState();
      if (handleOAuthRoutes(req, res, state)) return;
      if (handleGmailRoutes(req, res, state)) return;
      if (handleCalendarRoutes(req, res, state)) return;
      if (handleWorkspaceRoutes(req, res, (ns) => ctx.getState(ns), (r, s) => requireGoogleBearer(r, s, state))) return;
      sendJson(res, 404, { error: { code: 404, message: `Unhandled Google route: ${req.method} ${req.pathname}` } });
    },
  });
}
