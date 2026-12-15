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

type Message = Record<string, unknown>
type Tool = { readonly name: string; readonly parameters: unknown; readonly strict: boolean }

export interface ChatCompletionOptions {
  readonly id: string;
  readonly model: string;
  readonly created: number;
  readonly scriptedReplies: string[];
  readonly reply: (prompt: string) => string;
  readonly reasoning?: boolean;
  readonly errorBody?: (message: string, param: string | null, code: string | null) => unknown;
  readonly extraFields?: Readonly<Record<string, unknown>>;
  readonly extraUsage?: Readonly<Record<string, unknown>>;
  readonly jsonModeNeedsMention?: boolean;
}

export function openAiError(message: string, param: string | null, code: string | null = null): unknown {
  return { error: { message, type: "invalid_request_error", param, code } };
}

export function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => asString(asRecord(part)?.text) ?? "").filter(Boolean).join("\n");
}

export function chatPrompt(messages: unknown): string {
  const list = Array.isArray(messages) ? messages.map((m) => asRecord(m) ?? {}) : [];
  const last = list.findLast((m) => m.role === "user") ?? list.at(-1);
  return messageText(last?.content);
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

const STRING_FORMATS: Readonly<Record<string, string>> = {
  "date-time": "2025-01-01T00:00:00Z",
  date: "2025-01-01",
  time: "00:00:00",
  email: "user@example.com",
  uri: "https://example.com/",
  uuid: "00000000-0000-4000-8000-000000000000",
  hostname: "example.com",
  ipv4: "192.0.2.1",
  ipv6: "2001:db8::1",
};

function resolveSchema(raw: unknown, root: unknown): Record<string, unknown> {
  const schema = asRecord(raw) ?? {};
  const ref = asString(schema.$ref);
  if (!ref?.startsWith("#")) return schema;
  const keys = ref.slice(1).split("/").filter(Boolean).map((key) => key.replaceAll("~1", "/").replaceAll("~0", "~"));
  return asRecord(keys.reduce<unknown>((node, key) => asRecord(node)?.[key], root)) ?? {};
}

const ESCAPE_SAMPLES: Readonly<Record<string, string>> = { d: "0", D: "a", w: "a", W: "-", s: " ", S: "a" };

function patternSample(source: string): string | undefined {
  let out = "";
  for (let i = 0; i < source.length;) {
    const ch = source[i] ?? "";
    let atom = ch;
    if (ch === "|") break;
    if (ch === "[") {
      const end = source.indexOf("]", i + 2);
      const body = source.slice(i + 1, end);
      if (end < 0 || body.startsWith("^")) return undefined;
      atom = body.startsWith("\\") ? ESCAPE_SAMPLES[body[1] ?? ""] ?? body[1] ?? "" : body[0] ?? "";
      i = end + 1;
    } else if (ch === "(") {
      let end = i;
      for (let level = 0; end < source.length; end += 1) {
        const c = source[end];
        if (c === "\\") end += 1;
        else if (c === "(") level += 1;
        else if (c === ")" && --level === 0) break;
      }
      const inner = source.slice(i + 1, end).replace(/^\?:/, "");
      const sample = inner.startsWith("?") ? undefined : patternSample(inner);
      if (sample === undefined) return undefined;
      atom = sample;
      i = end + 1;
    } else if (ch === "\\") {
      atom = ESCAPE_SAMPLES[source[i + 1] ?? ""] ?? source[i + 1] ?? "";
      i += 2;
    } else {
      atom = ch === "." ? "a" : ch === "^" || ch === "$" ? "" : ch;
      i += 1;
    }
    const quantifier = /^(?:\{(\d+)(?:,\d*)?\}|[+*?])\??/.exec(source.slice(i));
    i += quantifier?.[0].length ?? 0;
    out += atom.repeat(!quantifier ? 1 : quantifier[1] !== undefined ? Number(quantifier[1]) : quantifier[0].startsWith("+") ? 1 : 0);
  }
  return out;
}

function compilePattern(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern, "u");
  } catch {
    return undefined;
  }
}

