import { createFixtureServer } from "../data/fixture-server.ts";
import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import {
  asNumber,
  asRecord,
  asString,
  bearerToken,
  sendJson,
  sendSseStream,
  type EmulatorOptions,
  type ParsedRequest,
  type RunningEmulator,
  type SseEnvelope,
} from "vibestack/emulate";

interface ScriptableState {
  scriptedReplies: string[];
}

interface ChatCompletionPayload {
  readonly id: string;
  readonly model: string;
  readonly reply: string;
  readonly created: number;
  readonly stream: boolean;
  readonly prompt: string;
  readonly extraFields?: Readonly<Record<string, unknown>>;
  readonly extraUsage?: Readonly<Record<string, unknown>>;
  readonly extraHeaders?: Readonly<Record<string, string>>;
}

export function requestOrigin(req: ParsedRequest): string {
  const proto = req.headers["x-forwarded-proto"]?.split(",")[0]?.trim() || "http";
  return req.headers.host ? `${proto}://${req.headers.host}` : req.url.origin;
}

export function requestCorsHeaders(req: ParsedRequest): Record<string, string> {
  const origin = req.headers.origin;
  if (!origin) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-credentials": "true",
    "access-control-expose-headers": "Retry-After, Content-Type, ETag, X-Eliza-Admission, X-Vibestack-Namespace",
    vary: "Origin",
  };
}

export function formatEmulatedReply(reply: string, responseFormat: unknown): string {
  const formatType = asString(asRecord(responseFormat)?.type);
  if (formatType !== "json_object") return reply;
  const trimmed = reply.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (asRecord(parsed)) return trimmed;
    } catch {
      return JSON.stringify({ text: reply, isQuestion: trimmed.endsWith("?"), answers: [], actions: [] });
    }
  }
  return JSON.stringify({ text: reply, isQuestion: trimmed.endsWith("?"), answers: [], actions: [] });
}

export function handleScriptControl(
  req: ParsedRequest,
  res: ServerResponse,
  ctx: { getState(): ScriptableState },
): boolean {
  if (req.pathname !== "/__control/script" || req.method !== "POST") return false;
  const body = asRecord(req.body);
  const replies = Array.isArray(body?.replies)
    ? body.replies.filter((item): item is string => typeof item === "string")
    : [];
  ctx.getState().scriptedReplies = [...replies];
  sendJson(res, 200, { ok: true, queued: replies.length });
  return true;
}

export async function sendChatCompletionResponse(res: ServerResponse, payload: ChatCompletionPayload): Promise<void> {
  const { id, model, reply, created, stream, prompt } = payload;
  if (stream) {
    const words = reply.split(" ");
    const frames: SseEnvelope[] = words.map((word, idx) => ({
      data: {
        id,
        object: "chat.completion.chunk",
        created,
        model,
        choices: [
          {
            index: 0,
            delta: {
              ...(idx === 0 ? { role: "assistant" } : {}),
              content: idx === 0 ? word : ` ${word}`,
            },
            finish_reason: null,
          },
        ],
      },
    }));
    frames.push({
      data: {
        id,
        object: "chat.completion.chunk",
        created,
        model,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      },
    });
    await sendSseStream(res, frames, {
      doneSentinel: true,
      ...(payload.extraHeaders ? { extraHeaders: payload.extraHeaders } : {}),
    });
    return;
  }

  sendJson(
    res,
    200,
    {
      id,
      object: "chat.completion",
      created,
      model,
      choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: Math.max(1, prompt.length),
        completion_tokens: Math.max(1, reply.length),
        total_tokens: Math.max(2, prompt.length + reply.length),
        ...payload.extraUsage,
      },
      ...payload.extraFields,
    },
    payload.extraHeaders,
  );
}

export function readFormOrJson(json: unknown, rawBody: string): Record<string, string> {
  const out: Record<string, string> = {};
  const rec = asRecord(json);
  if (rec) {
    for (const [k, v] of Object.entries(rec)) {
      if (typeof v === "string") out[k] = v;
      else if (typeof v === "number" || typeof v === "boolean") out[k] = String(v);
    }
    return out;
  }
  const params = new URLSearchParams(rawBody);
  for (const [k, v] of params.entries()) out[k] = v;
  return out;
}

export type RideDispatchStatus =
  | "dispatched"
  | "en_route"
  | "arrived"
  | "in_progress"
  | "completed"
  | "cancelled";

export interface RideQuoteRecord {
  readonly quoteRef: string;
  readonly fareCents: number;
  readonly fareMaxCents: number;
  readonly pickupEtaMin: number;
  readonly expiresAt: string;
  readonly mobility: string;
}

