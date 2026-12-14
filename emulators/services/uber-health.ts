import { createHash, createHmac, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asNumber, asRecord, asString, randomToken, sendJson, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import {
  idempotencyFingerprint,
  isLoopbackHost,
  loopbackUrl,
  readFormOrJson,
  readIdempotencyKey,
  RIDE_DRIVER_ROSTER,
  RIDE_PROGRESSION,
  RIDE_TERMINAL,
  rideMayBecome,
  type IdempotentRecordEntry,
  type RideDispatchStatus,
} from "./shared.ts";

type Status = RideDispatchStatus | "scheduled";
type Place = { latitude: number; longitude: number; address?: string; eta?: number | null };
type Fields = Record<string, string>;

interface Fare {
  readonly fare_id: string;
  readonly product_id: string;
  readonly value: number;
  readonly currency_code: "USD";
  readonly display: string;
  readonly expires_at: number;
}

interface Trip {
  readonly request_id: string;
  status: Status;
  readonly product: { readonly product_id: string; readonly display_name: string };
  readonly guest: Readonly<Record<string, string>>;
  readonly pickup: Place;
  readonly dropoff: Place;
  readonly scheduling?: { readonly pickup_time: number };
  readonly note_for_driver?: string;
  readonly fare: { readonly fare_id?: string; readonly value: number; readonly currency_code: "USD"; readonly display: string };
  readonly trip: { readonly distance_estimate: number; readonly distance_unit: "mile"; readonly duration_estimate: number };
  driver: { readonly name: string; readonly phone_number: string; readonly rating: number; readonly picture_url: null } | null;
  vehicle: { readonly make: string; readonly model: string; readonly license_plate: string; readonly vehicle_color_name: string } | null;
  location: { readonly latitude: number; readonly longitude: number; readonly bearing: number } | null;
  readonly request_time: number;
  readonly surge_multiplier: number;
}

interface Delivery {
  readonly event_id: string;
  readonly event_type: string;
  readonly resource_id: string;
  readonly status: Status;
  readonly response_status: number;
}

export interface UberHealthState {
  seq: number;
  clockOffsetSeconds: number;
  tokens: string[];
  fares: Record<string, Fare>;
  trips: Record<string, Trip>;
  byIdempotencyKey: Record<string, IdempotentRecordEntry>;
  webhookUrl: string | null;
  advanceOnPoll: boolean;
  deliveries: Delivery[];
}

const SIGNING_SECRET = "sim-uber-health-client-secret";
const SERVICE = "uber-health";
const WEBHOOK_TIMEOUT_MS = 5000;
const PRODUCTS = [
  ["5b1f8a3e-6c2d-4e7a-9f10-2a6b8c4d0e01", "UberX", "Affordable everyday rides", 4, "uberx", 4.5, 1.45, 0.3, 8, 4],
  ["5b1f8a3e-6c2d-4e7a-9f10-2a6b8c4d0e02", "UberXL", "Affordable rides for groups up to 6", 6, "uberxl", 6.5, 2.2, 0.4, 10, 7],
  ["5b1f8a3e-6c2d-4e7a-9f10-2a6b8c4d0e03", "WAV", "Wheelchair accessible vehicles with a ramp or lift", 4, "wav", 6, 1.45, 0.3, 10, 12],
  ["5b1f8a3e-6c2d-4e7a-9f10-2a6b8c4d0e04", "Assist", "Drivers trained to help riders who need extra assistance", 4, "assist", 5, 1.5, 0.3, 9, 6],
].map(([product_id, display_name, description, capacity, product_group, base, perMile, perMinute, minimum, eta]) => ({
  product: { product_id: String(product_id), display_name: String(display_name), short_description: String(display_name), description: String(description),
    capacity: Number(capacity), product_group: String(product_group), shared: false, cash_enabled: false, upfront_fare_enabled: true, scheduling_enabled: true },
  base: Number(base), perMile: Number(perMile), perMinute: Number(perMinute), minimum: Number(minimum), eta: Number(eta),
}));
const PHONES = ["+15555550141", "+15555550142", "+15555550143"];

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const now = (state: UberHealthState) => Math.floor(Date.now() / 1000) + state.clockOffsetSeconds;
const fail = (res: ServerResponse, status: number, code: string, message: string, fields?: Fields) =>
  sendJson(res, status, { message, code, ...(fields ? { fields } : {}) });
const invalid = (res: ServerResponse, fields: Fields) => fail(res, 400, "validation_failed", "Invalid request.", fields);
const terminal: readonly Status[] = RIDE_TERMINAL;

function miles(a: Place, b: Place): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

function readPlace(raw: unknown, field: string, fields: Fields): Place | undefined {
  const rec = asRecord(raw);
  if (!rec) {
    fields[field] = "Required";
    return undefined;
  }
  const latitude = asNumber(rec.latitude);
  const longitude = asNumber(rec.longitude);
  if (latitude === undefined || latitude < -90 || latitude > 90) fields[`${field}.latitude`] = "Must be between -90.0 and 90.0";
  if (longitude === undefined || longitude < -180 || longitude > 180) fields[`${field}.longitude`] = "Must be between -180.0 and 180.0";
  const address = asString(rec.address);
  return latitude === undefined || longitude === undefined ? undefined : { latitude, longitude, ...(address ? { address } : {}) };
}

function readPickupTime(raw: unknown, state: UberHealthState, fields: Fields): number | undefined {
  if (raw === undefined) return undefined;
  const at = asNumber(raw);
  const seconds = now(state);
  if (at === undefined || !Number.isInteger(at)) fields["scheduling.pickup_time"] = "Must be a Unix timestamp in milliseconds";
  else if (at < (seconds + 15 * 60) * 1000) fields["scheduling.pickup_time"] = "Must be at least 15 minutes in the future";
  else if (at > (seconds + 30 * 86400) * 1000) fields["scheduling.pickup_time"] = "Must be within 30 days";
  return at;
}

function quote(product: (typeof PRODUCTS)[number], distance: number) {
  const duration = Math.round((distance / 18) * 3600 + 120);
  const value = Math.round(Math.max(product.minimum, product.base + product.perMile * distance + (product.perMinute * duration) / 60) * 100) / 100;
  return { value, duration, display: `$${value.toFixed(2)}` };
}

function estimates(res: ServerResponse, state: UberHealthState, pickup: Place, dropoff: Place, pickupTime: number | undefined) {
  const distance = miles(pickup, dropoff);
  if (distance > 100) return fail(res, 422, "distance_exceeded", "Distance between two points exceeds 100 miles.");
  const issued = now(state);
  const product_estimates = PRODUCTS.map((entry) => {
    const { value, duration, display } = quote(entry, distance);
    state.seq += 1;
    const fare: Fare = { fare_id: digest(`${entry.product.product_id}:${String(state.seq)}:${String(issued)}`).slice(0, 32),
      product_id: entry.product.product_id, value, currency_code: "USD", display, expires_at: issued + 120 };
    state.fares[fare.fare_id] = fare;
    return {
      product: entry.product,
      estimate_info: {
        fare: { fare_id: fare.fare_id, value, currency_code: "USD", display, expires_at: fare.expires_at },
        pickup_estimate: pickupTime === undefined ? entry.eta : null,
        trip: { distance_estimate: Math.round(distance * 100) / 100, distance_unit: "mile", duration_estimate: duration },
      },
      fulfillment_indicator: entry.product.product_group === "wav" ? "YELLOW" : "GREEN",
    };
  });
  sendJson(res, 200, { product_estimates, etas_unavailable: false, fares_unavailable: false });
}

function mayBecome(from: Status, to: Status): boolean {
  if (from === "scheduled") return to === "processing" || to === "rider_canceled";
  return to !== "scheduled" && rideMayBecome(from, to);
}

const following = (status: Status): Status | undefined =>
  status === "scheduled" ? "processing" : RIDE_PROGRESSION[RIDE_PROGRESSION.indexOf(status) + 1];

async function move(state: UberHealthState, origin: string, trip: Trip, next: Status) {
  trip.status = next;
  const roster = RIDE_DRIVER_ROSTER[Number(trip.request_id.slice(-12)) % RIDE_DRIVER_ROSTER.length] ?? RIDE_DRIVER_ROSTER[0];
  const [color = "", make = "", ...model] = roster.carModel.split(" ");
  if (next === "accepted") {
    trip.driver = { name: roster.driverName.split(" ")[0] ?? roster.driverName, phone_number: PHONES[RIDE_DRIVER_ROSTER.indexOf(roster)] ?? PHONES[0] ?? "", rating: 4.9, picture_url: null };
    trip.vehicle = { make, model: model.join(" "), license_plate: roster.plate, vehicle_color_name: color };
  }
  if (next === "no_drivers_available") [trip.driver, trip.vehicle] = [null, null];
  trip.location = next === "accepted" ? { latitude: trip.pickup.latitude + 0.004, longitude: trip.pickup.longitude - 0.003, bearing: 135 }
    : next === "arriving" || next === "in_progress" ? { latitude: trip.pickup.latitude, longitude: trip.pickup.longitude, bearing: 90 } : null;
  trip.pickup.eta = next === "accepted" ? 6 : next === "arriving" ? 1 : null;
  trip.dropoff.eta = next === "in_progress" ? Math.ceil(trip.trip.duration_estimate / 60) : null;
  if (!state.webhookUrl) return;
  const event = { event_id: randomUUID(), event_time: now(state), event_type: "requests.status_changed",
    meta: { resource_id: trip.request_id, status: next }, resource_href: `${origin}/v1/health/trips/${trip.request_id}` };
  const body = JSON.stringify(event);
  let response_status = 0;
  try {
    const response = await fetch(state.webhookUrl, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS), headers: {
      "content-type": "application/json", "x-environment": "sandbox", "x-uber-signature": createHmac("sha256", SIGNING_SECRET).update(body).digest("hex") } });
    response_status = response.status;
    await response.body?.cancel();
  } catch {
    response_status = 0;
  }
  state.deliveries.push({ event_id: event.event_id, event_type: event.event_type, resource_id: trip.request_id, status: next, response_status });
}

