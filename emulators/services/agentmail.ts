import { randomBytes, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { CORS_HEADERS, asBoolean, asRecord, asString, paginateSlice, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { addressList, localRequest, mailbox, now, textOf } from "./mail.ts";

const DOMAIN = "agentmail.to";
const POD = "pod_local";

interface Inbox {
  pod_id: string;
  inbox_id: string;
  email: string;
  display_name?: string;
  client_id?: string;
  created_at: string;
  updated_at: string;
}

interface Message {
  inbox_id: string;
  thread_id: string;
  message_id: string;
  labels: string[];
  timestamp: string;
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  reply_to?: string[];
  subject?: string;
  preview?: string;
  text?: string;
  html?: string;
  in_reply_to?: string;
  references?: string[];
  headers?: Record<string, string>;
  size: number;
  updated_at: string;
  created_at: string;
}

export interface AgentMailEmulatorState {
  inboxes: Inbox[];
  messages: Message[];
}

type Problem = readonly [string, string];

const page = <T>(items: readonly T[], query: Readonly<Record<string, string>>): { items: readonly T[]; limit: number; next?: string } | string => {
  const limit = query.limit === undefined ? 100 : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) return "limit";
  const slice = paginateSlice(items, query.page_token, limit);
  return { items: slice.items, limit, ...(slice.hasMore ? { next: slice.nextCursor } : {}) };
};

const item = ({ text: _text, html: _html, ...rest }: Message) => rest;

function outgoing(inbox: Inbox, raw: unknown, base?: Message): Message | Problem {
  const body = asRecord(raw);
  if (!body) return ["body", "Expected a JSON object"];
  const lists: Record<string, string[]> = {};
  for (const field of ["to", "cc", "bcc", "reply_to"]) {
    const list = addressList(body[field]);
    if (!list || !list.every((value) => mailbox(value))) return [field, "Expected email addresses"];
    lists[field] = list;
  }
  const to = lists.to?.length ? lists.to : base ? [base.labels.includes("received") ? base.from : base.to[0] ?? ""] : [];
  if (to.length + (lists.cc?.length ?? 0) + (lists.bcc?.length ?? 0) === 0) return ["to", "At least one recipient is required"];
  for (const field of ["subject", "text", "html"]) if (body[field] !== undefined && typeof body[field] !== "string") return [field, "Expected string"];
  const labels = body.labels === undefined ? [] : Array.isArray(body.labels) && body.labels.every((l) => typeof l === "string") ? body.labels : undefined;
  if (!labels) return ["labels", "Expected a list of strings"];
  const headers = asRecord(body.headers);
  const text = asString(body.text) ?? (asString(body.html) === undefined ? undefined : textOf(String(body.html)));
  const stamp = now();
  const subject = asString(body.subject) ?? (base?.subject === undefined ? undefined : /^re:/i.test(base.subject) ? base.subject : `Re: ${base.subject}`);
  return {
    inbox_id: inbox.inbox_id, thread_id: base?.thread_id ?? randomUUID(), message_id: `<${randomBytes(12).toString("hex")}@${DOMAIN}>`,
    labels: ["sent", ...labels], timestamp: stamp, from: inbox.display_name ? `${inbox.display_name} <${inbox.email}>` : inbox.email, to,
    ...(lists.cc?.length ? { cc: lists.cc } : {}), ...(lists.bcc?.length ? { bcc: lists.bcc } : {}), ...(lists.reply_to?.length ? { reply_to: lists.reply_to } : {}),
    ...(subject === undefined ? {} : { subject }), ...(text === undefined ? {} : { text, preview: text.slice(0, 200) }),
    ...(typeof body.html === "string" ? { html: body.html } : {}),
    ...(base ? { in_reply_to: base.message_id, references: [...(base.references ?? []), base.message_id] } : {}),
    ...(headers ? { headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, String(v)])) } : {}),
    size: Buffer.byteLength((asString(body.text) ?? "") + (asString(body.html) ?? "")), updated_at: stamp, created_at: stamp,
  };
}

function deliverLocally(state: AgentMailEmulatorState, message: Message) {
  const recipients = [...message.to, ...(message.cc ?? []), ...(message.bcc ?? [])].map((r) => mailbox(r)?.email.toLowerCase());
  for (const inbox of state.inboxes.filter((i) => recipients.includes(i.email) && i.inbox_id !== message.inbox_id)) {
    const thread = state.messages.find((m) => m.inbox_id === inbox.inbox_id && message.references?.includes(m.message_id))?.thread_id ?? randomUUID();
    state.messages.push({ ...message, inbox_id: inbox.inbox_id, thread_id: thread, labels: ["received", "unread"] });
  }
}

