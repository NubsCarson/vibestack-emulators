import { createFixtureServer } from "../data/fixture-server.ts";
import {
  asBoolean,
  asRecord,
  asString,
  sendJson,
  type EmulatorOptions,
  type RunningEmulator,
} from "vibestack/emulate";
import {
  formatEmulatedReply,
  handleModelsList,
  handleScriptControl,
  requireBearerAuth,
  sendChatCompletionResponse,
} from "./shared.ts";

export interface OpenAiEmulatorState {
  requests: number;
  scriptedReplies: string[];
}

export interface OpenAiEmulatorOptions extends EmulatorOptions {
  readonly requireAuth?: boolean;
  readonly defaultModel?: string;
}

function deterministicEmbedding(input: string, dimensions = 8): number[] {
  const out: number[] = [];
  for (let i = 0; i < dimensions; i += 1) {
    const code = input.charCodeAt(i % Math.max(1, input.length)) || 65;
    out.push(Number((((code + i * 17) % 100) / 100).toFixed(4)));
  }
  return out;
}

function extractPrompt(body: Record<string, unknown> | undefined): string {
  const input = body?.input;
  if (typeof input === "string") return input;
  const messages = body?.messages;
  if (Array.isArray(messages)) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = asRecord(messages[i]);
      if (msg && asString(msg.role) === "user") {
        const content = msg.content;
        if (typeof content === "string") return content;
      }
    }
  }
  return "ok";
}

export async function createOpenAiEmulator(
  options: OpenAiEmulatorOptions = {},
): Promise<RunningEmulator<OpenAiEmulatorState>> {
  const defaultModel = options.defaultModel ?? "gpt-4.1-mini";
  const ollamaModels = ["qwen3:8b", "qwen2.5:14b"];
  const models = [...new Set([defaultModel, "gpt-4o-mini", ...ollamaModels])].map((id) => ({
    id,
    ownedBy: ollamaModels.includes(id) ? "ollama" : "openai",
  }));

  return createFixtureServer<OpenAiEmulatorState>({
    options,
    createInitial: () => ({ requests: 0, scriptedReplies: [] }),
    onControl: handleScriptControl,
    onRequest: async (req, res, ctx) => {
      if (requireBearerAuth(req, res, options.requireAuth, { error: { message: "Unauthorized", type: "invalid_request_error" } })) {
        return;
      }
      if (handleModelsList(req, res, models)) {
        return;
      }
      if (req.method === "GET" && req.pathname === "/api/tags") {
        sendJson(res, 200, { models: ollamaModels.map((model) => ({ name: model, model })) });
        return;
      }
      const body = asRecord(req.body);
      const state = ctx.getState();
      if (req.method === "POST" && (req.pathname === "/v1/chat/completions" || req.pathname === "/chat/completions")) {
        state.requests += 1;
        const prompt = extractPrompt(body);
        const rawReply = state.scriptedReplies.shift() ?? `OpenAI emulated reply: ${prompt}`;
        const reply = formatEmulatedReply(rawReply, body?.response_format);
        await sendChatCompletionResponse(res, {
          id: `chatcmpl-openai-${String(state.requests)}`,
          model: asString(body?.model) ?? defaultModel,
          reply,
          created: 1764000000 + state.requests,
          stream: asBoolean(body?.stream) ?? false,
          prompt,
        });
        return;
      }
      if (req.method === "POST" && (req.pathname === "/v1/responses" || req.pathname === "/responses")) {
        state.requests += 1;
        const prompt = extractPrompt(body);
        const reply = state.scriptedReplies.shift() ?? `OpenAI response: ${prompt}`;
        sendJson(res, 200, {
          id: `resp_emu_${String(state.requests)}`,
          object: "response",
          model: asString(body?.model) ?? defaultModel,
          output_text: reply,
          output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: reply }] }],
          usage: { input_tokens: prompt.length, output_tokens: reply.length, total_tokens: prompt.length + reply.length },
        });
        return;
      }
      if (req.method === "POST" && (req.pathname === "/v1/embeddings" || req.pathname === "/embeddings")) {
        state.requests += 1;
        const rawInput = body?.input;
        const inputs = Array.isArray(rawInput)
          ? rawInput.filter((item): item is string => typeof item === "string")
          : [typeof rawInput === "string" ? rawInput : ""];
        sendJson(res, 200, {
          object: "list",
          model: asString(body?.model) ?? "text-embedding-3-small",
          data: inputs.map((text, index) => ({ object: "embedding", index, embedding: deterministicEmbedding(text) })),
          usage: { prompt_tokens: inputs.join("").length, total_tokens: inputs.join("").length },
        });
        return;
      }
      sendJson(res, 404, { error: { message: `Unhandled OpenAI route: ${req.method} ${req.pathname}`, type: "not_found" } });
    },
  });
}
