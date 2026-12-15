import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { ApiError, fingerprint, parse, sha256 } from "./shared.ts";
import { Schema as S } from "effect";
import { socialExamples } from "./social-fixtures.ts";
import { nextSocialId, socialSnapshot, socialState, type State as StoredState } from "./social-snapshot.ts";
import type { SocialChannel } from "./social-fixtures.ts";
import { xApi, xUnauthorized, type RetainXText, type XHooks } from "./x-api.ts";

const digest = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const uploadProof = S.Struct({
  id:S.NonEmptyString.check(S.isMaxLength(128)), requestHash:S.optionalKey(digest), assetHash:S.optionalKey(digest),
  snippetHash:S.optionalKey(digest),
  selfDeclaredMadeForKids:S.optionalKey(S.Boolean), containsSyntheticMedia:S.optionalKey(S.Boolean),
  publishedAt:S.optionalKey(S.Int.check(S.isBetween({minimum:1,maximum:8_640_000_000_000_000}))),
});
const uploadScenario = S.Literals(["pending","processed-pending","uploaded-published","processed-published",
  "wrong-title","wrong-description","wrong-audience","wrong-synthetic","missing-title","missing-description","missing-audience","missing-synthetic",
  "wrong-owner","wrong-video","wrong-visibility","wrong-request","wrong-bytes","stale","missing-time","future-time","changed-time","later-ambiguous","read-auth","ambiguous","missing-address"]);
type Proof = typeof uploadProof.Type;
type State = StoredState & {
  x:ReturnType<typeof xApi>; measured:Set<string>; downloaded:Set<string>; proofs:Map<string,Proof>; scenario:typeof uploadScenario.Type;
};
type Upload = StoredState["uploads"] extends Map<string, infer T> ? T : never;

function restore(sequence:number, seed:unknown, reels:unknown, x:unknown, scenario:unknown, retainXText?:RetainXText):State {
  let snapshot = seed;
  const proofs = new Map<string,Proof>();
  if (seed && typeof seed === "object" && "uploadProofs" in seed) {
    const {uploadProofs,...rest} = seed;
    snapshot = rest;
    for (const proof of parse(S.Array(uploadProof),uploadProofs)) {
      if (proofs.has(proof.id)) throw new Error("Invalid social rehearsal state");
      proofs.set(proof.id,proof);
    }
  }
  const state = socialState(sequence,snapshot,reels,x);
  if (proofs.size !== state.uploads.size) throw new Error("Invalid social rehearsal state");
  for (const upload of state.uploads.values()) {
    const proof = proofs.get(upload.id);
    if (!proof || (upload.channel === "youtube") !== !!proof.requestHash || upload.received !== !!proof.assetHash ||
      (upload.channel !== "youtube" && (proof.snippetHash || proof.selfDeclaredMadeForKids !== undefined || proof.containsSyntheticMedia !== undefined)) ||
      state.posts.has(upload.id) !== !!proof.publishedAt) throw new Error("Invalid social rehearsal state");
  }
  const api = xApi({impression_count:counts.views,like_count:counts.likes,reply_count:counts.comments,retweet_count:counts.shares,
    quote_count:0,bookmark_count:0},undefined,retainXText);
  const jobs = state.xVideos.history();
  for (const [id,channel] of state.posts) if (channel === "x") {
    const job = jobs.find(item => item.postId === id);
    api.adopt(id,job ? "13_"+job.id : undefined);
  }
  return {...state,proofs,x:api,measured:new Set<string>(),downloaded:new Set<string>(),scenario:parse(uploadScenario,scenario)};
}

function publishUpload(state:State, id:string, channel:SocialChannel) {
  const proof = state.proofs.get(id);
  requireRequest(proof?.assetHash && !proof.publishedAt && !state.posts.has(id));
  state.posts.set(id,channel);
  state.proofs.set(id,{...proof,publishedAt:Date.now()});
}

function json(res: ServerResponse, data: object, code = 200, headers: Record<string,string> = {}) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(data));
}

function unauthorized(res: ServerResponse, path: string) {
  if (path.startsWith("/2/")) return json(res, xUnauthorized, 401);
  if (path.startsWith("/v2/")) return json(res, { error: { code: "access_token_invalid",
    message: "The access token is invalid or not found in the request.", log_id: "local" } }, 401);
  if (/^\/(?:upload\/)?youtube\//.test(path)) return json(res, { error: { code: 401, status: "UNAUTHENTICATED",
    message: "Request is missing required authentication credential. Expected OAuth 2 access token, login cookie or other valid authentication credential.",
    errors: [{ message: "Login Required.", domain: "global", reason: "required", location: "Authorization", locationType: "header" }] } }, 401);
  json(res, {}, 401);
}

function requireRequest(value: unknown): asserts value {
  if (!value) throw new Error("Bad rehearsal request");
}

