import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asBoolean, asNumber, asRecord, asString, bearerToken, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker, markerValue } from "../data/markers.ts";
import { decodeJwt, isLoopbackHost, nowSeconds, verifyJwt } from "./infra.ts";

type Track = { sid: string; type: string; name: string; muted: boolean; source: string; mime_type: string; simulcast: boolean; width: number; height: number };
type Participant = {
  sid: string; identity: string; name: string; state: string; metadata: string; joined_at: string; joined_at_ms: string; version: number;
  tracks: Track[]; permission: Record<string, unknown>; region: string; is_publisher: boolean; kind: string; attributes: Record<string, string>;
};
type Room = {
  sid: string; name: string; empty_timeout: number; departure_timeout: number; max_participants: number; creation_time: string; creation_time_ms: string;
  turn_password: string; enabled_codecs: { mime: string; fmtp_line: string }[]; metadata: string; num_participants: number; num_publishers: number; active_recording: boolean;
};

export interface LiveKitEmulatorState {
  rooms: Room[];
  participants: Record<string, Participant[]>;
  data: { room: string; topic: string; kind: string; bytes: string; destination_identities: string[] }[];
}

const API_SECRET = markerValue("livekit", "api_secret") ?? "";
const CODECS = ["audio/opus", "audio/red", "video/VP8", "video/H264", "video/VP9", "video/AV1"].map((mime) => ({ mime, fmtp_line: "" }));
const sid = (prefix: string) => prefix + randomBytes(9).toString("base64url").replace(/[-_]/g, "x");
const field = (body: Record<string, unknown>, snake: string) => body[snake] ?? body[snake.replace(/_(\w)/g, (_, c: string) => c.toUpperCase())];

function twirp(res: ServerResponse, status: number, code: string, msg: string) {
  sendJson(res, status, { code, msg, meta: {} });
}

function grants(authorization: string | undefined): Record<string, unknown> | string {
  const jwt = decodeJwt(authorization);
  if (!jwt || jwt.header.alg !== "HS256") return "invalid token";
  if (!isMarker("livekit", "POST", "/twirp/", "api_key", jwt.claims.iss)) return "invalid API key";
  if (!verifyJwt(jwt, API_SECRET)) return "invalid token signature";
  const now = nowSeconds();
  if ((asNumber(jwt.claims.exp) ?? 0) < now) return "token is expired";
  if ((asNumber(jwt.claims.nbf) ?? 0) > now + 60) return "token is not valid yet";
  return { ...jwt.claims, video: asRecord(jwt.claims.video) ?? {} };
}

const recount = (room: Room, list: Participant[]) => {
  room.num_participants = list.length;
  room.num_publishers = list.filter((p) => p.tracks.length > 0).length;
};

