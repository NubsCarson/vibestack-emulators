import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asRecord, asString, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { addressList, dispatch, localRequest, loopbackUrl, mailbox, mailControl, now, svixHeaders, type Hook, type MailState } from "./mail.ts";
import { idempotencyFingerprint } from "./shared.ts";

export const resendSigningSecret = "whsec_" + Buffer.from("sim-resend-webhook-signing-secret").toString("base64");

interface Email {
  object: "email";
  id: string;
  message_id: string;
  to: string[];
  from: string;
  created_at: string;
  subject: string;
  html: string | null;
  text: string | null;
  bcc: string[];
  cc: string[];
  reply_to: string[];
  last_event: string;
  scheduled_at: string | null;
  tags: { name: string; value: string }[];
}

interface Domain {
  id: string;
  name: string;
  status: string;
  created_at: string;
  region: string;
}

interface Webhook {
  id: string;
  endpoint: string;
  events: string[];
  status: "enabled";
  created_at: string;
}

export interface ResendEmulatorState extends MailState {
  messages: Email[];
  domains: Domain[];
  webhooks: Webhook[];
  idempotency: Record<string, { fingerprint: string; at: number; status: number; body: unknown }>;
}

type Problem = readonly [number, string, string];

const EVENTS = ["email.bounced", "email.clicked", "email.complained", "email.delivered", "email.delivery_delayed", "email.failed", "email.opened",
  "email.received", "email.scheduled", "email.sent", "email.suppressed", "domain.created", "domain.updated", "domain.deleted",
  "contact.created", "contact.updated", "contact.deleted"];