async function read(req: IncomingMessage) {
  const append = req.method === "POST" && req.headers.authorization === "Bearer rehearsal-x" &&
    /^\/2\/media\/upload\/[1-9]\d{0,18}\/append$/.test(req.url ?? "");
  const media = req.method === "POST" && /^\/upload\/youtube\/v3\/videos\?(?:.*&)?uploadType=(?:multipart|media)(?:&|$)/.test(req.url ?? "");
  const max = req.method === "PUT" ? 16777216 : append ? 1_400_000 : media ? 16_842_752 : 65536;
  const declared = req.headers["content-length"];
  const length = declared === undefined ? max : Number(declared);
  requireRequest(Number.isSafeInteger(length) && length >= 0 && length <= max);
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    requireRequest(Buffer.isBuffer(part));
    size += part.length;
    requireRequest(size <= length);
    parts.push(part);
  }
  requireRequest(declared === undefined || length === size);
  return Buffer.concat(parts);
}

const words = S.NonEmptyString;
const form = S.Struct({ status: words, visibility: S.Literal("public") });
const bluesky = S.Struct({
  repo: words, collection: S.Literal("app.bsky.feed.post"),
  record: S.Struct({ $type: S.Literal("app.bsky.feed.post"), text: words, createdAt: words }),
});
const text = S.optionalKey(S.String);
const flag = S.optionalKey(S.Boolean);
const whole = S.optionalKey(S.Number);
const init = S.Struct({
  source_info: S.Struct({ source: S.Literals(["FILE_UPLOAD", "PULL_FROM_URL"]), video_size: whole, chunk_size: whole,
    total_chunk_count: whole, video_url: text }),
  post_info: S.optionalKey(S.Struct({ privacy_level: text, title: text, disable_duet: flag, disable_stitch: flag, disable_comment: flag,
    video_cover_timestamp_ms: whole, brand_content_toggle: flag, brand_organic_toggle: flag, is_aigc: flag })),
});
const youtube = S.Struct({
  snippet: S.optionalKey(S.Struct({ title: text, description: text, tags: S.optionalKey(S.Array(S.String)), categoryId: text,
    defaultLanguage: text, defaultAudioLanguage: text })),
  status: S.optionalKey(S.Struct({ privacyStatus: S.optionalKey(S.Literals(["private", "unlisted", "public"])),
    selfDeclaredMadeForKids: flag, containsSyntheticMedia: flag, embeddable: flag, publicStatsViewable: flag,
    license: S.optionalKey(S.Literals(["youtube", "creativeCommon"])), publishAt: text })),
});
const videoParts = ["brandPartner", "contentDetails", "id", "liveStreamingDetails", "localizations", "paidProductPlacementDetails",
  "player", "recordingDetails", "snippet", "statistics", "status"];
const privacyOptions = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"] as const;
const megabyte = 1_048_576;
const error = { code: "ok", message: "", log_id: "local" };
const google = (code: number, reason: string, message: string, domain = "youtube.video") =>
  new ApiError(code, { error: { code, message, errors: [{ message, domain, reason }] } });
const refuse = (status: number, code: string, message: string) => new ApiError(status, { error: { code, message, log_id: "local" } });
const counts = { views: 83, likes: 7, comments: 0, shares: 2 };

function identity(res: ServerResponse, channel: SocialChannel, route: string) {
  const id = socialExamples[channel].accountId;
  switch (channel) {
    case "instagram": if (route === "/v27.0/me?fields=instagram_business_account") return json(res, { instagram_business_account: { id } }); break;
    case "facebook": if (route === "/v27.0/me?fields=id") return json(res, { id }); break;
    case "mastodon": if (route === "/api/v1/accounts/verify_credentials") return json(res, { id }); break;
    case "bluesky": if (route === "/xrpc/com.atproto.server.getSession") return json(res, { did: id, handle: "operator.example.com" }); break;
    case "youtube": if (route === "/youtube/v3/channels?part=id&mine=true") return json(res, { items: [{ id }] }); break;
    case "tiktok": if (route === "/v2/user/info/?fields=open_id") return json(res, { data: { user: { open_id: id } }, error }); break;
  }
}

