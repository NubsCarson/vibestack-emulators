import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Schema as S } from "effect";
import { socialExamples } from "./social-fixtures.ts";
import { numberId, videoId } from "./social-ids.ts";

export interface CommunityPost {
  channel: "youtube" | "instagram";
  accountId: string;
  receipt: string;
  state: "confirmed";
}

export type CommunitySeed = {
  commentId: string;
  authorId: string;
  text: string;
  threadId?: string;
  updatedAt?: string;
  hidden?: boolean;
  canReply?: boolean;
};
type Channel = CommunityPost["channel"];
type Reply = { channel: Channel; receipt: string; commentId: string; text: string; id: string };
type State = {
  posts: Record<Channel, Map<string, readonly CommunitySeed[]>>;
  fixtures: Set<string>;
  replies: Reply[];
  sequence: number;
};

const youtubeReply = S.Struct({ snippet: S.Struct({ parentId: S.NonEmptyString, textOriginal: S.NonEmptyString }) });
const instagramReply = S.Struct({ message: S.NonEmptyString });
const commentFields = "id,from,user,text,timestamp,media,hidden,parent_id,replies.limit(1){id}";
export const seedPath = "/__control/seed";
const seedRequest = S.Union([
  S.Struct({ channel: S.Literal("youtube"), receipt: videoId }),
  S.Struct({ channel: S.Literal("instagram"), receipt: numberId }),
]);
function requireRequest(value: unknown): asserts value {
  if (!value) throw new Error("Bad community rehearsal request");
}

function json(res: ServerResponse, data: object, code = 200) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

async function read(req: IncomingMessage, cap = 65536): Promise<unknown> {
  const length = Number(req.headers["content-length"]);
  requireRequest(Number.isSafeInteger(length) && length > 0 && length <= cap);
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    requireRequest(Buffer.isBuffer(part));
    size += part.length;
    requireRequest(size <= length);
    parts.push(part);
  }
  requireRequest(size === length);
  const input: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)));
  return input;
}

function fixture(state: State, channel: Channel, input: unknown, res: ServerResponse) {
  const target = S.decodeUnknownSync(seedRequest, { onExcessProperty: "error" })(input);
  requireRequest(target.channel === channel);
  const { receipt } = target;
  const posts = state.posts[channel];
  const key = channel + ":" + receipt;
  if (state.fixtures.has(key)) return json(res, { ...target, seeded: false, comments: 2 });
  if (posts.has(receipt)) return json(res, {}, 409);
  if (posts.size >= 100) return json(res, {}, 429);
  const youtube = channel === "youtube";
  const rows = ["When does the workshop start?", "STOP"].map((text, i) => {
    const id = String(posts.size + 1) + i;
    return {
      commentId: (youtube ? "UgExample" : "1790000000000") + id,
      authorId: youtube ? "UC" + String(i).padStart(22, "a") : "17800000000000000" + i,
      ...(youtube ? { threadId: "UgExampleThread" + id } : {}),
      text, canReply: i === 0,
    };
  });
  posts.set(receipt, rows);
  state.fixtures.add(key);
  json(res, { ...target, seeded: true, comments: rows.length });
}

function tag(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("base64url");
}

function page(state: State, channel: Channel, receipt: string, limit: string | null, origin: string, token: string | null = null) {
  const rows = state.posts[channel].get(receipt);
  requireRequest(rows && limit && /^(?:[1-9]\d?|100)$/.test(limit));
  const owner = socialExamples[channel].accountId;
  const size = Number(limit);
  const cursor = (offset: number) => String(offset) + "." + tag([receipt, size, offset, rows.map(row => row.commentId)]);
  const start = token === null ? 0 : Number(token.split(".", 1)[0]);
  if (token !== null) requireRequest(channel === "youtube" && Number.isSafeInteger(start) && start > 0 &&
    start < rows.length && start % size === 0 && token === cursor(start));
  const end = start + size;
  const truncated = rows.length > end;
  const entries = rows.slice(start, end).map(row => {
    const { commentId: id, authorId, text, updatedAt = "2026-01-01T00:00:00.000Z", hidden = false } = row;
    const replies = state.replies.filter(reply => reply.channel === channel && reply.receipt === receipt && reply.commentId === id);
    if (channel === "youtube") return {
      id: row.threadId ?? id,
      snippet: {
        videoId: receipt, channelId: owner, canReply: row.canReply ?? true, isPublic: !hidden, totalReplyCount: replies.length,
        topLevelComment: { id, snippet: {
          channelId: owner, videoId: receipt, textDisplay: text, authorChannelId: { value: authorId }, updatedAt,
        } },
      },
    };
    return {
      id, from: { id: authorId, username: authorId === owner ? "workshop" : "visitor" + authorId },
      user: authorId === owner ? { id: owner } : undefined,
      text, timestamp: updatedAt, media: { id: receipt }, hidden,
      replies: replies.length ? { data: [{ id: replies[0].id }] } : undefined,
    };
  });
  if (channel === "youtube") {
    const result = {
      kind: "youtube#commentThreadListResponse", items: entries,
      pageInfo: { totalResults: entries.length, resultsPerPage: entries.length },
      ...(truncated ? { nextPageToken: cursor(end) } : {}),
    };
    return { ...result, etag: tag([receipt, start, result]) };
  }
  return { data: entries, paging: truncated ? { next: origin + "/v27.0/" + receipt + "/comments?after=more" } : undefined };
}

