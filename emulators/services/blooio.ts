import { createHmac } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asNumber, asRecord, asString, paginateSlice, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { idempotencyFingerprint, readIdempotencyKey } from "./shared.ts";
import { deliver, foreignHost, logged, loopbackUrl, stableHex, type Delivery } from "./webhooks.ts";

interface Chat {
  readonly id: string;
  readonly identifier: string;
  readonly contactId: string;
  readonly created: number;
  lastMessageAt: number;
}

interface Message {
  readonly id: string;
  readonly chatId: string;
  readonly direction: "inbound" | "outbound";
  readonly text: string | null;
  readonly attachments: readonly string[];
  readonly to: string;
  readonly from: string;
  status: string;
  protocol: string;
  error: { code: string; message: string } | null;
  readonly created: number;
  updated: number;
}

interface Webhook {
  readonly id: string;
  readonly url: string;
  readonly version: string;
  readonly created: number;
}

export interface BlooioEmulatorState {
  seq: number;
  chats: Chat[];
  messages: Message[];
  webhooks: Webhook[];
  idempotency: Record<string, { readonly fingerprint: string; readonly messageId: string }>;
  deliveries: Delivery[];
}

type Effect = () => Promise<void>;

export const blooioSigningSecret = "sim-blooio-webhook-secret";
const CHANNEL = { id: "ch_" + stableHex("blooio:channel", 20), address: "+12065550142" };
const ORGANIZATION = "org_" + stableHex("blooio:organization", 20);
const VERSIONS = ["2026-10-01", "2026-09-01"];
const handle = /^(?:\+[1-9]\d{6,14}|[^@\s]+@[^@\s]+\.[^@\s]+)$/;
const next: Readonly<Record<string, string>> = { queued: "sent", sent: "delivered" };
const protocolFor = (to: string) => (to.includes("@") || Number(to.at(-1)) % 2 === 0 ? "imessage" : "sms");

const problem = (res: ServerResponse, status: number, code: string, message: string, details: Record<string, unknown> = {}) =>
  sendJson(res, status, { error: { code, message, details } });

function chatJson(c: Chat) {
  return {
    id: c.id, channel_id: CHANNEL.id, channel_type: "blooio", contact_id: c.contactId, identity_id: null, group_id: null,
    contact: { contact_id: c.contactId, identifier: c.identifier, name: null }, group: null, state: "open", capabilities: { amb_capability_list: [] },
    supported_interactive_kinds: [], window_expires_at: null, last_message_at: c.lastMessageAt, created_at: c.created,
  };
}

function messageJson(m: Message, dryRun = false) {
  return {
    id: m.id, chat_id: m.chatId, channel_id: CHANNEL.id, channel_type: "blooio", protocol: m.protocol, from: m.from, direction: m.direction,
    type: m.attachments.length ? "media" : "text", status: m.status, group_id: null, to: m.to, text: m.text, attachments: m.attachments,
    dry_run: dryRun, would_send: true, preview: null, downgraded_from: null, error: m.error ?? { code: null, message: null },
    fallback: { recommended: false, reason: null },
    routing: { mode: "automatic", channel_type: "blooio", number: CHANNEL.address, alias: null, priority_id: null, priority: null, source: "default", fallthrough: [], transition: null, opener: null },
    created_at: m.created, updated_at: m.updated,
  };
}

const statusJson = (m: Message) => ({ data: { id: m.id, status: m.status, protocol: m.protocol, error: m.error, created_at: m.created, updated_at: m.updated } });

function webhookJson(w: Webhook) {
  return {
    id: w.id, url: w.url, event_types: ["*"], status: "active", scope: "organization", api_key: null, integration_id: null,
    channel_id: null, channel_type: null, api_version: w.version, created_at: w.created,
  };
}

