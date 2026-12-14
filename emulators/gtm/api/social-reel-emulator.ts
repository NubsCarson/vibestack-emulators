import { Schema as S } from "effect";
import { numberId } from "./social-ids.ts";
import { sha256 as captionDigest } from "./shared.ts";

const scenario = S.Literals([
  "success", "pending", "ready-later", "identity-limited", "identity-changed", "publish-limited", "rejected", "expired", "unknown", "conflict", "published",
  "ambiguous", "unlinked", "same-id", "wrong-caption", "wrong-account", "wrong-media", "wrong-surface", "wrong-type",
  "unexpected-feed", "stale", "delayed", "partial", "status-auth", "read-auth", "status-offline",
]);
const submission = S.Struct({
  media_type: S.Literal("REELS"), share_to_feed: S.Literal(false),
  caption: S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(2200)),
  video_url: S.String.check(S.isPattern(/^https:\/\/media\.example\.com\/(?:[\w-]+\/)*[a-f0-9]{64}\.mp4$/)),
});
const count = S.Int.check(S.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));
const digest = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const jobRecord = S.Struct({
  id: numberId, captionDigest: digest, videoDigest: digest, mediaId: S.optionalKey(numberId),
  timestamp: S.String.check(S.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)),
  status: S.Literals(["FINISHED", "IN_PROGRESS", "ERROR", "EXPIRED", "PUBLISHED", "UNKNOWN"]),
  statusReads: count, lookups: count,
});
type Container = { -readonly [K in keyof typeof jobRecord.Type]: typeof jobRecord.Type[K] };
export const reelState = S.Struct({ mode: scenario, jobs: S.Array(jobRecord) });

export function reelEmulator(owner: string, input: unknown, seed?: typeof reelState.Type) {
  const mode = S.decodeUnknownSync(scenario)(seed?.mode ?? input);
  const jobs = new Map<string, Container>();
  const media = new Map<string, Container>();
  const requests = new Map<string, typeof submission.Type>();
  const initial = new Map<string, Container["status"]>([
    ["pending", "IN_PROGRESS"], ["ready-later", "IN_PROGRESS"], ["rejected", "ERROR"], ["expired", "EXPIRED"],
    ["published", "PUBLISHED"], ["unknown", "UNKNOWN"],
    ["identity-limited", "IN_PROGRESS"], ["identity-changed", "IN_PROGRESS"], ["publish-limited", "IN_PROGRESS"],
  ]);
  const readyLater = ["ready-later","identity-limited","identity-changed","publish-limited"].includes(mode);
  for (const job of seed?.jobs ?? []) {
    const status = readyLater && job.statusReads > 1 ? "FINISHED" : initial.get(mode) ?? "FINISHED";
    if (new Date(job.timestamp).toISOString() !== job.timestamp || jobs.has(job.id)
      || job.status !== (job.mediaId ? "PUBLISHED" : status)
      || (job.mediaId ? status !== "FINISHED" || !job.statusReads || media.has(job.mediaId) : job.lookups > 0)) {
      throw new Error("Inconsistent Reel snapshot");
    }
    const restored = { ...job };
    jobs.set(job.id, restored);
    if (job.mediaId) media.set(job.mediaId, restored);
  }
  return {
    create(id: string, value: unknown) {
      const request = S.decodeUnknownSync(submission, { onExcessProperty: "error" })(value);
      requests.set(id, request);
      jobs.set(id, { id, captionDigest: captionDigest(request.caption), videoDigest: request.video_url.slice(-68, -4),
        timestamp: new Date().toISOString(), status: initial.get(mode) ?? "FINISHED",
        statusReads: 0, lookups: 0 });
      return { id };
    },
    has(id: string) { return jobs.has(id); },
    status(id: string) {
      const job = jobs.get(id);
      if (!job) throw new Error("Unknown Reel container");
      if (readyLater && job.statusReads && !job.mediaId) job.status = "FINISHED";
      job.statusReads++;
      return { id: mode === "conflict" ? id + "1" : id, status_code: job.status,
        ...(job.mediaId && mode !== "unlinked" ? {rehearsal_media_id:job.mediaId} : {}) };
    },
    publish(container: string, id: string) {
      const job = jobs.get(container);
      if (!job?.statusReads || job.status !== "FINISHED" || job.mediaId) throw new Error("Reel unavailable or already published");
      job.mediaId = id;
      job.status = "PUBLISHED";
      media.set(id, job);
      if (mode === "ambiguous" || mode === "unlinked") return { id, media_id: id + "1" };
      if (mode === "partial") return { id, config_issue: "CAPTION_NOT_ATTACHED" };
      return { id: mode === "same-id" ? container : id };
    },
    lookup(id: string) {
      const job = media.get(id);
      if (!job) throw new Error("Unknown Reel");
      job.lookups++;
      if (mode === "delayed" && job.lookups === 1) return {};
      const request = requests.get(job.id);
      const caption = mode === "partial" ? {} : mode === "wrong-caption" ? { caption: "Different caption" }
        : request ? { caption: request.caption } : { rehearsal_caption_sha256: job.captionDigest };
      return {
        id: mode === "wrong-media" ? id + "1" : id, owner: { id: mode === "wrong-account" ? owner + "1" : owner },
        ...caption,
        timestamp: mode === "stale" ? "2000-01-01T00:00:00+0000" : job.timestamp,
        media_type: mode === "wrong-type" ? "IMAGE" : "VIDEO", media_product_type: mode === "wrong-surface" ? "STORY" : "REELS",
        is_shared_to_feed: mode === "unexpected-feed",
      };
    },
    retryIdentity() {
      if (!jobs.size) return;
      if (mode === "identity-limited") return "limited";
      if (mode === "identity-changed") return "changed";
    },
    publishLimited() { return mode === "publish-limited"; },
    interruptStatus(id:string) {
      const item = jobs.get(id);
      return item?.statusReads === 1 ? (mode === "status-auth" ? 403 : mode === "status-offline" ? 503 : 0) : 0;
    },
    interruptRead(id:string) { return mode === "read-auth" && media.get(id)?.lookups === 1; },
    history() { return structuredClone([...jobs.values()].map(job => ({ ...job, request: requests.get(job.id) }))); },
    snapshot() { return structuredClone({ mode, jobs: [...jobs.values()] }); },
  };
}