function query(state: State, channel: SocialChannel, url: URL, res: ServerResponse) {
  const { pathname: path, searchParams: query } = url;
  const owner = socialExamples[channel].accountId;
  const fields = query.get("fields");
  const last = path.split("/").at(-1) ?? "";
  const { views, likes, comments, shares } = counts;
  if (channel === "instagram" && path === "/v27.0/" + last && fields === "status_code" && state.reels.has(last)) {
    const status = state.reels.status(last);
    const code = state.reels.interruptStatus(last);
    return code ? json(res,{},code) : json(res,status);
  }
  if (channel === "instagram" && state.containers.has(last) && path === "/v27.0/" + last && fields === "status_code") {
    return json(res, { id: last, status_code: "FINISHED" });
  }
  if (channel === "youtube" && path === "/youtube/v3/videos" && query.get("part") === "snippet,status,statistics") {
    const id = query.get("id");
    const upload = [...state.uploads.values()].find(entry => entry.id === id && entry.received && entry.channel === channel);
    requireRequest(upload);
    const proof = state.proofs.get(upload.id);
    requireRequest(proof?.assetHash);
    const {scenario} = state;
    if (scenario === "read-auth") return json(res,{},401);
    const published = state.posts.get(upload.id) === channel;
    const privacy = published && upload.privacy !== "unlisted" ? "public" : upload.privacy;
    const at = scenario === "stale" ? 1 : proof.publishedAt;
    const restored = upload.title === undefined && upload.description === undefined;
    const audience = proof.selfDeclaredMadeForKids;
    const synthetic = proof.containsSyntheticMedia;
    return json(res, { items: [{
      id:scenario === "wrong-video" ? "wrong_00001" : id,
      snippet: { channelId:scenario === "wrong-owner" ? "UC"+"x".repeat(22) : owner,
        title:scenario === "missing-title" ? undefined : scenario === "wrong-title" ? upload.title+"!" : upload.title,
        description:scenario === "missing-description" ? undefined : scenario === "wrong-description" ? upload.description+"!" : upload.description,
        ...(at ? {publishedAt:new Date(at).toISOString()} : {}) },
      ...(restored ? { rehearsal_redacted_snippet_sha256: proof.snippetHash } : {}),
      rehearsal_request_sha256:scenario === "wrong-request" ? "0".repeat(64) : proof.requestHash,
      rehearsal_video_sha256:scenario === "wrong-bytes" ? "0".repeat(64) : proof.assetHash,
      status: { privacyStatus:scenario === "wrong-visibility" ? (privacy === "public" ? "unlisted" : "public") : privacy,
        selfDeclaredMadeForKids:scenario === "missing-audience" ? undefined : scenario === "wrong-audience" ? !audience : audience,
        containsSyntheticMedia:scenario === "missing-synthetic" ? undefined : scenario === "wrong-synthetic" ? !synthetic : synthetic,
        uploadStatus:published ? "processed" : "uploaded" },
      statistics: { viewCount: String(views), likeCount: String(likes), commentCount: String(comments) },
    }] });
  }
  const id = channel === "bluesky" ? query.get("uris") : last === "insights" ? path.split("/").at(-2) : last;
  requireRequest(id && state.posts.get(id) === channel);
  if (channel === "facebook" && path === "/v27.0/" + id && fields === "id,reactions.type(LIKE).limit(0).summary(total_count),comments.limit(0).summary(true),shares") {
    return json(res, { id, reactions: { summary: { total_count: likes } }, comments: { summary: { total_count: comments } }, shares: { count: shares } });
  }
  if (channel === "instagram") {
    if (path === "/v27.0/" + id && fields === "id,owner,media_type,media_product_type,is_shared_to_feed,caption,timestamp") {
      const item = state.reels.lookup(id);
      return state.reels.interruptRead(id) ? json(res,{},401) : json(res,item);
    }
    if (path === "/v27.0/" + id && fields === "id,owner") return json(res, { id, owner: { id: owner } });
    if (path === "/v27.0/" + id + "/insights" && query.get("metric") === "views,likes,comments,shares") {
      return json(res, { data: Object.entries(counts).map(([name, value]) => ({ name, period: "lifetime", values: [{ value }] })) });
    }
  }
  if (channel === "mastodon" && path === "/api/v1/statuses/" + id) {
    return json(res, { id, account: { id: owner }, favourites_count: likes, replies_count: comments, reblogs_count: shares });
  }
  if (channel === "bluesky" && path === "/xrpc/app.bsky.feed.getPosts") {
    return json(res, { posts: [{ uri: id, author: { did: owner }, likeCount: likes, replyCount: comments, repostCount: shares }] });
  }
  json(res, {}, 404);
}

function createPost(state: State, channel: SocialChannel, path: string, input: unknown, res: ServerResponse) {
  const owner = socialExamples[channel].accountId;
  const id = nextSocialId(state);
  if (channel === "facebook" && path === "/v27.0/" + owner + "/feed") {
    S.decodeUnknownSync(S.Struct({ message: words, published: S.Literal(true) }))(input);
    const postId = owner + "_" + id;
    state.posts.set(postId, channel);
    return json(res, { id: postId });
  }
  if (channel === "instagram") {
    if (path === "/v27.0/" + owner + "/media") {
      if (input && typeof input === "object" && "media_type" in input) return json(res, state.reels.create(id, input));
      S.decodeUnknownSync(S.Struct({ image_url: words, caption: words }), { onExcessProperty: "error" })(input);
      state.containers.add(id);
      return json(res, { id });
    }
    if (path === "/v27.0/" + owner + "/media_publish") {
      const { creation_id } = S.decodeUnknownSync(S.Struct({ creation_id: words }), { onExcessProperty: "error" })(input);
      if (state.reels.has(creation_id)) {
        if (state.reels.publishLimited()) return json(res,{},429);
        const receipt = state.reels.publish(creation_id, id);
        state.posts.set(id, channel);
        return json(res, receipt);
      }
      requireRequest(state.containers.delete(creation_id));
      state.posts.set(id, channel);
      return json(res, { id });
    }
  }
  if (channel === "mastodon" && path === "/api/v1/statuses") {
    S.decodeUnknownSync(form)(input);
    state.posts.set(id, channel);
    return json(res, { id, account: { id: owner }, visibility: "public" });
  }
  if (channel === "bluesky" && path === "/xrpc/com.atproto.repo.createRecord") {
    const post = S.decodeUnknownSync(bluesky)(input);
    requireRequest(post.repo === owner && Number.isFinite(Date.parse(post.record.createdAt)));
    const key = Array.from(id, ch => "abcdefghij"[Number(ch)]).join("").padStart(13, "3");
    const uri = "at://" + owner + "/app.bsky.feed.post/" + key;
    state.posts.set(uri, channel);
    return json(res, { uri, cid: "bafy" + key.repeat(4) });
  }
  json(res, {}, 404);
}

