import type { ServerResponse } from "node:http"
import { type ParsedRequest, asBoolean, asNumber, asRecord, asString, asStringArray, escapeHtml, ownGet, paginateSlice, sendJson } from "vibestack/emulate"

export interface Actor {
  readonly userId: string
  readonly scopes?: ReadonlySet<string>
  readonly bot?: { readonly id: string; readonly appId: string }
}

export interface Grant extends Actor {
  readonly clientId: string
  readonly pkce: boolean
  readonly expiresAt?: number
  readonly status: { revoked: boolean }
}

export interface Code {
  readonly clientId: string
  readonly scope: readonly string[]
  readonly userScope: readonly string[]
  readonly redirectUri: string
  readonly challenge?: string
  readonly expiresAt: number
}

interface SlackProfile {
  readonly real_name: string
  readonly real_name_normalized: string
  readonly display_name: string
  readonly display_name_normalized: string
  readonly first_name: string
  readonly last_name: string
  readonly title: string
  readonly status_text: string
  readonly status_emoji: string
  readonly avatar_hash: string
  readonly team: string
  readonly email?: string
  readonly bot_id?: string
  readonly api_app_id?: string
  readonly always_active?: boolean
}

interface SlackUser {
  readonly id: string
  readonly team_id: string
  readonly name: string
  readonly real_name: string
  readonly display_name: string
  readonly is_owner: boolean
  readonly is_bot: boolean
  readonly deleted: boolean
  readonly presence: "active" | "away"
  readonly tz?: string
  readonly profile: SlackProfile
}

interface SlackReaction {
  readonly name: string
  users: string[]
  count: number
}

interface SlackMessage {
  readonly type: "message"
  readonly subtype?: string
  readonly ts: string
  readonly user: string
  readonly bot_id?: string
  readonly app_id?: string
  text: string
  blocks?: unknown[]
  attachments?: unknown[]
  readonly thread_ts?: string
  readonly reply_broadcast?: boolean
  reply_count?: number
  reply_users_count?: number
  reply_users?: string[]
  latest_reply?: string
  reactions: SlackReaction[]
  edited?: { readonly user: string; readonly ts: string }
}

interface About {
  readonly value: string
  readonly creator: string
  readonly last_set: number
}

interface SlackChannel {
  readonly id: string
  readonly name: string
  readonly is_channel: boolean
  readonly is_group: boolean
  readonly is_im: boolean
  readonly is_mpim: boolean
  readonly is_private: boolean
  readonly is_archived: boolean
  readonly user?: string
  readonly members: string[]
  topic: About
  readonly purpose: About
  last_read: string
  is_muted: boolean
  messages: SlackMessage[]
}

interface SlackWorkspace {
  readonly id: string
  readonly name: string
  readonly domain: string
  readonly ownerId: string
  readonly users: Record<string, SlackUser>
  readonly channels: Record<string, SlackChannel>
}

const generalId = "C01GENERAL"
const sizes = [24, 32, 48, 72, 192, 512] as const

function makeMessage(
  ts: string,
  user: string,
  text: string,
  extra?: Partial<Omit<SlackMessage, "type" | "ts" | "user" | "text">>,
): SlackMessage {
  const defined = Object.entries(extra ?? {}).filter(([, value]) => value !== undefined)
  return { type: "message", ts, user, text, reactions: [], ...Object.fromEntries(defined) }
}

function about(value: string): About {
  return value ? { value, creator: "U01OWNER", last_set: 1730000000 } : { value, creator: "", last_set: 0 }
}

function makeUser(
  id: string,
  teamId: string,
  name: string,
  realName: string,
  isOwner = false,
  bot?: { readonly id: string; readonly appId: string },
): SlackUser {
  const [first = "", ...rest] = realName.split(" ")
  return {
    id,
    team_id: teamId,
    name,
    real_name: realName,
    display_name: name,
    is_owner: isOwner,
    is_bot: bot !== undefined,
    deleted: false,
    presence: "active",
    profile: {
      real_name: realName,
      real_name_normalized: realName,
      display_name: name,
      display_name_normalized: name,
      first_name: first,
      last_name: rest.join(" "),
      title: "",
      status_text: "",
      status_emoji: "",
      avatar_hash: id.toLowerCase().slice(-12),
      team: teamId,
      ...(bot ? { bot_id: bot.id, api_app_id: bot.appId, always_active: true } : { email: name + "@example.com" }),
    },
  }
}

