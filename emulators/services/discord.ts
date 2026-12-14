import { createHash, createPrivateKey, createPublicKey, randomBytes, sign } from "node:crypto";
import type { ServerResponse } from "node:http";
import {
  acceptWebSocket,
  asNumber,
  asRecord,
  asString,
  sendBytes,
  sendJson,
  type EmulatorOptions,
  type EmulatorWebSocket,
  type ParsedRequest,
  type RunningEmulator,
} from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { deliverLoopback, handleClockControl, isLoopbackAuthority, parseJson, readMultipart, redactRequestPaths, Refusal } from "./shared.ts";

type Json = Record<string, unknown>;
interface User { id: string; username: string; global_name: string | null; discriminator: string; avatar: null; public_flags: number; bot?: boolean }
interface Channel { id: string; type: number; flags: number; last_message_id: string | null; guild_id?: string; name?: string; position?: number; topic?: string | null; nsfw?: boolean; parent_id?: string | null; recipients?: User[] }
interface Message { id: string; channel_id: string; author: User; content: string; flags: number; [field: string]: unknown }
interface Interaction { id: string; token: string; type: number; channel_id: string; guild_id?: string; user_id: string; data: Json; message_id?: string; created: number; response?: number; original?: string }
interface Session { seq: number; intents: number; events: Json[] }

export interface DiscordEmulatorState {
  clockOffsetMs: number;
  serial: number;
  users: Record<string, User>;
  guilds: Record<string, Json>;
  members: Record<string, string[]>;
  channels: Record<string, Channel>;
  messages: Record<string, Message[]>;
  ephemeral: Record<string, Message>;
  reactions: Record<string, Record<string, { emoji: Json; users: string[] }>>;
  files: Record<string, { contentType: string; data: string }>;
  application: Json;
  commands: Json[];
  interactions: Record<string, Interaction>;
  buckets: Record<string, { start: number; used: number }>;
  sessions: Record<string, Session>;
  deliveries: Json[];
}

const EPOCH = 1420070400000n;
const BOT = "1100000000000000001";
const GUILD = "1100000000000000100";
const GENERAL = "1100000000000000201";
const EMOJI = { id: "1100000000000000300", name: "sim_wave", animated: false };
const RATE = { limit: 50, windowMs: 1000 };
const LOADING = 128;
const EPHEMERAL = 64;
const COMPONENTS_V2 = 1 << 15;
const INTENT = { guilds: 1, members: 2, guildMessages: 1 << 9, guildReactions: 1 << 10, dms: 1 << 12, dmReactions: 1 << 13, content: 1 << 15 };

const signingKey = createPrivateKey({
  key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), createHash("sha256").update("sim-discord-interactions-signing-key").digest()]),
  format: "der",
  type: "pkcs8",
});
export const DISCORD_VERIFY_KEY = createPublicKey(signingKey).export({ format: "der", type: "spki" }).subarray(-32).toString("hex");

const refuse = (status: number, message: string, code: number) => new Refusal(status, { message, code });
function found<T>(value: T | undefined, missing: () => Refusal): T {
  if (value === undefined) throw missing();
  return value;
}
function invalidForm(path: readonly (string | number)[], code: string, message: string) {
  let errors: Json = { _errors: [{ code, message }] };
  for (const key of [...path].reverse()) errors = { [String(key)]: errors };
  return new Refusal(400, { message: "Invalid Form Body", code: 50035, errors });
}
const unknown = {
  channel: () => refuse(404, "Unknown Channel", 10003),
  guild: () => refuse(404, "Unknown Guild", 10004),
  member: () => refuse(404, "Unknown Member", 10007),
  message: () => refuse(404, "Unknown Message", 10008),
  user: () => refuse(404, "Unknown User", 10013),
  emoji: () => refuse(400, "Unknown Emoji", 10014),
  webhook: () => refuse(404, "Unknown Webhook", 10015),
  interaction: () => refuse(404, "Unknown interaction", 10062),
  command: () => refuse(404, "Unknown application command", 10063),
};

const person = (id: string, username: string, global_name: string | null, bot = false): User =>
  ({ id, username, global_name, discriminator: "0", avatar: null, public_flags: 0, ...(bot ? { bot: true } : {}) });
const iso = (ms: number) => new Date(ms).toISOString().replace("Z", "000+00:00");
const snowflakeTime = (id: string) => Number((BigInt(id) >> 22n) + EPOCH);

function seed(): DiscordEmulatorState {
  const users = Object.fromEntries([
    person(BOT, "sim-relay", "Sim Relay", true),
    person("1100000000000000010", "avery.example", "Avery Example"),
    person("1100000000000000011", "jordan.sample", "Jordan Sample"),
    person("1100000000000000012", "casey.outsider", "Casey Outsider"),
  ].map((u) => [u.id, u]));
  const text = (id: string, name: string, position: number, topic: string | null): Channel =>
    ({ id, type: 0, guild_id: GUILD, name, position, topic, nsfw: false, parent_id: null, flags: 0, last_message_id: null, rate_limit_per_user: 0, permission_overwrites: [] } as Channel);
  const channels = Object.fromEntries([
    text(GENERAL, "general", 0, "Workshop chatter"),
    text("1100000000000000202", "announcements", 1, null),
    { id: "1100000000000000203", type: 2, guild_id: GUILD, name: "Lounge", position: 2, parent_id: null, flags: 0, last_message_id: null, bitrate: 64000, user_limit: 0 } as Channel,
    { id: "1100000000000000204", type: 4, guild_id: GUILD, name: "Projects", position: 3, parent_id: null, flags: 0, last_message_id: null } as Channel,
  ].map((c) => [c.id, c]));
  const welcome: Message = message(users["1100000000000000010"] as User, GENERAL, "1100000000000000500", "Welcome to the Example Workshop!", 0);
  channels[GENERAL] = { ...(channels[GENERAL] as Channel), last_message_id: welcome.id };
  return {
    clockOffsetMs: 0,
    serial: 0,
    users,
    guilds: {
      [GUILD]: {
        id: GUILD, name: "Example Workshop", icon: null, splash: null, discovery_splash: null, owner_id: "1100000000000000010", afk_channel_id: null, afk_timeout: 300,
        verification_level: 0, default_message_notifications: 0, explicit_content_filter: 0, mfa_level: 0, application_id: null, system_channel_id: GENERAL,
        system_channel_flags: 0, rules_channel_id: null, max_members: 500000, vanity_url_code: null, description: null, banner: null, premium_tier: 0,
        premium_subscription_count: 0, preferred_locale: "en-US", public_updates_channel_id: null, nsfw_level: 0, premium_progress_bar_enabled: false,
        features: [], stickers: [], emojis: [{ ...EMOJI, roles: [], require_colons: true, managed: false, available: true }],
        roles: [{ id: GUILD, name: "@everyone", color: 0, hoist: false, icon: null, unicode_emoji: null, position: 0, permissions: "2248473465835073", managed: false, mentionable: false, flags: 0 }],
      },
    },
    members: { [GUILD]: [BOT, "1100000000000000010", "1100000000000000011"] },
    channels,
    messages: { [GENERAL]: [welcome] },
    ephemeral: {},
    reactions: {},
    files: {},
    application: {
      id: BOT, name: "Sim Relay", icon: null, description: "", summary: "", type: null, bot_public: true, bot_require_code_grant: false, verify_key: DISCORD_VERIFY_KEY,
      flags: 0, team: null, owner: { ...(users["1100000000000000010"] as User), flags: 0 }, interactions_endpoint_url: null, redirect_uris: [], tags: [],
      approximate_guild_count: 1, integration_types_config: { "0": {} }, bot: users[BOT],
    },
    commands: [],
    interactions: {},
    buckets: {},
    sessions: {},
    deliveries: [],
  };
}