function tiktokStatus(state: State, input: unknown, res: ServerResponse) {
  const publish_id = input && typeof input === "object" && "publish_id" in input ? input.publish_id : undefined;
  if (typeof publish_id !== "string" || !publish_id) throw refuse(400, "invalid_param", "publish_id is required.");
  const upload = [...state.uploads.values()].find(entry => entry.channel === "tiktok" && entry.receipt.endsWith(":" + publish_id));
  if (!upload) throw refuse(400, "invalid_publish_id", "publish_id does not exist.");
  const published = state.posts.get(upload.id) === "tiktok";
  const file = publish_id.includes("_file~");
  const inbox = upload.receipt.startsWith("inbox:");
  const downloading = !file && !published && !state.downloaded.has(upload.id);
  const status = downloading ? "PROCESSING_DOWNLOAD" : published ? "PUBLISH_COMPLETE" : !upload.received ? "PROCESSING_UPLOAD" :
    inbox ? "SEND_TO_USER_INBOX" : "PROCESSING_UPLOAD";
  state.downloaded.add(upload.id);
  if (downloading && !inbox) publishUpload(state, upload.id, "tiktok");
  const ambiguous = state.scenario === "ambiguous" || (state.scenario === "later-ambiguous" && state.measured.has(upload.id));
  const ids = ambiguous ? [upload.id,"7400000000000100002"] : [upload.id];
  const open = inbox || upload.privacyLevel === "PUBLIC_TO_EVERYONE";
  return json(res, { data: { publish_id, status, publicaly_available_post_id: published && open ? ids : [],
    ...(file ? { uploaded_bytes: upload.received ? upload.size : upload.offset ?? 0 } : downloading ? { downloaded_bytes: 0 } : {}) }, error });
}