function authorized(req: ParsedRequest, state: UberHealthState): boolean {
  const header = req.headers.authorization ?? "";
  const token = /^Bearer (\S+)$/.exec(header)?.[1];
  return isMarker(SERVICE, req.method, req.pathname, "authorization", header) || (token !== undefined && state.tokens.includes(digest(token)));
}

function issueToken(req: ParsedRequest, res: ServerResponse, state: UberHealthState) {
  const form = readFormOrJson(req.body, req.rawBody);
  const marked = (name: string) => isMarker(SERVICE, req.method, req.pathname, `?${name}`, form[name]);
  if (!marked("client_id") || !marked("client_secret")) return sendJson(res, 401, { error: "invalid_client" });
  if (form.grant_type !== "client_credentials") return sendJson(res, 400, { error: "unsupported_grant_type" });
  const scopes = (form.scope ?? "").split(/[\s,]+/).filter(Boolean);
  if (scopes.length === 0 || scopes.some((scope) => scope !== "health")) return sendJson(res, 400, { error: "invalid_scope" });
  const access_token = randomToken("sim-uber-health-token-");
  state.tokens.push(digest(access_token));
  sendJson(res, 200, { access_token, token_type: "Bearer", expires_in: 2592000, scope: "health" }, { "cache-control": "no-store" });
}

