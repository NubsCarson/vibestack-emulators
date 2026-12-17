import { parseNetworkRouteAuthorityV1, type NetworkRouteAuthorityV1 } from "./cloud.ts";

export const PROFILE_REVIEW_OWNER_PATH = "/api/internal/network/profile-review-owner";
export interface ProfileReviewOwnerRequest {
  version: 1;
  channel: "blooio" | "twilio";
  messageId: string;
  app: "ntwrk" | "slop" | "friends" | "peon";
  memberId: string;
  batchId: string;
  action: "preview" | "decide" | "delete" | "collect";
  commandSha256: string;
  networkAuthority: NetworkRouteAuthorityV1;
  requestNonce: string;
}
const requestKeys = ["version", "channel", "messageId", "app", "memberId", "batchId", "action", "commandSha256", "networkAuthority", "requestNonce"] as const;
const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const digest = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
function requestFields(v: Record<string, unknown>): boolean {
  return v.version === 1 && ["blooio", "twilio"].includes(String(v.channel))
    && typeof v.messageId === "string" && /^[A-Za-z0-9_:.\-]{1,200}$/.test(v.messageId)
    && ["ntwrk", "slop", "friends", "peon"].includes(String(v.app))
    && typeof v.memberId === "string" && /^[A-Za-z0-9_:\-]{1,128}$/.test(v.memberId)
    && uuid(v.batchId) && ["preview", "decide", "delete", "collect"].includes(String(v.action))
    && digest(v.commandSha256) && !!parseNetworkRouteAuthorityV1(v.networkAuthority) && uuid(v.requestNonce);
}
export function parseProfileReviewOwnerRequest(value: unknown): ProfileReviewOwnerRequest | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  return Object.keys(v).length === requestKeys.length && Object.keys(v).every(k => (requestKeys as readonly string[]).includes(k)) && requestFields(v)
    ? value as ProfileReviewOwnerRequest : undefined;
}
