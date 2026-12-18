import { isAppId, publicAppId, toAppId } from "../primitives.ts";

export const NETWORK_APP_IDS = ["ntwrk", "slop", "peon", "friends"] as const;
export type NetworkAppId = (typeof NETWORK_APP_IDS)[number];
export type NetworkTransport = "imessage" | "sms" | "rcs" | "unknown";

export const TURN_PATH = "/internal/turn";
export const DELIVER_PATH = "/api/internal/network/deliver";

/** Opaque server-selected route identity carried INSIDE the existing signed JSON body.
 * No URL, credential or client-supplied clock grants authority. Receivers separately
 * resolve this tuple against their expected audience, realm and retained route policy.
 */
export interface NetworkRouteAuthorityV1 {
  readonly version: 1;
  readonly routeId: string;
  readonly generation: string;
  readonly audience: string;
  readonly realmId: string;
}

/** Structural validation only; this does not verify a signature or grant admission. */
export function parseNetworkRouteAuthorityV1(
  value: unknown,
): NetworkRouteAuthorityV1 | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const record = value as Record<string, unknown>;
  const keys = ["version", "routeId", "generation", "audience", "realmId"];
  if (
    Object.keys(record).length !== keys.length ||
    Object.keys(record).some((key) => !keys.includes(key)) ||
    record.version !== 1
  )
    return undefined;
  const boundedId = (input: unknown, limit: number): input is string =>
    typeof input === "string" &&
    input.length <= limit &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(input);
  if (
    !boundedId(record.routeId, 64) ||
    !boundedId(record.generation, 64) ||
    !boundedId(record.audience, 128) ||
    !boundedId(record.realmId, 64)
  )
    return undefined;
  return Object.freeze({
    version: 1,
    routeId: record.routeId,
    generation: record.generation,
    audience: record.audience,
    realmId: record.realmId,
  });
}

export interface TurnRequest {
  /** Optional for legacy production; mandatory and server-verified in isolated realms. */
  networkAuthority?: NetworkRouteAuthorityV1;
  /** The provider message id (Blooio msg_… / Twilio SM…). Idempotency key: a replay returns the stored result and runs nothing. */
  messageId: string;
  channel: "blooio" | "twilio";
  /** Sender, E.164. */
  from: string;
  /** The line it arrived on, E.164 (routes per-app lines). */
  to: string | null;
  text: string;
  transport: NetworkTransport;
  /** ms since epoch, from the provider. */
  receivedAt: number;
  /** Forced app (a per-app line or webhook path); normally absent and the service routes. */
  app?: NetworkAppId;
}

export interface ApprovedRelayPhoto {
  version: 1;
  app: NetworkAppId;
  itemId: string;
  threadId: string;
  senderMemberId: string;
  recipientMemberId: string;
  photoId: string;
  sha256: string;
  bytes: number;
  contentType: "image/jpeg" | "image/png" | "image/webp";
  consentId: string;
  consentedAt: number;
  reviewId: string;
  reviewedAt: number;
  policyVersion: string;
  expiresAt: number;
}

export interface DeliverRequest {
  /** Server-approved voluntary relay only. No arbitrary media URL is accepted. */
  approvedPhotos?: ApprovedRelayPhoto[];
  /** Mandatory for isolated reply delivery; must match a durably admitted turn. */
  networkParentTurn?: Pick<TurnRequest, "channel" | "messageId">;
  /** Optional for legacy production; mandatory and server-verified in isolated realms. */
  networkAuthority?: NetworkRouteAuthorityV1;
  /** Idempotency key (also x-ntwrk-svc-id). The gateway sends each key at most once. */
  id: string;
  to: string;
  /** Sending line, E.164; absent = the shared line. */
  from?: string | null;
  text: string;
  /** Default "blooio" (the shared line); "twilio" for SMS fallback. */
  channel?: "blooio" | "twilio";
  app: NetworkAppId;
  memberId: string | null;
  /** reply: answer to an inbound; proactive: an intro, reminder or check-in (quiet hours and caps already applied by the service); relay: another member's message, `rendered` only. */
  kind: "reply" | "proactive" | "relay";
}

export interface CalendarInterval { start: number; end: number }
export const calendarSchedulingPurpose = "network-scheduling-free-busy-v1";
export const calendarSource = "google_calendar";
export const calendarPreloadPath = "/api/internal/network/calendar-scheduling";
export const calendarAuthorityLifetimeMs = 30_000;

/** Encode before signing. Consent, calendar and profile proofs also have nested app fields. */
export function cloudJson(payload: object): string {
  return JSON.stringify(payload, (key, value) => key === "app" && isAppId(value) ? publicAppId(value) : value);
}

/** Verify and hash the original bytes. Leave unknown app values for the endpoint validator to reject. */
export function parseCloudJson(raw: string): unknown {
  return JSON.parse(raw, (key, value) => key === "app" ? toAppId(value) ?? value : value);
}
