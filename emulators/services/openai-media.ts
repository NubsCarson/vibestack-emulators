import type { ServerResponse } from "node:http";
import { asNumber, asRecord, asString, pruneRecordCap, sendBytes, sendJson, sendSseStream, type ParsedRequest } from "vibestack/emulate";
import { audioTypes, characterTimeline, colorOf, digest, fromHex, hex, image, imageTypes, inspectAudio, speech } from "./media.ts";
import { openAiError } from "./shared.ts";

export interface OpenAiMediaState {
  spoken: Record<string, string>;
}

type Problem = [string, string | null, string | null];

const IMAGE_MODELS: Readonly<Record<string, { readonly sizes: readonly string[]; readonly fallback: string; readonly maxN: number; readonly maxPrompt: number; readonly gpt: boolean }>> = {
  "dall-e-2": { sizes: ["256x256", "512x512", "1024x1024"], fallback: "1024x1024", maxN: 10, maxPrompt: 1000, gpt: false },
  "dall-e-3": { sizes: ["1024x1024", "1792x1024", "1024x1792"], fallback: "1024x1024", maxN: 1, maxPrompt: 4000, gpt: false },
  ...Object.fromEntries(["gpt-image-1", "gpt-image-1-mini", "gpt-image-1.5"].map((id) => [id,
    { sizes: ["auto", "1024x1024", "1536x1024", "1024x1536"], fallback: "auto", maxN: 10, maxPrompt: 32000, gpt: true }])),
};
const VOICES = ["alloy", "ash", "ballad", "coral", "echo", "fable", "onyx", "nova", "sage", "shimmer", "verse", "marin", "cedar"];
const SPEECH_MODELS = ["tts-1", "tts-1-hd", "gpt-4o-mini-tts"];
const SPEECH_FORMATS = ["mp3", "opus", "aac", "flac", "wav", "pcm"];
const TRANSCRIBE_MODELS = ["whisper-1", "gpt-4o-transcribe", "gpt-4o-mini-transcribe"];
const TEXT_FORMATS = ["json", "text", "srt", "verbose_json", "vtt"];
const AUDIO_EXTENSIONS = ["flac", "m4a", "mp3", "mp4", "mpeg", "mpga", "oga", "ogg", "wav", "webm"];
const LANGUAGES: Readonly<Record<string, string>> = {
  en: "english", es: "spanish", fr: "french", de: "german", it: "italian", pt: "portuguese", ja: "japanese", zh: "chinese", nl: "dutch", ko: "korean",
};

const enumProblem = (param: string, value: unknown, allowed: readonly string[]): Problem =>
  [`Invalid value: '${String(value)}'. Supported values are: ${allowed.map((v) => `'${v}'`).join(", ")}.`, param, "invalid_value"];

async function formOf(req: ParsedRequest) {
  const type = req.headers["content-type"] ?? "";
  if (!type.startsWith("multipart/form-data")) return undefined;
  return new Response(new Uint8Array(req.rawBytes), { headers: { "content-type": type } }).formData().catch(() => undefined);
}

function pngSize(bytes: Buffer): readonly [number, number] | undefined {
  return bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.toString("latin1", 12, 16) === "IHDR"
    ? [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] : undefined;
}

const imageKind = (bytes: Buffer) => pngSize(bytes) ? "png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpeg"
  : bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP" ? "webp" : undefined;