function threadOf(messages: readonly Message[]) {
  const ordered = [...messages].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const last = ordered.at(-1) as Message;
  const first = ordered[0] as Message;
  const labels = [...new Set(ordered.flatMap((m) => m.labels))];
  const sent = ordered.filter((m) => m.labels.includes("sent")).at(-1);
  const received = ordered.filter((m) => m.labels.includes("received")).at(-1);
  return {
    inbox_id: last.inbox_id, thread_id: last.thread_id, labels, timestamp: last.timestamp,
    ...(received ? { received_timestamp: received.timestamp } : {}), ...(sent ? { sent_timestamp: sent.timestamp } : {}),
    senders: [...new Set(ordered.map((m) => m.from))], recipients: [...new Set(ordered.flatMap((m) => [...m.to, ...(m.cc ?? [])]))],
    ...(first.subject === undefined ? {} : { subject: first.subject }), ...(last.preview === undefined ? {} : { preview: last.preview }),
    last_message_id: last.message_id, message_count: ordered.length, size: ordered.reduce((n, m) => n + m.size, 0),
    updated_at: last.updated_at, created_at: first.created_at,
  };
}

function filtered<T extends { labels: string[]; timestamp: string }>(items: T[], query: Readonly<Record<string, string>>, url: URL): T[] | string {
  const labels = url.searchParams.getAll("labels");
  const bounds = (["before", "after"] as const).map((key) => (query[key] === undefined ? undefined : Date.parse(query[key])));
  if (bounds.some((b) => b !== undefined && Number.isNaN(b))) return "before";
  const [before, after] = bounds;
  const ascending = asBoolean(query.ascending) === true;
  return (ascending ? [...items] : [...items].reverse()).filter((m) => labels.every((l) => m.labels.includes(l)) && (before === undefined || Date.parse(m.timestamp) < before) && (after === undefined || Date.parse(m.timestamp) > after))
    .sort((a, b) => (ascending ? 1 : -1) * a.timestamp.localeCompare(b.timestamp));
}

