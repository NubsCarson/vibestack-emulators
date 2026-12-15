import { createHash, randomBytes } from "node:crypto";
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
type Message = { id: string; igsid: string; inbound: boolean; text: string; at: number };
type State = {
  posts: Record<Channel, Map<string, readonly CommunitySeed[]>>;
  fixtures: Set<string>;
  replies: Reply[];
  messages: Message[];
  privateReplies: Set<string>;
  sequence: number;
};

const youtubeReply = S.Struct({ snippet: S.Struct({ parentId: S.NonEmptyString, textOriginal: S.NonEmptyString }) });
const instagramReply = S.Struct({ message: S.NonEmptyString });
const commentFields = "id,from,user,text,timestamp,media,hidden,parent_id,replies.limit(1){id}";
export const seedPath = "/__control/seed";
const seedRequest = S.Union([
  S.Struct({ channel: S.Literal("youtube"), receipt: videoId }),
  S.Struct({ channel: S.Literal("instagram"), receipt: numberId }),
  S.Struct({ channel: S.Literal("instagram"), sender: numberId }),
]);
const igMessage = S.Struct({
  recipient: S.Union([S.Struct({ id: numberId }), S.Struct({ comment_id: numberId })]),
  message: S.Struct({ text: S.NonEmptyString }),
  messaging_type: S.optionalKey(S.Literals(["RESPONSE", "UPDATE", "MESSAGE_TAG"])),
  tag: S.optionalKey(S.Literal("HUMAN_AGENT")),
});
const latestGraph = 27;
const graphDocs = "Please read the Graph API documentation at https://developers.facebook.com/docs/graph-api";
class GraphError extends Error {
  readonly body: object;
  constructor(body: object) {
    super("Graph API error");
    this.body = body;
  }
}
function graphError(message: string, type: string, code: number, subcode?: number) {
  const error = { message, type, code, ...(subcode ? { error_subcode: subcode } : {}), fbtrace_id: randomBytes(12).toString("base64url") };
  return new GraphError({ error });
}
const unsupported = (method: string, id: string) => graphError("Unsupported " + method + " request. " + (/^\d{1,30}$/.test(id)
  ? "Object with ID '" + id + "' does not exist, cannot be loaded due to missing permissions, or does not support this operation. " : "") +
  graphDocs, "GraphMethodException", 100, 33);
const invalidParameter = (detail = "Invalid parameter") => graphError("(#100) " + detail, "OAuthException", 100);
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
  if ("sender" in target) {
    if (state.messages.length >= 1000) return json(res, {}, 429);
    state.messages.push({ id: messageId(state), igsid: target.sender, inbound: true, text: "Is the workshop still open?", at: Date.now() });
    return json(res, { ...target, seeded: true, messages: state.messages.filter(row => row.igsid === target.sender).length });
  }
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