export interface RideDispatchTrip {
  readonly trip_id: string;
  readonly tripRef: string;
  readonly id: string;
  readonly provider: string;
  readonly idempotencyKey?: string;
  readonly quoteRef?: string;
  readonly pickupTimeMin: number;
  readonly mobilityClass: string;
  readonly driverNote: string;
  readonly driverName: string;
  readonly carModel: string;
  readonly plate: string;
  readonly driver?: {
    readonly firstName: string;
    readonly carModel: string;
    readonly plate: string;
  };
  fareCents?: number;
  etaMin: number;
  status: RideDispatchStatus;
  readonly createdAt: string;
  cancelledAt?: string;
}

export interface IdempotentRecordEntry {
  readonly id: string;
  readonly fingerprint: string;
}

export interface RideDispatchEmulatorState {
  seq: number;
  trips: Record<string, RideDispatchTrip>;
  quotes: Record<string, RideQuoteRecord>;
  byIdempotencyKey: Record<string, IdempotentRecordEntry>;
}

export interface RideDispatchEmulatorOptions extends EmulatorOptions {
  readonly requireAuth?: boolean;
}

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableSerialize(v)}`).join(",")}}`;
}

export function idempotencyFingerprint(scope: string, payload: unknown): string {
  return createHash("sha256").update(`${scope}|${stableSerialize(payload)}`, "utf8").digest("hex");
}

export function readIdempotencyKey(req: ParsedRequest): string | undefined {
  const raw = req.headers["idempotency-key"] ?? req.headers["x-uber-idempotency-key"];
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : undefined;
}

export function replayIdempotentRecord<T extends object>(
  res: ServerResponse,
  idempotencyKey: string | undefined,
  fingerprint: string,
  byKey: Record<string, IdempotentRecordEntry>,
  records: Record<string, T>,
): boolean {
  const entry = idempotencyKey ? byKey[idempotencyKey] : undefined;
  if (!entry) return false;
  if (entry.fingerprint !== fingerprint) {
    sendJson(res, 409, {
      error: "idempotency_conflict",
      idempotencyKey,
      message: "Idempotency-Key was already used with a different request payload or endpoint",
    });
    return true;
  }
  const existing = records[entry.id];
  if (!existing) return false;
  sendJson(res, 200, { ...existing, idempotentReplay: true });
  return true;
}

export function requireBearerAuth(
  req: ParsedRequest,
  res: ServerResponse,
  required: boolean | undefined,
  errorBody: unknown,
): boolean {
  if (!required || bearerToken(req.headers)) return false;
  sendJson(res, 401, errorBody);
  return true;
}

export function handleModelsList(
  req: ParsedRequest,
  res: ServerResponse,
  models: readonly { readonly id: string; readonly ownedBy: string }[],
): boolean {
  if (req.method !== "GET" || (req.pathname !== "/v1/models" && req.pathname !== "/models")) return false;
  sendJson(res, 200, {
    object: "list",
    data: models.map((m) => ({ id: m.id, object: "model", created: 0, owned_by: m.ownedBy })),
  });
  return true;
}

export function requireBearerAndList<T>(
  req: ParsedRequest,
  res: ServerResponse,
  requireAuth: boolean,
  listPath: string,
  listKey: string,
  records: Record<string, T>,
): boolean {
  if (requireBearerAuth(req, res, requireAuth, { error: "unauthorized", message: "Bearer token required" })) {
    return true;
  }
  if (req.method === "GET" && req.pathname === listPath) {
    sendJson(res, 200, { [listKey]: Object.values(records) });
    return true;
  }
  return false;
}

const RIDE_PROGRESSION: readonly RideDispatchStatus[] = [
  "dispatched",
  "en_route",
  "arrived",
  "in_progress",
  "completed",
];

const RIDE_DRIVER_ROSTER = [
  { driverName: "Marcus Vance", carModel: "Silver Toyota Camry", plate: "OH-GRC-412" },
  { driverName: "Denise Morales", carModel: "Blue Honda Odyssey", plate: "OH-GRC-819" },
  { driverName: "Kevin Brooks", carModel: "White Subaru Forester", plate: "OH-GRC-205" },
] as const;

function buildDriverFields(driver: (typeof RIDE_DRIVER_ROSTER)[number]) {
  return {
    driverName: driver.driverName,
    carModel: driver.carModel,
    plate: driver.plate,
    driver: {
      firstName: driver.driverName.split(" ")[0] ?? driver.driverName,
      carModel: driver.carModel,
      plate: driver.plate,
    },
  };
}

