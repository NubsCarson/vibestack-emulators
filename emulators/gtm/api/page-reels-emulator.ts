import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Schema as S } from "effect";
import { socialExamples } from "./social-fixtures.ts";
import { numberId } from "./social-ids.ts";

const owner = socialExamples.facebook.accountId;
const scenarioSchema = S.Literals([
  "success", "failed-start", "lost-start", "ambiguous-start", "wrong-upload-url", "failed-upload", "lost-upload",
  "failed-finish", "lost-finish", "ambiguous-finish", "non-page", "wrong-owner", "switched", "switched-after-upload",
  "pending", "ready-later", "ready-only", "failed", "unknown", "unpublished", "delayed", "wrong-id",
  "wrong-caption", "wrong-video", "wrong-account", "stale", "future", "missing-insights", "duplicate-insights",
  "wrong-insights", "zero-insights", "late-insights", "revoked-insights", "generic-views", "negative-plays",
  "redirect-upload", "duplicate-finish", "foreign-upload-url", "conflicting-status",
  "owner-auth", "upload-auth", "read-auth", "retry-auth", "insights-auth", "refresh-auth",
  "unfinished", "caption-later", "lost-finish-processing", "processing-wrong-caption", "missing-media", "double-caption",
  "short-transfer", "alternate-count", "double-count", "changed-time", "stalled-upload", "stalled-insights",
]);
export type PageReelsScenario = typeof scenarioSchema.Type;
const strict = { onExcessProperty: "error" } as const;
const startForm = S.Struct({ upload_phase: S.Literal("start") });
const finishForm = S.Struct({
  upload_phase: S.Literal("finish"), video_state: S.Literal("PUBLISHED"), video_id: numberId,
  description: S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(5000)),
});
const maxSequence = 99_999_999_999;
const maxJobs = 256;
const counter = S.Int.check(S.isBetween({ minimum: 0, maximum: maxSequence }));
const videoSize = S.Int.check(S.isBetween({ minimum: 24, maximum: 16_777_216 }));
const digest = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const jobSchema = S.Struct({
  id: numberId, size: S.optionalKey(videoSize), videoDigest: S.optionalKey(digest), captionDigest: S.optionalKey(digest),
  timestamp: S.optionalKey(S.String.check(S.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/))),
  lookups: counter, insightReads: counter,
});
const snapshotSchema = S.Struct({
  version: S.Literal(1), sequence: counter, mode: scenarioSchema, jobs: S.Array(jobSchema).check(S.isMaxLength(maxJobs)),
});
type Job = { -readonly [K in keyof typeof jobSchema.Type]: typeof jobSchema.Type[K] };

function valid(value: unknown): asserts value {
  if (!value) throw new Error("Invalid Page Reels rehearsal request");
}

function next(sequence: number) {
  return sequence + (String(sequence + 1) === owner ? 2 : 1);
}

function insightLimit(mode: PageReelsScenario, lookups: number) {
  if (mode === "pending" || mode === "failed" || mode === "unknown" || mode === "ready-only" || mode === "unpublished") return 0;
  if (mode === "unfinished" || mode === "lost-finish-processing" || mode === "processing-wrong-caption" || mode === "stalled-upload") return 0;
  if (mode === "retry-auth" || mode === "caption-later") return Math.max(0, lookups - 2);
  if (mode === "missing-media" || mode === "double-caption" || mode === "short-transfer" || mode === "double-count") {
    return Math.max(0, lookups - 1);
  }
  return mode === "ready-later" || mode === "delayed" || mode === "read-auth" ? Math.max(0, lookups - 1) : lookups;
}

