import { createHmac } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asRecord, sendJson, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker, twilioAccount } from "../data/markers.ts";
import { deliver, foreignHost, logged, loopbackUrl, stableHex, stableUuid, type Delivered, type Delivery } from "./webhooks.ts";

interface PhoneNumber {
  readonly sid: string;
  readonly phoneNumber: string;
  friendlyName: string;
  smsUrl: string | null;
  smsMethod: string;
  voiceUrl: string | null;
  voiceMethod: string;
  statusCallback: string | null;
  readonly created: string;
  updated: string;
}

interface Message {
  readonly sid: string;
  readonly to: string;
  readonly from: string;
  readonly body: string;
  readonly direction: "outbound-api" | "outbound-reply" | "inbound";
  readonly media: number;
  readonly callback: string | null;
  status: string;
  readonly created: string;
  updated: string;
  sent: string | null;
  errorCode: number | null;
}

interface Call {
  readonly sid: string;
  readonly to: string;
  readonly from: string;
  readonly callback: string | null;
  readonly callbackMethod: string;
  readonly events: readonly string[];
  url: string | null;
  method: string;
  twiml: string | null;
  status: string;
  readonly created: string;
  updated: string;
  started: number | null;
  ended: number | null;
  sequence: number;
  document: string | null;
  gather: { readonly action: string; readonly method: string } | null;
}

interface Service {
  readonly sid: string;
  friendlyName: string;
  readonly codeLength: number;
  readonly created: string;
}

interface Verification {
  readonly sid: string;
  readonly serviceSid: string;
  readonly to: string;
  channel: string;
  status: string;
  readonly sends: { attempt_sid: string; channel: string; time: string }[];
  checks: number;
  readonly created: string;
  updated: string;
}

export interface TwilioEmulatorState {
  seq: number;
  numbers: PhoneNumber[];
  messages: Message[];
  calls: Call[];
  services: Service[];
  verifications: Verification[];
  deliveries: Delivery[];
}

type Form = URLSearchParams;
type Effect = () => Promise<void>;

const API = "2010-04-01";
const ACCOUNT = twilioAccount.sid;
const SEEDED = "2026-01-05T09:00:00Z";
const callTerminal = ["completed", "busy", "no-answer", "failed", "canceled"];
const channels = ["sms", "call", "email", "whatsapp"];
const e164 = /^\+[1-9]\d{6,14}$/;
const rfc2822 = (date = new Date()) => date.toUTCString().replace("GMT", "+0000");
const iso = (date = new Date()) => date.toISOString().replace(/\.\d{3}Z$/, "Z");
const national = (n: string) => n.startsWith("+1") && n.length === 12 ? `(${n.slice(2, 5)}) ${n.slice(5, 8)}-${n.slice(8)}` : n;
export const verifyTestCode = (length: number) => "1234567890".slice(0, length);

export function twilioSignature(token: string, url: string, params: readonly (readonly [string, string])[]): string {
  const data = [...params].sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1)).map(([k, v]) => k + v).join("");
  return createHmac("sha1", token).update(url + data, "utf8").digest("base64");
}

function seed(): TwilioEmulatorState {
  const number = (digits: string, name: string): PhoneNumber => ({
    sid: "PN" + stableHex(`twilio:number:${digits}`), phoneNumber: digits, friendlyName: name, smsUrl: null, smsMethod: "POST",
    voiceUrl: null, voiceMethod: "POST", statusCallback: null, created: rfc2822(new Date(SEEDED)), updated: rfc2822(new Date(SEEDED)),
  });
  return {
    seq: 0,
    numbers: [number("+12065550100", "Front desk"), number("+12065550101", "Support line")],
    messages: [],
    calls: [],
    services: [{ sid: "VA" + stableHex("twilio:service"), friendlyName: "Sample Verify", codeLength: 6, created: SEEDED }],
    verifications: [],
    deliveries: [],
  };
}

const fail = (res: ServerResponse, status: number, code: number, message: string, headers?: Record<string, string>) =>
  sendJson(res, status, { code, message, more_info: `https://www.twilio.com/docs/errors/${String(code)}`, status }, headers);

const missing = (res: ServerResponse, path: string) => fail(res, 404, 20404, `The requested resource ${path} was not found`);

function credential(header: string | undefined): string | undefined {
  const match = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(header ?? "");
  return match?.[1] ? Buffer.from(match[1], "base64").toString("utf8") : undefined;
}

