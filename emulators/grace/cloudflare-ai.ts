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
  handleScriptControl,
  requireBearerAuth,
  sendChatCompletionResponse,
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

function deterministicVector(text: string, size = 16): number[] {
  const out: number[] = [];
  for (let i = 0; i < size; i += 1) {
    const ch = text.charCodeAt(i % Math.max(1, text.length)) || 97;
    out.push(Number((((ch * 31 + i * 13) % 200 - 100) / 100).toFixed(4)));
  }
  return out;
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

function buildClefResult(body: Record<string, unknown> | undefined, modelId: string): Record<string, unknown> {
  const stateText = asString(body?.state) ?? asString(body?.goal) ?? asString(body?.prompt) ?? "";
  const rawOptions = Array.isArray(body?.options)
    ? body.options
    : Array.isArray(body?.candidates)
      ? body.candidates
      : [];
  const options = rawOptions
    .map((item, idx) => {
      if (typeof item === "string") return { id: String(idx), label: item };
      const rec = asRecord(item);
      const id = asString(rec?.id) ?? String(idx);
      const label = asString(rec?.label) ?? asString(rec?.text) ?? "";
      return label ? { id, label } : undefined;
    })
    .filter((entry): entry is { id: string; label: string } => entry !== undefined);
  const stateWords = new Set(
    stateText
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3),
  );
  let winner = options[0]?.id ?? null;
  let bestScore = -1;
  for (const opt of options) {
    let score = 0;
    for (const w of opt.label.toLowerCase().split(/[^a-z0-9]+/)) {
      if (w.length >= 2 && stateWords.has(w)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      winner = opt.id;
    }
  }
  const probabilities: Record<string, number> = {};
  for (const opt of options) {
    probabilities[opt.id] = opt.id === winner ? 0.92 : 0.08 / Math.max(1, options.length - 1);
  }
  return {
    model: modelId,
    choice: winner,
    confidence: winner !== null ? 0.92 : 0,
    probabilities,
    response: winner ?? "none",
    usage: { input_tokens: Math.max(1, stateText.length), output_tokens: 4, neurons: 1 },
  };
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
          result: [{ id: state.accountId, name: "Grace Emulated Account" }],
        });
        return;
      }
      const body = asRecord(req.body);
      const chatMatch = /^\/client\/v4\/accounts\/[^/]+\/ai\/v1\/chat\/completions$/.exec(req.pathname);
      if (req.method === "POST" && chatMatch) {
        state.runs += 1;
        const prompt = promptFromBody(body);
        const rawReply = state.scriptedReplies.shift() ?? `Cloudflare AI reply: ${prompt}`;
        const reply = formatEmulatedReply(rawReply, body?.response_format);
        await sendChatCompletionResponse(res, {
          id: `cf-chat-${String(state.runs)}`,
          model: asString(body?.model) ?? "@cf/qwen/qwen3.8-27b",
          reply,
          created: 1764000000 + state.runs,
          stream: asBoolean(body?.stream) ?? false,
          prompt,
        });
        return;
      }
      const runMatch = /^\/client\/v4\/accounts\/[^/]+\/ai\/run\/(.+)$/.exec(req.pathname);
      if (req.method === "POST" && runMatch) {
        state.runs += 1;
        const modelId = runMatch[1] ?? "";
        if (modelId.includes("bge") || modelId.includes("embed")) {
          const rawText = body?.text;
          const texts = Array.isArray(rawText)
            ? rawText.filter((item): item is string => typeof item === "string")
            : [typeof rawText === "string" ? rawText : ""];
          sendJson(res, 200, {
            success: true,
            errors: [],
            messages: [],
            result: { shape: [texts.length, 16], data: texts.map((t) => deterministicVector(t)) },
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
        if (modelId.includes("clef")) {
          sendJson(res, 200, {
            success: true,
            errors: [],
            messages: [],
            result: buildClefResult(body, modelId),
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
