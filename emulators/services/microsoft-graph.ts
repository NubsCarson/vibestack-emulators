import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import type { ServerResponse } from "node:http";
import {
  CORS_HEADERS,
  asBoolean,
  asRecord,
  asString,
  escapeHtml,
  randomToken,
  sendHtml,
  sendJson,
  sendRedirect,
  verifyPkceS256,
  type EmulatorOptions,
  type ParsedRequest,
  type RunningEmulator,
} from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { isEmail, localRequest, loopbackUrl, mailbox, now, requestOrigin, textOf } from "./mail.ts";

export const graphTenantId = "8f2c3a1e-5b7d-4c9a-9e6f-0a1b2c3d4e5f";
export const graphClients = { public: "00000000-0000-4000-8000-000000000a11", confidential: "00000000-0000-4000-8000-000000000c11" } as const;
const TENANTS = [graphTenantId, "common", "organizations"];
const GRAPH = "https://graph.microsoft.com/";
const OIDC = ["openid", "profile", "email", "offline_access"];
const SCOPES = ["User.Read", "Mail.Read", "Mail.ReadBasic", "Mail.ReadWrite", "Mail.Send", "Calendars.Read", "Calendars.ReadWrite"];
const DEFAULT_SCOPES = ["User.Read", "Mail.ReadWrite", "Mail.Send", "Calendars.ReadWrite"];
const USER = {
  businessPhones: ["+1 555 0100"], displayName: "Avery Quinn", givenName: "Avery", jobTitle: "Operations Lead", mail: "avery.quinn@example.com",
  mobilePhone: null, officeLocation: "Building 2", preferredLanguage: "en-US", surname: "Quinn", userPrincipalName: "avery.quinn@example.com",
  id: "5d8c9e2a-3b4f-4a6c-8d7e-1f2a3b4c5d6e",
};
const ME = { name: USER.displayName, address: USER.mail };
const FOLDERS = [["inbox", "Inbox"], ["drafts", "Drafts"], ["sentitems", "Sent Items"], ["deleteditems", "Deleted Items"], ["archive", "Archive"], ["junkemail", "Junk Email"]] as const;
const folderId = (name: string) => "AAMkAGVmMDEzLTU" + Buffer.from(name).toString("base64url");
const ROOT = folderId("msgfolderroot");
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = createHash("sha256").update(keys.publicKey.export({ format: "der", type: "spki" })).digest("base64url").slice(0, 16);

interface Code {
  clientId: string;
  scopes: string[];
  redirectUri: string;
  challenge?: string;
  method?: string;
  nonce?: string;
  expiresAt: number;
  used: boolean;
}

interface Grant {
  clientId: string;
  scopes: string[];
  expiresAt: number;
}

type Address = { emailAddress: { name: string; address: string } };
type Item = Record<string, unknown> & { id: string; changeKey: string };

export interface GraphEmulatorState {
  codes: Record<string, Code>;
  tokens: Record<string, Grant>;
  refresh: Record<string, Omit<Grant, "expiresAt">>;
  messages: Item[];
  events: Item[];
}

const graphId = () => "AAMkAGI2" + randomBytes(30).toString("base64url");
const changeKey = () => randomBytes(12).toString("base64");
const recipient = (value: { name?: string; address: string }): Address => ({ emailAddress: { name: value.name ?? value.address, address: value.address } });

function message(fields: { folder: string; from: { name?: string; address: string }; to: readonly Address[]; cc?: readonly Address[]; bcc?: readonly Address[];
  subject: string; body: { contentType: string; content: string }; at: string; isRead: boolean; importance?: string; conversationId?: string }): Item {
  const id = graphId();
  return {
    id, createdDateTime: fields.at, lastModifiedDateTime: fields.at, changeKey: changeKey(), categories: [], receivedDateTime: fields.at, sentDateTime: fields.at,
    hasAttachments: false, internetMessageId: `<${randomUUID()}@example.com>`, subject: fields.subject,
    bodyPreview: (fields.body.contentType === "html" ? textOf(fields.body.content) : fields.body.content).slice(0, 255), importance: fields.importance ?? "normal",
    parentFolderId: folderId(fields.folder), conversationId: fields.conversationId ?? "AAQkAGI2" + randomBytes(16).toString("base64url"),
    isDeliveryReceiptRequested: false, isReadReceiptRequested: false, isRead: fields.isRead, isDraft: false,
    webLink: `https://outlook.office365.com/owa/?ItemID=${encodeURIComponent(id)}&exvsurl=1&viewmodel=ReadMessageItem`, inferenceClassification: "focused",
    body: fields.body, sender: recipient(fields.from), from: recipient(fields.from), toRecipients: [...fields.to], ccRecipients: [...(fields.cc ?? [])],
    bccRecipients: [...(fields.bcc ?? [])], replyTo: [], flag: { flagStatus: "notFlagged" },
  };
}

const graphTime = (value: string) => {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,7}))?)?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  return match && !Number.isNaN(Date.parse(`${match[1] ?? ""}:00Z`)) ? `${match[1] ?? ""}:${match[2] ?? "00"}.${(match[3] ?? "").padEnd(7, "0")}` : undefined;
};

