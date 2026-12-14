import { createHash, type Hash } from "node:crypto";
import { Schema as S } from "effect";
import { sha256 as xDigest } from "./shared.ts";
import { xId } from "./social-ids.ts";

const scenario = S.Literals([
  "success","immediate","pending","ready-later","failed","expired","switched","protected",
  "lost-append","lost-finalize","lost-post","delayed","wrong-key","wrong-type","wrong-account","wrong-caption",
  "wrong-size","wrong-id","extra-media","stale","missing-metrics","wrong-suffix","unknown-status",
]);
const size = S.Int.check(S.isBetween({minimum:24,maximum:16_777_216}));
const digest = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const count = S.Int.check(S.isBetween({minimum:0, maximum:Number.MAX_SAFE_INTEGER}));
const init = S.Struct({media_category:S.Literal("tweet_video"), media_type:S.Literal("video/mp4"), total_bytes:size});
const chunk = S.Struct({media:S.NonEmptyString, segment_index:count});
const publish = S.Struct({
  text:S.NonEmptyString.check(S.isTrimmed(),S.isMaxLength(280)),
  media:S.Struct({media_ids:S.Tuple([xId])}),
});
const job = S.Struct({
  id:xId, total:size, received:count, segments:count, statusReads:count, lookups:count,
  assetHash:S.optionalKey(digest), postId:S.optionalKey(xId), textHash:S.optionalKey(digest),
  created:S.optionalKey(count),
});
type Job = { -readonly [K in keyof typeof job.Type]:typeof job.Type[K] };
export const xVideoState = S.Struct({mode:scenario, jobs:S.Array(job)});
const strict = {onExcessProperty:"error"} as const;
const limit = 1024 * 1024;

function valid(value:unknown):asserts value {
  if (!value) throw new Error("Invalid X video rehearsal request");
}

export function xVideoEmulator(owner:string, sample:string, input:unknown, seed?:typeof xVideoState.Type) {
  const mode = S.decodeUnknownSync(scenario)(seed?.mode ?? input);
  const jobs = new Map<string,Job>();
  const posts = new Map<string,Job>();
  const streams = new Map<string,Hash>();
  function state(item:Job) {
    if (mode === "failed") return "failed";
    if (mode === "pending" || (mode === "ready-later" && item.statusReads < 4)) return "in_progress";
    if (mode !== "immediate" && !item.statusReads) return "pending";
    return "succeeded";
  }
  for (const saved of seed?.jobs ?? []) {
    const item = {...saved};
    valid(!jobs.has(item.id) && item.received <= item.total && item.segments === Math.ceil(item.received/limit));
    valid(item.received === item.total || item.received % limit === 0);
    valid(item.assetHash ? item.received === item.total : !item.statusReads);
    jobs.set(item.id,item);
    if (item.postId) {
      valid(item.assetHash && item.textHash && item.created && item.created <= Date.now()+60_000 &&
        state(item) === "succeeded" && !posts.has(item.postId));
      posts.set(item.postId,item);
    } else valid(!item.textHash && !item.created && !item.lookups);
  }
  const account = () => ({
    data:{id:mode === "switched" && jobs.size ? "909" : owner, protected:mode === "protected"},
  });
  function initialize(id:string, value:unknown) {
    const {total_bytes} = S.decodeUnknownSync(init,strict)(value);
    valid(!jobs.has(id));
    jobs.set(id,{id,total:total_bytes,received:0,segments:0,statusReads:0,lookups:0});
    streams.set(id,createHash("sha256"));
    return {data:{id,media_key:"13_"+id,expires_after_secs:86400}};
  }
  function append(id:string, value:unknown) {
    const {media,segment_index} = S.decodeUnknownSync(chunk,strict)(value);
    const item = jobs.get(id);
    const stream = streams.get(id);
    valid(item && stream && !item.assetHash && item.segments === segment_index && item.received < item.total);
    const bytes = Buffer.from(media,"base64");
    valid(bytes.toString("base64") === media && bytes.length === Math.min(limit,item.total-item.received));
    if (!item.segments) valid(bytes.toString("latin1",4,8) === "ftyp");
    stream.update(bytes);
    item.received += bytes.length;
    item.segments++;
    if (mode === "lost-append") return {};
    return {data:{expires_at:Math.floor(Date.now()/1000)+86400}};
  }
  function progress(item:Job) {
    const key = "13_"+item.id;
    const processing_info = {state:mode === "unknown-status" ? "waiting" : state(item),check_after_secs:0};
    return {data:{
      id:mode === "wrong-id" ? item.id+"0" : item.id,media_key:key,expires_after_secs:mode === "expired" ? 0 : 86400,
      size:item.total + (mode === "wrong-size" ? 1 : 0),...(mode === "immediate" && !item.statusReads ? {} : {processing_info}),
    }};
  }
  function finalize(id:string) {
    const item = jobs.get(id);
    const stream = streams.get(id);
    valid(item && stream && !item.assetHash && item.received === item.total);
    item.assetHash = stream.digest("hex");
    streams.delete(id);
    if (mode === "lost-finalize") return {};
    return progress(item);
  }
  function status(id:string) {
    const item = jobs.get(id);
    valid(item?.assetHash);
    item.statusReads++;
    return progress(item);
  }
  function create(postId:string,value:unknown) {
    const {text,media} = S.decodeUnknownSync(publish,strict)(value);
    const item = jobs.get(media.media_ids[0]);
    valid(item?.assetHash && !item.postId && state(item) === "succeeded" && !posts.has(postId));
    item.postId = postId;
    item.created = Date.now();
    item.textHash = xDigest(text);
    posts.set(postId,item);
    if (mode === "lost-post") return {};
    return {data:{id:postId, edit_history_tweet_ids:[postId], ...(text === sample ? {text} : {})}};
  }
  function lookup(postId:string) {
    const item = posts.get(postId);
    valid(item?.created && item.textHash && item.assetHash);
    item.lookups++;
    if (mode === "delayed" && item.lookups === 1) return {};
    const key = "13_"+item.id;
    const other = "13_"+postId;
    const link = "https://t.co/demoVideo";
    const typed = item.textHash === xDigest(sample);
    const caption = mode === "wrong-caption" ? {text:"Different copy"} : typed ?
      {text:sample + " " + link,entities:{urls:[{url:link,media_key:mode === "wrong-suffix" ? other : key}]}} :
      {rehearsal_text_sha256:item.textHash};
    return {
      data:{
        id:postId,edit_history_tweet_ids:[postId],author_id:mode === "wrong-account" ? "909" : owner,...caption,
        created_at:new Date(item.created - (mode === "stale" ? 86_400_000 : 0)).toISOString(),
        attachments:{media_keys:mode === "extra-media" ? [key,other] : [key]},
        public_metrics:mode === "missing-metrics" ? {impression_count:999} :
          {like_count:8,reply_count:0,retweet_count:3,quote_count:4,impression_count:999},
      },
      includes:{media:[{
        media_key:mode === "wrong-key" ? other : key,type:mode === "wrong-type" ? "photo" : "video",
        rehearsal_video_sha256:item.assetHash,...(mode === "missing-metrics" ? {} : {public_metrics:{view_count:67}}),
      }]},
    };
  }
  const history = () => [...jobs.values()].map(item => ({...item}));
  return {account,initialize,append,finalize,status,create,lookup,history,has:(id:string)=>posts.has(id),
    snapshot:()=>({mode,jobs:history()})};
}