function recomputeThreadStats(channel: SlackChannel, threadTs: string): void {
  const parent = channel.messages.find((item) => item.ts === threadTs)
  if (!parent) return
  const replies = channel.messages.filter((item) => item.thread_ts === threadTs && item.ts !== threadTs)
  if (replies.length === 0) {
    delete parent.reply_count
    delete parent.reply_users_count
    delete parent.reply_users
    delete parent.latest_reply
    return
  }
  const uniqueUsers = [...new Set(replies.map((item) => item.user))]
  parent.reply_count = replies.length
  parent.reply_users = uniqueUsers
  parent.reply_users_count = uniqueUsers.length
  parent.latest_reply = replies[replies.length - 1].ts
}

function createWorkspace(): SlackWorkspace {
  const teamId = "T01LOCAL"
  const general: SlackChannel = {
    id: generalId,
    name: "general",
    is_channel: true,
    is_group: false,
    is_im: false,
    is_mpim: false,
    is_private: false,
    is_archived: false,
    members: ["U01OWNER", "U02MAYA", "U03DEVON", "U04PRIYA"],
    topic: about("Project announcements"),
    purpose: about("Company-wide updates and milestones"),
    last_read: "1730000100.000100",
    is_muted: false,
    messages: [
      makeMessage("1730000100.000100", "U02MAYA", "Sprint review kicks off at 2pm today.", {
        reactions: [{ name: "rocket", users: ["U03DEVON"], count: 1 }],
      }),
      makeMessage("1730000120.000200", "U03DEVON", "I will share the latency benchmarks right before.", {
        thread_ts: "1730000100.000100",
      }),
      makeMessage("1730000130.000300", "U04PRIYA", "Design slides are linked in the doc.", {
        thread_ts: "1730000100.000100",
      }),
    ],
  }
  recomputeThreadStats(general, "1730000100.000100")

  const engineering: SlackChannel = {
    id: "C02ENG",
    name: "engineering",
    is_channel: true,
    is_group: false,
    is_im: false,
    is_mpim: false,
    is_private: false,
    is_archived: false,
    members: ["U01OWNER", "U02MAYA", "U03DEVON"],
    topic: about("Core platform and runtime"),
    purpose: about("Engineering coordination"),
    last_read: "1730000200.000100",
    is_muted: false,
    messages: [
      makeMessage("1730000200.000100", "U01OWNER", "Shipping the new HTTP client layer today."),
      makeMessage("1730000250.000200", "U03DEVON", "<@U01OWNER> can you review the retry backoff PR?"),
    ],
  }

  const launchPrep: SlackChannel = {
    id: "G01LAUNCH",
    name: "launch-prep",
    is_channel: false,
    is_group: true,
    is_im: false,
    is_mpim: false,
    is_private: true,
    is_archived: false,
    members: ["U01OWNER", "U02MAYA", "U04PRIYA"],
    topic: about("Private launch readiness"),
    purpose: about("Release checklist"),
    last_read: "1730000300.000100",
    is_muted: false,
    messages: [
      makeMessage("1730000300.000100", "U04PRIYA", "Checklist is 90% green for Friday."),
    ],
  }

  const dmMaya: SlackChannel = {
    id: "D01MAYA",
    name: "D01MAYA",
    is_channel: false,
    is_group: false,
    is_im: true,
    is_mpim: false,
    is_private: true,
    is_archived: false,
    user: "U02MAYA",
    members: ["U01OWNER", "U02MAYA"],
    topic: about(""),
    purpose: about(""),
    last_read: "1730000350.000100",
    is_muted: false,
    messages: [
      makeMessage("1730000350.000100", "U01OWNER", "Hey Maya, ready for the demo?"),
      makeMessage("1730000360.000200", "U02MAYA", "Yes! Grabbing coffee and joining in 5."),
    ],
  }

  const mpim: SlackChannel = {
    id: "G02MPIM",
    name: "mpdm-owner--maya--devon-1",
    is_channel: false,
    is_group: true,
    is_im: false,
    is_mpim: true,
    is_private: true,
    is_archived: false,
    members: ["U01OWNER", "U02MAYA", "U03DEVON"],
    topic: about(""),
    purpose: about("Group direct message"),
    last_read: "1730000400.000100",
    is_muted: false,
    messages: [
      makeMessage("1730000400.000100", "U02MAYA", "Let us align on the messaging rollout."),
    ],
  }

  return {
    id: teamId,
    name: "Local Team",
    domain: "local-team",
    ownerId: "U01OWNER",
    users: {
      U01OWNER: makeUser("U01OWNER", teamId, "owner", "Alex Rivera", true),
      U02MAYA: makeUser("U02MAYA", teamId, "maya", "Maya Chen"),
      U03DEVON: makeUser("U03DEVON", teamId, "devon", "Devon Brooks"),
      U04PRIYA: makeUser("U04PRIYA", teamId, "priya", "Priya Nair"),
      U05CAMILLA: makeUser("U05CAMILLA", teamId, "camilla", "Camilla"),
    },
    channels: {
      C01GENERAL: general,
      C02ENG: engineering,
      G01LAUNCH: launchPrep,
      D01MAYA: dmMaya,
      G02MPIM: mpim,
    },
  }
}

