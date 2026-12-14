import { createHmac, timingSafeEqual } from "node:crypto";
import type { ServerResponse } from "node:http";
import {
  asNumber,
  asRecord,
  asString,
  sendBytes,
  sendJson,
  type EmulatorOptions,
  type ParsedRequest,
  type RunningEmulator,
} from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker, klingKeys } from "../data/markers.ts";
import { characterTimeline, colorOf, digest, extensionMime, fromHex, hex, image, mp4, sniffMime, speech, videoSize } from "./media.ts";
import { localOrigin } from "./shared.ts";

type Vendor = "runway" | "kling" | "heygen" | "hedra";
type Stage = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface VideoJob {
  readonly id: string;
  readonly vendor: Vendor;
  readonly kind: string;
  readonly ratio: string;
  readonly seconds: number;
  readonly createdAt: number;
  readonly input: Readonly<Record<string, unknown>>;
  readonly externalId?: string;
  readonly callbackUrl?: string;
  readonly callbackId?: string;
  readonly assetId?: string;
  stage: Stage;
  error?: string;
  polls: number;
  updatedAt: number;
}

export interface HedraAsset {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly createdAt: string;
  uploaded?: { readonly size: number; readonly mimeType: string; readonly filename: string };
}

export interface HeyGenEndpoint {
  readonly endpoint_id: string;
  readonly url: string;
  readonly events: readonly string[] | null;
  readonly secret: string;
  readonly created_at: string;
}

export interface VideoEmulatorState {
  seq: number;
  jobs: Record<string, VideoJob>;
  assets: Record<string, HedraAsset>;
  endpoints: Record<string, HeyGenEndpoint>;
  deliveries: { readonly vendor: Vendor; readonly url: string; readonly event: string; status: number | null }[];
}

const STATUS: Readonly<Record<Vendor, Readonly<Record<Stage, string>>>> = {
  runway: { queued: "PENDING", running: "RUNNING", succeeded: "SUCCEEDED", failed: "FAILED", cancelled: "CANCELLED" },
  kling: { queued: "submitted", running: "processing", succeeded: "succeed", failed: "failed", cancelled: "failed" },
  heygen: { queued: "pending", running: "processing", succeeded: "completed", failed: "failed", cancelled: "failed" },
  hedra: { queued: "queued", running: "processing", succeeded: "complete", failed: "error", cancelled: "error" },
};
const TERMINAL: readonly Stage[] = ["succeeded", "failed", "cancelled"];
const RUNWAY_VERSION = "2024-11-06";
const RUNWAY_MODELS: Readonly<Record<string, { readonly ratios: readonly string[]; readonly durations: readonly number[]; readonly fallback: number }>> = {
  gen4_turbo: { ratios: ["1280:720", "720:1280", "1104:832", "832:1104", "960:960", "1584:672"], durations: [2, 3, 4, 5, 6, 7, 8, 9, 10], fallback: 10 },
  "gen4.5": { ratios: ["1280:720", "720:1280", "1104:832", "832:1104", "960:960", "1584:672"], durations: [2, 3, 4, 5, 6, 7, 8, 9, 10], fallback: 10 },
  gen3a_turbo: { ratios: ["1280:768", "768:1280"], durations: [5, 10], fallback: 10 },
  veo3: { ratios: ["1280:720", "720:1280"], durations: [8], fallback: 8 },
  "veo3.1": { ratios: ["1280:720", "720:1280", "1080:1920", "1920:1080"], durations: [4, 6, 8], fallback: 8 },
  "veo3.1_fast": { ratios: ["1280:720", "720:1280", "1080:1920", "1920:1080"], durations: [4, 6, 8], fallback: 8 },
};
const KLING_MODELS = ["kling-v1", "kling-v1-5", "kling-v1-6", "kling-v2-master", "kling-v2-1", "kling-v2-1-master", "kling-v2-5-turbo", "kling-v2-6"];
const HEYGEN_AVATARS = [
  ["Avery_Desk_Front_public", "Avery at a desk", "female"],
  ["Rowan_Studio_Side_public", "Rowan in a studio", "male"],
  ["Sage_Outdoor_Casual_public", "Sage outdoors", "female"],
] as const;
const HEYGEN_TALKING_PHOTOS = [["tp_emu_lighthouse_keeper", "Lighthouse keeper"]] as const;
const HEYGEN_VOICES = [
  ["hv_emu_clear_en_f", "Clear", "English", "female"],
  ["hv_emu_steady_en_m", "Steady", "English", "male"],
  ["hv_emu_bright_es_f", "Brillante", "Spanish", "female"],
] as const;
const HEDRA_MODELS = [{
  id: "d1dd37a3-e39a-4854-a298-6510289f9cf2", slug: "character-3", name: "Character-3", type: "video",
  description: "Talking character video from a start keyframe and an audio track.",
  aspect_ratios: ["1:1", "16:9", "9:16"], resolutions: ["540p", "720p"], durations: [], requires_start_frame: true,
  requires_audio_input: false, price_details: { credit_cost: 6, billing_unit: "second" },
}, {
  id: "b4f7d2e6-3c1a-4f5e-9a8b-0c2d4e6f8a1b", slug: "emu-scene-1", name: "Scene", type: "video",
  description: "Text or image to scene video.", aspect_ratios: ["1:1", "16:9", "9:16"], resolutions: ["720p", "1080p"],
  durations: [5000, 10000], requires_start_frame: false, requires_audio_input: false, price_details: { credit_cost: 10, billing_unit: "generation" },
}];
const HEDRA_ASSET_TYPES = ["text", "image", "audio", "video", "voice", "three_d", "rich_text"];

