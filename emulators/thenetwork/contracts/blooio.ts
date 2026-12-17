import { createHmac } from "node:crypto";

export const SIGNATURE_HEADER = "x-blooio-signature";
export const DELIVERY_HEADER = "x-blooio-delivery";

export function signBlooioPayload(secret: string, rawBody: string, timestampSeconds: number): string {
  const sig = createHmac("sha256", secret).update(`${timestampSeconds}.${rawBody}`).digest("hex");
  return `t=${timestampSeconds},v1=${sig}`;
}

export interface BlooioLine {
  phone_number: string;
  is_active: boolean;
  suspended: boolean;
  status: string;
  last_active?: number;
  plan_kind?: "shared" | "dedicated" | "inbound" | "trial" | "2fa" | string;
}

export interface BlooioChannel {
  id: string;
  type: string;
  address: string | null;
  status: string;
  capabilities?: { protocols?: string[]; content?: string[]; actions?: string[]; interactive?: string[]; gates?: string[] };
  settings?: Record<string, unknown>;
  created_at?: number;
}

export interface BlooioWebhook {
  id: string;
  url: string;
  status: "active" | "disabled" | string;
  scope?: string;
  channel_id?: string | null;
  channel_type?: string | null;
  api_version?: string;
  created_at?: number;
}

/** Blooio conversation-limit codes: wait for the recipient, never retry on a timer (docs: messaging-safety). */
export const CONVERSATION_WAIT_CODES = new Set([
  "conversation_awaiting_reply",
  "conversation_streak_limit",
  "conversation_inactive_paused",
  "conversation_content_restricted",
]);
/** Number-level protections: stop and alert a human. */
export const NUMBER_BLOCK_CODES = new Set([
  "safety_new_conversations_paused",
  "safety_reply_only",
  "safety_account_review",
  "inbound_only_no_prior_inbound",
]);