function restore(sequence: number, seed: unknown, scenario: unknown) {
  try {
    const saved = S.decodeUnknownSync(snapshotSchema, strict)(
      seed === undefined ? { version: 1, sequence, mode: scenario, jobs: [] } : seed,
    );
    const jobs = new Map<string, Job>();
    let previous = 0;
    for (const job of saved.jobs) {
      valid(saved.mode !== "failed-start" && saved.mode !== "owner-auth" && job.id !== owner && (!previous || String(next(previous)) === job.id));
      valid(!!job.size === !!job.videoDigest && !!job.timestamp === !!job.captionDigest);
      valid(!job.videoDigest || (saved.mode !== "failed-upload" && saved.mode !== "upload-auth"));
      if (job.timestamp) {
        valid(job.videoDigest && saved.mode !== "failed-finish" && saved.mode !== "unfinished" &&
          new Date(job.timestamp).toISOString() === job.timestamp &&
          Date.parse(job.timestamp) <= Date.now() + 60_000);
      } else valid(!job.lookups || (saved.mode === "unfinished" && job.videoDigest));
      valid(job.insightReads <= insightLimit(saved.mode, job.lookups));
      jobs.set(job.id, { ...job });
      previous = Number(job.id);
    }
    valid(!previous || previous === saved.sequence);
    return { mode: saved.mode, sequence: saved.sequence, jobs };
  } catch {
    throw new Error("Invalid Page Reels rehearsal state or scenario.");
  }
}

function send(res: ServerResponse, body: object, status = 200) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function read(req: IncomingMessage, length: number, consume: (bytes: Buffer) => void) {
  valid(String(length) === req.headers["content-length"]);
  let size = 0;
  for await (const part of req) {
    valid(Buffer.isBuffer(part));
    size += part.length;
    valid(size <= length);
    consume(part);
  }
  valid(req.complete && size === length);
}

async function readForm(req: IncomingMessage) {
  valid(/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(req.headers["content-type"] ?? ""));
  const length = Number(req.headers["content-length"]);
  valid(Number.isSafeInteger(length) && length > 0 && length <= 49_152);
  const parts: Buffer[] = [];
  await read(req, length, part => parts.push(part));
  const body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(parts));
  const form = new URLSearchParams(body);
  const fields = Object.fromEntries(form);
  valid(form.size === Object.keys(fields).length && form.toString() === body);
  return fields;
}

async function readVideo(req: IncomingMessage) {
  const size = S.decodeUnknownSync(videoSize)(Number(req.headers.file_size));
  valid(req.headers["content-type"] === "application/octet-stream" && req.headers.offset === "0" &&
    String(size) === req.headers.file_size);
  const hash = createHash("sha256");
  let header = Buffer.alloc(0);
  await read(req, size, part => {
    if (header.length < 8) header = Buffer.concat([header, part.subarray(0, 8 - header.length)]);
    hash.update(part);
  });
  valid(header.toString("latin1", 4, 8) === "ftyp");
  return { size, videoDigest: hash.digest("hex") };
}

function status(mode: PageReelsScenario, reads: number, size: number) {
  if (reads === 1 && (mode === "caption-later" || mode === "lost-finish-processing" || mode === "processing-wrong-caption")) {
    return { video_status: "processing", processing_phase: { status: "in_progress" } };
  }
  if (mode === "pending" || (mode === "ready-later" && reads === 1)) return { video_status: "processing" };
  if (mode === "failed") return { video_status: "error" };
  if (mode === "unknown") return { video_status: "unknown" };
  if (mode === "ready-only") return { video_status: "ready" };
  return {
    video_status: "ready",
    ...(mode === "short-transfer" ? { uploading_phase: { status: "complete", bytes_transferred: reads === 1 ? size - 1 : size } } : {}),
    ...(mode === "alternate-count" ? { uploading_phase: { status: "complete", bytes_transfered: size } } : {}),
    ...(mode === "double-count" && reads === 1 ?
      { uploading_phase: { status: "complete", bytes_transferred: size, bytes_transfered: size - 1 } } : {}),
    ...(mode === "conflicting-status" ? { processing_phase: { status: "error" } } : {}),
    publishing_phase: { status: "complete", publish_status: mode === "unpublished" ? "unpublished" : "published" },
  };
}

