import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asNumber, asRecord, asString, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { dispatch, localRequest, loopbackUrl, mailbox, mailControl, now, render, type Hook, type MailState } from "./mail.ts";

const SERVER_ID = 4250001;
const TEST_TOKEN = "POSTMARK_API_TEST";

interface Sent {
  MessageID: string;
  MessageStream: string;
  From: string;
  To: string[];
  Cc: string[];
  Bcc: string[];
  Subject: string;
  HtmlBody: string | null;
  TextBody: string | null;
  Tag: string | null;
  Metadata: Record<string, string>;
  SubmittedAt: string;
  Status: string;
}

interface Template {
  TemplateId: number;
  Name: string;
  Alias: string | null;
  Subject: string;
  HtmlBody: string | null;
  TextBody: string | null;
  TemplateType: string;
  LayoutTemplate: string | null;
  Active: boolean;
  AssociatedServerId: number;
}

interface Webhook {
  ID: number;
  Url: string;
  MessageStream: string;
  HttpAuth: { Username: string; Password: string } | null;
  HttpHeaders: { Name: string; Value: string }[];
  Triggers: Record<string, Record<string, boolean>>;
}

export interface PostmarkEmulatorState extends MailState {
  messages: Sent[];
  templates: Template[];
  webhooks: Webhook[];
  inactive: string[];
  sequence: number;
}

type Failure = { ErrorCode: number; Message: string };

const TRIGGERS = { Open: ["Enabled", "PostFirstOpenOnly"], Click: ["Enabled"], Delivery: ["Enabled"], Bounce: ["Enabled", "IncludeContent"],
  SpamComplaint: ["Enabled", "IncludeContent"], SubscriptionChange: ["Enabled"] } as const;
const BOUNCES: Record<string, readonly [string, number, string, string, boolean]> = {
  hardbounce: ["HardBounce", 1, "Hard bounce", "The server was unable to deliver your message (ex: unknown user, mailbox not found).", true],
  softbounce: ["SoftBounce", 4096, "Soft bounce", "Unable to temporarily deliver this message.", false],
  bademailaddress: ["BadEmailAddress", 100000, "Invalid email address", "The address is not a valid email address.", false],
};
const bad = (ErrorCode: number, Message: string): Failure => ({ ErrorCode, Message });

const recipients = (value: unknown) =>
  value === undefined || value === null || value === "" ? [] : typeof value === "string" ? value.split(",").map((part) => part.trim()).filter(Boolean) : undefined;

function testBounce(email: string) {
  const [local = "", domain = ""] = email.toLowerCase().split("@");
  return domain === "bounce-testing.postmarkapp.com" ? BOUNCES[local.replaceAll("_", "")] : undefined;
}

function compose(state: PostmarkEmulatorState, raw: unknown, template?: Template): Sent | Failure {
  const body = asRecord(raw);
  if (!body) return bad(402, "Received invalid JSON input.");
  if (!mailbox(body.From)) return bad(300, `Invalid 'From' address: '${asString(body.From) ?? ""}'.`);
  const lists: Record<string, string[]> = {};
  for (const field of ["To", "Cc", "Bcc"]) {
    const list = recipients(body[field]);
    const wrong = list?.find((item) => !mailbox(item));
    if (!list || wrong !== undefined) return bad(300, `Error parsing '${field}': Illegal email address '${wrong ?? String(body[field])}'. It must contain the '@' symbol.`);
    lists[field] = list;
  }
  const all = [...(lists.To ?? []), ...(lists.Cc ?? []), ...(lists.Bcc ?? [])];
  if (all.length === 0) return bad(300, "Zero recipients specified");
  if (all.length > 50) return bad(300, "Maximum of 50 recipients allowed.");
  const model = asRecord(body.TemplateModel) ?? {};
  const html = template ? template.HtmlBody && render(template.HtmlBody, model, true) : asString(body.HtmlBody) ?? null;
  const text = template ? template.TextBody && render(template.TextBody, model, false) : asString(body.TextBody) ?? null;
  if (!html && !text) return bad(300, "Provide either email TextBody or HtmlBody or both.");
  const metadata = asRecord(body.Metadata) ?? {};
  if (Object.keys(metadata).length > 10 || Object.values(metadata).some((v) => typeof v !== "string" && typeof v !== "number")) return bad(300, "Metadata must be at most 10 string fields.");
  const inactive = all.filter((address) => state.inactive.includes(mailbox(address)?.email.toLowerCase() ?? ""));
  if (inactive.length > 0) {
    return bad(406, `You tried to send to recipient(s) that have been marked as inactive. Found inactive addresses: ${inactive.join(", ")}. Inactive recipients are ones that have generated a hard bounce, a spam complaint, or a manual suppression.`);
  }
  return {
    MessageID: randomUUID(), MessageStream: asString(body.MessageStream) ?? "outbound", From: String(body.From), To: lists.To ?? [], Cc: lists.Cc ?? [], Bcc: lists.Bcc ?? [],
    Subject: template ? render(template.Subject, model, false) : asString(body.Subject) ?? "", HtmlBody: html, TextBody: text, Tag: asString(body.Tag) ?? null,
    Metadata: Object.fromEntries(Object.entries(metadata).map(([k, v]) => [k, String(v)])), SubmittedAt: now(), Status: "Sent",
  };
}

