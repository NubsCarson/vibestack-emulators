import { randomBytes, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asRecord, asString, bearerToken, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker, markerValue } from "../data/markers.ts";
import { decodeJwt, encodeJwt, hmacSha256, isLoopbackHost, nowSeconds, verifyJwt } from "./infra.ts";

type Room = { id: string; name: string; api_created: boolean; privacy: string; url: string; created_at: string; config: Record<string, unknown> };

export interface DailyEmulatorState {
  rooms: Room[];
  tokens: number;
}

const API_KEY = (markerValue("daily", "authorization") ?? "").replace(/^Bearer /, "");
const DOMAIN_ID = "7c6d9c2e-5a1b-4f0e-9d3a-0b8e2f4c6a10";
const ROOM_PROPERTIES: Readonly<Record<string, "number" | "boolean" | "string">> = {
  nbf: "number", exp: "number", max_participants: "number", enable_people_ui: "boolean", enable_pip_ui: "boolean", enable_emoji_reactions: "boolean",
  enable_hand_raising: "boolean", enable_prejoin_ui: "boolean", enable_network_ui: "boolean", enable_noise_cancellation_ui: "boolean",
  enable_knocking: "boolean", enable_screenshare: "boolean", enable_video_processing_ui: "boolean", enable_chat: "boolean", enable_advanced_chat: "boolean",
  start_video_off: "boolean", start_audio_off: "boolean", owner_only_broadcast: "boolean", enable_recording: "string", eject_at_room_exp: "boolean",
  eject_after_elapsed: "number", lang: "string", geo: "string", enable_transcription_storage: "boolean", sfu_switchover: "number",
};
const TOKEN_CLAIMS: Readonly<Record<string, [string, "number" | "boolean" | "string"]>> = {
  room_name: ["r", "string"], is_owner: ["o", "boolean"], user_name: ["u", "string"], user_id: ["ud", "string"], exp: ["exp", "number"], nbf: ["nbf", "number"],
  eject_at_token_exp: ["ejt", "boolean"], eject_after_elapsed: ["eje", "number"], enable_screenshare: ["ss", "boolean"], start_video_off: ["vo", "boolean"],
  start_audio_off: ["ao", "boolean"], enable_recording: ["er", "string"], lang: ["uil", "string"], close_tab_on_exit: ["ctoe", "boolean"], knocking: ["k", "boolean"],
};

const fail = (res: ServerResponse, status: number, error: string, info: string) => sendJson(res, status, { error, info });

function properties(raw: unknown, schema: Readonly<Record<string, string | [string, string]>>): Record<string, unknown> | string {
  if (raw === undefined) return {};
  const record = asRecord(raw);
  if (!record) return "properties must be an object";
  for (const [key, value] of Object.entries(record)) {
    const kind = schema[key];
    if (!kind) return `unknown property '${key}'`;
    const type = Array.isArray(kind) ? kind[1] : kind;
    if (typeof value !== type) return `property '${key}' must be a ${type}`;
  }
  if (typeof record.max_participants === "number" && (!Number.isInteger(record.max_participants) || record.max_participants < 1 || record.max_participants > 100000)) {
    return "max_participants must be an integer between 1 and 100000";
  }
  return record;
}

