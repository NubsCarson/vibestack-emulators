import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Schema as S } from "effect";
import { image, packet, pinDigest, publicLink } from "./pins-content.ts";
import { pinsExample } from "./social-fixtures.ts";
import { parse } from "./shared.ts";
import { numberId } from "./social-ids.ts";

const { accountId, boardId } = pinsExample;
const username = "field_notes_rehearsal";
const faults = S.Literals([
  "success", "wrong-account", "wrong-owner", "wrong-board", "secret", "ad-only", "unauthorized", "rate-limit", "rejected",
  "lost", "ambiguous", "delayed", "switched", "wrong-id", "wrong-author", "wrong-text", "wrong-image", "stale",
  "missing-metrics", "unrelated-metrics", "zero-comments",
]);
export type PinsFault = typeof faults.Type;
const maximum = 99_999_999_999;
const counter = S.Int.check(S.isBetween({ minimum:0, maximum }));
const record = S.Struct({
  id:numberId, digest:S.String.check(S.isPattern(/^[a-f0-9]{64}$/)),
  createdAt:S.Int.check(S.isBetween({ minimum:1, maximum:8_640_000_000_000_000 })), reads:counter, measurements:counter,
});
const state = S.Struct({ version:S.Literal(1), sequence:counter, fault:faults, posts:S.Array(record).check(S.isMaxLength(1000)) });
const form = S.Struct({
  board_id:S.Literal(boardId), title:S.NonEmptyString, description:S.NonEmptyString, alt_text:S.NonEmptyString, link:S.NonEmptyString,
  media_source:S.Struct({ source_type:S.Literal("image_base64"), content_type:S.Literals(["image/jpeg","image/png"]), data:S.NonEmptyString }),
});

function valid(value:unknown):asserts value {
  if (!value) throw new Error("Invalid Pin rehearsal request");
}

function restore(sequence:number, seed:unknown, fault:unknown) {
  try {
    const value = S.decodeUnknownSync(state, {onExcessProperty:"error"})(
      seed === undefined ? {version:1, sequence, fault, posts:[]} : seed);
    const posts = new Map<string, typeof record.Type>();
    let previous = 0;
    for (const post of value.posts) {
      valid(post.id !== accountId && post.id !== boardId && Number(post.id) > previous && Number(post.id) <= value.sequence &&
        post.measurements <= post.reads && post.createdAt <= Date.now() + 60000);
      previous = Number(post.id);
      posts.set(post.id, post);
    }
    valid(!previous || previous === value.sequence);
    return { sequence:value.sequence, mode:value.fault, posts };
  } catch { throw new Error("Invalid Pin rehearsal state or scenario."); }
}

function send(res:ServerResponse, data:object, status = 200) {
  res.writeHead(status, { "content-type":"application/json", "cache-control":"no-store" });
  res.end(JSON.stringify(data));
}

type Fixture = Pick<typeof form.Type, "title" | "description" | "alt_text" | "link">;

function fictional(copy: Fixture) {
  return /^Rehearsal (?:blue|white|black|amber) (?:palette|sample|swatch)$/.test(copy.title) &&
    /^(?:Blue|White|Black|Amber) (?:sample square|studio swatch)$/.test(copy.alt_text) &&
    /^Rehearsal (?:studio|gallery|museum) (?:workshop|tour|class) [1-9]\d{0,2}\.$/.test(copy.description) &&
    /^https:\/\/(?:studio|gallery|museum)\.example\/$/.test(copy.link);
}

async function upload(req:IncomingMessage) {
  const length = Number(req.headers["content-length"]);
  valid(Number.isSafeInteger(length) && length > 0 && length <= 12 * 1024 * 1024 &&
    req.headersDistinct["content-type"]?.length === 1 && /^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers["content-type"] ?? ""));
  const chunks:Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    valid(Buffer.isBuffer(chunk));
    size += chunk.length;
    valid(size <= length);
    chunks.push(chunk);
  }
  valid(req.complete && size === length);
  const body:unknown = JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(Buffer.concat(chunks)));
  const { board_id, title, alt_text, description, link, media_source } = S.decodeUnknownSync(form, {onExcessProperty:"error"})(body);
  const bytes = Buffer.from(media_source.data, "base64");
  valid(media_source.content_type === (bytes[0] === 0x89 ? "image/png" : "image/jpeg"));
  const data = parse(packet, { channel:"pinterest", accountId, boardId:board_id, title, altText:alt_text, text:description, link,
    original:true, imageBase64:media_source.data, assetHash:createHash("sha256").update(bytes).digest("hex") });
  publicLink(data.link);
  image(data);
  const digest = pinDigest(data);
  const copy = { title, description, alt_text, link };
  return { digest, copy: fictional(copy) ? copy : undefined };
}

