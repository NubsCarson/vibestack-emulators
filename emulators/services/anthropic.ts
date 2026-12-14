import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import {
  asNumber,
  asRecord,
  asString,
  sendJson,
  sendSseStream,
  type EmulatorOptions,
  type RunningEmulator,
  type SseEnvelope,
} from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { handleScriptControl, messageText, requestsTool, sampleSchema } from "./shared.ts";

export interface AnthropicEmulatorState {
  requests: number;
  scriptedReplies: string[];
}

type Block = Record<string, unknown>;
type Tool = { readonly name: string; readonly schema: unknown };

const MODELS = [
  ["claude-fable-5-2", "Claude Fable 5.2", "2026-11-01"],
  ["claude-opus-5-5", "Claude Opus 5.5", "2026-10-01"],
  ["claude-sonnet-5-5", "Claude Sonnet 5.5", "2026-10-01"],
  ["claude-haiku-5-5", "Claude Haiku 5.5", "2026-10-01"],
  ["claude-opus-5", "Claude Opus 5", "2026-06-01"],
  ["claude-sonnet-5", "Claude Sonnet 5", "2026-06-01"],
  ["claude-opus-4-8", "Claude Opus 4.8", "2026-04-01"],
  ["claude-opus-4-7", "Claude Opus 4.7", "2026-03-01"],
  ["claude-opus-4-6", "Claude Opus 4.6", "2026-02-01"],
  ["claude-sonnet-4-6", "Claude Sonnet 4.6", "2026-02-01"],
  ["claude-haiku-4-5", "Claude Haiku 4.5", "2025-10-01"],
].map(([id, display_name, day]) => ({
  type: "model",
  id,
  display_name,
  created_at: `${day}T00:00:00Z`,
  max_input_tokens: id === "claude-haiku-4-5" ? 200_000 : 1_000_000,
  max_tokens: id === "claude-haiku-4-5" ? 64_000 : 128_000,
}));

const tokens = (text: string) => Math.ceil(text.length / 4);
const digest = (seed: string) => createHash("sha256").update(seed).digest("hex").slice(0, 24);

function blocksOf(content: unknown): Block[] {
  return typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content.map((b) => asRecord(b) ?? {}) : [];
}

function resultText(block: Block): string {
  return typeof block.content === "string" ? block.content : messageText(block.content);
}

function requestProblem(body: Record<string, unknown> | undefined, counting: boolean): string | undefined {
  if (!body) return "There was an error parsing the body of your request.";
  if (typeof body.model !== "string") return "model: Field required";
  if (!counting && body.max_tokens === undefined) return "max_tokens: Field required";
  if (!counting && (!Number.isInteger(body.max_tokens) || (asNumber(body.max_tokens) ?? 0) < 1)) return "max_tokens: Input should be greater than or equal to 1";
  if (!Array.isArray(body.messages)) return "messages: Field required";
  if (body.messages.length === 0) return "messages: List should have at least 1 item after validation, not 0";
  if (body.system !== undefined && typeof body.system !== "string" && !Array.isArray(body.system)) return "system: Input should be a valid string or list of text blocks";
  if (body.stream !== undefined && typeof body.stream !== "boolean") return "stream: Input should be a valid boolean";
  let pending: string[] = [];
  for (const [index, raw] of body.messages.entries()) {
    const message = asRecord(raw);
    if (message?.role !== "user" && message?.role !== "assistant") return `messages.${String(index)}.role: Input should be 'user' or 'assistant'`;
    if (index === 0 && message.role !== "user") return 'messages: first message must use the "user" role';
    if (typeof message.content !== "string" && !Array.isArray(message.content)) return `messages.${String(index)}.content: Field required`;
    const blocks = blocksOf(message.content);
    const results = blocks.map((b) => (b.type === "tool_result" ? asString(b.tool_use_id) ?? "" : undefined));
    const missing = pending.filter((id) => !results.includes(id));
    if (missing.length > 0) {
      return `messages.${String(index - 1)}: \`tool_use\` ids were found without \`tool_result\` blocks immediately after: ${missing.join(", ")}. Each \`tool_use\` block must have a corresponding \`tool_result\` block in the next message.`;
    }
    const stray = results.findIndex((id) => id !== undefined && !pending.includes(id));
    if (stray >= 0) {
      return `messages.${String(index)}.content.${String(stray)}: unexpected \`tool_use_id\` found in \`tool_result\` blocks: ${results[stray] ?? ""}. Each \`tool_result\` block must have a corresponding \`tool_use\` block in the previous message.`;
    }
    pending = message.role === "assistant" ? blocks.filter((b) => b.type === "tool_use").map((b) => asString(b.id) ?? "") : [];
  }
  const tools = Array.isArray(body.tools) ? body.tools.map((t) => asRecord(t) ?? {}) : [];
  if (body.tools !== undefined && !Array.isArray(body.tools)) return "tools: Input should be a valid list";
  for (const [index, tool] of tools.entries()) {
    if (typeof tool.name !== "string") return `tools.${String(index)}.name: Field required`;
    if (tool.type === undefined || tool.type === "custom") {
      if (asRecord(tool.input_schema)?.type !== "object") return `tools.${String(index)}.custom.input_schema: Input should be a valid JSON Schema object with type 'object'`;
    }
  }
  const choice = asRecord(body.tool_choice);
  if (body.tool_choice !== undefined && !["auto", "any", "tool", "none"].includes(asString(choice?.type) ?? "")) {
    return "tool_choice: Input tag does not match any of the expected tags: 'auto', 'any', 'tool', 'none'";
  }
  if ((choice?.type === "any" || choice?.type === "tool") && tools.length === 0) return "tool_choice: tool_choice may only be specified while providing tools.";
  if (choice?.type === "tool" && !tools.some((t) => t.name === choice.name)) return `tool_choice: Tool '${asString(choice.name) ?? ""}' not found in tools.`;
  const format = asRecord(asRecord(body.output_config)?.format);
  if (format && (format.type !== "json_schema" || !asRecord(format.schema))) return "output_config.format.schema: Field required";
  return undefined;
}