function nextSlackTs(state: Session): string {
  state.tsCounter += 1
  const seconds = Math.floor(Date.now() / 1000)
  return `${seconds}.${String(state.tsCounter).padStart(6, "0")}`
}

function parseTsParts(ts: string): readonly [number, number] | undefined {
  const [secRaw, seqRaw = "0"] = ts.split(".")
  if (secRaw === undefined || !/^\d+$/.test(secRaw) || !/^\d+$/.test(seqRaw)) return undefined
  return [Number(secRaw), Number(seqRaw)]
}

function compareTs(a: string, b: string): number {
  const parsedA = parseTsParts(a)
  const parsedB = parseTsParts(b)
  if (parsedA !== undefined && parsedB !== undefined) {
    if (parsedA[0] !== parsedB[0]) return parsedA[0] - parsedB[0]
    if (parsedA[1] !== parsedB[1]) return parsedA[1] - parsedB[1]
  }
  return a.localeCompare(b)
}

function canAccessChannel(channel: SlackChannel, userId: string): boolean {
  return !channel.is_private || channel.members.includes(userId)
}

const granted = (actor: Actor, scope: string) => actor.scopes?.has(scope) ?? true
const kinds = ["channels", "groups", "im", "mpim"]
const types = ["public_channel", "private_channel", "im", "mpim"]
const manage = ["channels:manage,channels:write", "groups:write", "im:write", "mpim:write"]
const required: Record<string, string | readonly string[]> = {
  "/api/team.info": "team:read",
  "/api/users.list": "users:read",
  "/api/users.info": "users:read",
  "/api/conversations.open": manage.join(","),
  "/api/search.messages": "search:read",
  "/api/conversations.info": kinds.map(kind => kind + ":read"),
  "/api/conversations.history": kinds.map(kind => kind + ":history"),
  "/api/conversations.replies": kinds.map(kind => kind + ":history"),
  "/api/conversations.mark": manage,
  "/api/conversations.leave": manage,
  "/api/conversations.setTopic": manage.map((any, i) => kinds[i] + ":write.topic," + any),
  "/api/chat.postMessage": "chat:write",
  "/api/chat.meMessage": "chat:write",
  "/api/chat.update": "chat:write",
  "/api/chat.delete": "chat:write",
  "/api/reactions.add": "reactions:write",
  "/api/reactions.remove": "reactions:write",
}
const kindOf = (channel: SlackChannel) => channel.is_im ? 2 : channel.is_mpim ? 3 : channel.is_private ? 1 : 0

function scoped(res: ServerResponse, actor: Actor, needed: string | undefined) {
  const { scopes } = actor
  if (!scopes || needed === undefined || needed.split(",").some(scope => scopes.has(scope))) return true
  sendJson(res, 200, { ok: false, error: "missing_scope", needed, provided: [...scopes].join(",") })
  return false
}

function canPost(channel: SlackChannel, actor: Actor): boolean {
  return channel.members.includes(actor.userId) ||
    (actor.bot !== undefined && !channel.is_private && granted(actor, "chat:write.public"))
}

function fail(res: ServerResponse, error: string) {
  sendJson(res, 200, { ok: false, error })
}

function visibleTimelineMessages(channel: SlackChannel): SlackMessage[] {
  return channel.messages.filter(
    (msg) => msg.thread_ts === undefined || msg.thread_ts === msg.ts || msg.reply_broadcast === true,
  )
}