async function createTrip(req: ParsedRequest, res: ServerResponse, state: UberHealthState) {
  const body = asRecord(req.body);
  if (!body) return invalid(res, { body: "Must be a JSON object" });
  const key = readIdempotencyKey(req);
  const fingerprint = idempotencyFingerprint(`${SERVICE}:trips`, body);
  const prior = key ? state.byIdempotencyKey[key] : undefined;
  if (prior) {
    const existing = state.trips[prior.id];
    if (prior.fingerprint !== fingerprint || !existing) return fail(res, 409, "conflict", "The idempotency key was already used with a different request.");
    return sendJson(res, 200, existing);
  }
  const fields: Fields = {};
  const guest = asRecord(body.guest);
  const first_name = asString(guest?.first_name)?.trim();
  const phone_number = asString(guest?.phone_number)?.trim();
  if (!guest) fields.guest = "Required";
  else {
    if (!first_name) fields["guest.first_name"] = "Required";
    if (!phone_number || !/^\+[1-9]\d{7,14}$/.test(phone_number)) fields["guest.phone_number"] = "Must be a valid E.164 phone number";
  }
  const pickup = readPlace(body.pickup, "pickup", fields);
  const dropoff = readPlace(body.dropoff, "dropoff", fields);
  const entry = PRODUCTS.find((p) => p.product.product_id === body.product_id);
  if (body.product_id === undefined) fields.product_id = "Required";
  else if (!entry) fields.product_id = "Unknown product";
  const fareId = asString(body.fare_id);
  const fare = fareId ? state.fares[fareId] : undefined;
  if (body.fare_id !== undefined && (!fare || fare.product_id !== entry?.product.product_id)) fields.fare_id = "Unknown fare for this product";
  const scheduling = asRecord(body.scheduling);
  const pickupTime = readPickupTime(scheduling?.pickup_time, state, fields);
  if (body.note_for_driver !== undefined && typeof body.note_for_driver !== "string") fields.note_for_driver = "Must be a string";
  if (Object.keys(fields).length > 0 || !pickup || !dropoff || !entry || !first_name || !phone_number) return invalid(res, fields);
  if (fare && fare.expires_at < now(state)) return fail(res, 422, "fare_expired", "The fare has expired. Request a new fare estimate.");
  const distance = miles(pickup, dropoff);
  if (distance > 100) return fail(res, 422, "distance_exceeded", "Distance between two points exceeds 100 miles.");
  const priced = quote(entry, distance);
  state.seq += 1;
  const request_id = `${digest(`${SERVICE}:trip:${String(state.seq)}`).slice(0, 8)}-0000-4000-8000-${String(state.seq).padStart(12, "0")}`;
  const trip: Trip = {
    request_id,
    status: pickupTime === undefined ? "processing" : "scheduled",
    product: { product_id: entry.product.product_id, display_name: entry.product.display_name },
    guest: { guest_id: digest(`${SERVICE}:guest:${phone_number}`).slice(0, 24), first_name, phone_number,
      ...Object.fromEntries(["last_name", "email", "locale"].flatMap((name) => { const value = asString(guest?.[name]); return value ? [[name, value]] : []; })) },
    pickup: { ...pickup, eta: null },
    dropoff: { ...dropoff, eta: null },
    ...(pickupTime === undefined ? {} : { scheduling: { pickup_time: pickupTime } }),
    ...(typeof body.note_for_driver === "string" ? { note_for_driver: body.note_for_driver } : {}),
    fare: fare ? { fare_id: fare.fare_id, value: fare.value, currency_code: "USD", display: fare.display } : { value: priced.value, currency_code: "USD", display: priced.display },
    trip: { distance_estimate: Math.round(distance * 100) / 100, distance_unit: "mile", duration_estimate: priced.duration },
    driver: null,
    vehicle: null,
    location: null,
    request_time: now(state),
    surge_multiplier: 1,
  };
  state.trips[request_id] = trip;
  if (fare) Reflect.deleteProperty(state.fares, fare.fare_id);
  if (key) state.byIdempotencyKey[key] = { id: request_id, fingerprint };
  sendJson(res, 200, trip);
}