function messageJson(m: Message) {
  const uri = `/${API}/Accounts/${ACCOUNT}/Messages/${m.sid}`;
  const segments = m.body.length <= 160 ? 1 : Math.ceil(m.body.length / 153);
  return {
    account_sid: ACCOUNT, api_version: API, body: m.body, date_created: m.created, date_sent: m.sent, date_updated: m.updated,
    direction: m.direction, error_code: m.errorCode, error_message: m.errorCode === null ? null : m.errorCode === 30003 ? "Unreachable destination handset" : "Unknown error",
    from: m.from, messaging_service_sid: null, num_media: String(m.media), num_segments: String(segments),
    price: null, price_unit: "USD", sid: m.sid, status: m.status, subresource_uris: { media: `${uri}/Media.json` }, to: m.to, uri: `${uri}.json`,
  };
}

function callJson(c: Call) {
  const uri = `/${API}/Accounts/${ACCOUNT}/Calls/${c.sid}`;
  return {
    account_sid: ACCOUNT, annotation: null, answered_by: null, api_version: API, caller_name: null, date_created: c.created, date_updated: c.updated,
    direction: "outbound-api", duration: c.ended !== null && c.started !== null ? String(Math.round((c.ended - c.started) / 1000)) : null,
    end_time: c.ended === null ? null : rfc2822(new Date(c.ended)), forwarded_from: null, from: c.from, from_formatted: national(c.from),
    group_sid: null, parent_call_sid: null, phone_number_sid: null, price: null, price_unit: "USD", queue_time: "0", sid: c.sid,
    start_time: c.started === null ? null : rfc2822(new Date(c.started)), status: c.status,
    subresource_uris: { notifications: `${uri}/Notifications.json`, recordings: `${uri}/Recordings.json` },
    to: c.to, to_formatted: national(c.to), trunk_sid: null, uri: `${uri}.json`,
  };
}

function numberJson(n: PhoneNumber) {
  return {
    account_sid: ACCOUNT, api_version: API, capabilities: { fax: false, mms: true, sms: true, voice: true }, date_created: n.created,
    date_updated: n.updated, friendly_name: n.friendlyName, origin: "twilio", phone_number: n.phoneNumber, sid: n.sid,
    sms_method: n.smsMethod, sms_url: n.smsUrl ?? "", status: "in-use", status_callback: n.statusCallback ?? "", status_callback_method: "POST",
    uri: `/${API}/Accounts/${ACCOUNT}/IncomingPhoneNumbers/${n.sid}.json`, voice_method: n.voiceMethod, voice_url: n.voiceUrl ?? "",
  };
}

function page<T>(req: ParsedRequest, items: readonly T[], key: string, path: string, filters: readonly string[]) {
  const size = Math.min(1000, Math.max(1, Math.trunc(Number(req.query.PageSize ?? 50)) || 50));
  const number = Math.max(0, Math.trunc(Number(req.query.Page ?? 0)) || 0);
  const start = number * size;
  const slice = items.slice(start, start + size);
  const base = filters.flatMap((name) => (req.query[name] === undefined ? [] : [[name, req.query[name]] as [string, string]]));
  const uri = (n: number, extra: [string, string][] = []) => `${path}?${new URLSearchParams([...base, ["PageSize", String(size)], ["Page", String(n)], ...extra]).toString()}`;
  return {
    [key]: slice, end: slice.length ? start + slice.length - 1 : start, first_page_uri: uri(0),
    next_page_uri: start + size < items.length ? uri(number + 1, [["PageToken", `PA${String(start + size)}`]]) : null,
    page: number, page_size: size, previous_page_uri: number > 0 ? uri(number - 1) : null, start, uri: uri(number),
  };
}

