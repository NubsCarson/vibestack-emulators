import { randomUUID } from "node:crypto";
import { STATUS_CODES, type IncomingMessage, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import {
  acceptWebSocket,
  asNumber,
  asRecord,
  asString,
  asStringArray,
  createVoiceTranscriptMap,
  extractWavTranscriptTag,
  sendBytes,
  sendJson,
  sendSseStream,
  type EmulatorOptions,
  type EmulatorWebSocket,
  type RunningEmulator,
} from "vibestack/emulate";

export interface CartesiaEmulatorState {
  ttsCalls: number;
  sttCalls: number;
  wsSessions: number;
  lastTranscript: string | undefined;
  scriptedTranscripts: string[];
}

export interface CartesiaEmulatorOptions extends EmulatorOptions {
  readonly defaultVoiceId?: string;
  readonly defaultModelId?: string;
}

type Problem = { readonly status: number; readonly title: string; readonly message: string; readonly code: string | null };
type Format = { readonly container: string; readonly encoding: string; readonly sampleRate: number; readonly bitRate: number };
type Word = { readonly word: string; readonly start: number; readonly end: number };
type Speech = { readonly transcript: string; readonly format: Format; readonly words: boolean; readonly phonemes: boolean };

const ttsEncodings = ["pcm_s16le", "pcm_f32le", "pcm_mulaw", "pcm_alaw"];
const sampleRates = [8000, 16000, 22050, 24000, 44100, 48000];
const bitRates = [32000, 64000, 96000, 128000, 192000];
const widths: Readonly<Record<string, number>> = { pcm_s16le: 2, pcm_s32le: 4, pcm_f16le: 2, pcm_f32le: 4, pcm_mulaw: 1, pcm_alaw: 1 };
const wavCodes: Readonly<Record<string, number>> = { pcm_s16le: 1, pcm_f32le: 3, pcm_alaw: 6, pcm_mulaw: 7 };
const contentTypes: Readonly<Record<string, string>> = { wav: "audio/wav", mp3: "audio/mpeg", raw: "application/octet-stream" };
const structuredErrors = "2026-03-01";

const problem = (status: number, title: string, message: string, code: string | null = null): Problem => ({ status, title, message, code });
const invalid = (message: string, code: string | null = null) => problem(400, "Invalid request", message, code);
const isProblem = (value: object): value is Problem => "status" in value;
const errorBody = (p: Problem) => ({ error_code: p.code, title: p.title, message: p.message, request_id: randomUUID() });
const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

const dated = (version: string | undefined) => version !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(version) ? version : "";

function gate(method: string, path: string, headers: Readonly<Record<string, string | undefined>>, query: URLSearchParams) {
  if (dated(query.get("cartesia_version") ?? headers["cartesia-version"]) < "2024-06-10") {
    return problem(400, "Invalid API version", "Send a Cartesia-Version header dated 2024-06-10 or later");
  }
  const credentials = [
    ["x-api-key", headers["x-api-key"]],
    ["authorization", headers.authorization],
    ["?api_key", query.get("api_key") ?? undefined],
    ["?access_token", query.get("access_token") ?? undefined],
  ].filter((entry): entry is [string, string] => entry[1] !== undefined);
  if (!credentials.length) return problem(401, "Unauthorized", "Send an API key with X-API-Key or Authorization: Bearer");
  if (!credentials.every(([name, value]) => isMarker("cartesia", method, path, name, value))) {
    return problem(401, "Unauthorized", "Use a synthetic Cartesia test credential from the emulator manifest");
  }
  return undefined;
}

function sendProblem(res: ServerResponse, p: Problem, version?: string) {
  if (dated(version) >= structuredErrors) sendJson(res, p.status, errorBody(p));
  else sendBytes(res, p.status, Buffer.from(`${p.title}: ${p.message}`), "text/plain; charset=utf-8");
}

function refuse(socket: Duplex, p: Problem) {
  const body = JSON.stringify(errorBody(p));
  socket.end(`HTTP/1.1 ${p.status} ${STATUS_CODES[p.status] ?? ""}\r\ncontent-type: application/json\r\n` +
    `content-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`);
}

function outputFormat(value: unknown, containers: readonly string[]): Format | Problem {
  const format = asRecord(value);
  const container = asString(format?.container);
  if (!format || !container || !containers.includes(container)) {
    return invalid(`output_format.container must be one of ${containers.join(", ")}`);
  }
  const encoding = asString(format.encoding) ?? (container === "raw" ? "" : "pcm_s16le");
  const sampleRate = asNumber(format.sample_rate) ?? (container === "raw" ? 0 : 44100);
  const bitRate = asNumber(format.bit_rate) ?? 128000;
  if (container !== "mp3" && !ttsEncodings.includes(encoding)) {
    return invalid(`output_format.encoding must be one of ${ttsEncodings.join(", ")}`);
  }
  if (!sampleRates.includes(sampleRate)) return invalid(`output_format.sample_rate must be one of ${sampleRates.join(", ")}`);
  if (container === "mp3" && !bitRates.includes(bitRate)) return invalid(`output_format.bit_rate must be one of ${bitRates.join(", ")}`);
  return { container, encoding: container === "mp3" ? "pcm_s16le" : encoding, sampleRate, bitRate };
}

function speechRequest(body: unknown, containers: readonly string[], allowEmpty: boolean): Speech | Problem {
  const request = asRecord(body) ?? {};
  const model = asString(request.model_id);
  const transcript = asString(request.transcript);
  const voice = asString(request.voice) ?? asString(asRecord(request.voice)?.id);
  if (!model) return invalid("model_id is required");
  if (!model.startsWith("sonic")) return problem(400, "Model not found", "Use a sonic model_id", "model_not_found");
  if (transcript === undefined || (!allowEmpty && !transcript.trim())) return invalid("transcript is required");
  if (!voice) return invalid("voice.id is required");
  if (request.language !== undefined && request.locale !== undefined) return invalid("Set language or locale, not both");
  const format = outputFormat(request.output_format, containers);
  if (isProblem(format)) return format;
  return { transcript, format, words: request.add_timestamps === true, phonemes: request.add_phoneme_timestamps === true };
}

function timeline(text: string, from = 0, duration?: number): Word[] {
  const words = text.split(/\s+/).filter(Boolean);
  const total = words.reduce((sum, word) => sum + (2 + word.length) / 20, 0);
  const scale = duration && total ? duration / total : 1;
  let at = from;
  return words.map((word) => ({ word, start: round(at), end: round((at += ((2 + word.length) / 20) * scale)) }));
}

function synthesize(words: readonly Word[], format: Format): Buffer {
  const rate = format.sampleRate;
  const first = Math.round((words[0]?.start ?? 0) * rate);
  const samples = new Int16Array(Math.max(0, Math.round((words.at(-1)?.end ?? 0) * rate) - first));
  for (const { word, start, end } of words) {
    const frequency = 180 + ((word.length * 47) % 360);
    for (let i = Math.round(start * rate); i < Math.round(end * rate); i += 1) {
      samples[i - first] = Math.round(Math.sin((2 * Math.PI * frequency * i) / rate) * 8000);
    }
  }
  const width = widths[format.encoding] ?? 2;
  const out = Buffer.alloc(samples.length * width);
  samples.forEach((sample, i) => {
    if (format.encoding === "pcm_f32le") out.writeFloatLE(sample / 32768, i * 4);
    else if (width === 2) out.writeInt16LE(sample, i * 2);
    else out[i] = format.encoding === "pcm_mulaw" ? mulaw(sample) : alaw(sample);
  });
  return out;
}

function mulaw(sample: number) {
  const magnitude = Math.min(Math.abs(sample), 32635) + 132;
  let exponent = 7;
  for (let mask = 0x4000; (magnitude & mask) === 0 && exponent > 0; mask >>= 1) exponent -= 1;
  return ~((sample < 0 ? 0x80 : 0) | (exponent << 4) | ((magnitude >> (exponent + 3)) & 0x0f)) & 0xff;
}

function alaw(sample: number) {
  const mask = sample >= 0 ? 0xd5 : 0x55;
  const magnitude = sample >= 0 ? sample >> 3 : (-sample - 1) >> 3;
  let segment = 0;
  while (segment < 8 && magnitude >= 0x20 << segment) segment += 1;
  return (segment >= 8 ? 0x7f : (segment << 4) | ((magnitude >> (segment < 2 ? 1 : segment)) & 0x0f)) ^ mask;
}

function level(audio: Buffer, encoding: string) {
  const width = widths[encoding] ?? 2;
  const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
  let peak = 0;
  for (let i = 0; i + width <= audio.byteLength; i += width) {
    const value = encoding === "pcm_s32le" ? view.getInt32(i, true) / 2 ** 31
      : encoding === "pcm_f32le" ? view.getFloat32(i, true)
      : encoding === "pcm_f16le" ? view.getFloat16(i, true)
      : encoding === "pcm_mulaw" ? unmulaw(view.getUint8(i)) / 32768
      : encoding === "pcm_alaw" ? unalaw(view.getUint8(i)) / 32768
      : view.getInt16(i, true) / 32768;
    peak = Math.max(peak, Math.abs(value));
  }
  return peak;
}

function unmulaw(byte: number) {
  const value = ~byte & 0xff;
  const magnitude = ((((value & 0x0f) << 3) + 0x84) << ((value & 0x70) >> 4)) - 0x84;
  return value & 0x80 ? -magnitude : magnitude;
}

function unalaw(byte: number) {
  const value = byte ^ 0x55;
  const segment = (value & 0x70) >> 4;
  const mantissa = ((value & 0x0f) << 4) + (segment ? 0x108 : 8);
  const magnitude = segment > 1 ? mantissa << (segment - 1) : mantissa;
  return value & 0x80 ? magnitude : -magnitude;
}

function riff(id: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(id, "ascii");
  head.writeUInt32LE(data.byteLength, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.byteLength % 2)]);
}