function computeChannelSummary(channel: SlackChannel, ownerId: string): Record<string, unknown> {
  const timeline = visibleTimelineMessages(channel)
  const unread = timeline.filter(
    (msg) => msg.user !== ownerId && compareTs(msg.ts, channel.last_read) > 0,
  ).length
  const latest = timeline[timeline.length - 1]
  return {
    id: channel.id,
    name: channel.name,
    is_channel: channel.is_channel,
    is_group: channel.is_group,
    is_im: channel.is_im,
    is_mpim: channel.is_mpim,
    is_private: channel.is_private,
    is_archived: channel.is_archived,
    is_general: channel.id === generalId,
    is_member: channel.members.includes(ownerId),
    ...(channel.user !== undefined ? { user: channel.user } : {}),
    members: channel.members,
    topic: channel.topic,
    purpose: channel.purpose,
    last_read: channel.last_read,
    is_muted: channel.is_muted,
    unread_count: unread,
    unread_count_display: unread,
    ...(latest !== undefined ? { latest } : {}),
  }
}

export function createSession() {
  const workspace = createWorkspace()
  return {
    workspace, userId: workspace.ownerId, tsCounter: 0,
    posts: new Map<string, SlackMessage>(),
    codes: new Map<string, Code>(),
    tokens: new Map<string, Grant>(),
    refresh: new Map<string, Grant>(),
  }
}

export type Session = ReturnType<typeof createSession>

export function summary(state: Session) {
  const channels = Object.values(state.workspace.channels)
  return {
    team: state.workspace.id, user: state.userId,
    channels: channels.length, messages: channels.reduce((n, ch) => n + ch.messages.length, 0),
  }
}

export function addBot(state: Session, app: { readonly id: string; readonly name: string; readonly handle: string; readonly botId: string; readonly botUser: string }) {
  const { users, id } = state.workspace
  users[app.botUser] ??= makeUser(app.botUser, id, app.handle, app.name, false, { id: app.botId, appId: app.id })
}

function present(user: SlackUser, origin: string, actor: Actor) {
  const { email, ...profile } = user.profile
  const images = Object.fromEntries(sizes.map(size => ["image_" + size, `${origin}/avatars/${user.id}_${size}.svg`]))
  return { ...user, profile: { ...profile, ...(email !== undefined && granted(actor, "users:read.email") ? { email } : {}), ...images } }
}

