import { createFixtureServer } from "../data/fixture-server.ts";
import { decisionAnswers } from "../data/decision/index.ts";
import {
  asRecord,
  asString,
  sendJson,
  type EmulatorOptions,
  type RunningEmulator,
} from "vibestack/emulate";
import {
  embeddingVector,
  handleScriptControl,
  requireBearerAuth,
  sendChatCompletion,
} from "./shared.ts";

export interface CloudflareAiEmulatorState {
  runs: number;
  scriptedReplies: string[];
  accountId: string;
}

export interface CloudflareAiEmulatorOptions extends EmulatorOptions {
  readonly accountId?: string;
  readonly requireAuth?: boolean;
}

function promptFromBody(body: Record<string, unknown> | undefined): string {
  const direct = asString(body?.prompt) ?? asString(body?.state);
  if (direct) return direct;
  const messages = body?.messages;
  if (Array.isArray(messages)) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const rec = asRecord(messages[i]);
      if (rec && asString(rec.role) === "user") {
        const content = asString(rec.content);
        if (content) return content;
      }
    }
  }
  return "emulated cloudflare prompt";
}

function extractClairicAnswers(
  stateText: string,
  fieldsObj: Record<string, unknown>,
): Record<string, { readonly value: unknown }> {
  const lines = stateText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("---"));
  const answers: Record<string, { readonly value: unknown }> = {};
  const confMatch = /\b(?=[A-Z0-9-]*\d)[A-Z]{2,8}(?:-[A-Z0-9]{1,12})+\b/.exec(stateText);
  const fileMatch = /\b[A-Za-z0-9._-]+\.(?:pdf|png|jpe?g|webp)\b/i.exec(stateText);
  const dateMatch = /\b\d{4}-\d{2}-\d{2}\b/.exec(stateText);
  const dollarMatch = /\$([0-9]+(?:\.[0-9]{1,2})?)/.exec(stateText);

  for (const key of Object.keys(fieldsObj)) {
    if (key === "verbatim_fact_1") {
      answers[key] = { value: confMatch?.[0] ?? lines[1] ?? lines[0] ?? null };
    } else if (key === "verbatim_fact_2") {
      answers[key] = { value: dollarMatch?.[0] ?? lines[2] ?? null };
    } else if (key === "verbatim_fact_3") {
      answers[key] = { value: dateMatch?.[0] ?? lines[3] ?? null };
    } else if (key === "confirmation") {
      answers[key] = { value: confMatch?.[0] ?? null };
    } else if (key === "statementFilename") {
      answers[key] = { value: fileMatch?.[0] ?? null };
    } else if (key === "scheduledDate" || key === "billingDate") {
      answers[key] = { value: dateMatch?.[0] ?? null };
    } else if (key.endsWith("Dollars")) {
      const amount = dollarMatch?.[1] ? Number(dollarMatch[1]) : null;
      answers[key] = { value: amount !== null && Number.isFinite(amount) ? amount : null };
    } else {
      answers[key] = { value: lines[0] ?? null };
    }
  }
  return answers;
}

const EMBEDDING_SIZES: Readonly<Record<string, number>> = {
  "@cf/baai/bge-small-en-v1.5": 384,
  "@cf/baai/bge-base-en-v1.5": 768,
  "@cf/baai/bge-large-en-v1.5": 1024,
  "@cf/baai/bge-m3": 1024,
  "@cf/google/embeddinggemma-300m": 768,
  "@cf/qwen/qwen3-embedding-0.6b": 1024,
  "@cf/pfnet/plamo-embedding-1b": 2048,
};

function workersAiError(code: number, message: string): unknown {
  return { success: false, errors: [{ code, message }], messages: [], result: null };
}

