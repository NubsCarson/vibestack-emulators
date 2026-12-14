import { createECDH, createHash, createPrivateKey, createPublicKey, randomBytes, randomUUID, sign } from "node:crypto";
import type { ServerResponse } from "node:http";
import { CORS_HEADERS, asRecord, asString, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { dispatch, isEmail, localRequest, loopbackUrl, mailControl, now, render, textOf, type Hook, type MailState } from "./mail.ts";

const seed = createHash("sha256").update("sim-sendgrid-event-webhook-key").digest();
const ecdh = createECDH("prime256v1");
ecdh.setPrivateKey(seed);
const point = ecdh.getPublicKey();
const signingKey = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: seed.toString("base64url"),
  x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
export const sendgridPublicKey = createPublicKey(signingKey).export({ type: "spki", format: "der" }).toString("base64");

const FLAGS = ["group_resubscribe", "delivered", "group_unsubscribe", "spam_report", "bounce", "deferred", "unsubscribe", "processed", "open", "click", "dropped"] as const;
type Flag = (typeof FLAGS)[number];
const flagOf: Record<string, Flag> = { processed: "processed", delivered: "delivered", bounce: "bounce", dropped: "dropped", deferred: "deferred",
  open: "open", click: "click", spamreport: "spam_report", unsubscribe: "unsubscribe", group_unsubscribe: "group_unsubscribe", group_resubscribe: "group_resubscribe" };

interface Settings extends Record<Flag, boolean> {
  enabled: boolean;
  url: string;
  oauth_client_id: string;
  oauth_token_url: string;
}

interface Version {
  id: string;
  template_id: string;
  active: number;
  name: string;
  subject: string;
  html_content: string;
  plain_content: string;
  generate_plain_content: boolean;
  editor: string;
  updated_at: string;
}

interface Template {
  id: string;
  name: string;
  generation: string;
  updated_at: string;
  versions: Version[];
}

interface Delivered {
  sg_message_id: string;
  x_message_id: string;
  from_email: string;
  to_emails: string[];
  subject: string;
  html: string | null;
  text: string | null;
  template_id: string | null;
  categories: string[];
  custom_args: Record<string, string>;
  status: string;
}

export interface SendGridEmulatorState extends MailState {
  messages: Delivered[];
  templates: Template[];
  settings: Settings;
  signed: boolean;
  suppressed: string[];
}

type Problem = { field: string | null; message: string; help: string | null };

const help = (anchor: string) => `http://sendgrid.com/docs/API_Reference/Web_API_v3/Mail/errors.html#message.${anchor}`;
const stamp = () => now().replace("T", " ").slice(0, 19);
const xid = () => randomBytes(16).toString("base64url").slice(0, 22);

function signedHeaders(body: string): Record<string, string> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = sign("sha256", Buffer.from(timestamp + body), signingKey).toString("base64");
  return { "x-twilio-email-event-webhook-signature": signature, "x-twilio-email-event-webhook-timestamp": timestamp };
}

function hooks(state: SendGridEmulatorState, events: Record<string, unknown>[]): Hook[] {
  const { settings } = state;
  const wanted = events.filter((e) => settings[flagOf[String(e.event)] ?? "processed"]);
  if (!settings.enabled || !settings.url || wanted.length === 0) return [];
  const body = JSON.stringify(wanted);
  return [{ event: wanted.map((e) => String(e.event)).join(","), url: settings.url, body,
    headers: { "user-agent": "SendGrid Event API", ...(state.signed ? signedHeaders(body) : {}) } }];
}

function event(message: Delivered, email: string, kind: string, extra: Record<string, unknown> = {}) {
  return { email, timestamp: Math.floor(Date.now() / 1000), "smtp-id": `<${message.x_message_id}@ismtpd0001p1.sendgrid.net>`, event: kind,
    ...(message.categories.length ? { category: message.categories } : {}), sg_event_id: randomBytes(16).toString("base64url"),
    sg_message_id: message.sg_message_id, ...message.custom_args, ...extra };
}