function tiktokInit(state: State, url: URL, input: unknown, direct: boolean, res: ServerResponse) {
  let request: typeof init.Type;
  try {
    request = S.decodeUnknownSync(init)(input);
  } catch {
    throw refuse(400, "invalid_param", "The request body is invalid.");
  }
  const { source_info: source, post_info: post } = request;
  const privacyLevel = privacyOptions.find(option => option === post?.privacy_level);
  if (direct && !privacyLevel) {
    throw refuse(403, "privacy_level_option_mismatch", "privacy_level is not one of the privacy_level_options returned by creator_info.");
  }
  if (direct && Array.from(post?.title ?? "").length > 2200) throw refuse(400, "invalid_param", "title exceeds 2200 characters.");
  const file = source.source === "FILE_UPLOAD";
  const size = source.video_size ?? 0;
  const chunk = source.chunk_size ?? size;
  const count = source.total_chunk_count ?? (chunk ? Math.floor(size / chunk) : 0);
  let location = "";
  if (file) {
    const single = size < 5 * megabyte;
    const fits = [size, chunk, count].every(Number.isSafeInteger) && size >= 24 && size <= 16_777_216 && (single
      ? chunk === size && count === 1
      : chunk >= 5 * megabyte && chunk <= 64 * megabyte && count === Math.floor(size / chunk) && count <= 1000 &&
        size - chunk * (count - 1) <= 128 * megabyte);
    if (!fits) throw refuse(400, "invalid_param", "video_size, chunk_size and total_chunk_count do not describe a valid upload.");
  } else {
    const target = URL.parse(source.video_url ?? "");
    if (!target || !/^https?:$/.test(target.protocol)) throw refuse(400, "invalid_param", "video_url is not a valid URL.");
    if (target.protocol !== "https:" || /^[\d.]+$|^\[/.test(target.hostname) || target.hostname === "localhost") {
      throw refuse(403, "url_ownership_unverified", "Verify ownership of the video_url domain or URL prefix before pulling from it.");
    }
    location = target.href;
  }
  const session = nextSocialId(state);
  const key = randomBytes(16).toString("hex");
  const publish_id = (direct ? "v_pub_" : "v_inbox_") + (file ? "file" : "url") + "~v2." + session;
  const id = "7400000000000" + session;
  state.uploads.set(session, { channel: "tiktok", id, receipt: (direct ? "direct:" : "inbox:") + publish_id, key, size: file ? size : 0,
    received: !file, offset: 0, chunk, ...(direct ? { privacyLevel } : {}) });
  state.proofs.set(id, file ? { id } : { id, assetHash: sha256(location) });
  if (!file || state.scenario === "missing-address") return json(res, { data: { publish_id }, error });
  const upload_url = url.origin + "/video/?upload_id=" + session + "&upload_token=" + key;
  return json(res, { data: { publish_id, upload_url }, error });
}

function tiktok(state: State, url: URL, input: unknown, res: ServerResponse) {
  if (url.pathname === "/v2/post/publish/status/fetch/") return tiktokStatus(state, input, res);
  if (url.pathname === "/v2/post/publish/creator_info/query/") return json(res, { data: {
    creator_avatar_url: "https://media.example.com/avatars/rehearsal-creator.png", creator_username: "rehearsal_creator",
    creator_nickname: "Field Notes Rehearsal", privacy_level_options: privacyOptions, comment_disabled: false, duet_disabled: false,
    stitch_disabled: false, max_video_post_duration_sec: 600,
  }, error });
  if (url.pathname === "/v2/video/query/") {
    const fields = url.searchParams.getAll("fields");
    const counters = "id,view_count,like_count,comment_count,share_count";
    const withTime = fields[0] === counters + ",create_time";
    requireRequest(fields.length === 1 && (fields[0] === counters || withTime));
    const { filters } = S.decodeUnknownSync(S.Struct({ filters: S.Struct({ video_ids: S.Array(words) }) }))(input);
    const [id] = filters.video_ids;
    requireRequest(filters.video_ids.length === 1 && state.posts.get(id) === "tiktok");
    const { views, likes, comments, shares } = counts;
    const proof = state.proofs.get(id);
    const upload = [...state.uploads.values()].find(entry => entry.id === id && entry.channel === "tiktok");
    requireRequest(upload && proof?.publishedAt && proof.assetHash);
    const timestamp = state.scenario === "stale" ? 1 : state.scenario === "future-time" ? Date.now() + 120_000 :
      state.scenario === "changed-time" && state.measured.has(id) ? proof.publishedAt + 1_000 : proof.publishedAt;
    state.measured.add(id);
    return json(res, { data: { videos: [{ id, view_count: views, like_count: likes, comment_count: comments, share_count: shares,
      ...(withTime && state.scenario !== "missing-time" ? { create_time: Math.max(1, Math.floor(timestamp / 1000)) } : {}),
      rehearsal_publish_id:state.scenario === "wrong-request" ? "v_inbox_file~other" : upload.receipt.replace(/^\w+:/, ""),
      rehearsal_video_sha256:state.scenario === "wrong-bytes" ? "0".repeat(64) : proof.assetHash,
    }] }, error });
  }
  if (url.pathname === "/v2/post/publish/inbox/video/init/") return tiktokInit(state, url, input, false, res);
  if (url.pathname === "/v2/post/publish/video/init/") return tiktokInit(state, url, input, true, res);
  json(res, {}, 404);
}

function videoRequest(url: URL, input: unknown, slug?: string) {
  const { searchParams } = url;
  const part = searchParams.get("part");
  if (!part) throw google(400, "required", "Required parameter: part", "global");
  for (const name of part.split(",")) {
    if (["fileDetails", "processingDetails", "suggestions", "topicDetails"].includes(name)) throw google(400, "unexpectedPart", "'" + name + "'", "youtube.part");
    if (!videoParts.includes(name)) throw google(400, "unknownPart", "'" + name + "'", "youtube.part");
  }
  const notify = searchParams.get("notifySubscribers");
  if (notify !== null && notify !== "true" && notify !== "false") throw google(400, "invalidBooleanValue", "Invalid boolean value: '" + notify + "'.", "global");
  let metadata: typeof youtube.Type;
  try {
    metadata = S.decodeUnknownSync(youtube)(input ?? {});
  } catch {
    throw google(400, "invalidVideoMetadata", "The request metadata is invalid.");
  }
  const title = metadata.snippet?.title ?? slug ?? "unknown";
  const description = metadata.snippet?.description ?? "";
  if (!title.trim() || Array.from(title).length > 100 || /[<>]/.test(title)) {
    throw google(400, "invalidTitle", "The request metadata specifies an invalid or empty video title.");
  }
  if (Buffer.byteLength(description) > 5000 || /[<>]/.test(description)) {
    throw google(400, "invalidDescription", "The request metadata specifies an invalid video description.");
  }
  if ((metadata.snippet?.tags ?? []).join(",").length > 500) throw google(400, "invalidTags", "The request metadata specifies invalid video keywords.");
  const { publishAt } = metadata.status ?? {};
  if (publishAt !== undefined && (metadata.status?.privacyStatus !== "private" || !Number.isFinite(Date.parse(publishAt)))) {
    throw google(400, "invalidPublishAt", "The request metadata specifies an invalid scheduled publishing time.");
  }
  return { metadata, title, description, privacy: metadata.status?.privacyStatus ?? "public" };
}

function mediaType(value: string | undefined) {
  if (value !== undefined && !/^(?:video\/[\w.+-]+|application\/octet-stream)\s*(?:;|$)/i.test(value)) {
    throw google(400, "badContent", "Media type '" + value + "' is not supported. Valid media types: [video/*, application/octet-stream]", "global");
  }
}

function beginYouTube(state: State, url: URL, input: unknown, req: IncomingMessage, size: number) {
  const slug = typeof req.headers.slug === "string" ? decodeURIComponent(req.headers.slug) : undefined;
  const { metadata, title, description, privacy } = videoRequest(url, input, slug);
  if (size > 16_777_216) throw google(413, "uploadTooLarge", "The uploaded video exceeds the local upload limit.");
  const key = randomBytes(16).toString("hex");
  const id = nextSocialId(state).padStart(11, "y");
  const upload: Upload = { id, size, key, privacy, channel: "youtube", received: false, receipt: "upload:" + id, offset: 0, title, description };
  state.uploads.set(key, upload);
  const { selfDeclaredMadeForKids, containsSyntheticMedia } = metadata.status ?? {};
  state.proofs.set(id,{id,requestHash:fingerprint(metadata),snippetHash:fingerprint({ title, description }),
    ...(selfDeclaredMadeForKids === undefined ? {} : { selfDeclaredMadeForKids }),
    ...(containsSyntheticMedia === undefined ? {} : { containsSyntheticMedia })});
  return upload;
}

function related(body: Buffer, type: string) {
  const boundary = /boundary="?([^";]+)"?/i.exec(type)?.[1];
  const parts: { type: string; body: Buffer }[] = [];
  const delimiter = Buffer.from("--" + boundary);
  let at = boundary ? body.indexOf(delimiter) : -1;
  while (at >= 0 && body.subarray(at + delimiter.length, at + delimiter.length + 2).toString() !== "--") {
    const start = at + delimiter.length;
    const next = body.indexOf(Buffer.concat([Buffer.from("\r\n"), delimiter]), start);
    const split = body.indexOf("\r\n\r\n", start);
    if (next < 0 || split < 0 || split > next) break;
    const headers = body.subarray(start, split).toString("latin1");
    const content = body.subarray(split + 4, next);
    parts.push({ type: /^content-type:\s*(.+)$/im.exec(headers)?.[1].trim() ?? "",
      body: /^content-transfer-encoding:\s*base64\s*$/im.test(headers) ? Buffer.from(content.toString("latin1"), "base64") : content });
    at = next + 2;
  }
  return parts;
}