function inputTokens(body: Record<string, unknown>): number {
  const system = typeof body.system === "string" ? body.system : messageText(body.system);
  const messages = (body.messages as unknown[]).map((m) => blocksOf(asRecord(m)?.content).map((b) => asString(b.text) ?? resultText(b)).join("")).join("");
  return Math.max(1, tokens(system + messages + (body.tools === undefined ? "" : JSON.stringify(body.tools))));
}

export function anthropicMessage(body: Record<string, unknown>, id: string, scripted: string | undefined) {
  const messages = (body.messages as unknown[]).map((m) => asRecord(m) ?? {});
  const last = messages.at(-1) ?? {};
  const lastBlocks = blocksOf(last.content);
  const prompt = messageText(messages.findLast((m) => m.role === "user" && blocksOf(m.content).some((b) => b.type === "text"))?.content);
  const tools: Tool[] = (Array.isArray(body.tools) ? body.tools : []).flatMap((t) => {
    const tool = asRecord(t);
    const name = asString(tool?.name);
    return name && (tool?.type === undefined || tool.type === "custom") ? [{ name, schema: tool?.input_schema }] : [];
  });
  const choice = asRecord(body.tool_choice);
  const results = lastBlocks.filter((b) => b.type === "tool_result");
  const matched = tools.filter((t) => requestsTool(t.name, prompt));
  const chosen = choice?.type === "tool"
    ? tools.filter((t) => t.name === choice.name)
    : choice?.type === "any"
      ? matched.length > 0 ? matched : tools.slice(0, 1)
      : choice?.type !== "none" && last.role === "user" && results.length === 0 && scripted === undefined ? matched : [];
  const calls = choice?.disable_parallel_tool_use === true ? chosen.slice(0, 1) : chosen;
  const names = new Map(messages.flatMap((m) => blocksOf(m.content).filter((b) => b.type === "tool_use").map((b) => [asString(b.id) ?? "", asString(b.name) ?? "tool"] as const)));
  const followUp = results.map((b) => `The ${names.get(asString(b.tool_use_id) ?? "") ?? "tool"} tool returned: ${resultText(b)}`).join(" ");
  const schema = asRecord(asRecord(body.output_config)?.format)?.schema;
  const reply = scripted ?? (followUp || `Emulated reply: ${prompt}`);
  let text = calls.length > 0 ? (choice?.type === "auto" || choice === undefined ? `I'll use the ${calls.map((t) => t.name).join(" and ")} tool.` : "")
    : schema ? JSON.stringify(sampleSchema(schema, reply)) : reply;
  let stopReason = calls.length > 0 ? "tool_use" : "end_turn";
  let stopSequence: string | null = null;
  const sequences = Array.isArray(body.stop_sequences) ? body.stop_sequences.filter((s): s is string => typeof s === "string" && s !== "") : [];
  const hit = sequences.map((s) => [s, text.indexOf(s)] as const).filter(([, at]) => at >= 0).sort((a, b) => a[1] - b[1])[0];
  if (hit && calls.length === 0) {
    [stopSequence, stopReason, text] = [hit[0], "stop_sequence", text.slice(0, hit[1])];
  }
  const budget = asNumber(body.max_tokens) ?? Infinity;
  if (tokens(text) > budget) {
    [text, stopReason] = [text.slice(0, budget * 4), "max_tokens"];
  }
  const uses = stopReason === "tool_use" ? calls.map((tool, index) => ({ type: "tool_use", id: `toolu_${digest(`${id}:${String(index)}`)}`, name: tool.name, input: sampleSchema(tool.schema, prompt) })) : [];
  const content = [...(text ? [{ type: "text", text }] : []), ...uses];
  return {
    id,
    type: "message",
    role: "assistant",
    model: body.model,
    content,
    stop_reason: stopReason,
    stop_sequence: stopSequence,
    stop_details: null,
    usage: {
      input_tokens: inputTokens(body),
      output_tokens: Math.max(1, tokens(text + uses.map((u) => JSON.stringify(u.input)).join(""))),
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      service_tier: "standard",
    },
  };
}