function hooks(state: PostmarkEmulatorState, message: Sent, trigger: string, record: Record<string, unknown>): Hook[] {
  const common = { MessageID: message.MessageID, ServerID: SERVER_ID, MessageStream: message.MessageStream, Tag: message.Tag ?? "", Metadata: message.Metadata };
  const body = JSON.stringify({ ...record, ...common });
  return state.webhooks.filter((w) => w.MessageStream === message.MessageStream && w.Triggers[trigger]?.Enabled).map((w) => ({
    event: String(record.RecordType), url: w.Url, body,
    headers: { "user-agent": "Postmark", ...Object.fromEntries(w.HttpHeaders.map((h) => [h.Name, h.Value])),
      ...(w.HttpAuth ? { authorization: "Basic " + Buffer.from(`${w.HttpAuth.Username}:${w.HttpAuth.Password}`).toString("base64") } : {}) },
  }));
}

function sendEvents(state: PostmarkEmulatorState, message: Sent): Hook[] {
  return [...message.To, ...message.Cc, ...message.Bcc].flatMap((address) => {
    const email = mailbox(address)?.email ?? address;
    const bounce = testBounce(email);
    if (!bounce) return hooks(state, message, "Delivery", { RecordType: "Delivery", Recipient: email, DeliveredAt: now(), Details: "smtp;250 2.0.0 OK" });
    const [Type, TypeCode, Name, Description, Inactive] = bounce;
    if (Inactive) state.inactive.push(email.toLowerCase());
    message.Status = "Bounced";
    state.sequence += 1;
    return hooks(state, message, "Bounce", { RecordType: "Bounce", ID: state.sequence, Type, TypeCode, Name, Description, Details: `Test ${Name.toLowerCase()} details`,
      Email: email, From: message.From, BouncedAt: now(), DumpAvailable: false, Inactive, CanActivate: true, Subject: message.Subject, Content: "" });
  });
}

function parseWebhook(raw: unknown, prior?: Webhook): Webhook | Failure {
  const body = asRecord(raw) ?? {};
  const url = body.Url === undefined && prior ? prior.Url : loopbackUrl(body.Url);
  if (!url) return bad(403, "Invalid 'Url'. Use a loopback callback URL on 127.0.0.1, localhost or [::1].");
  const auth = body.HttpAuth === undefined ? prior?.HttpAuth ?? null : asRecord(body.HttpAuth);
  const headers = body.HttpHeaders === undefined ? prior?.HttpHeaders ?? [] : Array.isArray(body.HttpHeaders) ? body.HttpHeaders.map((h) => asRecord(h) ?? {}) : undefined;
  if (!headers || headers.some((h) => typeof h.Name !== "string" || typeof h.Value !== "string" || !/^[A-Za-z0-9-]+$/.test(h.Name))) return bad(403, "Invalid 'HttpHeaders'.");
  const triggers = asRecord(body.Triggers) ?? {};
  return {
    ID: prior?.ID ?? 0, Url: url, MessageStream: asString(body.MessageStream) ?? prior?.MessageStream ?? "outbound",
    HttpAuth: auth ? { Username: asString(auth.Username) ?? "", Password: asString(auth.Password) ?? "" } : null,
    HttpHeaders: headers.map((h) => ({ Name: String(h.Name), Value: String(h.Value) })),
    Triggers: Object.fromEntries(Object.entries(TRIGGERS).map(([name, keys]) => [name, Object.fromEntries(keys.map((key) =>
      [key, asRecord(triggers[name])?.[key] === true || (asRecord(triggers[name])?.[key] === undefined && prior?.Triggers[name]?.[key] === true)]))])),
  };
}

