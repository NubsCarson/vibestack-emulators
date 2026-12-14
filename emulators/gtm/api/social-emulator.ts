import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { fingerprint, parse } from "./shared.ts";
import { Schema as S } from "effect";
import { socialExamples } from "./social-fixtures.ts";
import { nextSocialId, socialSnapshot, socialState, type State as StoredState } from "./social-snapshot.ts";
import type { SocialChannel } from "./social-fixtures.ts";

const digest = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const uploadProof = S.Struct({
  id:S.NonEmptyString.check(S.isMaxLength(128)), requestHash:S.optionalKey(digest), assetHash:S.optionalKey(digest),
  publishedAt:S.optionalKey(S.Int.check(S.isBetween({minimum:1,maximum:8_640_000_000_000_000}))),
});
const uploadScenario = S.Literals(["pending","processed-pending","uploaded-published","processed-published",
  "wrong-owner","wrong-video","wrong-visibility","wrong-request","wrong-bytes","stale","missing-time","future-time","changed-time","later-ambiguous","read-auth","ambiguous","missing-address"]);
type Proof = typeof uploadProof.Type;
type State = StoredState & {
  xText:Map<string,string>; measured:Set<string>; proofs:Map<string,Proof>; scenario:typeof uploadScenario.Type;
};

function restore(sequence:number, seed:unknown, reels:unknown, x:unknown, scenario:unknown):State {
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
      state.posts.has(upload.id) !== !!proof.publishedAt) throw new Error("Invalid social rehearsal state");
  }
  return {...state,proofs,measured:new Set<string>(),scenario:parse(uploadScenario,scenario),xText:new Map()};
}

function publishUpload(state:State, id:string, channel:SocialChannel) {
  const proof = state.proofs.get(id);
  requireRequest(proof?.assetHash && !proof.publishedAt && !state.posts.has(id));
  state.posts.set(id,channel);
  state.proofs.set(id,{...proof,publishedAt:Date.now()});
}
const studio = { name: "Field Notes Rehearsal", username: "studio_rehearse" };
const fictional = /^Rehearsal (?:studio|gallery|museum) (?:workshop|class|tour) [1-9]\d{0,2}\.$/;

function json(res: ServerResponse, data: object, code = 200) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

function requireRequest(value: unknown): asserts value {
  if (!value) throw new Error("Bad rehearsal request");
}

async function read(req: IncomingMessage) {
  const append = req.method === "POST" && req.headers.authorization === "Bearer rehearsal-x" &&
    /^\/2\/media\/upload\/[1-9]\d{0,18}\/append$/.test(req.url ?? "");
  const max = req.method === "PUT" ? 16777216 : append ? 1_400_000 : 65536;
  const length = Number(req.headers["content-length"] ?? 0);
  requireRequest(Number.isSafeInteger(length) && length >= 0 && length <= max);
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    requireRequest(Buffer.isBuffer(part));
    size += part.length;
    requireRequest(size <= length);
    parts.push(part);
  }
  requireRequest(length === size);
  return Buffer.concat(parts);
}

const words = S.NonEmptyString;
const form = S.Struct({ status: words, visibility: S.Literal("public") });
const bluesky = S.Struct({
  repo: words, collection: S.Literal("app.bsky.feed.post"),
  record: S.Struct({ $type: S.Literal("app.bsky.feed.post"), text: words, createdAt: words }),
});
const init = S.Struct({ source_info: S.Struct({
  source: S.Literal("FILE_UPLOAD"), video_size: S.Int, chunk_size: S.Int, total_chunk_count: S.Literal(1),
}) });
const youtube = S.Struct({
  snippet: S.Struct({ title: words, description: words }),
  status: S.Struct({
    privacyStatus: S.Literals(["private", "unlisted", "public"]),
    selfDeclaredMadeForKids: S.Boolean, containsSyntheticMedia: S.Boolean,
  }),
});
const error = { code: "ok", message: "", log_id: "local" };
const counts = { views: 83, likes: 7, comments: 0, shares: 2 };