const REGIONS = ["us-east-1", "eu-west-1", "sa-east-1", "ap-northeast-1"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const stamp = (iso = now()) => iso.replace("T", " ").replace("Z", "+00");
const formatHint = "The email address needs to follow the `email@example.com` or `Name <email@example.com>` format.";
const outcomes: Record<string, string[]> = {
  bounced: ["email.sent", "email.bounced"],
  suppressed: ["email.sent", "email.suppressed"],
  complained: ["email.sent", "email.delivered", "email.complained"],
};

function testOutcome(recipients: readonly string[]): string {
  const locals = recipients.map((r) => mailbox(r)?.email.toLowerCase() ?? "").filter((e) => e.endsWith("@resend.dev")).map((e) => e.split(/[+@]/)[0]);
  return ["bounced", "suppressed", "complained"].find((kind) => locals.includes(kind)) ?? "delivered";
}

function compose(state: ResendEmulatorState, raw: unknown, batch: boolean): Email | Problem {
  const body = asRecord(raw);
  if (!body) return [422, "validation_error", "Invalid request body. Send a JSON object."];
  for (const field of ["from", "to", "subject"]) if (body[field] === undefined || body[field] === null) return [422, "missing_required_field", `Missing \`${field}\` field.`];
  const from = mailbox(body.from);
  if (!from) return [422, "validation_error", `Invalid \`from\` field. ${formatHint}`];
  const lists: Record<string, string[]> = {};
  for (const field of ["to", "cc", "bcc", "reply_to"]) {
    const list = addressList(body[field]);
    if (!list || !list.every((item) => mailbox(item))) return [422, "validation_error", `Invalid \`${field}\` field. ${formatHint}`];
    lists[field] = list;
  }
  const to = lists.to ?? [];
  if (to.length === 0) return [422, "missing_required_field", "Missing `to` field."];
  if (to.length > 50) return [422, "validation_error", "Too many recipients in the `to` field. The maximum is 50."];
  if (typeof body.subject !== "string") return [422, "validation_error", "Invalid `subject` field. Send a string."];
  if (typeof body.html !== "string" && typeof body.text !== "string") return [422, "missing_required_field", "Missing `html` or `text` field."];
  if (batch && body.attachments !== undefined) return [422, "validation_error", "The `attachments` field is not supported for batch emails."];
  if (batch && body.scheduled_at !== undefined) return [422, "validation_error", "The `scheduled_at` field is not supported for batch emails."];
  if (body.attachments !== undefined && (!Array.isArray(body.attachments) || body.attachments.some((a) => !asString(asRecord(a)?.content) && !asString(asRecord(a)?.path)))) {
    return [422, "invalid_attachment", "Attachment must have either a `content` or `path`."];
  }
  const tags = Array.isArray(body.tags) ? body.tags.map((t) => asRecord(t) ?? {}) : [];
  if ((body.tags !== undefined && !Array.isArray(body.tags)) || tags.some((t) => ![t.name, t.value].every((v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(v)))) {
    return [422, "validation_error", "Tags should only contain ASCII letters (a-z, A-Z), numbers (0-9), underscores (_), or dashes (-)."];
  }
  const scheduled = asString(body.scheduled_at);
  if (body.scheduled_at !== undefined && (!scheduled || Number.isNaN(Date.parse(scheduled)))) return [422, "validation_error", "Invalid `scheduled_at` field. Use an ISO 8601 date."];
  const domain = from.email.split("@")[1]?.toLowerCase() ?? "";
  if (domain !== "resend.dev" && !state.domains.some((d) => d.name === domain && d.status === "verified")) {
    return [403, "validation_error", `The ${domain} domain is not verified. Please, add and verify your domain on https://resend.com/domains`];
  }
  const id = randomUUID();
  const outcome = scheduled ? "scheduled" : testOutcome([...to, ...(lists.cc ?? []), ...(lists.bcc ?? [])]);
  return {
    object: "email", id, message_id: `<${id}@${domain}>`, to, from: asString(body.from) ?? from.email, created_at: stamp(), subject: body.subject,
    html: asString(body.html) ?? null, text: asString(body.text) ?? null, bcc: lists.bcc ?? [], cc: lists.cc ?? [], reply_to: lists.reply_to ?? [],
    last_event: outcome, scheduled_at: scheduled ? new Date(scheduled).toISOString() : null,
    tags: tags.map((t) => ({ name: String(t.name), value: String(t.value) })),
  };
}

function hooks(state: ResendEmulatorState, email: Email, type: string): Hook[] {
  const data = {
    email_id: email.id, created_at: new Date(email.created_at.replace(" ", "T").replace("+00", "Z")).toISOString(), from: email.from, to: email.to,
    subject: email.subject, message_id: email.message_id,
    ...(email.tags.length ? { tags: Object.fromEntries(email.tags.map((t) => [t.name, t.value])) } : {}),
    ...(type === "email.bounced" ? { bounce: { message: "The recipient's email address does not exist.", subType: "General", type: "Permanent" } } : {}),
    ...(type === "email.clicked" ? { click: { ipAddress: "192.0.2.1", link: "https://example.com/", timestamp: now(), userAgent: "Mozilla/5.0" } } : {}),
  };
  const body = JSON.stringify({ type, created_at: now(), data });
  return state.webhooks.filter((w) => w.events.includes(type))
    .map((w) => ({ event: type, url: w.endpoint, body, headers: { "user-agent": "Svix-Webhooks/1.0", ...svixHeaders(resendSigningSecret, body) } }));
}

const sendEvents = (state: ResendEmulatorState, email: Email) =>
  (email.scheduled_at ? ["email.scheduled"] : outcomes[email.last_event] ?? ["email.sent", "email.delivered"]).flatMap((type) => hooks(state, email, type));

const records = (status: string) => [
  { record: "SPF", name: "send", type: "MX", ttl: "Auto", status, value: "feedback-smtp.us-east-1.amazonses.com", priority: 10 },
  { record: "SPF", name: "send", type: "TXT", ttl: "Auto", status, value: '"v=spf1 include:amazonses.com ~all"' },
  { record: "DKIM", name: "resend._domainkey", type: "TXT", ttl: "Auto", status, value: "p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDsimulated" },
];

const initial = (): ResendEmulatorState => ({
  messages: [], deliveries: [], webhooks: [], idempotency: {},
  domains: [{ id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c", name: "example.com", status: "verified", created_at: "2026-01-05 09:00:00.000000+00", region: "us-east-1" }],
});

export async function createResendEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<ResendEmulatorState>> {
  return createFixtureServer<ResendEmulatorState>({
    options,
    createInitial: initial,
    onControl: (req, res, ctx) => mailControl(req, res, ctx, (state, id, event) => {
      const email = state.messages.find((m) => m.id === id);
      if (!email) return "Unknown email id";
      if (!event.startsWith("email.") || !EVENTS.includes(event)) return "Unknown email event";
      email.last_event = event.slice("email.".length);
      return hooks(state, email, event);
    }),
    onRequest: async (req, res, ctx) => {
      const fail = (r: ServerResponse, status: number, name: string, message: string) => sendJson(r, status, { statusCode: status, message, name });
      if (!localRequest(req)) return fail(res, 403, "validation_error", "Local requests only.");
      const sending = req.method === "POST" && /^\/emails(?:\/batch)?$/.test(req.pathname);
      const auth = req.headers.authorization;
      if (!auth) return fail(res, 401, "missing_api_key", "Missing API key in the authorization header. Include the following header 'Authorization: Bearer YOUR_API_KEY' in the request.");
      if (!isMarker("resend", req.method, req.pathname, "authorization", auth)) {
        if (isMarker("resend", "POST", "/emails", "authorization", auth)) return fail(res, 401, "restricted_api_key", "This API key is restricted to only send emails");
        return fail(res, sending ? 401 : 400, "validation_error", "API key is invalid");
      }
      const state = ctx.getState();
      const [, collection = "", id, action] = req.pathname.split("/");
      const known = ["emails", "domains", "webhooks"].includes(collection) && req.pathname.split("/").length <= 4;
      if (sending) {
        const key = req.headers["idempotency-key"];
        const fingerprint = idempotencyFingerprint(req.pathname, req.body);
        if (key !== undefined) {
          if (key.length < 1 || key.length > 256) return fail(res, 400, "invalid_idempotency_key", "The key must be between 1-256 chars.");
          const prior = state.idempotency[key];
          if (prior && Date.now() - prior.at < 86_400_000) {
            if (prior.fingerprint !== fingerprint) return fail(res, 409, "invalid_idempotent_request", "Same idempotency key used with a different request payload. Change your idempotency key or payload.");
            return sendJson(res, prior.status, prior.body);
          }
        }
        const batch = req.pathname === "/emails/batch";
        const items = batch ? req.body : [req.body];
        if (!Array.isArray(items) || items.length < 1 || items.length > 100) return fail(res, 422, "validation_error", "The batch must be a JSON array of 1 to 100 emails.");
        const results = items.map((item) => compose(state, item, batch));
        const permissive = batch && req.headers["x-batch-validation"] === "permissive";
        const problem = results.find((r): r is Problem => Array.isArray(r));
        if (problem && !permissive) return fail(res, problem[0], problem[1], problem[2]);
        const emails = results.filter((r): r is Email => !Array.isArray(r));
        state.messages.push(...emails);
        const errors = results.flatMap((r, index) => (Array.isArray(r) ? [{ index, message: r[2] }] : []));
        const body = batch ? { data: emails.map((e) => ({ id: e.id })), ...(permissive ? { errors } : {}) } : { id: emails[0]?.id };
        if (key !== undefined) state.idempotency[key] = { fingerprint, at: Date.now(), status: 200, body };
        sendJson(res, 200, body);
        await dispatch(state, emails.flatMap((e) => sendEvents(state, e)));
        return;
      }
      if (collection === "emails" && id && !action && req.method === "GET") {
        if (!uuid.test(id)) return fail(res, 422, "invalid_parameter", "The `id` must be a valid UUID.");
        const email = state.messages.find((m) => m.id === id);
        return email ? sendJson(res, 200, email) : fail(res, 404, "not_found", "Email not found");
      }
      if (collection === "domains") {
        if (!id && req.method === "GET") return sendJson(res, 200, { object: "list", has_more: false, data: state.domains });
        if (!id && req.method === "POST") {
          const body = asRecord(req.body) ?? {};
          const name = asString(body.name)?.toLowerCase();
          if (!name) return fail(res, 422, "missing_required_field", "Missing `name` field.");
          if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(name)) return fail(res, 422, "validation_error", "Invalid `name` field. Use a domain name such as example.com.");
          const region = asString(body.region) ?? "us-east-1";
          if (!REGIONS.includes(region)) return fail(res, 422, "validation_error", `Invalid \`region\` field. Use one of ${REGIONS.join(", ")}.`);
          if (state.domains.some((d) => d.name === name)) return fail(res, 403, "validation_error", `The ${name} domain has been registered already.`);
          const domain = { id: randomUUID(), name, status: "not_started", created_at: stamp(), region };
          state.domains.push(domain);
          return sendJson(res, 200, { ...domain, records: records(domain.status) });
        }
        const domain = state.domains.find((d) => d.id === id);
        if (id && !uuid.test(id)) return fail(res, 422, "invalid_parameter", "The `id` must be a valid UUID.");
        if (id && (req.method === "GET" && !action || req.method === "POST" && action === "verify") && !domain) return fail(res, 404, "not_found", "Domain not found");
        if (domain && req.method === "GET" && !action) return sendJson(res, 200, { object: "domain", ...domain, records: records(domain.status) });
        if (domain && req.method === "POST" && action === "verify") {
          domain.status = "verified";
          return sendJson(res, 200, { object: "domain", id: domain.id });
        }
      }
      if (collection === "webhooks" && !action) {
        const view = (w: Webhook) => ({ object: "webhook", ...w, signing_secret: resendSigningSecret });
        if (!id && req.method === "GET") return sendJson(res, 200, { object: "list", has_more: false, data: state.webhooks });
        if (!id && req.method === "POST") {
          const body = asRecord(req.body) ?? {};
          if (body.endpoint === undefined) return fail(res, 422, "missing_required_field", "Missing `endpoint` field.");
          const endpoint = loopbackUrl(body.endpoint);
          if (!endpoint) return fail(res, 422, "validation_error", "Invalid `endpoint` field. Use a loopback URL on 127.0.0.1, localhost or [::1].");
          if (!Array.isArray(body.events) || body.events.length === 0) return fail(res, 422, "missing_required_field", "Missing `events` field.");
          const unknown = body.events.find((e) => typeof e !== "string" || !EVENTS.includes(e));
          if (unknown !== undefined) return fail(res, 422, "validation_error", `Invalid event type: ${String(unknown)}`);
          const webhook: Webhook = { id: randomUUID(), endpoint, events: body.events.map(String), status: "enabled", created_at: stamp() };
          state.webhooks.push(webhook);
          return sendJson(res, 200, { object: "webhook", id: webhook.id, signing_secret: resendSigningSecret });
        }
        const webhook = state.webhooks.find((w) => w.id === id);
        if (id && !webhook && ["GET", "DELETE"].includes(req.method)) return fail(res, 404, "not_found", "Webhook not found");
        if (webhook && req.method === "GET") return sendJson(res, 200, view(webhook));
        if (webhook && req.method === "DELETE") {
          state.webhooks = state.webhooks.filter((w) => w !== webhook);
          return sendJson(res, 200, { object: "webhook", id: webhook.id, deleted: true });
        }
      }
      return known ? fail(res, 405, "method_not_allowed", "Method Not Allowed") : fail(res, 404, "not_found", "The requested endpoint does not exist.");
    },
  });
}