export async function createBlooioEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<BlooioEmulatorState>> {
  return createFixtureServer<BlooioEmulatorState>({
    options,
    createInitial: () => ({ seq: 0, chats: [], messages: [], webhooks: [], idempotency: {}, deliveries: [] }),
    onControl: async (req, res, ctx) => {
      if (req.method !== "POST" || !["/__control/advance", "/__control/inbound"].includes(req.pathname)) return false;
      if (foreignHost(req, res)) return true;
      const state = ctx.getState();
      const body = asRecord(req.body) ?? {};
      const run = runner(state, ctx.namespace);
      const reply = (status: number, payload: object) => {
        sendJson(res, status, payload);
        return true;
      };
      if (req.pathname === "/__control/inbound") {
        const from = asString(body.from);
        const text = asString(body.text) ?? null;
        if (!from || !handle.test(from) || text === null) return reply(400, { ok: false, error: "Send from (+E.164 or email) and text" });
        const message = run.message(from, "inbound", text, [], "received");
        message.protocol = "imessage";
        await settle(run.emit(message, "message.received"));
        return reply(200, { ok: true, message: messageJson(message), deliveries: run.made });
      }
      const message = state.messages.find((m) => m.id === asString(body.message_id));
      if (!message || message.direction !== "outbound") return reply(404, { ok: false, error: "Send message_id of an outbound message in this namespace" });
      const target = asString(body.status) ?? next[message.status];
      const order = ["queued", "sent", "delivered", "read"];
      const path = target === "failed" ? (["queued", "sent"].includes(message.status) ? ["failed"] : undefined)
        : target && order.indexOf(target) > order.indexOf(message.status) && order.includes(message.status) ? order.slice(order.indexOf(message.status) + 1, order.indexOf(target) + 1) : undefined;
      if (!path) return reply(409, { ok: false, error: `Message ${message.id} cannot move from ${message.status} to ${target ?? "a next status"}` });
      for (const status of path) await settle(run.status(message, status));
      return reply(200, { ok: true, message: messageJson(message), deliveries: run.made });
    },
    onRequest: async (req, res, ctx) => {
      if (foreignHost(req, res)) return;
      if (!isMarker("blooio", req.method, req.pathname, "authorization", req.headers.authorization)) {
        return sendJson(res, 401, { error: "Unauthorized", message: "Missing or invalid API key", status: 401 });
      }
      const state = ctx.getState();
      const run = runner(state, ctx.namespace);
      const body = asRecord(req.body) ?? {};
      if (["POST", "PATCH"].includes(req.method) && req.rawBody.trim() && !asRecord(req.body)) return problem(res, 400, "invalid_json", "Request body must be a JSON object");
      const list = <T>(items: readonly T[]) => {
        const limit = req.query.limit === undefined ? 50 : asNumber(req.query.limit);
        if (limit === undefined || !Number.isInteger(limit) || limit < 1 || limit > 200) return problem(res, 422, "invalid_parameter", "limit must be an integer between 1 and 200");
        const page = paginateSlice(items, req.query.cursor, limit);
        return sendJson(res, 200, { data: page.items, has_more: page.hasMore, next_cursor: page.hasMore ? page.nextCursor : null });
      };
      const send = (chat: Chat | undefined) => {
        const to = chat?.identifier ?? body.to;
        if (Array.isArray(to)) return problem(res, 422, "invalid_recipient", "The emulator sends to one recipient per request");
        if (typeof to !== "string" || !handle.test(to)) return problem(res, 422, "invalid_recipient", "to must be a phone number in E.164 format or an email address");
        if (body.from !== undefined && body.from !== CHANNEL.address && body.from !== CHANNEL.id) {
          return problem(res, 422, "no_reachable_channel", `No channel on this account matches from ${String(body.from)}`, { attempts: [] });
        }
        if (body.text !== undefined && typeof body.text !== "string") return problem(res, 422, "invalid_content", "text must be a string");
        const attachments = body.attachments ?? [];
        if (!Array.isArray(attachments) || !attachments.every((a) => typeof a === "string" && a.startsWith("https://"))) {
          return problem(res, 422, "invalid_content", "attachments must be an array of public https URLs");
        }
        const text = asString(body.text) ?? null;
        if (!text && attachments.length === 0) return problem(res, 422, "invalid_content", "text or attachments is required");
        const key = readIdempotencyKey(req);
        const fingerprint = idempotencyFingerprint(req.pathname, body);
        const prior = key === undefined ? undefined : state.idempotency[key];
        if (prior) {
          const original = state.messages.find((m) => m.id === prior.messageId);
          if (prior.fingerprint !== fingerprint) return problem(res, 409, "idempotency_key_reused", "Idempotency-Key was already used with a different request body");
          if (original) return sendJson(res, 201, messageJson(original));
        }
        if (body.dry_run === true) {
          return sendJson(res, 200, { ...messageJson({ id: "", chatId: chat?.id ?? "", direction: "outbound", text, attachments: attachments as string[], to, from: CHANNEL.address, status: "queued", protocol: "pending", error: null, created: Date.now(), updated: Date.now() }, true), id: null });
        }
        const message = run.message(to, "outbound", text, attachments as string[], "queued");
        if (key !== undefined) state.idempotency[key] = { fingerprint, messageId: message.id };
        return sendJson(res, 201, messageJson(message));
      };
      if (req.pathname === "/v4/messages" && req.method === "POST") return send(undefined);
      if (req.pathname === "/v4/chats" && req.method === "GET") {
        const chats = state.chats.filter((c) => (!req.query.contact_id || c.contactId === req.query.contact_id) &&
          (!req.query.channel_id || req.query.channel_id === CHANNEL.id) && (!req.query.state || req.query.state === "open") &&
          (!req.query.type || req.query.type === "blooio"));
        return list([...chats].sort((a, b) => b.lastMessageAt - a.lastMessageAt || state.chats.indexOf(b) - state.chats.indexOf(a)).map(chatJson));
      }
      const chatRoute = /^\/v4\/chats\/([^/]+)(?:\/messages(?:\/([^/]+)(\/status)?)?)?$/.exec(req.pathname);
      if (chatRoute) {
        const [, chatId, messageId, status] = chatRoute;
        const chat = state.chats.find((c) => c.id === chatId);
        if (!chat) return problem(res, 404, "not_found", "Chat not found");
        const tail = req.pathname.slice(`/v4/chats/${chat.id}`.length);
        if (tail === "") return req.method === "GET" ? sendJson(res, 200, { data: chatJson(chat) }) : problem(res, 404, "not_found", "Route not found");
        if (tail === "/messages") {
          if (req.method === "POST") return send(chat);
          return req.method === "GET" ? list(state.messages.filter((m) => m.chatId === chat.id).reverse().map((m) => messageJson(m))) : problem(res, 404, "not_found", "Route not found");
        }
        const message = state.messages.find((m) => m.id === messageId && m.chatId === chat.id);
        if (!message || req.method !== "GET") return problem(res, 404, "not_found", "Message not found");
        if (!status) return sendJson(res, 200, { data: messageJson(message) });
        const step = message.direction === "outbound" ? next[message.status] : undefined;
        const effects = step ? run.status(message, step) : [];
        sendJson(res, 200, statusJson(message));
        return settle(effects);
      }
      if (req.pathname === "/v4/webhooks" && req.method === "GET") return list(state.webhooks.map(webhookJson));
      if (req.pathname === "/v4/webhooks" && req.method === "POST") {
        const url = loopbackUrl(body.url);
        if (!url) return problem(res, 422, "invalid_url", "url must be a loopback http(s) URL in the emulator");
        const events = body.event_types;
        if (events !== undefined && !(Array.isArray(events) && events.length === 1 && events[0] === "*")) {
          return problem(res, 422, "event_types_retired", "Event filtering is retired: omit event_types or send [\"*\"]");
        }
        const version = asString(body.api_version) ?? VERSIONS[0] ?? "";
        if (!VERSIONS.includes(version)) return problem(res, 422, "invalid_api_version", `Unsupported api_version ${version}`, { supported_versions: VERSIONS });
        state.seq += 1;
        const webhook: Webhook = { id: "wh_" + stableHex(`${ctx.namespace}:wh:${String(state.seq)}`, 20), url, version, created: Date.now() };
        state.webhooks.push(webhook);
        return sendJson(res, 201, { data: { ...webhookJson(webhook), signing_secret: blooioSigningSecret } });
      }
      const hook = /^\/v4\/webhooks\/([^/]+)$/.exec(req.pathname);
      const webhook = state.webhooks.find((w) => w.id === hook?.[1]);
      if (hook && webhook && req.method === "GET") return sendJson(res, 200, { data: webhookJson(webhook) });
      if (hook && webhook && req.method === "DELETE") {
        state.webhooks = state.webhooks.filter((w) => w !== webhook);
        res.writeHead(204).end();
        return;
      }
      return problem(res, 404, "not_found", hook ? "Webhook not found" : "Route not found");
    },
  });
}