function lookup(raw: string, fields: readonly string[], url: string) {
  const digits = raw.replace(/[\s().-]/g, "");
  const known: Readonly<Record<string, string>> = { "1": "US", "44": "GB", "33": "FR", "49": "DE", "61": "AU", "81": "JP", "52": "MX" };
  const code = digits.startsWith("+") ? Object.keys(known).find((c) => digits.slice(1).startsWith(c)) : undefined;
  const rest = code ? digits.slice(1 + code.length) : "";
  const problem = !/^\+\d+$/.test(digits) ? "NOT_A_NUMBER" : !code ? "INVALID_COUNTRY_CODE"
    : code === "1" ? rest.length < 10 ? "TOO_SHORT" : rest.length > 10 ? "TOO_LONG" : !/^[2-9]\d{2}[2-9]/.test(rest) ? "INVALID_BUT_POSSIBLE" : undefined
      : rest.length < 7 ? "TOO_SHORT" : rest.length > 12 ? "TOO_LONG" : undefined;
  const tollFree = code === "1" && ["800", "833", "844", "855", "866", "877", "888"].includes(rest.slice(0, 3));
  const last = Number(digits.at(-1));
  const type = tollFree ? "tollFree" : last <= 5 ? "mobile" : last <= 7 ? "landline" : last === 8 ? "nonFixedVoip" : "fixedVoip";
  const carrier = { mobile: "Example Wireless", landline: "Example Telephone Co", nonFixedVoip: "Sample Voice Cloud", fixedVoip: "Sample Cable Voice", tollFree: "Example Toll Free" }[type];
  const extras = ["caller_name", "sim_swap", "call_forwarding", "line_status", "line_type_intelligence", "identity_match", "reassigned_number",
    "sms_pumping_risk", "phone_number_quality_score", "pre_fill"];
  return {
    calling_country_code: code ?? null, country_code: code ? known[code] : null, phone_number: problem ? raw : digits,
    national_format: problem ? null : code === "1" ? national(digits) : `0${rest}`, valid: !problem, validation_errors: problem ? [problem] : [],
    ...Object.fromEntries(extras.map((field) => [field, null])),
    ...(fields.includes("line_type_intelligence") && !problem ? {
      line_type_intelligence: {
        carrier_name: carrier, error_code: null, mobile_country_code: type === "mobile" ? "310" : null, mobile_network_code: type === "mobile" ? "012" : null, type,
      },
    } : {}),
    url,
  };
}

function verificationJson(v: Verification, origin: string) {
  return {
    sid: v.sid, service_sid: v.serviceSid, account_sid: ACCOUNT, to: v.to, channel: v.channel, status: v.status, valid: v.status === "approved",
    lookup: { carrier: null }, amount: null, payee: null, send_code_attempts: v.sends, date_created: v.created, date_updated: v.updated, sna: null,
    url: `${origin}/v2/Services/${v.serviceSid}/Verifications/${v.sid}`,
  };
}

function serviceJson(s: Service, origin: string) {
  const url = `${origin}/v2/Services/${s.sid}`;
  return {
    sid: s.sid, account_sid: ACCOUNT, friendly_name: s.friendlyName, code_length: s.codeLength, lookup_enabled: false, psd2_enabled: false,
    skip_sms_to_landlines: false, dtmf_input_required: true, tts_name: null, do_not_share_warning_enabled: false, custom_code_enabled: false,
    default_template_sid: null, verify_event_subscription_enabled: false, date_created: s.created, date_updated: s.created, url,
    links: { verification_checks: `${url}/VerificationCheck`, verifications: `${url}/Verifications` },
  };
}

function gatherOf(document: string, base: string) {
  const tag = /<Gather\b([^>]*)>/i.exec(document)?.[1];
  if (tag === undefined) return null;
  const attr = (name: string) => new RegExp(`\\b${name}="([^"]*)"`, "i").exec(tag)?.[1];
  const action = loopbackUrl(new URL(attr("action") ?? base, base).href);
  return action ? { action, method: attr("method")?.toUpperCase() === "GET" ? "GET" : "POST" } : null;
}

const decodeXml = (text: string) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

