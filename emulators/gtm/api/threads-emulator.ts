import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Schema as S } from "effect";
import { numberId } from "./social-ids.ts";
import { threadsExample } from "./social-fixtures.ts";
import { copy, validText } from "./threads-text.ts";

const owner = threadsExample.accountId;
const scenarioSchema = S.Literals([
  "success", "pending", "ready-later", "rejected", "expired", "published", "unknown", "conflict",
  "switched", "lost", "ambiguous", "same-id", "delayed", "wrong-account", "wrong-text", "wrong-media",
  "wrong-type", "stale", "future", "partial-insights", "missing-insights", "duplicate-insights",
]);
const createForm = S.Struct({ media_type: S.Literal("TEXT"), text: copy });
const publishForm = S.Struct({ creation_id: numberId });
const maxSequence = 99_999_999_999;
const counter = S.Int.check(S.isBetween({ minimum: 0, maximum: maxSequence }));
const jobSchema = S.Struct({
  id: numberId, mediaId: S.optionalKey(numberId),
  textDigest: S.String.check(S.isPattern(/^[a-f0-9]{64}$/)),
  timestamp: S.String.check(S.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)),
  status: S.Literals(["IN_PROGRESS", "FINISHED", "ERROR", "EXPIRED", "PUBLISHED", "UNKNOWN"]),
  statusReads: counter, lookups: counter, insightReads: counter,
});
const snapshotSchema = S.Struct({
  version: S.Literal(1), mode: scenarioSchema, sequence: counter, jobs: S.Array(jobSchema),
});
type Job = { -readonly [K in keyof typeof jobSchema.Type]: typeof jobSchema.Type[K] };
type Mode = typeof scenarioSchema.Type;
type State = {
  mode: Mode; sequence: number; jobs: Map<string, Job>; posts: Map<string, Job>; texts: Map<string, string>;
};

function requireRequest(value: unknown): asserts value {
  if (!value) throw new Error("Invalid Threads rehearsal request");
}

function initial(mode: Mode, reads: number): Job["status"] {
  if (mode === "pending" || (mode === "ready-later" && reads < 2)) return "IN_PROGRESS";
  if (mode === "rejected") return "ERROR";
  if (mode === "expired") return "EXPIRED";
  if (mode === "published") return "PUBLISHED";
  if (mode === "unknown") return "UNKNOWN";
  return "FINISHED";
}

function restore(sequence: number, seed: unknown, scenario: unknown): State {
  try {
    const saved = S.decodeUnknownSync(snapshotSchema, { onExcessProperty: "error" })(
      seed === undefined ? { version: 1, sequence, mode: scenario, jobs: [] } : seed,
    );
    const state: State = { mode: saved.mode, sequence: saved.sequence, jobs: new Map(), posts: new Map(), texts: new Map() };
    const used = new Set<string>();
    function claim(id: string) {
      requireRequest(id !== owner && Number(id) <= saved.sequence && !used.has(id));
      used.add(id);
    }
    for (const row of saved.jobs) {
      claim(row.id);
      const job = { ...row };
      requireRequest(new Date(job.timestamp).toISOString() === job.timestamp);
      requireRequest(!job.insightReads || job.lookups > 0);
      if (job.mediaId) {
        claim(job.mediaId);
        requireRequest(Number(job.mediaId) > Number(job.id) && job.statusReads >= 1 &&
          initial(state.mode, job.statusReads) === "FINISHED" && job.status === "PUBLISHED");
        state.posts.set(job.mediaId, job);
      } else {
        requireRequest(!job.lookups && job.status === initial(state.mode, job.statusReads));
      }
      state.jobs.set(job.id, job);
    }
    return state;
  } catch {
    throw new Error("Invalid Threads rehearsal state or scenario.");
  }
}

function next(state: State) {
  if (state.sequence + 1 === Number(owner)) state.sequence++;
  requireRequest(state.sequence < maxSequence);
  return String(++state.sequence);
}

function json(res: ServerResponse, data: object, status = 200) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

async function readForm(req: IncomingMessage) {
  requireRequest(req.headersDistinct["content-type"]?.length === 1 &&
    /^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(req.headers["content-type"] ?? ""));
  const length = Number(req.headers["content-length"]);
  requireRequest(Number.isSafeInteger(length) && length > 0 && length <= 8192);
  let size = 0;
  const parts: Buffer[] = [];
  for await (const part of req) {
    requireRequest(Buffer.isBuffer(part));
    size += part.length;
    requireRequest(size <= length);
    parts.push(part);
  }
  requireRequest(req.complete && size === length);
  const body = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts));
  const form = new URLSearchParams(body);
  const data = Object.fromEntries(form);
  requireRequest(form.size === Object.keys(data).length && form.toString() === body);
  return data;
}

function create(state: State, form: unknown) {
  const { text } = S.decodeUnknownSync(createForm, { onExcessProperty: "error" })(form);
  requireRequest(validText(text));
  const id = next(state);
  state.jobs.set(id, {
    id, textDigest: createHash("sha256").update(text).digest("hex"), status: initial(state.mode, 0),
    timestamp: new Date().toISOString(), statusReads: 0, lookups: 0, insightReads: 0,
  });
  state.texts.set(id, text);
  return { id };
}