function identity(res: ServerResponse, channel: SocialChannel, route: string) {
  const id = socialExamples[channel].accountId;
  switch (channel) {
    case "x": if (route === "/2/users/me") return json(res, { data: { id, ...studio } }); break;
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
    return json(res, { items: [{
      id:scenario === "wrong-video" ? "wrong_00001" : id,
      snippet: { channelId:scenario === "wrong-owner" ? "UC"+"x".repeat(22) : owner,
        ...(at ? {publishedAt:new Date(at).toISOString()} : {}) },
      rehearsal_request_sha256:scenario === "wrong-request" ? "0".repeat(64) : proof.requestHash,
      rehearsal_video_sha256:scenario === "wrong-bytes" ? "0".repeat(64) : proof.assetHash,
      status: { privacyStatus:scenario === "wrong-visibility" ? (privacy === "public" ? "unlisted" : "public") : privacy,
        uploadStatus:published ? "processed" : "uploaded" },
      statistics: { viewCount: String(views), likeCount: String(likes), commentCount: String(comments) },
    }] });
  }
  const id = channel === "bluesky" ? query.get("uris") : last === "insights" ? path.split("/").at(-2) : last;
  requireRequest(id && state.posts.get(id) === channel);
  if (channel === "x" && state.xVideos.has(id)) {
    requireRequest(path === "/2/tweets/" + id && query.get("tweet.fields") === "attachments,author_id,created_at,entities,public_metrics" &&
      query.get("expansions") === "attachments.media_keys" && query.get("media.fields") === "media_key,type,public_metrics" && query.size === 3);
    return json(res,state.xVideos.lookup(id));
  }
  if (channel === "x" && path === "/2/tweets/" + id) {
    const defaults = { id, edit_history_tweet_ids: [id], text: state.xText.get(id) };
    if (!query.size) return json(res, { data: defaults });
    requireRequest(query.size === 1 && query.get("tweet.fields") === "author_id,public_metrics");
    return json(res, { data: { ...defaults, author_id: owner, public_metrics: {
      impression_count: views, like_count: likes, reply_count: comments, retweet_count: shares,
    } } });
  }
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
  if (channel === "x" && path === "/2/tweets") {
    if (input && typeof input === "object" && "media" in input) {
      const result = state.xVideos.create(id,input);
      state.posts.set(id,channel);
      return json(res,result,201);
    }
    const { text } = S.decodeUnknownSync(S.Struct({ text: words }),{onExcessProperty:"error"})(input);
    state.posts.set(id, channel);
    if (text === socialExamples.x.text || fictional.test(text)) state.xText.set(id, text);
    return json(res, { data: { id, text: state.xText.get(id), edit_history_tweet_ids: [id] } }, 201);
  }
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

function tiktok(state: State, url: URL, input: unknown, res: ServerResponse) {
  if (url.pathname === "/v2/post/publish/status/fetch/") {
    const { publish_id } = S.decodeUnknownSync(S.Struct({ publish_id: words }))(input);
    const upload = [...state.uploads.values()].find(entry => entry.receipt === "inbox:" + publish_id);
    requireRequest(upload);
    const published = state.posts.get(upload.id) === "tiktok";
    const status = published ? "PUBLISH_COMPLETE" : upload.received ? "SEND_TO_USER_INBOX" : "PROCESSING_UPLOAD";
    const ambiguous = state.scenario === "ambiguous" || (state.scenario === "later-ambiguous" && state.measured.has(upload.id));
    const ids = ambiguous ? [upload.id,"7400000000000100002"] : [upload.id];
    return json(res, { data: { publish_id, status, publicaly_available_post_id: published ? ids : [] }, error });
  }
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
      rehearsal_publish_id:state.scenario === "wrong-request" ? "v_inbox_file~other" : upload.receipt.slice(6),
      rehearsal_video_sha256:state.scenario === "wrong-bytes" ? "0".repeat(64) : proof.assetHash,
    }] }, error });
  }
  requireRequest(url.pathname === "/v2/post/publish/inbox/video/init/");
  const { source_info } = S.decodeUnknownSync(init)(input);
  const size = source_info.video_size;
  requireRequest(size === source_info.chunk_size && size >= 24 && size <= 16777216);
  const session = nextSocialId(state);
  const key = randomBytes(16).toString("hex");
  const publish_id = "v_inbox_file~v2." + session;
  const id = "7400000000000" + session;
  state.uploads.set(session, { channel: "tiktok", id, receipt: "inbox:" + publish_id, key, size, received: false });
  state.proofs.set(id,{id});
  if (state.scenario === "missing-address") return json(res,{data:{publish_id},error});
  const upload_url = url.origin + "/video/?upload_id=" + session + "&upload_token=" + key;
  return json(res, { data: { publish_id, upload_url }, error });
}

function startYouTube(state: State, url: URL, input: unknown, req: IncomingMessage, res: ServerResponse) {
  requireRequest(url.pathname === "/upload/youtube/v3/videos" && url.searchParams.get("uploadType") === "resumable" &&
    url.searchParams.get("part") === "snippet,status" && url.searchParams.get("notifySubscribers") === "false");
  const metadata = parse(youtube,input);
  const size = Number(req.headers["x-upload-content-length"]);
  requireRequest(req.headers["x-upload-content-type"] === "video/mp4" && Number.isSafeInteger(size) && size >= 24 && size <= 16777216);
  const key = randomBytes(16).toString("hex");
  const id = nextSocialId(state).padStart(11, "y");
  state.uploads.set(key, { id, size, key, privacy: metadata.status.privacyStatus, channel: "youtube", received: false, receipt: "upload:" + id });
  state.proofs.set(id,{id,requestHash:fingerprint(metadata)});
  res.writeHead(200, { location: url.origin + url.pathname + "?uploadType=resumable&upload_id=" + key });
  res.end();
}