const initial = (): PostmarkEmulatorState => ({ messages: [], deliveries: [], templates: [], webhooks: [], inactive: [], sequence: 0 });

export async function createPostmarkEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<PostmarkEmulatorState>> {
  return createFixtureServer<PostmarkEmulatorState>({
    options,
    createInitial: initial,
    onControl: (req, res, ctx) => mailControl(req, res, ctx, (state, id, kind) => {
      const message = state.messages.find((m) => m.MessageID === id);
      if (!message) return "Unknown MessageID";
      const recipient = mailbox(message.To[0])?.email ?? "";
      const client = { Platform: "Desktop", UserAgent: "Mozilla/5.0", OS: { Name: "Unknown", Family: "Unknown", Company: "Unknown" },
        Client: { Name: "Unknown", Family: "Unknown", Company: "Unknown" }, Geo: {} };
      if (kind === "Open") return hooks(state, message, "Open", { RecordType: "Open", FirstOpen: true, Recipient: recipient, ReceivedAt: now(), ReadSeconds: 0, ...client });
      if (kind === "Click") return hooks(state, message, "Click", { RecordType: "Click", ClickLocation: "HTML", Recipient: recipient, ReceivedAt: now(), OriginalLink: "https://example.com/", ...client });
      if (kind !== "SpamComplaint") return "Use Open, Click or SpamComplaint";
      state.inactive.push(recipient.toLowerCase());
      state.sequence += 1;
      return hooks(state, message, "SpamComplaint", { RecordType: "SpamComplaint", ID: state.sequence, Type: "SpamComplaint", TypeCode: 512, Name: "Spam complaint",
        Description: "The subscriber explicitly marked this message as spam.", Details: "Test spam complaint details", Email: recipient, From: message.From,
        BouncedAt: now(), DumpAvailable: false, Inactive: true, CanActivate: false, Subject: message.Subject, Content: "" });
    }),
    onRequest: async (req, res, ctx) => {
      const reply = (r: ServerResponse, status: number, failure: Failure) => sendJson(r, status, failure);
      if (!localRequest(req)) return reply(res, 403, bad(10, "Local requests only."));
      const token = req.headers["x-postmark-server-token"];
      if (!token) return reply(res, 401, bad(10, "No Account or Server API tokens were supplied in the HTTP headers. Please add a header for either X-Postmark-Server-Token or X-Postmark-Account-Token."));
      if (!isMarker("postmark", req.method, req.pathname, "x-postmark-server-token", token)) {
        return reply(res, 401, bad(10, "The Server Token you provided in the X-Postmark-Server-Token request header was invalid. Please verify that you are using a valid token."));
      }
      if (typeof req.body === "string") return reply(res, 422, bad(402, "Received invalid JSON input."));
      const state = ctx.getState();
      const path = req.pathname.toLowerCase();
      const testing = token === TEST_TOKEN;
      const find = (key: unknown) => state.templates.find((t) => t.TemplateId === asNumber(key) || (t.Alias !== null && t.Alias === key));
      const send = (raw: unknown, templated: boolean): Sent | Failure => {
        if (!templated) return compose(state, raw);
        const body = asRecord(raw) ?? {};
        if (body.TemplateId === undefined && body.TemplateAlias === undefined) return bad(1101, "Either 'TemplateId' or 'TemplateAlias' must be provided.");
        if (body.TemplateModel === undefined) return bad(1109, "The 'TemplateModel' is required.");
        const template = find(body.TemplateId ?? body.TemplateAlias);
        return template ? compose(state, raw, template) : bad(1101, `The template '${String(body.TemplateId ?? body.TemplateAlias)}' was not found.`);
      };
      const result = (sent: Sent | Failure) => ("ErrorCode" in sent ? sent : { To: sent.To.join(", "), SubmittedAt: sent.SubmittedAt, MessageID: sent.MessageID, ErrorCode: 0, Message: testing ? "Test job accepted" : "OK" });
      const keep = (sent: readonly (Sent | Failure)[]) => {
        const kept = testing ? [] : sent.filter((s): s is Sent => !("ErrorCode" in s));
        state.messages.push(...kept);
        return kept;
      };
      if (req.method === "POST" && (path === "/email" || path === "/email/withtemplate")) {
        const sent = send(req.body, path === "/email/withtemplate");
        if ("ErrorCode" in sent) return reply(res, 422, sent);
        const kept = keep([sent]);
        sendJson(res, 200, result(sent));
        await dispatch(state, kept.flatMap((m) => sendEvents(state, m)));
        return;
      }
      if (req.method === "POST" && (path === "/email/batch" || path === "/email/batchwithtemplates")) {
        const templated = path === "/email/batchwithtemplates";
        const items = templated ? asRecord(req.body)?.Messages : req.body;
        if (!Array.isArray(items)) return reply(res, 422, bad(templated ? 1101 : 300, templated ? "The 'Messages' array is required." : "Send a JSON array of messages."));
        if (items.length > 500) return reply(res, 422, bad(300, "Maximum of 500 messages allowed per batch."));
        const sent = items.map((item) => send(item, templated));
        const kept = keep(sent);
        sendJson(res, 200, sent.map(result));
        await dispatch(state, kept.flatMap((m) => sendEvents(state, m)));
        return;
      }
      if (path === "/templates" && req.method === "GET") {
        return sendJson(res, 200, { TotalCount: state.templates.length, Templates: state.templates.map(({ TemplateId, Name, Alias, Active, TemplateType, LayoutTemplate }) => ({ TemplateId, Name, Alias, Active, TemplateType, LayoutTemplate })) });
      }
      if (path === "/templates" && req.method === "POST") {
        const body = asRecord(req.body) ?? {};
        const name = asString(body.Name);
        if (!name) return reply(res, 422, bad(1120, "The 'Name' field is required."));
        if (typeof body.Subject !== "string") return reply(res, 422, bad(1120, "The 'Subject' field is required."));
        if (typeof body.HtmlBody !== "string" && typeof body.TextBody !== "string") return reply(res, 422, bad(1120, "Either 'HtmlBody' or 'TextBody' is required."));
        const alias = asString(body.Alias) ?? null;
        if (alias !== null && (!/^[A-Za-z][\w.-]*$/.test(alias) || state.templates.some((t) => t.Alias === alias))) return reply(res, 422, bad(1122, "The 'Alias' is invalid or already in use."));
        state.sequence += 1;
        const template: Template = { TemplateId: 3_000_000 + state.sequence, Name: name, Alias: alias, Subject: body.Subject, HtmlBody: asString(body.HtmlBody) ?? null,
          TextBody: asString(body.TextBody) ?? null, TemplateType: asString(body.TemplateType) ?? "Standard", LayoutTemplate: asString(body.LayoutTemplate) ?? null,
          Active: true, AssociatedServerId: SERVER_ID };
        state.templates.push(template);
        const { TemplateId, Name, Active, Alias, TemplateType, LayoutTemplate } = template;
        return sendJson(res, 200, { TemplateId, Name, Active, Alias, TemplateType, LayoutTemplate });
      }
      const templateMatch = /^\/templates\/([^/]+)$/.exec(req.pathname);
      if (templateMatch && req.method === "GET") {
        const template = find(decodeURIComponent(templateMatch[1] ?? ""));
        return template ? sendJson(res, 200, template) : reply(res, 422, bad(1101, "The template was not found."));
      }
      if (path === "/webhooks" && req.method === "GET") {
        const stream = req.query.MessageStream;
        return sendJson(res, 200, { Webhooks: state.webhooks.filter((w) => !stream || w.MessageStream === stream) });
      }
      if (path === "/webhooks" && req.method === "POST") {
        const webhook = parseWebhook(req.body);
        if ("ErrorCode" in webhook) return reply(res, 422, webhook);
        state.sequence += 1;
        webhook.ID = 1_000_000 + state.sequence;
        state.webhooks.push(webhook);
        return sendJson(res, 200, webhook);
      }
      const hookMatch = /^\/webhooks\/(\d+)$/.exec(path);
      if (hookMatch) {
        const index = state.webhooks.findIndex((w) => w.ID === Number(hookMatch[1]));
        const webhook = state.webhooks[index];
        if (!webhook) return reply(res, 422, bad(1400, `Webhook ${hookMatch[1] ?? ""} was not found.`));
        if (req.method === "GET") return sendJson(res, 200, webhook);
        if (req.method === "PUT") {
          const updated = parseWebhook(req.body, webhook);
          if ("ErrorCode" in updated) return reply(res, 422, updated);
          state.webhooks[index] = updated;
          return sendJson(res, 200, updated);
        }
        if (req.method === "DELETE") {
          state.webhooks.splice(index, 1);
          return sendJson(res, 200, { ErrorCode: 0, Message: `Webhook ${String(webhook.ID)} removed.` });
        }
      }
      return reply(res, 404, bad(404, "The requested resource does not exist."));
    },
  });
}
