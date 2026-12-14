import { createFixtureServer } from "../data/fixture-server.ts";
import {
  asRecord,
  asString,
  sendJson,
  type EmulatorOptions,
  type RunningEmulator,
} from "vibestack/emulate";
import {
  chatPrompt,
  embeddingVector,
  handleModelsList,
  handleScriptControl,
  openAiError,
  requireBearerAuth,
  sendChatCompletion,
} from "./shared.ts";
import { handleOpenAiMedia, serveOpenAiImageFile } from "./openai-media.ts";

export interface OpenAiEmulatorState {
  requests: number;
  scriptedReplies: string[];
  spoken: Record<string, string>;
}

export interface OpenAiEmulatorOptions extends EmulatorOptions {
  readonly requireAuth?: boolean;
  readonly defaultModel?: string;
}

const EMBEDDING_SIZES: Readonly<Record<string, number>> = {
  "text-embedding-3-small": 1536,
  "text-embedding-3-large": 3072,
  "text-embedding-ada-002": 1536,
};

function dimensionsProblem(model: string, native: number, dimensions: unknown): [string, string | null, string | null] | undefined {
  if (dimensions === undefined || dimensions === null) return undefined;
  if (model === "text-embedding-ada-002") return ["This model does not support specifying dimensions.", null, null];
  if (typeof dimensions !== "number" || !Number.isInteger(dimensions)) {
    return [`Invalid type for 'dimensions': expected an integer, but got ${typeof dimensions === "number" ? "a decimal number" : typeof dimensions} instead.`, "dimensions", "invalid_type"];
  }
  if (dimensions < 1) return [`Invalid 'dimensions': integer below minimum value. Expected a value >= 1, but got ${String(dimensions)} instead.`, "dimensions", "integer_below_min_value"];
  if (dimensions > native) return [`Invalid 'dimensions': integer above maximum value. Expected a value <= ${String(native)}, but got ${String(dimensions)} instead.`, "dimensions", "integer_above_max_value"];
  return undefined;
}

function extractPrompt(body: Record<string, unknown> | undefined): string {
  return asString(body?.input) ?? (chatPrompt(body?.messages) || "ok");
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
    options: { maxBodyBytes: 26 * 1024 * 1024, ...options },
    createInitial: () => ({ requests: 0, scriptedReplies: [], spoken: {} }),
    onControl: handleScriptControl,
    onRequest: async (req, res, ctx) => {
      if (serveOpenAiImageFile(req, res)) return;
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
        await sendChatCompletion(res, body, {
          id: `chatcmpl-openai-${String(state.requests)}`,
          model: asString(body?.model) ?? defaultModel,
          created: 1764000000 + state.requests,
          scriptedReplies: state.scriptedReplies,
          reply: (prompt) => `OpenAI emulated reply: ${prompt || "ok"}`,
          jsonModeNeedsMention: true,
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
        const model = asString(body?.model) ?? "text-embedding-3-small";
        const native = EMBEDDING_SIZES[model] ?? 1536;
        const problem = dimensionsProblem(model, native, body?.dimensions);
        if (problem) {
          sendJson(res, 400, openAiError(...problem));
          return;
        }
        const size = typeof body?.dimensions === "number" ? body.dimensions : native;
        const rawInput = body?.input;
        const inputs = Array.isArray(rawInput)
          ? rawInput.filter((item): item is string => typeof item === "string")
          : [typeof rawInput === "string" ? rawInput : ""];
        const encode = (vector: number[]) =>
          body?.encoding_format === "base64" ? Buffer.from(new Float32Array(vector).buffer).toString("base64") : vector;
        sendJson(res, 200, {
          object: "list",
          model,
          data: inputs.map((text, index) => ({ object: "embedding", index, embedding: encode(embeddingVector(text, size, native)) })),
          usage: { prompt_tokens: inputs.join("").length, total_tokens: inputs.join("").length },
        });
        return;
      }
      if (await handleOpenAiMedia(req, res, state)) return;
      sendJson(res, 404, { error: { message: `Unhandled OpenAI route: ${req.method} ${req.pathname}`, type: "not_found" } });
    },
  });
}