function message(author: User, channel: string, id: string, content: string, type: number, extra: Json = {}): Message {
  const mentions = [...content.matchAll(/<@!?(\d+)>/g)].map((m) => m[1]);
  return {
    type, content, mentions, mention_roles: [], attachments: [], embeds: [], timestamp: iso(snowflakeTime(id)), edited_timestamp: null, flags: 0, components: [],
    id, channel_id: channel, author, pinned: false, mention_everyone: content.includes("@everyone"), tts: false, ...extra,
  };
}

function view(state: DiscordEmulatorState, msg: Message, nested = true): Json {
  const users = (ids: unknown) => (Array.isArray(ids) ? ids : []).flatMap((id) => (state.users[String(id)] ? [state.users[String(id)]] : []));
  const reactions = Object.values(state.reactions[msg.id] ?? {}).filter((r) => r.users.length).map((r) => ({
    emoji: r.emoji, count: r.users.length, count_details: { burst: 0, normal: r.users.length }, burst_colors: [], me_burst: false, burst_me: false, me: r.users.includes(BOT), burst_count: 0,
  }));
  const reference = asRecord(msg.message_reference);
  const referenced = reference && nested ? findMessage(state, String(reference.channel_id), String(reference.message_id)) : undefined;
  return {
    ...msg, mentions: users(msg.mentions),
    ...(reactions.length ? { reactions } : {}),
    ...(reference && nested ? { referenced_message: referenced ? view(state, referenced, false) : null } : {}),
  };
}

const findMessage = (state: DiscordEmulatorState, channel: string, id: string) =>
  state.messages[channel]?.find((m) => m.id === id) ?? (state.ephemeral[id]?.channel_id === channel ? state.ephemeral[id] : undefined);

function snowflake(state: DiscordEmulatorState, now: number) {
  state.serial += 1;
  return String(((BigInt(now) - EPOCH) << 22n) | BigInt(state.serial & 4095));
}

function emojiOf(state: DiscordEmulatorState, raw: string, guild: string | undefined): Json {
  const text = decodeURIComponent(raw);
  const custom = /^(?:a:)?(\w{2,32}):(\d{17,20})$/.exec(text);
  if (custom) {
    const emojis = guild ? (state.guilds[guild]?.emojis as Json[] | undefined) ?? [] : [];
    if (!emojis.some((e) => e.id === custom[2])) throw unknown.emoji();
    return { id: custom[2], name: custom[1] };
  }
  if (!/^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]️?⃣)/u.test(text) || text.length > 16) throw unknown.emoji();
  return { id: null, name: text };
}

const STRING_LIMITS: readonly [string, string, number][] = [["title", "", 256], ["description", "", 4096], ["footer", "text", 2048], ["author", "name", 256]];

function embedsOf(raw: unknown): Json[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw invalidForm(["embeds"], "BASE_TYPE_ARRAY", "Must be an array.");
  if (raw.length > 10) throw invalidForm(["embeds"], "BASE_TYPE_MAX_LENGTH", "Must be 10 or fewer in length.");
  let size = 0;
  const embeds = raw.map((value, i) => {
    const embed = asRecord(value);
    if (!embed) throw invalidForm(["embeds", i], "MODEL_TYPE_CONVERT", "Only dictionaries may be used in a ModelType");
    for (const [key, inner, max] of STRING_LIMITS) {
      const text = inner ? asRecord(embed[key])?.[inner] : embed[key];
      if (typeof text === "string") size += text.length;
      if (typeof text === "string" && text.length > max) throw invalidForm(["embeds", i, key, ...(inner ? [inner] : [])], "BASE_TYPE_MAX_LENGTH", `Must be ${String(max)} or fewer in length.`);
    }
    const fields = Array.isArray(embed.fields) ? embed.fields : [];
    if (fields.length > 25) throw invalidForm(["embeds", i, "fields"], "BASE_TYPE_MAX_LENGTH", "Must be 25 or fewer in length.");
    const normal = fields.map((f, j) => {
      const field = asRecord(f) ?? {};
      for (const [key, max] of [["name", 256], ["value", 1024]] as const) {
        const text = field[key];
        if (typeof text !== "string" || !text) throw invalidForm(["embeds", i, "fields", j, key], "BASE_TYPE_REQUIRED", "This field is required");
        if (text.length > max) throw invalidForm(["embeds", i, "fields", j, key], "BASE_TYPE_MAX_LENGTH", `Must be ${String(max)} or fewer in length.`);
        size += text.length;
      }
      return { name: field.name, value: field.value, inline: field.inline === true };
    });
    return { type: "rich", ...embed, ...(fields.length ? { fields: normal } : {}) };
  });
  if (size > 6000) throw invalidForm(["embeds"], "MAX_EMBED_SIZE_EXCEEDED", "Embed size exceeds maximum size of 6000");
  return embeds;
}

function componentsOf(raw: unknown, flags: number): Json[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw invalidForm(["components"], "BASE_TYPE_ARRAY", "Must be an array.");
  const rows = raw.map((r) => asRecord(r) ?? {});
  if (flags & COMPONENTS_V2) return rows;
  if (rows.length > 5) throw invalidForm(["components"], "BASE_TYPE_MAX_LENGTH", "Must be 5 or fewer in length.");
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    if (row.type !== 1) throw invalidForm(["components", i], "UNION_TYPE_CHOICES", 'Value of field "type" must be one of (1,).');
    const items = Array.isArray(row.components) ? row.components.map((c) => asRecord(c) ?? {}) : [];
    if (items.length < 1 || items.length > 5) throw invalidForm(["components", i, "components"], "BASE_TYPE_BAD_LENGTH", "Must be between 1 and 5 in length.");
    items.forEach((item, j) => {
      const at = ["components", i, "components", j];
      const button = item.type === 2;
      if (!button && ![3, 5, 6, 7, 8].includes(Number(item.type))) throw invalidForm([...at, "type"], "UNION_TYPE_CHOICES", 'Value of field "type" must be one of (2, 3, 5, 6, 7, 8).');
      if (!button && items.length > 1) throw invalidForm(at, "COMPONENT_LAYOUT_WIDTH_EXCEEDED", "The specified component exceeds the maximum width");
      if (button && item.style === 5) {
        if (typeof item.url !== "string") throw invalidForm([...at, "url"], "BASE_TYPE_REQUIRED", "This field is required");
        return;
      }
      if (button && ![1, 2, 3, 4, 6].includes(Number(item.style))) throw invalidForm([...at, "style"], "BASE_TYPE_CHOICES", "Value must be one of {1, 2, 3, 4, 5, 6}.");
      if (button && item.style === 6) return;
      const id = item.custom_id;
      if (typeof id !== "string" || !id) throw invalidForm([...at, "custom_id"], "BASE_TYPE_REQUIRED", "This field is required");
      if (id.length > 100) throw invalidForm([...at, "custom_id"], "BASE_TYPE_MAX_LENGTH", "Must be 100 or fewer in length.");
      if (seen.has(id)) throw invalidForm([...at, "custom_id"], "COMPONENT_CUSTOM_ID_DUPLICATED", "Component custom id cannot be duplicated");
      if (typeof item.label === "string" && item.label.length > 80) throw invalidForm([...at, "label"], "BASE_TYPE_MAX_LENGTH", "Must be 80 or fewer in length.");
      seen.add(id);
    });
  });
  return rows;
}

interface Draft { content: string; embeds: Json[]; components: Json[]; flags: number; attachments: Json[] }