function mailProblems(state: SendGridEmulatorState, body: Record<string, unknown>): Problem[] {
  const problems: Problem[] = [];
  const add = (field: string | null, message: string, anchor: string) => problems.push({ field, message, help: help(anchor) });
  const template = asString(body.template_id);
  const personalizations = Array.isArray(body.personalizations) ? body.personalizations.map((p) => asRecord(p) ?? {}) : [];
  if (personalizations.length === 0) add("personalizations", "The personalizations field is required and must have at least one personalization.", "personalizations");
  if (personalizations.length > 1000) add("personalizations", "The personalizations field is limited to 1000 personalizations.", "personalizations");
  let total = 0;
  personalizations.forEach((p, i) => {
    const to = Array.isArray(p.to) ? p.to.map((r) => asRecord(r) ?? {}) : [];
    if (to.length === 0) add(`personalizations.${String(i)}.to`, "The to array is required for all personalization objects, and must have at least one email object with a valid email address.", "personalizations.to");
    for (const field of ["to", "cc", "bcc"]) {
      const list = Array.isArray(p[field]) ? (p[field] as unknown[]) : [];
      total += list.length;
      list.forEach((r, j) => { if (!isEmail(asRecord(r)?.email)) add(`personalizations.${String(i)}.${field}.${String(j)}.email`, "Does not contain a valid address.", `personalizations.${field}`); });
    }
  });
  if (total > 1000) add("personalizations", "The total number of recipients across all personalizations must be 1000 or fewer.", "personalizations");
  if (!isEmail(asRecord(body.from)?.email)) add("from.email", "The from object must be provided for every email send. It is an object that requires the email parameter, but may also contain a name parameter.  e.g. {\"email\" : \"example@example.com\"}  or {\"email\" : \"example@example.com\", \"name\" : \"Example Recipient\"}.", "from");
  if (template !== undefined) {
    const found = state.templates.find((t) => t.id === template);
    if (!found) add("template_id", "The template_id is not a valid template ID.", "template_id");
    else if (!found.versions.some((v) => v.active === 1)) add("template_id", "The template_id must have an active version.", "template_id");
    return problems;
  }
  if (typeof body.subject !== "string" && (personalizations.length === 0 || !personalizations.every((p) => typeof p.subject === "string"))) {
    add("subject", "The subject is required. You can get around this requirement if you use a template with a subject defined or if every personalization has a subject defined.", "subject");
  }
  const content = Array.isArray(body.content) ? body.content.map((c) => asRecord(c) ?? {}) : [];
  if (content.length === 0 || content.some((c) => typeof c.type !== "string" || typeof c.value !== "string" || c.value === "")) {
    add("content", "Unless a valid template_id is provided, the content parameter is required. There must be at least one defined content block. We typically suggest both text/plain and text/html blocks are included, but only one block is required.", "content");
  } else if (content.findIndex((c) => c.type === "text/plain") > 0) add("content", "If present, text/plain content must be first, followed by text/html, followed by any other content.", "content");
  return problems;
}

function accept(state: SendGridEmulatorState, body: Record<string, unknown>, messageId: string): { messages: Delivered[]; events: Record<string, unknown>[] } {
  const template = state.templates.find((t) => t.id === body.template_id)?.versions.find((v) => v.active === 1);
  const content = Array.isArray(body.content) ? body.content.map((c) => asRecord(c) ?? {}) : [];
  const block = (type: string) => asString(content.find((c) => c.type === type)?.value) ?? null;
  const categories = Array.isArray(body.categories) ? body.categories.map(String) : [];
  const personalizations = (body.personalizations as unknown[]).map((p) => asRecord(p) ?? {});
  const events: Record<string, unknown>[] = [];
  const messages = personalizations.map((p, index) => {
    const data = asRecord(p.dynamic_template_data) ?? {};
    const recipients = ["to", "cc", "bcc"].flatMap((field) => (Array.isArray(p[field]) ? (p[field] as unknown[]) : []).map((r) => String(asRecord(r)?.email)));
    const message: Delivered = {
      sg_message_id: `${messageId}.filterdrecv-${String(index)}`, x_message_id: messageId, from_email: String(asRecord(body.from)?.email),
      to_emails: recipients,
      subject: template ? render(template.subject, data, false) : asString(p.subject) ?? asString(body.subject) ?? "",
      html: template ? render(template.html_content, data, true) : block("text/html"),
      text: template ? (template.plain_content ? render(template.plain_content, data, false) : textOf(render(template.html_content, data, true))) : block("text/plain"),
      template_id: template?.template_id ?? null, categories,
      custom_args: Object.fromEntries(Object.entries({ ...asRecord(body.custom_args), ...asRecord(p.custom_args) }).map(([k, v]) => [k, String(v)])),
      status: "delivered",
    };
    for (const email of recipients) {
      const address = email.toLowerCase();
      events.push(event(message, email, "processed"));
      if (state.suppressed.includes(address)) {
        events.push(event(message, email, "dropped", { reason: "Bounced Address", status: "5.0.0" }));
        message.status = "dropped";
      } else if (address.startsWith("bounce@")) {
        events.push(event(message, email, "bounce", { reason: "550 5.1.1 The email account that you tried to reach does not exist.", status: "5.1.1", type: "bounce", bounce_classification: "Invalid Address" }));
        state.suppressed.push(address);
        message.status = "bounce";
      } else {
        events.push(event(message, email, "delivered", { response: "250 OK", tls: 1 }));
        if (address.startsWith("spamreport@")) events.push(event(message, email, "spamreport"));
      }
    }
    return message;
  });
  return { messages, events };
}

const initial = (): SendGridEmulatorState => ({
  messages: [], deliveries: [], templates: [], signed: false, suppressed: [],
  settings: { enabled: false, url: "", ...Object.fromEntries(FLAGS.map((f) => [f, false])) as Record<Flag, boolean>, oauth_client_id: "", oauth_token_url: "" },
});