function publish(state: State, form: unknown, res: ServerResponse) {
  const { creation_id } = S.decodeUnknownSync(publishForm, { onExcessProperty: "error" })(form);
  const job = state.jobs.get(creation_id);
  requireRequest(job && job.statusReads && job.status === "FINISHED" && !job.mediaId);
  const id = next(state);
  job.mediaId = id;
  job.status = "PUBLISHED";
  job.timestamp = new Date().toISOString();
  state.posts.set(id, job);
  if (state.mode === "lost") {
    res.destroy();
    return;
  }
  if (state.mode === "ambiguous") return json(res, { id, media_id: id + "1" });
  json(res, { id: state.mode === "same-id" ? job.id : id });
}

function lookup(state: State, job: Job, id: string) {
  const { mode } = state;
  job.lookups++;
  if (mode === "delayed" && job.lookups === 1) return {};
  const text = state.texts.get(job.id);
  const content = mode === "wrong-text" ? { text: "Unreviewed change" } :
    text === undefined ? { rehearsal_text_sha256: job.textDigest } : { text };
  return {
    id: mode === "wrong-media" ? id + "1" : id,
    owner: { id: mode === "wrong-account" ? owner + "1" : owner },
    media_type: mode === "wrong-type" ? "IMAGE" : "TEXT_POST", ...content,
    timestamp: mode === "stale" ? "2000-01-01T00:00:00+0000" :
      mode === "future" ? "2999-01-01T00:00:00Z" : job.timestamp,
  };
}

function query(state: State, route: string, res: ServerResponse) {
  if (route === "/v1.0/me?fields=id") {
    return json(res, { id: state.mode === "switched" && state.jobs.size ? owner + "1" : owner });
  }
  const id = route.split(/[/?]/)[2];
  if (route === "/v1.0/" + id + "?fields=id,status") {
    const job = state.jobs.get(id);
    requireRequest(job);
    job.statusReads++;
    if (!job.mediaId) job.status = initial(state.mode, job.statusReads);
    return json(res, { id: state.mode === "conflict" ? id + "1" : id, status: job.status });
  }
  const job = state.posts.get(id);
  requireRequest(job);
  if (route === "/v1.0/" + id + "?fields=id,owner,text,media_type,timestamp") return json(res, lookup(state, job, id));
  requireRequest(route === "/v1.0/" + id + "/insights?metric=views,likes,replies,shares" && job.lookups > 0);
  job.insightReads++;
  if (state.mode === "missing-insights") return json(res, {}, 403);
  const counts = { views: 83, likes: 7, replies: 0, shares: 2 };
  const data = Object.entries(counts).map(([name, value]) => ({
    id: id + "/insights/" + name + "/lifetime", name, period: "lifetime",
    ...(state.mode === "partial-insights" && name === "shares" ? {} : { values: [{ value }] }),
  }));
  if (state.mode === "duplicate-insights") data.push(data[0]);
  json(res, { data });
}

async function handle(state: State, origin: string, req: IncomingMessage, res: ServerResponse) {
  requireRequest(req.headersDistinct.host?.length === 1 && "http://" + req.headers.host === origin &&
    req.headers.origin === undefined && !req.headers.cookie && !req.headers["transfer-encoding"] && req.url && req.url.startsWith("/"));
  const url = new URL(req.url, origin);
  requireRequest(url.origin === origin && req.url === url.pathname + url.search);
  if (req.method === "GET" && req.url === "/health") return json(res, { service: "threads" });
  if (req.headersDistinct.authorization?.length !== 1 || req.headers.authorization !== "Bearer rehearsal-threads") {
    return json(res, {}, 401);
  }
  if (req.method === "GET") {
    requireRequest(Number(req.headers["content-length"] ?? 0) === 0);
    return query(state, req.url, res);
  }
  requireRequest(req.method === "POST");
  const form = await readForm(req);
  if (req.url === "/v1.0/" + owner + "/threads") return json(res, create(state, form));
  requireRequest(req.url === "/v1.0/" + owner + "/threads_publish");
  publish(state, form, res);
}

export async function startThreadsEmulator(port = 0, sequence = 100000, seed?: unknown, scenario: unknown = "success") {
  if (port !== 0 && (!Number.isSafeInteger(port) || port < 1024 || port > 65535)) throw new Error("Invalid Threads emulator port");
  const state = restore(sequence, seed, scenario);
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
  if (!address || typeof address === "string") throw new Error("Missing Threads rehearsal address");
  origin = "http://127.0.0.1:" + address.port;
  const close = () => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
  const history = () => [...state.jobs.values()].map(job => ({ ...job }));
  const snapshot = (): typeof snapshotSchema.Type => ({ version: 1, mode: state.mode, sequence: state.sequence, jobs: history() });
  return { origin, close, snapshot, history };
}