function draftOf(body: Json, attachments: Json[], allowedFlags: number, editing: Draft | undefined): Draft {
  const content = body.content === undefined ? editing?.content ?? "" : body.content === null ? "" : body.content;
  if (typeof content !== "string") throw invalidForm(["content"], "BASE_TYPE_STRING", "Must be a string.");
  if (content.length > 2000) throw invalidForm(["content"], "BASE_TYPE_MAX_LENGTH", "Must be 2000 or fewer in length.");
  const flags = body.flags === undefined ? editing?.flags ?? 0 : asNumber(body.flags) ?? 0;
  if (flags & ~allowedFlags & ~(editing?.flags ?? 0)) throw invalidForm(["flags"], "MESSAGE_FLAGS_INVALID", "Invalid flags");
  if (flags & COMPONENTS_V2 && (content || (Array.isArray(body.embeds) && body.embeds.length))) throw invalidForm(["content"], "MESSAGE_CANNOT_USE_LEGACY_FIELDS_WITH_COMPONENTS_V2", "The 'content' and 'embeds' fields cannot be used when using MessageFlags.IS_COMPONENTS_V2");
  const keep = Array.isArray(body.attachments) ? new Set(body.attachments.map((a) => String(asRecord(a)?.id))) : undefined;
  return {
    content,
    embeds: body.embeds === undefined && editing ? editing.embeds : embedsOf(body.embeds),
    components: body.components === undefined && editing ? editing.components : componentsOf(body.components, flags),
    flags,
    attachments: [...(editing?.attachments ?? []).filter((a) => !keep || keep.has(String(a.id))), ...attachments],
  };
}

const empty = (d: Draft) => !d.content && !d.embeds.length && !d.attachments.length && !(d.flags & COMPONENTS_V2 && d.components.length);

interface Call { req: ParsedRequest; state: DiscordEmulatorState; now: number; origin: string; namespace: string; body: Json; files: [number, File][] }
type Reply = { status: number; body?: unknown };
const ok = (body: unknown, status = 200): Reply => ({ status, body });
const done: Reply = { status: 204 };

interface Conn { ws: EmulatorWebSocket; session?: string; intents: number }