function wav(data: Buffer, format: Format, transcript: string): Buffer {
  const code = wavCodes[format.encoding] ?? 1;
  const width = widths[format.encoding] ?? 2;
  const fmt = Buffer.alloc(code === 1 ? 16 : 18);
  fmt.writeUInt16LE(code, 0);
  fmt.writeUInt16LE(1, 2);
  fmt.writeUInt32LE(format.sampleRate, 4);
  fmt.writeUInt32LE(format.sampleRate * width, 8);
  fmt.writeUInt16LE(width, 12);
  fmt.writeUInt16LE(width * 8, 14);
  const fact = Buffer.alloc(4);
  fact.writeUInt32LE(data.byteLength / width, 0);
  const info = Buffer.concat([Buffer.from("INFO"), riff("ICMT", Buffer.from(`${transcript}\0`))]);
  return riff("RIFF", Buffer.concat([Buffer.from("WAVE"), riff("fmt ", fmt), ...(code === 1 ? [] : [riff("fact", fact)]),
    riff("LIST", info), riff("data", data)]));
}

function mp3(seconds: number, format: Format): Buffer {
  const rate = format.sampleRate;
  const mpeg1 = rate > 24000;
  const rates = mpeg1 ? [44100, 48000, 32000] : rate > 12000 ? [22050, 24000, 16000] : [11025, 12000, 8000];
  const kilobits = mpeg1 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
    : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const kbps = Math.min(format.bitRate / 1000, kilobits.at(-1) ?? 0);
  const frame = Buffer.alloc(Math.floor(((mpeg1 ? 144 : 72) * kbps * 1000) / rate));
  frame.writeUInt32BE(((0x7ff << 21) | ((mpeg1 ? 3 : rate > 12000 ? 2 : 0) << 19) | (1 << 17) | (1 << 16) |
    (kilobits.indexOf(kbps) << 12) | (rates.indexOf(rate) << 10) | (3 << 6)) >>> 0);
  const frames = Math.max(1, Math.ceil((seconds * rate) / (mpeg1 ? 1152 : 576)));
  return Buffer.concat(Array.from({ length: frames }, () => frame));
}

