import { randomBytes, type Hash } from "node:crypto";
import { Schema as S } from "effect";
import { socialExamples } from "./social-fixtures.ts";
import { numberId } from "./social-ids.ts";
import { reelEmulator, reelState } from "./social-reel-emulator.ts";
import { xVideoEmulator, xVideoState } from "./social-xvideo-emulator.ts";
import type { SocialChannel } from "./social-fixtures.ts";

const sequence = S.Int.check(S.isBetween({ minimum: 0, maximum: 99_999_999_999 }));
const channel = S.Literals(["x", "instagram", "facebook", "tiktok", "youtube", "bluesky", "mastodon"]);
const label = S.NonEmptyString.check(S.isMaxLength(128));
const upload = S.Struct({
  channel: S.Literals(["youtube", "tiktok"]), id: label, receipt: label, received: S.Boolean,
  size: S.Int.check(S.isBetween({ minimum: 0, maximum: 16_777_216 })),
  privacy: S.optionalKey(S.Literals(["private", "public", "unlisted"])),
  privacyLevel: S.optionalKey(S.Literals(["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"])),
});
const snapshot = S.Struct({
  version: S.Literal(1), sequence, posts: S.Array(S.Tuple([label, channel])),
  containers: S.Array(numberId), reels: reelState, uploads: S.Array(upload), xVideos: S.optionalKey(xVideoState),
});
type Upload = { -readonly [K in keyof typeof upload.Type]: typeof upload.Type[K] } & {
  key: string; offset?: number; digest?: Hash; chunk?: number; title?: string; description?: string;
};
export type State = {
  posts: Map<string, SocialChannel>;
  containers: Set<string>;
  reels: ReturnType<typeof reelEmulator>;
  xVideos: ReturnType<typeof xVideoEmulator>;
  uploads: Map<string, Upload>;
  sequence: number;
};

export function socialSnapshot(state: State): typeof snapshot.Type {
  return {
    version: 1, sequence: state.sequence, posts: [...state.posts], containers: [...state.containers],
    reels: state.reels.snapshot(), xVideos: state.xVideos.snapshot(),
    uploads: [...state.uploads.values()].map(({ id, channel, received, size, privacy, privacyLevel, receipt }) => ({
      id, channel, received, size, receipt, ...(privacy ? { privacy } : {}), ...(privacyLevel ? { privacyLevel } : {}),
    })),
  };
}

export function nextSocialId(state: State) {
  if (state.sequence >= 99_999_999_999) throw new Error("Rehearsal sequence exhausted");
  return String(++state.sequence);
}

function restore(data: typeof snapshot.Type): State {
  const posts = new Map(data.posts);
  const used = new Set<string>();
  const uploads = new Map<string, Upload>();
  const invalid = new Error("Inconsistent social receipt");
  const claim = (serial: string) => {
    if (!/^[1-9]\d{0,10}$/.test(serial) || Number(serial) > data.sequence || used.has(serial)) throw invalid;
    used.add(serial);
  };
  if (posts.size !== data.posts.length) throw invalid;
  const creator = new Map<string, SocialChannel>();
  for (const video of data.uploads) {
    const serial = video.channel === "youtube" ? video.id.replace(/^y+/, "") : video.id.slice(13);
    claim(serial);
    if (video.channel === "youtube") {
      if (!video.privacy || video.privacyLevel || video.id !== serial.padStart(11, "y") || video.receipt !== "upload:" + video.id) throw invalid;
    } else if (video.privacy || (video.privacyLevel && !video.receipt.startsWith("direct:")) || video.id !== "7400000000000" + serial ||
      !new RegExp("^(?:inbox:v_inbox|direct:v_pub)_(?:file|url)~v2\\." + serial + "$").test(video.receipt)) {
      throw invalid;
    }
    if (video.received) creator.set(video.id, video.channel);
    const key = randomBytes(16).toString("hex");
    uploads.set(key, { ...video, key });
  }
  for (const [id, service] of posts) {
    if (service === "youtube" || service === "tiktok") {
      if (creator.get(id) !== service) throw invalid;
    } else if (service === "facebook") {
      const prefix = socialExamples.facebook.accountId + "_";
      if (!id.startsWith(prefix)) throw invalid;
      claim(id.slice(prefix.length));
    } else if (service === "bluesky") {
      const prefix = "at://" + socialExamples.bluesky.accountId + "/app.bsky.feed.post/";
      const key = id.slice(prefix.length);
      if (!id.startsWith(prefix) || key.length !== 13 || !/^3*[a-j]+$/.test(key)) throw invalid;
      claim(Array.from(key.replace(/^3+/, ""), ch => "abcdefghij".indexOf(ch)).join(""));
    } else claim(id);
  }
  for (const id of data.containers) claim(id);
  for (const reel of data.reels.jobs) {
    claim(reel.id);
    if (reel.mediaId && (posts.get(reel.mediaId) !== "instagram" || Number(reel.mediaId) <= Number(reel.id))) throw invalid;
  }
  for (const video of data.xVideos?.jobs ?? []) {
    claim(video.id);
    if (video.postId && (posts.get(video.postId) !== "x" || Number(video.postId) <= Number(video.id))) throw invalid;
  }
  return {
    posts, containers: new Set(data.containers), uploads, sequence: data.sequence,
    reels: reelEmulator(socialExamples.instagram.accountId, data.reels.mode, data.reels),
    xVideos: xVideoEmulator(socialExamples.x.accountId, socialExamples.x.text, "success", data.xVideos),
  };
}

export function socialState(first: number, seed: unknown, scenario: unknown, xScenario: unknown = "success"): State {
  try {
    if (seed !== undefined) return restore(S.decodeUnknownSync(snapshot, { onExcessProperty: "error" })(seed));
    return {
      posts: new Map(), containers: new Set(), uploads: new Map(), sequence: S.decodeUnknownSync(sequence)(first),
      reels: reelEmulator(socialExamples.instagram.accountId, scenario),
      xVideos: xVideoEmulator(socialExamples.x.accountId, socialExamples.x.text, xScenario),
    };
  } catch {
    throw new Error("Invalid social rehearsal state or scenario.");
  }
}
