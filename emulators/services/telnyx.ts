import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asNumber, asRecord, asString, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { deliver, foreignHost, logged, loopbackUrl, stableHex, stableUuid, type Delivery } from "./webhooks.ts";

interface Application {
  readonly id: string;
  name: string;
  webhookUrl: string | null;
  readonly created: string;
  updated: string;
}

interface Gather {
  readonly min: number;
  readonly max: number;
  readonly valid: string;
  readonly terminating: string;
}

interface Call {
  readonly callControlId: string;
  readonly legId: string;
  readonly sessionId: string;
  readonly connectionId: string;
  readonly from: string;
  readonly to: string;
  readonly direction: "incoming" | "outgoing";
  state: "parked" | "bridging" | "answered" | "hangup";
  clientState: string | null;
  webhookUrl: string | null;
  readonly started: string;
  ended: string | null;
  readonly commands: string[];
  gather: Gather | null;
  readonly transferOf: string | null;
}

export interface TelnyxEmulatorState {
  seq: number;
  applications: Application[];
  calls: Call[];
  deliveries: Delivery[];
}

type Body = Record<string, unknown>;
type Effect = () => Promise<void>;
type Refusal = readonly [status: number, code: string, title: string, detail: string, pointer?: string];

const signingKey = createPrivateKey({
  key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), createHash("sha256").update("sim-telnyx-webhook-signing-key").digest()]),
  format: "der",
  type: "pkcs8",
});
export const telnyxPublicKey = createPublicKey(signingKey).export({ format: "der", type: "spki" }).subarray(-32).toString("base64");

const SEEDED = "2026-01-05T09:00:00.000Z";
const address = /^(?:\+[1-9]\d{6,14}|sips?:[^\s@]+@[^\s]+)$/;
const isBase64 = (value: string) => /^[A-Za-z0-9+/]*={0,2}$/.test(value) && value.length % 4 === 0;
const required = (field: string): Refusal => [422, "10004", "Missing required parameter", `The '${field}' parameter is required.`, `/${field}`];

const refuse = (res: ServerResponse, [status, code, title, detail, pointer]: Refusal) =>
  sendJson(res, status, { errors: [{ code, title, detail, ...(pointer ? { source: { pointer } } : {}), meta: { url: `https://developers.telnyx.com/api/errors/${code}` } }] });

function applicationJson(a: Application) {
  return {
    record_type: "call_control_application", id: a.id, application_name: a.name, webhook_event_url: a.webhookUrl ?? "", webhook_event_failover_url: "",
    webhook_api_version: "2", webhook_timeout_secs: null, active: true, anchorsite_override: "Latency", dtmf_type: "RFC 2833",
    first_command_timeout: false, first_command_timeout_secs: 10, created_at: a.created, updated_at: a.updated,
  };
}

function callJson(c: Call) {
  const end = c.ended ? Date.parse(c.ended) : Date.now();
  return {
    record_type: "call", call_session_id: c.sessionId, call_leg_id: c.legId, call_control_id: c.callControlId, is_alive: c.state !== "hangup",
    client_state: c.clientState, call_duration: Math.max(0, Math.round((end - Date.parse(c.started)) / 1000)), start_time: c.started,
    ...(c.ended ? { end_time: c.ended } : {}),
  };
}

const isRefusal = (value: Gather | Refusal): value is Refusal => Array.isArray(value);