export async function startPinsEmulator(port = 0, sequence = 100000, seed?:unknown, fault:PinsFault = "success") {
  valid(port === 0 || (Number.isSafeInteger(port) && port >= 1024 && port <= 65535));
  const saved = restore(sequence, seed, fault);
  const { mode, posts } = saved;
  const copies = new Map<string, Fixture>();
  const instance = randomBytes(16).toString("hex");
  let origin = "";
  async function handle(req:IncomingMessage, res:ServerResponse) {
    valid(req.headersDistinct.host?.length === 1 && "http://" + req.headers.host === origin &&
      req.headers.origin === undefined && req.headers.cookie === undefined && !req.headers["transfer-encoding"]);
    const path = req.url ?? "";
    if (req.method === "GET") valid(Number(req.headers["content-length"] ?? 0) === 0);
    if (req.method === "GET" && path === "/health") {
      res.setHeader("x-emulator-instance", instance);
      return send(res, {service:"pins"});
    }
    if (req.headersDistinct.authorization?.length !== 1 || req.headers.authorization !== "Bearer rehearsal-pinterest" ||
      mode === "unauthorized") return send(res, {}, 401);
    if (req.method === "POST") {
      valid(path === "/v5/pins");
      const { digest, copy } = await upload(req);
      if (mode === "rejected" || mode === "rate-limit") return send(res, {}, mode === "rejected" ? 400 : 429);
      valid(posts.size < 1000 && saved.sequence < maximum);
      const next = String(saved.sequence + 1);
      if (next === accountId || next === boardId) saved.sequence++;
      const id = String(++saved.sequence);
      posts.set(id, { id, digest, createdAt:Date.now(), reads:0, measurements:0 });
      if (copy) copies.set(id, copy);
      if (mode === "lost") { res.destroy(); return; }
      return send(res, mode === "ambiguous" ? { id, pin_id:id + "1" } : { id }, 201);
    }
    valid(req.method === "GET");
    if (path === "/v5/user_account") {
      const switched = mode === "wrong-account" || (mode === "switched" && posts.size > 0);
      return send(res, { id:switched ? "107" : accountId, username });
    }
    if (path === "/v5/boards/" + boardId) return send(res, {
      id:mode === "wrong-board" ? "502" : boardId, name:"Studio palette", privacy:mode === "secret" ? "SECRET" : "PUBLIC",
      owner:{username:mode === "wrong-owner" ? "other_creator" : username}, is_ads_only:mode === "ad-only",
    });
    const match = /^\/v5\/pins\/([1-9]\d{0,29})(\?pin_metrics=true)?$/.exec(path);
    valid(match);
    const row = posts.get(match[1]);
    if (!row) return send(res, {}, 404);
    const measure = !!match[2];
    posts.set(row.id, { ...row, reads:row.reads + 1, measurements:row.measurements + Number(measure) });
    if (mode === "delayed" && row.reads === 0) return send(res, {}, 404);
    const pin_metrics = {
      "90d":{ impression:63, pin_click:4, comment:11 },
      lifetime_metrics:{ impression:150, reaction:19, clickthrough:7, save:6,
        ...(mode === "unrelated-metrics" ? {} : { comment:mode === "zero-comments" ? 0 : 3 }) },
    };
    return send(res, {
      id:mode === "wrong-id" ? row.id + "1" : row.id, board_id:boardId, board_owner:{username},
      created_at:new Date(mode === "stale" ? 1 : row.createdAt).toISOString(), is_owner:mode !== "wrong-author",
      is_standard:true, has_been_promoted:false, is_removable:false, parent_pin_id:null,
      media:{media_type:mode === "wrong-image" ? "video" : "image"}, rehearsal_sha256:row.digest,
      ...(row.digest === pinDigest(pinsExample) ? { title:pinsExample.title, description:pinsExample.text,
        alt_text:pinsExample.altText, link:pinsExample.link } : copies.get(row.id)),
      ...(mode === "wrong-text" ? { title:"Unreviewed title" } : {}),
      ...(measure && mode !== "missing-metrics" ? { pin_metrics } : {}),
    });
  }
  const server = createServer({ requestTimeout:15000, headersTimeout:5000 }, (req, res) => {
    void handle(req, res).catch(() => send(res, {}, 400));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Pin rehearsal unavailable");
  origin = "http://127.0.0.1:" + address.port;
  const history = () => [...posts.values()].map(row => ({ ...row }));
  const snapshot = ():typeof state.Type => ({ version:1, sequence:saved.sequence, fault:mode, posts:history() });
  const close = () => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
    copies.clear();
  });
  return { origin, close, snapshot, history };
}