function numberSample(schema: Record<string, unknown>, integer: boolean): number {
  const min = asNumber(schema.minimum) ?? -Infinity;
  const max = asNumber(schema.maximum) ?? Infinity;
  const exclusiveMin = asNumber(schema.exclusiveMinimum) ?? -Infinity;
  const exclusiveMax = asNumber(schema.exclusiveMaximum) ?? Infinity;
  const low = Math.max(min, exclusiveMin);
  const high = Math.min(max, exclusiveMax);
  const fits = (value: number) => (exclusiveMin >= min ? value > low : value >= low) && (exclusiveMax <= max ? value < high : value <= high);
  const anchor = Number.isFinite(low) ? low : Math.min(0, high);
  const step = asNumber(schema.multipleOf) ?? (integer ? 1 : undefined);
  if (step) {
    const start = (Number.isFinite(low) ? Math.ceil(anchor / step) : Math.floor(anchor / step)) * step;
    return [start, start + step, start - step].find(fits) ?? start;
  }
  if (fits(anchor)) return anchor;
  if (Number.isFinite(low) && Number.isFinite(high)) return (low + high) / 2;
  return Number.isFinite(low) ? low + 1 : high - 1;
}

export function sampleSchema(raw: unknown, text: string, root: unknown = raw, depth = 0): unknown {
  const schema = resolveSchema(raw, root);
  const next = (child: unknown) => sampleSchema(child, text, root, depth + 1);
  const deep = depth > 8;
  if (depth > 32) return null;
  if ("const" in schema) return schema.const;
  if (Array.isArray(schema.enum)) return schema.enum[0];
  const variants = Array.isArray(schema.anyOf) ? schema.anyOf : Array.isArray(schema.oneOf) ? schema.oneOf : undefined;
  if (variants) {
    const nullable = (variant: unknown) => {
      const type = resolveSchema(variant, root).type;
      return type === "null" || (Array.isArray(type) && type.includes("null"));
    };
    return next((deep ? variants.find(nullable) : undefined) ?? variants.find((v) => resolveSchema(v, root).type !== "null") ?? variants[0]);
  }
  if (Array.isArray(schema.allOf)) {
    const parts = schema.allOf.map((part) => resolveSchema(part, root));
    if (parts.length === 1 && !schema.properties) return next(parts[0]);
    return next({ type: "object", properties: Object.assign({}, asRecord(schema.properties), ...parts.map((p) => asRecord(p.properties) ?? {})), required: [schema, ...parts].flatMap((p) => (Array.isArray(p.required) ? p.required : [])) });
  }
  const types = (Array.isArray(schema.type) ? schema.type : [schema.type]).filter((t): t is string => typeof t === "string");
  const type = deep && types.includes("null") ? "null" : types.find((t) => t !== "null") ?? types[0] ?? (schema.properties ? "object" : schema.items ? "array" : undefined);
  switch (type) {
    case "object": {
      const required: unknown[] = Array.isArray(schema.required) ? schema.required : [];
      const entries = Object.entries(asRecord(schema.properties) ?? {}).filter(([key]) => !deep || required.includes(key));
      return Object.fromEntries(entries.map(([key, child]) => [key, next(child)]));
    }
    case "array": {
      const least = asNumber(schema.minItems) ?? 0;
      const count = Math.min(deep && least === 0 ? 0 : Math.max(least, 1), asNumber(schema.maxItems) ?? Infinity);
      return Array.from({ length: count }, () => next(schema.items));
    }
    case "integer":
    case "number":
      return numberSample(schema, type === "integer");
    case "boolean":
      return false;
    case "null":
      return null;
    default: {
      const format = STRING_FORMATS[asString(schema.format) ?? ""];
      if (format) return format;
      const fitted = text.padEnd(asNumber(schema.minLength) ?? 0, ".").slice(0, asNumber(schema.maxLength));
      const pattern = asString(schema.pattern);
      if (!pattern) return fitted;
      const regex = compilePattern(pattern);
      const generated = patternSample(pattern);
      return [generated, fitted, "a", "A", "0", ""].find((value) => value !== undefined && regex?.test(value) === true) ?? generated ?? fitted;
    }
  }
}

