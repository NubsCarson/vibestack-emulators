import type { ServerResponse } from "node:http"
import { type EmulatorContext, type ParsedRequest, asBoolean, asString, escapeHtml, ownGet, randomToken, sendHtml, sendJson, sendRedirect, verifyPkceS256 } from "vibestack/emulate"
import { type Actor, type Grant, type Session, addBot } from "./workspace.ts"

interface App {
  readonly id: string
  readonly name: string
  readonly handle: string
  readonly botId: string
  readonly botUser: string
  readonly rotation: boolean
}

interface Pending {
  readonly app: App
  readonly clientId: string
  readonly scope: readonly string[]
  readonly userScope: readonly string[]
  readonly redirectUri: string
  readonly challenge?: string
  readonly state?: string
}

export const marker = "demo-only"
const apps: Record<string, App> = {
  "1000000001.2000000001": { id: "A01LOCAL", name: "Local App", handle: "local-app", botId: "B01LOCAL", botUser: "U06LOCALAPP", rotation: false },
  "1000000001.2000000002": { id: "A02ROTATE", name: "Rotating App", handle: "rotating-app", botId: "B02ROTATE", botUser: "U07ROTATEAPP", rotation: true },
}
const lifetime = 43_200
const loopback = new Set(["127.0.0.1", "localhost", "[::1]"])

const fail = (res: ServerResponse, error: string) => sendJson(res, 200, { ok: false, error })

function remember<T>(map: Map<string, T>, key: string, value: T) {
  map.set(key, value)
  if (map.size > 256) map.delete(map.keys().next().value ?? key)
}

export function authenticate(state: Session, header: string | undefined): Actor | string {
  if (!header) return "not_authed"
  const token = /^Bearer (\S+)$/.exec(header)?.[1]
  if (token === marker) return { userId: state.userId }
  const grant = token === undefined ? undefined : state.tokens.get(token)
  if (!grant) return "invalid_auth"
  if (grant.status.revoked) return "token_revoked"
  return grant.expiresAt !== undefined && grant.expiresAt <= Date.now() ? "token_expired" : grant
}

export function revoke(req: ParsedRequest, res: ServerResponse, state: Session) {
  const grant = state.tokens.get(req.headers.authorization?.slice("Bearer ".length) ?? "")
  if (!grant) return fail(res, "not_allowed_token_type")
  const test = asBoolean(req.params.test) ?? false
  if (!test) grant.status.revoked = true
  sendJson(res, 200, { ok: true, revoked: !test })
}

function scopes(value: unknown): string[] | undefined {
  const list = (asString(value) ?? "").split(/[ ,]+/).filter(Boolean)
  return list.every(scope => /^[a-z][a-z.:_-]{0,63}$/.test(scope)) ? list : undefined
}

function pending(params: Readonly<Record<string, unknown>>): Pending | string {
  const clientId = asString(params.client_id) ?? ""
  const app = ownGet(apps, clientId)
  if (!app) return "invalid_client_id"
  const scope = scopes(params.scope)
  const userScope = scopes(params.user_scope)
  if (!scope || !userScope) return "invalid_scope"
  if (scope.length + userScope.length === 0) return "no_scopes"
  const redirectUri = asString(params.redirect_uri) ?? ""
  const url = URL.canParse(redirectUri) ? new URL(redirectUri) : undefined
  if (!url || !["http:", "https:"].includes(url.protocol) || !loopback.has(url.hostname) ||
      redirectUri.includes("#") || url.username || url.password) return "bad_redirect_uri"
  const challenge = asString(params.code_challenge)
  if (challenge !== undefined && (params.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge)))
    return "invalid_code_challenge"
  return { app, clientId, scope, userScope, redirectUri, challenge, state: asString(params.state) }
}

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${escapeHtml(title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem}` +
    `button{font:inherit;padding:.5rem 1.25rem;margin-right:.5rem}</style></head><body><main>${body}</main></body></html>`
}

const headers = { "cache-control": "no-store", "x-frame-options": "DENY" }

export function authorize(req: ParsedRequest, res: ServerResponse, ctx: EmulatorContext<Session>, invalid: string | undefined) {
  if (req.method !== "GET" && req.method !== "POST") return sendJson(res, 405, { ok: false, error: "method_not_allowed" })
  const request = invalid ?? pending(req.params)
  if (typeof request === "string")
    return sendHtml(res, 400, page("Authorization failed", `<h1>Authorization failed</h1><p><code>${escapeHtml(request)}</code></p>`), headers)
  if (req.method === "GET") {
    const { workspace, userId } = ctx.getState()
    const hidden = Object.entries({ ...req.params, namespace: req.namespace })
      .filter(([key]) => key !== "decision")
      .map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(String(value))}">`).join("")
    const list = [...request.scope, ...request.userScope].map(scope => `<li><code>${escapeHtml(scope)}</code></li>`).join("")
    const who = ownGet(workspace.users, userId)?.real_name ?? userId
    return sendHtml(res, 200, page(`Authorize ${request.app.name}`,
      `<h1>${escapeHtml(request.app.name)} is requesting permission to access the ${escapeHtml(workspace.name)} Slack workspace</h1>` +
      `<p>Signed in as ${escapeHtml(who)}</p><h2>What will ${escapeHtml(request.app.name)} be able to view and do?</h2><ul>${list}</ul>` +
      `<form method="post" action="/oauth/v2/authorize">${hidden}<button name="decision" value="deny">Cancel</button>` +
      `<button name="decision" value="allow">Allow</button></form>`), headers)
  }
  const namespace = asString(req.params.namespace) ?? ""
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(namespace))
    return sendHtml(res, 400, page("Authorization failed", "<h1>Authorization failed</h1><p><code>invalid_arguments</code></p>"), headers)
  const target = new URL(request.redirectUri)
  if (req.params.decision === "allow") {
    const code = randomToken("local_code_")
    remember(ctx.getState(namespace).codes, code, {
      clientId: request.clientId, scope: request.scope, userScope: request.userScope,
      redirectUri: request.redirectUri, challenge: request.challenge, expiresAt: Date.now() + 600_000,
    })
    target.searchParams.set("code", code)
  } else target.searchParams.set("error", "access_denied")
  if (request.state !== undefined) target.searchParams.set("state", request.state)
  sendRedirect(res, target.href, headers)
}