function event(fields: { subject: string; body?: { contentType: string; content: string }; start: { dateTime: string; timeZone: string }; end: { dateTime: string; timeZone: string };
  location?: string; attendees?: readonly (Address & { type: string })[]; isAllDay?: boolean; isOnlineMeeting?: boolean; at: string }): Item {
  const id = graphId();
  const body = fields.body ?? { contentType: "html", content: "" };
  return {
    id, createdDateTime: fields.at, lastModifiedDateTime: fields.at, changeKey: changeKey(), categories: [], transactionId: null,
    originalStartTimeZone: fields.start.timeZone, originalEndTimeZone: fields.end.timeZone, iCalUId: "040000008200E00074C5B7101A82E008" + randomBytes(24).toString("hex").toUpperCase(),
    reminderMinutesBeforeStart: 15, isReminderOn: true, hasAttachments: false, subject: fields.subject,
    bodyPreview: (body.contentType === "html" ? textOf(body.content) : body.content).slice(0, 255), importance: "normal", sensitivity: "normal",
    isAllDay: fields.isAllDay ?? false, isCancelled: false, isOrganizer: true, responseRequested: true, seriesMasterId: null, showAs: "busy", type: "singleInstance",
    webLink: `https://outlook.office365.com/owa/?itemid=${encodeURIComponent(id)}&exvsurl=1&path=/calendar/item`, onlineMeetingUrl: null,
    isOnlineMeeting: fields.isOnlineMeeting ?? false, onlineMeetingProvider: "unknown", allowNewTimeProposals: true, isDraft: false, hideAttendees: false,
    responseStatus: { response: "organizer", time: "0001-01-01T00:00:00Z" }, body, start: fields.start, end: fields.end,
    location: { displayName: fields.location ?? "", locationType: "default", uniqueIdType: "unknown", address: {}, coordinates: {} },
    locations: fields.location ? [{ displayName: fields.location, locationType: "default", uniqueIdType: "unknown" }] : [], recurrence: null,
    attendees: (fields.attendees ?? []).map((a) => ({ type: a.type, status: { response: "none", time: "0001-01-01T00:00:00Z" }, emailAddress: a.emailAddress })),
    organizer: recipient(ME), onlineMeeting: null,
  };
}

const MESSAGE_PROPS = Object.keys(message({ folder: "inbox", from: ME, to: [], subject: "", body: { contentType: "text", content: "" }, at: "", isRead: false }));
const EVENT_PROPS = Object.keys(event({ subject: "", start: { dateTime: "", timeZone: "UTC" }, end: { dateTime: "", timeZone: "UTC" }, at: "" }));
const html = (text: string) => ({ contentType: "html", content: `<html><body><p>${escapeHtml(text)}</p></body></html>` });

function initial(): GraphEmulatorState {
  const jordan = { name: "Jordan Lee", address: "jordan.lee@example.org" };
  return {
    codes: {}, tokens: {}, refresh: {},
    messages: [
      message({ folder: "inbox", from: jordan, to: [recipient(ME)], subject: "Quarterly planning agenda", body: html("Draft agenda for the planning session is attached below."),
        at: "2026-12-10T15:04:00Z", isRead: false, importance: "high" }),
      message({ folder: "inbox", from: { name: "Billing", address: "billing@example.net" }, to: [recipient(ME)], subject: "Your December statement is ready",
        body: { contentType: "text", content: "Your statement for December is available." }, at: "2026-12-09T08:30:00Z", isRead: true }),
      message({ folder: "inbox", from: { name: "Morgan Diaz", address: "morgan.diaz@example.com" }, to: [recipient(ME)], subject: "Lunch on Thursday?",
        body: html("Are you free for lunch on Thursday at noon?"), at: "2026-12-08T12:15:00Z", isRead: false }),
    ],
    events: [
      event({ subject: "Team sync", body: html("Weekly team sync."), start: { dateTime: "2026-12-16T15:00:00.0000000", timeZone: "UTC" },
        end: { dateTime: "2026-12-16T15:30:00.0000000", timeZone: "UTC" }, location: "Room 4", attendees: [{ ...recipient(jordan), type: "required" }], at: "2026-12-01T10:00:00Z" }),
      event({ subject: "Planning review", start: { dateTime: "2026-12-18T17:00:00.0000000", timeZone: "UTC" }, end: { dateTime: "2026-12-18T18:00:00.0000000", timeZone: "UTC" },
        at: "2026-12-02T10:00:00Z" }),
    ],
  };
}

function scopesOf(raw: string): string[] | string {
  const out = new Set<string>();
  for (const scope of raw.split(/\s+/).filter(Boolean)) {
    const short = scope.startsWith(GRAPH) ? scope.slice(GRAPH.length) : scope;
    if (short === ".default") DEFAULT_SCOPES.forEach((s) => out.add(s));
    else {
      const known = [...OIDC, ...SCOPES].find((s) => s.toLowerCase() === short.toLowerCase());
      if (!known) return scope;
      out.add(known);
    }
  }
  return [...out];
}