function startYouTube(state: State, url: URL, bytes: Buffer, req: IncomingMessage, res: ServerResponse) {
  if (url.pathname !== "/upload/youtube/v3/videos") {
    if (url.pathname === "/youtube/v3/videos") throw google(400, "badRequest", "The request doesn't include valid video media content.");
    return json(res, {}, 404);
  }
  const kind = url.searchParams.get("uploadType");
  const type = req.headers["content-type"] ?? "";
  if (kind === "resumable") {
    const declared = req.headers["x-upload-content-length"];
    const size = declared === undefined ? 0 : Number(declared);
    requireRequest(Number.isSafeInteger(size) && size >= 0);
    mediaType(req.headers["x-upload-content-type"] as string | undefined);
    const upload = beginYouTube(state, url, bytes.length ? JSON.parse(bytes.toString("utf8")) : undefined, req, size);
    res.writeHead(200, { location: url.origin + url.pathname + "?uploadType=resumable&upload_id=" + upload.key });
    res.end();
    return;
  }
  if (kind !== "multipart" && kind !== "media") throw google(400, "badRequest", "Invalid upload request.", "global");
  const parts = kind === "media" ? [{ type, body: bytes }] : related(bytes, type);
  if (kind === "multipart" && (!/^multipart\/related/i.test(type) || parts.length !== 2 || !/^application\/json/i.test(parts[0].type))) {
    throw google(400, "badRequest", "The request doesn't include valid video media content.");
  }
  const media = parts.at(-1);
  if (!media?.body.length) throw google(400, "badRequest", "The request doesn't include valid video media content.");
  mediaType(media.type);
  const upload = beginYouTube(state, url, kind === "multipart" ? JSON.parse(parts[0].body.toString("utf8")) : undefined, req, media.body.length);
  finishYouTube(state, upload, createHash("sha256").update(media.body).digest("hex"), res, 200);
}

function finishYouTube(state: State, upload: Upload, assetHash: string, res: ServerResponse, code: number) {
  const proof = state.proofs.get(upload.id);
  requireRequest(proof && !proof.assetHash);
  upload.received = true;
  state.proofs.set(upload.id,{...proof,assetHash});
  const {scenario} = state;
  if (scenario !== "pending" && scenario !== "processed-pending" && upload.privacy !== "private") {
    publishUpload(state,upload.id,upload.channel);
  }
  json(res, youtubeVideo(state, upload), code);
}