function issue(state: Session, app: App, grant: Grant) {
  const access = randomToken(grant.bot ? "local_xoxb_" : "local_xoxp_")
  remember(state.tokens, access, app.rotation ? { ...grant, expiresAt: Date.now() + lifetime * 1000 } : grant)
  if (!app.rotation) return { access_token: access }
  const refresh = randomToken("local_xoxe_")
  remember(state.refresh, refresh, grant)
  return { access_token: access, expires_in: lifetime, refresh_token: refresh }
}

function client(req: ParsedRequest) {
  const basic = /^Basic ([A-Za-z0-9+/=]+)$/.exec(req.headers.authorization ?? "")?.[1]
  const decoded = basic === undefined ? undefined : Buffer.from(basic, "base64").toString("utf8")
  const split = decoded?.indexOf(":") ?? -1
  return decoded !== undefined && split > 0
    ? { clientId: decoded.slice(0, split), secret: decoded.slice(split + 1) }
    : { clientId: asString(req.params.client_id), secret: asString(req.params.client_secret) }
}

export function exchange(req: ParsedRequest, res: ServerResponse, state: Session) {
  const { params } = req
  const { clientId = "", secret } = client(req)
  const app = ownGet(apps, clientId)
  if (!app) return fail(res, "invalid_client_id")
  if (secret !== undefined && secret !== marker) return fail(res, "bad_client_secret")
  const { workspace, userId } = state
  const installed = { app_id: app.id, team: { id: workspace.id, name: workspace.name }, enterprise: null, is_enterprise_install: false }
  const grantType = asString(params.grant_type) ?? "authorization_code"
  if (grantType === "refresh_token") {
    const token = asString(params.refresh_token) ?? ""
    const grant = state.refresh.get(token)
    if (!grant || grant.clientId !== clientId || grant.status.revoked) return fail(res, "invalid_refresh_token")
    if (secret === undefined && !grant.pkce) return fail(res, "bad_client_secret")
    state.refresh.delete(token)
    return sendJson(res, 200, {
      ok: true, ...installed, authed_user: { id: userId }, scope: [...grant.scopes ?? []].join(","),
      token_type: grant.bot ? "bot" : "user", ...issue(state, app, grant), ...(grant.bot ? { bot_user_id: grant.userId } : {}),
    })
  }
  if (grantType !== "authorization_code") return fail(res, "invalid_grant_type")
  const key = asString(params.code) ?? ""
  const code = state.codes.get(key)
  if (!code || code.clientId !== clientId || code.expiresAt <= Date.now()) return fail(res, "invalid_code")
  const redirect = asString(params.redirect_uri)
  if (redirect !== undefined && redirect !== code.redirectUri) return fail(res, "bad_redirect_uri")
  const verifier = asString(params.code_verifier)
  if (code.challenge !== undefined && (verifier === undefined || !verifyPkceS256(verifier, code.challenge)))
    return fail(res, "invalid_code_verifier")
  if (code.challenge === undefined && secret === undefined) return fail(res, "bad_client_secret")
  state.codes.delete(key)
  const pkce = code.challenge !== undefined
  const person = code.userScope.length === 0 ? {} : {
    scope: code.userScope.join(","), token_type: "user",
    ...issue(state, app, { userId, scopes: new Set(code.userScope), clientId, pkce, status: { revoked: false } }),
  }
  if (code.scope.length !== 0) addBot(state, app)
  const bot = code.scope.length === 0 ? {} : {
    scope: code.scope.join(","), token_type: "bot", bot_user_id: app.botUser,
    ...issue(state, app, { userId: app.botUser, bot: { id: app.botId, appId: app.id }, scopes: new Set(code.scope), clientId, pkce, status: { revoked: false } }),
  }
  sendJson(res, 200, { ok: true, ...installed, ...bot, authed_user: { id: userId, ...person } })
}