const pathOf = (item: unknown, path: string) => path.split("/").reduce<unknown>((value, key) => asRecord(value)?.[key], item);
const asTime = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) ? Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value.slice(0, 23)}Z`) : undefined);

function compare(left: unknown, right: unknown): number {
  const [a, b] = [asTime(left), asTime(right)];
  if (a !== undefined && b !== undefined) return a - b;
  if (typeof left === "string" && typeof right === "string") return left.toLowerCase().localeCompare(right.toLowerCase());
  if (typeof left === "number" && typeof right === "number") return left - right;
  if (typeof left === "boolean" && typeof right === "boolean") return Number(left) - Number(right);
  return left === right ? 0 : left === null || left === undefined ? -1 : 1;
}

function literal(text: string): unknown {
  if (text.startsWith("'")) return text.slice(1, -1).replaceAll("''", "'");
  if (/^(true|false)$/i.test(text)) return text.toLowerCase() === "true";
  if (text === "null") return null;
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
}

function parseFilter(text: string, props: readonly string[]): ((item: unknown) => boolean) | string {
  const clause = /^\s*(?:(contains|startswith|endswith)\(\s*([\w/]+)\s*,\s*('(?:[^']|'')*')\s*\)|([\w/]+)\s+(eq|ne|gt|ge|lt|le)\s+('(?:[^']|'')*'|[^\s()]+))\s*(?:and\s+|$)/i;
  const tests: ((item: unknown) => boolean)[] = [];
  let rest = text;
  while (rest.trim()) {
    const match = clause.exec(rest);
    if (!match) return `Invalid filter clause: ${text}`;
    rest = rest.slice(match[0].length);
    const path = match[2] ?? match[4] ?? "";
    if (!props.includes(path.split("/")[0] ?? "")) return `Could not find a property named '${path.split("/")[0] ?? ""}'.`;
    const fn = match[1]?.toLowerCase();
    const value = literal(match[3] ?? match[6] ?? "");
    if (fn) {
      const needle = String(value).toLowerCase();
      tests.push((item) => {
        const hay = String(pathOf(item, path) ?? "").toLowerCase();
        return fn === "contains" ? hay.includes(needle) : fn === "startswith" ? hay.startsWith(needle) : hay.endsWith(needle);
      });
      continue;
    }
    const op = match[5]?.toLowerCase() ?? "eq";
    tests.push((item) => {
      const order = compare(pathOf(item, path), value);
      return { eq: order === 0, ne: order !== 0, gt: order > 0, ge: order >= 0, lt: order < 0, le: order <= 0 }[op] ?? false;
    });
  }
  return (item) => tests.every((test) => test(item));
}

function oauthError(res: ServerResponse, status: number, error: string, code: number, message: string) {
  const traceId = randomUUID();
  const correlationId = randomUUID();
  const timestamp = now().replace("T", " ").slice(0, 19) + "Z";
  sendJson(res, status, {
    error, error_description: `AADSTS${String(code)}: ${message} Trace ID: ${traceId} Correlation ID: ${correlationId} Timestamp: ${timestamp}`,
    error_codes: [code], timestamp, trace_id: traceId, correlation_id: correlationId, error_uri: `https://login.microsoftonline.com/error?code=${String(code)}`,
  }, { "cache-control": "no-store" });
}