async function settle(effects: readonly Effect[]) {
  for (const effect of effects) await effect();
}

function runner(state: BlooioEmulatorState, namespace: string) {
  const made: Delivery[] = [];
  const chatFor = (identifier: string, now: number) => {
    const existing = state.chats.find((c) => c.identifier === identifier);
    if (existing) {
      existing.lastMessageAt = now;
      return existing;
    }
    const chat: Chat = { id: "chat_" + stableHex(`${namespace}:chat:${identifier}`, 20), identifier, contactId: "ct_" + stableHex(`${namespace}:contact:${identifier}`, 20), created: now, lastMessageAt: now };
    state.chats.push(chat);
    return chat;
  };
  const message = (party: string, direction: Message["direction"], text: string | null, attachments: readonly string[], status: string): Message => {
    const now = Date.now();
    state.seq += 1;
    const created: Message = {
      id: "msg_" + stableHex(`${namespace}:msg:${String(state.seq)}`, 24), chatId: chatFor(party, now).id, direction, text, attachments,
      to: direction === "outbound" ? party : CHANNEL.address, from: direction === "outbound" ? CHANNEL.address : party,
      status, protocol: "pending", error: null, created: now, updated: now,
    };
    state.messages.push(created);
    return created;
  };
  const emit = (m: Message, type: string): Effect[] => {
    const chat = state.chats.find((c) => c.id === m.chatId);
    const party = m.direction === "outbound" ? m.to : m.from;
    return state.webhooks.map((webhook) => {
      state.seq += 1;
      const id = "evt_" + stableHex(`${namespace}:evt:${String(state.seq)}`, 24);
      const delivery = "dlv_" + stableHex(`${namespace}:dlv:${String(state.seq)}`, 24);
      const data = {
        message_id: m.id, chat_id: m.chatId, channel_id: CHANNEL.id, channel_type: "blooio", kind: m.status, direction: m.direction, text: m.text,
        status: m.status, protocol: m.protocol, message_type: m.attachments.length ? "media" : "text", reply_to_message_id: null,
        sender: m.from, recipient: m.to, contact: { contact_id: chat?.contactId ?? null, identifier: party, name: null }, group: null,
        channel_address: CHANNEL.address, attachments: m.attachments.map((url) => ({ url, media_type: null, caption: null })),
        ...(m.error ? { error: m.error } : {}),
      };
      return async () => {
        const body = JSON.stringify({ id, type, api_version: webhook.version, created_at: Date.now(), organization_id: ORGANIZATION, data });
        const timestamp = String(Math.floor(Date.now() / 1000));
        const signature = createHmac("sha256", blooioSigningSecret).update(`${timestamp}.${body}`).digest("hex");
        const result = logged(await deliver(type, webhook.url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-blooio-signature": `t=${timestamp},v1=${signature}`, "x-blooio-delivery": delivery, "x-blooio-version": webhook.version },
          body,
        }));
        made.push(result);
        state.deliveries = [...state.deliveries, result].slice(-200);
      };
    });
  };
  const status = (m: Message, value: string): Effect[] => {
    [m.status, m.updated] = [value, Date.now()];
    if (value === "sent") m.protocol = protocolFor(m.to);
    if (value === "failed") m.error = { code: "undeliverable", message: "The recipient could not be reached" };
    return value === "read" ? [] : emit(m, `message.${value}`);
  };
  return { made, message, emit, status };
}