function listTrips(req: ParsedRequest, res: ServerResponse, state: UberHealthState) {
  const fields: Fields = {};
  const number = (name: string, fallback: number, max: number) => {
    const value = req.query[name] === undefined ? fallback : asNumber(req.query[name]);
    if (value === undefined || !Number.isInteger(value) || value < 0 || value > max) fields[name] = `Must be an integer between 0 and ${String(max)}`;
    return value ?? fallback;
  };
  const limit = number("limit", 10, 50);
  const offset = number("offset", 0, Number.MAX_SAFE_INTEGER);
  const start = number("start_time", 0, Number.MAX_SAFE_INTEGER);
  const end = number("end_time", Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
  if (Object.keys(fields).length > 0) return invalid(res, fields);
  const trips = Object.values(state.trips).filter((trip) => trip.request_time * 1000 >= start && trip.request_time * 1000 <= end).reverse();
  sendJson(res, 200, { trips: trips.slice(offset, offset + limit), count: trips.length, limit, offset });
}

async function advance(req: ParsedRequest, res: ServerResponse, state: UberHealthState, origin: string) {
  const body = asRecord(req.body);
  const trip = state.trips[asString(body?.request_id) ?? ""];
  if (!trip) return sendJson(res, 404, { ok: false, error: "trip_not_found" });
  if (terminal.includes(trip.status)) return sendJson(res, 409, { ok: false, error: "trip_already_terminal", status: trip.status });
  const requested = body?.status === undefined ? following(trip.status) : asString(body.status);
  const next = (["scheduled", ...RIDE_PROGRESSION, ...RIDE_TERMINAL] as const).find((status) => status === requested);
  if (!next || !mayBecome(trip.status, next)) return sendJson(res, 409, { ok: false, error: "invalid_status_transition", status: trip.status, requested: requested ?? null });
  await move(state, origin, trip, next);
  sendJson(res, 200, trip);
}

async function control(req: ParsedRequest, res: ServerResponse, state: UberHealthState): Promise<boolean> {
  const routes = ["/__control/advance", "/__control/webhook", "/__control/polling", "/__control/clock"];
  if (req.method !== "POST" || !routes.includes(req.pathname)) return false;
  if (!isLoopbackHost(req, res)) {
    sendJson(res, 403, { ok: false, error: "loopback_host_required" });
    return true;
  }
  const body = asRecord(req.body) ?? {};
  if (req.pathname === "/__control/advance") await advance(req, res, state, `http://${req.headers.host ?? ""}`);
  else if (req.pathname === "/__control/webhook") {
    const url = body.url === null ? null : loopbackUrl(body.url);
    if (url === undefined) sendJson(res, 400, { ok: false, error: "loopback_callback_required" });
    else {
      state.webhookUrl = url?.href ?? null;
      sendJson(res, 200, { ok: true, url: state.webhookUrl });
    }
  } else if (req.pathname === "/__control/polling") {
    if (typeof body.advance !== "boolean") sendJson(res, 400, { ok: false, error: "advance_boolean_required" });
    else {
      state.advanceOnPoll = body.advance;
      sendJson(res, 200, { ok: true, advance: state.advanceOnPoll });
    }
  } else {
    const seconds = asNumber(body.advance_seconds);
    if (seconds === undefined || !Number.isInteger(seconds) || seconds < 0) sendJson(res, 400, { ok: false, error: "advance_seconds_required" });
    else {
      state.clockOffsetSeconds += seconds;
      sendJson(res, 200, { ok: true, now: now(state) });
    }
  }
  return true;
}

export async function createUberHealthEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<UberHealthState>> {
  return createFixtureServer<UberHealthState>({
    options,
    createInitial: () => ({ seq: 0, clockOffsetSeconds: 0, tokens: [], fares: {}, trips: {}, byIdempotencyKey: {}, webhookUrl: null, advanceOnPoll: false, deliveries: [] }),
    onControl: (req, res, ctx) => control(req, res, ctx.getState()),
    onRequest: async (req, res, ctx) => {
      if (!isLoopbackHost(req, res)) return fail(res, 403, "forbidden", "Requests must use a loopback Host.");
      const state = ctx.getState();
      const origin = `http://${req.headers.host ?? ""}`;
      if (req.pathname === "/oauth/v2/token") {
        return req.method === "POST" ? issueToken(req, res, state) : fail(res, 405, "method_not_allowed", "Method not allowed.");
      }
      if (!req.pathname.startsWith("/v1/health/")) return fail(res, 404, "not_found", "Resource not found.");
      if (req.headers.authorization === undefined) return fail(res, 401, "unauthorized", "No authentication provided.");
      if (!authorized(req, state)) return fail(res, 401, "unauthorized", "Invalid OAuth 2.0 credentials provided.");
      if (req.pathname === "/v1/health/trips/estimates" && (req.method === "GET" || req.method === "POST")) {
        const body = req.method === "GET" ? undefined : asRecord(req.body);
        const q = req.query;
        const fields: Fields = {};
        const pickup = readPlace(body ? body.pickup : { latitude: q.pickup_latitude, longitude: q.pickup_longitude }, "pickup", fields);
        const dropoff = readPlace(body ? body.dropoff : { latitude: q.dropoff_latitude, longitude: q.dropoff_longitude }, "dropoff", fields);
        const pickupTime = readPickupTime(body ? asRecord(body.scheduling)?.pickup_time : q.pickup_time, state, fields);
        if (Object.keys(fields).length > 0 || !pickup || !dropoff) return invalid(res, fields);
        return estimates(res, state, pickup, dropoff, pickupTime);
      }
      if (req.pathname === "/v1/health/trips") {
        if (req.method === "POST") return createTrip(req, res, state);
        if (req.method === "GET") return listTrips(req, res, state);
        return fail(res, 405, "method_not_allowed", "Method not allowed.");
      }
      const match = /^\/v1\/health\/trips\/([^/]+)(\/cancel)?$/.exec(req.pathname);
      const trip = match ? state.trips[decodeURIComponent(match[1] ?? "")] : undefined;
      if (!match) return fail(res, 404, "not_found", "Resource not found.");
      if (!trip) return fail(res, 404, "not_found", "The requested trip could not be found.");
      const cancel = (req.method === "POST" && match[2]) || (req.method === "DELETE" && !match[2]);
      if (cancel) {
        if (!mayBecome(trip.status, "rider_canceled")) return fail(res, 409, "trip_cannot_be_canceled", `A trip that is ${trip.status} cannot be canceled.`);
        await move(state, origin, trip, "rider_canceled");
        if (req.method === "DELETE") {
          res.writeHead(204, { "access-control-allow-origin": "*" });
          res.end();
          return;
        }
        return sendJson(res, 200, trip);
      }
      if (req.method !== "GET" || match[2]) return fail(res, 405, "method_not_allowed", "Method not allowed.");
      const next = following(trip.status);
      if (state.advanceOnPoll && next && !terminal.includes(trip.status)) await move(state, origin, trip, next);
      sendJson(res, 200, trip);
    },
  });
}