function streamFrames(message: ReturnType<typeof anthropicMessage>): SseEnvelope[] {
  const frame = (data: Record<string, unknown>): SseEnvelope => ({ event: String(data.type), data });
  const blocks = message.content.flatMap((block, index) => {
    const start = block.type === "text" ? { type: "text", text: "" } : { ...block, input: {} };
    const pieces = block.type === "text" && "text" in block
      ? block.text.split(" ").map((word, i) => ({ type: "text_delta", text: i === 0 ? word : ` ${word}` }))
      : (JSON.stringify("input" in block ? block.input : {}).match(/[\s\S]{1,16}/g) ?? []).map((partial_json) => ({ type: "input_json_delta", partial_json }));
    return [
      frame({ type: "content_block_start", index, content_block: start }),
      ...pieces.map((delta) => frame({ type: "content_block_delta", index, delta })),
      frame({ type: "content_block_stop", index }),
    ];
  });
  return [
    frame({ type: "message_start", message: { ...message, content: [], stop_reason: null, stop_sequence: null, usage: { ...message.usage, output_tokens: 1 } } }),
    frame({ type: "ping" }),
    ...blocks,
    frame({ type: "message_delta", delta: { stop_reason: message.stop_reason, stop_sequence: message.stop_sequence }, usage: { output_tokens: message.usage.output_tokens } }),
    frame({ type: "message_stop" }),
  ];
}

export async function createAnthropicEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<AnthropicEmulatorState>> {
  return createFixtureServer<AnthropicEmulatorState>({
    options,
    createInitial: () => ({ requests: 0, scriptedReplies: [] }),
    onControl: handleScriptControl,
    onRequest: async (req, res, ctx) => {
      const state = ctx.getState();
      state.requests += 1;
      const requestId = `req_${digest(`${ctx.namespace}:${String(state.requests)}`)}`;
      const fail = (r: ServerResponse, status: number, type: string, message: string) =>
        sendJson(r, status, { type: "error", error: { type, message }, request_id: requestId }, { "request-id": requestId });
      const key = req.headers["x-api-key"];
      const bearer = req.headers.authorization;
      if (key === undefined && bearer === undefined) return fail(res, 401, "authentication_error", "x-api-key header is required");
      if (key !== undefined ? !isMarker("anthropic", req.method, req.pathname, "x-api-key", key) : !isMarker("anthropic", req.method, req.pathname, "authorization", bearer)) {
        return fail(res, 401, "authentication_error", key !== undefined ? "invalid x-api-key" : "Invalid bearer token");
      }
      const version = req.headers["anthropic-version"];
      if (!version) return fail(res, 400, "invalid_request_error", "anthropic-version: header is required");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(version)) return fail(res, 400, "invalid_request_error", "anthropic-version: invalid version");
      const headers = { "request-id": requestId };
      if (req.method === "GET" && req.pathname === "/v1/models") {
        const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000) return fail(res, 400, "invalid_request_error", "limit: Input should be between 1 and 1000");
        const after = MODELS.findIndex((m) => m.id === req.query.after_id);
        const before = MODELS.findIndex((m) => m.id === req.query.before_id);
        const window = before >= 0 ? MODELS.slice(Math.max(0, before - limit), before) : MODELS.slice(after + 1, after + 1 + limit);
        const end = MODELS.indexOf(window.at(-1) ?? MODELS[0]);
        const more = before >= 0 ? MODELS.indexOf(window[0] ?? MODELS[0]) > 0 : end < MODELS.length - 1;
        return sendJson(res, 200, { data: window, has_more: more, first_id: window[0]?.id ?? null, last_id: window.at(-1)?.id ?? null }, headers);
      }
      const modelMatch = /^\/v1\/models\/([^/]+)$/.exec(req.pathname);
      if (req.method === "GET" && modelMatch?.[1]) {
        const model = MODELS.find((m) => m.id === decodeURIComponent(modelMatch[1] ?? ""));
        return model ? sendJson(res, 200, model, headers) : fail(res, 404, "not_found_error", `model: ${decodeURIComponent(modelMatch[1])}`);
      }
      const counting = req.pathname === "/v1/messages/count_tokens";
      if (req.method !== "POST" || (req.pathname !== "/v1/messages" && !counting)) return fail(res, 404, "not_found_error", "Not Found");
      const body = asRecord(req.body);
      const problem = requestProblem(body, counting);
      if (problem || !body) return fail(res, 400, "invalid_request_error", problem ?? "");
      const model = String(body.model);
      if (!model.startsWith("claude-")) return fail(res, 404, "not_found_error", `model: ${model}`);
      if (counting) return sendJson(res, 200, { input_tokens: inputTokens(body) }, headers);
      const message = anthropicMessage(body, `msg_${digest(`${ctx.namespace}:msg:${String(state.requests)}`)}`, state.scriptedReplies[0]);
      if (message.stop_reason !== "tool_use") state.scriptedReplies.shift();
      if (body.stream === true) return sendSseStream(res, streamFrames(message), { extraHeaders: headers });
      return sendJson(res, 200, message, headers);
    },
  });
}