export async function createDailyEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<DailyEmulatorState>> {
  return createFixtureServer<DailyEmulatorState>({
    options,
    createInitial: () => ({ rooms: [], tokens: 0 }),
    onRequest: (req, res, ctx) => {
      if (!isLoopbackHost(req, res)) return fail(res, 403, "authorization-error", "Local requests only");
      if (!req.pathname.startsWith("/v1/")) return fail(res, 404, "not-found", `${req.pathname} not found`);
      if (!bearerToken(req.headers)) return fail(res, 401, "authentication-error", "Missing or malformed Authorization header");
      if (!isMarker("daily", req.method, req.pathname, "authorization", req.headers.authorization)) return fail(res, 401, "authentication-error", "Invalid API key");
      const state = ctx.getState();
      const origin = "http://" + (req.headers.host ?? "");
      const body = asRecord(req.body) ?? {};
      if (req.pathname === "/v1/rooms") {
        if (req.method === "GET") {
          const limit = req.query.limit === undefined ? 100 : Number(req.query.limit);
          if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(res, 400, "invalid-request-error", "limit must be an integer between 1 and 100");
          const after = state.rooms.findIndex((r) => r.id === req.query.starting_after);
          const before = state.rooms.findIndex((r) => r.id === req.query.ending_before);
          const data = before >= 0 ? state.rooms.slice(Math.max(0, before - limit), before) : state.rooms.slice(after + 1, after + 1 + limit);
          return sendJson(res, 200, { total_count: state.rooms.length, data });
        }
        if (req.method !== "POST") return fail(res, 405, "invalid-request-error", "method not allowed");
        const name = asString(body.name) ?? randomBytes(15).toString("base64url").replace(/[-_]/g, "x").slice(0, 20);
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(name)) return fail(res, 400, "invalid-request-error", "name: room names may only contain letters, numbers, '-' and '_'");
        if (state.rooms.some((r) => r.name === name)) return fail(res, 400, "invalid-request-error", `a room named ${name} already exists`);
        const privacy = asString(body.privacy) ?? "public";
        if (!["public", "private", "org"].includes(privacy)) return fail(res, 400, "invalid-request-error", "privacy must be one of public, private or org");
        const config = properties(body.properties, ROOM_PROPERTIES);
        if (typeof config === "string") return fail(res, 400, "invalid-request-error", "properties: " + config);
        const room: Room = { id: randomUUID(), name, api_created: true, privacy, url: `${origin}/${name}`, created_at: new Date().toISOString().replace(/\.\d+Z$/, ".000Z"), config };
        state.rooms.push(room);
        return sendJson(res, 200, room);
      }
      const roomMatch = /^\/v1\/rooms\/([^/]+)$/.exec(req.pathname);
      if (roomMatch) {
        const name = decodeURIComponent(roomMatch[1] ?? "");
        const room = state.rooms.find((r) => r.name === name);
        if (!room) return fail(res, 404, "not-found", `room ${name} not found`);
        if (req.method === "GET") return sendJson(res, 200, room);
        if (req.method === "DELETE") {
          state.rooms = state.rooms.filter((r) => r !== room);
          return sendJson(res, 200, { deleted: true, name });
        }
        if (req.method !== "POST") return fail(res, 405, "invalid-request-error", "method not allowed");
        const config = properties(body.properties, ROOM_PROPERTIES);
        if (typeof config === "string") return fail(res, 400, "invalid-request-error", "properties: " + config);
        const privacy = asString(body.privacy) ?? room.privacy;
        if (!["public", "private", "org"].includes(privacy)) return fail(res, 400, "invalid-request-error", "privacy must be one of public, private or org");
        Object.assign(room, { privacy, config: { ...room.config, ...config } });
        return sendJson(res, 200, room);
      }
      if (req.pathname === "/v1/meeting-tokens" && req.method === "POST") {
        const props = properties(body.properties, TOKEN_CLAIMS);
        if (typeof props === "string") return fail(res, 400, "invalid-request-error", "properties: " + props);
        if (typeof props.exp === "number" && props.exp <= nowSeconds()) return fail(res, 400, "invalid-request-error", "properties: exp must be in the future");
        const claims = Object.fromEntries(Object.entries(props).map(([k, v]) => [TOKEN_CLAIMS[k]?.[0] ?? k, v]));
        state.tokens += 1;
        return sendJson(res, 200, { token: encodeJwt({ alg: "HS256", typ: "JWT" }, { ...claims, d: DOMAIN_ID, iat: nowSeconds() }, (input) => hmacSha256(API_KEY, input)) });
      }
      const tokenMatch = /^\/v1\/meeting-tokens\/([^/]+)$/.exec(req.pathname);
      if (tokenMatch && req.method === "GET") {
        const jwt = decodeJwt(tokenMatch[1]);
        if (!jwt || jwt.claims.d !== DOMAIN_ID || !verifyJwt(jwt, API_KEY)) return fail(res, 400, "invalid-request-error", "token is invalid");
        const now = nowSeconds();
        if (typeof jwt.claims.exp === "number" && jwt.claims.exp < now) return fail(res, 400, "invalid-request-error", "token is expired");
        if (typeof jwt.claims.nbf === "number" && jwt.claims.nbf > now && req.query.ignore_nbf !== "true") return fail(res, 400, "invalid-request-error", "token is not yet valid");
        const names = Object.fromEntries(Object.entries(TOKEN_CLAIMS).map(([name, [claim]]) => [claim, name]));
        return sendJson(res, 200, Object.fromEntries(Object.entries(jwt.claims).filter(([k]) => k !== "d" && k !== "iat").map(([k, v]) => [names[k] ?? k, v])));
      }
      return fail(res, 404, "not-found", `${req.method} ${req.pathname} not found`);
    },
  });
}