function strictProblem(raw: unknown, path: readonly (string | number)[] = []): string | undefined {
  const schema = asRecord(raw);
  if (!schema) return undefined;
  const context = `In context=(${path.map((p) => (typeof p === "number" ? String(p) : `'${p}'`)).join(", ")}${path.length === 1 ? "," : ""})`;
  const properties = asRecord(schema.properties);
  if (schema.type === "object" || properties) {
    if (schema.additionalProperties !== false) return `${context}, 'additionalProperties' is required to be supplied and to be false.`;
    const required: unknown[] = Array.isArray(schema.required) ? schema.required : [];
    const missing = Object.keys(properties ?? {}).find((key) => !required.includes(key));
    if (missing) return `${context}, 'required' is required to be supplied and to be an array including every key in properties. Missing '${missing}'.`;
  }
  const children: [readonly (string | number)[], unknown][] = [
    ...Object.entries(properties ?? {}).map(([key, child]): [string[], unknown] => [["properties", key], child]),
    [["items"], schema.items],
    ...["anyOf", "$defs", "definitions"].flatMap((group) => {
      const value = schema[group];
      if (typeof value !== "object" || value === null) return [];
      return Object.entries(value).map(([key, child]): [(string | number)[], unknown] => [[group, Array.isArray(value) ? Number(key) : key], child]);
    }),
  ];
  for (const [segments, child] of children) {
    const problem = strictProblem(child, [...path, ...segments]);
    if (problem) return problem;
  }
  return undefined;
}

function jsonExample(text: string): Record<string, unknown> | undefined {
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let quoted = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (quoted) {
        if (ch === "\\") i += 1;
        else if (ch === '"') quoted = false;
      } else if (ch === '"') quoted = true;
      else if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth > 0) continue;
        const example = asRecord(parseJson(text.slice(start, i + 1)));
        if (example && Object.keys(example).length > 0) return example;
        break;
      }
    }
  }
  return undefined;
}

function mirror(value: unknown, text: string): unknown {
  if (typeof value === "string") return text;
  if (Array.isArray(value)) return value.map((item) => mirror(item, text));
  const record = asRecord(value);
  return record ? Object.fromEntries(Object.entries(record).map(([key, item]) => [key, mirror(item, text)])) : value;
}

function formatContent(reply: string, format: Record<string, unknown> | undefined, messages: readonly Message[]): string {
  const type = asString(format?.type);
  if (type !== "json_object" && type !== "json_schema") return reply;
  const parsed = parseJson(reply.trim());
  if (type === "json_schema") {
    const schema = asRecord(format?.json_schema)?.schema;
    return typeof parsed === "object" && parsed !== null ? reply.trim() : JSON.stringify(sampleSchema(schema, reply));
  }
  if (asRecord(parsed)) return reply.trim();
  const example = messages.map((m) => jsonExample(messageText(m.content))).find(Boolean);
  return JSON.stringify(example ? mirror(example, reply) : { text: reply });
}

const GENERIC_WORDS = new Set(["get", "set", "fetch", "list", "find", "search", "lookup", "create", "make", "run", "call", "the", "for", "and", "with", "from"]);

function wordsOf(text: string): string[] {
  return text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
}

export function requestsTool(name: string, prompt: string): boolean {
  const wanted = wordsOf(name).filter((w) => !GENERIC_WORDS.has(w));
  const said = wordsOf(prompt);
  return wanted.length > 0 && wanted.every((w) => said.some((s) => s.startsWith(w) || (s.length >= 4 && w.startsWith(s))));
}