export async function createTwilioEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<TwilioEmulatorState>> {
  return createFixtureServer<TwilioEmulatorState>({
    options,
    createInitial: seed,
    onControl: async (req, res, ctx) => {
      if (req.method !== "POST" || !["/__control/advance", "/__control/inbound"].includes(req.pathname)) return false;
      if (foreignHost(req, res)) return true;
      const state = ctx.getState();
      const body = asRecord(req.body) ?? {};
      const text = (name: string) => (typeof body[name] === "string" ? (body[name] as string) : undefined);
      const run = runner(state, ctx.namespace);
      const reply = (status: number, payload: object) => {
        sendJson(res, status, payload);
        return true;
      };
      if (req.pathname === "/__control/inbound") {
        const [from, to, message] = [text("From"), text("To"), text("Body") ?? ""];
        const number = state.numbers.find((n) => n.phoneNumber === to);
        if (!from || !e164.test(from) || !number) return reply(400, { ok: false, error: "Send From (E.164) and To (one of the account's IncomingPhoneNumbers)" });
        const inbound = run.message({ to: number.phoneNumber, from, body: message, direction: "inbound", media: 0, callback: null, status: "received" });
        if (!number.smsUrl) return reply(200, { ok: true, sid: inbound.sid, delivery: null, replies: [] });
        const delivery = await run.hook("message.received", number.smsUrl, number.smsMethod, {
          AccountSid: ACCOUNT, ApiVersion: API, Body: message, From: from, MessageSid: inbound.sid, NumMedia: "0", NumSegments: "1",
          SmsMessageSid: inbound.sid, SmsSid: inbound.sid, SmsStatus: "received", To: number.phoneNumber,
        });
        const ok = delivery.status !== null && delivery.status < 300;
        const replies = ok ? [...delivery.text.matchAll(/<Message\b[^>]*>([\s\S]*?)<\/Message>/gi)].map((m) => {
          const content = decodeXml((/<Body>([\s\S]*?)<\/Body>/i.exec(m[1] ?? "")?.[1] ?? m[1] ?? "").trim());
          return run.message({ to: from, from: number.phoneNumber, body: content, direction: "outbound-reply", media: 0, callback: null, status: "queued" }).sid;
        }) : [];
        return reply(200, { ok: true, sid: inbound.sid, delivery: logged(delivery), replies });
      }
      const sid = text("Sid") ?? "";
      const message = state.messages.find((m) => m.sid === sid);
      const call = state.calls.find((c) => c.sid === sid);
      const target = text("Status");
      const digits = text("Digits");
      if (message) {
        const path = target ? messagePath(message.status, target) : nextMessage[message.status] ? [nextMessage[message.status] ?? ""] : undefined;
        if (!path) return reply(409, { ok: false, error: `Message ${sid} cannot move from ${message.status} to ${target ?? "a next status"}` });
        for (const status of path) await settle(run.messageStatus(message, status));
        return reply(200, { ok: true, message: messageJson(message), deliveries: run.made });
      }
      if (!call) return reply(404, { ok: false, error: "Send Sid of a message or call in this namespace" });
      if (digits !== undefined) {
        if (call.status !== "in-progress" || !call.gather) return reply(409, { ok: false, error: "The call is not waiting in a <Gather>" });
        await settle(run.gathered(call, digits));
      } else {
        const path = callPath(call.status, target);
        if (!path) return reply(409, { ok: false, error: `Call ${sid} cannot move from ${call.status} to ${target ?? "a next status"}` });
        for (const status of path) if (!callTerminal.includes(call.status)) await settle(run.callStatus(call, status));
      }
      return reply(200, { ok: true, call: callJson(call), deliveries: run.made });
    },
    onRequest: async (req, res, ctx) => {
      if (foreignHost(req, res)) return;
      const login = credential(req.headers.authorization);
      if (!isMarker("twilio", req.method, req.pathname, "basic auth", login)) {
        return fail(res, 401, 20003, "Authenticate", { "www-authenticate": 'Basic realm="Twilio API"' });
      }
      const state = ctx.getState();
      const origin = `http://${req.headers.host ?? ""}`;
      const form: Form = new URLSearchParams(req.method === "POST" ? req.rawBody : "");
      const field = (name: string) => form.get(name) ?? undefined;
      const run = runner(state, ctx.namespace);
      const after = async (effects: readonly Effect[]) => settle(effects);
      const rest = /^\/2010-04-01\/Accounts\/([^/]+)\/(Messages|Calls|IncomingPhoneNumbers)(?:\/([^/.]+))?\.json$/.exec(req.pathname);
      if (rest) {
        const [, account, collection, id] = rest;
        if (account !== ACCOUNT) return missing(res, req.pathname);
        const base = `/${API}/Accounts/${ACCOUNT}/${collection ?? ""}.json`;
        if (collection === "Messages") {
          if (id === undefined && req.method === "GET") {
            const list = state.messages.filter((m) => (!req.query.To || m.to === req.query.To) && (!req.query.From || m.from === req.query.From) &&
              (!req.query.DateSent || (m.sent !== null && new Date(m.sent).toISOString().startsWith(req.query.DateSent))));
            return sendJson(res, 200, page(req, [...list].reverse().map(messageJson), "messages", base, ["To", "From", "DateSent"]));
          }
          if (id === undefined && req.method === "POST") {
            const [to, from, body] = [field("To"), field("From"), field("Body") ?? ""];
            const media = form.getAll("MediaUrl").length;
            const callback = field("StatusCallback");
            if (!to) return fail(res, 400, 21604, "A 'To' phone number is required.");
            if (field("MessagingServiceSid")) return fail(res, 400, 21701, `The Messaging Service Sid ${field("MessagingServiceSid") ?? ""} is invalid.`);
            if (!from) return fail(res, 400, 21603, "A 'From' phone number is required.");
            if (!e164.test(to)) return fail(res, 400, 21211, `Invalid 'To' Phone Number: ${to}`);
            if (!state.numbers.some((n) => n.phoneNumber === from)) {
              return fail(res, 400, 21606, `The From phone number ${from} is not a valid, SMS-capable inbound phone number or short code for your account.`);
            }
            if (to === from) return fail(res, 400, 21266, "'To' and 'From' number cannot be the same");
            if (!body && media === 0) return fail(res, 400, 21602, "Message body is required.");
            if (body.length > 1600) return fail(res, 400, 21617, "The concatenated message body exceeds the 1600 character limit.");
            if (callback !== undefined && !loopbackUrl(callback)) return fail(res, 400, 21609, "Invalid StatusCallback url");
            const message = run.message({ to, from, body, direction: "outbound-api", media, callback: callback ?? null, status: "queued" });
            return sendJson(res, 201, messageJson(message));
          }
          const message = state.messages.find((m) => m.sid === id);
          if (!message) return missing(res, req.pathname);
          if (req.method === "GET") {
            const next = nextMessage[message.status];
            const effects = next ? run.messageStatus(message, next) : [];
            sendJson(res, 200, messageJson(message));
            return after(effects);
          }
          if (req.method === "DELETE") {
            if (["queued", "sending", "accepted"].includes(message.status)) return fail(res, 400, 20009, "Cannot delete message because it is still in progress");
            state.messages = state.messages.filter((m) => m !== message);
            res.writeHead(204).end();
            return;
          }
          return missing(res, req.pathname);
        }
        if (collection === "Calls") {
          if (id === undefined && req.method === "GET") {
            const list = state.calls.filter((c) => (!req.query.To || c.to === req.query.To) && (!req.query.From || c.from === req.query.From) &&
              (!req.query.Status || c.status === req.query.Status));
            return sendJson(res, 200, page(req, [...list].reverse().map(callJson), "calls", base, ["To", "From", "Status"]));
          }
          if (id === undefined && req.method === "POST") {
            const [to, from, url, twiml, callback] = [field("To"), field("From"), field("Url"), field("Twiml"), field("StatusCallback")];
            if (!to) return fail(res, 400, 21201, "No 'To' number is specified");
            if (!from) return fail(res, 400, 21213, "No 'From' number is specified");
            if (!e164.test(to)) return fail(res, 400, 21217, `Phone number ${to} does not appear to be valid`);
            if (!state.numbers.some((n) => n.phoneNumber === from)) {
              return fail(res, 400, 21210, `The source phone number provided, ${from}, is not yet verified for your account. You may only make calls from phone numbers that you've verified or purchased from Twilio.`);
            }
            if (!url && !twiml) return fail(res, 400, 21205, "Url parameter is required.");
            if (url && !loopbackUrl(url)) return fail(res, 400, 21205, `Url is not a valid URL: ${url}`);
            if (callback !== undefined && !loopbackUrl(callback)) return fail(res, 400, 21609, "Invalid StatusCallback url");
            const events = form.getAll("StatusCallbackEvent").flatMap((e) => e.split(/\s+/)).filter(Boolean);
            const now = rfc2822();
            state.seq += 1;
            const call: Call = {
              sid: "CA" + stableHex(`${ctx.namespace}:CA:${String(state.seq)}`), to, from, callback: callback ?? null,
              callbackMethod: field("StatusCallbackMethod")?.toUpperCase() === "GET" ? "GET" : "POST", events: events.length ? events : ["completed"],
              url: url ?? null, method: field("Method")?.toUpperCase() === "GET" ? "GET" : "POST", twiml: twiml ?? null, status: "queued",
              created: now, updated: now, started: null, ended: null, sequence: 0, document: null, gather: null,
            };
            state.calls.push(call);
            sendJson(res, 201, callJson(call));
            return after(run.callEvent(call, "initiated"));
          }
          const call = state.calls.find((c) => c.sid === id);
          if (!call) return missing(res, req.pathname);
          if (req.method === "GET") {
            const next = ["queued", "ringing"].includes(call.status) ? callPath(call.status, undefined)?.[0] : undefined;
            const effects = next ? run.callStatus(call, next) : [];
            sendJson(res, 200, callJson(call));
            return after(effects);
          }
          if (req.method !== "POST") return missing(res, req.pathname);
          const [status, url, twiml] = [field("Status"), field("Url"), field("Twiml")];
          if (callTerminal.includes(call.status)) return fail(res, 400, 21220, "Call is not in-progress. Cannot redirect.");
          if (status !== undefined && status !== "canceled" && status !== "completed") return fail(res, 400, 21218, `Invalid Status: ${status}`);
          if (status === "canceled" && call.status === "in-progress") return sendJson(res, 200, callJson(call));
          if (status) {
            const effects = run.callStatus(call, call.status === "in-progress" ? "completed" : "canceled");
            sendJson(res, 200, callJson(call));
            return after(effects);
          }
          if (!url && !twiml) return sendJson(res, 200, callJson(call));
          if (url && !loopbackUrl(url)) return fail(res, 400, 21205, `Url is not a valid URL: ${url}`);
          if (call.status !== "in-progress") return fail(res, 400, 21220, "Call is not in-progress. Cannot redirect.");
          [call.url, call.twiml, call.method] = [url ?? null, url ? null : twiml ?? null, field("Method")?.toUpperCase() === "GET" ? "GET" : "POST"];
          sendJson(res, 200, callJson(call));
          return after([() => run.play(call)]);
        }
        if (id === undefined && req.method === "GET") {
          const list = state.numbers.filter((n) => !req.query.PhoneNumber || n.phoneNumber === req.query.PhoneNumber);
          return sendJson(res, 200, page(req, list.map(numberJson), "incoming_phone_numbers", base, ["PhoneNumber"]));
        }
        const number = state.numbers.find((n) => n.sid === id);
        if (!number) return missing(res, req.pathname);
        if (req.method === "GET") return sendJson(res, 200, numberJson(number));
        if (req.method !== "POST") return missing(res, req.pathname);
        const urls = { SmsUrl: field("SmsUrl"), VoiceUrl: field("VoiceUrl"), StatusCallback: field("StatusCallback") };
        for (const [name, value] of Object.entries(urls)) {
          if (value && !loopbackUrl(value)) return name === "StatusCallback" ? fail(res, 400, 21609, "Invalid StatusCallback url") : fail(res, 400, 21205, `Url is not a valid URL: ${value}`);
        }
        const method = (name: string, current: string) => (field(name) === undefined ? current : field(name)?.toUpperCase() === "GET" ? "GET" : "POST");
        if (urls.SmsUrl !== undefined) number.smsUrl = urls.SmsUrl || null;
        if (urls.VoiceUrl !== undefined) number.voiceUrl = urls.VoiceUrl || null;
        if (urls.StatusCallback !== undefined) number.statusCallback = urls.StatusCallback || null;
        [number.smsMethod, number.voiceMethod] = [method("SmsMethod", number.smsMethod), method("VoiceMethod", number.voiceMethod)];
        number.friendlyName = field("FriendlyName") ?? number.friendlyName;
        number.updated = rfc2822();
        return sendJson(res, 200, numberJson(number));
      }
      const lookupMatch = /^\/v2\/PhoneNumbers\/([^/]+)$/.exec(req.pathname);
      if (lookupMatch?.[1] && req.method === "GET") {
        const fields = (req.query.Fields ?? "").split(",").map((f) => f.trim()).filter(Boolean);
        const allowed = ["validation", "caller_name", "sim_swap", "call_forwarding", "line_status", "line_type_intelligence", "identity_match",
          "reassigned_number", "sms_pumping_risk", "phone_number_quality_score", "pre_fill"];
        const unknown = fields.find((f) => !allowed.includes(f));
        if (unknown) return fail(res, 400, 60200, `Invalid parameter \`Fields\`: ${unknown}`);
        const number = decodeURIComponent(lookupMatch[1]);
        return sendJson(res, 200, lookup(number, fields, `${origin}/v2/PhoneNumbers/${encodeURIComponent(number)}`));
      }
      if (req.pathname === "/v2/Services" && req.method === "POST") {
        const name = field("FriendlyName");
        const length = Number(field("CodeLength") ?? 6);
        if (!name) return fail(res, 400, 60200, "Invalid parameter: FriendlyName");
        if (!Number.isInteger(length) || length < 4 || length > 10) return fail(res, 400, 60200, "Invalid parameter: CodeLength");
        state.seq += 1;
        const service: Service = { sid: "VA" + stableHex(`${ctx.namespace}:VA:${String(state.seq)}`), friendlyName: name, codeLength: length, created: iso() };
        state.services.push(service);
        return sendJson(res, 201, serviceJson(service, origin));
      }
      const verify = /^\/v2\/Services\/([^/]+)(?:\/(Verifications|VerificationCheck)(?:\/([^/]+))?)?$/.exec(req.pathname);
      const service = state.services.find((s) => s.sid === verify?.[1]);
      if (!verify) return missing(res, req.pathname);
      if (!service) return missing(res, req.pathname);
      const [, , kind, vid] = verify;
      if (kind === undefined) return req.method === "GET" ? sendJson(res, 200, serviceJson(service, origin)) : missing(res, req.pathname);
      const pending = (match: (v: Verification) => boolean) => state.verifications.find((v) => v.serviceSid === service.sid && v.status === "pending" && match(v));
      if (kind === "Verifications" && vid === undefined && req.method === "POST") {
        const [to, channel] = [field("To"), field("Channel")];
        if (!to) return fail(res, 400, 60200, "Invalid parameter: To");
        if (!channel || !channels.includes(channel)) return fail(res, 400, 60200, "Invalid parameter: Channel");
        if (channel === "email" ? !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to) : !e164.test(to)) return fail(res, 400, 60200, `Invalid parameter \`To\`: ${to}`);
        const now = iso();
        state.seq += 1;
        const attempt = { attempt_sid: "VL" + stableHex(`${ctx.namespace}:VL:${String(state.seq)}`), channel, time: now };
        const existing = pending((v) => v.to === to);
        if (existing) {
          if (existing.sends.length >= 5) return fail(res, 429, 60203, "Max send attempts reached");
          existing.sends.push(attempt);
          [existing.channel, existing.updated] = [channel, now];
          return sendJson(res, 201, verificationJson(existing, origin));
        }
        const verification: Verification = {
          sid: "VE" + stableHex(`${ctx.namespace}:VE:${String(state.seq)}`), serviceSid: service.sid, to, channel, status: "pending",
          sends: [attempt], checks: 0, created: now, updated: now,
        };
        state.verifications.push(verification);
        return sendJson(res, 201, verificationJson(verification, origin));
      }
      if (kind === "Verifications" && vid !== undefined) {
        const verification = pending((v) => v.sid === vid);
        if (!verification) return missing(res, req.pathname);
        if (req.method === "GET") return sendJson(res, 200, verificationJson(verification, origin));
        if (req.method !== "POST") return missing(res, req.pathname);
        const status = field("Status");
        if (status !== "canceled" && status !== "approved") return fail(res, 400, 60200, "Invalid parameter: Status");
        [verification.status, verification.updated] = [status, iso()];
        return sendJson(res, 200, verificationJson(verification, origin));
      }
      if (kind === "VerificationCheck" && req.method === "POST") {
        const [code, to, sid] = [field("Code"), field("To"), field("VerificationSid")];
        if (!code) return fail(res, 400, 60200, "Invalid parameter: Code");
        if (!to && !sid) return fail(res, 400, 60200, "Either a 'To' or a 'VerificationSid' must be specified");
        const verification = pending((v) => (sid ? v.sid === sid : v.to === to));
        if (!verification) return missing(res, `/Services/${service.sid}/VerificationCheck`);
        if (verification.checks >= 5) return fail(res, 429, 60202, "Max check attempts reached");
        verification.updated = iso();
        if (code === verifyTestCode(service.codeLength)) verification.status = "approved";
        else verification.checks += 1;
        const { sid: vsid, serviceSid, channel, status, created, updated } = verification;
        return sendJson(res, 200, {
          sid: vsid, service_sid: serviceSid, account_sid: ACCOUNT, to: verification.to, channel, status, valid: status === "approved",
          amount: null, payee: null, date_created: created, date_updated: updated, sna_attempts_error_codes: [],
        });
      }
      return missing(res, req.pathname);
    },
  });
}