function imageResponse(origin: string, fields: Readonly<Record<string, unknown>>, seed: string, revise: boolean) {
  const model = String(fields.model);
  const spec = IMAGE_MODELS[model];
  const size = String(fields.size ?? spec?.fallback ?? "1024x1024");
  const [width = 1024, height = 1024] = (size === "auto" ? "1024x1024" : size).split("x").map(Number);
  const format = spec?.gpt ? String(fields.output_format ?? "png") : "png";
  const n = Number(fields.n ?? 1);
  const prompt = String(fields.prompt);
  const data = Array.from({ length: n }, (_, index) => {
    const color = colorOf(`${seed}|${String(index)}`);
    const picture = spec?.gpt || fields.response_format === "b64_json"
      ? { b64_json: image(format, width, height, color).toString("base64") }
      : { url: `${origin}/v1/images/files/${String(width)}x${String(height)}-${hex(color)}.png` };
    return { ...picture, ...(revise ? { revised_prompt: `A detailed rendering of ${prompt}` } : {}) };
  });
  const tokens = Math.ceil(prompt.length / 4);
  return {
    created: 1765000000,
    ...(spec?.gpt ? { background: fields.background ?? "opaque", output_format: format, quality: fields.quality ?? "medium", size: `${String(width)}x${String(height)}` } : {}),
    data,
    ...(spec?.gpt ? { usage: { input_tokens: tokens, output_tokens: 1056 * n, total_tokens: tokens + 1056 * n,
      input_tokens_details: { text_tokens: tokens, image_tokens: 0 } } } : {}),
  };
}

function imageProblem(fields: Readonly<Record<string, unknown>>, editing: boolean): Problem | undefined {
  const prompt = fields.prompt;
  if (prompt === undefined || prompt === "") return ["Missing required parameter: 'prompt'.", "prompt", "missing_required_parameter"];
  const model = String(fields.model);
  const spec = IMAGE_MODELS[model];
  if (!spec || (editing && model === "dall-e-3")) return [`Invalid value: '${model}'. Value must be one of ${Object.keys(IMAGE_MODELS).filter((m) => !editing || m !== "dall-e-3").map((m) => `'${m}'`).join(", ")}.`, "model", "invalid_value"];
  if (typeof prompt !== "string") return ["Invalid type for 'prompt': expected a string.", "prompt", "invalid_type"];
  if (prompt.length > spec.maxPrompt) return [`Invalid 'prompt': string too long. Expected a string with maximum length ${String(spec.maxPrompt)}, but got a string with length ${String(prompt.length)} instead.`, "prompt", "string_above_max_length"];
  const n = Number(fields.n ?? 1);
  if (!Number.isInteger(n) || n < 1) return [`Invalid 'n': integer below minimum value. Expected a value >= 1, but got ${String(fields.n)} instead.`, "n", "integer_below_min_value"];
  if (n > spec.maxN) return [model === "dall-e-3" ? "Invalid 'n': integer above maximum value. Expected a value <= 1, but got " + String(n) + " instead." : `Invalid 'n': integer above maximum value. Expected a value <= ${String(spec.maxN)}, but got ${String(n)} instead.`, "n", "integer_above_max_value"];
  if (fields.size !== undefined && !spec.sizes.includes(String(fields.size))) return enumProblem("size", fields.size, spec.sizes);
  if (fields.response_format !== undefined) {
    if (spec.gpt) return ["Unknown parameter: 'response_format'.", "response_format", "unknown_parameter"];
    if (!["url", "b64_json"].includes(String(fields.response_format))) return enumProblem("response_format", fields.response_format, ["url", "b64_json"]);
  }
  if (fields.output_format !== undefined && (!spec.gpt || !Object.keys(imageTypes).includes(String(fields.output_format)))) {
    return spec.gpt ? enumProblem("output_format", fields.output_format, Object.keys(imageTypes)) : ["Unknown parameter: 'output_format'.", "output_format", "unknown_parameter"];
  }
  const qualities = spec.gpt ? ["low", "medium", "high", "auto"] : model === "dall-e-3" ? ["standard", "hd"] : ["standard"];
  if (fields.quality !== undefined && !qualities.includes(String(fields.quality))) return enumProblem("quality", fields.quality, qualities);
  if (fields.style !== undefined && (model !== "dall-e-3" || !["vivid", "natural"].includes(String(fields.style)))) return enumProblem("style", fields.style, ["vivid", "natural"]);
  return undefined;
}