export async function createDiscordEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<DiscordEmulatorState>> {
  const hub = new Map<string, Set<Conn>>();

  function strip(intents: number, msg: Json): Json {
    const author = asRecord(msg.author);
    const mentioned = Array.isArray(msg.mentions) && msg.mentions.some((m) => asRecord(m)?.id === BOT);
    if (intents & INTENT.content || !msg.guild_id || author?.id === BOT || mentioned) return msg;
    return { ...msg, content: "", embeds: [], attachments: [], components: [] };
  }

  function dispatch(namespace: string, state: DiscordEmulatorState, t: string, d: Json, intent = 0, only?: Conn) {
    for (const [id, session] of Object.entries(state.sessions)) {
      if ((only && only.session !== id) || (intent && !(session.intents & intent))) continue;
      session.seq += 1;
      const event = { op: 0, t, s: session.seq, d: t.startsWith("MESSAGE_") && "author" in d ? strip(session.intents, d) : d };
      session.events = [...session.events.slice(-199), event];
      for (const conn of hub.get(namespace) ?? []) if (conn.session === id) conn.ws.sendText(JSON.stringify(event));
    }
  }

  const memberOf = (state: DiscordEmulatorState, guild: string, user: string, now: number) => (state.members[guild] ?? []).includes(user)
    ? { user: state.users[user], nick: null, avatar: null, banner: null, roles: [], joined_at: iso(Math.min(now, snowflakeTime(guild))), premium_since: null, deaf: false, mute: false, flags: 0, pending: false, communication_disabled_until: null }
    : undefined;

  const guildCreate = (state: DiscordEmulatorState, id: string, now: number) => {
    const members = (state.members[id] ?? []).map((user) => memberOf(state, id, user, now));
    return {
      ...state.guilds[id], joined_at: iso(snowflakeTime(id)), large: false, unavailable: false, member_count: members.length, voice_states: [], members,
      channels: Object.values(state.channels).filter((c) => c.guild_id === id).map(({ guild_id: _, ...c }) => c), threads: [], presences: [],
      stage_instances: [], guild_scheduled_events: [], soundboard_sounds: [],
    };
  };

  function messageEvent(c: Call, msg: Message): Json {
    const guild = c.state.channels[msg.channel_id]?.guild_id;
    return { ...view(c.state, msg), ...(guild ? { guild_id: guild, member: memberOf(c.state, guild, msg.author.id, c.now) } : {}) };
  }
  const scope = (c: Call, channel: string, guildIntent: number, dmIntent: number) => (c.state.channels[channel]?.guild_id ? guildIntent : dmIntent);

  function store(c: Call, msg: Message) {
    if (msg.flags & EPHEMERAL) {
      c.state.ephemeral[msg.id] = msg;
      return msg;
    }
    (c.state.messages[msg.channel_id] ??= []).push(msg);
    const channel = c.state.channels[msg.channel_id];
    if (channel) channel.last_message_id = msg.id;
    dispatch(c.namespace, c.state, "MESSAGE_CREATE", messageEvent(c, msg), scope(c, msg.channel_id, INTENT.guildMessages, INTENT.dms));
    return msg;
  }

  function update(c: Call, msg: Message, draft: Draft) {
    Object.assign(msg, { ...draft, edited_timestamp: iso(c.now), mention_everyone: draft.content.includes("@everyone"), mentions: [...draft.content.matchAll(/<@!?(\d+)>/g)].map((m) => m[1]) });
    if (!(msg.flags & EPHEMERAL)) dispatch(c.namespace, c.state, "MESSAGE_UPDATE", messageEvent(c, msg), scope(c, msg.channel_id, INTENT.guildMessages, INTENT.dms));
    return msg;
  }

  function remove(c: Call, msg: Message) {
    if (msg.flags & EPHEMERAL) {
      delete c.state.ephemeral[msg.id];
      return;
    }
    c.state.messages[msg.channel_id] = (c.state.messages[msg.channel_id] ?? []).filter((m) => m.id !== msg.id);
    delete c.state.reactions[msg.id];
    const guild = c.state.channels[msg.channel_id]?.guild_id;
    dispatch(c.namespace, c.state, "MESSAGE_DELETE", { id: msg.id, channel_id: msg.channel_id, ...(guild ? { guild_id: guild } : {}) }, scope(c, msg.channel_id, INTENT.guildMessages, INTENT.dms));
  }

  function attachmentsOf(c: Call, channel: string): Json[] {
    const meta = Array.isArray(c.body.attachments) ? c.body.attachments.map((a) => asRecord(a) ?? {}) : [];
    return c.files.map(([index, file]) => {
      const id = snowflake(c.state, c.now);
      const info = meta.find((a) => String(a.id) === String(index)) ?? {};
      const filename = (asString(info.filename) ?? file.name).replace(/[^\w.-]/g, "_") || "file";
      const url = `${c.origin}/attachments/${channel}/${id}/${filename}`;
      return { id, filename, size: file.size, url, proxy_url: url, content_type: file.type || "application/octet-stream", ...(typeof info.description === "string" ? { description: info.description } : {}) };
    });
  }

  async function saveFiles(c: Call, attachments: Json[]) {
    for (const [i, [, file]] of c.files.entries()) {
      const id = String(attachments[i]?.id);
      c.state.files[id] = { contentType: file.type || "application/octet-stream", data: Buffer.from(await file.arrayBuffer()).toString("base64") };
    }
  }

  const channelOf = (c: Call, id: string) => {
    const channel = c.state.channels[id];
    if (!channel) throw unknown.channel();
    return channel;
  };
  const messageOf = (c: Call, channel: string, id: string) => {
    channelOf(c, channel);
    const msg = c.state.messages[channel]?.find((m) => m.id === id);
    if (!msg) throw unknown.message();
    return msg;
  };

  async function postMessage(c: Call, channelId: string): Promise<Reply> {
    const channel = channelOf(c, channelId);
    if (channel.type === 4) throw refuse(400, "Cannot send messages in a non-text channel", 50008);
    const nonce = c.body.nonce;
    if (nonce !== undefined && (typeof nonce !== "string" && typeof nonce !== "number" || String(nonce).length > 25)) throw invalidForm(["nonce"], "BASE_TYPE_MAX_LENGTH", "Must be 25 or fewer in length.");
    if (nonce !== undefined && c.body.enforce_nonce === true) {
      const prior = c.state.messages[channelId]?.find((m) => m.nonce === nonce && m.author.id === BOT && c.now - snowflakeTime(m.id) < 5 * 60_000);
      if (prior) return ok(view(c.state, prior));
    }
    const attachments = attachmentsOf(c, channelId);
    const draft = draftOf(c.body, attachments, 4 | 4096 | COMPONENTS_V2, undefined);
    if (empty(draft) && !Array.isArray(c.body.sticker_ids)) throw refuse(400, "Cannot send an empty message", 50006);
    const reference = asRecord(c.body.message_reference);
    let type = 0;
    if (reference) {
      const target = findMessage(c.state, asString(reference.channel_id) ?? channelId, String(reference.message_id));
      if (!target && reference.fail_if_not_exists !== false) throw invalidForm(["message_reference"], "MESSAGE_REFERENCE_UNKNOWN_MESSAGE", "Unknown message");
      if (target) type = 19;
    }
    await saveFiles(c, attachments);
    const msg = message(c.state.users[BOT] as User, channelId, snowflake(c.state, c.now), draft.content, type, {
      ...draft, ...(nonce !== undefined ? { nonce } : {}),
      ...(type === 19 && reference ? { message_reference: { type: 0, channel_id: asString(reference.channel_id) ?? channelId, message_id: String(reference.message_id), ...(channel.guild_id ? { guild_id: channel.guild_id } : {}) } } : {}),
    });
    return ok(view(c.state, store(c, msg)));
  }

  function editMessage(c: Call, msg: Message): Reply {
    if (msg.author.id !== BOT) throw refuse(403, "Cannot edit a message authored by another user", 50005);
    const draft = draftOf(c.body, attachmentsOf(c, msg.channel_id), 4, { content: msg.content, embeds: msg.embeds as Json[], components: msg.components as Json[], flags: msg.flags, attachments: msg.attachments as Json[] });
    if (empty(draft)) throw refuse(400, "Cannot send an empty message", 50006);
    return ok(view(c.state, update(c, msg, draft)));
  }

  function react(c: Call, channel: string, id: string, raw: string, user: string, add: boolean): Reply {
    const msg = messageOf(c, channel, id);
    const guild = c.state.channels[channel]?.guild_id;
    if (!add && user !== BOT && !guild) throw refuse(403, "Cannot execute action on a DM channel", 50003);
    const emoji = emojiOf(c.state, raw, guild);
    const key = String(emoji.id ?? emoji.name);
    const set = ((c.state.reactions[msg.id] ??= {})[key] ??= { emoji, users: [] });
    const had = set.users.includes(user);
    if (add === had) return done;
    if (add && Object.keys(c.state.reactions[msg.id] ?? {}).length > 20 && !had) throw refuse(400, "Maximum number of reactions reached (20)", 30010);
    set.users = add ? [...set.users, user] : set.users.filter((u) => u !== user);
    dispatch(c.namespace, c.state, add ? "MESSAGE_REACTION_ADD" : "MESSAGE_REACTION_REMOVE", {
      user_id: user, channel_id: channel, message_id: msg.id, emoji, burst: false, type: 0,
      ...(guild ? { guild_id: guild } : {}), ...(add ? { message_author_id: msg.author.id, ...(guild ? { member: memberOf(c.state, guild, user, c.now) } : {}) } : {}),
    }, scope(c, channel, INTENT.guildReactions, INTENT.dmReactions));
    return done;
  }

  const commandsAt = (c: Call, app: string, guild: string | undefined) => {
    if (app !== BOT) throw refuse(403, "Missing Access", 50001);
    if (guild !== undefined && !c.state.guilds[guild]) throw unknown.guild();
    return c.state.commands.filter((cmd) => cmd.guild_id === guild);
  };

  function commandOf(c: Call, raw: unknown, index: number | undefined, guild: string | undefined, prior?: Json): Json {
    const body = asRecord(raw) ?? {};
    const at = (key: string) => (index === undefined ? [key] : [index, key]);
    const type = asNumber(body.type) ?? 1;
    const name = asString(body.name) ?? "";
    if (!name) throw invalidForm(at("name"), "BASE_TYPE_REQUIRED", "This field is required");
    if (type === 1 && (!/^[-_'\p{L}\p{N}]{1,32}$/u.test(name) || name !== name.toLowerCase())) throw invalidForm(at("name"), "APPLICATION_COMMAND_INVALID_NAME", "Command name is invalid");
    const description = asString(body.description) ?? "";
    if (type === 1 && (description.length < 1 || description.length > 100)) throw invalidForm(at("description"), "BASE_TYPE_BAD_LENGTH", "Must be between 1 and 100 in length.");
    return {
      id: asString(prior?.id) ?? snowflake(c.state, c.now), application_id: BOT, version: snowflake(c.state, c.now), default_member_permissions: body.default_member_permissions ?? null,
      type, name, name_localizations: body.name_localizations ?? null, description: type === 1 ? description : "", description_localizations: body.description_localizations ?? null,
      ...(guild ? { guild_id: guild } : {}), nsfw: body.nsfw === true, integration_types: body.integration_types ?? [0], contexts: body.contexts ?? null,
      ...(Array.isArray(body.options) ? { options: body.options } : {}),
    };
  }

  function commandRoutes(c: Call, method: string, app: string, guild: string | undefined, id: string | undefined): Reply {
    const list = commandsAt(c, app, guild);
    const others = c.state.commands.filter((cmd) => cmd.guild_id !== guild);
    if (id !== undefined) {
      const found = list.find((cmd) => cmd.id === id);
      if (!found) throw unknown.command();
      if (method === "DELETE") {
        c.state.commands = c.state.commands.filter((cmd) => cmd !== found);
        return done;
      }
      if (method === "PATCH") {
        const next = commandOf(c, { ...found, ...c.body }, undefined, guild, found);
        c.state.commands = c.state.commands.map((cmd) => (cmd === found ? next : cmd));
        return ok(next);
      }
      return ok(found);
    }
    if (method === "GET") return ok(list);
    if (method === "PUT") {
      if (!Array.isArray(c.req.body)) throw invalidForm([], "BASE_TYPE_ARRAY", "Must be an array.");
      const next = c.req.body.map((raw, i) => commandOf(c, raw, i, guild, list.find((cmd) => cmd.name === asRecord(raw)?.name && (cmd.type ?? 1) === (asNumber(asRecord(raw)?.type) ?? 1))));
      c.state.commands = [...others, ...next];
      return ok(next);
    }
    const prior = list.find((cmd) => cmd.name === c.body.name && cmd.type === (asNumber(c.body.type) ?? 1));
    const next = commandOf(c, c.body, undefined, guild, prior);
    c.state.commands = [...c.state.commands.filter((cmd) => cmd !== prior), next];
    return ok(next, prior ? 200 : 201);
  }

  const interactionOf = (c: Call, id: string, token: string) => {
    const found = c.state.interactions[id];
    if (!found || found.token !== token || c.now - found.created > 3000) throw unknown.interaction();
    return found;
  };
  const webhookOf = (c: Call, app: string, token: string) => {
    const found = Object.values(c.state.interactions).find((i) => i.token === token);
    if (app !== BOT || !found || found.response === undefined) throw unknown.webhook();
    if (c.now - found.created > 15 * 60_000) throw refuse(401, "Invalid Webhook Token", 50027);
    return found;
  };

  function respond(c: Call, interaction: Interaction, body: Json): Reply {
    if (interaction.response !== undefined) throw refuse(400, "Interaction has already been acknowledged.", 40060);
    const type = asNumber(body.type) ?? 0;
    const allowed = interaction.type === 2 ? [4, 5, 9] : interaction.type === 3 ? [4, 5, 6, 7, 9] : [4, 5, 6, 7];
    if (!allowed.includes(type)) throw invalidForm(["type"], "BASE_TYPE_CHOICES", `Value must be one of {${allowed.join(", ")}}.`);
    const data = asRecord(body.data) ?? {};
    const source = interaction.message_id ? findMessage(c.state, interaction.channel_id, interaction.message_id) : undefined;
    let resource: Json = { type };
    if (type === 9) {
      if (typeof data.custom_id !== "string" || typeof data.title !== "string" || !Array.isArray(data.components)) throw invalidForm(["data", "custom_id"], "BASE_TYPE_REQUIRED", "This field is required");
    } else if (type === 4 || type === 5) {
      const draft = type === 5 ? { content: "", embeds: [], components: [], attachments: [], flags: LOADING | ((asNumber(data.flags) ?? 0) & EPHEMERAL) } : draftOf(data, [], EPHEMERAL | 4 | 4096 | COMPONENTS_V2, undefined);
      if (type === 4 && empty(draft) && !draft.components.length) throw refuse(400, "Cannot send an empty message", 50006);
      const user = c.state.users[interaction.user_id] as User;
      const msg = message(c.state.users[BOT] as User, interaction.channel_id, snowflake(c.state, c.now), draft.content, interaction.type === 2 ? 20 : 0, {
        ...draft, webhook_id: BOT, application_id: BOT,
        interaction_metadata: { id: interaction.id, type: interaction.type, user, authorizing_integration_owners: interaction.guild_id ? { "0": interaction.guild_id } : { "1": user.id }, ...(interaction.type === 2 ? { name: interaction.data.name, command_type: 1 } : { interacted_message_id: interaction.message_id }) },
      });
      interaction.original = store(c, msg).id;
      resource = { type, message: view(c.state, msg) };
    } else {
      if (!source) throw unknown.message();
      if (type === 7) update(c, source, draftOf(data, [], 4 | COMPONENTS_V2, { content: source.content, embeds: source.embeds as Json[], components: source.components as Json[], flags: source.flags, attachments: source.attachments as Json[] }));
      interaction.original = source.id;
      resource = type === 7 ? { type, message: view(c.state, source) } : { type };
    }
    interaction.response = type;
    const original = interaction.original ? findMessage(c.state, interaction.channel_id, interaction.original) : undefined;
    if (c.req.query.with_response !== "true") return done;
    return ok({
      interaction: { id: interaction.id, type: interaction.type, ...(original ? { response_message_id: original.id, response_message_loading: Boolean(original.flags & LOADING), response_message_ephemeral: Boolean(original.flags & EPHEMERAL) } : {}) },
      resource,
    });
  }

  function webhookMessage(c: Call, interaction: Interaction, id: string) {
    const target = id === "@original" ? interaction.original : id;
    const msg = target ? findMessage(c.state, interaction.channel_id, target) : undefined;
    if (!msg || asRecord(msg.interaction_metadata)?.id !== interaction.id && target !== interaction.original) throw unknown.message();
    return msg;
  }

  function followUp(c: Call, interaction: Interaction): Reply {
    const original = interaction.original ? findMessage(c.state, interaction.channel_id, interaction.original) : undefined;
    const draft = draftOf(c.body, attachmentsOf(c, interaction.channel_id), EPHEMERAL | 4 | 4096 | COMPONENTS_V2, undefined);
    if (empty(draft) && !draft.components.length) throw refuse(400, "Cannot send an empty message", 50006);
    if (original && original.flags & LOADING) {
      return ok(view(c.state, update(c, original, { ...draft, flags: original.flags & EPHEMERAL })));
    }
    const user = c.state.users[interaction.user_id] as User;
    const msg = message(c.state.users[BOT] as User, interaction.channel_id, snowflake(c.state, c.now), draft.content, 0, {
      ...draft, webhook_id: BOT, application_id: BOT,
      interaction_metadata: { id: interaction.id, type: interaction.type, user, authorizing_integration_owners: interaction.guild_id ? { "0": interaction.guild_id } : { "1": user.id } },
    });
    return ok(view(c.state, store(c, msg)));
  }

  async function verifyEndpoint(url: unknown) {
    const reject = invalidForm(["interactions_endpoint_url"], "APPLICATION_INTERACTIONS_ENDPOINT_URL_INVALID", "The specified interactions endpoint url could not be verified.");
    if (typeof url !== "string") throw reject;
    const ping = JSON.stringify({ application_id: BOT, id: String(BigInt(BOT) + 7n), token: randomBytes(24).toString("base64url"), type: 1, user: null, version: 1 });
    const stamp = String(Math.floor(Date.now() / 1000));
    const good = await deliverLoopback(url, ping, signed(stamp, ping));
    if (good.status !== 200 || asRecord(parseJson(good.text))?.type !== 1) throw reject;
    const forged = await deliverLoopback(url, ping, { "x-signature-ed25519": "0".repeat(128), "x-signature-timestamp": stamp });
    if (forged.status !== 401) throw reject;
  }

  const signed = (stamp: string, body: string) => ({ "x-signature-ed25519": sign(null, Buffer.from(stamp + body), signingKey).toString("hex"), "x-signature-timestamp": stamp });

  function bucket(c: Call, key: string, res: ServerResponse): boolean {
    const hash = createHash("sha256").update(key.replace(/\d{17,20}/g, ":id")).digest("hex").slice(0, 32);
    const entry = c.state.buckets[key];
    const current = entry && c.now - entry.start < RATE.windowMs ? entry : { start: c.now, used: 0 };
    c.state.buckets[key] = current;
    current.used += 1;
    const resetAfter = (current.start + RATE.windowMs - c.now) / 1000;
    const headers = {
      "x-ratelimit-limit": String(RATE.limit), "x-ratelimit-remaining": String(Math.max(0, RATE.limit - current.used)),
      "x-ratelimit-reset": ((current.start + RATE.windowMs) / 1000).toFixed(3), "x-ratelimit-reset-after": resetAfter.toFixed(3), "x-ratelimit-bucket": hash,
    };
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    if (current.used <= RATE.limit) return false;
    res.setHeader("x-ratelimit-scope", "user");
    sendJson(res, 429, { message: "You are being rate limited.", retry_after: Number(resetAfter.toFixed(3)), global: false, code: 0 }, { "retry-after": String(Math.ceil(resetAfter)) });
    return true;
  }

  const routes: readonly (readonly [RegExp, Readonly<Record<string, (c: Call, ...p: string[]) => Reply | Promise<Reply>>>])[] = [
    [/^\/gateway$/, { GET: (c) => ok({ url: gatewayUrl(c) }) }],
    [/^\/gateway\/bot$/, { GET: (c) => ok({ url: gatewayUrl(c), shards: 1, session_start_limit: { total: 1000, remaining: 999, reset_after: 86_400_000, max_concurrency: 1 } }) }],
    [/^\/users\/@me$/, { GET: (c) => ok({ ...c.state.users[BOT], flags: 0, banner: null, accent_color: null, mfa_enabled: true, locale: "en-US", premium_type: 0, email: null, verified: true, bio: "" }) }],
    [/^\/users\/@me\/guilds$/, { GET: (c) => ok(Object.values(c.state.guilds).map((g) => ({ id: g.id, name: g.name, icon: null, banner: null, owner: false, permissions: "2248473465835073", features: [] }))) }],
    [/^\/users\/@me\/channels$/, { POST: (c) => {
      const id = asString(c.body.recipient_id);
      const user = id ? c.state.users[id] : undefined;
      if (!user || user.id === BOT) throw refuse(400, "Invalid Recipient(s)", 50033);
      const existing = Object.values(c.state.channels).find((ch) => ch.type === 1 && ch.recipients?.[0]?.id === user.id);
      const channel = existing ?? { id: snowflake(c.state, c.now), type: 1, flags: 0, last_message_id: null, recipients: [user] };
      c.state.channels[channel.id] = channel;
      return ok(channel);
    } }],
    [/^\/users\/(\d{17,20})$/, { GET: (c, id) => ok(found(c.state.users[id], unknown.user)) }],
    [/^\/guilds\/(\d{17,20})$/, { GET: (c, id) => {
      const guild = c.state.guilds[id];
      if (!guild) throw unknown.guild();
      const count = (c.state.members[id] ?? []).length;
      return ok(c.req.query.with_counts === "true" ? { ...guild, approximate_member_count: count, approximate_presence_count: 0 } : guild);
    } }],
    [/^\/guilds\/(\d{17,20})\/channels$/, { GET: (c, id) => {
      if (!c.state.guilds[id]) throw unknown.guild();
      return ok(Object.values(c.state.channels).filter((ch) => ch.guild_id === id));
    } }],
    [/^\/guilds\/(\d{17,20})\/members$/, { GET: (c, id) => {
      if (!c.state.guilds[id]) throw unknown.guild();
      const limit = Number(c.req.query.limit ?? 1);
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw invalidForm(["limit"], "NUMBER_TYPE_MAX", "int value should be less than or equal to 1000.");
      const after = BigInt(c.req.query.after ?? 0);
      return ok((c.state.members[id] ?? []).filter((u) => BigInt(u) > after).sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1)).slice(0, limit).map((u) => memberOf(c.state, id, u, c.now)));
    } }],
    [/^\/guilds\/(\d{17,20})\/members\/(\d{17,20})$/, { GET: (c, id, user) => {
      if (!c.state.guilds[id]) throw unknown.guild();
      return ok(found(memberOf(c.state, id, user, c.now), unknown.member));
    } }],
    [/^\/channels\/(\d{17,20})$/, { GET: (c, id) => ok(channelOf(c, id)) }],
    [/^\/channels\/(\d{17,20})\/typing$/, { POST: (c, id) => (channelOf(c, id), done) }],
    [/^\/channels\/(\d{17,20})\/messages$/, {
      GET: (c, id) => {
        channelOf(c, id);
        const limit = Number(c.req.query.limit ?? 50);
        if (!Number.isInteger(limit) || limit < 1) throw invalidForm(["limit"], "NUMBER_TYPE_MIN", "int value should be greater than or equal to 1.");
        if (limit > 100) throw invalidForm(["limit"], "NUMBER_TYPE_MAX", "int value should be less than or equal to 100.");
        const newest = (a: Message, b: Message) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1);
        const all = [...(c.state.messages[id] ?? [])].sort(newest);
        const { before, after, around } = c.req.query;
        const distance = (m: Message) => (BigInt(m.id) > BigInt(around ?? 0) ? BigInt(m.id) - BigInt(around ?? 0) : BigInt(around ?? 0) - BigInt(m.id));
        const pick = around ? [...all].sort((a, b) => (distance(a) < distance(b) ? -1 : 1)).slice(0, limit).sort(newest)
          : after ? all.filter((m) => BigInt(m.id) > BigInt(after)).slice(-limit)
          : all.filter((m) => !before || BigInt(m.id) < BigInt(before)).slice(0, limit);
        return ok(pick.map((m) => view(c.state, m)));
      },
      POST: (c, id) => postMessage(c, id),
    }],
    [/^\/channels\/(\d{17,20})\/messages\/(\d{17,20})$/, {
      GET: (c, ch, id) => ok(view(c.state, messageOf(c, ch, id))),
      PATCH: (c, ch, id) => editMessage(c, messageOf(c, ch, id)),
      DELETE: (c, ch, id) => {
        const msg = messageOf(c, ch, id);
        if (msg.author.id !== BOT && !c.state.channels[ch]?.guild_id) throw refuse(403, "Cannot execute action on a DM channel", 50003);
        remove(c, msg);
        return done;
      },
    }],
    [/^\/channels\/(\d{17,20})\/messages\/(\d{17,20})\/reactions$/, { DELETE: (c, ch, id) => {
      const msg = messageOf(c, ch, id);
      delete c.state.reactions[msg.id];
      const guild = c.state.channels[ch]?.guild_id;
      dispatch(c.namespace, c.state, "MESSAGE_REACTION_REMOVE_ALL", { channel_id: ch, message_id: id, ...(guild ? { guild_id: guild } : {}) }, scope(c, ch, INTENT.guildReactions, INTENT.dmReactions));
      return done;
    } }],
    [/^\/channels\/(\d{17,20})\/messages\/(\d{17,20})\/reactions\/([^/]+)$/, {
      GET: (c, ch, id, raw) => {
        const msg = messageOf(c, ch, id);
        const emoji = emojiOf(c.state, raw, c.state.channels[ch]?.guild_id);
        const limit = Math.min(100, Math.max(1, Number(c.req.query.limit ?? 25)));
        const after = BigInt(c.req.query.after ?? 0);
        const users = c.state.reactions[msg.id]?.[String(emoji.id ?? emoji.name)]?.users ?? [];
        return ok(users.filter((u) => BigInt(u) > after).sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1)).slice(0, limit).map((u) => c.state.users[u]));
      },
      DELETE: (c, ch, id, raw) => {
        const msg = messageOf(c, ch, id);
        const guild = c.state.channels[ch]?.guild_id;
        const emoji = emojiOf(c.state, raw, guild);
        delete c.state.reactions[msg.id]?.[String(emoji.id ?? emoji.name)];
        dispatch(c.namespace, c.state, "MESSAGE_REACTION_REMOVE_EMOJI", { channel_id: ch, message_id: id, emoji, ...(guild ? { guild_id: guild } : {}) }, scope(c, ch, INTENT.guildReactions, INTENT.dmReactions));
        return done;
      },
    }],
    [/^\/channels\/(\d{17,20})\/messages\/(\d{17,20})\/reactions\/([^/]+)\/(@me|\d{17,20})$/, {
      PUT: (c, ch, id, raw, who) => {
        if (who !== "@me") throw refuse(405, "405: Method Not Allowed", 0);
        return react(c, ch, id, raw, BOT, true);
      },
      DELETE: (c, ch, id, raw, who) => react(c, ch, id, raw, who === "@me" ? BOT : who, false),
    }],
    [/^\/applications\/@me$/, {
      GET: (c) => ok(c.state.application),
      PATCH: async (c) => {
        if ("interactions_endpoint_url" in c.body && c.body.interactions_endpoint_url !== null) await verifyEndpoint(c.body.interactions_endpoint_url);
        for (const key of ["description", "interactions_endpoint_url", "tags", "flags"]) if (key in c.body) c.state.application[key] = c.body[key];
        return ok(c.state.application);
      },
    }],
    [/^\/applications\/(\d{17,20})\/commands$/, Object.fromEntries(["GET", "PUT", "POST"].map((m) => [m, (c: Call, app: string) => commandRoutes(c, m, app, undefined, undefined)]))],
    [/^\/applications\/(\d{17,20})\/commands\/(\d{17,20})$/, Object.fromEntries(["GET", "PATCH", "DELETE"].map((m) => [m, (c: Call, app: string, id: string) => commandRoutes(c, m, app, undefined, id)]))],
    [/^\/applications\/(\d{17,20})\/guilds\/(\d{17,20})\/commands$/, Object.fromEntries(["GET", "PUT", "POST"].map((m) => [m, (c: Call, app: string, guild: string) => commandRoutes(c, m, app, guild, undefined)]))],
    [/^\/applications\/(\d{17,20})\/guilds\/(\d{17,20})\/commands\/(\d{17,20})$/, Object.fromEntries(["GET", "PATCH", "DELETE"].map((m) => [m, (c: Call, app: string, guild: string, id: string) => commandRoutes(c, m, app, guild, id)]))],
    [/^\/interactions\/(\d{17,20})\/([\w.-]+)\/callback$/, { POST: (c, id, token) => respond(c, interactionOf(c, id, token), c.body) }],
    [/^\/webhooks\/(\d{17,20})\/([\w.-]+)$/, { POST: (c, app, token) => followUp(c, webhookOf(c, app, token)) }],
    [/^\/webhooks\/(\d{17,20})\/([\w.-]+)\/messages\/(@original|\d{17,20})$/, {
      GET: (c, app, token, id) => ok(view(c.state, webhookMessage(c, webhookOf(c, app, token), id))),
      PATCH: (c, app, token, id) => {
        const msg = webhookMessage(c, webhookOf(c, app, token), id);
        const draft = draftOf(c.body, attachmentsOf(c, msg.channel_id), 4 | COMPONENTS_V2, { content: msg.content, embeds: msg.embeds as Json[], components: msg.components as Json[], flags: msg.flags & ~LOADING, attachments: msg.attachments as Json[] });
        return ok(view(c.state, update(c, msg, draft)));
      },
      DELETE: (c, app, token, id) => {
        remove(c, webhookMessage(c, webhookOf(c, app, token), id));
        return done;
      },
    }],
  ];

  const gatewayUrl = (c: Call) => c.origin.replace(/^http/, "ws") + (c.req.explicitNamespace ? `/run/${c.req.explicitNamespace}` : "");

  async function control(req: ParsedRequest, res: ServerResponse, namespace: string, state: DiscordEmulatorState): Promise<boolean> {
    if (handleClockControl(req, res, state)) return true;
    if (req.method !== "POST" || !["/__control/message", "/__control/interaction"].includes(req.pathname)) return false;
    const body = asRecord(req.body) ?? {};
    const now = Date.now() + state.clockOffsetMs;
    const c: Call = { req, state, now, origin: "", namespace, body, files: [] };
    const humans = Object.values(state.users).filter((u) => !u.bot);
    const author = state.users[asString(body.author_id) ?? asString(body.user_id) ?? humans[0]?.id ?? ""];
    if (!author || author.bot) return (sendJson(res, 400, { ok: false, error: "author_id must name a seeded non-bot user" }), true);
    let channelId = asString(body.channel_id);
    if (!channelId || body.dm === true) {
      const dm = Object.values(state.channels).find((ch) => ch.type === 1 && ch.recipients?.[0]?.id === author.id)
        ?? { id: snowflake(state, now), type: 1, flags: 0, last_message_id: null, recipients: [author] };
      state.channels[dm.id] = dm;
      channelId = dm.id;
    }
    const channel = state.channels[channelId];
    if (!channel || channel.type === 4 || (channel.guild_id && !(state.members[channel.guild_id] ?? []).includes(author.id))) return (sendJson(res, 400, { ok: false, error: "unknown_channel" }), true);
    if (req.pathname === "/__control/message") {
      try {
        const draft = draftOf(body, [], 0, undefined);
        if (empty(draft)) return (sendJson(res, 400, { ok: false, error: "content or embeds required" }), true);
        const msg = store(c, message(author, channelId, snowflake(state, now), draft.content, 0, { ...draft }));
        sendJson(res, 200, { ok: true, message: messageEvent(c, msg) });
      } catch (cause) {
        if (!(cause instanceof Refusal)) throw cause;
        sendJson(res, 400, { ok: false, error: cause.body });
      }
      return true;
    }
    const type = asNumber(body.type) ?? 2;
    const data = asRecord(body.data) ?? {};
    let payloadData: Json = data;
    let source: Message | undefined;
    if (type === 2) {
      const command = state.commands.find((cmd) => cmd.name === data.name && (!cmd.guild_id || cmd.guild_id === channel.guild_id));
      if (!command) return (sendJson(res, 400, { ok: false, error: "unknown_command" }), true);
      payloadData = { id: command.id, name: command.name, type: command.type, ...(Array.isArray(data.options) ? { options: data.options } : {}), ...(command.guild_id ? { guild_id: command.guild_id } : {}) };
    } else if (type === 3 || type === 5) {
      source = asString(body.message_id) ? findMessage(state, channelId, String(body.message_id)) : undefined;
      const ids = JSON.stringify(source?.components ?? []);
      if (type === 3 && (!source || source.author.id !== BOT || !ids.includes(JSON.stringify(data.custom_id ?? null)))) return (sendJson(res, 400, { ok: false, error: "unknown_component" }), true);
      if (typeof data.custom_id !== "string") return (sendJson(res, 400, { ok: false, error: "custom_id required" }), true);
    } else return (sendJson(res, 400, { ok: false, error: "type must be 2, 3 or 5" }), true);
    const interaction: Interaction = {
      id: snowflake(state, now), token: `aW50ZXJhY3Rpb246${randomBytes(48).toString("base64url")}`, type, channel_id: channelId, user_id: author.id, data: payloadData, created: now,
      ...(channel.guild_id ? { guild_id: channel.guild_id } : {}), ...(source ? { message_id: source.id } : {}),
    };
    state.interactions[interaction.id] = interaction;
    const { guild_id: _, ...channelView } = channel;
    const payload = {
      app_permissions: "2248473465835073", application_id: BOT, attachment_size_limit: 10485760, authorizing_integration_owners: channel.guild_id ? { "0": channel.guild_id } : { "1": author.id },
      channel: channelView, channel_id: channelId, context: channel.guild_id ? 0 : 1, data: payloadData, entitlements: [], id: interaction.id, locale: "en-US", token: interaction.token, type, version: 1,
      ...(channel.guild_id ? { guild: { id: channel.guild_id, locale: "en-US", features: [] }, guild_id: channel.guild_id, guild_locale: "en-US", member: { ...memberOf(state, channel.guild_id, author.id, now), permissions: "2248473465835073" } } : { user: author }),
      ...(source ? { message: view(state, source) } : {}),
    };
    const url = asString(state.application.interactions_endpoint_url);
    let delivery: Json = { transport: "gateway", sessions: [...(hub.get(namespace) ?? [])].filter((conn) => conn.session).length };
    if (url) {
      const text = JSON.stringify(payload);
      const sent = await deliverLoopback(url, text, signed(String(Math.floor(now / 1000)), text));
      delivery = { transport: "http", status: sent.status, ...(sent.error ? { error: sent.error } : {}) };
      const reply = sent.status === 200 ? asRecord(parseJson(sent.text)) : undefined;
      if (reply) {
        try {
          respond({ ...c, req: { ...req, query: {} } }, interaction, reply);
          delivery.responded = reply.type;
        } catch (cause) {
          if (!(cause instanceof Refusal)) throw cause;
          delivery.error = cause.body;
        }
      }
    } else dispatch(namespace, state, "INTERACTION_CREATE", payload);
    state.deliveries = [...state.deliveries.slice(-49), { interaction: interaction.id, ...delivery }];
    sendJson(res, 200, { ok: true, interaction: payload, delivery });
    return true;
  }

  const server = await createFixtureServer<DiscordEmulatorState>({
    options,
    createInitial: seed,
    serializeState: (state) => ({
      ...state, files: Object.keys(state.files), sessions: Object.fromEntries(Object.entries(state.sessions).map(([id, s]) => [id, { seq: s.seq, intents: s.intents }])),
      interactions: Object.fromEntries(Object.entries(state.interactions).map(([id, { token: _, ...rest }]) => [id, rest])),
    }),
    onReset: (params, ctx) => {
      for (const [ns, conns] of hub) {
        if (params.all !== true && params.all !== "true" && ns !== ctx.namespace) continue;
        for (const conn of conns) conn.ws.close(4000, "Unknown error");
        hub.delete(ns);
      }
    },
    onControl: (req, res, ctx) => control(req, res, ctx.namespace, ctx.getState()),
    onRequest: async (req, res, ctx) => {
      if (!isLoopbackAuthority(req.headers.host, res.socket?.localPort)) return sendJson(res, 403, { message: "403: Forbidden", code: 0 });
      const state = ctx.getState();
      const origin = `http://${req.headers.host ?? ""}`;
      const asset = /^\/attachments\/\d{17,20}\/(\d{17,20})\/[^/]+$/.exec(req.pathname);
      if (asset && req.method === "GET") {
        const file = state.files[asset[1] ?? ""];
        return file ? sendBytes(res, 200, Buffer.from(file.data, "base64"), file.contentType) : sendJson(res, 404, { message: "404: Not Found", code: 0 });
      }
      const versioned = /^\/api\/v(9|10)(\/.*)$/.exec(req.pathname);
      const path = versioned?.[2] ?? "";
      const found = routes.map(([pattern, methods]) => [pattern.exec(path), methods] as const).find(([m]) => m);
      if (!versioned || !found?.[0]) return sendJson(res, 404, { message: "404: Not Found", code: 0 });
      const [params, methods] = found;
      const handler = methods[req.method];
      if (!handler) return sendJson(res, 405, { message: "405: Method Not Allowed", code: 0 });
      const open = /^\/(?:interactions|webhooks)\/|^\/gateway$/.test(path);
      if (!open && !isMarker("discord", req.method, req.pathname, "authorization", req.headers.authorization)) return sendJson(res, 401, { message: "401: Unauthorized", code: 0 });
      const form = await readMultipart(req);
      const payload = form ? form.get("payload_json") : undefined;
      let body: Json = asRecord(req.body) ?? {};
      if (typeof payload === "string") body = asRecord(parseJson(payload)) ?? {};
      if (!form && req.rawBody.trim() && req.body === req.rawBody) return sendJson(res, 400, { message: "The request body contains invalid JSON.", code: 50109 });
      const files = [...(form?.entries() ?? [])].flatMap(([key, value]) => {
        const index = /^files\[(\d+)\]$/.exec(key)?.[1];
        return index !== undefined && value instanceof File ? [[Number(index), value] as [number, File]] : [];
      });
      const c: Call = { req, state, now: Date.now() + state.clockOffsetMs, origin, namespace: ctx.namespace, body, files };
      if (bucket(c, `${req.method} ${path.replace(/^(\/(?:interactions|webhooks)\/\d+)\/[^/]+/, "$1/:token").replace(/(\/\d{17,20}\/[^/]+)\/\d{17,20}/, "$1/:id").replace(/\/reactions\/.*$/, "/reactions")}`, res)) return;
      try {
        const reply = await handler(c, ...params.slice(1));
        if (reply.status === 204) {
          res.writeHead(204, { "access-control-allow-origin": "*" });
          res.end();
          return;
        }
        sendJson(res, reply.status, reply.body);
      } catch (cause) {
        if (!(cause instanceof Refusal)) throw cause;
        sendJson(res, cause.status, cause.body);
      }
    },
    onUpgrade: (req, socket, head, ctx) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const run = /^\/run\/([\w-]{1,64})\/?$/.exec(url.pathname)?.[1];
      const local = req.socket.localPort;
      if ((url.pathname !== "/" && !run) || !isLoopbackAuthority(req.headers.host, local)) return void socket.destroy();
      const namespace = run ?? ctx.namespace;
      const state = () => ctx.getState(namespace);
      const conn: Conn = { ws: undefined as unknown as EmulatorWebSocket, intents: 0 };
      const send = (payload: Json) => conn.ws.sendText(JSON.stringify(payload));
      const version = url.searchParams.get("v");
      conn.ws = acceptWebSocket(req, socket, {
        head,
        onClose: () => hub.get(namespace)?.delete(conn),
        onText: (text, ws) => {
          const frame = asRecord(parseJson(text));
          if (!frame) return ws.close(4002, "Error while decoding payload.");
          const d = asRecord(frame.d) ?? {};
          const s = state();
          if (frame.op === 1) return send({ op: 11 });
          if (frame.op === 2 || frame.op === 6) {
            if (conn.session) return ws.close(4005, "Already authenticated.");
            if (!isMarker("discord", "GET", "/api/v10/gateway/bot", "authorization", `Bot ${String(d.token ?? "").replace(/^Bot\s+/i, "")}`)) return ws.close(4004, "Authentication failed.");
            if (frame.op === 6) {
              const session = s.sessions[String(d.session_id)];
              const seq = asNumber(d.seq) ?? -1;
              if (!session) return send({ op: 9, d: false });
              if (seq > session.seq) return ws.close(4007, "Invalid seq.");
              conn.session = String(d.session_id);
              conn.intents = session.intents;
              (hub.get(namespace) ?? hub.set(namespace, new Set()).get(namespace))?.add(conn);
              for (const event of session.events.filter((e) => Number(e.s) > seq)) ws.sendText(JSON.stringify(event));
              return dispatch(namespace, s, "RESUMED", {}, 0, conn);
            }
            const intents = d.intents;
            if (typeof intents !== "number" || !Number.isInteger(intents) || intents < 0 || intents >= 1 << 26) return ws.close(4013, "Invalid intent(s).");
            const shard = Array.isArray(d.shard) ? d.shard.map(Number) : [0, 1];
            if ((shard[0] ?? 0) >= (shard[1] ?? 1)) return ws.close(4010, "Invalid shard.");
            const id = randomBytes(16).toString("hex");
            s.sessions = Object.fromEntries([...Object.entries(s.sessions).slice(-19), [id, { seq: 0, intents, events: [] }]]);
            conn.session = id;
            conn.intents = intents;
            (hub.get(namespace) ?? hub.set(namespace, new Set()).get(namespace))?.add(conn);
            const now = Date.now() + s.clockOffsetMs;
            const resume = `ws://127.0.0.1:${String(local)}${run ? `/run/${run}` : ""}`;
            dispatch(namespace, s, "READY", {
              v: 10, user: { ...s.users[BOT], flags: 0, mfa_enabled: true, verified: true, email: null }, guilds: Object.keys(s.guilds).map((g) => ({ id: g, unavailable: true })),
              session_id: id, session_type: "normal", resume_gateway_url: resume, shard, application: { id: BOT, flags: 0 }, private_channels: [], relationships: [], presences: [],
              guild_join_requests: [], geo_ordered_rtc_regions: [], user_settings: {}, _trace: ["[\"sim-gateway\"]"],
            }, 0, conn);
            if (intents & INTENT.guilds) for (const guild of Object.keys(s.guilds)) dispatch(namespace, s, "GUILD_CREATE", guildCreate(s, guild, now), 0, conn);
            return;
          }
          if (!conn.session) return ws.close(4003, "Not authenticated.");
          if (frame.op === 8) {
            const guild = String(d.guild_id);
            const query = String(d.query ?? "").toLowerCase();
            const ids = Array.isArray(d.user_ids) ? d.user_ids.map(String) : undefined;
            const members = (s.members[guild] ?? []).filter((u) => (ids ? ids.includes(u) : (s.users[u]?.username ?? "").startsWith(query)))
              .slice(0, asNumber(d.limit) || 1000).map((u) => memberOf(s, guild, u, Date.now() + s.clockOffsetMs));
            return dispatch(namespace, s, "GUILD_MEMBERS_CHUNK", { guild_id: guild, members, chunk_index: 0, chunk_count: 1, ...(d.nonce !== undefined ? { nonce: d.nonce } : {}) }, 0, conn);
          }
          if (frame.op === 3 || frame.op === 4) return;
          ws.close(4001, "Unknown opcode.");
        },
      });
      if (version !== null && !["9", "10"].includes(version)) return conn.ws.close(4012, "Invalid API version.");
      if ((url.searchParams.get("encoding") ?? "json") !== "json") return conn.ws.close(4002, "Error while decoding payload.");
      send({ op: 10, d: { heartbeat_interval: 41250, _trace: ["[\"sim-gateway\"]"] }, s: null, t: null });
    },
  });
  redactRequestPaths(server, (path) => path.replace(/^(\/api\/v\d+\/(?:interactions\/\d+|webhooks\/\d+))\/[^/]+/, "$1/:token"));
  return server;
}