const nextMessage: Readonly<Record<string, string>> = { queued: "sent", sent: "delivered" };

function messagePath(from: string, to: string): string[] | undefined {
  if (from === "queued" && (to === "sent" || to === "failed")) return [to];
  if (to === "delivered" || to === "undelivered") return from === "queued" ? ["sent", to] : from === "sent" ? [to] : undefined;
  return undefined;
}

function callPath(from: string, to: string | undefined): string[] | undefined {
  const progress = ["queued", "ringing", "in-progress", "completed"];
  const at = progress.indexOf(from);
  if (at < 0 || from === "completed") return undefined;
  if (to === undefined) return [progress[at + 1] ?? ""];
  if (["busy", "no-answer", "failed", "canceled"].includes(to)) return at < 2 ? [to] : undefined;
  const end = progress.indexOf(to);
  return end > at ? progress.slice(at + 1, end + 1) : undefined;
}

async function settle(effects: readonly Effect[]) {
  for (const effect of effects) await effect();
}

function runner(state: TwilioEmulatorState, namespace: string) {
  const made: Delivery[] = [];
  const record = (delivery: Delivered) => {
    made.push(logged(delivery));
    state.deliveries = [...state.deliveries, logged(delivery)].slice(-200);
    return delivery;
  };
  const hook = async (event: string, url: string, method: string, params: Record<string, string>) => {
    const pairs = Object.entries(params);
    const get = method === "GET";
    const target = new URL(url);
    if (get) for (const [k, v] of pairs) target.searchParams.append(k, v);
    const signed = get ? target.href : url;
    return record(await deliver(event, signed, {
      method: get ? "GET" : "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=utf-8", "user-agent": "TwilioProxy/1.1",
        "x-twilio-signature": twilioSignature(twilioAccount.authToken, signed, get ? [] : pairs),
        "i-twilio-idempotency-token": stableUuid(`${namespace}:${event}:${JSON.stringify(params)}`),
      },
      ...(get ? {} : { body: new URLSearchParams(pairs).toString() }),
    }));
  };
  const message = (fields: Omit<Message, "sid" | "created" | "updated" | "sent" | "errorCode">): Message => {
    state.seq += 1;
    const now = rfc2822();
    const created: Message = { ...fields, sid: "SM" + stableHex(`${namespace}:SM:${String(state.seq)}`), created: now, updated: now, sent: null, errorCode: null };
    state.messages.push(created);
    return created;
  };
  const messageStatus = (m: Message, status: string): Effect[] => {
    const now = rfc2822();
    [m.status, m.updated] = [status, now];
    if (status === "sent") m.sent = now;
    if (status === "failed" || status === "undelivered") m.errorCode = status === "failed" ? 30008 : 30003;
    const callback = m.callback;
    if (!callback) return [];
    return [async () => {
      await hook(`message.${status}`, callback, "POST", {
        AccountSid: ACCOUNT, ApiVersion: API, From: m.from, MessageSid: m.sid, MessageStatus: status, SmsSid: m.sid, SmsStatus: status, To: m.to,
        ...(m.errorCode === null ? {} : { ErrorCode: String(m.errorCode) }),
      });
    }];
  };
  const params = (c: Call): Record<string, string> => ({
    AccountSid: ACCOUNT, ApiVersion: API, CallSid: c.sid, CallStatus: c.status, Called: c.to, Caller: c.from, Direction: "outbound-api", From: c.from, To: c.to,
  });
  const callEvent = (c: Call, event: string): Effect[] => {
    const callback = c.callback;
    if (!callback || !c.events.includes(event)) return [];
    c.sequence += 1;
    const extra: Record<string, string> = event === "completed" ? { CallDuration: callJson(c).duration ?? "0", Duration: String(Math.ceil(Number(callJson(c).duration ?? 0) / 60)) } : {};
    const snapshot = {
      ...params(c), CallStatus: event === "initiated" ? "initiated" : c.status, CallbackSource: "call-progress-events",
      SequenceNumber: String(c.sequence - 1), Timestamp: rfc2822(), ...extra,
    };
    return [async () => { await hook(`call.${event}`, callback, c.callbackMethod, snapshot); }];
  };
  const callStatus = (c: Call, status: string): Effect[] => {
    const now = Date.now();
    [c.status, c.updated] = [status, rfc2822(new Date(now))];
    if (status === "in-progress") c.started = now;
    if (callTerminal.includes(status)) [c.ended, c.gather] = [now, null];
    const event = status === "ringing" ? "ringing" : status === "in-progress" ? "answered" : callTerminal.includes(status) ? "completed" : undefined;
    return [...(event ? callEvent(c, event) : []), ...(status === "in-progress" ? [() => play(c)] : [])];
  };
  const interpret = async (c: Call, document: string | null, base: string | null) => {
    if (c.status !== "in-progress") return;
    c.document = document;
    c.gather = document && base ? gatherOf(document, base) : null;
    if (document !== null && (c.gather || /<(?:Dial|Pause|Record|Connect|Enqueue)\b/i.test(document))) return;
    await settle(callStatus(c, "completed"));
  };
  const play = async (c: Call): Promise<void> => {
    if (c.twiml !== null || c.url === null) return interpret(c, c.twiml, null);
    const delivered = await hook("call.twiml", c.url, c.method, params(c));
    await interpret(c, delivered.status !== null && delivered.status < 300 ? delivered.text : null, c.url);
  };
  const gathered = (c: Call, digits: string): Effect[] => {
    const gather = c.gather;
    if (!gather) return [];
    return [async () => {
      const delivered = await hook("call.gather", gather.action, gather.method, { ...params(c), Digits: digits, FinishedOnKey: "" });
      await interpret(c, delivered.status !== null && delivered.status < 300 ? delivered.text : null, gather.action);
    }];
  };
  return { made, hook, message, messageStatus, callEvent, callStatus, play, gathered };
}