function chatRequestProblem(body: Record<string, unknown> | undefined, messages: readonly Message[], tools: readonly Tool[], jsonModeNeedsMention = false): [string, string | null, string | null] | undefined {
  if (body?.stream_options !== undefined && body.stream_options !== null && body.stream !== true) {
    return ["The 'stream_options' parameter is only allowed when 'stream' is enabled.", "stream_options", null];
  }
  const choice = body?.tool_choice;
  if (choice !== undefined && choice !== null && tools.length === 0) {
    return ["Invalid value for 'tool_choice': 'tool_choice' is only allowed when 'tools' are specified.", "tool_choice", null];
  }
  const named = asString(asRecord(asRecord(choice)?.function)?.name);
  if (named && !tools.some((t) => t.name === named)) {
    return [`Invalid value for 'tool_choice': function '${named}' was not found in 'tools'.`, "tool_choice", null];
  }
  for (const [index, tool] of tools.entries()) {
    const problem = tool.strict ? strictProblem(tool.parameters) : undefined;
    if (problem) return [`Invalid schema for function '${tool.name}': ${problem}`, `tools[${String(index)}].function.parameters`, "invalid_function_parameters"];
  }
  const format = asRecord(body?.response_format);
  if (jsonModeNeedsMention && format?.type === "json_object" && !messages.some((m) => /json/i.test(messageText(m.content)))) {
    return ["'messages' must contain the word 'json' in some form, to use 'response_format' of type 'json_object'.", "messages", null];
  }
  if (format?.type === "json_schema") {
    const jsonSchema = asRecord(format.json_schema);
    const name = asString(jsonSchema?.name);
    if (!jsonSchema || !name) {
      const param = jsonSchema ? "response_format.json_schema.name" : "response_format.json_schema";
      return [`Missing required parameter: '${param}'.`, param, "missing_required_parameter"];
    }
    const problem = jsonSchema.strict === true ? strictProblem(jsonSchema.schema) : undefined;
    if (problem) return [`Invalid schema for response_format '${name}': ${problem}`, "response_format", null];
  }
  let pending = new Set<string>();
  for (const [index, message] of messages.entries()) {
    const param = `messages.[${String(index)}]`;
    if (message.role === "tool") {
      const callId = asString(message.tool_call_id);
      if (!callId) return ["Missing parameter 'tool_call_id': messages with role 'tool' must have a 'tool_call_id'.", `${param}.tool_call_id`, "missing_required_parameter"];
      if (!pending.delete(callId)) return ["Invalid parameter: messages with role 'tool' must be a response to a preceeding message with 'tool_calls'.", `${param}.role`, null];
      continue;
    }
    if (pending.size > 0) {
      return [`An assistant message with 'tool_calls' must be followed by tool messages responding to each 'tool_call_id'. The following tool_call_ids did not have response messages: ${[...pending].join(", ")}`, `${param}.role`, null];
    }
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    pending = new Set(calls.map((call) => asString(asRecord(call)?.id)).filter((id): id is string => id !== undefined));
  }
  if (pending.size > 0) {
    return [`An assistant message with 'tool_calls' must be followed by tool messages responding to each 'tool_call_id'. The following tool_call_ids did not have response messages: ${[...pending].join(", ")}`, `messages.[${String(messages.length - 1)}].role`, null];
  }
  return undefined;
}

