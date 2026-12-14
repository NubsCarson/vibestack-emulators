import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Schema as S } from "effect";
import { parse, requireThat } from "./shared.ts";
import { linkedinExample } from "./social-fixtures.ts";

const modes = S.Literals([
  "success", "ugc", "encoded", "account-mismatch", "read-denied", "write-denied", "rate-limit", "redirect",
  "lost", "malformed", "duplicate-id", "conflicting-id", "read-unavailable", "author-mismatch", "receipt-mismatch",
  "text-mismatch", "old", "pending", "restricted", "sponsored", "edited", "targeted",
  "analytics-denied", "sparse", "wrong-target", "wrong-metric", "double-count", "invalid-count",
]);
const maximum = 99_999_999_999;
const sequence = S.Int.check(S.isBetween({ minimum: 0, maximum }));
const item = S.Struct({
  serial: S.Int.check(S.isBetween({ minimum: 1, maximum })),
  kind: S.Literals(["share", "ugcPost"]), createdAt: S.Int.check(S.isGreaterThan(0)),
  digest: S.String.check(S.isPattern(/^[a-f0-9]{64}$/)),
});
const stored = S.Struct({
  service: S.Literal("linkedin"), version: S.Literal(1), sequence, posts: S.Array(item).check(S.isMaxLength(1000)),
});
const owner = "urn:li:person:" + linkedinExample.accountId;
const authors = [owner, "urn:li:organization:" + linkedinExample.organizationId];
const empty = S.optionalKey(S.Array(S.Unknown).check(S.isMaxLength(0)));
const postUrn = S.String.check(S.isPattern(/^urn:li:(?:share|ugcPost):[1-9]\d{0,18}$/));
const distribution = S.Struct({ feedDistribution: S.Literal("MAIN_FEED"), targetEntities: empty, thirdPartyDistributionChannels: empty });
const textPost = S.Struct({
  author: S.String.check(S.isPattern(/^urn:li:(?:person:[\w-]{1,100}|organization:[1-9]\d{0,18})$/)),
  lifecycleState: S.Literal("PUBLISHED"), visibility: S.Literals(["PUBLIC", "CONNECTIONS", "LOGGED_IN", "CONTAINER"]),
  commentary: S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(3000)), distribution,
  isReshareDisabledByAuthor: S.optionalKey(S.Boolean),
  container: S.optionalKey(S.String.check(S.isPattern(/^urn:li:[A-Za-z]{1,40}:[\w-]{1,100}$/))),
  contentLandingPage: S.optionalKey(S.String.check(S.isPattern(/^https?:\/\/[^\s/?#]{1,253}(?:[/?#]\S{0,2000})?$/))),
  contentCallToActionLabel: S.optionalKey(S.Literals([
    "APPLY", "DOWNLOAD", "VIEW_QUOTE", "LEARN_MORE", "SIGN_UP", "SUBSCRIBE", "REGISTER", "JOIN", "ATTEND", "REQUEST_DEMO",
    "SEE_MORE", "BUY_NOW", "SHOP_NOW",
  ])),
  reshareContext: S.optionalKey(S.Struct({ parent: postUrn })),
  lifecycleStateInfo: S.optionalKey(S.Struct({ isEditedByAuthor: S.optionalKey(S.Boolean) })),
});
const unsimulated = ["content", "adContext"];
type Posted = { author: string; visibility: string; locked: boolean; root?: string; extras: object };

class Refusal extends Error {
  readonly status: number;
  readonly body: object;
  constructor(status: number, body: object) {
    super("LinkedIn refusal");
    this.status = status;
    this.body = body;
  }
}
const refuse = (status: number, code: string, message: string) => new Refusal(status, { status, code, message });

function decodePost(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw refuse(400, "ILLEGAL_ARGUMENT", "Request body could not be converted to data map");
  }
  const entries = new Map(Object.entries(input));
  const nested = entries.get("distribution");
  const inner = nested && typeof nested === "object" && !Array.isArray(nested) ? new Map(Object.entries(nested)) : new Map<string, unknown>();
  const unknown = [
    ...[...entries.keys()].filter(key => !(key in textPost.fields) && !unsimulated.includes(key)).map(key => "/" + key),
    ...[...inner.keys()].filter(key => !(key in distribution.fields)).map(key => "/distribution/" + key),
  ];
  if (unknown.length) {
    throw new Refusal(403, { serviceErrorCode: 100, status: 403,
      message: "Unpermitted fields present in REQUEST_BODY: Data Processing Exception while processing fields [" + unknown.join(", ") + "]" });
  }
  const skipped = [
    ...unsimulated.filter(key => entries.has(key)).map(key => "/" + key),
    ...(inner.get("feedDistribution") === "NONE" ? ["/distribution/feedDistribution"] : []),
    ...["targetEntities", "thirdPartyDistributionChannels"].filter(key => {
      const list = inner.get(key);
      return Array.isArray(list) && list.length > 0;
    }).map(key => "/distribution/" + key),
  ];
  if (skipped.length) throw refuse(422, "UNPROCESSABLE_ENTITY", skipped[0] + " is not simulated");
  for (const [name, field] of Object.entries(textPost.fields)) {
    const value = entries.get(name);
    if (S.decodeUnknownOption(S.Struct({ [name]: field }))(entries.has(name) ? { [name]: value } : {})._tag === "Some") continue;
    if (!entries.has(name)) throw refuse(400, "MISSING_FIELD", "/" + name + " is required");
    if (name === "commentary" && typeof value === "string" && !value.trim()) throw refuse(400, "INVALID_VALUE_BLANK_FIELD", "/commentary cannot be blank");
    if (name === "commentary" && typeof value === "string" && value.length > 3000) {
      throw refuse(400, "FIELD_LENGTH_TOO_LONG", "/commentary length exceeds the allowed maximum of 3000");
    }
    throw refuse(400, "INVALID_VALUE_FOR_FIELD", "/" + name + " cannot be set to the given value");
  }
  const post = parse(textPost, input);
  if (post.visibility === "CONTAINER" && !post.container) throw refuse(422, "UNPROCESSABLE_ENTITY", "/visibility CONTAINER requires /container");
  return post;
}
const preflight = /^\/rest\/posts\?author=(urn%3Ali%3A(?:person|organization)%3A[\w-]+)&q=author&count=1&fields=id,author$/;
const reader = /^\/rest\/posts\/(urn%3Ali%3A(?:share|ugcPost)%3A[1-9]\d{0,18})\?viewContext=READER$/;
const analytics = /^\/rest\/memberCreatorPostAnalytics\?q=entity&entity=\((share|ugc):(urn%3Ali%3A(share|ugcPost)%3A[1-9]\d{0,18})\)&queryType=(COMMENT|RESHARE)&aggregation=TOTAL$/;

type Item = typeof item.Type;
type Mode = typeof modes.Type;

function receipt(row: Item) {
  return "urn:li:" + row.kind + ":71000000" + String(row.serial).padStart(11, "0");
}

function initial(first: number, seed: unknown, scenario: unknown) {
  try {
    const mode = parse(modes, scenario);
    const current = seed === undefined ? { sequence: parse(sequence, first), posts: [] } : parse(stored, seed);
    const posts = new Map<string, Item>();
    for (const [index, entry] of current.posts.entries()) {
      if (entry.serial !== current.sequence - current.posts.length + index + 1 || entry.createdAt > Date.now() + 60000) {
        throw new Error("Invalid post snapshot");
      }
      posts.set(receipt(entry), entry);
    }
    return {
      mode, posts, sequence: current.sequence, text: new Map<string, string>(), posted: new Map<string, Posted>(),
      requests: Array<string>(),
    };
  } catch {
    throw new Error("Invalid LinkedIn rehearsal state or scenario.");
  }
}
type State = ReturnType<typeof initial>;

function reply(res: ServerResponse, status: number, data: object = {}) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

function log(state: State, step: string) {
  if (state.requests.length >= 1024) state.requests.shift();
  state.requests.push(step);
}

async function body(req: IncomingMessage) {
  const size = Number(req.headers["content-length"]);
  if (req.headers["content-type"] !== "application/json" || !Number.isInteger(size) || size < 2 || size > 16384) {
    throw refuse(400, "ILLEGAL_ARGUMENT", "Request body could not be converted to data map");
  }
  const bytes = Buffer.alloc(size);
  const chunks: AsyncIterable<unknown> = req;
  let length = 0;
  for await (const chunk of chunks) {
    requireThat(Buffer.isBuffer(chunk) && chunk.length + length <= size, "Invalid post");
    length += chunk.copy(bytes, length);
  }
  requireThat(req.complete && length === size, "Invalid post");
  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw refuse(400, "ILLEGAL_ARGUMENT", "Request body could not be converted to data map");
  }
  const post = decodePost(input);
  const { commentary, author, visibility, isReshareDisabledByAuthor = false, reshareContext } = post;
  const extras = Object.fromEntries(Object.entries(post).filter(([key]) => ["container", "contentLandingPage", "contentCallToActionLabel"].includes(key)));
  const reserved = "\\|{}[]()<>#*_~";
  const little = () => refuse(400, "INVALID_VALUE_FOR_FIELD", "/commentary must be little text with reserved characters escaped");
  if (/[@＠\p{Cs}\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(commentary.replaceAll("\n", ""))) throw little();
  for (let index = 0; index < commentary.length; index++) {
    if (commentary[index] === "\\") {
      index++;
      if (index >= commentary.length || !reserved.includes(commentary[index])) throw little();
    } else if (reserved.includes(commentary[index])) throw little();
  }
  return { text: commentary, author, visibility, locked: isReshareDisabledByAuthor, reshareContext, extras };
}

async function createPost(state: State, version: string, req: IncomingMessage, res: ServerResponse) {
  const { text, author, visibility, locked, reshareContext, extras } = await body(req);
  const { mode } = state;
  log(state, "post");
  if (!authors.includes(author)) {
    return reply(res, 403, {
      status: 403, serviceErrorCode: 100, code: "ACCESS_DENIED",
      message: "Not enough permissions to access: partnerApiPostsExternal.CREATE." + version.replace(".", "").padEnd(8, "01"),
    });
  }
  if (mode === "write-denied") return reply(res, 403);
  if (mode === "rate-limit" || state.sequence >= maximum || state.posts.size >= 1000) return reply(res, 429);
  if (mode === "redirect") {
    res.writeHead(307, { Location: "/rest/posts" });
    res.end();
    return;
  }
  const row: Item = {
    serial: ++state.sequence, kind: mode === "ugc" ? "ugcPost" : "share",
    createdAt: Date.now(), digest: createHash("sha256").update(text).digest("hex"),
  };
  const id = receipt(row);
  state.posts.set(id, row);
  state.text.set(id, text);
  const root = reshareContext && (state.posted.get(reshareContext.parent)?.root ?? reshareContext.parent);
  state.posted.set(id, { author, visibility, locked, root, extras: { ...extras, ...(root ? { reshareContext: { ...reshareContext, root } } : {}) } });
  if (mode === "lost") {
    res.destroy();
    return;
  }
  const header = mode === "encoded" ? encodeURIComponent(id) : mode === "malformed" ? id + "/invalid" :
    mode === "duplicate-id" ? [id, "urn:li:share:1"] : id;
  res.writeHead(201, { "x-restli-id": header });
  res.end(mode === "conflicting-id" ? JSON.stringify({ id: "urn:li:share:1" }) : undefined);
}

function postView(state: State, id: string, res: ServerResponse) {
  log(state, "read");
  const row = state.posts.get(id);
  if (!row) return reply(res, 404);
  const { mode } = state;
  if (mode === "read-unavailable") return reply(res, 503);
  const commentary = mode === "text-mismatch" ? "Different text" : state.text.get(id);
  const posted = state.posted.get(id);
  const createdAt = row.createdAt - (mode === "old" ? 3600000 : 0);
  reply(res, 200, {
    id: mode === "receipt-mismatch" ? "urn:li:share:1" : id,
    author: mode === "author-mismatch" ? "urn:li:person:another-member" : posted?.author ?? owner,
    ...(commentary ? { commentary } : { rehearsal_commentary_sha256: row.digest }),
    lifecycleState: mode === "pending" ? "PUBLISH_REQUESTED" : "PUBLISHED", createdAt, publishedAt: createdAt,
    visibility: mode === "restricted" ? "CONNECTIONS" : posted?.visibility ?? "PUBLIC", lastModifiedAt: createdAt,
    isReshareDisabledByAuthor: posted?.locked ?? false, lifecycleStateInfo: { isEditedByAuthor: mode === "edited" },
    distribution: { feedDistribution: "MAIN_FEED", thirdPartyDistributionChannels: [], targetEntities: mode === "targeted" ? [{}] : [] },
    ...posted?.extras, ...(mode === "sponsored" ? { adContext: { isDsc: true } } : {}),
  });
}

function totals(mode: Mode, key: string, id: string, metric: string, res: ServerResponse) {
  if (mode === "analytics-denied") return reply(res, 403);
  const count = mode === "invalid-count" ? -1 : metric === "COMMENT" ? 3 : 0;
  const metricType = mode === "wrong-metric" ? "RESHARE" :
    metric === "COMMENT" ? { "com.linkedin.adsexternalapi.memberanalytics.v1.CreatorPostAnalyticsMetricTypeV1": metric } : metric;
  const row = { count, metricType, targetEntity: { [key]: mode === "wrong-target" ? "urn:li:share:1" : id } };
  const elements = mode === "sparse" && metric === "COMMENT" ? [] : mode === "double-count" ? [row, row] : [row];
  reply(res, 200, { elements, paging: { count: 10, start: 0, links: [] } });
}

async function handle(state: State, origin: string, req: IncomingMessage, res: ServerResponse) {
  requireThat(req.headersDistinct.host?.length === 1 && "http://" + req.headers.host === origin && req.url &&
    !["origin", "cookie", "proxy-authorization", "transfer-encoding", "content-encoding"].some(name => name in req.headers), "Invalid request");
  if (req.method === "GET" && req.url === "/health") return reply(res, 200, { service: "professional" });
  if (req.headersDistinct.authorization?.length !== 1 || req.headers.authorization !== "Bearer rehearsal-linkedin") {
    return reply(res, 401);
  }
  requireThat(req.headers["x-restli-protocol-version"] === "2.0.0", "Missing protocol version");
  if (req.method === "GET" && req.url === "/v2/me?projection=(id)") {
    log(state, "member");
    return reply(res, 200, { id: state.mode === "account-mismatch" ? "another-member" : linkedinExample.accountId });
  }
  const version = req.headersDistinct["linkedin-version"]?.join(",");
  if (version === undefined) {
    return reply(res, 400, {
      status: 400, code: "VERSION_MISSING",
      message: "A version must be present. Please specify a version by adding the LinkedIn-Version header.",
    });
  }
  const release = /^(\d{4})(0[1-9]|1[0-2])(?:\.\d{2})?$/.exec(version);
  const now = new Date();
  const age = release ? (now.getUTCFullYear() - Number(release[1])) * 12 + now.getUTCMonth() + 1 - Number(release[2]) : -1;
  if (!release || age < 0 || age > 12) {
    return reply(res, 426, {
      status: 426, code: "NONEXISTENT_VERSION",
      message: "Requested version " + (/^\d{6,8}(?:\.\d{2})?$/.test(version) ? version.replace(".", "").padEnd(8, "01") + " " : "") + "is not active",
    });
  }
  if (req.method === "POST" && req.url === "/rest/posts") return createPost(state, version, req, res);
  if (req.method !== "GET") return reply(res, 405);
  const listing = preflight.exec(req.url);
  if (listing) {
    log(state, "preflight");
    const author = decodeURIComponent(listing[1]);
    if (state.mode === "read-denied" || !authors.includes(author)) return reply(res, 403);
    const id = [...state.posts.keys()].filter(key => (state.posted.get(key)?.author ?? owner) === author).at(-1);
    return reply(res, 200, { elements: id ? [{ id, author }] : [] });
  }
  const lookup = reader.exec(req.url);
  if (lookup) return postView(state, decodeURIComponent(lookup[1]), res);
  const query = analytics.exec(req.url);
  if (query) {
    const [, key, encoded, kind, metric] = query;
    const id = decodeURIComponent(encoded);
    requireThat(key === (kind === "ugcPost" ? "ugc" : "share") && state.posts.has(id), "Invalid analytics target");
    log(state, metric);
    return totals(state.mode, key, id, metric, res);
  }
  reply(res, 404);
}

export async function startProfessionalEmulator(port = 0, sequence = 100000, seed?: unknown, scenario: unknown = "success") {
  requireThat(port === 0 || (Number.isSafeInteger(port) && port >= 1024 && port <= 65535), "Invalid LinkedIn rehearsal port");
  const state = initial(sequence, seed, scenario);
  let origin = "";
  const instance = randomBytes(16).toString("hex");
  const server = createServer({ headersTimeout: 5000, requestTimeout: 10000, maxHeaderSize: 16384 }, (req, res) => {
    if (req.url === "/health") res.setHeader("x-emulator-instance",instance);
    void handle(state, origin, req, res).catch((error: unknown) =>
      error instanceof Refusal ? reply(res, error.status, error.body) : reply(res, 400));
  });
  server.maxConnections = 32;
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  requireThat(address && typeof address !== "string", "Missing LinkedIn rehearsal address");
  origin = "http://127.0.0.1:" + String(address.port);
  return {
    origin,
    history: () => [...state.requests],
    snapshot: (): typeof stored.Type => ({
      service: "linkedin", version: 1, sequence: state.sequence, posts: [...state.posts.values()].map(entry => ({ ...entry })),
    }),
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
      state.text.clear();
      state.posted.clear();
    }),
  };
}