function idToken(origin: string, clientId: string, scopes: readonly string[], nonce: string | undefined) {
  const iat = Math.floor(Date.now() / 1000);
  const claims = {
    aud: clientId, iss: `${origin}/${graphTenantId}/v2.0`, iat, nbf: iat, exp: iat + 3600, name: USER.displayName, oid: USER.id,
    preferred_username: USER.userPrincipalName, sub: createHash("sha256").update(`${USER.id}:${clientId}`).digest("base64url").slice(0, 43),
    tid: graphTenantId, ver: "2.0", ...(scopes.includes("email") ? { email: USER.mail } : {}), ...(nonce ? { nonce } : {}),
  };
  const head = Buffer.from(JSON.stringify({ typ: "JWT", alg: "RS256", kid: KID })).toString("base64url");
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${head}.${body}.${sign("sha256", Buffer.from(`${head}.${body}`), keys.privateKey).toString("base64url")}`;
}

function issue(state: GraphEmulatorState, origin: string, clientId: string, scopes: string[], nonce?: string) {
  const access = randomToken("graph_at_", 32);
  state.tokens[access] = { clientId, scopes, expiresAt: Date.now() + 3_599_000 };
  const refresh = scopes.includes("offline_access") ? randomToken("graph_rt_", 32) : undefined;
  if (refresh) state.refresh[refresh] = { clientId, scopes };
  return {
    token_type: "Bearer", scope: scopes.filter((s) => s !== "offline_access").map((s) => (SCOPES.includes(s) ? GRAPH + s : s)).join(" "),
    expires_in: 3599, ext_expires_in: 3599, access_token: access, ...(refresh ? { refresh_token: refresh } : {}),
    ...(scopes.includes("openid") ? { id_token: idToken(origin, clientId, scopes, nonce) } : {}),
  };
}

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
  `<title>${escapeHtml(title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem}button{font:inherit;padding:.5rem 1.25rem;margin-right:.5rem}</style>` +
  `</head><body><main>${body}</main></body></html>`;
const pageHeaders = { "cache-control": "no-store", "x-frame-options": "DENY" };

function authorize(req: ParsedRequest, res: ServerResponse, tenant: string, getState: (ns: string) => GraphEmulatorState) {
  const p = req.params;
  const clientId = asString(p.client_id) ?? "";
  const problem = (text: string) => sendHtml(res, 400, page("Sign in", `<h1>Sorry, but we're having trouble signing you in.</h1><p><code>${escapeHtml(text)}</code></p>`), pageHeaders);
  if (!Object.values(graphClients).includes(clientId as never)) return problem(`AADSTS700016: Application with identifier '${clientId}' was not found in the directory '${tenant}'.`);
  const redirectUri = asString(p.redirect_uri) ?? "";
  if (!loopbackUrl(redirectUri) || redirectUri.includes("#")) {
    return problem(`AADSTS50011: The redirect URI '${redirectUri}' specified in the request does not match the redirect URIs configured for the application '${clientId}'. Use a loopback redirect URI.`);
  }
  const mode = asString(p.response_mode) ?? "query";
  const state = asString(p.state);
  const finish = (params: Record<string, string>) => {
    const values = { ...params, ...(state === undefined ? {} : { state }) };
    const target = new URL(redirectUri);
    if (mode === "form_post") {
      const fields = Object.entries(values).map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`).join("");
      return sendHtml(res, 200, page("Working...", `<form method="post" action="${escapeHtml(redirectUri)}">${fields}<button>Continue</button></form><script>document.forms[0].submit()</script>`), pageHeaders);
    }
    const search = new URLSearchParams(values).toString();
    if (mode === "fragment") target.hash = search;
    else for (const [k, v] of Object.entries(values)) target.searchParams.set(k, v);
    return sendRedirect(res, target.href, pageHeaders);
  };
  const refuse = (error: string, code: number, text: string) => finish({ error, error_description: `AADSTS${String(code)}: ${text}` });
  if (!["query", "fragment", "form_post"].includes(mode)) return refuse("invalid_request", 900144, `The response_mode '${mode}' is not supported.`);
  if (p.response_type !== "code") return refuse("unsupported_response_type", 700054, `response_type '${asString(p.response_type) ?? ""}' is not enabled for the application.`);
  if (!asString(p.scope)) return refuse("invalid_request", 900144, "The request body must contain the following parameter: 'scope'.");
  const scopes = scopesOf(asString(p.scope) ?? "");
  if (typeof scopes === "string") return refuse("invalid_scope", 70011, `The provided value for the input parameter 'scope' is not valid. The scope '${scopes}' does not exist.`);
  const challenge = asString(p.code_challenge);
  const method = asString(p.code_challenge_method) ?? (challenge ? "plain" : undefined);
  if (challenge !== undefined && (!["S256", "plain"].includes(method ?? "") || !/^[A-Za-z0-9._~-]{43,128}$/.test(challenge))) {
    return refuse("invalid_request", 501491, "Invalid size or method of Code_Challenge parameter.");
  }
  if (req.method === "GET") {
    const hidden = Object.entries({ ...p, namespace: req.namespace }).filter(([k]) => k !== "decision")
      .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(String(v))}">`).join("");
    const list = scopes.map((s) => `<li><code>${escapeHtml(s)}</code></li>`).join("");
    return sendHtml(res, 200, page("Permissions requested", `<h1>Permissions requested</h1><p>Signed in as ${escapeHtml(USER.userPrincipalName)}</p>` +
      `<p>The local app <code>${escapeHtml(clientId)}</code> would like to:</p><ul>${list}</ul><form method="post">${hidden}` +
      `<button name="decision" value="deny">Cancel</button><button name="decision" value="accept">Accept</button></form>`), pageHeaders);
  }
  if (p.decision !== "accept") return refuse("access_denied", 65004, "User declined to consent to access the app.");
  const namespace = asString(p.namespace) ?? req.namespace;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(namespace)) return problem("AADSTS900144: Invalid namespace.");
  const code = randomToken("graph_code_", 32);
  const target = getState(namespace);
  target.codes[code] = { clientId, scopes, redirectUri, ...(challenge ? { challenge, method } : {}), ...(asString(p.nonce) ? { nonce: asString(p.nonce) } : {}),
    expiresAt: Date.now() + 600_000, used: false };
  return finish({ code });
}

