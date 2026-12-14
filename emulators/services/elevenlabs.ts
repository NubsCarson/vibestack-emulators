import type { ServerResponse } from "node:http";
import {
  asNumber,
  asRecord,
  asString,
  CORS_HEADERS,
  paginateSlice,
  sendBytes,
  sendJson,
  type EmulatorOptions,
  type RunningEmulator,
} from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { audioTypes, characterTimeline, digest, speech } from "./media.ts";
import { localOrigin } from "./shared.ts";

export interface ElevenLabsHistoryItem {
  readonly history_item_id: string;
  readonly voice_id: string;
  readonly model_id: string;
  readonly text: string;
  readonly output_format: string;
  readonly character_count: number;
}

export interface ElevenLabsEmulatorState {
  characters: number;
  history: ElevenLabsHistoryItem[];
}

const VOICES = [
  ["vEmuMarlowe0000000001", "Marlowe", "calm", "american", "male", "narration"],
  ["vEmuJuniper0000000002", "Juniper", "bright", "british", "female", "conversational"],
  ["vEmuOdessa00000000003", "Odessa", "warm", "australian", "female", "news"],
  ["vEmuTobias00000000004", "Tobias", "deep", "american", "male", "characters"],
] as const;

const LANGUAGES = [["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"], ["ja", "Japanese"]] as const;

const MODELS = [
  ["eleven_multilingual_v2", "Eleven Multilingual v2", 10000, 1],
  ["eleven_v3", "Eleven v3", 5000, 1],
  ["eleven_flash_v2_5", "Eleven Flash v2.5", 40000, 0.5],
  ["eleven_turbo_v2_5", "Eleven Turbo v2.5", 40000, 0.5],
  ["eleven_flash_v2", "Eleven Flash v2", 30000, 0.5],
  ["eleven_monolingual_v1", "Eleven English v1", 10000, 1],
].map(([model_id, name, limit, cost]) => ({
  model_id, name, description: `${String(name)} speech synthesis.`,
  can_be_finetuned: true, can_do_text_to_speech: true, can_do_voice_conversion: false, can_use_style: true,
  can_use_speaker_boost: true, serves_pro_voices: false, token_cost_factor: cost, requires_alpha_access: false,
  max_characters_request_free_user: Math.min(Number(limit), 2500), max_characters_request_subscribed_user: limit,
  maximum_text_length_per_request: limit, languages: LANGUAGES.map(([language_id, language]) => ({ language_id, name: language })),
  model_rates: { character_cost_multiplier: cost }, concurrency_group: "standard_quality",
}));

const OUTPUT_FORMATS = [
  "mp3_22050_32", "mp3_24000_48", "mp3_44100_32", "mp3_44100_64", "mp3_44100_96", "mp3_44100_128", "mp3_44100_192",
  ...[8000, 16000, 22050, 24000, 32000, 44100, 48000].flatMap((rate) => [`pcm_${String(rate)}`, `wav_${String(rate)}`]),
  "ulaw_8000", "alaw_8000", ...[32, 64, 96, 128, 192].map((kbps) => `opus_48000_${String(kbps)}`),
];

const detail = (res: ServerResponse, status: number, code: string, message: string) => sendJson(res, status, { detail: { status: code, message } });
const invalid = (res: ServerResponse, loc: readonly (string | number)[], msg: string, type: string, input: unknown) =>
  sendJson(res, 422, { detail: [{ type, loc, msg, input }] });

function voiceOf(origin: string, [voice_id, name, descriptive, accent, gender, use_case]: (typeof VOICES)[number]) {
  return {
    voice_id, name, category: "premade", description: `A ${descriptive} ${accent} voice for ${use_case}.`,
    labels: { accent, descriptive, age: "middle_aged", gender, language: "en", use_case },
    preview_url: `${origin}/previews/${voice_id}.mp3`, available_for_tiers: [],
    settings: { stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 1 },
    high_quality_base_model_ids: ["eleven_multilingual_v2", "eleven_v3", "eleven_flash_v2_5", "eleven_turbo_v2_5"],
    verified_languages: LANGUAGES.map(([language]) => ({ language, model_id: "eleven_multilingual_v2", accent })),
    is_owner: false, is_legacy: false, created_at_unix: null,
  };
}