function youtubeVideo(state: State, upload: Upload) {
  const {scenario} = state;
  const published = state.proofs.get(upload.id)?.publishedAt;
  return {
    kind: "youtube#video", etag: createHash("sha256").update(upload.id).digest("base64url").slice(0, 27), id: upload.id,
    snippet: { channelId: socialExamples.youtube.accountId, ...(upload.title === undefined ? {} : {
      title: upload.title, description: upload.description, categoryId: "22", liveBroadcastContent: "none",
      localized: { title: upload.title, description: upload.description } }),
    ...(published ? { publishedAt: new Date(published).toISOString() } : {}) },
    status: { privacyStatus: upload.privacy, uploadStatus:scenario === "pending" || scenario === "uploaded-published" ? "uploaded" : "processed",
      license: "youtube", embeddable: true, publicStatsViewable: true },
  };
}

function putVideo(state: State, url: URL, bytes: Buffer, req: IncomingMessage, res: ServerResponse) {
  const upload = state.uploads.get(url.searchParams.get("upload_id") ?? "");
  if (!upload) return json(res, {}, 404);
  const tiktok = upload.channel === "tiktok";
  if (tiktok) {
    requireRequest(url.pathname === "/video/" && url.searchParams.get("upload_token") === upload.key && !req.headers.authorization &&
      /^video\/(?:mp4|quicktime|webm)$/.test(req.headers["content-type"] ?? ""));
  } else {
    requireRequest(url.pathname === "/upload/youtube/v3/videos" && req.headers.authorization === "Bearer rehearsal-youtube");
    if (bytes.length) mediaType(req.headers["content-type"]);
  }
  if (upload.received) return tiktok ? json(res, {}, 404) : json(res, youtubeVideo(state, upload));
  const offset = upload.offset ?? 0;
  const range = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+|\*)$/.exec(req.headers["content-range"] ?? "");
  if (!tiktok && range && range[1] === undefined && !bytes.length) {
    if (offset) res.writeHead(308, { range: "bytes=0-" + (offset - 1) });
    else res.writeHead(308);
    res.end();
    return;
  }
  const first = range?.[1] === undefined ? 0 : Number(range[1]);
  const last = range?.[2] === undefined ? bytes.length - 1 : Number(range[2]);
  const total = range ? range[3] === "*" ? undefined : Number(range[3]) : upload.size || bytes.length;
  const chunk = upload.chunk || upload.size;
  const expected = tiktok ? Math.min(upload.size - offset, offset + 2 * chunk > upload.size ? upload.size : chunk) : bytes.length;
  if (tiktok ? !range || range[1] === undefined : req.headers["content-range"] !== undefined && !range) return json(res, {}, 400);
  if (first !== offset) return json(res, {}, tiktok ? 416 : 400);
  if (!bytes.length || last - first + 1 !== bytes.length || bytes.length !== expected || (upload.size && total !== undefined && total !== upload.size) ||
    (total !== undefined && last >= total) || offset + bytes.length > 16_777_216) return json(res, {}, 400);
  upload.digest ??= createHash("sha256");
  upload.digest.update(bytes);
  upload.offset = offset + bytes.length;
  if (!upload.size && total !== undefined) upload.size = total;
  if (upload.offset !== total) {
    if (tiktok) res.writeHead(206, { "content-range": "bytes 0-" + (upload.offset - 1) + "/" + upload.size });
    else res.writeHead(308, { range: "bytes=0-" + (upload.offset - 1) });
    res.end();
    return;
  }
  const assetHash = upload.digest.digest("hex");
  if (!tiktok) return finishYouTube(state, upload, assetHash, res, 201);
  const proof = state.proofs.get(upload.id);
  requireRequest(proof && !proof.assetHash);
  upload.received = true;
  state.proofs.set(upload.id,{...proof,assetHash});
  if (upload.receipt.startsWith("direct:")) publishUpload(state, upload.id, "tiktok");
  res.writeHead(201, { "content-range": "bytes 0-" + (upload.size - 1) + "/" + upload.size });
  res.end();
}

function xHooks(state: State): XHooks {
  return {
    account: () => state.xVideos.account().data,
    mint: () => nextSocialId(state),
    posted: id => state.posts.set(id, "x"),
    video: (id, body) => state.xVideos.create(id, body),
    media: id => state.xVideos.history().some(job => job.id === id && job.assetHash),
  };
}

const videoLookup = "attachments,author_id,created_at,entities,public_metrics";

