import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { type Duplex, duplexPair } from "node:stream";
import { Schema as S } from "effect";
import { fingerprint } from "./shared.ts";
import { mailbox, messageId } from "./mail-address.ts";

type Message = {
  id: string;
  threadId: string;
  labelIds: string[];
  payload: {
    headers: { name: string; value: string }[];
    mimeType: string;
    body?: { data?: string };
    parts?: unknown[];
  };
};
type MailEmulator = {
  origin: string;
  close: () => Promise<void>;
  calls: string[];
  drafts: { id: string; message: { id: string; threadId: string; raw: string } }[];
  messages: Message[];
  readbackFault?: 401 | 403;
  fault?: "refused" | "auth" | "redirect" | "lost" | "malformed" | "rewrite" | "changed" | "stripped" | "duplicate";
};

const base = "/gmail/v1/users/me/";
export const demoSender = "studio@field-notes.example";
const connections = new WeakMap<object, () => Duplex>();

export function emulatorConnection(transport: object): (() => Duplex) | undefined {
  return connections.get(transport);
}

const decodeDraft = S.decodeUnknownSync(S.Struct({
  message: S.Struct({ raw: S.NonEmptyString, threadId: S.optionalKey(S.NonEmptyString) }),
}), { onExcessProperty: "error" });

function json(res: ServerResponse, data: object, code = 200) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

async function readMime(req: IncomingMessage) {
  const length = Number(req.headers["content-length"]);
  if (!Number.isSafeInteger(length) || length < 1 || length > 256 * 1024 ||
    req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new Error("Invalid draft request");
  }
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    if (!Buffer.isBuffer(part) || size + part.length > length) throw new Error("Invalid draft size");
    size += part.length;
    parts.push(part);
  }
  if (size !== length) throw new Error("Incomplete draft");
  const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)));
  return parsed;
}

async function readDraft(req: IncomingMessage) {
  const { message } = decodeDraft(await readMime(req));
  const bytes = Buffer.from(message.raw, "base64url");
  const mime = bytes.toString("utf8");
  const end = mime.indexOf("\r\n\r\n");
  const headers = mime.slice(0, end);
  if (bytes.toString("base64url") !== message.raw || end < 1 || !mime.slice(end + 4).trim() ||
    !/^To:[ \t]*\S/im.test(headers) || !/^Subject:[ \t]*\S/im.test(headers)) {
    throw new Error("Invalid draft MIME");
  }
  return message;
}

async function createDraft(state: MailEmulator, req: IncomingMessage, res: ServerResponse) {
  const { raw, threadId } = await readDraft(req);
  if (state.drafts.length >= 100) return json(res, {}, 429);
  const { fault } = state;
  delete state.fault;
  if (fault === "refused") return json(res, {}, 400);
  if (fault === "auth") return json(res, {}, 403);
  if (fault === "redirect") {
    res.writeHead(307, { location: state.origin + "/redirect" });
    res.end();
    return;
  }
  const sequence = 100001 + state.drafts.length;
  const id = "r-" + sequence;
  const messageId = sequence.toString(16).padStart(16, "0");
  const message = { id: messageId, threadId: threadId ?? messageId };
  state.drafts.push({ id, message: { ...message, raw } });
  if (fault === "lost") {
    res.destroy();
    return;
  }
  json(res, fault === "malformed" ? {} : { id, message: { ...message, labelIds: ["DRAFT"] } });
}