function token(req: ParsedRequest, res: ServerResponse, state: GraphEmulatorState) {
  const p = req.params;
  const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? "")?.[1];
  const [basicId, basicSecret] = basic ? Buffer.from(basic, "base64").toString("utf8").split(":").map((part) => decodeURIComponent(part)) : [];
  const clientId = asString(p.client_id) ?? basicId ?? "";
  const secret = asString(p.client_secret) ?? basicSecret;
  if (!Object.values(graphClients).includes(clientId as never)) {
    return oauthError(res, 400, "unauthorized_client", 700016, `Application with identifier '${clientId}' was not found in the directory '${graphTenantId}'.`);
  }
  if (clientId === graphClients.public && secret !== undefined) return oauthError(res, 401, "invalid_client", 700025, "Client is public so neither 'client_assertion' nor 'client_secret' should be presented.");
  if (clientId === graphClients.confidential) {
    if (secret === undefined) return oauthError(res, 401, "invalid_client", 7000218, "The request body must contain the following parameter: 'client_assertion' or 'client_secret'.");
    if (!isMarker("microsoft-graph", req.method, req.pathname, "client_secret", secret)) {
      return oauthError(res, 401, "invalid_client", 7000215, `Invalid client secret provided. Ensure the secret being sent in the request is the client secret value, not the client secret ID, for a secret added to app '${clientId}'.`);
    }
  }
  const origin = requestOrigin(req);
  const grant = asString(p.grant_type);
  const requestId = asString(req.headers["client-request-id"]);
  const granted = (body: Record<string, unknown>) => sendJson(res, 200, p.client_info === "1"
    ? { ...body, client_info: Buffer.from(JSON.stringify({ uid: USER.id, utid: graphTenantId })).toString("base64url") } : body,
  { "cache-control": "no-store", ...(requestId && req.headers["return-client-request-id"] === "true" ? { "client-request-id": requestId } : {}) });
  if (grant === "authorization_code") {
    const value = asString(p.code);
    if (!value) return oauthError(res, 400, "invalid_request", 900144, "The request body must contain the following parameter: 'code'.");
    const code = state.codes[value];
    if (!code || code.clientId !== clientId) return oauthError(res, 400, "invalid_grant", 70000, "The provided value for the 'code' parameter is not valid.");
    if (code.used) return oauthError(res, 400, "invalid_grant", 54005, "OAuth2 Authorization code was already redeemed, please retry with a new valid code or use an existing refresh token.");
    if (code.expiresAt < Date.now()) return oauthError(res, 400, "invalid_grant", 70008, "The provided authorization code or refresh token has expired due to inactivity. Send a new interactive authorization request for this user and resource.");
    if (p.redirect_uri !== code.redirectUri) return oauthError(res, 400, "invalid_grant", 50011, "The redirect URI specified in the request does not match the redirect URI used to obtain the authorization code.");
    if (code.challenge) {
      const verifier = asString(p.code_verifier) ?? "";
      const ok = code.method === "S256" ? verifyPkceS256(verifier, code.challenge) : verifier === code.challenge;
      if (!ok) return oauthError(res, 400, "invalid_grant", 501481, "The Code_Verifier does not match the code_challenge supplied in the authorization request.");
    }
    code.used = true;
    return granted(issue(state, origin, clientId, code.scopes, code.nonce));
  }
  if (grant === "refresh_token") {
    const value = asString(p.refresh_token);
    if (!value) return oauthError(res, 400, "invalid_request", 900144, "The request body must contain the following parameter: 'refresh_token'.");
    const prior = state.refresh[value];
    if (!prior || prior.clientId !== clientId) return oauthError(res, 400, "invalid_grant", 9002313, "Invalid request. Request is malformed or invalid.");
    const asked = asString(p.scope) === undefined ? prior.scopes : scopesOf(asString(p.scope) ?? "");
    if (typeof asked === "string") return oauthError(res, 400, "invalid_scope", 70011, `The provided value for the input parameter 'scope' is not valid. The scope '${asked}' does not exist.`);
    const missing = asked.find((s) => !prior.scopes.includes(s) && s !== "offline_access");
    if (missing) return oauthError(res, 400, "invalid_grant", 65001, `The user or administrator has not consented to use the application with ID '${clientId}'. Missing scope '${missing}'.`);
    return granted(issue(state, origin, clientId, [...new Set([...asked, ...(prior.scopes.includes("offline_access") ? ["offline_access"] : [])])]));
  }
  return oauthError(res, 400, "unsupported_grant_type", 70003, `The app requested an unsupported grant type '${grant ?? ""}'.`);
}

function selectFields(item: Item, select: readonly string[] | undefined, textBody: boolean) {
  const shaped = textBody && asRecord(item.body)?.contentType === "html"
    ? { ...item, body: { contentType: "text", content: textOf(String(asRecord(item.body)?.content ?? "")) } } : item;
  const fields = select ? Object.fromEntries(Object.entries(shaped).filter(([k]) => k === "id" || select.includes(k))) : shaped;
  return { "@odata.etag": `W/"${item.changeKey}"`, ...fields };
}