function putVideo(state: State, url: URL, bytes: Buffer, req: IncomingMessage, res: ServerResponse) {
  const upload = state.uploads.get(url.searchParams.get("upload_id") ?? "");
  requireRequest(upload && !upload.received && upload.size === bytes.length && req.headers["content-type"] === "video/mp4");
  const proof = state.proofs.get(upload.id);
  requireRequest(proof && !proof.assetHash);
  if (upload.channel === "tiktok") {
    requireRequest(url.pathname === "/video/" && url.searchParams.get("upload_token") === upload.key && !req.headers.authorization &&
      req.headers["content-range"] === "bytes 0-" + (upload.size - 1) + "/" + upload.size);
  } else requireRequest(url.pathname === "/upload/youtube/v3/videos" && req.headers.authorization === "Bearer rehearsal-youtube");
  upload.received = true;
  state.proofs.set(upload.id,{...proof,assetHash:createHash("sha256").update(bytes).digest("hex")});
  if (upload.channel === "tiktok") {
    res.writeHead(201);
    res.end();
    return;
  }
  const {scenario} = state;
  if (scenario !== "pending" && scenario !== "processed-pending" && upload.privacy !== "private") {
    publishUpload(state,upload.id,upload.channel);
  }
  json(res, {
    id: upload.id, snippet: { channelId: socialExamples.youtube.accountId },
    status: { privacyStatus: upload.privacy, uploadStatus:scenario === "pending" || scenario === "uploaded-published" ? "uploaded" : "processed" },
  }, 201);
}

async function handle(state: State, origin: string, req: IncomingMessage, res: ServerResponse) {
  requireRequest("http://" + req.headers.host === origin && !req.headers.origin && req.url && req.url.startsWith("/"));
  const url = new URL(req.url, origin);
  requireRequest(url.origin === origin);
  if (req.method === "GET" && url.pathname === "/health") return json(res, { service: "social" });
  const bytes = await read(req);
  if (req.method === "PUT") return putVideo(state, url, bytes, req, res);
  const channel = Object.values(socialExamples).find(item => req.headers.authorization === "Bearer rehearsal-" + item.channel)?.channel;
  if (!channel) return json(res, {}, 401);
  if (req.method === "GET") {
    if (channel === "x" && req.url === "/2/users/me?user.fields=protected") {
      return json(res, { data: { ...studio, ...state.xVideos.account().data } });
    }
    if (channel === "x" && url.pathname === "/2/media/upload") {
      const id = url.searchParams.get("media_id");
      requireRequest(id && url.searchParams.size === 2 && url.searchParams.get("command") === "STATUS");
      return json(res,state.xVideos.status(id));
    }
    if (channel === "instagram" && req.url === "/v27.0/me?fields=instagram_business_account") {
      const fault = state.reels.retryIdentity();
      if (fault === "limited") return json(res,{},429);
      if (fault === "changed") return json(res,{instagram_business_account:{id:socialExamples.instagram.accountId+"1"}});
    }
    identity(res, channel, req.url);
    if (!res.writableEnded) query(state, channel, url, res);
    return;
  }
  const upload = channel === "x" && /^\/2\/media\/upload\/([1-9]\d{0,18})\/(append|finalize)$/.exec(req.url);
  if (upload && upload[2] === "finalize") {
    requireRequest(req.method === "POST" && !bytes.length);
    return json(res,state.xVideos.finalize(upload[1]));
  }
  requireRequest(req.method === "POST" && req.headers["content-type"]?.startsWith("application/json"));
  const input: unknown = JSON.parse(bytes.toString("utf8"));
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
  if (channel === "tiktok") return tiktok(state, url, input, res);
  if (channel === "youtube") return startYouTube(state, url, input, req, res);
  createPost(state, channel, url.pathname, input, res);
}

export async function startSocialEmulator(
  port = 0, sequence = 100000, seed?:unknown, reelScenario:unknown = "success", xScenario:unknown = "success", scenario:unknown = "pending",
) {
  const state = restore(sequence,seed,reelScenario,xScenario,scenario);
  let origin = "";
  const instance = randomBytes(16).toString("hex");
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
    if (req.url === "/health") res.setHeader("x-emulator-instance",instance);
    void handle(state, origin, req, res).catch(() => json(res, {}, 400));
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
    state.xText.clear();
  });
  const snapshot = () => ({...socialSnapshot(state),
    ...(state.proofs.size ? {uploadProofs:structuredClone([...state.proofs.values()])} : {})});
  return { origin, close, reels: () => state.reels.history(), xVideos: () => state.xVideos.history(), snapshot };
}