async function submitMessage(state: MailEmulator, sender: string, req: IncomingMessage, res: ServerResponse) {
  const { raw } = S.decodeUnknownSync(S.Struct({ raw: S.NonEmptyString }), { onExcessProperty: "error" })(await readMime(req));
  const bytes = Buffer.from(raw, "base64url");
  const [head, body, extra] = new TextDecoder("utf-8", { fatal: true }).decode(bytes).split("\r\n\r\n");
  const headers = head.replaceAll(/\r\n[ \t]+/gu, " ").split("\r\n").map(line => {
    const separator = line.indexOf(": ");
    return { name: line.slice(0, separator), value: line.slice(separator + 2) };
  });
  const values = new Map(headers.map(item => [item.name.toLowerCase(), item.value] as const));
  const content = body?.replaceAll("\r\n", "");
  const recipient = values.get("to");
  const list = values.get("list-unsubscribe");
  const submit = values.get("list-unsubscribe-post");
  const listSize = list === undefined && submit === undefined ? 0 : 2;
  if (listSize && (!list || list.length > 998 || !/^<https:\/\/[a-z0-9.-]+(?::\d+)?\/[^<>\s#]+>$/iu.test(list) ||
    submit !== "List-Unsubscribe=One-Click")) return json(res, {}, 400);
  if (bytes.toString("base64url") !== raw || !content || extra !== undefined || headers.length !== 8 + listSize || values.size !== headers.length ||
    !values.get("date") || !values.get("subject") || values.get("from") !== sender || !recipient || !mailbox(recipient) ||
    !S.is(messageId)(values.get("message-id")) || values.get("mime-version") !== "1.0" ||
    values.get("content-type") !== "text/plain; charset=UTF-8" || values.get("content-transfer-encoding") !== "base64" ||
    Buffer.from(content, "base64").toString("base64") !== content) return json(res, {}, 400);
  if (state.messages.length >= 100) return json(res, {}, 429);
  const { fault } = state;
  delete state.fault;
  if (fault === "refused") return json(res, {}, 400);
  if (fault === "auth") return json(res, {}, 403);
  if (fault === "redirect") {
    res.writeHead(307, { location: state.origin + "/redirect" });
    res.end();
    return;
  }
  const id = fingerprint(raw).slice(0, 16);
  const response = { id, threadId: id, labelIds: ["SENT"] };
  const mid = headers.find(item => item.name.toLowerCase() === "message-id");
  if (mid && fault === "rewrite") mid.value = "<provider-" + id + "@" + sender.split("@")[1] + ">";
  const data = (fault === "changed" ? Buffer.from("changed") : Buffer.from(content, "base64")).toString("base64url");
  const sent = fault === "stripped" ? headers.filter(item => !item.name.toLowerCase().startsWith("list-")) : headers;
  const message = { ...response, payload: { mimeType: "text/plain", headers: sent, body: { data } } };
  state.messages.push(message);
  if (fault === "duplicate") state.messages.push({ ...message, id: id + "x" });
  if (fault === "lost") { res.destroy(); return; }
  json(res, fault === "malformed" ? {} : response);
}

type ProfileClock = { revision: number; previous: string };

function readProfile(state: MailEmulator, sender: string, clock: ProfileClock, query: URLSearchParams, res: ServerResponse) {
  const messages = [...state.messages, ...state.drafts.map(draft => ({
    id: draft.message.id, threadId: draft.message.threadId, labelIds: ["DRAFT"],
  }))];
  const current = fingerprint(messages.map(row => [row.id, row.threadId, row.labelIds]));
  if (clock.previous !== current) {
    clock.previous = current;
    clock.revision++;
  }
  const profile = {
    emailAddress: sender, historyId: String(clock.revision),
    messagesTotal: new Set(messages.map(row => row.id)).size,
    threadsTotal: new Set(messages.map(row => row.threadId)).size,
  };
  if (!query.size) return json(res, profile);
  const fields = query.get("fields")?.split(",");
  if (!fields || query.size !== 1 || !fields.every(key => Object.hasOwn(profile, key))) return json(res, {}, 400);
  return json(res, Object.fromEntries(Object.entries(profile).filter(([key]) => fields.includes(key))));
}

async function handle(state: MailEmulator, sender: string, clock: ProfileClock, req: IncomingMessage, res: ServerResponse) {
  if (req.headersDistinct.host?.length !== 1 || "http://" + req.headers.host !== state.origin ||
    "origin" in req.headers || req.headers.cookie || req.headers["transfer-encoding"] || !req.url?.startsWith("/")) {
    return json(res, {}, 400);
  }
  const url = new URL(req.url, state.origin);
  if (url.origin !== state.origin || req.url !== url.pathname + url.search) return json(res, {}, 400);
  if (req.method === "GET" && req.url === "/health") return json(res, { service: "mail" });
  const { pathname, searchParams } = url;
  const send = req.method === "POST" && req.url === base + "messages/send";
  if (send && req.headers.authorization === "Bearer rehearsal-gmail") return json(res, {}, 404);
  const authorization = send ? "Bearer rehearsal-gmail-send" : "Bearer rehearsal-gmail";
  if (req.headersDistinct.authorization?.length !== 1 || req.headers.authorization !== authorization) return json(res, {}, 401);
  if (state.calls.length >= 1024) state.calls.shift();
  state.calls.push(req.method + " " + pathname);
  if (req.method === "POST" && req.url === base + "drafts") return createDraft(state, req, res);
  if (send) return submitMessage(state, sender, req, res);
  if (req.method !== "GET") return json(res, {}, 404);
  if (pathname === base + "profile") return readProfile(state, sender, clock, searchParams, res);
  const id = pathname.split("/").at(-1);
  const format = searchParams.get("format");
  if (id && pathname === base + "threads/" + id && format === "metadata") {
    const messages = state.messages.filter(item => item.threadId === id)
      .map(({ id, threadId, labelIds, payload }) => ({ id, threadId, labelIds, payload: { headers: payload.headers } }));
    if (messages.length) return json(res, { id, messages });
  }
  if (id && pathname === base + "messages/" + id && (format === "full" || format === "metadata")) {
    const message = state.messages.find(item => item.id === id);
    if (message?.labelIds.includes("SENT") && format === "full" && state.readbackFault) {
      const code = state.readbackFault;
      delete state.readbackFault;
      return json(res, {}, code);
    }
    if (message) return json(res, format === "full" ? message : { id, threadId: message.threadId, labelIds: message.labelIds,
      payload: { headers: message.payload.headers } });
  }
  json(res, {}, 404);
}

export async function startMailEmulator(sender = demoSender, port = 0): Promise<MailEmulator> {
  if (port !== 0 && (!Number.isSafeInteger(port) || port < 1024 || port > 65535)) throw new Error("Invalid mail emulator port");
  const clock = { revision: 0, previous: "" };
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
    void handle(state, sender, clock, req, res).catch(() => json(res, {}, 400));
  });
  const close = () => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
  const state: MailEmulator = { origin: "", close, calls: [], drafts: [], messages: [] };
  try {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
  } catch (error) {
    if (port !== 0 || !(error instanceof Error && "code" in error && error.code === "EPERM")) throw error;
    const sessions = new Set<Duplex>();
    state.origin = "http://127.0.0.1:0";
    connections.set(state, () => {
      if (!connections.has(state)) throw new Error("Closed mail rehearsal");
      const [client, service] = duplexPair();
      sessions.add(service);
      service.once("close", () => {
        sessions.delete(service);
        client.destroy();
      });
      client.once("close", () => service.destroy());
      server.emit("connection", service);
      return client;
    });
    state.close = () => {
      connections.delete(state);
      for (const session of sessions) session.destroy();
      return Promise.resolve();
    };
    return state;
  }
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing rehearsal address");
  state.origin = "http://127.0.0.1:" + address.port;
  return state;
}