export async function createMicrosoftGraphEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<GraphEmulatorState>> {
  return createFixtureServer<GraphEmulatorState>({
    options,
    createInitial: initial,
    serializeState: ({ messages, events }) => ({ messages, events }),
    onControl: (req, res, ctx) => {
      if (req.pathname !== "/__control/messages") return false;
      const state = ctx.getState();
      if (req.method === "GET") {
        sendJson(res, 200, { ok: true, namespace: ctx.namespace, messages: state.messages });
        return true;
      }
      const body = asRecord(req.body) ?? {};
      const from = mailbox(body.from);
      if (req.method !== "POST" || !from || typeof body.subject !== "string") {
        sendJson(res, 400, { ok: false, error: "POST from (address) and subject, with optional text or html" });
        return true;
      }
      const item = message({ folder: "inbox", from: { name: from.name ?? from.email, address: from.email }, to: [recipient(ME)], subject: body.subject,
        body: typeof body.html === "string" ? { contentType: "html", content: body.html } : { contentType: "text", content: asString(body.text) ?? "" }, at: now(), isRead: false });
      state.messages.push(item);
      sendJson(res, 200, { ok: true, id: item.id });
      return true;
    },
    onRequest: (req, res, ctx) => {
      const requestId = randomUUID();
      const clientRequestId = req.headers["client-request-id"] ?? requestId;
      const headers = { "request-id": requestId, "client-request-id": clientRequestId };
      const fail = (r: ServerResponse, status: number, code: string, text: string) => sendJson(r, status, {
        error: { code, message: text, innerError: { date: now().slice(0, 19), "request-id": requestId, "client-request-id": clientRequestId } } }, headers);
      if (!localRequest(req)) return fail(res, 403, "Forbidden", "Local requests only.");
      const state = ctx.getState();
      const origin = requestOrigin(req);
      const oauth = /^\/([^/]+)\/(oauth2\/v2\.0\/(authorize|token)|v2\.0\/\.well-known\/openid-configuration|discovery\/v2\.0\/keys)$/.exec(req.pathname);
      if (oauth) {
        const tenant = decodeURIComponent(oauth[1] ?? "");
        if (!TENANTS.includes(tenant)) {
          return oauthError(res, 400, "invalid_tenant", 90002, `Tenant '${tenant}' not found. Check to make sure you have the correct tenant ID and are signing into the correct cloud.`);
        }
        if (oauth[3] === "authorize" && ["GET", "POST"].includes(req.method)) return authorize(req, res, tenant, (ns) => ctx.getState(ns));
        if (oauth[3] === "token" && req.method === "POST") return token(req, res, state);
        if (oauth[2]?.endsWith("keys") && req.method === "GET") {
          return sendJson(res, 200, { keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: KID, use: "sig", alg: "RS256" }] });
        }
        if (req.method === "GET" && oauth[2]?.includes("openid-configuration")) {
          const base = `${origin}/${tenant}`;
          return sendJson(res, 200, {
            token_endpoint: `${base}/oauth2/v2.0/token`, authorization_endpoint: `${base}/oauth2/v2.0/authorize`, jwks_uri: `${base}/discovery/v2.0/keys`,
            issuer: `${origin}/${graphTenantId}/v2.0`, response_modes_supported: ["query", "fragment", "form_post"], response_types_supported: ["code"],
            scopes_supported: ["openid", "profile", "email", "offline_access"], subject_types_supported: ["pairwise"], id_token_signing_alg_values_supported: ["RS256"],
            token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"], code_challenge_methods_supported: ["plain", "S256"],
            claims_supported: ["sub", "iss", "aud", "exp", "iat", "nbf", "name", "nonce", "oid", "preferred_username", "tid", "ver", "email"],
          });
        }
        return oauthError(res, 405, "invalid_request", 900561, "The endpoint only accepts POST requests.");
      }
      if (!req.pathname.startsWith("/v1.0/")) return fail(res, 404, "NotFound", "Resource not found.");
      const auth = req.headers.authorization;
      const bearer = /^Bearer (\S+)$/i.exec(auth ?? "")?.[1];
      if (!bearer) return fail(res, 401, "InvalidAuthenticationToken", "Access token is empty.");
      const grant = isMarker("microsoft-graph", req.method, req.pathname, "authorization", `Bearer ${bearer}`) ? { scopes: SCOPES, expiresAt: Infinity } : state.tokens[bearer];
      if (!grant) return fail(res, 401, "InvalidAuthenticationToken", "Access token validation failure. Invalid audience.");
      if (grant.expiresAt < Date.now()) return fail(res, 401, "InvalidAuthenticationToken", "Lifetime validation failed, the token is expired.");
      const allowed = (...scopes: string[]) => scopes.some((s) => grant.scopes.includes(s));
      const denied = () => fail(res, 403, "ErrorAccessDenied", "Access is denied. Check credentials and try again.");
      const raw = req.pathname.slice("/v1.0/".length).split("/").map((part) => decodeURIComponent(part));
      const segments = raw[0] === "users" && (raw[1] === USER.id || raw[1]?.toLowerCase() === USER.userPrincipalName) ? ["me", ...raw.slice(2)] : raw;
      if (segments[0] !== "me") return fail(res, 400, "BadRequest", `Resource not found for the segment '${segments[0] ?? ""}'.`);
      const path = segments.slice(1).filter((s, i) => !(i === 0 && s === "calendar" && segments[2] === "events"));
      const select = req.query.$select?.split(",").map((s) => s.trim()).filter(Boolean);
      const textBody = /outlook\.body-content-type\s*=\s*"?text"?/i.test(req.headers.prefer ?? "");
      const extra = textBody ? { ...headers, "preference-applied": 'outlook.body-content-type="text"' } : headers;
      const context = (suffix: string) => `${origin}/v1.0/$metadata#users('${USER.id}')/${suffix}`;
      const list = (items: Item[], props: readonly string[], kind: string, order: string | undefined) => {
        if (select?.some((s) => !props.includes(s))) return fail(res, 400, "BadRequest", `Could not find a property named '${select.find((s) => !props.includes(s)) ?? ""}' on type 'microsoft.graph.${kind}'.`);
        const filter = req.query.$filter === undefined ? () => true : parseFilter(req.query.$filter, props);
        if (typeof filter === "string") return fail(res, 400, "BadRequest", filter);
        const orderby = (req.query.$orderby ?? order ?? "").split(",").map((part) => part.trim().split(/\s+/)).filter(([p]) => p);
        const unknown = orderby.find(([p, dir]) => !props.includes(p?.split("/")[0] ?? "") || (dir !== undefined && !/^(asc|desc)$/i.test(dir)));
        if (unknown) return fail(res, 400, "BadRequest", `Invalid $orderby clause: ${unknown.join(" ")}`);
        const top = req.query.$top === undefined ? 10 : Number(req.query.$top);
        const skip = req.query.$skip === undefined ? 0 : Number(req.query.$skip);
        if (!Number.isInteger(top) || top < 1 || top > 1000) return fail(res, 400, "BadRequest", `Invalid value '${req.query.$top ?? ""}' for $top query option.`);
        if (!Number.isInteger(skip) || skip < 0) return fail(res, 400, "BadRequest", `Invalid value '${req.query.$skip ?? ""}' for $skip query option.`);
        const matched = items.filter(filter).sort((a, b) => {
          for (const [p = "", dir] of orderby) {
            const order = compare(pathOf(a, p), pathOf(b, p)) * (dir?.toLowerCase() === "desc" ? -1 : 1);
            if (order !== 0) return order;
          }
          return 0;
        });
        const next = new URL(req.url.pathname + req.url.search, origin);
        next.searchParams.set("$skip", String(skip + top));
        return sendJson(res, 200, {
          "@odata.context": context(`${kind === "event" ? "events" : "messages"}${select ? `(${select.join(",")})` : ""}`),
          ...(asBoolean(req.query.$count) ? { "@odata.count": matched.length } : {}),
          value: matched.slice(skip, skip + top).map((item) => selectFields(item, select, textBody)),
          ...(skip + top < matched.length ? { "@odata.nextLink": next.href.replaceAll("%24", "$") } : {}),
        }, extra);
      };
      const [kind, id, sub] = path;
      if (!kind && req.method === "GET") {
        if (!allowed("User.Read")) return denied();
        const fields = select ? Object.fromEntries(Object.entries(USER).filter(([k]) => k === "id" || select.includes(k))) : USER;
        return sendJson(res, 200, { "@odata.context": `${origin}/v1.0/$metadata#users/$entity`, ...fields }, headers);
      }
      if (kind === "mailFolders") {
        if (!allowed("Mail.Read", "Mail.ReadBasic", "Mail.ReadWrite")) return denied();
        const view = ([name, displayName]: readonly [string, string]) => {
          const inFolder = state.messages.filter((m) => m.parentFolderId === folderId(name));
          return { id: folderId(name), displayName, parentFolderId: ROOT, childFolderCount: 0, unreadItemCount: inFolder.filter((m) => !m.isRead).length,
            totalItemCount: inFolder.length, isHidden: false };
        };
        const folder = FOLDERS.find(([name]) => id !== undefined && (name === id.toLowerCase() || folderId(name) === id));
        if (!id && req.method === "GET") return sendJson(res, 200, { "@odata.context": context("mailFolders"), value: FOLDERS.map(view) }, headers);
        if (!folder) return fail(res, 404, "ErrorItemNotFound", "The specified object was not found in the store.");
        if (!sub && req.method === "GET") return sendJson(res, 200, { "@odata.context": context("mailFolders/$entity"), ...view(folder) }, headers);
        if (sub === "messages" && path.length === 3 && req.method === "GET") {
          return list(state.messages.filter((m) => m.parentFolderId === folderId(folder[0])), MESSAGE_PROPS, "message", "receivedDateTime desc");
        }
      }
      if (kind === "messages") {
        if (!id && req.method === "GET") {
          if (!allowed("Mail.Read", "Mail.ReadBasic", "Mail.ReadWrite")) return denied();
          return list(state.messages.filter((m) => m.parentFolderId !== folderId("deleteditems")), MESSAGE_PROPS, "message", "receivedDateTime desc");
        }
        const item = state.messages.find((m) => m.id === id);
        if (id && !sub && ["GET", "PATCH", "DELETE"].includes(req.method)) {
          if (!allowed(...(req.method === "GET" ? ["Mail.Read", "Mail.ReadBasic", "Mail.ReadWrite"] : ["Mail.ReadWrite"]))) return denied();
          if (!item) return fail(res, 404, "ErrorItemNotFound", "The specified object was not found in the store.");
          if (req.method === "GET") return sendJson(res, 200, { "@odata.context": context("messages/$entity"), ...selectFields(item, select, textBody) }, extra);
          if (req.method === "DELETE") {
            item.parentFolderId = folderId("deleteditems");
            res.writeHead(204, { ...CORS_HEADERS, ...headers });
            return void res.end();
          }
          const body = asRecord(req.body);
          if (!body) return fail(res, 400, "BadRequest", "Empty Payload. JSON content expected.");
          for (const [key, value] of Object.entries(body)) {
            const ok = key === "isRead" ? typeof value === "boolean" : key === "categories" ? Array.isArray(value) && value.every((c) => typeof c === "string")
              : key === "importance" ? ["low", "normal", "high"].includes(String(value)) : key === "flag" ? ["notFlagged", "flagged", "complete"].includes(String(asRecord(value)?.flagStatus)) : false;
            if (!ok) return fail(res, 400, "ErrorInvalidProperty", `The property '${key}' can't be updated or has an invalid value.`);
            item[key] = value;
          }
          Object.assign(item, { changeKey: changeKey(), lastModifiedDateTime: now() });
          return sendJson(res, 200, { "@odata.context": context("messages/$entity"), ...selectFields(item, undefined, textBody) }, extra);
        }
      }
      if (kind === "sendMail" && !id && req.method === "POST") {
        if (!allowed("Mail.Send")) return denied();
        const body = asRecord(req.body);
        if (!body) return fail(res, 400, "BadRequest", "Empty Payload. JSON content expected.");
        const draft = asRecord(body.message);
        if (!draft) return fail(res, 400, "ErrorInvalidParameter", "The value of the parameter 'Message' is empty.");
        const lists: Address[][] = [];
        for (const field of ["toRecipients", "ccRecipients", "bccRecipients"]) {
          const raw = draft[field] === undefined ? [] : draft[field];
          if (!Array.isArray(raw)) return fail(res, 400, "BadRequest", `Invalid value for property '${field}'.`);
          const wrong = raw.find((r) => !isEmail(asRecord(asRecord(r)?.emailAddress)?.address));
          if (wrong !== undefined) {
            return fail(res, 400, "ErrorInvalidRecipients", `At least one recipient isn't valid., Recipient '${String(asRecord(asRecord(wrong)?.emailAddress)?.address ?? "")}' isn't resolved. All recipients must be resolved before a message can be submitted.`);
          }
          lists.push(raw.map((r) => {
            const address = asRecord(asRecord(r)?.emailAddress) ?? {};
            return recipient({ address: String(address.address), ...(asString(address.name) ? { name: String(address.name) } : {}) });
          }));
        }
        const [to = [], cc = [], bcc = []] = lists;
        if (to.length + cc.length + bcc.length === 0) return fail(res, 400, "ErrorInvalidRecipients", "At least one recipient is not valid., A message can't be sent because it contains no recipients.");
        const content = asRecord(draft.body);
        const type = String(content?.contentType ?? "text").toLowerCase();
        if (!["text", "html"].includes(type)) return fail(res, 400, "BadRequest", `Requested value '${String(content?.contentType)}' was not found.`);
        const fields = { from: ME, to, cc, bcc, subject: asString(draft.subject) ?? "", body: { contentType: type, content: asString(content?.content) ?? "" },
          at: now(), importance: asString(draft.importance) ?? "normal", conversationId: "AAQkAGI2" + randomBytes(16).toString("base64url") };
        if (body.saveToSentItems !== false) state.messages.push(message({ ...fields, folder: "sentitems", isRead: true }));
        if ([...to, ...cc, ...bcc].some((r) => r.emailAddress.address.toLowerCase() === USER.mail)) state.messages.push(message({ ...fields, folder: "inbox", isRead: false }));
        res.writeHead(202, { ...CORS_HEADERS, ...headers });
        return void res.end();
      }
      if (kind === "events") {
        if (!id && req.method === "GET") {
          if (!allowed("Calendars.Read", "Calendars.ReadWrite")) return denied();
          return list(state.events, EVENT_PROPS, "event", undefined);
        }
        if (!id && req.method === "POST") {
          if (!allowed("Calendars.ReadWrite")) return denied();
          const body = asRecord(req.body);
          if (!body) return fail(res, 400, "BadRequest", "Empty Payload. JSON content expected.");
          const times = (["start", "end"] as const).map((key) => {
            const value = asRecord(body[key]);
            const dateTime = graphTime(asString(value?.dateTime) ?? "");
            const timeZone = asString(value?.timeZone);
            return dateTime && timeZone ? { dateTime, timeZone } : undefined;
          });
          const [start, end] = times;
          if (!start || !end) return fail(res, 400, "BadRequest", "Your request can't be completed. The 'start' and 'end' properties each need a valid 'dateTime' and 'timeZone'.");
          if (start.timeZone === end.timeZone && end.dateTime < start.dateTime) return fail(res, 400, "ErrorInvalidRequest", "Your request can't be completed. The end time must be after the start time.");
          const attendees = Array.isArray(body.attendees) ? body.attendees.map((a) => asRecord(a) ?? {}) : [];
          const wrong = attendees.find((a) => !isEmail(asRecord(a.emailAddress)?.address));
          if (wrong || (body.attendees !== undefined && !Array.isArray(body.attendees))) return fail(res, 400, "ErrorInvalidRecipients", "At least one attendee isn't valid.");
          const content = asRecord(body.body);
          const item = event({
            subject: asString(body.subject) ?? "", start, end, location: asString(asRecord(body.location)?.displayName), at: now(),
            ...(content ? { body: { contentType: String(content.contentType ?? "text").toLowerCase(), content: asString(content.content) ?? "" } } : {}),
            attendees: attendees.map((a) => {
              const address = asRecord(a.emailAddress) ?? {};
              return { ...recipient({ address: String(address.address), ...(asString(address.name) ? { name: String(address.name) } : {}) }), type: asString(a.type) ?? "required" };
            }),
            isAllDay: body.isAllDay === true, isOnlineMeeting: body.isOnlineMeeting === true,
          });
          state.events.push(item);
          return sendJson(res, 201, { "@odata.context": context("events/$entity"), ...selectFields(item, undefined, false) }, headers);
        }
        const item = state.events.find((e) => e.id === id);
        if (id && !sub && ["GET", "DELETE"].includes(req.method)) {
          if (!allowed(...(req.method === "GET" ? ["Calendars.Read", "Calendars.ReadWrite"] : ["Calendars.ReadWrite"]))) return denied();
          if (!item) return fail(res, 404, "ErrorItemNotFound", "The specified object was not found in the store.");
          if (req.method === "GET") return sendJson(res, 200, { "@odata.context": context("events/$entity"), ...selectFields(item, select, textBody) }, extra);
          state.events = state.events.filter((e) => e !== item);
          res.writeHead(204, { ...CORS_HEADERS, ...headers });
          return void res.end();
        }
      }
      return fail(res, 400, "BadRequest", `Resource not found for the segment '${path.join("/") || "me"}'.`);
    },
  });
}