export function avatar(state: Session, id: string, size: number): string {
  const name = ownGet(state.workspace.users, id)?.real_name ?? "?"
  const initials = name.split(" ").map(part => part[0] ?? "").join("").slice(0, 2).toUpperCase()
  const hue = [...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">` +
    `<rect width="64" height="64" rx="12" fill="hsl(${hue} 45% 42%)"/>` +
    `<text x="32" y="41" text-anchor="middle" font-family="sans-serif" font-size="26" fill="#fff">${escapeHtml(initials)}</text></svg>`
}

function requireChannel(req: ParsedRequest, res: ServerResponse, state: Session, userId: string): SlackChannel | undefined {
  const channelId = asString(req.params.channel)
  const channel = ownGet(state.workspace.channels, channelId)
  if (!channel || !canAccessChannel(channel, userId)) {
    fail(res, "channel_not_found")
    return undefined
  }
  return channel
}

function matchesConversationTypes(channel: SlackChannel, types: ReadonlySet<string>): boolean {
  if (channel.is_im) return types.has("im")
  if (channel.is_mpim) return types.has("mpim")
  if (channel.is_private) return types.has("private_channel")
  return types.has("public_channel")
}

function handleUsersConversations(req: ParsedRequest, res: ServerResponse, state: Session, actor: Actor): void {
  const { userId } = actor
  const rawTypes = asString(req.params.types) ?? "public_channel,private_channel,mpim,im"
  const typeSet = new Set(rawTypes.split(",").map((item) => item.trim()).filter(Boolean))
  if (!scoped(res, actor, types.flatMap((type, i) => typeSet.has(type) ? [kinds[i] + ":read"] : []).join(",") || undefined)) return
  const excludeArchived = asBoolean(req.params.exclude_archived) ?? false
  const matching = Object.values(state.workspace.channels)
    .filter((ch) => ch.members.includes(userId) && matchesConversationTypes(ch, typeSet) &&
      granted(actor, kinds[kindOf(ch)] + ":read") && (!excludeArchived || !ch.is_archived))
    .map((ch) => computeChannelSummary(ch, userId))
  const page = paginateSlice(matching, asString(req.params.cursor), asNumber(req.params.limit) ?? 100)
  sendJson(res, 200, {
    ok: true,
    channels: page.items,
    response_metadata: { next_cursor: page.nextCursor },
  })
}

function handleConversationsOpen(
  req: ParsedRequest,
  res: ServerResponse,
  state: Session,
  userId: string,
): void {
  const rawUsers = asString(req.params.users)
  const arrayUsers = asStringArray(req.params.users)
  const requested = rawUsers
    ? rawUsers.split(",").map((u) => u.trim()).filter(Boolean)
    : (arrayUsers ?? [])
  if (requested.length === 0) {
    sendJson(res, 200, { ok: false, error: "invalid_arguments" })
    return
  }
  for (const uid of requested) {
    if (!ownGet(state.workspace.users, uid)) {
      sendJson(res, 200, { ok: false, error: "user_not_found" })
      return
    }
  }
  const memberSet = [...new Set([userId, ...requested])].sort()
  const existing = Object.values(state.workspace.channels).find((ch) => {
    if (!ch.is_im && !ch.is_mpim) return false
    const sorted = [...ch.members].sort()
    return sorted.length === memberSet.length && sorted.every((item, idx) => item === memberSet[idx])
  })
  if (existing) {
    sendJson(res, 200, {
      ok: true,
      already_open: true,
      channel: computeChannelSummary(existing, userId),
    })
    return
  }
  const isIm = memberSet.length <= 2
  const otherUser = requested.find((u) => u !== userId) ?? userId
  const id = isIm
    ? `D${String(Object.keys(state.workspace.channels).length + 1).padStart(2, "0")}${otherUser.slice(1)}`
    : `G${String(Object.keys(state.workspace.channels).length + 1).padStart(2, "0")}MPIM`
  const created: SlackChannel = {
    id,
    name: isIm ? id : `mpdm-${memberSet.map((u) => ownGet(state.workspace.users, u)?.name ?? u).join("--")}`,
    is_channel: false,
    is_group: !isIm,
    is_im: isIm,
    is_mpim: !isIm,
    is_private: true,
    is_archived: false,
    ...(isIm ? { user: otherUser } : {}),
    members: memberSet,
    topic: about(""),
    purpose: about(isIm ? "" : "Group direct message"),
    last_read: "0",
    is_muted: false,
    messages: [],
  }
  state.workspace.channels[id] = created
  sendJson(res, 200, {
    ok: true,
    already_open: false,
    channel: computeChannelSummary(created, userId),
  })
}

function sendPagedMessages(res: ServerResponse, req: ParsedRequest, items: readonly SlackMessage[]): void {
  const page = paginateSlice(items, asString(req.params.cursor), asNumber(req.params.limit) ?? 50)
  sendJson(res, 200, {
    ok: true,
    messages: page.items,
    has_more: page.hasMore,
    response_metadata: { next_cursor: page.nextCursor },
  })
}

function inTimeRange(req: ParsedRequest): (message: SlackMessage) => boolean {
  const oldest = asString(req.params.oldest)
  const latest = asString(req.params.latest)
  const inclusive = asBoolean(req.params.inclusive) ?? false
  return (message: SlackMessage) => {
    const after = oldest ? compareTs(message.ts, oldest) : 1
    const before = latest ? compareTs(message.ts, latest) : -1
    return inclusive ? after >= 0 && before <= 0 : after > 0 && before < 0
  }
}

function handleConversationsHistory(req: ParsedRequest, res: ServerResponse, channel: SlackChannel): void {
  const filtered = visibleTimelineMessages(channel)
    .filter(inTimeRange(req))
    .sort((a, b) => compareTs(b.ts, a.ts))
  sendPagedMessages(res, req, filtered)
}

function handleConversationsReplies(req: ParsedRequest, res: ServerResponse, channel: SlackChannel): void {
  const ts = asString(req.params.ts)
  const parent = ts ? channel.messages.find((msg) => msg.ts === ts && !msg.thread_ts) : undefined
  if (!parent || !ts) {
    sendJson(res, 200, { ok: false, error: "thread_not_found" })
    return
  }
  const replies = channel.messages
    .filter((msg) => msg.thread_ts === ts && msg.ts !== ts)
    .filter(inTimeRange(req))
    .sort((a, b) => compareTs(a.ts, b.ts))
  sendPagedMessages(res, req, [parent, ...replies])
}

function mutateReaction(
  channel: SlackChannel,
  ts: string,
  name: string,
  userId: string,
  mode: "add" | "remove",
): { readonly ok: true } | { readonly ok: false; readonly error: string } {
  const message = channel.messages.find((item) => item.ts === ts)
  if (!message) return { ok: false, error: "message_not_found" }
  const existing = message.reactions.find((item) => item.name === name)
  if (mode === "add") {
    if (existing) {
      if (existing.users.includes(userId)) return { ok: false, error: "already_reacted" }
      existing.users.push(userId)
      existing.count = existing.users.length
    } else {
      message.reactions.push({ name, users: [userId], count: 1 })
    }
    return { ok: true }
  }
  if (!existing || !existing.users.includes(userId)) {
    return { ok: false, error: "no_reaction" }
  }
  existing.users = existing.users.filter((item) => item !== userId)
  existing.count = existing.users.length
  if (existing.count === 0) {
    message.reactions = message.reactions.filter((item) => item.name !== name)
  }
  return { ok: true }
}

function dayIn(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms)
}

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}_]+\*?/gu) ?? []

