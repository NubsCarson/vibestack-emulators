import type { ServerResponse } from "node:http"
import { type ParsedRequest, asBoolean, asNumber, asString, asStringArray, ownGet, paginateSlice, sendJson } from "vibestack/emulate"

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
}

interface SlackReaction {
  readonly name: string
  users: string[]
  count: number
}

interface SlackMessage {
  readonly type: "message"
  readonly ts: string
  readonly user: string
  text: string
  readonly thread_ts?: string
  readonly reply_broadcast?: boolean
  reply_count?: number
  reply_users_count?: number
  reply_users?: string[]
  latest_reply?: string
  reactions: SlackReaction[]
  edited?: { readonly user: string; readonly ts: string }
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
  readonly topic: { readonly value: string }
  readonly purpose: { readonly value: string }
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

function makeMessage(
  ts: string,
  user: string,
  text: string,
  extra?: Partial<Pick<SlackMessage, "thread_ts" | "reply_broadcast" | "reactions" | "edited">>,
): SlackMessage {
  return {
    type: "message",
    ts,
    user,
    text,
    reactions: extra?.reactions ?? [],
    ...(extra?.thread_ts !== undefined ? { thread_ts: extra.thread_ts } : {}),
    ...(extra?.reply_broadcast !== undefined ? { reply_broadcast: extra.reply_broadcast } : {}),
    ...(extra?.edited !== undefined ? { edited: extra.edited } : {}),
  }
}

function makeUser(
  id: string,
  teamId: string,
  name: string,
  realName: string,
  isOwner = false,
): SlackUser {
  return {
    id,
    team_id: teamId,
    name,
    real_name: realName,
    display_name: name,
    is_owner: isOwner,
    is_bot: false,
    deleted: false,
    presence: "active",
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
    id: "C01GENERAL",
    name: "general",
    is_channel: true,
    is_group: false,
    is_im: false,
    is_mpim: false,
    is_private: false,
    is_archived: false,
    members: ["U01OWNER", "U02MAYA", "U03DEVON", "U04PRIYA"],
    topic: { value: "Project announcements" },
    purpose: { value: "Company-wide updates and milestones" },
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
    topic: { value: "Core platform and runtime" },
    purpose: { value: "Engineering coordination" },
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
    topic: { value: "Private launch readiness" },
    purpose: { value: "Release checklist" },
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
    topic: { value: "" },
    purpose: { value: "" },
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
    topic: { value: "" },
    purpose: { value: "Group direct message" },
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
  }
}

type Session = ReturnType<typeof createSession>

export function summary(state: Session) {
  const channels = Object.values(state.workspace.channels)
  return {
    team: state.workspace.id, user: state.userId,
    channels: channels.length, messages: channels.reduce((n, ch) => n + ch.messages.length, 0),
  }
}

function requireChannel(req: ParsedRequest, res: ServerResponse, state: Session): SlackChannel | undefined {
  const channelId = asString(req.params.channel)
  const channel = ownGet(state.workspace.channels, channelId)
  if (!channel || !canAccessChannel(channel, state.userId)) {
    sendJson(res, 200, { ok: false, error: "channel_not_found" })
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

function handleUsersConversations(req: ParsedRequest, res: ServerResponse, state: Session): void {
  const rawTypes = asString(req.params.types) ?? "public_channel,private_channel,mpim,im"
  const typeSet = new Set(rawTypes.split(",").map((item) => item.trim()).filter(Boolean))
  const excludeArchived = asBoolean(req.params.exclude_archived) ?? false
  const matching = Object.values(state.workspace.channels)
    .filter((ch) => canAccessChannel(ch, state.userId) && matchesConversationTypes(ch, typeSet) && (!excludeArchived || !ch.is_archived))
    .map((ch) => computeChannelSummary(ch, state.userId))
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
  const memberSet = [...new Set([state.userId, ...requested])].sort()
  const existing = Object.values(state.workspace.channels).find((ch) => {
    if (!ch.is_im && !ch.is_mpim) return false
    const sorted = [...ch.members].sort()
    return sorted.length === memberSet.length && sorted.every((item, idx) => item === memberSet[idx])
  })
  if (existing) {
    sendJson(res, 200, {
      ok: true,
      already_open: true,
      channel: computeChannelSummary(existing, state.userId),
    })
    return
  }
  const isIm = memberSet.length <= 2
  const otherUser = requested.find((u) => u !== state.userId) ?? state.userId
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
    topic: { value: "" },
    purpose: { value: isIm ? "" : "Group direct message" },
    last_read: "0",
    is_muted: false,
    messages: [],
  }
  state.workspace.channels[id] = created
  sendJson(res, 200, {
    ok: true,
    already_open: false,
    channel: computeChannelSummary(created, state.userId),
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

function handleConversationsHistory(req: ParsedRequest, res: ServerResponse, state: Session): void {
  const channel = requireChannel(req, res, state)
  if (!channel) return
  const filtered = visibleTimelineMessages(channel)
    .filter(inTimeRange(req))
    .sort((a, b) => compareTs(b.ts, a.ts))
  sendPagedMessages(res, req, filtered)
}

function handleConversationsReplies(req: ParsedRequest, res: ServerResponse, state: Session): void {
  const channel = requireChannel(req, res, state)
  if (!channel) return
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

function handleSearchMessages(req: ParsedRequest, res: ServerResponse, state: Session): void {
  const rawQuery = (asString(req.params.query) ?? "").trim()
  const tokens = rawQuery.split(/\s+/).filter(Boolean)
  let channelFilter: string | undefined
  let userFilter: string | undefined
  let received = false
  const dateFilter: { readonly kind: "on" | "after" | "before"; readonly day: string }[] = []
  const textTerms: string[] = []
  const now = Date.now()
  const timeZone = ownGet(state.workspace.users, state.userId)?.tz ?? "UTC"
  for (const tok of tokens) {
    const token = tok.toLowerCase()
    if (token.startsWith("in:")) {
      channelFilter = token.slice(3).replace(/^#/, "")
    } else if (token.startsWith("from:")) {
      const author = token.slice(5).replace(/^@/, "")
      userFilter = author === "me" ? state.userId.toLowerCase() : author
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
      } else textTerms.push(token)
    }
  }
  const matches: Record<string, unknown>[] = []
  for (const channel of Object.values(state.workspace.channels)) {
    if (!canAccessChannel(channel, state.userId)) continue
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
      if (received && msg.user === state.userId) continue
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
      const lower = msg.text.toLowerCase()
      if (!textTerms.every((term) => lower.includes(term))) continue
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


function post(req: ParsedRequest, res: ServerResponse, state: Session, channel: SlackChannel) {
  const text = asString(req.params.text)
  if (!text?.trim()) return sendJson(res, 200, { ok: false, error: "no_text" })
  const key = asString(req.params.client_msg_id) ?? req.headers["idempotency-key"]
  if (key !== undefined && !/^[a-zA-Z0-9_-]{1,128}$/.test(key))
    return sendJson(res, 200, { ok: false, error: "invalid_arguments" })
  const scoped = key && channel.id + ":" + key
  const cached = scoped ? state.posts.get(scoped) : undefined
  if (cached) return sendJson(res, 200, { ok: true, channel: channel.id, ts: cached.ts, message: cached })
  const thread = asString(req.params.thread_ts)
  if (thread && !channel.messages.some(m => m.ts === thread && !m.thread_ts))
    return sendJson(res, 200, { ok: false, error: "thread_not_found" })
  if (state.tsCounter >= 500) return sendJson(res, 200, { ok: false, error: "fixture_full" })
  const ts = nextSlackTs(state)
  const message = makeMessage(ts, state.userId, text, {
    thread_ts: thread, reply_broadcast: thread && asBoolean(req.params.reply_broadcast) ? true : undefined
  })
  channel.messages.push(message)
  if (thread) recomputeThreadStats(channel, thread)
  else channel.last_read = ts
  if (scoped) state.posts.set(scoped, structuredClone(message))
  sendJson(res, 200, { ok: true, channel: channel.id, ts, message })
}

function modify(req: ParsedRequest, res: ServerResponse, state: Session, channel: SlackChannel) {
  const index = channel.messages.findIndex(m => m.ts === req.params.ts)
  if (index < 0) return sendJson(res, 200, { ok: false, error: "message_not_found" })
  const message = channel.messages[index]
  const update = req.pathname === "/api/chat.update"
  if (message.user !== state.userId)
    return sendJson(res, 200, { ok: false, error: update ? "cant_update_message" : "cant_delete_message" })
  if (update) {
    const text = asString(req.params.text)
    if (!text?.trim()) return sendJson(res, 200, { ok: false, error: "no_text" })
    message.text = text
    message.edited = { user: state.userId, ts: nextSlackTs(state) }
    return sendJson(res, 200, { ok: true, channel: channel.id, ts: message.ts, text, message })
  }
  if (message.reply_count) return sendJson(res, 200, { ok: false, error: "cant_delete_message" })
  channel.messages.splice(index, 1)
  if (message.thread_ts) recomputeThreadStats(channel, message.thread_ts)
  sendJson(res, 200, { ok: true, channel: channel.id, ts: message.ts })
}

export function workspaceRequest(req: ParsedRequest, res: ServerResponse, state: Session) {
  const { workspace, userId } = state
  const { params, pathname } = req
  switch (pathname) {
    case "/api/team.info":
      return sendJson(res, 200, { ok: true, team: { id: workspace.id, name: workspace.name, domain: workspace.domain } })
    case "/api/users.list": {
      const members = Object.values(workspace.users)
      const page = paginateSlice(members, asString(params.cursor), asNumber(params.limit) ?? 100)
      return sendJson(res, 200, { ok: true, members: page.items, response_metadata: { next_cursor: page.nextCursor } })
    }
    case "/api/users.info": {
      const user = ownGet(workspace.users, asString(params.user))
      return sendJson(res, 200, user ? { ok: true, user } : { ok: false, error: "user_not_found" })
    }
    case "/api/users.conversations":
      return handleUsersConversations(req, res, state)
    case "/api/conversations.open":
      return handleConversationsOpen(req, res, state)
    case "/api/conversations.history":
      return handleConversationsHistory(req, res, state)
    case "/api/conversations.replies":
      return handleConversationsReplies(req, res, state)
    case "/api/search.messages":
      return handleSearchMessages(req, res, state)
  }
  const channel = requireChannel(req, res, state)
  if (!channel) return
  switch (pathname) {
    case "/api/conversations.info":
      return sendJson(res, 200, { ok: true, channel: computeChannelSummary(channel, userId) })
    case "/api/conversations.mark": {
      const ts = asString(params.ts)
      if (!ts || !channel.messages.some(m => m.ts === ts))
        return sendJson(res, 200, { ok: false, error: "invalid_timestamp" })
      channel.last_read = ts
      return sendJson(res, 200, { ok: true })
    }
    case "/api/chat.postMessage":
      return post(req, res, state, channel)
    case "/api/chat.update":
    case "/api/chat.delete":
      return modify(req, res, state, channel)
    case "/api/reactions.add":
    case "/api/reactions.remove": {
      const ts = asString(params.timestamp)
      const name = asString(params.name)
      if (!ts || !name || !/^[a-z0-9_+-]{1,64}$/.test(name))
        return sendJson(res, 200, { ok: false, error: "invalid_arguments" })
      const mode = pathname === "/api/reactions.add" ? "add" : "remove"
      const target = channel.messages.find(m => m.ts === ts)
      if (mode === "add" && target && target.reactions.length >= 50)
        return sendJson(res, 200, { ok: false, error: "too_many_reactions" })
      return sendJson(res, 200, mutateReaction(channel, ts, name, userId, mode))
    }
  }
  sendJson(res, 404, { ok: false, error: "unknown_method" })
}