function lookup(res: ServerResponse, mode: PageReelsScenario, job: Job, text: string | undefined) {
  if (mode === "unfinished" && job.videoDigest && !job.timestamp) {
    valid(job.lookups < maxSequence);
    job.lookups++;
    return send(res, { id: job.id, from: { id: owner }, status: { video_status: "processing" },
      created_time: new Date().toISOString(), rehearsal_video_sha256: job.videoDigest });
  }
  if (!job.timestamp || !job.videoDigest || !job.size) return send(res, {}, 404);
  valid(job.lookups < maxSequence);
  job.lookups++;
  if ((mode === "delayed" || mode === "retry-auth") && job.lookups === 1) return send(res, {}, 404);
  if ((mode === "read-auth" && job.lookups === 1) || (mode === "retry-auth" && job.lookups === 2)) {
    res.writeHead(401, { "content-type": "text/plain" });
    return res.end();
  }
  const first = job.lookups === 1;
  const absent = (mode === "caption-later" && job.lookups <= 2) || (mode === "lost-finish-processing" && first);
  const wrong = mode === "wrong-caption" || (mode === "processing-wrong-caption" && first);
  const caption = absent ? {} : wrong ? { description: "Changed " + (text ?? "") } :
    text === undefined ? { rehearsal_description_sha256: job.captionDigest } : { description: text };
  const other = (job.videoDigest.startsWith("0") ? "1" : "0") + job.videoDigest.slice(1);
  send(res, {
    id: mode === "wrong-id" ? job.id + "1" : job.id,
    from: { id: mode === "wrong-account" ? owner + "1" : owner },
    status: status(mode, job.lookups, job.size), ...caption,
    ...(mode === "double-caption" && first ? { rehearsal_description_sha256: job.captionDigest } : {}),
    created_time: mode === "stale" ? "2000-01-01T00:00:00.000Z" :
      mode === "future" ? "2999-01-01T00:00:00.000Z" :
      mode === "changed-time" && !first ? new Date(Date.parse(job.timestamp) + 1000).toISOString() : job.timestamp,
    ...(mode === "missing-media" && first ? {} : { rehearsal_video_sha256: mode === "wrong-video" ? other : job.videoDigest }),
  });
}

function stall(res: ServerResponse) {
  res.writeHead(200, { "content-type": "application/json" });
  res.write("{");
}

function insights(res: ServerResponse, mode: PageReelsScenario, job: Job) {
  valid(job.insightReads < insightLimit(mode, job.lookups));
  job.insightReads++;
  if (mode === "stalled-insights" && job.insightReads === 1) return stall(res);
  if (mode === "insights-auth" && job.insightReads === 1) {
    return send(res, { error: { type: "OAuthException", code: 190 } }, 400);
  }
  if (mode === "refresh-auth" && job.insightReads === 2) {
    res.setHeader("www-authenticate", 'Bearer error="invalid_token"');
    return send(res, {}, 403);
  }
  if (mode === "missing-insights" || (mode === "revoked-insights" && job.insightReads > 1)) return send(res, {}, 403);
  if (mode === "late-insights" && job.insightReads === 1) return send(res, { data: [] });
  const name = mode === "generic-views" ? "total_video_views" : "blue_reels_play_count";
  const id = mode === "wrong-insights" ? job.id + "1" : job.id;
  const metric = {
    id: id + "/video_insights/" + name + "/lifetime", name, period: "lifetime",
    values: [{ value: mode === "zero-insights" ? 0 : mode === "negative-plays" ? -1 : 83 }],
  };
  send(res, { data: mode === "duplicate-insights" ? [metric, metric] : [metric] });
}

const commonHeaders = new Set([
  "host", "authorization", "content-length", "content-type", "accept", "accept-encoding", "accept-language",
  "connection", "user-agent", "sec-fetch-mode", "cache-control", "pragma",
]);