export async function createElevenLabsEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<ElevenLabsEmulatorState>> {
  return createFixtureServer<ElevenLabsEmulatorState>({
    options,
    createInitial: () => ({ characters: 0, history: [] }),
    onRequest: (req, res, ctx) => {
      const origin = localOrigin(req, res);
      if (!origin) return;
      const preview = /^\/previews\/([\w]+)\.mp3$/.exec(req.pathname);
      if (req.method === "GET" && preview) {
        const voice = VOICES.find(([id]) => id === preview[1]);
        if (!voice) return detail(res, 404, "voice_not_found", "Preview not found.");
        const text = `Hello, I am ${voice[1]}.`;
        sendBytes(res, 200, speech("mp3", characterTimeline(text).words, text, 44100), "audio/mpeg");
        return;
      }
      const key = req.headers["xi-api-key"];
      if (key === undefined) return detail(res, 401, "needs_authorization", "Neither authorization header nor xi-api-key received, please provide one.");
      if (!isMarker("elevenlabs", req.method, req.pathname, "xi-api-key", key)) return detail(res, 401, "invalid_api_key", "Invalid API key");
      const state = ctx.getState();
      if (req.method === "GET" && req.pathname === "/v1/models") return sendJson(res, 200, MODELS);
      if (req.method === "GET" && req.pathname === "/v1/voices") return sendJson(res, 200, { voices: VOICES.map((v) => voiceOf(origin, v)) });
      if (req.method === "GET" && req.pathname === "/v2/voices") {
        const size = asNumber(req.query.page_size) ?? 10;
        if (!Number.isInteger(size) || size < 1 || size > 100) {
          return invalid(res, ["query", "page_size"], "Input should be less than or equal to 100", "less_than_equal", req.query.page_size);
        }
        const search = (req.query.search ?? "").toLowerCase();
        const matches = VOICES.filter((v) => !search || v.some((field) => field.toLowerCase().includes(search)));
        const page = paginateSlice(matches, req.query.next_page_token, size);
        return sendJson(res, 200, { voices: page.items.map((v) => voiceOf(origin, v)), has_more: page.hasMore, total_count: matches.length,
          next_page_token: page.hasMore ? page.nextCursor : null });
      }
      const voicePath = /^\/v1\/voices\/([^/]+)$/.exec(req.pathname);
      if (req.method === "GET" && voicePath) {
        const voice = VOICES.find(([id]) => id === voicePath[1]);
        return voice ? sendJson(res, 200, voiceOf(origin, voice))
          : detail(res, 404, "voice_not_found", `A voice with the voice_id ${voicePath[1] ?? ""} was not found.`);
      }
      if (req.method === "GET" && req.pathname === "/v1/user/subscription") {
        return sendJson(res, 200, { tier: "creator", character_count: state.characters, character_limit: 100000, can_extend_character_limit: false,
          allowed_to_extend_character_limit: false, voice_limit: 30, voice_slots_used: 0, professional_voice_limit: 1,
          can_extend_voice_limit: false, can_use_instant_voice_cloning: true, can_use_professional_voice_cloning: true,
          currency: "usd", status: "active", billing_period: "monthly_period", character_refresh_period: "monthly_period",
          next_character_count_reset_unix: 1767225600 });
      }
      const tts = /^\/v1\/text-to-speech\/([^/]+)(\/stream)?(\/with-timestamps)?$/.exec(req.pathname);
      if (req.method === "POST" && tts) {
        const [, voiceId = "", stream, timestamps] = tts;
        const body = asRecord(req.body);
        const text = asString(body?.text);
        const modelId = asString(body?.model_id) ?? "eleven_multilingual_v2";
        const format = req.query.output_format ?? "mp3_44100_128";
        if (!OUTPUT_FORMATS.includes(format)) {
          return invalid(res, ["query", "output_format"], `Input should be ${OUTPUT_FORMATS.map((f) => `'${f}'`).join(", ")}`, "enum", format);
        }
        if (!body) return invalid(res, ["body"], "Field required", "missing", null);
        if (text === undefined) return invalid(res, ["body", "text"], "Field required", "missing", body);
        const speed = asNumber(asRecord(body.voice_settings)?.speed);
        if (speed !== undefined && (speed < 0.7 || speed > 1.2)) {
          return invalid(res, ["body", "voice_settings", "speed"], speed < 0.7 ? "Input should be greater than or equal to 0.7" : "Input should be less than or equal to 1.2",
            speed < 0.7 ? "greater_than_equal" : "less_than_equal", speed);
        }
        const model = MODELS.find((m) => m.model_id === modelId);
        if (!model) return detail(res, 400, "model_not_found", `A model with model_id ${modelId} was not found.`);
        if (!VOICES.some(([id]) => id === voiceId)) return detail(res, 404, "voice_not_found", `A voice with the voice_id ${voiceId} was not found.`);
        if (!text.trim()) return detail(res, 400, "empty_text", "The text you provided is empty.");
        if (text.length > Number(model.maximum_text_length_per_request)) {
          return detail(res, 400, "max_character_limit_exceeded", `Text must be at most ${String(model.maximum_text_length_per_request)} characters for ${modelId}.`);
        }
        const [container = "mp3", rate = "44100", kbps = "128"] = format.split("_");
        const timeline = characterTimeline(text);
        const audio = speech(container, timeline.words, text, Number(rate), Number(kbps) * 1000);
        const historyId = digest(`${req.namespace}|${String(state.history.length)}|${text}`).slice(0, 20);
        state.characters += text.length;
        state.history.push({ history_item_id: historyId, voice_id: voiceId, model_id: modelId, text, output_format: format, character_count: text.length });
        const headers = { "request-id": digest(historyId).slice(0, 32), "history-item-id": historyId, "character-cost": String(text.length) };
        const alignment = (from = 0, to = timeline.characters.length) => ({
          characters: timeline.characters.slice(from, to),
          character_start_times_seconds: timeline.starts.slice(from, to),
          character_end_times_seconds: timeline.ends.slice(from, to),
        });
        if (timestamps && !stream) {
          return sendJson(res, 200, { audio_base64: audio.toString("base64"), alignment: alignment(), normalized_alignment: alignment() }, headers);
        }
        const type = audioTypes[container] ?? "application/octet-stream";
        if (!stream) return sendBytes(res, 200, audio, type, headers);
        const bounds = [0, ...timeline.words.slice(1).map((w) => timeline.starts.indexOf(w.start)), timeline.characters.length];
        res.writeHead(200, { ...CORS_HEADERS, ...headers, "content-type": timestamps ? "application/json" : type });
        bounds.slice(0, -1).forEach((from, i) => {
          const to = bounds[i + 1] ?? timeline.characters.length;
          const piece = audio.subarray(Math.floor((audio.length * i) / (bounds.length - 1)), Math.floor((audio.length * (i + 1)) / (bounds.length - 1)));
          res.write(timestamps ? `${JSON.stringify({ audio_base64: piece.toString("base64"), alignment: alignment(from, to), normalized_alignment: alignment(from, to) })}\n` : piece);
        });
        res.end();
        return;
      }
      detail(res, 404, "not_found", `No route for ${req.method} ${req.pathname}`);
    },
  });
}