function speak(text: string, speech: Speech, from: number, extra: Readonly<Record<string, unknown>>) {
  const words = timeline(text, from);
  const events: Record<string, unknown>[] = words.map((word) => ({
    type: "chunk", data: synthesize([word], speech.format).toString("base64"), done: false, status_code: 200, step_time: 1, ...extra,
  }));
  const timed = (key: string, list: readonly Word[], name: string) => ({
    type: key, done: false, status_code: 200, ...extra,
    [key]: { [name]: list.map((entry) => entry.word), start: list.map((entry) => entry.start), end: list.map((entry) => entry.end) },
  });
  if (speech.words && words.length) events.push({ ...timed("word_timestamps", words, "words"), type: "timestamps" });
  if (speech.phonemes && words.length) {
    events.push(timed("phoneme_timestamps", words.flatMap(({ word, start, end }) => {
      const sounds = word.toLowerCase().match(/[\p{L}\p{N}]/gu) ?? [word];
      const step = (end - start) / sounds.length;
      return sounds.map((sound, i) => ({ word: sound, start: round(start + i * step), end: round(start + (i + 1) * step) }));
    }), "phonemes"));
  }
  return { events, end: words.at(-1)?.end ?? from };
}

function wavSeconds(audio: Buffer) {
  if (audio.byteLength < 12 || audio.toString("ascii", 0, 4) !== "RIFF") return undefined;
  let byteRate = 0;
  for (let offset = 12; offset + 8 <= audio.byteLength;) {
    const id = audio.toString("ascii", offset, offset + 4);
    const size = audio.readUInt32LE(offset + 4);
    if (id === "fmt " && offset + 16 <= audio.byteLength) byteRate = audio.readUInt32LE(offset + 16);
    if (id === "data" && byteRate) return round(Math.min(size, audio.byteLength - offset - 8) / byteRate);
    offset += 8 + size + (size % 2);
  }
  return undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function headerRecord(req: IncomingMessage) {
  return Object.fromEntries(Object.entries(req.headers).map(([name, value]) => [name, Array.isArray(value) ? value[0] : value]));
}

export async function createCartesiaEmulator(
  options: CartesiaEmulatorOptions = {},
): Promise<RunningEmulator<CartesiaEmulatorState>> {
  const defaultVoiceId = options.defaultVoiceId ?? "273f9ef7-9fc2-4def-88bb-ab108c6249ca";
  const defaultModelId = options.defaultModelId ?? "sonic-3.6";
  const transcripts = createVoiceTranscriptMap([
    "Check my email from Dr. Patel.",
    "What is on my calendar tomorrow?",
    "Turn up the volume.",
  ]);
  const recognize = (audio: Buffer) => extractWavTranscriptTag(audio) ?? transcripts.transcribe(audio);

  return createFixtureServer<CartesiaEmulatorState>({
    options,
    createInitial: () => ({
      ttsCalls: 0,
      sttCalls: 0,
      wsSessions: 0,
      lastTranscript: undefined,
      scriptedTranscripts: [],
    }),
    onControl: (req, res, ctx) => {
      if (req.method === "POST" && req.pathname === "/__control/transcript") {
        const body = asRecord(req.body);
        const list = asStringArray(body?.transcripts);
        const single = asString(body?.transcript);
        const queued = list ?? (single ? [single] : []);
        ctx.getState().scriptedTranscripts = [...queued];
        sendJson(res, 200, { ok: true, queued: queued.length });
        return true;
      }
      return false;
    },
    onRequest: async (req, res, ctx) => {
      const state = ctx.getState();
      const version = req.headers["cartesia-version"];
      const denied = gate(req.method, req.pathname, req.headers, req.url.searchParams);
      if (denied) return sendProblem(res, denied, version);
      const fail = (p: Problem) => sendProblem(res, p, version);
      if (req.method === "GET" && req.pathname === "/voices") {
        sendJson(res, 200, {
          data: [{ id: defaultVoiceId, name: "Warm Voice", language: "en", model_id: defaultModelId }],
          has_more: false,
        });
        return;
      }
      if (req.method === "POST" && (req.pathname === "/tts/bytes" || req.pathname === "/tts/sse")) {
        const bytes = req.pathname === "/tts/bytes";
        const speech = speechRequest(req.body, bytes ? ["raw", "wav", "mp3"] : ["raw"], false);
        if (isProblem(speech)) return fail(speech);
        state.ttsCalls += 1;
        state.lastTranscript = speech.transcript;
        const contextId = asString(asRecord(req.body)?.context_id);
        if (!bytes) {
          const { events } = speak(speech.transcript, speech, 0, contextId ? { context_id: contextId } : {});
          events.push({ type: "done", done: true, status_code: 200, ...(contextId ? { context_id: contextId } : {}) });
          return sendSseStream(res, events.map((data) => ({ event: String(data.type), data })));
        }
        const words = timeline(speech.transcript);
        const { container } = speech.format;
        const audio = container === "mp3" ? mp3(words.at(-1)?.end ?? 0, speech.format)
          : container === "wav" ? wav(synthesize(words, speech.format), speech.format, speech.transcript)
          : synthesize(words, speech.format);
        sendBytes(res, 200, audio, contentTypes[container] ?? "application/octet-stream");
        return;
      }
      if (req.method === "POST" && req.pathname === "/stt") {
        const type = req.headers["content-type"] ?? "";
        const form = type.startsWith("multipart/form-data")
          ? await new Response(new Uint8Array(req.rawBytes), { headers: { "content-type": type } }).formData().catch(() => undefined)
          : undefined;
        const file = form?.get("file");
        const model = form?.get("model");
        const granularities = form?.getAll("timestamp_granularities[]") ?? [];
        if (!form) return fail(invalid("Send multipart/form-data with a file part"));
        if (!(file instanceof Blob) || !file.size) return fail(invalid("file is required"));
        if (typeof model !== "string") return fail(invalid("model is required"));
        if (model !== "ink-whisper") return fail(problem(400, "Model not found", "Batch transcription uses ink-whisper", "model_not_found"));
        if (granularities.some((value) => value !== "word")) return fail(invalid("timestamp_granularities[] supports only word"));
        state.sttCalls += 1;
        const audio = Buffer.from(await file.arrayBuffer());
        const text = recognize(audio) ?? state.scriptedTranscripts.shift() ?? "Hello there";
        const encoding = req.url.searchParams.get("encoding") ?? "";
        const rate = Number(req.url.searchParams.get("sample_rate"));
        const duration = wavSeconds(audio) ?? (widths[encoding] && rate ? round(audio.byteLength / widths[encoding] / rate) : undefined);
        const words = timeline(text, 0, duration);
        state.lastTranscript = text;
        sendJson(res, 200, {
          type: "transcript",
          request_id: randomUUID(),
          text,
          language: asString(form.get("language")) ?? "en",
          duration: duration ?? words.at(-1)?.end ?? 0,
          ...(granularities.length ? { words } : {}),
        });
        return;
      }
      fail(problem(404, "Not found", `No route for ${req.method} ${req.pathname}`));
    },
    onUpgrade: (req, socket, head, ctx) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const { pathname, searchParams: query } = url;
      if (!["/tts/websocket", "/stt/websocket", "/stt/turns/websocket"].includes(pathname)) {
        socket.destroy();
        return;
      }
      const denied = gate("GET", pathname, headerRecord(req), query);
      if (denied) return refuse(socket, denied);
      const requestId = randomUUID();
      const state = ctx.getState();
      const errorEvent = (ws: EmulatorWebSocket, p: Problem, extra: Readonly<Record<string, unknown>> = {}) =>
        ws.sendText(JSON.stringify({ type: "error", ...errorBody(p), status_code: p.status, done: true, ...extra }));
      if (pathname === "/tts/websocket") {
        state.wsSessions += 1;
        const contexts = new Map<string, { pending: string; text: string; at: number; flushId: number }>();
        acceptWebSocket(req, socket, {
          head,
          onText: (data, ws) => {
            const message = asRecord(parseJson(data));
            const contextId = asString(message?.context_id);
            if (!message) return errorEvent(ws, invalid("Send a JSON generation or cancel request"));
            if (!contextId) return errorEvent(ws, invalid("context_id is required"));
            if (message.cancel === true) {
              contexts.delete(contextId);
              return;
            }
            const speech = speechRequest(message, ["raw"], true);
            if (isProblem(speech)) return errorEvent(ws, speech, { context_id: contextId });
            const context = contexts.get(contextId) ?? { pending: "", text: "", at: 0, flushId: 0 };
            contexts.set(contextId, context);
            context.pending += speech.transcript;
            const more = message.continue === true;
            const flush = message.flush === true;
            const ready = !more || flush || message.max_buffer_delay_ms === 0
              ? context.pending.length
              : (/^[\s\S]*[.!?](?=\s|$)/.exec(context.pending)?.[0].length ?? 0);
            const text = context.pending.slice(0, ready);
            context.pending = context.pending.slice(ready);
            context.text += text;
            state.ttsCalls += 1;
            state.lastTranscript = context.text.trim();
            const spoken = speak(text, speech, context.at, { context_id: contextId, flush_id: context.flushId });
            context.at = spoken.end;
            for (const event of spoken.events) ws.sendText(JSON.stringify(event));
            const status = { status_code: 200, context_id: contextId };
            if (flush) {
              ws.sendText(JSON.stringify({ type: "flush_done", done: false, flush_done: true, flush_id: context.flushId, ...status }));
              context.flushId += 1;
            }
            if (!more) {
              contexts.delete(contextId);
              ws.sendText(JSON.stringify({ type: "done", done: true, ...status }));
            }
          },
        });
        return;
      }
      const turns = pathname === "/stt/turns/websocket";
      const model = query.get("model") ?? "";
      const encoding = query.get("encoding") ?? "";
      const rate = Number(query.get("sample_rate"));
      const models = turns ? ["ink-2", "ink-preview"] : ["ink-2", "ink-preview", "ink-whisper"];
      if (!models.includes(model)) return refuse(socket, problem(400, "Invalid model", `model must be one of ${models.join(", ")}`, "model_not_found"));
      if (!widths[encoding]) return refuse(socket, invalid(`encoding must be one of ${Object.keys(widths).join(", ")}`));
      if (!Number.isInteger(rate) || rate < 8000 || rate > 48000) return refuse(socket, invalid("sample_rate must be between 8000 and 48000"));
      state.wsSessions += 1;
      const language = query.get("language") ?? "en";
      const listener = { heard: [] as Buffer[], at: 0, start: 0, speaking: false, turn: 0 };
      const send = (ws: EmulatorWebSocket, event: Readonly<Record<string, unknown>>) =>
        ws.sendText(JSON.stringify({ ...event, request_id: requestId }));
      const begin = (ws: EmulatorWebSocket) => {
        listener.speaking = true;
        listener.start = listener.at;
        listener.turn += 1;
        if (turns) send(ws, { type: "turn.start", turn_id: listener.turn });
      };
      const finish = (ws: EmulatorWebSocket, known?: string) => {
        if (!listener.speaking) return;
        const audio = Buffer.concat(listener.heard);
        const text = known ?? recognize(audio) ?? state.scriptedTranscripts.shift() ?? "Hello there";
        const words = timeline(text, round(listener.start), round(listener.at - listener.start));
        listener.heard = [];
        listener.speaking = false;
        state.sttCalls += 1;
        state.lastTranscript = text;
        if (!turns) {
          send(ws, { type: "transcript", is_final: true, text, duration: round(listener.at - listener.start), language,
            ...(model === "ink-2" ? {} : { words }) });
          return;
        }
        const turn = { transcript: text, turn_id: listener.turn };
        send(ws, { type: "turn.update", ...turn, ...(model === "ink-preview" ? { words } : {}) });
        send(ws, { type: "turn.end", ...turn, words, languages: [{ language, confidence: 1 }] });
      };
      const ws = acceptWebSocket(req, socket, {
        head,
        onBinary: (data, ws) => {
          const known = recognize(data);
          const silent = known === undefined && level(data, encoding) < 0.01;
          if (known !== undefined || silent) finish(ws);
          if (!silent && !listener.speaking) begin(ws);
          if (!silent) listener.heard.push(data);
          listener.at += wavSeconds(data) ?? data.byteLength / (widths[encoding] ?? 2) / rate;
          if (known !== undefined) finish(ws, known);
        },
        onText: (data, ws) => {
          const message = asRecord(parseJson(data));
          const command = asString(message?.type) ?? data.trim();
          if (command === "config") {
            const turn = asRecord(message?.turn) ?? {};
            const bounds: Readonly<Record<string, readonly [number, number]>> = {
              start_threshold: [0.5, 0.9], eager_end_threshold: [0.3, 0.8], end_threshold: [0.05, 0.5], end_timeout_ms: [640, 11200],
            };
            const wrong = Object.entries(turn).find(([key, value]) => {
              const range = bounds[key];
              return !range || typeof value !== "number" || value < range[0] || value > range[1];
            });
            const lists = ["keyterms", "language_hints"].some((key) => message?.[key] !== undefined && !asStringArray(message[key]));
            if (wrong || lists) errorEvent(ws, invalid(wrong ? `turn.${wrong[0]} is out of range` : "keyterms and language_hints must be string arrays"), { request_id: requestId });
            return;
          }
          if (command === "finalize" && !turns) {
            finish(ws);
            return send(ws, { type: "flush_done" });
          }
          if (command === "close" || (command === "done" && !turns)) {
            finish(ws);
            if (!turns) send(ws, { type: "done" });
            return ws.close(1000, "close");
          }
          errorEvent(ws, invalid(turns ? "Send binary audio, config or close" : "Send binary audio, finalize, close or config"), { request_id: requestId });
        },
      });
      if (turns) send(ws, { type: "connected" });
    },
  });
}
