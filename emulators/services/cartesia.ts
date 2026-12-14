import { createFixtureServer } from "../data/fixture-server.ts";
import {
  acceptWebSocket,
  asRecord,
  asString,
  asStringArray,
  createVoiceTranscriptMap,
  createWavFixture,
  extractWavTranscriptTag,
  sendBytes,
  sendJson,
  type EmulatorOptions,
  type RunningEmulator,
} from "vibestack/emulate";
import { stripWavHeaderToPcm } from "./shared.ts";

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
    onRequest: (req, res, ctx) => {
      const state = ctx.getState();
      if (req.method === "GET" && req.pathname === "/voices") {
        sendJson(res, 200, {
          data: [
            {
              id: defaultVoiceId,
              name: "Warm Voice",
              language: "en",
              model_id: defaultModelId,
            },
          ],
        });
        return;
      }
      if (req.method === "POST" && req.pathname === "/tts/bytes") {
        const body = asRecord(req.body);
        const transcript = asString(body?.transcript) ?? "Hello from the voice emulator.";
        state.ttsCalls += 1;
        state.lastTranscript = transcript;
        const wav = createWavFixture({ durationMs: 120, sampleRate: 16000, transcriptTag: transcript });
        sendBytes(res, 200, wav, "audio/wav");
        return;
      }
      if (req.method === "POST" && req.pathname === "/stt") {
        state.sttCalls += 1;
        const tagged = extractWavTranscriptTag(req.rawBytes);
        const scripted = !tagged ? state.scriptedTranscripts.shift() : undefined;
        const mapped = transcripts.transcribe(req.rawBytes);
        const body = asRecord(req.body);
        const text = tagged ?? scripted ?? mapped ?? asString(body?.transcript) ?? "Hello there";
        state.lastTranscript = text;
        sendJson(res, 200, { text, language: "en", duration: 0.4 });
        return;
      }
      sendJson(res, 404, { error: `Unhandled Cartesia route: ${req.method} ${req.pathname}` });
    },
    onUpgrade: (req, socket, head, ctx) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname !== "/tts/websocket" && pathname !== "/stt/websocket") {
        socket.destroy();
        return;
      }
      const state = ctx.getState();
      state.wsSessions += 1;
      acceptWebSocket(req, socket, {
        head,
        onText: (data, ws) => {
          if (pathname === "/tts/websocket") {
            let contextId = "ctx-1";
            let transcript = "Hello from the voice emulator.";
            let container = "wav";
            try {
              const parsed = asRecord(JSON.parse(data) as unknown);
              contextId = asString(parsed?.context_id) ?? contextId;
              transcript = asString(parsed?.transcript) ?? transcript;
              container = asString(asRecord(parsed?.output_format)?.container) ?? "wav";
            } catch {
              transcript = data;
            }
            state.ttsCalls += 1;
            state.lastTranscript = transcript;
            const wav = createWavFixture({ durationMs: 80, sampleRate: 16000, transcriptTag: transcript });
            const audio = container === "raw" ? stripWavHeaderToPcm(wav) : wav;
            ws.sendText(JSON.stringify({ type: "chunk", context_id: contextId, data: audio.toString("base64"), done: false }));
            ws.sendText(JSON.stringify({ type: "done", context_id: contextId, done: true }));
            return;
          }
          state.sttCalls += 1;
          let text: string;
          try {
            const parsed = asRecord(JSON.parse(data) as unknown);
            if (asString(parsed?.type) === "finalize") {
              ws.sendText(JSON.stringify({ type: "done", is_final: true }));
              return;
            }
            text = asString(parsed?.text) ?? data;
          } catch {
            text = data;
          }
          state.lastTranscript = text;
          ws.sendText(JSON.stringify({ type: "transcript", is_final: true, text, language: "en" }));
        },
        onBinary: (data, ws) => {
          state.sttCalls += 1;
          const tagged = extractWavTranscriptTag(data);
          const scripted = !tagged ? state.scriptedTranscripts.shift() : undefined;
          const text = tagged ?? scripted ?? transcripts.transcribe(data) ?? "Hello there";
          state.lastTranscript = text;
          ws.sendText(JSON.stringify({ type: "transcript", is_final: true, text, language: "en" }));
        },
      });
    },
  });
}