export async function createRideDispatchEmulator(
  config: {
    readonly label: string;
    readonly tripPrefix: string;
    readonly defaultProvider: string;
    readonly onExtraControl?: (
      req: ParsedRequest,
      res: ServerResponse,
      state: RideDispatchEmulatorState,
    ) => Promise<boolean> | boolean;
    readonly onExtraRequest?: (
      req: ParsedRequest,
      res: ServerResponse,
      state: RideDispatchEmulatorState,
    ) => Promise<boolean> | boolean;
    readonly onResetExtra?: () => void;
  },
  options: RideDispatchEmulatorOptions = {},
): Promise<RunningEmulator<RideDispatchEmulatorState>> {
  const requireAuth = options.requireAuth ?? true;
  const seedTripId = `${config.tripPrefix}-seed-1`;

  return createFixtureServer<RideDispatchEmulatorState>({
    options,
    createInitial: () => {
      config.onResetExtra?.();
      const driver = RIDE_DRIVER_ROSTER[0];
      return {
        seq: 0,
        trips: {
          [seedTripId]: {
            trip_id: seedTripId,
            tripRef: seedTripId,
            id: seedTripId,
            provider: config.defaultProvider,
            pickupTimeMin: 15,
            mobilityClass: "Standard",
            driverNote: "Front porch walkway; please knock gently",
            ...buildDriverFields(driver),
            fareCents: 2450,
            etaMin: 8,
            status: "en_route",
            createdAt: new Date(1764000000000).toISOString(),
          },
        },
        quotes: {},
        byIdempotencyKey: {},
      };
    },
    onControl: async (req, res, ctx) => {
      if (config.onExtraControl && (await config.onExtraControl(req, res, ctx.getState()))) {
        return true;
      }
      if (req.method !== "POST" || req.pathname !== "/__control/advance") return false;
      const body = asRecord(req.body);
      const tripRef = asString(body?.tripRef) ?? asString(body?.trip_id) ?? asString(body?.id);
      if (!tripRef) {
        sendJson(res, 400, { error: "tripRef_required" });
        return true;
      }
      const state = ctx.getState();
      const trip = state.trips[tripRef];
      if (!trip) {
        sendJson(res, 404, { error: "trip_not_found", tripRef });
        return true;
      }
      if (trip.status === "cancelled" || trip.status === "completed") {
        sendJson(res, 409, { error: "trip_already_terminal", tripRef, status: trip.status });
        return true;
      }
      const requested = asString(body?.status) as RideDispatchStatus | undefined;
      if (requested && RIDE_PROGRESSION.includes(requested)) {
        trip.status = requested;
      } else {
        const idx = RIDE_PROGRESSION.indexOf(trip.status);
        trip.status = RIDE_PROGRESSION[Math.min(idx + 1, RIDE_PROGRESSION.length - 1)] ?? "completed";
      }
      if (trip.status === "en_route") trip.etaMin = Math.max(1, Math.min(trip.etaMin, 6));
      else if (trip.status === "arrived" || trip.status === "in_progress" || trip.status === "completed") trip.etaMin = 0;
      sendJson(res, 200, trip);
      return true;
    },
    onRequest: async (req, res, ctx) => {
      const state = ctx.getState();
      if (config.onExtraRequest && (await config.onExtraRequest(req, res, state))) {
        return;
      }
      if (req.method === "GET" && req.pathname === "/v1/trips") {
        if (requireBearerAuth(req, res, requireAuth, { error: "unauthorized", message: "Bearer token required" })) {
          return;
        }
        const keyFilter = req.query.idempotencyKey?.trim();
        const trips = keyFilter
          ? Object.values(state.trips).filter((trip) => trip.idempotencyKey === keyFilter)
          : Object.values(state.trips);
        sendJson(res, 200, { trips });
        return;
      }
      if (requireBearerAuth(req, res, requireAuth, { error: "unauthorized", message: "Bearer token required" })) {
        return;
      }
      if (req.method === "POST" && req.pathname === "/v1/quotes") {
        const body = asRecord(req.body) ?? {};
        const pickup = asRecord(body.pickup);
        const dropoff = asRecord(body.dropoff);
        const pickupLat = asNumber(pickup?.latitude);
        const pickupLng = asNumber(pickup?.longitude);
        const dropoffLat = asNumber(dropoff?.latitude);
        const dropoffLng = asNumber(dropoff?.longitude);
        const mobility = asString(body.mobility)?.trim() || "Standard";
        if (
          pickupLat === undefined ||
          pickupLng === undefined ||
          dropoffLat === undefined ||
          dropoffLng === undefined
        ) {
          sendJson(res, 400, { error: "invalid_quote_coordinates" });
          return;
        }
        state.seq += 1;
        const quoteRef = `${config.tripPrefix}-quote-${String(state.seq)}`;
        const fareCents = mobility.toLowerCase().includes("wheelchair") ? 3200 : 2450;
        const quote: RideQuoteRecord = {
          quoteRef,
          fareCents,
          fareMaxCents: fareCents + 350,
          pickupEtaMin: 6,
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          mobility,
        };
        state.quotes[quoteRef] = quote;
        sendJson(res, 200, quote);
        return;
      }
      if (req.method === "POST" && req.pathname === "/v1/trips") {
        const body = asRecord(req.body) ?? {};
        const idempotencyKey = readIdempotencyKey(req);
        const fingerprint = idempotencyFingerprint(`${config.tripPrefix}:POST:/v1/trips`, body);
        if (replayIdempotentRecord(res, idempotencyKey, fingerprint, state.byIdempotencyKey, state.trips)) {
          return;
        }
        const pickupTimeMin = asNumber(body.pickupTimeMin) ?? 15;
        const mobilityClass = asString(body.mobilityClass) ?? "Standard";
        const driverNote = asString(body.driverNote) ?? "";
        const provider = asString(body.provider) ?? config.defaultProvider;
        const quoteRef = asString(body.quoteRef);
        if (!Number.isInteger(pickupTimeMin) || pickupTimeMin <= 0) {
          sendJson(res, 400, { error: "invalid_pickup_time" });
          return;
        }
        state.seq += 1;
        const tripRef = `${config.tripPrefix}-${String(state.seq)}`;
        const driver = RIDE_DRIVER_ROSTER[state.seq % RIDE_DRIVER_ROSTER.length] ?? RIDE_DRIVER_ROSTER[0];
        const quote = quoteRef ? state.quotes[quoteRef] : undefined;
        const trip: RideDispatchTrip = {
          trip_id: tripRef,
          tripRef,
          id: tripRef,
          provider,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          ...(quoteRef ? { quoteRef } : {}),
          pickupTimeMin,
          mobilityClass,
          driverNote,
          ...buildDriverFields(driver),
          fareCents: quote?.fareCents ?? 2450,
          etaMin: Math.max(3, Math.min(pickupTimeMin, 12)),
          status: "dispatched",
          createdAt: new Date(1764000000000 + state.seq * 1000).toISOString(),
        };
        state.trips[tripRef] = trip;
        if (idempotencyKey) state.byIdempotencyKey[idempotencyKey] = { id: tripRef, fingerprint };
        sendJson(res, 200, trip);
        return;
      }
      const cancelMatch = /^\/v1\/trips\/([^/]+)\/cancel$/.exec(req.pathname);
      if (req.method === "POST" && cancelMatch && cancelMatch[1]) {
        const tripRef = decodeURIComponent(cancelMatch[1]);
        const existing = state.trips[tripRef];
        if (!existing) {
          sendJson(res, 404, { error: "trip_not_found", tripRef });
          return;
        }
        if (existing.status === "cancelled" || existing.status === "completed") {
          sendJson(res, 409, { error: "trip_not_cancellable", tripRef, status: existing.status });
          return;
        }
        existing.status = "cancelled";
        existing.etaMin = 0;
        existing.cancelledAt = new Date(1764000000000 + (state.seq + 1) * 1000).toISOString();
        sendJson(res, 200, { trip_id: tripRef, tripRef, cancelled: true, status: existing.status, feeCents: 0 });
        return;
      }
      const getMatch = /^\/v1\/trips\/([^/]+)$/.exec(req.pathname);
      if (req.method === "GET" && getMatch && getMatch[1]) {
        const tripRef = decodeURIComponent(getMatch[1]);
        const existing = state.trips[tripRef];
        if (!existing) {
          sendJson(res, 404, { error: "trip_not_found", tripRef });
          return;
        }
        sendJson(res, 200, existing);
        return;
      }
      sendJson(res, 404, { error: `Unhandled ${config.label} route: ${req.method} ${req.pathname}` });
    },
  });
}

export function stripWavHeaderToPcm(wavBytes: Buffer, alignEven = false): Buffer {
  let payload = wavBytes;
  if (wavBytes.byteLength >= 44 && wavBytes.subarray(0, 4).toString("ascii") === "RIFF") {
    let offset = 12;
    while (offset + 8 <= wavBytes.byteLength) {
      const id = wavBytes.subarray(offset, offset + 4).toString("ascii");
      const size = wavBytes.readUInt32LE(offset + 4);
      const start = offset + 8;
      if (id === "data") {
        payload = wavBytes.subarray(start, Math.min(wavBytes.byteLength, start + size));
        break;
      }
      offset = start + size + (size % 2);
    }
  }
  if (alignEven && payload.byteLength % 2 !== 0) {
    return payload.subarray(0, payload.byteLength - 1);
  }
  return payload;
}

export async function readResponseJsonOrText(
  response: Response,
): Promise<{ readonly status: number; readonly ok: boolean; readonly data: unknown }> {
  if (response.status === 204) {
    return { status: 204, ok: true, data: null };
  }
  const text = await response.text();
  let data: unknown = null;
  if (text.trim() !== "") {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      data = text;
    }
  }
  return { status: response.status, ok: response.ok, data };
}