function timestamp(seconds: number, separator: string) {
  const ms = Math.round(seconds * 1000);
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${separator}${pad(ms % 1000, 3)}`;
}

async function transcribe(req: ParsedRequest, res: ServerResponse, state: OpenAiMediaState, translate: boolean) {
  const fail = (...problem: Problem) => sendJson(res, 400, openAiError(...problem));
  const form = await formOf(req);
  if (!form) return fail("Invalid Content-Type header (expected multipart/form-data).", null, null);
  const file = form.get("file");
  const model = form.get("model");
  const format = String(form.get("response_format") ?? "json");
  const granularities = form.getAll("timestamp_granularities[]").map(String);
  const models = translate ? ["whisper-1"] : TRANSCRIBE_MODELS;
  if (!(file instanceof File)) return fail("Missing required parameter: 'file'.", "file", "missing_required_parameter");
  if (typeof model !== "string") return fail("Missing required parameter: 'model'.", "model", "missing_required_parameter");
  if (!models.includes(model)) return fail(...enumProblem("model", model, models));
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "";
  if (!AUDIO_EXTENSIONS.includes(extension) || !file.size) {
    return fail(`Invalid file format. Supported formats: ${JSON.stringify(AUDIO_EXTENSIONS)}`, "file", "invalid_value");
  }
  const formats = model === "whisper-1" ? TEXT_FORMATS : ["json", "text"];
  if (!formats.includes(format)) {
    return fail(model === "whisper-1" ? enumProblem("response_format", format, formats)[0]
      : `response_format '${format}' is not compatible with model '${model}'. Use 'json' or 'text' instead.`, "response_format", "unsupported_value");
  }
  if (granularities.some((g) => g !== "word" && g !== "segment")) return fail(...enumProblem("timestamp_granularities", granularities.join(","), ["word", "segment"]));
  if (granularities.length && (translate || format !== "verbose_json")) {
    return fail("timestamp_granularities is only supported when response_format is set to verbose_json.", "timestamp_granularities", "unsupported_value");
  }
  const language = String(form.get("language") ?? "en");
  if (!translate && form.has("language") && !LANGUAGES[language]) return fail(...enumProblem("language", language, Object.keys(LANGUAGES)));
  const audio = Buffer.from(await file.arrayBuffer());
  const found = inspectAudio(audio);
  const text = found.transcript ?? state.spoken[digest(audio)] ?? "This is a synthetic transcription of the uploaded audio.";
  const timeline = characterTimeline(text);
  const duration = found.seconds ?? timeline.seconds;
  const scale = timeline.seconds ? duration / timeline.seconds : 1;
  const words = timeline.words.map((w) => ({ word: w.word, start: Math.round(w.start * scale * 100) / 100, end: Math.round(w.end * scale * 100) / 100 }));
  const usage = model === "whisper-1" ? { type: "duration", seconds: Math.ceil(duration) }
    : { type: "tokens", input_tokens: Math.ceil(duration * 10), output_tokens: Math.ceil(text.length / 4), total_tokens: Math.ceil(duration * 10) + Math.ceil(text.length / 4),
      input_token_details: { text_tokens: 0, audio_tokens: Math.ceil(duration * 10) } };
  if (form.get("stream") === "true" && model !== "whisper-1" && !translate) {
    return sendSseStream(res, [...text.split(/(?<=\s)/).map((delta) => ({ data: { type: "transcript.text.delta", delta } })),
      { data: { type: "transcript.text.done", text, usage } }]);
  }
  if (format === "text") return sendBytes(res, 200, Buffer.from(`${text}\n`), "text/plain; charset=utf-8");
  if (format === "srt") return sendBytes(res, 200, Buffer.from(`1\n${timestamp(0, ",")} --> ${timestamp(duration, ",")}\n${text}\n\n`), "text/plain; charset=utf-8");
  if (format === "vtt") return sendBytes(res, 200, Buffer.from(`WEBVTT\n\n${timestamp(0, ".")} --> ${timestamp(duration, ".")}\n${text}\n\n`), "text/plain; charset=utf-8");
  if (format === "json") return sendJson(res, 200, { text, usage });
  const wanted = granularities.length ? granularities : ["segment"];
  sendJson(res, 200, {
    task: translate ? "translate" : "transcribe", language: translate ? "english" : (LANGUAGES[language] ?? "english"), duration, text,
    ...(wanted.includes("word") ? { words } : {}),
    ...(wanted.includes("segment") ? { segments: [{ id: 0, seek: 0, start: 0, end: duration, text: ` ${text}`, tokens: [...text].map((c) => c.codePointAt(0) ?? 0).slice(0, 64),
      temperature: Number(form.get("temperature") ?? 0), avg_logprob: -0.2, compression_ratio: 1.1, no_speech_prob: 0.01 }] } : {}),
    usage,
  });
}

export function serveOpenAiImageFile(req: ParsedRequest, res: ServerResponse): boolean {
  const file = req.method === "GET" ? /^\/v1\/images\/files\/(\d{1,4})x(\d{1,4})-([0-9a-f]{6})\.png$/.exec(req.pathname) : null;
  if (!file) return false;
  const [, w = "0", h = "0", c = "808080"] = file;
  if (!Number(w) || !Number(h) || Number(w) > 2048 || Number(h) > 2048) return false;
  sendBytes(res, 200, image("png", Number(w), Number(h), fromHex(c)), "image/png");
  return true;
}

export async function handleOpenAiMedia(req: ParsedRequest, res: ServerResponse, state: OpenAiMediaState): Promise<boolean> {
  if (req.method !== "POST") return false;
  const path = req.pathname.replace(/^\/v1(?=\/)/, "");
  const origin = `http://${req.headers.host ?? "127.0.0.1"}`;
  const fail = (...problem: Problem) => {
    sendJson(res, 400, openAiError(...problem));
    return true;
  };
  if (path === "/images/generations") {
    const body = asRecord(req.body);
    if (!body) return fail("We could not parse the JSON body of your request.", null, null);
    const fields = { ...body, model: asString(body.model) ?? "dall-e-2" };
    const problem = imageProblem(fields, false);
    if (problem) return fail(...problem);
    sendJson(res, 200, imageResponse(origin, fields, `${String(fields.model)}|${String(body.prompt)}|${String(body.seed ?? "")}`, fields.model === "dall-e-3"));
    return true;
  }
  if (path === "/images/edits") {
    const form = await formOf(req);
    if (!form) return fail("Invalid Content-Type header (expected multipart/form-data).", null, null);
    const fields: Record<string, unknown> = { model: "dall-e-2" };
    for (const [key, value] of form.entries()) if (typeof value === "string") fields[key] = value;
    const images = [...form.getAll("image"), ...form.getAll("image[]")].filter((v): v is File => v instanceof File);
    if (!images.length) return fail("Missing required parameter: 'image'.", "image", "missing_required_parameter");
    const problem = imageProblem(fields, true);
    if (problem) return fail(...problem);
    const gpt = IMAGE_MODELS[String(fields.model)]?.gpt === true;
    const bytes = await Promise.all(images.map(async (file) => Buffer.from(await file.arrayBuffer())));
    if (!gpt && images.length > 1) return fail("Invalid 'image': dall-e-2 accepts a single image.", "image", "invalid_value");
    if (images.length > 16) return fail("Invalid 'image': array too long. Expected an array with maximum length 16.", "image", "array_above_max_length");
    for (const [index, data] of bytes.entries()) {
      const kind = imageKind(data);
      const size = pngSize(data);
      if (!kind || (!gpt && kind !== "png")) return fail(`Invalid image file or mode for image ${String(index + 1)}, please check your image file.`, "image", "invalid_image_format");
      if (!gpt && (!size || size[0] !== size[1])) return fail("Invalid input image - image must be square.", "image", "invalid_image");
    }
    const mask = form.get("mask");
    if (mask instanceof File) {
      const maskSize = pngSize(Buffer.from(await mask.arrayBuffer()));
      const first = pngSize(bytes[0] ?? Buffer.alloc(0));
      if (!maskSize) return fail("Invalid mask image format - mask image must be a PNG.", "mask", "invalid_image_format");
      if (first && (maskSize[0] !== first[0] || maskSize[1] !== first[1])) return fail("Invalid mask image - mask and image must have the same dimensions.", "mask", "invalid_image");
    }
    if (fields.n !== undefined) fields.n = asNumber(fields.n) ?? fields.n;
    sendJson(res, 200, imageResponse(origin, fields, `${String(fields.model)}|${String(fields.prompt)}|${bytes.map((b) => digest(b)).join(",")}`, false));
    return true;
  }
  if (path === "/audio/speech") {
    const body = asRecord(req.body);
    if (!body) return fail("We could not parse the JSON body of your request.", null, null);
    const input = body.input;
    const model = asString(body.model);
    const format = asString(body.response_format) ?? "mp3";
    const speed = body.speed === undefined ? 1 : asNumber(body.speed);
    if (model === undefined) return fail("Missing required parameter: 'model'.", "model", "missing_required_parameter");
    if (!SPEECH_MODELS.includes(model)) return fail(...enumProblem("model", model, SPEECH_MODELS));
    if (input === undefined) return fail("Missing required parameter: 'input'.", "input", "missing_required_parameter");
    if (typeof input !== "string") return fail("Invalid type for 'input': expected a string.", "input", "invalid_type");
    if (input.length > 4096) return fail(`Invalid 'input': string too long. Expected a string with maximum length 4096, but got a string with length ${String(input.length)} instead.`, "input", "string_above_max_length");
    if (body.voice === undefined) return fail("Missing required parameter: 'voice'.", "voice", "missing_required_parameter");
    if (!VOICES.includes(String(body.voice))) return fail(...enumProblem("voice", body.voice, VOICES));
    if (!SPEECH_FORMATS.includes(format)) return fail(...enumProblem("response_format", format, SPEECH_FORMATS));
    if (speed === undefined || speed < 0.25 || speed > 4) return fail(`Invalid 'speed': expected a value between 0.25 and 4.0, but got ${String(body.speed)} instead.`, "speed", "invalid_value");
    if (body.instructions !== undefined && model !== "gpt-4o-mini-tts") return fail(`Instructions are not supported for model '${model}'.`, "instructions", "unsupported_parameter");
    const stream = asString(body.stream_format) ?? "audio";
    if (!["audio", "sse"].includes(stream)) return fail(...enumProblem("stream_format", stream, ["audio", "sse"]));
    if (stream === "sse" && model !== "gpt-4o-mini-tts") return fail(`stream_format 'sse' is not supported for model '${model}'.`, "stream_format", "unsupported_value");
    const timeline = characterTimeline(input, 0.06 / speed);
    const audio = speech(format, timeline.words, input, format === "opus" ? 48000 : 24000);
    state.spoken[digest(audio)] = input;
    pruneRecordCap(state.spoken, 200);
    if (stream === "sse") {
      const step = Math.max(1, Math.ceil(audio.length / 4));
      const chunks = Array.from({ length: Math.ceil(audio.length / step) }, (_, i) => audio.subarray(i * step, (i + 1) * step));
      const tokens = Math.ceil(input.length / 4);
      await sendSseStream(res, [...chunks.map((chunk) => ({ data: { type: "speech.audio.delta", audio: chunk.toString("base64") } })),
        { data: { type: "speech.audio.done", usage: { input_tokens: tokens, output_tokens: chunks.length * 12, total_tokens: tokens + chunks.length * 12 } } }]);
      return true;
    }
    sendBytes(res, 200, audio, audioTypes[format] ?? "application/octet-stream");
    return true;
  }
  if (path === "/audio/transcriptions" || path === "/audio/translations") {
    await transcribe(req, res, state, path === "/audio/translations");
    return true;
  }
  return false;
}