async function handle(state: State, origin: string, req: IncomingMessage, res: ServerResponse) {
  requireRequest("http://" + req.headers.host === origin && !req.headers.origin && req.url && req.url.startsWith("/"));
  const url = new URL(req.url, origin);
  requireRequest(url.origin === origin);
  if (req.method === "GET" && url.pathname === "/health") return json(res, { service: "social" });
  const bytes = await read(req);
  if (req.method === "PUT") return putVideo(state, url, bytes, req, res);
  const channel = Object.values(socialExamples).find(item => req.headers.authorization === "Bearer rehearsal-" + item.channel)?.channel;
  if (!channel) return unauthorized(res, url.pathname);
  const x = (input?: unknown) => {
    const result = state.x.route(req.method ?? "", url, input, xHooks(state));
    if (result) json(res, result.body, result.status);
    return !!result;
  };
  if (req.method === "GET") {
    if (channel === "x" && url.pathname === "/2/media/upload") {
      const id = url.searchParams.get("media_id");
      requireRequest(id && url.searchParams.size === 2 && url.searchParams.get("command") === "STATUS");
      return json(res,state.xVideos.status(id));
    }
    const tweet = /^\/2\/tweets\/(\d+)$/.exec(url.pathname)?.[1];
    if (channel === "x" && tweet && state.xVideos.has(tweet) && url.searchParams.get("tweet.fields") === videoLookup &&
      url.searchParams.get("expansions") === "attachments.media_keys" &&
      url.searchParams.get("media.fields") === "media_key,type,public_metrics" && url.searchParams.size === 3) {
      return json(res,state.xVideos.lookup(tweet));
    }
    if (channel === "x" && x()) return;
    if (channel === "instagram" && req.url === "/v27.0/me?fields=instagram_business_account") {
      const fault = state.reels.retryIdentity();
      if (fault === "limited") return json(res,{},429);
      if (fault === "changed") return json(res,{instagram_business_account:{id:socialExamples.instagram.accountId+"1"}});
    }
    identity(res, channel, req.url);
    if (!res.writableEnded) query(state, channel, url, res);
    return;
  }
  if (channel === "x" && req.method === "DELETE") {
    requireRequest(!bytes.length);
    if (!x()) json(res, {}, 404);
    return;
  }
  const upload = channel === "x" && /^\/2\/media\/upload\/([1-9]\d{0,18})\/(append|finalize)$/.exec(req.url);
  if (upload && upload[2] === "finalize") {
    requireRequest(req.method === "POST" && !bytes.length);
    return json(res,state.xVideos.finalize(upload[1]));
  }
  requireRequest(req.method === "POST");
  if (channel === "youtube" && url.pathname !== "/_rehearsal/publish") return startYouTube(state, url, bytes, req, res);
  requireRequest(!bytes.length || req.headers["content-type"]?.startsWith("application/json"));
  const input: unknown = bytes.length ? JSON.parse(bytes.toString("utf8")) : undefined;
  if (channel === "x" && req.url === "/2/media/upload/initialize") {
    return json(res,state.xVideos.initialize(nextSocialId(state),input));
  }
  if (upload) return json(res,state.xVideos.append(upload[1],input));
  if (url.pathname === "/_rehearsal/publish") {
    const { receipt } = S.decodeUnknownSync(S.Struct({ receipt: words }))(input);
    const upload = [...state.uploads.values()].find(entry => entry.receipt === receipt && entry.channel === channel);
    requireRequest(upload?.received && !state.posts.has(upload.id));
    publishUpload(state,upload.id,channel);
    return json(res, { id: upload.id });
  }
  if (channel === "x" && x(input)) return;
  if (channel === "tiktok") return tiktok(state, url, input, res);
  createPost(state, channel, url.pathname, input, res);
}

export async function startSocialEmulator(
  port = 0, sequence = 100000, seed?:unknown, reelScenario:unknown = "success", xScenario:unknown = "success", scenario:unknown = "pending",
  retainXText?:RetainXText,
) {
  const state = restore(sequence,seed,reelScenario,xScenario,scenario,retainXText);
  let origin = "";
  const instance = randomBytes(16).toString("hex");
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
    if (req.url === "/health") res.setHeader("x-emulator-instance",instance);
    void handle(state, origin, req, res).catch((cause: unknown) => cause instanceof ApiError ? json(res, cause.body, cause.status) : json(res, {}, 400));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing rehearsal address");
  origin = "http://127.0.0.1:" + address.port;
  const close = () => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
  const snapshot = () => ({...socialSnapshot(state),
    ...(state.proofs.size ? {uploadProofs:structuredClone([...state.proofs.values()])} : {})});
  return { origin, close, reels: () => state.reels.history(), xVideos: () => state.xVideos.history(), snapshot };
}

const fictional = /^Rehearsal (?:studio|gallery|museum) (?:workshop|class|tour) [1-9]\d{0,2}\.$/;
export function startCampaignSocial(
  port?:number, sequence?:number, seed?:unknown, reelScenario?:unknown, xScenario?:unknown, scenario?:unknown,
) {
  return startSocialEmulator(port, sequence, seed, reelScenario, xScenario, scenario,
    text => text === socialExamples.x.text || fictional.test(text));
}