function query(state: State, channel: Channel, url: URL) {
  const { pathname: path, searchParams: params } = url;
  const owner = socialExamples[channel].accountId;
  if (channel === "youtube") {
    if (path === "/youtube/v3/channels" && params.size === 2 && params.get("part") === "id" && params.get("mine") === "true") {
      return { items: [{ id: owner }] };
    }
    if (path === "/youtube/v3/videos" && params.size === 2 && params.get("part") === "snippet,status") {
      const id = params.get("id");
      requireRequest(id && state.posts.youtube.has(id));
      return { items: [{ id, snippet: { channelId: owner }, status: { uploadStatus: "processed", privacyStatus: "public" } }] };
    }
    const id = params.get("videoId");
    const token = params.get("pageToken");
    requireRequest(path === "/youtube/v3/commentThreads" && params.size === (token === null ? 5 : 6) && id &&
      params.get("part") === "snippet" && params.get("order") === "time" && params.get("textFormat") === "plainText");
    return page(state, channel, id, params.get("maxResults"), url.origin, token);
  }
  const fields = params.get("fields");
  if (path === "/v27.0/me" && params.size === 1 && fields === "instagram_business_account") {
    return { instagram_business_account: { id: owner } };
  }
  const id = path.split("/")[2];
  requireRequest(id && state.posts.instagram.has(id));
  if (path === "/v27.0/" + id && params.size === 1 && fields === "id,owner,username,is_comment_enabled") {
    return { id, owner: { id: owner }, username: "workshop", is_comment_enabled: true };
  }
  requireRequest(path === "/v27.0/" + id + "/comments" && params.size === 2 && fields === commentFields);
  return page(state, channel, id, params.get("limit"), url.origin);
}

function reply(state: State, channel: Channel, url: URL, input: unknown) {
  let commentId: string;
  let text: string;
  if (channel === "youtube") {
    requireRequest(url.pathname === "/youtube/v3/comments" && url.search === "?part=snippet");
    const { snippet } = S.decodeUnknownSync(youtubeReply, { onExcessProperty: "error" })(input);
    commentId = snippet.parentId;
    text = snippet.textOriginal;
  } else {
    commentId = url.pathname.split("/")[2];
    requireRequest(commentId && url.pathname === "/v27.0/" + commentId + "/replies" && !url.search);
    text = S.decodeUnknownSync(instagramReply, { onExcessProperty: "error" })(input).message;
  }
  const posts = [...state.posts[channel]];
  const matches = posts.flatMap(([receipt, rows]) =>
    rows.filter(row => row.commentId === commentId).map(row => ({ receipt, row })));
  requireRequest(matches.length === 1 && !matches[0].row.hidden && matches[0].row.canReply !== false &&
    !state.replies.some(row => row.channel === channel && row.commentId === commentId));
  const { receipt } = matches[0];
  let id: string;
  do {
    id = (channel === "youtube" ? "Ug" : "") + String(++state.sequence);
  } while (posts.some(([post, rows]) => id === post || rows.some(row => id === row.commentId || id === row.threadId)));
  state.replies.push({ channel, receipt, commentId, text, id });
  const owner = socialExamples[channel].accountId;
  return channel === "youtube" ? {
    id, snippet: { parentId: commentId, channelId: owner, authorChannelId: { value: owner }, textOriginal: text },
  } : { id };
}

async function handle(state: State, origin: string, req: IncomingMessage, res: ServerResponse) {
  requireRequest(req.headersDistinct.host?.length === 1 && "http://" + req.headers.host === origin &&
    req.headers.origin === undefined && req.url && req.url.startsWith("/"));
  const url = new URL(req.url, origin);
  requireRequest(url.origin === origin && req.url === url.pathname + url.search && !req.headers["transfer-encoding"] && !req.headers.cookie);
  if (req.method === "GET" && req.url === "/health") return json(res, { service: "community" });
  const channel = req.headers.authorization === "Bearer rehearsal-youtube" ? "youtube"
    : req.headers.authorization === "Bearer rehearsal-instagram" ? "instagram" : undefined;
  if (!channel || req.headersDistinct.authorization?.length !== 1) return json(res, {}, 401);
  if (req.method === "GET") {
    requireRequest(Number(req.headers["content-length"] ?? 0) === 0);
    return json(res, query(state, channel, url));
  }
  requireRequest(req.method === "POST" && /^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? ""));
  if (req.url === seedPath) return fixture(state, channel, await read(req, 256), res);
  json(res, reply(state, channel, url, await read(req)));
}

export async function startCommunityEmulator(port = 0) {
  if (port !== 0 && (!Number.isSafeInteger(port) || port < 1024 || port > 65535)) throw new Error("Invalid community emulator port");
  const state: State = { posts: { youtube: new Map(), instagram: new Map() }, fixtures: new Set(), replies: [], sequence: 900000000000 };
  function seed(post: CommunityPost, rows: readonly CommunitySeed[]) {
    const { channel, accountId, receipt } = post;
    requireRequest((channel === "youtube" || channel === "instagram") && accountId === socialExamples[channel].accountId &&
      post.state === "confirmed" && receipt);
    state.fixtures.delete(channel + ":" + receipt);
    state.posts[channel].set(receipt, rows.map(row => ({ ...row })));
  }
  function replies(): readonly Reply[] {
    return state.replies.map(row => ({ ...row }));
  }
  let origin = "";
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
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
  });
  return { origin, close, seed, replies };
}