export async function createLiveKitEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<LiveKitEmulatorState>> {
  const createRoom = (state: LiveKitEmulatorState, name: string, body: Record<string, unknown> = {}) => {
    const existing = state.rooms.find((r) => r.name === name);
    if (existing) return existing;
    const now = Date.now();
    const room: Room = {
      sid: sid("RM_"), name, empty_timeout: asNumber(field(body, "empty_timeout")) ?? 300, departure_timeout: asNumber(field(body, "departure_timeout")) ?? 20,
      max_participants: asNumber(field(body, "max_participants")) ?? 0, creation_time: String(Math.floor(now / 1000)), creation_time_ms: String(now),
      turn_password: randomBytes(12).toString("hex"), enabled_codecs: CODECS, metadata: asString(body.metadata) ?? "", num_participants: 0, num_publishers: 0, active_recording: false,
    };
    state.rooms.push(room);
    state.participants[name] = [];
    return room;
  };
  return createFixtureServer<LiveKitEmulatorState>({
    options,
    createInitial: () => ({ rooms: [], participants: {}, data: [] }),
    onControl: (req, res, ctx) => {
      if (req.method !== "POST" || req.pathname !== "/__control/join") return false;
      const body = asRecord(req.body) ?? {};
      const claims = grants(asString(body.token));
      const video = typeof claims === "string" ? {} : (claims.video as Record<string, unknown>);
      const [identity, roomName] = [typeof claims === "string" ? undefined : asString(claims.sub), asString(video.room)];
      if (typeof claims === "string" || video.roomJoin !== true || !identity || !roomName) {
        sendJson(res, 401, { ok: false, error: typeof claims === "string" ? claims : "token needs a roomJoin grant, a room and an identity (sub)" });
        return true;
      }
      const state = ctx.getState();
      const room = createRoom(state, roomName);
      const list = state.participants[roomName] ?? [];
      if (room.max_participants > 0 && list.length >= room.max_participants) {
        sendJson(res, 409, { ok: false, error: "room is full" });
        return true;
      }
      const tracks = (Array.isArray(body.tracks) ? body.tracks : []).map((raw) => {
        const t = asRecord(raw) ?? {};
        const type = asString(t.type) === "VIDEO" ? "VIDEO" : "AUDIO";
        return { sid: sid("TR_"), type, name: asString(t.name) ?? "", muted: false, source: asString(t.source) ?? (type === "VIDEO" ? "CAMERA" : "MICROPHONE"),
          mime_type: type === "VIDEO" ? "video/VP8" : "audio/opus", simulcast: false, width: type === "VIDEO" ? 1280 : 0, height: type === "VIDEO" ? 720 : 0 };
      });
      const now = Date.now();
      const participant: Participant = {
        sid: sid("PA_"), identity, name: asString(claims.name) ?? "", state: "ACTIVE", metadata: asString(claims.metadata) ?? "", joined_at: String(Math.floor(now / 1000)),
        joined_at_ms: String(now), version: 1, tracks, region: "local", is_publisher: tracks.length > 0, kind: "STANDARD", attributes: {},
        permission: { can_subscribe: video.canSubscribe !== false, can_publish: video.canPublish !== false, can_publish_data: video.canPublishData !== false, can_publish_sources: [], hidden: video.hidden === true, recorder: false, can_update_metadata: video.canUpdateOwnMetadata === true, agent: false },
      };
      state.participants[roomName] = [...list.filter((p) => p.identity !== identity), participant];
      recount(room, state.participants[roomName] ?? []);
      sendJson(res, 200, { ok: true, room, participant });
      return true;
    },
    onRequest: (req, res, ctx) => {
      if (!isLoopbackHost(req, res)) return twirp(res, 403, "permission_denied", "local requests only");
      const method = /^\/twirp\/livekit\.RoomService\/(\w+)$/.exec(req.pathname)?.[1];
      if (!method) return twirp(res, 404, "bad_route", `no handler for path "${req.pathname}"`);
      if (req.method !== "POST") return twirp(res, 404, "bad_route", `unsupported method "${req.method}" (only POST is allowed)`);
      if (!(req.headers["content-type"] ?? "").startsWith("application/json")) {
        return twirp(res, 404, "bad_route", `unexpected Content-Type: "${req.headers["content-type"] ?? ""}"`);
      }
      const token = bearerToken(req.headers);
      if (!token) return twirp(res, 401, "unauthenticated", "no authorization header");
      const claims = grants(token);
      if (typeof claims === "string") return twirp(res, 401, "unauthenticated", claims);
      const video = claims.video as Record<string, unknown>;
      const body = asRecord(req.body);
      if (!body) return twirp(res, 400, "malformed", "the json request could not be decoded");
      const state = ctx.getState();
      const roomName = asString(body.room) ?? "";
      const denied = () => twirp(res, 403, "permission_denied", "permissions denied");
      const admin = () => video.roomAdmin === true && (video.room === undefined || video.room === "" || video.room === roomName);
      const find = () => state.rooms.find((r) => r.name === roomName);
      const participantIn = (list: Participant[]) => list.find((p) => p.identity === asString(body.identity));
      switch (method) {
        case "CreateRoom": {
          if (video.roomCreate !== true) return denied();
          const name = asString(body.name);
          if (!name) return twirp(res, 400, "invalid_argument", "room name cannot be empty");
          if (name.length > 256) return twirp(res, 400, "invalid_argument", "room name is too long");
          return sendJson(res, 200, createRoom(state, name, body));
        }
        case "ListRooms": {
          if (video.roomList !== true) return denied();
          const names = Array.isArray(body.names) ? body.names.filter((n): n is string => typeof n === "string") : [];
          return sendJson(res, 200, { rooms: state.rooms.filter((r) => names.length === 0 || names.includes(r.name)) });
        }
        case "DeleteRoom": {
          if (video.roomCreate !== true) return denied();
          if (!find()) return twirp(res, 404, "not_found", "requested room does not exist");
          state.rooms = state.rooms.filter((r) => r.name !== roomName);
          delete state.participants[roomName];
          return sendJson(res, 200, {});
        }
        case "ListParticipants":
        case "RemoveParticipant":
        case "MutePublishedTrack":
        case "UpdateParticipant":
        case "SendData": {
          if (!admin()) return denied();
          const room = find();
          if (!room) return twirp(res, 404, "not_found", "requested room does not exist");
          const list = state.participants[roomName] ?? [];
          if (method === "ListParticipants") return sendJson(res, 200, { participants: list });
          if (method === "SendData") {
            const data = asString(body.data);
            if (data === undefined || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(data)) return twirp(res, 400, "invalid_argument", "data must be base64 encoded bytes");
            const kind = field(body, "kind") ?? "RELIABLE";
            if (![0, 1, "RELIABLE", "LOSSY"].includes(kind as string | number)) return twirp(res, 400, "invalid_argument", "invalid data packet kind");
            const destinations = field(body, "destination_identities");
            state.data.push({ room: roomName, topic: asString(body.topic) ?? "", kind: kind === 1 || kind === "LOSSY" ? "LOSSY" : "RELIABLE", bytes: data,
              destination_identities: Array.isArray(destinations) ? destinations.filter((d): d is string => typeof d === "string") : [] });
            return sendJson(res, 200, {});
          }
          const participant = participantIn(list);
          if (!participant) return twirp(res, 404, "not_found", "participant does not exist");
          if (method === "RemoveParticipant") {
            state.participants[roomName] = list.filter((p) => p !== participant);
            recount(room, state.participants[roomName] ?? []);
            return sendJson(res, 200, {});
          }
          if (method === "MutePublishedTrack") {
            const track = participant.tracks.find((t) => t.sid === asString(field(body, "track_sid")));
            if (!track) return twirp(res, 404, "not_found", "track does not exist");
            const muted = asBoolean(body.muted) ?? false;
            track.muted = muted;
            participant.version += 1;
            return sendJson(res, 200, { track });
          }
          const permission = asRecord(body.permission);
          const attributes = asRecord(body.attributes);
          if (asString(body.metadata) !== undefined) participant.metadata = asString(body.metadata) ?? "";
          if (asString(body.name) !== undefined) participant.name = asString(body.name) ?? "";
          if (permission) {
            participant.permission = { ...participant.permission, ...Object.fromEntries(Object.entries(permission).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()), v])) };
          }
          if (attributes) {
            for (const [k, v] of Object.entries(attributes)) {
              if (typeof v !== "string") return twirp(res, 400, "invalid_argument", "attribute values must be strings");
              if (v === "") delete participant.attributes[k];
              else participant.attributes[k] = v;
            }
          }
          participant.version += 1;
          return sendJson(res, 200, participant);
        }
        default:
          return twirp(res, 404, "bad_route", `no handler for path "${req.pathname}"`);
      }
    },
  });
}