export async function sendChatCompletion(res: ServerResponse, body: Record<string, unknown> | undefined, options: ChatCompletionOptions): Promise<void> {
  const { id, model, created } = options;
  const messages = Array.isArray(body?.messages) ? body.messages.map((m) => asRecord(m) ?? {}) : [];
  const tools: Tool[] = (Array.isArray(body?.tools) ? body.tools : []).flatMap((entry) => {
    const fn = asRecord(asRecord(entry)?.function);
    const name = asString(fn?.name);
    return name ? [{ name, parameters: fn?.parameters ?? { type: "object", properties: {} }, strict: fn?.strict === true }] : [];
  });
  const problem = chatRequestProblem(body, messages, tools, options.jsonModeNeedsMention);
  if (problem) {
    sendJson(res, 400, (options.errorBody ?? openAiError)(...problem));
    return;
  }
  const prompt = chatPrompt(messages);
  const named = asString(asRecord(asRecord(body?.tool_choice)?.function)?.name);
  const matched = tools.filter((tool) => requestsTool(tool.name, prompt));
  const chosen = named
    ? tools.filter((tool) => tool.name === named)
    : body?.tool_choice === "required"
      ? matched.length > 0 ? matched : tools.slice(0, 1)
      : body?.tool_choice !== "none" && messages.at(-1)?.role === "user" && options.scriptedReplies.length === 0
        ? matched
        : [];
  const calls = body?.parallel_tool_calls === false ? chosen.slice(0, 1) : chosen;
  const toolCalls = calls.map((tool, index) => ({
    id: `call_${createHash("sha256").update(`${id}:${String(index)}`).digest("hex").slice(0, 24)}`,
    type: "function",
    function: { name: tool.name, arguments: JSON.stringify(sampleSchema(tool.parameters, prompt)) },
  }));
  const callNames = new Map(messages.flatMap((m) => (Array.isArray(m.tool_calls) ? m.tool_calls : []).map((call) => {
    const rec = asRecord(call);
    return [asString(rec?.id) ?? "", asString(asRecord(rec?.function)?.name) ?? "tool"] as const;
  })));
  const trailing = messages.slice(messages.findLastIndex((m) => m.role !== "tool") + 1);
  const followUp = trailing.map((m) => `The ${callNames.get(asString(m.tool_call_id) ?? "") ?? "tool"} tool returned: ${messageText(m.content)}`).join(" ");
  const content = toolCalls.length > 0
    ? ""
    : formatContent(options.scriptedReplies.shift() ?? (followUp || options.reply(prompt)), asRecord(body?.response_format), messages);
  const hidden = body?.reasoning_format === "hidden" || body?.reasoning_format === "none" || body?.disable_reasoning === true;
  const plan = toolCalls.length > 0 ? `I will call ${calls.map((t) => t.name).join(" and ")}.` : followUp ? "I will summarize the tool results." : "I will answer directly.";
  const reasoning = options.reasoning && !hidden ? `The user asked: ${prompt} ${plan}` : undefined;
  const completion = content.length + toolCalls.reduce((sum, call) => sum + call.function.arguments.length, 0);
  const usage = {
    prompt_tokens: Math.max(1, prompt.length),
    completion_tokens: Math.max(1, completion + (reasoning?.length ?? 0)),
    total_tokens: Math.max(2, prompt.length + completion + (reasoning?.length ?? 0)),
    completion_tokens_details: { reasoning_tokens: reasoning?.length ?? 0 },
    ...options.extraUsage,
  };
  const finish = toolCalls.length > 0 ? "tool_calls" : "stop";
  if (body?.stream !== true) {
    const message = { role: "assistant", content: toolCalls.length > 0 ? null : content, ...(reasoning ? { reasoning } : {}), ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}) };
    sendJson(res, 200, { id, object: "chat.completion", created, model, choices: [{ index: 0, message, finish_reason: finish }], usage, ...options.extraFields });
    return;
  }
  const includeUsage = asRecord(body.stream_options)?.include_usage === true;
  const words = (text: string) => text.split(" ").map((word, index) => (index === 0 ? word : ` ${word}`));
  const chunk = (choices: unknown[], extra: Record<string, unknown> = {}): SseEnvelope => ({
    data: { id, object: "chat.completion.chunk", created, model, choices, ...(includeUsage ? { usage: null } : {}), ...extra },
  });
  const deltas: Record<string, unknown>[] = [
    ...(reasoning ? words(reasoning).map((piece) => ({ reasoning: piece })) : []),
    ...(toolCalls.length > 0
      ? toolCalls.flatMap((call, index) => [
          { ...(index === 0 ? { content: null } : {}), tool_calls: [{ index, id: call.id, type: "function", function: { name: call.function.name, arguments: "" } }] },
          ...(call.function.arguments.match(/[\s\S]{1,16}/g) ?? []).map((piece) => ({ tool_calls: [{ index, function: { arguments: piece } }] })),
        ])
      : words(content).map((piece) => ({ content: piece }))),
  ];
  const frames = deltas.map((delta, index) => chunk([{ index: 0, delta: index === 0 ? { role: "assistant", ...delta } : delta, finish_reason: null }]));
  frames.push(chunk([{ index: 0, delta: {}, finish_reason: finish }]));
  if (includeUsage) frames.push(chunk([], { usage }));
  await sendSseStream(res, frames, { doneSentinel: true });
}