export async function createAgentMailEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<AgentMailEmulatorState>> {
  return createFixtureServer<AgentMailEmulatorState>({
    options,
    createInitial: () => ({ inboxes: [], messages: [] }),
    onControl: (req, res, ctx) => {
      if (req.pathname !== "/__control/messages") return false;
      const state = ctx.getState();
      if (req.method === "GET") {
        sendJson(res, 200, { ok: true, namespace: ctx.namespace, messages: state.messages });
        return true;
      }
      const body = asRecord(req.body) ?? {};
      const inbox = state.inboxes.find((i) => i.inbox_id === asString(body.inbox_id)?.toLowerCase());
      const from = mailbox(body.from);
      const base = state.messages.find((m) => inbox && m.inbox_id === inbox.inbox_id && m.message_id === body.in_reply_to);
      const sender: Inbox | undefined = inbox && from && { ...inbox, email: from.email, ...(from.name ? { display_name: from.name } : { display_name: undefined }) };
      const message = sender && outgoing(sender, { to: [inbox?.email], subject: body.subject, text: body.text, html: body.html }, base);
      if (req.method !== "POST" || !message || !("message_id" in message)) {
        sendJson(res, 400, { ok: false, error: "POST inbox_id of an existing inbox, a from address and optional subject, text, html and in_reply_to" });
        return true;
      }
      state.messages.push({ ...message, labels: ["received", "unread"] });
      sendJson(res, 200, { ok: true, message_id: message.message_id, thread_id: message.thread_id });
      return true;
    },
    onRequest: (req, res, ctx) => {
      const fail = (r: ServerResponse, status: number, name: string, message: string, code: string) => sendJson(r, status, { name, message, code });
      const invalid = (r: ServerResponse, [path, message]: Problem) =>
        sendJson(r, 400, { name: "ValidationError", errors: [{ path: [path], message }], code: "validation_error", message: `${path}: ${message}` });
      if (!localRequest(req)) return fail(res, 403, "ForbiddenError", "Local requests only", "forbidden");
      const auth = req.headers.authorization;
      if (!auth || !isMarker("agentmail", req.method, req.pathname, "authorization", auth)) return fail(res, 401, "UnauthorizedError", "Invalid or missing API key", "unauthorized");
      const state = ctx.getState();
      const [, version, collection, inboxId, kind, itemId, action] = req.pathname.split("/").map((part) => decodeURIComponent(part));
      if (version !== "v0" || collection !== "inboxes") return fail(res, 404, "NotFoundError", "Route not found", "not_found");
      const listed = <T>(items: T[] | string, key: string, view: (value: T) => unknown) => {
        if (typeof items === "string") return invalid(res, [items, "Invalid value"]);
        const result = page(items, req.query);
        if (typeof result === "string") return invalid(res, [result, "Must be an integer between 1 and 1000"]);
        return sendJson(res, 200, { count: result.items.length, limit: result.limit, ...(result.next ? { next_page_token: result.next } : {}), [key]: result.items.map(view) });
      };
      if (!inboxId) {
        if (req.method === "GET") {
          const ascending = asBoolean(req.query.ascending) === true;
          return listed((ascending ? [...state.inboxes] : [...state.inboxes].reverse()).sort((a, b) => (ascending ? 1 : -1) * a.created_at.localeCompare(b.created_at)), "inboxes", (i) => i);
        }
        if (req.method !== "POST") return fail(res, 405, "MethodNotAllowedError", "Method not allowed", "method_not_allowed");
        const body = asRecord(req.body) ?? {};
        const clientId = asString(body.client_id);
        const existing = clientId === undefined ? undefined : state.inboxes.find((i) => i.client_id === clientId);
        if (existing) return sendJson(res, 200, existing);
        const domain = asString(body.domain)?.toLowerCase() ?? DOMAIN;
        if (domain !== DOMAIN) return fail(res, 422, "UnprocessableEntityError", `Domain ${domain} is not verified`, "domain_not_verified");
        const username = asString(body.username)?.toLowerCase() ?? `inbox-${randomBytes(4).toString("hex")}`;
        if (!/^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/.test(username)) return invalid(res, ["username", "Use letters, digits, dots, dashes or underscores"]);
        if (body.display_name !== undefined && typeof body.display_name !== "string") return invalid(res, ["display_name", "Expected string"]);
        const email = `${username}@${domain}`;
        if (state.inboxes.some((i) => i.email === email)) return fail(res, 409, "AlreadyExistsError", `Inbox ${email} already exists`, "already_exists");
        const stamp = now();
        const inbox: Inbox = { pod_id: POD, inbox_id: email, email, ...(typeof body.display_name === "string" ? { display_name: body.display_name } : {}),
          ...(clientId === undefined ? {} : { client_id: clientId }), created_at: stamp, updated_at: stamp };
        state.inboxes.push(inbox);
        return sendJson(res, 200, inbox);
      }
      const inbox = state.inboxes.find((i) => i.inbox_id === inboxId.toLowerCase());
      if (!inbox) return fail(res, 404, "NotFoundError", "Inbox not found", "not_found");
      const own = state.messages.filter((m) => m.inbox_id === inbox.inbox_id);
      if (!kind) {
        if (req.method === "GET") return sendJson(res, 200, inbox);
        if (req.method === "DELETE") {
          state.inboxes = state.inboxes.filter((i) => i !== inbox);
          state.messages = state.messages.filter((m) => m.inbox_id !== inbox.inbox_id);
          res.writeHead(200, CORS_HEADERS);
          return void res.end();
        }
      }
      if (kind === "messages") {
        if (itemId === "send" && !action && req.method === "POST") {
          const message = outgoing(inbox, req.body);
          if (!("message_id" in message)) return invalid(res, message);
          state.messages.push(message);
          deliverLocally(state, message);
          return sendJson(res, 200, { message_id: message.message_id, thread_id: message.thread_id });
        }
        if (!itemId && req.method === "GET") return listed(filtered(own, req.query, req.url), "messages", item);
        const message = own.find((m) => m.message_id === itemId);
        if (itemId && !message) return fail(res, 404, "NotFoundError", "Message not found", "not_found");
        if (message && !action && req.method === "GET") return sendJson(res, 200, message);
        if (message && !action && req.method === "PATCH") {
          const body = asRecord(req.body) ?? {};
          const lists = ["add_labels", "remove_labels"].map((key) => (body[key] === undefined ? [] : Array.isArray(body[key]) && (body[key] as unknown[]).every((l) => typeof l === "string") ? (body[key] as string[]) : undefined));
          const [add, remove] = lists;
          if (!add || !remove) return invalid(res, ["add_labels", "Expected a list of strings"]);
          message.labels = [...new Set([...message.labels, ...add])].filter((l) => !remove.includes(l));
          message.updated_at = now();
          return sendJson(res, 200, message);
        }
        if (message && action === "reply" && req.method === "POST") {
          const reply = outgoing(inbox, req.body, message);
          if (!("message_id" in reply)) return invalid(res, reply);
          state.messages.push(reply);
          deliverLocally(state, reply);
          return sendJson(res, 200, { message_id: reply.message_id, thread_id: reply.thread_id });
        }
      }
      if (kind === "threads" && !action && req.method === "GET") {
        const threads = Object.values(Object.groupBy(own, (m) => m.thread_id)).map((messages) => threadOf(messages ?? []));
        if (!itemId) return listed(filtered(threads, req.query, req.url), "threads", (t) => t);
        const messages = own.filter((m) => m.thread_id === itemId).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
        return messages.length ? sendJson(res, 200, { ...threadOf(messages), messages }) : fail(res, 404, "NotFoundError", "Thread not found", "not_found");
      }
      return fail(res, 404, "NotFoundError", "Route not found", "not_found");
    },
  });
}