function containsPhrase(text: readonly string[], phrase: readonly string[]): boolean {
  return text.some((_, start) => phrase.every((term, offset) => {
    const word = text[start + offset]
    return word !== undefined && (term.endsWith("*") ? word.startsWith(term.slice(0, -1)) : word === term)
  }))
}

function handleSearchMessages(req: ParsedRequest, res: ServerResponse, state: Session, userId: string): void {
  const rawQuery = (asString(req.params.query) ?? "").trim()
  const tokens = rawQuery.match(/"[^"]*"|\S+/g) ?? []
  let channelFilter: string | undefined
  let userFilter: string | undefined
  let received = false
  const dateFilter: { readonly kind: "on" | "after" | "before"; readonly day: string }[] = []
  const phrases: string[][] = []
  const now = Date.now()
  const timeZone = ownGet(state.workspace.users, userId)?.tz ?? "UTC"
  for (const tok of tokens) {
    const token = tok.toLowerCase()
    if (token.startsWith("in:")) {
      channelFilter = token.slice(3).replace(/^#/, "")
    } else if (token.startsWith("from:")) {
      const author = token.slice(5).replace(/^@/, "")
      userFilter = author === "me" ? userId.toLowerCase() : author
    } else if (token === "to:me") {
      received = true
    } else {
      const [kind, rawDay] = token.split(":")
      const day = rawDay === "today"
        ? dayIn(now, timeZone)
        : rawDay === "yesterday"
          ? dayIn(now - 86_400_000, timeZone)
          : rawDay
      if ((kind === "on" || kind === "after" || kind === "before") && day && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
        dateFilter.push({ kind, day })
      } else phrases.push(words(token.replace(/^"|"$/g, "")))
    }
  }
  const matches: Record<string, unknown>[] = []
  for (const channel of Object.values(state.workspace.channels)) {
    if (!canAccessChannel(channel, userId)) continue
    if (received && !channel.is_im && !channel.is_mpim) continue
    if (
      channelFilter &&
      channel.name.toLowerCase() !== channelFilter &&
      channel.id.toLowerCase() !== channelFilter
    ) {
      continue
    }
    for (const msg of channel.messages) {
      const author = ownGet(state.workspace.users, msg.user)
      if (received && msg.user === userId) continue
      if (dateFilter.length !== 0) {
        const day = dayIn(Number(msg.ts) * 1000, timeZone)
        if (!dateFilter.every((filter) => filter.kind === "on" ? day === filter.day : filter.kind === "after" ? day > filter.day : day < filter.day)) continue
      }
      if (
        userFilter &&
        msg.user.toLowerCase() !== userFilter &&
        (author?.name.toLowerCase() ?? "") !== userFilter
      ) {
        continue
      }
      const text = words(msg.text).map(word => word.replace(/\*$/, ""))
      if (!phrases.every((phrase) => containsPhrase(text, phrase))) continue
      matches.push({
        type: "message",
        ts: msg.ts,
        user: msg.user,
        username: author?.name ?? msg.user,
        text: msg.text,
        channel: { id: channel.id, name: channel.name },
        ...(msg.thread_ts ? { thread_ts: msg.thread_ts } : {}),
      })
    }
  }
  matches.sort((a, b) => compareTs(String(b.ts), String(a.ts)))
  const count = Math.max(1, Math.min(asNumber(req.params.count) ?? 20, 100))
  const page = Math.max(1, asNumber(req.params.page) ?? 1)
  const start = (page - 1) * count
  const sliced = matches.slice(start, start + count)
  sendJson(res, 200, {
    ok: true,
    query: rawQuery,
    messages: {
      total: matches.length,
      pagination: {
        total_count: matches.length,
        page,
        per_page: count,
        page_count: Math.max(1, Math.ceil(matches.length / count)),
      },
      matches: sliced,
    },
  })
}

function parseList(value: unknown): unknown {
  if (typeof value !== "string") return value
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

function structured(value: unknown, block: boolean): unknown[] | undefined | null {
  if (value === undefined) return undefined
  const parsed = parseList(value)
  return Array.isArray(parsed) && parsed.length <= 50 &&
    parsed.every(item => typeof asRecord(item)?.type === "string" || (!block && asRecord(item))) ? parsed : null
}

function content(req: ParsedRequest, res: ServerResponse) {
  const text = asString(req.params.text)
  const blocks = structured(req.params.blocks, true)
  const attachments = structured(req.params.attachments, false)
  if (blocks === null) return fail(res, "invalid_blocks")
  if (attachments === null) return fail(res, "invalid_attachments")
  if (!text?.trim() && !blocks?.length && !attachments?.length) return fail(res, "no_text")
  return { text, blocks, attachments }
}

function append(state: Session, channel: SlackChannel, actor: Actor, text: string, extra?: Partial<SlackMessage>) {
  if (state.tsCounter >= 500) return undefined
  const message = makeMessage(nextSlackTs(state), actor.userId, text,
    { ...(actor.bot ? { bot_id: actor.bot.id, app_id: actor.bot.appId } : {}), ...extra })
  channel.messages.push(message)
  return message
}

function post(req: ParsedRequest, res: ServerResponse, state: Session, channel: SlackChannel, actor: Actor) {
  const body = content(req, res)
  if (!body) return
  const key = asString(req.params.client_msg_id) ?? req.headers["idempotency-key"]
  if (key !== undefined && !/^[a-zA-Z0-9_-]{1,128}$/.test(key))
    return fail(res, "invalid_arguments")
  const scoped = key && channel.id + ":" + key
  const cached = scoped ? state.posts.get(scoped) : undefined
  if (cached) return sendJson(res, 200, { ok: true, channel: channel.id, ts: cached.ts, message: cached })
  if (!canPost(channel, actor)) return fail(res, "not_in_channel")
  const thread = asString(req.params.thread_ts)
  if (thread && !channel.messages.some(m => m.ts === thread && !m.thread_ts))
    return fail(res, "thread_not_found")
  const message = append(state, channel, actor, body.text ?? "", {
    blocks: body.blocks, attachments: body.attachments,
    thread_ts: thread, reply_broadcast: thread && asBoolean(req.params.reply_broadcast) ? true : undefined,
  })
  if (!message) return fail(res, "fixture_full")
  if (thread) recomputeThreadStats(channel, thread)
  else channel.last_read = message.ts
  if (scoped) state.posts.set(scoped, structuredClone(message))
  sendJson(res, 200, { ok: true, channel: channel.id, ts: message.ts, message })
}

function modify(req: ParsedRequest, res: ServerResponse, state: Session, channel: SlackChannel, userId: string) {
  const index = channel.messages.findIndex(m => m.ts === req.params.ts)
  if (index < 0) return fail(res, "message_not_found")
  const message = channel.messages[index]
  const update = req.pathname === "/api/chat.update"
  if (message.user !== userId)
    return fail(res, update ? "cant_update_message" : "cant_delete_message")
  if (update) {
    const body = content(req, res)
    if (!body) return
    if (body.text !== undefined) message.text = body.text
    if (body.blocks) message.blocks = body.blocks
    if (body.attachments) message.attachments = body.attachments
    message.edited = { user: userId, ts: nextSlackTs(state) }
    return sendJson(res, 200, { ok: true, channel: channel.id, ts: message.ts, text: message.text, message })
  }
  if (message.reply_count) return fail(res, "cant_delete_message")
  channel.messages.splice(index, 1)
  if (message.thread_ts) recomputeThreadStats(channel, message.thread_ts)
  sendJson(res, 200, { ok: true, channel: channel.id, ts: message.ts })
}

function setTopic(req: ParsedRequest, res: ServerResponse, state: Session, channel: SlackChannel, actor: Actor) {
  const topic = asString(req.params.topic)
  if (topic === undefined) return fail(res, "invalid_arguments")
  if (channel.is_archived) return fail(res, "is_archived")
  if (!channel.members.includes(actor.userId)) return fail(res, "not_in_channel")
  if ([...topic].length > 250) return fail(res, "too_long")
  const action = topic ? "set the channel topic: " + topic : "cleared the channel topic"
  const message = append(state, channel, actor, `<@${actor.userId}> ${action}`, { subtype: "channel_topic" })
  if (!message) return fail(res, "fixture_full")
  channel.topic = { value: topic, creator: actor.userId, last_set: Number(message.ts.split(".")[0]) }
  sendJson(res, 200, { ok: true, channel: computeChannelSummary(channel, actor.userId) })
}

function leave(res: ServerResponse, channel: SlackChannel, userId: string) {
  if (channel.is_im) return fail(res, "method_not_supported_for_channel_type")
  if (channel.id === generalId) return fail(res, "cant_leave_general")
  if (channel.is_archived) return fail(res, "is_archived")
  if (!channel.members.includes(userId)) return sendJson(res, 200, { ok: false, not_in_channel: true })
  if (channel.members.length === 1) return fail(res, "last_member")
  channel.members.splice(channel.members.indexOf(userId), 1)
  sendJson(res, 200, { ok: true })
}

export function workspaceRequest(req: ParsedRequest, res: ServerResponse, state: Session, actor: Actor, origin: string) {
  const { workspace } = state
  const { userId } = actor
  const { params, pathname } = req
  if (pathname === "/api/search.messages" && actor.bot) return fail(res, "not_allowed_token_type")
  const need = ownGet(required, pathname)
  if (typeof need === "string" && !scoped(res, actor, need)) return
  switch (pathname) {
    case "/api/auth.test": {
      const name = ownGet(workspace.users, userId)?.name ?? userId
      return sendJson(res, 200, {
        ok: true, url: origin + "/", team: workspace.name, user: name, team_id: workspace.id, user_id: userId,
        ...(actor.bot ? { bot_id: actor.bot.id } : {}), is_enterprise_install: false,
      })
    }
    case "/api/team.info":
      return sendJson(res, 200, { ok: true, team: { id: workspace.id, name: workspace.name, domain: workspace.domain } })
    case "/api/users.list": {
      const members = Object.values(workspace.users).map(user => present(user, origin, actor))
      const page = paginateSlice(members, asString(params.cursor), asNumber(params.limit) ?? 100)
      return sendJson(res, 200, { ok: true, members: page.items, response_metadata: { next_cursor: page.nextCursor } })
    }
    case "/api/users.info": {
      const user = ownGet(workspace.users, asString(params.user))
      return sendJson(res, 200, user ? { ok: true, user: present(user, origin, actor) } : { ok: false, error: "user_not_found" })
    }
    case "/api/users.conversations":
      return handleUsersConversations(req, res, state, actor)
    case "/api/conversations.open":
      return handleConversationsOpen(req, res, state, userId)
    case "/api/search.messages":
      return handleSearchMessages(req, res, state, userId)
  }
  const channel = requireChannel(req, res, state, userId)
  if (!channel || !scoped(res, actor, typeof need === "string" ? undefined : need?.[kindOf(channel)])) return
  switch (pathname) {
    case "/api/conversations.info":
      return sendJson(res, 200, { ok: true, channel: computeChannelSummary(channel, userId) })
    case "/api/conversations.history":
      return handleConversationsHistory(req, res, channel)
    case "/api/conversations.replies":
      return handleConversationsReplies(req, res, channel)
    case "/api/conversations.mark": {
      const ts = asString(params.ts)
      if (!ts || !channel.messages.some(m => m.ts === ts))
        return fail(res, "invalid_timestamp")
      channel.last_read = ts
      return sendJson(res, 200, { ok: true })
    }
    case "/api/conversations.setTopic":
      return setTopic(req, res, state, channel, actor)
    case "/api/conversations.leave":
      return leave(res, channel, userId)
    case "/api/chat.postMessage":
      return post(req, res, state, channel, actor)
    case "/api/chat.meMessage": {
      const text = asString(params.text)
      if (!text?.trim()) return fail(res, "no_text")
      if (!canPost(channel, actor)) return fail(res, "not_in_channel")
      const message = append(state, channel, actor, text, { subtype: "me_message" })
      if (!message) return fail(res, "fixture_full")
      channel.last_read = message.ts
      return sendJson(res, 200, { ok: true, channel: channel.id, ts: message.ts })
    }
    case "/api/chat.update":
    case "/api/chat.delete":
      return modify(req, res, state, channel, userId)
    case "/api/reactions.add":
    case "/api/reactions.remove": {
      const ts = asString(params.timestamp)
      const name = asString(params.name)
      if (!ts || !name || !/^[a-z0-9_+-]{1,64}$/.test(name))
        return fail(res, "invalid_arguments")
      const mode = pathname === "/api/reactions.add" ? "add" : "remove"
      const target = channel.messages.find(m => m.ts === ts)
      if (mode === "add" && target && target.reactions.length >= 50)
        return fail(res, "too_many_reactions")
      return sendJson(res, 200, mutateReaction(channel, ts, name, userId, mode))
    }
  }
  sendJson(res, 404, { ok: false, error: "unknown_method" })
}