export async function createSendGridEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<SendGridEmulatorState>> {
  return createFixtureServer<SendGridEmulatorState>({
    options,
    createInitial: initial,
    onControl: (req, res, ctx) => mailControl(req, res, ctx, (state, id, kind) => {
      const message = state.messages.find((m) => m.sg_message_id === id || m.x_message_id === id);
      if (!message) return "Unknown sg_message_id";
      if (!flagOf[kind]) return "Unknown event";
      const extra = kind === "click" ? { url: "https://example.com/", useragent: "Mozilla/5.0", ip: "192.0.2.1" } : kind === "open" ? { useragent: "Mozilla/5.0", ip: "192.0.2.1" } : {};
      return hooks(state, message.to_emails.map((email) => event(message, email, kind, extra)));
    }),
    onRequest: async (req, res, ctx) => {
      const fail = (r: ServerResponse, status: number, problems: readonly Problem[]) => sendJson(r, status, { errors: problems });
      const one = (r: ServerResponse, status: number, message: string, field: string | null = null) => fail(r, status, [{ field, message, help: null }]);
      if (!localRequest(req)) return one(res, 403, "Local requests only.");
      const auth = req.headers.authorization;
      if (!auth) return one(res, 401, "authorization required");
      if (!isMarker("sendgrid", req.method, req.pathname, "authorization", auth)) return one(res, 401, "The provided authorization grant is invalid, expired, or revoked");
      const state = ctx.getState();
      const path = req.pathname;
      if (req.method === "POST" && path === "/v3/mail/send") {
        const body = asRecord(req.body);
        if (!body) return one(res, 400, "Bad Request", null);
        const problems = mailProblems(state, body);
        if (problems.length > 0) return fail(res, 400, problems);
        if (asRecord(asRecord(asRecord(body.mail_settings)?.sandbox_mode))?.enable === true) {
          res.writeHead(200, CORS_HEADERS);
          return void res.end();
        }
        const messageId = xid();
        const { messages, events } = accept(state, body, messageId);
        state.messages.push(...messages);
        res.writeHead(202, { ...CORS_HEADERS, "x-message-id": messageId });
        res.end();
        await dispatch(state, hooks(state, events));
        return;
      }
      if (path === "/v3/user/webhooks/event/settings") {
        if (req.method === "PATCH") {
          const body = asRecord(req.body) ?? {};
          if (body.url !== undefined && body.url !== "") {
            const url = loopbackUrl(body.url);
            if (!url) return one(res, 400, "url must be a loopback URL on 127.0.0.1, localhost or [::1]", "url");
            state.settings.url = url;
          }
          for (const key of ["enabled", ...FLAGS] as const) {
            if (body[key] === undefined) continue;
            if (typeof body[key] !== "boolean") return one(res, 400, `${key} must be a boolean`, key);
            state.settings[key] = body[key];
          }
        }
        if (req.method === "PATCH" || req.method === "GET") return sendJson(res, 200, state.settings);
      }
      if (path === "/v3/user/webhooks/event/settings/signed") {
        if (req.method === "PATCH") {
          const enabled = asRecord(req.body)?.enabled;
          if (typeof enabled !== "boolean") return one(res, 400, "enabled is required and must be a boolean", "enabled");
          state.signed = enabled;
        }
        if (req.method === "PATCH" || req.method === "GET") return sendJson(res, 200, { public_key: state.signed ? sendgridPublicKey : "" });
      }
      if (req.method === "POST" && path === "/v3/templates") {
        const body = asRecord(req.body) ?? {};
        const name = asString(body.name);
        if (!name || name.length > 100) return one(res, 400, "The template name is required and must be 100 characters or fewer.", "name");
        const generation = asString(body.generation) ?? "legacy";
        if (!["legacy", "dynamic"].includes(generation)) return one(res, 400, "generation must be legacy or dynamic", "generation");
        const template = { id: generation === "dynamic" ? `d-${randomUUID().replaceAll("-", "")}` : randomUUID(), name, generation, updated_at: stamp(), versions: [] };
        state.templates.push(template);
        return sendJson(res, 201, template);
      }
      const match = /^\/v3\/templates\/([^/]+)(\/versions)?$/.exec(path);
      if (match) {
        const template = state.templates.find((t) => t.id === match[1]);
        if (!template) return one(res, 404, "resource not found", "template_id");
        if (!match[2] && req.method === "GET") return sendJson(res, 200, template);
        if (match[2] && req.method === "POST") {
          const body = asRecord(req.body) ?? {};
          const name = asString(body.name);
          if (!name) return one(res, 400, "The version name is required.", "name");
          if (typeof body.subject !== "string") return one(res, 400, "The subject is required.", "subject");
          if (typeof body.html_content !== "string" && typeof body.plain_content !== "string") return one(res, 400, "Either html_content or plain_content is required.", "html_content");
          const active = body.active === 0 ? 0 : 1;
          if (active === 1) for (const version of template.versions) version.active = 0;
          const html = asString(body.html_content) ?? "";
          const version: Version = { id: randomUUID(), template_id: template.id, active, name, subject: body.subject, html_content: html,
            plain_content: asString(body.plain_content) ?? "",
            generate_plain_content: body.generate_plain_content !== false, editor: asString(body.editor) ?? "code", updated_at: stamp() };
          template.versions.push(version);
          template.updated_at = version.updated_at;
          return sendJson(res, 201, version);
        }
      }
      return one(res, 404, "resource not found");
    },
  });
}