export async function createCloudflareAiEmulator(
  options: CloudflareAiEmulatorOptions = {},
): Promise<RunningEmulator<CloudflareAiEmulatorState>> {
  const defaultAccountId = options.accountId ?? "cf-emu-account-001";

  return createFixtureServer<CloudflareAiEmulatorState>({
    options,
    createInitial: () => ({
      runs: 0,
      scriptedReplies: [],
      accountId: defaultAccountId,
    }),
    onControl: handleScriptControl,
    onRequest: async (req, res, ctx) => {
      if (requireBearerAuth(req, res, options.requireAuth, { success: false, errors: [{ code: 10000, message: "Authentication error" }] })) {
        return;
      }
      const state = ctx.getState();
      if (req.method === "GET" && req.pathname === "/client/v4/accounts") {
        sendJson(res, 200, {
          success: true,
          errors: [],
          messages: [],
          result: [{ id: state.accountId, name: "Emulated Account" }],
        });
        return;
      }
      const body = asRecord(req.body);
      const chatMatch = /^\/client\/v4\/accounts\/[^/]+\/ai\/v1\/chat\/completions$/.exec(req.pathname);
      if (req.method === "POST" && chatMatch) {
        state.runs += 1;
        await sendChatCompletion(res, body, {
          id: `cf-chat-${String(state.runs)}`,
          model: asString(body?.model) ?? "@cf/qwen/qwen3.8-27b",
          created: 1764000000 + state.runs,
          scriptedReplies: state.scriptedReplies,
          reply: (prompt) => `Cloudflare AI reply: ${prompt || promptFromBody(body)}`,
        });
        return;
      }
      const runMatch = /^\/client\/v4\/accounts\/[^/]+\/ai\/run\/(.+)$/.exec(req.pathname);
      if (req.method === "POST" && runMatch) {
        state.runs += 1;
        const modelId = runMatch[1] ?? "";
        const size = EMBEDDING_SIZES[modelId] ?? (/bge|embed/.test(modelId) ? 768 : undefined);
        if (size !== undefined) {
          const texts: unknown[] = Array.isArray(body?.text) ? body.text : [body?.text];
          if (texts.length === 0 || !texts.every((text): text is string => typeof text === "string")) {
            sendJson(res, 400, workersAiError(5006, "Error: required properties at '/' are 'text'"));
            return;
          }
          sendJson(res, 200, {
            success: true,
            errors: [],
            messages: [],
            result: { shape: [texts.length, size], data: texts.map((t) => embeddingVector(t, size)), pooling: "mean" },
          });
          return;
        }
        if (modelId.includes("clairic")) {
          const stateText = asString(body?.state) ?? "";
          const fieldsObj = asRecord(body?.fields) ?? {};
          const answers = extractClairicAnswers(stateText, fieldsObj);
          sendJson(res, 200, {
            success: true,
            errors: [],
            messages: [],
            result: {
              answers,
              usage: {
                input_tokens: Math.max(1, Math.ceil(stateText.length / 4)),
                output_tokens: Math.max(1, Object.keys(answers).length * 6),
                neurons: 2,
              },
            },
          });
          return;
        }
        if (/^@cf\/cloudflare\/clef-/.test(modelId)) {
          const decisionState = asRecord(body?.state);
          const questions = asRecord(body?.questions);
          const decided = decisionState && questions ? decisionAnswers(decisionState, questions) : undefined;
          if (!decided) {
            sendJson(res, 400, workersAiError(5006, "Error: required properties at '/' are 'state', 'questions'"));
            return;
          }
          sendJson(res, 200, {
            success: true,
            errors: [],
            messages: [],
            result: { model: asString(body?.model) ?? modelId.slice("@cf/cloudflare/".length), ...decided },
          });
          return;
        }
        const prompt = promptFromBody(body);
        const reply = state.scriptedReplies.shift() ?? `Cloudflare AI (${modelId}): ${prompt}`;
        sendJson(res, 200, {
          success: true,
          errors: [],
          messages: [],
          result: { response: reply },
        });
        return;
      }
      sendJson(res, 404, { success: false, errors: [{ code: 404, message: `Unhandled Cloudflare AI route: ${req.method} ${req.pathname}` }] });
    },
  });
}