function page(state: State, channel: Channel, receipt: string, limit: string | null, origin: string, token: string | null = null, version = "") {
  const rows = state.posts[channel].get(receipt);
  requireRequest(rows && limit && /^(?:[1-9]\d?|100)$/.test(limit));
  const owner = socialExamples[channel].accountId;
  const size = Number(limit);
  const cursor = (offset: number) => String(offset) + "." + tag([channel, version, owner, receipt, size, offset, rows,
    channel === "instagram" ? state.replies.filter(row => row.channel === channel && row.receipt === receipt) : []]);
  const start = token === null ? 0 : Number(token.split(".", 1)[0]);
  if (token !== null) requireRequest(Number.isSafeInteger(start) && start > 0 &&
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
  if (!truncated) return { data: entries };
  const after = cursor(end);
  const query = new URLSearchParams({ fields: commentFields, limit, after });
  const next = origin + "/" + version + "/" + receipt + "/comments?" + query.toString();
  return { data: entries, paging: { cursors: { after }, next } };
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
  return instagram(state, "GET", url, undefined);
}

const messageId = (state: State) => "aWdf" + Buffer.from("message:" + String(++state.sequence)).toString("base64url");
const conversationId = (igsid: string) => "aWdf" + Buffer.from("conversation:" + igsid).toString("base64url");
const graphTime = (at: number) => new Date(at).toISOString().replace(/\.\d{3}Z$/, "+0000");

function participant(id: string) {
  return { username: id === socialExamples.instagram.accountId ? "workshop" : "visitor" + id, id };
}

function graphRoute(path: string) {
  const match = /^\/v([1-9]\d?)\.(\d{1,2})\/([^/]+)(?:\/([a-z_]+))?$/.exec(path);
  const major = Number(match?.[1]);
  if (!match || major < 2 || major > latestGraph) throw graphError("Unknown path components", "OAuthException", 2500);
  return { version: "v" + match[1] + "." + match[2], node: match[3], edge: match[4] };
}

function pick(values: Record<string, unknown>, names: readonly string[], node: string) {
  const unknown = names.find(name => !Object.hasOwn(values, name));
  if (unknown !== undefined) {
    throw invalidParameter(/^[a-z_]{1,64}$/.test(unknown) ? "Tried accessing nonexisting field (" + unknown + ") on node type (" + node + ")" : "Syntax error");
  }
  return Object.fromEntries(names.map(name => [name, values[name]]));
}

function fieldList(fields: string) {
  const parts = [...fields.matchAll(/([a-z_]+)(?:\{([a-z_]+(?:,[a-z_]+)*)\})?(?:,|$)/gy)];
  if (parts.map(part => part[0]).join("") !== fields) throw invalidParameter("Syntax error");
  return new Map(parts.map(part => [part[1], part[2]?.split(",")]));
}

function messageView(message: Message, names: readonly string[]) {
  const owner = socialExamples.instagram.accountId;
  const [from, to] = message.inbound ? [message.igsid, owner] : [owner, message.igsid];
  return pick({
    id: message.id, created_time: graphTime(message.at), from: participant(from), to: { data: [participant(to)] }, message: message.text,
  }, names, "Message");
}

function conversationView(state: State, igsid: string, fields: string) {
  const thread = state.messages.filter(row => row.igsid === igsid).toReversed();
  const nested = fieldList(fields);
  const values = {
    id: conversationId(igsid), updated_time: graphTime(thread[0].at),
    participants: { data: [participant(socialExamples.instagram.accountId), participant(igsid)] },
    messages: { data: thread.map(row => messageView(row, nested.get("messages") ?? ["id", "created_time"])) },
  };
  return pick(values, [...nested.keys()], "Conversation");
}

function conversations(state: State, params: URLSearchParams) {
  if ([...params.keys()].some(key => !["platform", "user_id", "fields"].includes(key) || params.getAll(key).length !== 1)) {
    throw invalidParameter();
  }
  const platform = params.get("platform");
  if (platform !== null && platform !== "instagram") throw invalidParameter("Param platform must be one of {MESSENGER, INSTAGRAM}");
  const user = params.get("user_id");
  const people = [...new Set(state.messages.toReversed().map(row => row.igsid))].filter(igsid => user === null || igsid === user);
  return { data: people.map(igsid => conversationView(state, igsid, params.get("fields") ?? "id,updated_time")) };
}

function send(state: State, input: unknown) {
  const decoded = S.decodeUnknownOption(igMessage, { onExcessProperty: "error" })(input);
  if (decoded._tag === "None") throw invalidParameter();
  const { recipient, message, messaging_type, tag } = decoded.value;
  if ((messaging_type === "MESSAGE_TAG") !== (tag !== undefined)) throw invalidParameter();
  if (Buffer.byteLength(message.text) > 1000) throw invalidParameter("Length of param message[text] must be less than or equal to 1000");
  if (state.messages.length >= 1000) throw graphError("(#4) Application request limit reached", "OAuthException", 4);
  const outside = graphError("(#10) This message is sent outside of allowed window.", "OAuthException", 10, 2018278);
  const nobody = graphError("(#100) No matching user found", "OAuthException", 100, 2018001);
  let igsid: string;
  if ("comment_id" in recipient) {
    const row = [...state.posts.instagram.values()].flat().find(item => item.commentId === recipient.comment_id);
    if (!row || row.authorId === socialExamples.instagram.accountId) throw nobody;
    if (state.privateReplies.has(row.commentId)) throw outside;
    state.privateReplies.add(row.commentId);
    igsid = row.authorId;
  } else {
    igsid = recipient.id;
    const inbound = state.messages.filter(row => row.igsid === igsid && row.inbound).at(-1);
    if (!state.messages.some(row => row.igsid === igsid)) throw nobody;
    if (!inbound || Date.now() - inbound.at > (tag ? 7 : 1) * 86_400_000) throw outside;
  }
  const id = messageId(state);
  state.messages.push({ id, igsid, inbound: false, text: message.text, at: Date.now() });
  return { recipient_id: igsid, message_id: id };
}

function instagram(state: State, method: "GET" | "POST", url: URL, input: unknown) {
  const { version, node, edge } = graphRoute(url.pathname);
  const params = url.searchParams;
  const fields = params.get("fields");
  const owner = socialExamples.instagram.accountId;
  const account = node === "me" || node === owner;
  const post = state.posts.instagram.has(node);
  if (method === "POST") {
    if (account && edge === "messages" && !url.search) return send(state, input);
    if (edge === "replies" && !url.search && [...state.posts.instagram.values()].some(rows => rows.some(row => row.commentId === node))) {
      return reply(state, "instagram", node, S.decodeUnknownSync(instagramReply, { onExcessProperty: "error" })(input).message);
    }
    throw unsupported("post", node);
  }
  if (node === "me" && !edge && params.size === 1 && fields === "instagram_business_account") {
    return { instagram_business_account: { id: owner } };
  }
  if (account && !edge) {
    if ([...params.keys()].some(key => key !== "fields") || params.getAll("fields").length > 1) throw invalidParameter();
    return pick({
      id: owner, user_id: owner, username: "workshop", name: "Workshop", account_type: "BUSINESS",
      media_count: state.posts.instagram.size, followers_count: 0, follows_count: 0, ig_id: 1000000000 + Number(owner),
      profile_picture_url: socialExamples.instagram.imageUrl, has_profile_pic: true, biography: "Hands-on workshops.",
      website: "https://workshop.example",
    }, (fields ?? "id").split(","), "ShadowIGUser");
  }
  if (account && edge === "conversations") return conversations(state, params);
  if (post && !edge && params.size === 1 && fields === "id,owner,username,is_comment_enabled") {
    return { id: node, owner: { id: owner }, username: "workshop", is_comment_enabled: true };
  }
  if (post && edge === "comments") {
    const token = params.get("after");
    requireRequest(params.size === (token === null ? 2 : 3) && fields === commentFields);
    return page(state, "instagram", node, params.get("limit"), url.origin, token, version);
  }
  const thread = state.messages.find(row => conversationId(row.igsid) === node);
  if (thread && !edge && params.size <= 1) return conversationView(state, thread.igsid, fields ?? "id,updated_time");
  const message = state.messages.find(row => row.id === node);
  if (message && !edge && params.size <= 1) return messageView(message, (fields ?? "id,created_time").split(","));
  throw unsupported("get", node);
}

function reply(state: State, channel: Channel, commentId: string, text: string) {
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
  if (channel === "instagram") return json(res, instagram(state, "POST", url, await read(req)));
  requireRequest(url.pathname === "/youtube/v3/comments" && url.search === "?part=snippet");
  const { snippet } = S.decodeUnknownSync(youtubeReply, { onExcessProperty: "error" })(await read(req));
  json(res, reply(state, channel, snippet.parentId, snippet.textOriginal));
}

export async function startCommunityEmulator(port = 0) {
  if (port !== 0 && (!Number.isSafeInteger(port) || port < 1024 || port > 65535)) throw new Error("Invalid community emulator port");
  const state: State = { posts: { youtube: new Map(), instagram: new Map() }, fixtures: new Set(), replies: [], messages: [], privateReplies: new Set(), sequence: 900000000000 };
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
    void handle(state, origin, req, res).catch((error: unknown) => json(res, error instanceof GraphError ? error.body : {}, 400));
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
