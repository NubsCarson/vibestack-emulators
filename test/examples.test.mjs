import { test } from "vitest"
import { startProvider } from "../emulators/providers.vibe"
import { verifyExample } from "../qa/examples.mjs"

async function exercise(id) {
  const provider = await startProvider(id)
  try { await verifyExample(id,provider.origin) }
  finally { await provider.stop() }
}

// spec/index.md, "Story: Find and select"
test.each(["assistant-biller","assistant-model","leaderboard"])("%s preserves local decisions per run",exercise)

// spec/index.md, "Story: Exchange messages"
test.each(["chat-webhook","audit-webhook","mini-llm-telemetry"])("%s isolates deliveries and retries",exercise)