function gatherOf(body: Body): Gather | Refusal {
  const min = asNumber(body.minimum_digits) ?? 1;
  const max = asNumber(body.maximum_digits) ?? 128;
  const valid = asString(body.valid_digits) ?? "0123456789#*";
  const terminating = asString(body.terminating_digit) ?? "#";
  if (!Number.isInteger(min) || min < 1 || min > 128) return [422, "90022", "Invalid value for minimum_digits", "The 'minimum_digits' parameter must be an 'integer' with a minimum value of 1 and a maximum value of 128.", "/minimum_digits"];
  if (!Number.isInteger(max) || max < 1 || max > 128) return [422, "90023", "Invalid value for maximum_digits", "The 'maximum_digits' parameter must be an 'integer' with a minimum value of 1 and a maximum value of 128.", "/maximum_digits"];
  if (!/^[0-9*#]+$/.test(valid)) return [422, "90008", "Invalid value for valid_digits", "The 'valid_digits' parameter must be a 'string' with a value of 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, *, or #.", "/valid_digits"];
  if (!/^[0-9*#]?$/.test(terminating)) return [422, "90007", "Invalid value for terminating_digit", "The 'terminating_digit' parameter must be a 'string' with a value of 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, *, #, or ''", "/terminating_digit"];
  return { min, max, valid, terminating };
}

function speech(body: Body): Refusal | undefined {
  const payload = asString(body.payload);
  if (payload === undefined) return required("payload");
  if (payload.length < 1 || payload.length > 5000) return [422, "90010", "Invalid value for payload", "The 'payload' parameter should contain between 1 and 5000 characters.", "/payload"];
  if (!asString(body.voice)) return required("voice");
  if (body.payload_type !== undefined && body.payload_type !== "text" && body.payload_type !== "ssml") {
    return [422, "90011", "Invalid value for payload_type", "The 'payload_type' parameter must be of type 'string' with a value of either text or ssml.", "/payload_type"];
  }
  return undefined;
}

export async function createTelnyxEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<TelnyxEmulatorState>> {
  return createFixtureServer<TelnyxEmulatorState>({
    options,
    createInitial: () => ({
      seq: 0,
      applications: [{ id: "2000000000000000001", name: "Sample voice app", webhookUrl: null, created: SEEDED, updated: SEEDED }],
      calls: [],
      deliveries: [],
    }),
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
        const [from, to] = [asString(body.from), asString(body.to)];
        const app = state.applications.find((a) => a.id === (asString(body.connection_id) ?? state.applications[0]?.id));
        if (!from || !to || !address.test(from) || !address.test(to) || !app) return reply(400, { ok: false, error: "Send from and to (+E.164) and an existing connection_id" });
        const call = run.call({ connectionId: app.id, from, to, direction: "incoming", webhookUrl: null, clientState: null, transferOf: null });
        await settle(run.emit(call, "call.initiated"));
        return reply(200, { ok: true, call: callJson(call), deliveries: run.made });
      }
      const call = state.calls.find((c) => c.callControlId === asString(body.call_control_id));
      const event = asString(body.event);
      if (!call) return reply(404, { ok: false, error: "Send call_control_id of a call in this namespace" });
      if (call.state === "hangup") return reply(409, { ok: false, error: "The call has already ended" });
      if (event === "answered") {
        if (call.direction !== "outgoing" || call.state !== "bridging") return reply(409, { ok: false, error: "Only a dialed call that is still ringing can be answered by the far end" });
        call.state = "answered";
        const other = state.calls.find((c) => c.callControlId === call.transferOf);
        await settle([...run.emit(call, "call.answered"), ...(other ? [...run.emit(other, "call.bridged"), ...run.emit(call, "call.bridged")] : [])]);
      } else if (event === "hangup") {
        await settle(run.hangup(call, asString(body.hangup_cause) ?? "normal_clearing", "callee"));
      } else if (event === "gather") {
        const gather = call.gather;
        if (!gather) return reply(409, { ok: false, error: "The call has no gather in progress" });
        const raw = asString(body.digits);
        const digits = raw === undefined ? "" : gather.terminating && raw.endsWith(gather.terminating) ? raw.slice(0, -1) : raw;
        const status = raw === undefined ? "timeout" : digits.length >= gather.min && digits.length <= gather.max && [...digits].every((d) => gather.valid.includes(d)) ? "valid" : "invalid";
        call.gather = null;
        await settle(run.emit(call, "call.gather.ended", { digits, status }));
      } else {
        return reply(400, { ok: false, error: "Send event answered, hangup or gather" });
      }
      return reply(200, { ok: true, call: callJson(call), deliveries: run.made });
    },
    onRequest: async (req, res, ctx) => {
      if (foreignHost(req, res)) return;
      if (!isMarker("telnyx", req.method, req.pathname, "authorization", req.headers.authorization)) {
        return refuse(res, [401, "10009", "Authentication failed", "The required authentication headers were either invalid or not included in the request."]);
      }
      const state = ctx.getState();
      const run = runner(state, ctx.namespace);
      const notFound = () => refuse(res, [404, "10005", "Resource not found", "The requested resource or URL could not be found."]);
      const body: Body = asRecord(req.body) ?? {};
      if (["POST", "PATCH"].includes(req.method) && req.rawBody.trim() && !asRecord(req.body)) {
        return refuse(res, [400, "10015", "Bad Request", "The request failed because it was not well-formed."]);
      }
      const clientState = asString(body.client_state);
      if (clientState !== undefined && !isBase64(clientState)) {
        return refuse(res, [422, "90017", "Invalid value for client_state", "The 'client_state' parameter must be a valid base64 string.", "/client_state"]);
      }
      const webhook = body.webhook_url ?? body.webhook_event_url;
      if (webhook !== undefined && webhook !== "" && !loopbackUrl(webhook)) {
        const field = body.webhook_url === undefined ? "webhook_event_url" : "webhook_url";
        return refuse(res, [422, "10015", "Bad Request", `Invalid value for ${field}: the emulator only delivers to loopback URLs.`, `/${field}`]);
      }
      const apps = /^\/v2\/call_control_applications(?:\/([^/]+))?$/.exec(req.pathname);
      if (apps) {
        const id = apps[1];
        if (id === undefined && req.method === "GET") {
          return sendJson(res, 200, { data: state.applications.map(applicationJson), meta: { page_number: 1, page_size: 20, total_pages: 1, total_results: state.applications.length } });
        }
        if (id === undefined && req.method === "POST") {
          const name = asString(body.application_name);
          if (!name) return refuse(res, required("application_name"));
          if (!asString(body.webhook_event_url)) return refuse(res, required("webhook_event_url"));
          state.seq += 1;
          const now = new Date().toISOString();
          const app: Application = { id: String(BigInt("0x" + stableHex(`${ctx.namespace}:app:${String(state.seq)}`, 15))), name, webhookUrl: loopbackUrl(body.webhook_event_url) ?? null, created: now, updated: now };
          state.applications.push(app);
          return sendJson(res, 201, { data: applicationJson(app) });
        }
        const app = state.applications.find((a) => a.id === id);
        if (!app) return notFound();
        if (req.method === "GET") return sendJson(res, 200, { data: applicationJson(app) });
        if (req.method !== "PATCH") return notFound();
        app.name = asString(body.application_name) ?? app.name;
        if (body.webhook_event_url !== undefined) app.webhookUrl = loopbackUrl(body.webhook_event_url) ?? null;
        app.updated = new Date().toISOString();
        return sendJson(res, 200, { data: applicationJson(app) });
      }
      if (req.pathname === "/v2/calls" && req.method === "POST") {
        for (const field of ["connection_id", "to", "from"]) if (!asString(body[field])) return refuse(res, required(field));
        const [connectionId, to, from] = [String(body.connection_id), String(body.to), String(body.from)];
        for (const [field, value] of [["to", to], ["from", from]]) {
          if (!address.test(value ?? "")) return refuse(res, [422, "10016", "Phone number must be in +E.164 format", "The specified phone number parameter must be in +E.164 format.", `/${field ?? ""}`]);
        }
        if (!state.applications.some((a) => a.id === connectionId)) {
          return refuse(res, [422, "10015", "Bad Request", "Invalid value for connection_id (Call Control App ID).", "/connection_id"]);
        }
        const call = run.call({ connectionId, from, to, direction: "outgoing", webhookUrl: loopbackUrl(body.webhook_url) ?? null, clientState: clientState ?? null, transferOf: null });
        sendJson(res, 200, { data: { ...callJson(call), is_alive: false } });
        return settle(run.emit(call, "call.initiated"));
      }
      const calls = /^\/v2\/calls\/([^/]+)(?:\/actions\/([a-z_]+))?$/.exec(req.pathname);
      if (!calls) return notFound();
      const [, id, action] = calls;
      const call = state.calls.find((c) => c.callControlId === decodeURIComponent(id ?? ""));
      if (action === undefined) return req.method === "GET" && call ? sendJson(res, 200, { data: callJson(call) }) : notFound();
      if (req.method !== "POST" || !["answer", "hangup", "speak", "gather_using_speak", "playback_start", "transfer"].includes(action)) return notFound();
      if (!call) return refuse(res, [422, "90015", "Invalid Call Control ID", "The provided call_control_id was not valid."]);
      if (call.state === "hangup") return refuse(res, [422, "90018", "Call has already ended", "This call is no longer active and can't receive commands."]);
      const commandId = asString(body.command_id);
      const ok = () => sendJson(res, 200, { data: { result: "ok" } });
      if (commandId !== undefined && call.commands.includes(commandId)) return ok();
      const answered = call.state === "answered";
      const notAnswered: Refusal = [422, "90034", "Call has not been answered yet", "This call can't receive this command because it has not been answered yet."];
      let effects: Effect[] = [];
      const adopt = () => {
        if (clientState !== undefined) call.clientState = clientState;
      };
      if (action === "answer") {
        if (call.direction === "outgoing") return refuse(res, [422, "90102", "Command is invalid", "Call answer command cannot be issued for outbound calls."]);
        if (answered) return refuse(res, [422, "90102", "Command is invalid", "Call has already been answered."]);
        call.state = "answered";
        call.webhookUrl = loopbackUrl(body.webhook_url) ?? call.webhookUrl;
        adopt();
        effects = run.emit(call, "call.answered");
      } else if (action === "hangup") {
        adopt();
        effects = run.hangup(call, "normal_clearing", "caller");
      } else if (action === "speak" || action === "gather_using_speak") {
        if (!answered) return refuse(res, notAnswered);
        const problem = speech(body);
        if (problem) return refuse(res, problem);
        const gather = action === "gather_using_speak" ? gatherOf(body) : null;
        if (gather && isRefusal(gather)) return refuse(res, gather);
        call.gather = gather ?? call.gather;
        adopt();
        effects = gather ? [] : [...run.emit(call, "call.speak.started"), ...run.emit(call, "call.speak.ended", { status: "completed" })];
      } else if (action === "playback_start") {
        if (!answered) return refuse(res, notAnswered);
        const media = asString(body.audio_url) ?? asString(body.media_name);
        if (!media) return refuse(res, required("audio_url"));
        adopt();
        const detail = { media_url: asString(body.audio_url) ?? null, media_name: asString(body.media_name) ?? null, overlay: body.overlay === true };
        effects = [...run.emit(call, "call.playback.started", detail), ...run.emit(call, "call.playback.ended", { ...detail, status: "completed" })];
      } else {
        const to = asString(body.to);
        if (!to) return refuse(res, required("to"));
        if (!address.test(to)) return refuse(res, [422, "10016", "Phone number must be in +E.164 format", "The specified phone number parameter must be in +E.164 format.", "/to"]);
        const leg = run.call({
          connectionId: call.connectionId, from: asString(body.from) ?? call.to, to, direction: "outgoing",
          webhookUrl: loopbackUrl(body.webhook_url) ?? call.webhookUrl, clientState: clientState ?? null, transferOf: call.callControlId,
        });
        effects = run.emit(leg, "call.initiated");
      }
      if (commandId !== undefined) call.commands.push(commandId);
      ok();
      return settle(effects);
    },
  });
}

async function settle(effects: readonly Effect[]) {
  for (const effect of effects) await effect();
}

function runner(state: TelnyxEmulatorState, namespace: string) {
  const made: Delivery[] = [];
  const call = (fields: Pick<Call, "connectionId" | "from" | "to" | "direction" | "webhookUrl" | "clientState" | "transferOf">): Call => {
    state.seq += 1;
    const seed = `${namespace}:call:${String(state.seq)}`;
    const created: Call = {
      ...fields, callControlId: "v3:" + Buffer.from(stableHex(seed, 40), "hex").toString("base64url"), legId: stableUuid(`${seed}:leg`),
      sessionId: stableUuid(`${seed}:session`), state: fields.direction === "incoming" ? "parked" : "bridging", started: new Date().toISOString(),
      ended: null, commands: [], gather: null,
    };
    state.calls.push(created);
    return created;
  };
  const emit = (c: Call, event: string, extra: Record<string, unknown> = {}): Effect[] => {
    const url = c.webhookUrl ?? state.applications.find((a) => a.id === c.connectionId)?.webhookUrl ?? null;
    state.seq += 1;
    const id = stableUuid(`${namespace}:event:${String(state.seq)}`);
    const payload = {
      call_control_id: c.callControlId, call_leg_id: c.legId, call_session_id: c.sessionId, client_state: c.clientState, connection_id: c.connectionId,
      from: c.from, to: c.to, ...(event === "call.initiated" ? { direction: c.direction, state: c.state, caller_id_name: c.from, calling_party_type: "pstn", start_time: c.started } : {}),
      ...(event === "call.answered" ? { start_time: c.started } : {}), ...extra,
    };
    return [async () => {
      if (!url) {
        const skipped = { event, url: "", status: null, error: "NoWebhookUrl" };
        made.push(skipped);
        state.deliveries = [...state.deliveries, skipped].slice(-200);
        return;
      }
      const body = JSON.stringify({ data: { record_type: "event", event_type: event, id, occurred_at: new Date().toISOString(), payload }, meta: { attempt: 1, delivered_to: url } });
      const timestamp = String(Math.floor(Date.now() / 1000));
      const delivery = logged(await deliver(event, url, {
        method: "POST",
        headers: {
          "content-type": "application/json", "user-agent": "telnyx-webhooks",
          "telnyx-timestamp": timestamp, "telnyx-signature-ed25519": sign(null, Buffer.from(`${timestamp}|${body}`), signingKey).toString("base64"),
        },
        body,
      }));
      made.push(delivery);
      state.deliveries = [...state.deliveries, delivery].slice(-200);
    }];
  };
  const hangup = (c: Call, cause: string, source: string): Effect[] => {
    c.state = "hangup";
    c.ended = new Date().toISOString();
    const pending = c.gather;
    c.gather = null;
    return [
      ...(pending ? emit(c, "call.gather.ended", { digits: "", status: "call_hangup" }) : []),
      ...emit(c, "call.hangup", { start_time: c.started, end_time: c.ended, state: "hangup", hangup_cause: cause, hangup_source: source, sip_hangup_cause: cause === "normal_clearing" ? "200" : "unspecified", call_quality_stats: null }),
    ];
  };
  return { made, call, emit, hangup };
}