export function embeddingVector(text: string, size: number, native = size): number[] {
  let x = createHash("sha256").update(text).digest().readUInt32LE(0) || 1;
  const raw = Array.from({ length: native }, () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) / 0xffffffff) * 2 - 1;
  }).slice(0, size);
  const norm = Math.sqrt(raw.reduce((sum, v) => sum + v * v, 0)) || 1;
  return raw.map((v) => v / norm);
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
  | "processing"
  | "accepted"
  | "arriving"
  | "in_progress"
  | "completed"
  | "rider_canceled"
  | "driver_canceled"
  | "no_drivers_available";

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

export function localOrigin(req: ParsedRequest, res: ServerResponse): string | undefined {
  const port = String(res.socket?.localPort ?? "");
  const { host, origin } = req.headers;
  const own = host === `127.0.0.1:${port}` || host === `localhost:${port}` ? `http://${host}` : undefined;
  if (own && (origin === undefined || origin === own) && req.headers["sec-fetch-site"] !== "cross-site") return own;
  sendJson(res, 403, { error: "Local requests only" });
  return undefined;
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

export const RIDE_PROGRESSION: readonly RideDispatchStatus[] = ["processing", "accepted", "arriving", "in_progress", "completed"];
const RIDE_STATUSES: readonly RideDispatchStatus[] = [...RIDE_PROGRESSION, "rider_canceled", "driver_canceled", "no_drivers_available"];
export const RIDE_TERMINAL: readonly RideDispatchStatus[] = ["completed", "rider_canceled", "driver_canceled", "no_drivers_available"];

export function rideMayBecome(from: RideDispatchStatus, to: RideDispatchStatus): boolean {
  if (to === "no_drivers_available") return from === "processing";
  if (to === "driver_canceled") return from === "accepted" || from === "arriving";
  if (to === "rider_canceled") return from === "processing" || from === "accepted" || from === "arriving";
  return RIDE_PROGRESSION.indexOf(to) > RIDE_PROGRESSION.indexOf(from);
}

export const RIDE_DRIVER_ROSTER = [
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

const LOOPBACK_HOSTNAMES = ["127.0.0.1", "localhost", "[::1]"];

export const isLoopbackHost = (req: ParsedRequest, res: ServerResponse) => isLoopbackAuthority(req.headers.host, res.socket?.localPort);

export function loopbackUrl(raw: unknown): URL | undefined {
  if (typeof raw !== "string" || !URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  return ["http:", "https:"].includes(url.protocol) && LOOPBACK_HOSTNAMES.includes(url.hostname) && !url.username && !url.password ? url : undefined;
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
            status: "accepted",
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
      if (RIDE_TERMINAL.includes(trip.status)) {
        sendJson(res, 409, { error: "trip_already_terminal", tripRef, status: trip.status });
        return true;
      }
      const requested = body?.status === undefined ? RIDE_PROGRESSION[RIDE_PROGRESSION.indexOf(trip.status) + 1] : asString(body.status);
      const next = RIDE_STATUSES.find((status) => status === requested);
      if (!next) {
        sendJson(res, 400, { error: "invalid_status", tripRef, allowed: RIDE_STATUSES });
        return true;
      }
      if (!rideMayBecome(trip.status, next)) {
        sendJson(res, 409, { error: "invalid_status_transition", tripRef, status: trip.status, requested: next });
        return true;
      }
      trip.status = next;
      trip.etaMin = next === "accepted" ? Math.max(1, Math.min(trip.etaMin, 6)) : 0;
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
          status: "processing",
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
        if (!rideMayBecome(existing.status, "rider_canceled")) {
          sendJson(res, 409, { error: "trip_not_cancellable", tripRef, status: existing.status });
          return;
        }
        existing.status = "rider_canceled";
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

export const isLoopbackAuthority = (host: string | undefined, port: number | undefined) =>
  host !== undefined && port !== undefined && LOOPBACK_HOSTNAMES.some((name) => host === `${name}:${String(port)}`);

export const isLoopbackUrl = (raw: unknown) => loopbackUrl(raw) !== undefined;

export async function readMultipart(req: ParsedRequest): Promise<FormData | undefined> {
  const type = req.headers["content-type"] ?? "";
  if (!type.toLowerCase().startsWith("multipart/form-data")) return undefined;
  return new Response(new Uint8Array(req.rawBytes), { headers: { "content-type": type } }).formData().catch(() => undefined);
}

export async function deliverLoopback(url: string, body: string, headers: Readonly<Record<string, string>>) {
  if (!isLoopbackUrl(url)) return { status: 0, text: "", error: "Callback URL is not a loopback address" };
  try {
    const response = await fetch(url, { method: "POST", redirect: "manual", headers: { "content-type": "application/json", ...headers }, body });
    return { status: response.status, text: await response.text(), error: undefined };
  } catch (cause) {
    return { status: 0, text: "", error: cause instanceof Error ? cause.message : String(cause) };
  }
}

export interface FixtureClock {
  clockOffsetMs: number;
  frozenAtMs?: number;
}

export const fixtureTime = (state: FixtureClock) => (state.frozenAtMs ?? Date.now()) + state.clockOffsetMs;

export function handleClockControl(req: ParsedRequest, res: ServerResponse, state: FixtureClock): boolean {
  if (req.pathname !== "/__control/clock" || req.method !== "POST") return false;
  const input = asRecord(req.body);
  const freeze = input?.freeze;
  const advance = input?.advance_ms === undefined && typeof freeze === "boolean" ? 0 : asNumber(input?.advance_ms);
  if (freeze !== undefined && typeof freeze !== "boolean") {
    sendJson(res, 400, { ok: false, error: "freeze must be a boolean" });
    return true;
  }
  const wall = Date.now();
  const current = (state.frozenAtMs ?? wall) + state.clockOffsetMs;
  if (advance === undefined || advance < 0 || !Number.isFinite(new Date(current + advance).getTime())) {
    sendJson(res, 400, { ok: false, error: "advance_ms must be a non-negative number in range" });
    return true;
  }
  if (freeze === true) state.frozenAtMs ??= wall;
  if (freeze === false) delete state.frozenAtMs;
  state.clockOffsetMs = current + advance - (state.frozenAtMs ?? wall);
  sendJson(res, 200, { ok: true, now: new Date(current + advance).toISOString(), frozen: state.frozenAtMs !== undefined });
  return true;
}

export function redactRequestPaths(server: RunningEmulator<unknown>, rewrite: (path: string) => string) {
  const record = server.requests.record.bind(server.requests);
  server.requests.record = (req) => record({ ...req, pathname: rewrite(req.pathname) });
}

export class Refusal {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    this.status = status;
    this.body = body;
  }
}
