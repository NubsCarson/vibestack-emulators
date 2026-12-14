import { createFixtureServer } from "../data/fixture-server.ts";
import {
  asBoolean,
  asRecord,
  asString,
  createCannedMatcher,
  sendJson,
  type CannedRule,
  type EmulatorOptions,
  type RunningEmulator,
} from "vibestack/emulate";
import {
  chatPrompt,
  handleModelsList,
  handleScriptControl,
  requireBearerAuth,
  sendChatCompletion,
} from "./shared.ts";

export interface CerebrasMessage {
  readonly role: string;
  readonly content: string;
}

export interface CerebrasCompletionRequest {
  readonly model: string;
  readonly messages: readonly CerebrasMessage[];
  readonly stream: boolean;
}

export interface CerebrasEmulatorState {
  completions: number;
  scriptedReplies: string[];
  lastPrompt: string | undefined;
}

export interface CerebrasEmulatorOptions extends EmulatorOptions {
  readonly requireAuth?: boolean;
  readonly defaultModel?: string;
  readonly cannedRules?: readonly CannedRule<CerebrasCompletionRequest, string>[];
}

const REASONING_MODEL = /gpt-oss|thinking|zai-glm|qwen-3(?!.*instruct)/;

function extractLastUserMessage(messages: readonly CerebrasMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg && msg.role === "user") return msg.content;
  }
  return messages.at(-1)?.content ?? "";
}

function parseMessages(raw: unknown): CerebrasMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: CerebrasMessage[] = [];
  for (const item of raw) {
    const rec = asRecord(item);
    if (!rec) continue;
    const role = asString(rec.role) ?? "user";
    const rawContent = rec.content;
    if (typeof rawContent === "string") {
      out.push({ role, content: rawContent });
    } else if (Array.isArray(rawContent)) {
      const joined = rawContent
        .map((part) => {
          const partRec = asRecord(part);
          return partRec ? (asString(partRec.text) ?? "") : "";
        })
        .filter(Boolean)
        .join("\n");
      out.push({ role, content: joined });
    }
  }
  return out;
}

export async function createCerebrasEmulator(
  options: CerebrasEmulatorOptions = {},
): Promise<RunningEmulator<CerebrasEmulatorState>> {
  const defaultModel = options.defaultModel ?? "qwen-3.8-27b";
  const matcher = options.cannedRules
    ? createCannedMatcher<CerebrasCompletionRequest, string>({
        strict: false,
        rules: options.cannedRules,
        fallback: (req) => `Cerebras emulated reply: ${extractLastUserMessage(req.messages)}`,
      })
    : undefined;

  return createFixtureServer<CerebrasEmulatorState>({
    options,
    createInitial: () => ({
      completions: 0,
      scriptedReplies: [],
      lastPrompt: undefined,
    }),
    onControl: handleScriptControl,
    onRequest: async (req, res, ctx) => {
      if (requireBearerAuth(req, res, options.requireAuth, { error: { message: "Missing Authorization bearer token", type: "invalid_request_error" } })) {
        return;
      }
      if (handleModelsList(req, res, [{ id: defaultModel, ownedBy: "cerebras" }, { id: "llama-3.3-70b", ownedBy: "cerebras" }])) {
        return;
      }
      if (req.method === "POST" && (req.pathname === "/v1/chat/completions" || req.pathname === "/chat/completions")) {
        const body = asRecord(req.body);
        const model = asString(body?.model) ?? defaultModel;
        const messages = parseMessages(body?.messages);
        const stream = asBoolean(body?.stream) ?? false;
        const state = ctx.getState();
        state.completions += 1;
        state.lastPrompt = chatPrompt(body?.messages);
        const created = 1764000000 + state.completions;
        await sendChatCompletion(res, body, {
          id: `chatcmpl-cerebras-${String(state.completions)}`,
          model,
          created,
          scriptedReplies: state.scriptedReplies,
          reply: (prompt) => (matcher ? matcher.match({ model, messages, stream }) : `I heard you say: ${prompt} What would you like to do next?`),
          reasoning: REASONING_MODEL.test(model),
          errorBody: (message, param, code) => ({ message, type: "invalid_request_error", param: param ?? "", code: code ?? "wrong_api_format" }),
          extraUsage: { prompt_tokens_details: { cached_tokens: 0, image_tokens: 0 } },
          extraFields: {
            system_fingerprint: "fp_emu_cerebras",
            time_info: {
              created,
              queue_time: 0.001,
              prompt_time: 0.002,
              completion_time: 0.005,
              total_time: 0.008,
            },
          },
        });
        return;
      }
      sendJson(res, 404, { error: { message: `Unhandled Cerebras route: ${req.method} ${req.pathname}`, type: "not_found" } });
    },
  });
}