const uuid = (seed: string) => {
  const h = digest(seed);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const clampSeconds = (n: number) => Math.min(60, Math.max(1, Math.round(n)));

export function isLoopbackUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

function media(origin: string, job: VideoJob) {
  const [width, height] = videoSize(job.ratio);
  const color = hex(colorOf(job.id));
  return {
    video: `${origin}/media/${String(width)}x${String(height)}-${String(job.seconds)}s-${color}.mp4`,
    thumbnail: `${origin}/media/${String(width)}x${String(height)}-${color}.png`,
  };
}

function sendMedia(req: ParsedRequest, res: ServerResponse): boolean {
  if (req.method !== "GET") return false;
  const video = /^\/media\/(\d{2,4})x(\d{2,4})-(\d{1,2})s-([0-9a-f]{6})\.mp4$/.exec(req.pathname);
  const still = /^\/media\/(\d{1,4})x(\d{1,4})-([0-9a-f]{6})\.(png|jpg|webp)$/.exec(req.pathname);
  const audio = /^\/media\/(\d{1,2})s-([0-9a-f]{6})\.mp3$/.exec(req.pathname);
  if (video) {
    const [, w = "64", h = "36", s = "5", c = "808080"] = video;
    if (Number(w) % 2 || Number(h) % 2 || Number(w) > 256 || Number(h) > 256 || Number(s) < 1) return false;
    sendBytes(res, 200, mp4(Number(w), Number(h), Number(s), fromHex(c)), "video/mp4");
    return true;
  }
  if (still) {
    const [, w = "64", h = "64", c = "808080", ext = "png"] = still;
    if (!Number(w) || !Number(h) || Number(w) > 2048 || Number(h) > 2048) return false;
    const format = ext === "jpg" ? "jpeg" : ext;
    sendBytes(res, 200, image(format, Number(w), Number(h), fromHex(c)), `image/${format}`);
    return true;
  }
  if (audio) {
    const text = "Synthetic audio asset";
    const seconds = Math.max(1, Number(audio[1]));
    sendBytes(res, 200, speech("mp3", [{ word: text, start: 0, end: seconds }], text, 44100), "audio/mpeg");
    return true;
  }
  return false;
}

function klingDenied(header: string | undefined): [number, string] | undefined {
  const token = /^Bearer\s+(\S+)$/i.exec(header ?? "")?.[1];
  if (!header) return [1001, "Authorization is empty"];
  const [head = "", body = "", signature = ""] = token?.split(".") ?? [];
  const decode = (part: string) => {
    try {
      return asRecord(JSON.parse(Buffer.from(part, "base64url").toString("utf8")));
    } catch {
      return undefined;
    }
  };
  const header64 = decode(head);
  const claims = decode(body);
  if (!token || header64?.alg !== "HS256" || !claims || !signature) return [1002, "Authorization is invalid"];
  const expected = createHmac("sha256", klingKeys.secretKey).update(`${head}.${body}`).digest();
  const given = Buffer.from(signature, "base64url");
  if (claims.iss !== klingKeys.accessKey || given.length !== expected.length || !timingSafeEqual(given, expected)) return [1000, "Authentication failed"];
  const now = Date.now() / 1000;
  if (typeof claims.nbf === "number" && claims.nbf > now) return [1003, "Authorization is not yet valid"];
  if (typeof claims.exp !== "number" || claims.exp <= now) return [1004, "Authorization has expired"];
  return undefined;
}

export async function createVideoEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<VideoEmulatorState>> {
  const deliver = (state: VideoEmulatorState, vendor: Vendor, url: string, event: string, payload: unknown, secret?: string) => {
    const body = JSON.stringify(payload);
    const signature: Record<string, string> = secret ? { signature: createHmac("sha256", secret).update(body).digest("hex") } : {};
    const record: VideoEmulatorState["deliveries"][number] = { vendor, url, event, status: null };
    state.deliveries.push(record);
    void fetch(url, { method: "POST", redirect: "error", body, headers: { "content-type": "application/json", ...signature } })
      .then(async (response) => {
        record.status = response.status;
        await response.body?.cancel();
      }, () => { record.status = 0; });
  };

  const klingTask = (origin: string, job: VideoJob) => ({
    task_id: job.id,
    task_status: STATUS.kling[job.stage],
    task_status_msg: job.error ?? "",
    task_info: job.externalId ? { external_task_id: job.externalId } : {},
    created_at: job.createdAt,
    updated_at: job.updatedAt,
    ...(job.stage === "succeeded" ? { task_result: { videos: [{ id: uuid(`${job.id}|video`), url: media(origin, job).video, duration: String(job.seconds) }] } } : {}),
  });

  const heygenEvent = (origin: string, job: VideoJob) => job.stage === "succeeded"
    ? { event_type: "avatar_video.success", event_data: { video_id: job.id, url: media(origin, job).video, gif_download_url: media(origin, job).thumbnail,
      video_share_page_url: `${origin}/media/share/${job.id}`, folder_id: "", callback_id: job.callbackId ?? null } }
    : { event_type: "avatar_video.fail", event_data: { video_id: job.id, msg: job.error ?? "Video rendering failed", callback_id: job.callbackId ?? null } };

  const transition = (state: VideoEmulatorState, origin: string, job: VideoJob, stage: Stage, error?: string) => {
    if (job.stage === stage) return;
    job.stage = stage;
    job.updatedAt += 1000;
    if (stage === "failed") job.error = error ?? "The generation failed.";
    if (job.vendor === "kling" && job.callbackUrl) deliver(state, "kling", job.callbackUrl, STATUS.kling[stage], klingTask(origin, job));
    if (job.vendor === "heygen" && (stage === "succeeded" || stage === "failed")) {
      const event = heygenEvent(origin, job);
      for (const endpoint of Object.values(state.endpoints)) {
        if (!endpoint.events || endpoint.events.includes(event.event_type)) deliver(state, "heygen", endpoint.url, event.event_type, event, endpoint.secret);
      }
    }
  };

  const poll = (state: VideoEmulatorState, origin: string, job: VideoJob) => {
    job.polls += 1;
    if (job.stage === "queued") transition(state, origin, job, "running");
    else if (job.stage === "running") transition(state, origin, job, "succeeded");
  };

  const create = (state: VideoEmulatorState, ns: string, vendor: Vendor, fields: Omit<VideoJob, "id" | "vendor" | "stage" | "polls" | "createdAt" | "updatedAt">) => {
    state.seq += 1;
    const seed = `${ns}|${vendor}|${String(state.seq)}`;
    const id = vendor === "runway" || vendor === "hedra" ? uuid(seed) : vendor === "kling" ? `Cj${digest(seed).slice(0, 22)}` : digest(seed).slice(0, 32);
    const createdAt = 1765000000000 + state.seq * 1000;
    const job: VideoJob = { id, vendor, stage: "queued", polls: 0, createdAt, updatedAt: createdAt, ...fields };
    state.jobs[id] = job;
    return job;
  };

  const findJob = (state: VideoEmulatorState, vendor: Vendor, id: string | undefined) =>
    Object.values(state.jobs).find((job) => job.vendor === vendor && (job.id === id || (id !== undefined && job.externalId === id)));

  return createFixtureServer<VideoEmulatorState>({
    options: { maxBodyBytes: 32 * 1024 * 1024, ...options },
    createInitial: () => ({ seq: 0, jobs: {}, assets: {}, endpoints: {}, deliveries: [] }),
    onControl: (req, res, ctx) => {
      if (req.method !== "POST" || req.pathname !== "/__control/video") return false;
      const origin = localOrigin(req, res);
      if (!origin) return true;
      const body = asRecord(req.body);
      const state = ctx.getState();
      const job = state.jobs[asString(body?.id) ?? ""];
      const stage = asString(body?.status);
      if (!job) {
        sendJson(res, 404, { ok: false, error: "Unknown job id" });
        return true;
      }
      if (stage !== undefined && !["queued", "running", "succeeded", "failed"].includes(stage)) {
        sendJson(res, 400, { ok: false, error: "status must be queued, running, succeeded or failed" });
        return true;
      }
      if (stage) transition(state, origin, job, stage as Stage, asString(body?.error));
      else poll(state, origin, job);
      sendJson(res, 200, { ok: true, id: job.id, vendor: job.vendor, status: job.stage });
      return true;
    },
    onRequest: async (req, res, ctx) => {
      if (sendMedia(req, res)) return;
      const origin = localOrigin(req, res);
      if (!origin) return;
      const state = ctx.getState();
      const body = asRecord(req.body);
      const path = req.pathname;

      if (path === "/v1/image_to_video" || path.startsWith("/v1/tasks/")) {
        const fail = (status: number, error: string, issues?: unknown) => sendJson(res, status, { error, ...(issues ? { issues } : {}) });
        if (!isMarker("video", req.method, path, "authorization", req.headers.authorization)) {
          return fail(401, req.headers.authorization ? "Invalid API key. Check the Authorization header." : "Missing Authorization header.");
        }
        if (req.headers["x-runway-version"] !== RUNWAY_VERSION) {
          return fail(400, `The X-Runway-Version header must be set to ${RUNWAY_VERSION}.`);
        }
        if (req.method === "POST" && path === "/v1/image_to_video") {
          const issue = (field: string, message: string) => fail(400, "Validation of body failed", [{ code: "invalid", path: [field], message }]);
          if (!body) return fail(400, "Validation of body failed", [{ code: "invalid_type", path: [], message: "Expected object" }]);
          const model = asString(body.model);
          const spec = model ? RUNWAY_MODELS[model] : undefined;
          if (!model || !spec) return issue("model", `Invalid enum value. Expected ${Object.keys(RUNWAY_MODELS).map((m) => `'${m}'`).join(" | ")}`);
          const images = typeof body.promptImage === "string" ? [{ uri: body.promptImage }] : Array.isArray(body.promptImage) ? body.promptImage.map(asRecord) : [];
          const uriOk = (uri: unknown) => typeof uri === "string" && (/^https:\/\//.test(uri) || /^data:image\/(?:png|jpeg|webp);base64,/.test(uri));
          if (!images.length || images.some((entry) => !uriOk(entry?.uri))) return issue("promptImage", "promptImage must be an HTTPS URL or an image data URI");
          const ratio = asString(body.ratio);
          if (!ratio || !spec.ratios.includes(ratio)) return issue("ratio", `Invalid enum value. Expected ${spec.ratios.map((r) => `'${r}'`).join(" | ")}`);
          const duration = body.duration === undefined ? spec.fallback : asNumber(body.duration);
          if (duration === undefined || !spec.durations.includes(duration)) return issue("duration", `duration must be one of ${spec.durations.join(", ")}`);
          if (body.promptText !== undefined && (typeof body.promptText !== "string" || body.promptText.length > 1000)) {
            return issue("promptText", "String must contain at most 1000 character(s)");
          }
          const job = create(state, req.namespace, "runway", { kind: "image_to_video", ratio, seconds: duration, input: { model, promptText: body.promptText ?? null } });
          return sendJson(res, 200, { id: job.id });
        }
        const job = findJob(state, "runway", path.slice("/v1/tasks/".length));
        if (!job) return fail(404, "Task not found.");
        if (req.method === "DELETE") {
          if (TERMINAL.includes(job.stage)) delete state.jobs[job.id];
          else transition(state, origin, job, "cancelled");
          res.writeHead(204).end();
          return;
        }
        if (req.method !== "GET") return fail(405, "Method not allowed.");
        poll(state, origin, job);
        return sendJson(res, 200, {
          id: job.id, status: STATUS.runway[job.stage], createdAt: new Date(job.createdAt).toISOString(),
          ...(job.stage === "running" ? { progress: 0.5 } : {}),
          ...(job.stage === "succeeded" ? { output: [media(origin, job).video] } : {}),
          ...(job.stage === "failed" ? { failure: job.error, failureCode: "INTERNAL.BAD_OUTPUT.CODE01" } : {}),
        });
      }

      const kling = /^\/v1\/videos\/(text2video|image2video)(?:\/([\w-]+))?$/.exec(path);
      if (kling) {
        const requestId = digest(`${req.namespace}|${String(state.seq)}|${path}`).slice(0, 32);
        const fail = (status: number, code: number, message: string) => sendJson(res, status, { code, message, request_id: requestId });
        const denied = klingDenied(req.headers.authorization);
        if (denied) return fail(401, ...denied);
        const [, kind = "text2video", id] = kling;
        if (req.method === "POST" && !id) {
          if (!body) return fail(400, 1200, "Invalid request parameters");
          const model = asString(body.model_name) ?? "kling-v1";
          const prompt = asString(body.prompt);
          const duration = asString(body.duration) ?? "5";
          const ratio = asString(body.aspect_ratio) ?? "16:9";
          const callback = asString(body.callback_url);
          const externalId = asString(body.external_task_id);
          if (!KLING_MODELS.includes(model)) return fail(400, 1201, `model_name is invalid: ${model}`);
          if (kind === "text2video" && !prompt?.trim()) return fail(400, 1201, "prompt is required");
          if (kind === "image2video" && !asString(body.image) && !asString(body.image_tail)) return fail(400, 1201, "image or image_tail is required");
          if ((prompt?.length ?? 0) > 2500) return fail(400, 1201, "prompt must not exceed 2500 characters");
          if (!["5", "10"].includes(duration)) return fail(400, 1201, "duration must be 5 or 10");
          if (!["16:9", "9:16", "1:1"].includes(ratio)) return fail(400, 1201, "aspect_ratio must be 16:9, 9:16 or 1:1");
          if (body.mode !== undefined && !["std", "pro"].includes(String(body.mode))) return fail(400, 1201, "mode must be std or pro");
          const cfg = body.cfg_scale === undefined ? 0.5 : asNumber(body.cfg_scale);
          if (cfg === undefined || cfg < 0 || cfg > 1) return fail(400, 1201, "cfg_scale must be between 0 and 1");
          if (callback !== undefined && !isLoopbackUrl(callback)) return fail(400, 1201, "callback_url must be a loopback URL (127.0.0.1, localhost or [::1]) in the emulator");
          if (externalId && findJob(state, "kling", externalId)) return fail(400, 1201, "external_task_id already exists");
          const job = create(state, req.namespace, "kling", {
            kind, ratio, seconds: Number(duration), input: { model_name: model, prompt: prompt ?? "" },
            ...(externalId ? { externalId } : {}), ...(callback ? { callbackUrl: callback } : {}),
          });
          return sendJson(res, 200, { code: 0, message: "SUCCEED", request_id: requestId, data: klingTask(origin, job) });
        }
        if (req.method !== "GET") return fail(404, 1202, "Invalid request method");
        if (!id) {
          const page = asNumber(req.query.pageNum) ?? 1;
          const size = asNumber(req.query.pageSize) ?? 30;
          if (!Number.isInteger(page) || page < 1 || page > 1000 || !Number.isInteger(size) || size < 1 || size > 500) {
            return fail(400, 1201, "pageNum must be 1-1000 and pageSize 1-500");
          }
          const tasks = Object.values(state.jobs).filter((job) => job.vendor === "kling" && job.kind === kind).reverse();
          return sendJson(res, 200, { code: 0, message: "SUCCEED", request_id: requestId,
            data: tasks.slice((page - 1) * size, page * size).map((job) => klingTask(origin, job)) });
        }
        const job = findJob(state, "kling", id);
        if (job?.kind !== kind) return fail(404, 1203, "Requested resource does not exist");
        poll(state, origin, job);
        return sendJson(res, 200, { code: 0, message: "SUCCEED", request_id: requestId, data: klingTask(origin, job) });
      }

      const heygen = ["/v2/video/generate", "/v1/video_status.get", "/v2/avatars", "/v2/voices"].includes(path) || path.startsWith("/v1/webhook/");
      if (heygen) {
        const fail = (status: number, code: string, message: string) => sendJson(res, status, { data: null, error: { code, message } });
        if (!isMarker("video", req.method, path, "x-api-key", req.headers["x-api-key"])) {
          return fail(401, "unauthorized", "Invalid or expired API key. Verify your x-api-key header.");
        }
        if (req.method === "GET" && path === "/v2/avatars") {
          return sendJson(res, 200, { error: null, data: {
            avatars: HEYGEN_AVATARS.map(([avatar_id, avatar_name, gender]) => ({ avatar_id, avatar_name, gender,
              preview_image_url: `${origin}/media/360x640-${hex(colorOf(avatar_id))}.jpg`, preview_video_url: `${origin}/media/36x64-5s-${hex(colorOf(avatar_id))}.mp4`, premium: false })),
            talking_photos: HEYGEN_TALKING_PHOTOS.map(([talking_photo_id, talking_photo_name]) => ({ talking_photo_id, talking_photo_name,
              preview_image_url: `${origin}/media/512x512-${hex(colorOf(talking_photo_id))}.png` })),
          } });
        }
        if (req.method === "GET" && path === "/v2/voices") {
          return sendJson(res, 200, { error: null, data: { voices: HEYGEN_VOICES.map(([voice_id, name, language, gender]) => ({
            voice_id, name, language, gender, preview_audio: `${origin}/media/3s-${hex(colorOf(voice_id))}.mp3`, support_pause: true,
            emotion_support: false, support_interactive_avatar: false, support_locale: false })) } });
        }
        if (req.method === "POST" && path === "/v1/webhook/endpoint.add") {
          const url = asString(body?.url);
          const events = body?.events === undefined || body.events === null ? null : Array.isArray(body.events) ? body.events.map(String) : undefined;
          if (!url || !isLoopbackUrl(url)) return fail(400, "invalid_parameter", "url must be a loopback URL (127.0.0.1, localhost or [::1]) in the emulator");
          if (events === undefined || events?.some((e) => !["avatar_video.success", "avatar_video.fail"].includes(e))) {
            return fail(400, "invalid_parameter", "events must contain only avatar_video.success or avatar_video.fail");
          }
          state.seq += 1;
          const endpointId = digest(`${req.namespace}|endpoint|${String(state.seq)}`).slice(0, 32);
          const endpoint: HeyGenEndpoint = { endpoint_id: endpointId, url, events, secret: `whsec_${digest(`heygen|${endpointId}`).slice(0, 32)}`,
            created_at: new Date(1765000000000 + state.seq * 1000).toISOString() };
          state.endpoints[endpointId] = endpoint;
          return sendJson(res, 200, { code: 100, data: { ...endpoint, username: "", status: "enabled" }, msg: null, message: null });
        }
        if (req.method === "GET" && path === "/v1/webhook/endpoint.list") {
          return sendJson(res, 200, { code: 100, data: Object.values(state.endpoints).map((e) => ({ ...e, username: "", status: "enabled" })), msg: null, message: null });
        }
        if (req.method === "DELETE" && path === "/v1/webhook/endpoint.delete") {
          const id = req.query.endpoint_id ?? "";
          if (!state.endpoints[id]) return fail(404, "not_found", "Webhook endpoint not found");
          delete state.endpoints[id];
          return sendJson(res, 200, { code: 100, data: null, msg: null, message: null });
        }
        if (req.method === "POST" && path === "/v2/video/generate") {
          const inputs = Array.isArray(body?.video_inputs) ? body.video_inputs.map((v) => asRecord(v) ?? {}) : [];
          if (!inputs.length || inputs.length > 50) return fail(400, "invalid_parameter", "video_inputs must contain between 1 and 50 scenes");
          let seconds = 0;
          for (const [index, scene] of inputs.entries()) {
            const character = asRecord(scene.character);
            const voice = asRecord(scene.voice);
            const at = `video_inputs[${String(index)}]`;
            if (character?.type === "avatar" && !HEYGEN_AVATARS.some(([id]) => id === character.avatar_id)) {
              return fail(400, "avatar_not_found", `Avatar ${String(character.avatar_id)} not found or no longer available`);
            }
            if (character?.type === "talking_photo" && !HEYGEN_TALKING_PHOTOS.some(([id]) => id === character.talking_photo_id)) {
              return fail(400, "talking_photo_not_found", `Talking photo ${String(character.talking_photo_id)} not found`);
            }
            if (character?.type !== "avatar" && character?.type !== "talking_photo") return fail(400, "invalid_parameter", `${at}.character.type must be avatar or talking_photo`);
            if (voice?.type === "text") {
              const text = asString(voice.input_text) ?? "";
              if (!text.trim() || text.length > 5000) return fail(400, "invalid_parameter", `${at}.voice.input_text must be 1-5000 characters`);
              if (!HEYGEN_VOICES.some(([id]) => id === voice.voice_id)) return fail(400, "voice_not_found", `Voice ${String(voice.voice_id)} not found`);
              seconds += characterTimeline(text).seconds;
            } else if (voice?.type === "audio") {
              if (!asString(voice.audio_url) && !asString(voice.audio_asset_id)) return fail(400, "invalid_parameter", `${at}.voice.audio_url is required`);
              seconds += 5;
            } else if (voice?.type === "silence") seconds += asNumber(voice.duration) ?? 1;
            else return fail(400, "invalid_parameter", `${at}.voice.type must be text, audio or silence`);
          }
          const dimension = asRecord(body?.dimension);
          const width = asNumber(dimension?.width) ?? 1280;
          const height = asNumber(dimension?.height) ?? 720;
          if (width < 128 || height < 128 || width > 4096 || height > 4096) return fail(400, "invalid_parameter", "dimension must be between 128 and 4096 pixels");
          const job = create(state, req.namespace, "heygen", { kind: "avatar_video", ratio: `${String(width)}:${String(height)}`, seconds: clampSeconds(seconds),
            input: { title: body?.title ?? null }, ...(asString(body?.callback_id) ? { callbackId: asString(body?.callback_id) } : {}) });
          return sendJson(res, 200, { error: null, data: { video_id: job.id } });
        }
        if (req.method === "GET" && path === "/v1/video_status.get") {
          const id = req.query.video_id;
          if (!id) return sendJson(res, 400, { code: 400, data: null, message: "video_id is required" });
          const job = findJob(state, "heygen", id);
          if (!job) return sendJson(res, 404, { code: 404, data: null, message: "Video not found" });
          poll(state, origin, job);
          const done = job.stage === "succeeded";
          return sendJson(res, 200, { code: 100, message: "Success", data: {
            id: job.id, status: STATUS.heygen[job.stage], callback_id: job.callbackId ?? null, created_at: Math.floor(job.createdAt / 1000),
            duration: done ? job.seconds : null, video_url: done ? media(origin, job).video : null, video_url_caption: null,
            thumbnail_url: done ? media(origin, job).thumbnail : null, gif_url: done ? media(origin, job).thumbnail : null, caption_url: null,
            error: job.stage === "failed" ? { code: 40119, message: job.error, detail: job.error } : null,
          } });
        }
        return fail(404, "not_found", `No route for ${req.method} ${path}`);
      }

      if (path.startsWith("/web-app/public/")) {
        const fail = (status: number, detail: unknown) => sendJson(res, status, { detail });
        const key = req.headers["x-api-key"];
        if (!key) return fail(401, "Not authenticated");
        if (!isMarker("video", req.method, path, "x-api-key", key)) return fail(401, "Invalid API key");
        const route = path.slice("/web-app/public".length);
        const missing = (loc: readonly string[]) => fail(422, [{ type: "missing", loc, msg: "Field required", input: body ?? null }]);
        const assetView = (asset: HedraAsset) => {
          const generation = Object.values(state.jobs).find((job) => job.assetId === asset.id);
          const color = hex(colorOf(asset.id));
          const url = generation ? (generation.stage === "succeeded" ? media(origin, generation).video : null)
            : asset.uploaded ? asset.type === "image" ? `${origin}/media/512x512-${color}.png` : asset.type === "audio" ? `${origin}/media/5s-${color}.mp3` : null : null;
          return { id: asset.id, name: asset.name, type: asset.type, created_at: asset.createdAt, thumbnail_url: url && asset.type !== "audio" ? `${origin}/media/512x512-${color}.png` : null,
            asset: url ? { url, ...(asset.uploaded ? { size: asset.uploaded.size, mime_type: asset.uploaded.mimeType } : {}) } : null };
        };
        if (req.method === "GET" && route === "/models") return sendJson(res, 200, HEDRA_MODELS);
        if (req.method === "POST" && route === "/assets") {
          if (!body) return missing(["body"]);
          const name = asString(body.name);
          const type = asString(body.type);
          if (!name) return missing(["body", "name"]);
          if (!type || !HEDRA_ASSET_TYPES.includes(type)) {
            return fail(422, [{ type: "enum", loc: ["body", "type"], msg: `Input should be ${HEDRA_ASSET_TYPES.map((t) => `'${t}'`).join(", ")}`, input: type ?? null }]);
          }
          state.seq += 1;
          const asset: HedraAsset = { id: uuid(`${req.namespace}|asset|${String(state.seq)}`), name, type, createdAt: new Date(1765000000000 + state.seq * 1000).toISOString() };
          state.assets[asset.id] = asset;
          return sendJson(res, 200, { id: asset.id, name, type });
        }
        const upload = /^\/assets\/([\w-]+)\/upload$/.exec(route);
        if (req.method === "POST" && upload) {
          const asset = state.assets[upload[1] ?? ""];
          if (!asset) return fail(404, "Asset not found");
          const type = req.headers["content-type"] ?? "";
          const form = type.startsWith("multipart/form-data")
            ? await new Response(new Uint8Array(req.rawBytes), { headers: { "content-type": type } }).formData().catch(() => undefined) : undefined;
          const file = form?.get("file");
          if (!(file instanceof File) || !file.size) return fail(422, [{ type: "missing", loc: ["body", "file"], msg: "Field required", input: null }]);
          const declared = ["", "text/plain", "application/octet-stream"].includes(file.type.split(";")[0] ?? "") ? undefined : file.type;
          const mimeType = sniffMime(Buffer.from(await file.arrayBuffer())) ?? extensionMime(file.name) ?? declared;
          const expected = asset.type === "voice" ? "audio" : asset.type;
          if (["image", "audio", "video"].includes(expected) && mimeType && !mimeType.startsWith(`${expected}/`)) {
            return fail(400, `Expected a ${expected} file for a ${asset.type} asset, got ${mimeType}`);
          }
          asset.uploaded = { size: file.size, mimeType: mimeType ?? (file.type || "application/octet-stream"), filename: file.name };
          return sendJson(res, 200, assetView(asset));
        }
        if (req.method === "GET" && route === "/assets") {
          const type = req.query.type;
          if (!type) return fail(422, [{ type: "missing", loc: ["query", "type"], msg: "Field required", input: null }]);
          const ids = req.query.ids?.split(",").filter(Boolean);
          return sendJson(res, 200, Object.values(state.assets).filter((a) => a.type === type && (!ids || ids.includes(a.id))).map(assetView));
        }
        if (req.method === "POST" && route === "/generations") {
          if (!body) return missing(["body"]);
          if (body.type !== "video") return fail(422, [{ type: "union_tag_invalid", loc: ["body"], msg: "Input tag does not match any of the expected tags: 'video'", input: body.type ?? null }]);
          const inputs = asRecord(body.generated_video_inputs);
          if (!inputs) return missing(["body", "generated_video_inputs"]);
          const prompt = asString(inputs.text_prompt);
          if (prompt === undefined) return missing(["body", "generated_video_inputs", "text_prompt"]);
          const model = HEDRA_MODELS.find((m) => m.id === asString(body.ai_model_id) || m.slug === asString(inputs.model_slug)) ?? HEDRA_MODELS[0];
          if (!model) return fail(404, "Model not found");
          const ratio = asString(inputs.aspect_ratio) ?? "16:9";
          if (!model.aspect_ratios.includes(ratio)) return fail(400, `aspect_ratio must be one of ${model.aspect_ratios.join(", ")}`);
          const resolution = asString(inputs.resolution) ?? model.resolutions[0];
          if (resolution && !model.resolutions.includes(resolution)) return fail(400, `resolution must be one of ${model.resolutions.join(", ")}`);
          const ready = (id: unknown, type: string) => {
            const asset = typeof id === "string" ? state.assets[id] : undefined;
            return asset?.type === type && asset.uploaded !== undefined;
          };
          if (model.requires_start_frame && !body.start_keyframe_id) return fail(400, `${model.name} requires start_keyframe_id`);
          if (body.start_keyframe_id !== undefined && !ready(body.start_keyframe_id, "image")) return fail(404, "Start keyframe asset not found or not uploaded");
          if (body.audio_id !== undefined && !ready(body.audio_id, "audio")) return fail(404, "Audio asset not found or not uploaded");
          const durationMs = asNumber(inputs.duration_ms) ?? (model.durations[0] ?? 5000);
          if (durationMs < 1000 || durationMs > 60000) return fail(400, "duration_ms must be between 1000 and 60000");
          state.seq += 1;
          const asset: HedraAsset = { id: uuid(`${req.namespace}|asset|${String(state.seq)}`), name: prompt.slice(0, 40) || "Generated video", type: "video",
            createdAt: new Date(1765000000000 + state.seq * 1000).toISOString() };
          state.assets[asset.id] = asset;
          const job = create(state, req.namespace, "hedra", { kind: "video", ratio, seconds: clampSeconds(durationMs / 1000), assetId: asset.id,
            input: { ai_model_id: model.id, text_prompt: prompt } });
          return sendJson(res, 200, { id: job.id, asset_id: asset.id, type: "video", status: STATUS.hedra[job.stage], progress: 0, eta_sec: job.seconds * 6,
            created_at: new Date(job.createdAt).toISOString(), ai_model_id: model.id, start_keyframe_id: body.start_keyframe_id ?? null,
            audio_id: body.audio_id ?? null, generated_video_inputs: { ...inputs, aspect_ratio: ratio, resolution, duration_ms: durationMs } });
        }
        const status = /^\/generations\/([\w-]+)\/status$/.exec(route);
        if (req.method === "GET" && status) {
          const job = findJob(state, "hedra", status[1]);
          if (!job) return fail(404, "Generation not found");
          poll(state, origin, job);
          const done = job.stage === "succeeded";
          return sendJson(res, 200, { id: job.id, asset_id: job.assetId, type: "video", status: STATUS.hedra[job.stage],
            progress: done ? 1 : job.stage === "running" ? 0.5 : 0, created_at: new Date(job.createdAt).toISOString(),
            ...(done ? { url: media(origin, job).video, download_url: media(origin, job).video } : {}),
            ...(job.stage === "failed" ? { error_message: job.error } : {}), ...(TERMINAL.includes(job.stage) ? {} : { eta_sec: job.seconds * 3 }) });
        }
        return fail(404, "Not Found");
      }
      sendJson(res, 404, { error: `No route for ${req.method} ${path}` });
    },
  });
}