export async function startPageReelsEmulator(port = 0, sequence = 100000, seed?: unknown, scenario: unknown = "success") {
  if (port !== 0 && (!Number.isSafeInteger(port) || port < 1024 || port > 65535)) throw new Error("Invalid Page Reels emulator port");
  const state = restore(sequence, seed, scenario);
  const { jobs, mode } = state;
  const texts = new Map<string, string>();
  const counts = { accounts: 0, starts: 0, uploads: 0, finishes: 0, lookups: 0, insights: 0 };
  const instance = randomBytes(16).toString("hex");
  let origin = "";

  function query(path: string, res: ServerResponse) {
    if (path === "/v27.0/me?fields=id,category") {
      counts.accounts++;
      if (mode === "owner-auth") return send(res, {}, 401);
      const changed = mode === "wrong-owner" || (mode === "switched" && jobs.size > 0) ||
        (mode === "switched-after-upload" && [...jobs.values()].some(job => job.videoDigest));
      return send(res, { id: changed ? owner + "1" : owner, ...(mode === "non-page" ? {} : { category: "Studio" }) });
    }
    const id = path.split(/[/?]/)[2];
    const job = jobs.get(id);
    if (!job) return send(res, {}, 404);
    if (path === "/v27.0/" + id + "?fields=status,created_time,from,id,description") {
      counts.lookups++;
      return lookup(res, mode, job, texts.get(id));
    }
    valid(path === "/v27.0/" + id + "/video_insights?metric=blue_reels_play_count");
    counts.insights++;
    insights(res, mode, job);
  }

  async function mutate(req: IncomingMessage, res: ServerResponse) {
    const fields = await readForm(req);
    if (fields.upload_phase === "start") {
      S.decodeUnknownSync(startForm, strict)(fields);
      counts.starts++;
      if (mode === "failed-start") return send(res, {}, 400);
      const value = next(state.sequence);
      valid(jobs.size < maxJobs && value <= maxSequence);
      state.sequence = value;
      const id = String(value);
      jobs.set(id, { id, lookups: 0, insightReads: 0 });
      if (mode === "lost-start") return res.destroy();
      const host = mode === "foreign-upload-url" ? "https://example.invalid" : origin;
      const upload_url = host + "/video-upload/v27.0/" + (mode === "wrong-upload-url" ? id + "1" : id);
      return send(res, { video_id: id, upload_url, ...(mode === "ambiguous-start" ? { id: id + "1" } : {}) });
    }
    const { video_id, description } = S.decodeUnknownSync(finishForm, strict)(fields);
    counts.finishes++;
    const job = jobs.get(video_id);
    valid(job?.videoDigest && !job.timestamp);
    if (mode === "failed-finish" || mode === "unfinished") return send(res, {}, 400);
    job.timestamp = new Date().toISOString();
    job.captionDigest = createHash("sha256").update(description).digest("hex");
    texts.set(video_id, description);
    if (mode === "lost-finish" || mode === "lost-finish-processing") return res.destroy();
    if (mode === "duplicate-finish") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end('{"success":false,"success":true}');
    }
    send(res, { success: true, ...(mode === "ambiguous-finish" ? { id: video_id + "1" } : {}) });
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const path = req.url ?? "";
    const upload = /^\/video-upload\/v27\.0\/([1-9]\d{0,10})$/.exec(path);
    valid("http://" + req.headers.host === origin);
    for (const [name, values] of Object.entries(req.headersDistinct)) {
      valid(values?.length === 1 && (commonHeaders.has(name) || (upload && (name === "offset" || name === "file_size"))));
    }
    if (req.method === "GET") {
      valid(!upload && (req.headers["content-length"] ?? "0") === "0" && req.headers["content-type"] === undefined);
      if (path === "/health") return send(res, { service: "page-reels" });
    }
    const expected = (upload ? "OAuth " : "Bearer ") + "rehearsal-page-reels";
    if (req.headers.authorization !== expected) return send(res, {}, 401);
    if (req.method === "GET") return query(path, res);
    valid(req.method === "POST");
    if (upload) {
      counts.uploads++;
      const job = jobs.get(upload[1]);
      valid(job);
      const video = await readVideo(req);
      valid(!job.videoDigest);
      if (mode === "upload-auth") return send(res, {}, 401);
      if (mode === "failed-upload") return send(res, {}, 400);
      if (mode === "redirect-upload") {
        res.setHeader("location",origin+path);
        return send(res, {}, 307);
      }
      Object.assign(job, video);
      if (mode === "lost-upload") return res.destroy();
      if (mode === "stalled-upload") return stall(res);
      return send(res, { success: true });
    }
    valid(path === "/v27.0/me/video_reels");
    await mutate(req, res);
  }

  const server = createServer({ requestTimeout: 15000, headersTimeout: 5000 }, (req, res) => {
    res.setHeader("x-emulator-instance", instance);
    void handle(req, res).catch(() => send(res, {}, 400));
  });
  server.maxConnections = 32;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing Page Reels rehearsal address");
  origin = "http://127.0.0.1:" + address.port;
  const close = () => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
  const history = () => [...jobs.values()].map(job => ({ ...job }));
  const snapshot = (): typeof snapshotSchema.Type => ({ version: 1, sequence: state.sequence, mode, jobs: history() });
  return { origin, close, history, snapshot, requests: () => ({ ...counts }) };
}
