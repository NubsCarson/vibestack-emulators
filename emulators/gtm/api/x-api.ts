import { Schema as S } from "effect";
import { ApiError, sha256 } from "./shared.ts";
import { xMessages, xOwner, xTweets, xUsers } from "./x-fixtures.ts";

const problems = "https://api.twitter.com/2/problems/";
const digits = /^[0-9]{1,19}$/;
const handleName = /^[A-Za-z0-9_]{1,15}$/;
export const xUnauthorized = { title: "Unauthorized", type: "about:blank", status: 401, detail: "Unauthorized" };
const invalid = (...errors: object[]) => new ApiError(400, { errors, title: "Invalid Request",
  detail: "One or more parameters to your request was invalid.", type: problems + "invalid-request" });
const forbidden = (detail: string) => new ApiError(403, { detail, type: "about:blank", title: "Forbidden", status: 403 });
const unreadable = (resource: "tweet" | "user", parameter: string, value: string, hidden = false) => ({
  value, detail: hidden ? "Sorry, you are not authorized to see the " + (resource === "tweet" ? "Tweet" : "User") +
    " with " + parameter + ": [" + value + "]." : "Could not find " + resource + " with " + parameter + ": [" + value + "].",
  title: hidden ? "Authorization Error" : "Not Found Error", resource_type: resource, parameter, resource_id: value,
  type: problems + (hidden ? "not-authorized-for-resource" : "resource-not-found"),
});

const lists: Record<string, readonly string[]> = Object.fromEntries(Object.entries({
  "tweet.fields": "article,attachments,author_id,card_uri,community_id,context_annotations,conversation_id,created_at," +
    "display_text_range,edit_controls,edit_history_tweet_ids,entities,geo,id,in_reply_to_user_id,lang,media_metadata," +
    "non_public_metrics,note_tweet,organic_metrics,possibly_sensitive,promoted_metrics,public_metrics,referenced_tweets," +
    "reply_settings,scopes,source,suggested_source_links,suggested_source_links_with_counts,text,withheld",
  "user.fields": "affiliation,confirmed_email,connection_status,created_at,description,entities,id,is_identity_verified," +
    "location,most_recent_tweet_id,name,parody,pinned_tweet_id,profile_banner_url,profile_image_url,protected," +
    "public_metrics,receives_your_dm,subscription,subscription_type,url,username,verified,verified_followers_count," +
    "verified_type,withheld",
  "media.fields": "alt_text,duration_ms,height,media_key,non_public_metrics,organic_metrics,preview_image_url," +
    "promoted_metrics,public_metrics,type,url,variants,width",
  "poll.fields": "duration_minutes,end_datetime,id,options,voting_status",
  "place.fields": "contained_within,country,country_code,full_name,geo,id,name,place_type",
  "dm_event.fields": "attachments,created_at,dm_conversation_id,entities,event_type,id,participant_ids,referenced_tweets,sender_id,text",
  "tweet": "article.cover_media,article.media_entities,attachments.media_keys,attachments.media_source_tweet," +
    "attachments.poll_ids,author_id,edit_history_tweet_ids,entities.mentions.username,entities.note.mentions.username," +
    "geo.place_id,in_reply_to_user_id,referenced_tweets.id,referenced_tweets.id.attachments.media_keys,referenced_tweets.id.author_id",
  "user": "affiliation.user_id,most_recent_tweet_id,pinned_tweet_id",
  "dm": "attachments.media_keys,participant_ids,referenced_tweets.id,sender_id",
  "exclude": "replies,retweets",
  "event_types": "MessageCreate,ParticipantsJoin,ParticipantsLeave",
  "sort_order": "recency,relevancy",
}).map(([key, value]) => [key, value.split(",")]));
const scopes = {
  tweet: ["tweet.fields", "user.fields", "media.fields", "poll.fields", "place.fields"],
  user: ["user.fields", "tweet.fields"], dm: ["dm_event.fields", "user.fields", "tweet.fields", "media.fields"],
} as const;
const timeline = ["since_id", "until_id", "start_time", "end_time"];
type Kind = keyof typeof scopes;

function options(url: URL, kind: Kind, extra: readonly string[] = [], page?: readonly [number, number, number]) {
  const allowed = ["expansions", ...scopes[kind], ...extra, ...(page ? ["max_results", "pagination_token"] : [])];
  const errors: object[] = [];
  const seen = new Map<string, Set<string>>();
  for (const [name, value] of url.searchParams) {
    if (!allowed.includes(name)) {
      errors.push({ parameters: { [name]: [value] }, message: "The query parameter [" + name + "] is not one of [" + allowed.join(",") + "]" });
      continue;
    }
    const list = lists[name === "expansions" ? kind : name];
    const values = value.split(",");
    for (const item of list ? values : []) if (!list.includes(item)) errors.push({ parameters: { [name]: [item] },
      message: "The `" + name + "` query parameter value [" + item + "] is not one of [" + list.join(",") + "]" });
    seen.set(name, new Set(values));
  }
  for (const name of ["since_id", "until_id"]) {
    const value = url.searchParams.get(name);
    if (value !== null && !digits.test(value)) errors.push(mismatch(name, value, digits));
  }
  for (const name of ["start_time", "end_time"]) {
    const value = url.searchParams.get(name);
    if (value !== null && !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) {
      errors.push({ parameters: { [name]: [value] }, message: "Invalid '" + name + "':'" + value + "'." });
    }
  }
  const raw = url.searchParams.get("max_results");
  const max = page && raw !== null ? Number(raw) : page?.[2] ?? 100;
  if (page && raw !== null && (!/^\d+$/.test(raw) || max < page[0] || max > page[1])) errors.push({ parameters: { max_results: [raw] },
    message: "The `max_results` query parameter value [" + raw + "] is not between " + page[0] + " and " + page[1] });
  if (errors.length) throw invalid(...errors);
  return { fields: (name: string) => seen.get(name) ?? new Set<string>(), expand: seen.get("expansions") ?? new Set<string>(), max, url };
}
type Options = ReturnType<typeof options>;

const mismatch = (name: string, value: string, pattern: RegExp) => ({ parameters: { [name]: [value] },
  message: "The `" + name + "` query parameter value [" + value + "] does not match " + pattern.source });
function id(name: string, value: string, pattern = digits) {
  if (!pattern.test(value)) throw invalid(mismatch(name, value, pattern));
  return value;
}
function many(url: URL, name: string, pattern: RegExp) {
  const value = url.searchParams.get(name);
  if (!value) throw invalid({ parameters: { [name]: [] }, message: "The `" + name + "` query parameter can not be empty" });
  const values = value.split(",");
  if (values.length > 100) throw invalid({ parameters: { [name]: [value] }, message: "The `" + name + "` query parameter value has more than 100 items" });
  for (const item of values) id(name, item, pattern);
  return values;
}
const jsonType = (value: unknown) => value === null ? "null" : Array.isArray(value) ? "array" :
  Number.isInteger(value) ? "integer" : typeof value;
function body<T>(schema: S.Decoder<T>, input: unknown) {
  try {
    return S.decodeUnknownSync(schema, { onExcessProperty: "error" })(input);
  } catch (cause) {
    const [problem = "", at = ""] = cause instanceof Error ? cause.message.split("\n") : [];
    const keys = [...at.matchAll(/\[(?:"((?:[^"\\]|\\.)*)"|(\d+))\]/g)].map(([, key, index]) => key === undefined ? Number(index) : key);
    const found = keys.reduce<unknown>((value, key) => value && typeof value === "object" ? Reflect.get(value, key) : undefined, input);
    const path = "$" + keys.map(key => typeof key === "number" ? "[" + key + "]" : "." + key).join("");
    const expected = /^Expected (string|number|boolean|array|object)$/.exec(problem)?.[1];
    const choices = /^Expected ("[^"]*"(?: \| "[^"]*")*)$/.exec(problem)?.[1];
    throw invalid({ message: path + ": " + (problem === "Expected no excess property"
      ? "is not defined in the schema and the schema does not allow additional properties"
      : problem === "Missing key" ? "is missing but it is required"
        : expected ? jsonType(found) + " found, " + expected + " expected"
          : choices ? "does not have a value in the enumeration [" + choices.replaceAll('"', "").split(" | ").join(", ") + "]"
            : problem || "is invalid") });
  }
}

const text = S.optionalKey(S.String);
const flag = S.optionalKey(S.Boolean);
const settings = S.optionalKey(S.Literals(["following", "mentionedUsers", "subscribers", "verified"]));
const tweetBody = S.Struct({
  text, card_uri: text, community_id: text, direct_message_deep_link: text, quote_tweet_id: text, reply_settings: settings,
  for_super_followers_only: flag, made_with_ai: flag, nullcast: flag, paid_partnership: flag, share_with_followers: flag,
  geo: S.optionalKey(S.Struct({ place_id: S.String })),
  media: S.optionalKey(S.Struct({ media_ids: S.Array(S.String), tagged_user_ids: S.optionalKey(S.Array(S.String)),
    description: text, title: text, embeddable: flag, preview_media_id: text,
    call_to_actions: S.optionalKey(S.Record(S.String, S.Unknown)) })),
  poll: S.optionalKey(S.Struct({ options: S.Array(S.String), duration_minutes: S.Number, reply_settings: settings })),
  reply: S.optionalKey(S.Struct({ in_reply_to_tweet_id: S.String, exclude_reply_user_ids: S.optionalKey(S.Array(S.String)),
    auto_populate_reply_metadata: flag })),
});
const messageBody = S.Struct({ text: S.optionalKey(S.String), attachments: S.optionalKey(S.Array(S.Struct({ media_id: S.String }))) });

type Metrics = { retweet_count: number; reply_count: number; like_count: number; quote_count: number; bookmark_count: number; impression_count: number };
type Reference = { type: "replied_to" | "quoted" | "retweeted"; id: string };
type Tweet = {
  id: string; text?: string; textHash?: string; author_id: string; created_at: string; conversation_id: string; order: number; base: Metrics;
  in_reply_to_user_id?: string; referenced_tweets?: Reference[]; reply_settings: string; deleted?: boolean; nullcast?: boolean;
  attachments?: { media_keys?: string[]; poll_ids?: string[] }; poll?: { id: string; options: readonly string[]; duration_minutes: number };
};
type Message = { id: string; text?: string; sender_id: string; dm_conversation_id: string; created_at: string; media_keys?: string[] };
export type XHooks = {
  account: () => { id: string; protected: boolean };
  mint: () => string;
  posted: (id: string) => void;
  video: (id: string, body: { text: string; media: { media_ids: readonly string[] } }) => { data?: object };
  media: (id: string) => boolean;
};

const narrow = [[0, 4351], [8192, 8205], [8208, 8223], [8242, 8247]];
const urls = /https?:\/\/\S+/g;
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
function weighted(value: string) {
  let length = 0;
  for (const { segment } of graphemes.segment(value.normalize("NFC").replace(urls, "x".repeat(23)))) {
    length += /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment) ? 2 : Array.from(segment, char => char.codePointAt(0) ?? 0)
      .reduce((sum, code) => sum + (narrow.some(([low, high]) => code >= low && code <= high) ? 1 : 2), 0);
  }
  return length;
}

const fixtureMetrics = { retweet_count: 3, reply_count: 0, like_count: 12, quote_count: 1, bookmark_count: 2, impression_count: 480 };
const owned = (id: string) => id === xOwner.id;

export type RetainXText = (text: string) => boolean;

export function xApi(base: Metrics, start = Date.now(), retainText: RetainXText = () => true) {
  const users = new Map(xUsers.map(user => [user.id, user]));
  const named = (name: string) => xUsers.find(user => user.username.toLowerCase() === name.toLowerCase());
  const tweets = new Map<string, Tweet>();
  const likes = new Set<string>();
  const follows = new Set<string>();
  const pending = new Set<string>();
  const retweets = new Map<string, string>();
  const messages: Message[] = [];
  let order = 0;
  const at = (hours: number) => new Date(Math.floor(start / 1000) * 1000 - hours * 3_600_000).toISOString();
  for (const item of xTweets) {
    const parent = item.replyTo ? tweets.get(item.replyTo) : undefined;
    tweets.set(item.id, { id: item.id, text: item.text, author_id: item.author, created_at: at(item.hoursAgo), order: order++,
      conversation_id: parent?.conversation_id ?? item.id, base: fixtureMetrics, reply_settings: "everyone",
      ...(parent ? { in_reply_to_user_id: parent.author_id, referenced_tweets: [{ type: "replied_to" as const, id: parent.id }] } : {}) });
  }
  for (const item of xMessages) messages.push({ id: item.id, text: item.text, sender_id: item.sender,
    dm_conversation_id: conversation(item.sender), created_at: at(item.hoursAgo) });

  function conversation(other: string) {
    return [xOwner.id, other].sort((a, b) => BigInt(a) < BigInt(b) ? -1 : 1).join("-");
  }
  const visible = (tweet?: Tweet): tweet is Tweet =>
    !!tweet && !tweet.deleted && (!users.get(tweet.author_id)?.protected || owned(tweet.author_id));
  const live = () => [...tweets.values()].filter(visible);
  const references = (tweet: Tweet, type: Reference["type"]) =>
    live().filter(item => item.referenced_tweets?.some(ref => ref.type === type && ref.id === tweet.id)).length;

  function entities(value: string) {
    const found: Record<string, object[]> = {};
    const offset = (index: number) => Array.from(value.slice(0, index)).length;
    const patterns = [["mentions", /(?<![\w@])@(\w{1,15})/g], ["hashtags", /(?<![\w#])#(\w+)/g], ["urls", /https?:\/\/\S+/g]] as const;
    for (const [kind, pattern] of patterns) for (const match of value.matchAll(pattern)) {
      const start = offset(match.index);
      const end = start + Array.from(match[0]).length;
      const user = kind === "mentions" ? named(match[1]) : undefined;
      (found[kind] ??= []).push(kind === "mentions" ? { start, end, username: match[1], ...(user ? { id: user.id } : {}) }
        : kind === "hashtags" ? { start, end, tag: match[1] }
          : { start, end, url: match[0], expanded_url: match[0], display_url: match[0].replace(/^https?:\/\//, "") });
    }
    return Object.keys(found).length ? found : undefined;
  }
  const pick = (all: Record<string, unknown>, fields: Set<string>, always: readonly string[]) =>
    Object.fromEntries(Object.entries(all).filter(([key, value]) => value !== undefined && (always.includes(key) || fields.has(key))));

  function tweetView(tweet: Tweet, fields: Set<string>) {
    const created = Date.parse(tweet.created_at);
    return pick({
      id: tweet.id, text: tweet.text, edit_history_tweet_ids: [tweet.id], author_id: tweet.author_id, created_at: tweet.created_at,
      conversation_id: tweet.conversation_id, in_reply_to_user_id: tweet.in_reply_to_user_id, referenced_tweets: tweet.referenced_tweets,
      reply_settings: tweet.reply_settings, attachments: tweet.attachments, entities: entities(tweet.text ?? ""), lang: "en",
      possibly_sensitive: false, display_text_range: [0, Array.from(tweet.text ?? "").length],
      edit_controls: { edits_remaining: 5, is_edit_eligible: !tweet.poll, editable_until: new Date(created + 3_600_000).toISOString() },
      public_metrics: { ...tweet.base, like_count: tweet.base.like_count + (likes.has(tweet.id) ? 1 : 0),
        retweet_count: tweet.base.retweet_count + references(tweet, "retweeted"),
        reply_count: tweet.base.reply_count + references(tweet, "replied_to"),
        quote_count: tweet.base.quote_count + references(tweet, "quoted") },
    }, fields, ["id", "text", "edit_history_tweet_ids"]);
  }
  function userView(user: typeof xUsers[number], fields: Set<string>) {
    const authored = live().filter(tweet => tweet.author_id === user.id).sort(newest);
    const mine = owned(user.id);
    return pick({
      id: user.id, name: user.name, username: user.username, created_at: user.created_at, description: user.description,
      location: user.location, protected: user.protected, verified: false, verified_type: "none",
      profile_image_url: "https://media.example.com/avatars/" + user.username + "_normal.png",
      most_recent_tweet_id: authored[0]?.id, receives_your_dm: !user.protected && !mine,
      connection_status: mine ? undefined : follows.has(user.id) ? ["following"] : pending.has(user.id) ? ["follow_request_sent"] : [],
      public_metrics: { ...user.counts, tweet_count: user.counts.tweet_count + authored.length,
        followers_count: user.counts.followers_count + (follows.has(user.id) ? 1 : 0),
        following_count: user.counts.following_count + (mine ? follows.size : 0), like_count: user.counts.like_count + (mine ? likes.size : 0) },
    }, fields, ["id", "name", "username"]);
  }
  function newest(a: Tweet | Message, b: Tweet | Message) {
    const time = Date.parse(b.created_at) - Date.parse(a.created_at);
    return time || ("order" in a && "order" in b ? b.order - a.order : 0);
  }

  function includes(o: Options, found: { tweets?: Tweet[]; users?: string[]; messages?: Message[] }) {
    const people = new Map<string, object>();
    const extra = new Map<string, object>();
    const media = new Map<string, object>();
    const polls = new Map<string, object>();
    const person = (userId?: string) => {
      const user = userId ? users.get(userId) : undefined;
      if (user) people.set(user.id, userView(user, o.fields("user.fields")));
    };
    const tweet = (tweetId?: string) => {
      const item = tweetId ? tweets.get(tweetId) : undefined;
      if (visible(item)) extra.set(item.id, tweetView(item, o.fields("tweet.fields")));
      return visible(item) ? item : undefined;
    };
    const has = (name: string) => o.expand.has(name);
    for (const item of found.tweets ?? []) {
      if (has("author_id")) person(item.author_id);
      if (has("in_reply_to_user_id")) person(item.in_reply_to_user_id);
      if (has("entities.mentions.username")) for (const [, name] of (item.text ?? "").matchAll(/(?<![\w@])@(\w{1,15})/g)) person(named(name)?.id);
      for (const ref of has("referenced_tweets.id") ? item.referenced_tweets ?? [] : []) {
        const target = tweet(ref.id);
        if (has("referenced_tweets.id.author_id")) person(target?.author_id);
      }
      if (has("attachments.media_keys")) for (const key of item.attachments?.media_keys ?? []) media.set(key, { media_key: key, type: "video" });
      if (has("attachments.poll_ids") && item.poll) polls.set(item.poll.id, pick({ id: item.poll.id,
        options: item.poll.options.map((label, index) => ({ position: index + 1, label, votes: 0 })), duration_minutes: item.poll.duration_minutes,
        end_datetime: new Date(Date.parse(item.created_at) + item.poll.duration_minutes * 60_000).toISOString(), voting_status: "open",
      }, o.fields("poll.fields"), ["id", "options"]));
    }
    for (const userId of found.users ?? []) if (has("most_recent_tweet_id")) tweet(live().filter(item => item.author_id === userId).sort(newest)[0]?.id);
    for (const message of found.messages ?? []) {
      if (has("sender_id")) person(message.sender_id);
      if (has("participant_ids")) for (const member of message.dm_conversation_id.split("-")) person(member);
      if (has("attachments.media_keys")) for (const key of message.media_keys ?? []) media.set(key, { media_key: key, type: "video" });
    }
    const groups = { users: people, tweets: extra, media, polls };
    const result = Object.fromEntries(Object.entries(groups).filter(([, group]) => group.size).map(([key, group]) => [key, [...group.values()]]));
    return Object.keys(result).length ? { includes: result } : {};
  }

  function tweetResult(o: Options, ids: readonly string[], single: boolean) {
    const found = ids.map(tweetId => tweets.get(tweetId)).filter(visible);
    const errors = ids.filter(tweetId => !found.some(item => item.id === tweetId)).map(tweetId => {
      const item = tweets.get(tweetId);
      return unreadable("tweet", single ? "id" : "ids", tweetId, !!item && !item.deleted);
    });
    const data = found.map(item => tweetView(item, o.fields("tweet.fields")));
    return { ...(data.length ? { data: single ? data[0] : data } : {}), ...includes(o, { tweets: found }), ...(errors.length ? { errors } : {}) };
  }
  function userResult(o: Options, keys: readonly string[], parameter: string, single: boolean, me?: { id: string; protected: boolean }) {
    const found = keys.map(key => parameter.startsWith("username") ? named(key) : users.get(key));
    const data = found.flatMap(user => user ? [userView(user, o.fields("user.fields"))] : []);
    if (me && data[0]) Object.assign(data[0], { id: me.id }, o.fields("user.fields").has("protected") ? { protected: me.protected } : {});
    const errors = keys.filter((_, index) => !found[index]).map(key => unreadable("user", parameter, key));
    return { ...(data.length ? { data: single ? data[0] : data } : {}),
      ...includes(o, { users: found.flatMap(user => user ? [user.id] : []) }), ...(errors.length ? { errors } : {}) };
  }

  function page<T extends Tweet | Message>(o: Options, list: T[], tokenName = "pagination_token") {
    const { searchParams } = o.url;
    const since = searchParams.get("since_id");
    const until = searchParams.get("until_id");
    const after = (item: T, ref: string) => {
      const known = tweets.get(ref);
      return known && "order" in item ? item.order > known.order : BigInt(item.id) > BigInt(ref);
    };
    const startTime = Date.parse(searchParams.get("start_time") ?? "");
    const endTime = Date.parse(searchParams.get("end_time") ?? "");
    const kept = list.filter(item => (!since || after(item, since)) && (!until || (item.id !== until && !after(item, until))) &&
      !(Date.parse(item.created_at) < startTime) && !(Date.parse(item.created_at) >= endTime)).sort(newest);
    const token = searchParams.get(tokenName) ?? searchParams.get("pagination_token");
    const decoded = token === null ? "x0" : Buffer.from(token, "base64url").toString("latin1");
    if (!/^x\d{1,6}$/.test(decoded) || (token !== null && Buffer.from(decoded).toString("base64url") !== token)) {
      throw invalid({ parameters: { [tokenName]: [token] }, message: "The `" + tokenName + "` query parameter value [" + token + "] is not valid" });
    }
    const offset = Number(decoded.slice(1));
    const slice = kept.slice(offset, offset + o.max);
    const next = offset + o.max < kept.length ? Buffer.from("x" + (offset + o.max)).toString("base64url") : undefined;
    const previous = offset > 0 ? Buffer.from("x" + Math.max(0, offset - o.max)).toString("base64url") : undefined;
    return { slice, meta: { result_count: slice.length, ...(slice.length ? { newest_id: slice[0].id, oldest_id: slice.at(-1)?.id } : {}),
      ...(next ? { next_token: next } : {}), ...(previous ? { previous_token: previous } : {}) } };
  }
  function tweetPage(o: Options, list: Tweet[], tokenName?: string) {
    const { slice, meta } = page(o, list, tokenName);
    return { ...(slice.length ? { data: slice.map(item => tweetView(item, o.fields("tweet.fields"))) } : {}),
      ...includes(o, { tweets: slice }), meta };
  }

  function words(item: Tweet) {
    const lower = (item.text ?? "").toLowerCase();
    return new Set([...lower.matchAll(/([#@$]?)([\p{L}\p{N}_']+)/gu)].flatMap(([whole, , word]) => [whole, word]));
  }
  function search(query: string) {
    const fail = (why: string) => invalid({ parameters: { query: [query] }, message: "There were errors processing your request: " + why });
    if (!query.trim()) throw invalid({ parameters: { query: [] }, message: "The `query` query parameter can not be empty" });
    if (query.length > 512) throw fail("Query is too long");
    const tokens = query.match(/-?"[^"]*"|\(|\)|[^\s()]+/g) ?? [];
    let index = 0;
    let negated = 0;
    let positive = false;
    type Test = (item: Tweet) => boolean;
    const any = (): Test => {
      const parts = [all()];
      while (tokens[index] === "OR") {
        index++;
        parts.push(all());
      }
      return item => parts.some(part => part(item));
    };
    const all = (): Test => {
      const parts: Test[] = [];
      while (index < tokens.length && tokens[index] !== ")" && tokens[index] !== "OR") parts.push(unary());
      if (!parts.length) throw fail("Invalid query at position " + (index + 1));
      return item => parts.every(part => part(item));
    };
    const unary = (): Test => {
      const token = tokens[index];
      if (!token.startsWith("-")) return atom();
      if (token === "-") index++;
      else tokens[index] = token.slice(1);
      negated++;
      const inner = atom();
      negated--;
      return item => !inner(item);
    };
    const atom = (): Test => {
      const token = tokens[index++];
      if (token === "(") {
        const inner = any();
        if (tokens[index++] !== ")") throw fail("Unbalanced parentheses");
        return inner;
      }
      if (token === undefined || token === ")") throw fail("Invalid query at position " + index);
      positive ||= !negated;
      if (token.startsWith('"')) {
        const phrase = token.slice(1, -1).toLowerCase();
        return item => (item.text ?? "").toLowerCase().includes(phrase);
      }
      const operator = /^([a-z_]+):(.+)$/.exec(token);
      if (!operator) return item => words(item).has(token.toLowerCase());
      const [, name] = operator;
      const value = operator[2].replace(/^"(.*)"$/, "$1");
      const lower = value.toLowerCase();
      const user = (userId: string | undefined) => !!userId && (users.get(userId)?.username.toLowerCase() === lower || userId === value);
      const refers = (item: Tweet, type: Reference["type"], target?: string) =>
        !!item.referenced_tweets?.some(ref => ref.type === type && (target === undefined || ref.id === target));
      const nowhere = () => false;
      const tests: Record<string, Test> = {
        from: item => user(item.author_id), to: item => user(item.in_reply_to_user_id),
        retweets_of: item => !!item.referenced_tweets?.some(ref => ref.type === "retweeted" && user(tweets.get(ref.id)?.author_id)),
        retweets_of_tweet_id: item => refers(item, "retweeted", value), quotes_of_tweet_id: item => refers(item, "quoted", value),
        in_reply_to_tweet_id: item => refers(item, "replied_to", value),
        url: item => [...(item.text ?? "").matchAll(urls)].some(([link]) => link.toLowerCase().includes(lower)),
        conversation_id: item => item.conversation_id === value, lang: () => lower === "en", place: nowhere, place_country: nowhere,
        "is:retweet": item => refers(item, "retweeted"), "is:reply": item => refers(item, "replied_to"), "is:quote": item => refers(item, "quoted"),
        "is:verified": nowhere, "is:nullcast": item => !!item.nullcast, "has:geo": nowhere, "has:images": nowhere,
        "has:media": item => !!item.attachments?.media_keys?.length, "has:videos": item => !!item.attachments?.media_keys?.length,
        "has:links": item => /https?:\/\//.test(item.text ?? ""), "has:cashtags": item => /(?<![\w$])\$[A-Za-z]{1,6}(?!\w)/.test(item.text ?? ""),
        "has:mentions": item => /(?<![\w@])@\w/.test(item.text ?? ""), "has:hashtags": item => /(?<![\w#])#\w/.test(item.text ?? ""),
      };
      const test = tests[name] ?? tests[name + ":" + lower];
      if (!test) throw fail("Reference to invalid operator '" + name + ":" + value + "'");
      return test;
    };
    const matcher = any();
    if (index !== tokens.length) throw fail("Invalid query at position " + (index + 1));
    if (!positive) throw fail("Rules must contain a non-negation term (at position 1)");
    return live().filter(matcher);
  }

  function create(input: unknown, hooks: XHooks) {
    const post = body(tweetBody, input);
    const rule = (path: string, ok: boolean, message: string) => {
      if (!ok) throw invalid({ message: "$." + path + ": " + message });
    };
    const value = post.text ?? "";
    rule("text", !!value.trim() || !!post.media, "is missing but it is required");
    const attached = (["media", "poll", "quote_tweet_id", "card_uri"] as const).filter(key => post[key] !== undefined);
    if (attached.length > 1) throw invalid({ parameters: Object.fromEntries(attached.map(key => [key, []])),
      message: "$." + attached[1] + ": must not be present when $." + attached[0] + " is present" });
    for (const [path, value] of [["quote_tweet_id", post.quote_tweet_id], ["reply.in_reply_to_tweet_id", post.reply?.in_reply_to_tweet_id],
      ["community_id", post.community_id], ...(post.media?.media_ids ?? []).map(media => ["media.media_ids", media])] as const) {
      rule(path, value === undefined || digits.test(value), "does not match the regex pattern ^[0-9]{1,19}$");
    }
    rule("media.media_ids", !post.media || (post.media.media_ids.length >= 1 && post.media.media_ids.length <= 20), "must have between 1 and 20 items");
    if (post.poll) {
      rule("poll.options", post.poll.options.length >= 2 && post.poll.options.length <= 4, "must have between 2 and 4 items");
      rule("poll.options", post.poll.options.every(option => option.length >= 1 && option.length <= 25), "items must be 1 to 25 characters");
      rule("poll.duration_minutes", Number.isInteger(post.poll.duration_minutes) && post.poll.duration_minutes >= 5 &&
        post.poll.duration_minutes <= 10080, "must be an integer between 5 and 10080");
    }
    if (weighted(value) > 280) {
      throw forbidden("Your Tweet text is too long. For more information on how X determines text length see https://github.com/twitter/twitter-text.");
    }
    const parent = post.reply ? tweets.get(post.reply.in_reply_to_tweet_id) : undefined;
    if (post.reply && !visible(parent)) throw forbidden("You attempted to reply to a Tweet that is deleted or not visible to you.");
    const quoted = post.quote_tweet_id ? tweets.get(post.quote_tweet_id) : undefined;
    if (post.quote_tweet_id && !visible(quoted)) throw forbidden("You attempted to quote a Tweet that is deleted or not visible to you.");
    const copy = retainText(value) ? { text: value } : { textHash: sha256(value) };
    const duplicate = (item: Tweet) => copy.textHash ? item.textHash === copy.textHash : item.text === value;
    if (value.trim() && live().some(item => owned(item.author_id) && duplicate(item))) {
      throw forbidden("You are not allowed to create a Tweet with duplicate content.");
    }
    const tweetId = hooks.mint();
    let result: { data?: object } = { data: { id: tweetId, text: copy.text, edit_history_tweet_ids: [tweetId] } };
    if (post.media) {
      const ids = post.media.media_ids;
      const unusable = () => invalid({ parameters: { "media.media_ids": [...ids] }, message: "Your media IDs are invalid." });
      if (ids.length > 1 || !ids.every(hooks.media)) throw unusable();
      try {
        result = hooks.video(tweetId, { text: value, media: { media_ids: ids } });
      } catch {
        throw unusable();
      }
      if (result.data) result = { data: { ...result.data, text: copy.text } };
    }
    hooks.posted(tweetId);
    const refs = [...(parent ? [{ type: "replied_to" as const, id: parent.id }] : []), ...(quoted ? [{ type: "quoted" as const, id: quoted.id }] : [])];
    tweets.set(tweetId, { id: tweetId, ...copy, author_id: xOwner.id, created_at: new Date().toISOString(), order: order++, base,
      conversation_id: parent?.conversation_id ?? tweetId, reply_settings: post.reply_settings ?? "everyone",
      ...(post.nullcast ? { nullcast: true } : {}), ...(parent ? { in_reply_to_user_id: parent.author_id } : {}), ...(refs.length ? { referenced_tweets: refs } : {}),
      ...(post.media ? { attachments: { media_keys: post.media.media_ids.map(media => "13_" + media) } } : {}),
      ...(post.poll ? { poll: { id: "1" + tweetId.padStart(18, "0"), duration_minutes: post.poll.duration_minutes,
        options: post.poll.options.map(label => retainText(label) ? label : "") },
        attachments: { poll_ids: ["1" + tweetId.padStart(18, "0")] } } : {}) });
    return result;
  }

  function engage(method: string, userId: string, kind: string, input: unknown, target: string | undefined, hooks: XHooks) {
    id("id", userId);
    if (userId !== hooks.account().id) throw forbidden("You are not permitted to perform this action.");
    const key = kind === "following" ? "target_user_id" : "tweet_id";
    const subject = target ?? body(S.Struct({ [key]: S.String }), input)[key];
    id(target !== undefined && kind === "retweets" ? "source_tweet_id" : key, subject);
    const removing = method === "DELETE";
    if (kind === "following") {
      const user = users.get(subject);
      if (!user) throw invalid({ parameters: { target_user_id: [subject] }, message: "Could not find user with target_user_id: [" + subject + "]." });
      if (owned(subject)) throw forbidden("You cannot follow yourself.");
      if (removing) {
        follows.delete(subject);
        pending.delete(subject);
        return { data: { following: false } };
      }
      (user.protected ? pending : follows).add(subject);
      return { data: { following: !user.protected, pending_follow: user.protected } };
    }
    const tweet = tweets.get(subject);
    if (!removing && !visible(tweet)) throw forbidden("You attempted to " + (kind === "likes" ? "like" : "Retweet") + " a Tweet that is deleted or not visible to you.");
    if (kind === "likes") {
      if (removing) likes.delete(subject);
      else likes.add(subject);
      return { data: { liked: !removing } };
    }
    const existing = retweets.get(subject);
    if (removing) {
      const copy = existing ? tweets.get(existing) : undefined;
      if (copy) copy.deleted = true;
      retweets.delete(subject);
      return { data: { retweeted: false } };
    }
    if (existing) return { data: { id: existing, rest_id: existing, retweeted: true } };
    const author = tweet ? users.get(tweet.author_id) : undefined;
    const copyId = hooks.mint();
    tweets.set(copyId, { id: copyId, text: "RT @" + (author?.username ?? "") + ": " + (tweet?.text ?? ""), author_id: xOwner.id,
      created_at: new Date().toISOString(), order: order++, base: { ...base, impression_count: 0, like_count: 0, retweet_count: 0 },
      conversation_id: copyId, reply_settings: "everyone", referenced_tweets: [{ type: "retweeted", id: subject }] });
    retweets.set(subject, copyId);
    return { data: { id: copyId, rest_id: copyId, retweeted: true } };
  }

  function send(conversationId: string, input: unknown, hooks: XHooks) {
    const message = body(messageBody, input);
    if (!message.text && !message.attachments?.length) throw invalid({ message: "$: one of text or attachments is required" });
    const ids = (message.attachments ?? []).map(item => item.media_id);
    if (ids.some(media => !digits.test(media) || !hooks.media(media))) {
      throw invalid({ parameters: { "attachments.media_id": ids }, message: "Your media IDs are invalid." });
    }
    const eventId = hooks.mint();
    messages.push({ id: eventId, sender_id: xOwner.id, dm_conversation_id: conversationId, created_at: new Date().toISOString(),
      ...(message.text && retainText(message.text) ? { text: message.text } : {}), ...(ids.length ? { media_keys: ids.map(media => "13_" + media) } : {}) });
    return { status: 201, body: { data: { dm_conversation_id: conversationId, dm_event_id: eventId } } };
  }
  function participant(value: string) {
    const user = users.get(id("participant_id", value));
    if (!user) throw invalid({ parameters: { participant_id: [value] }, message: "Could not find user with participant_id: [" + value + "]." });
    if (owned(value) || user.protected) throw forbidden("You are not permitted to send Direct Messages to this user.");
    return conversation(value);
  }
  function events(url: URL, conversationId?: string) {
    const o = options(url, "dm", ["event_types"], [1, 100, 100]);
    const types = o.fields("event_types");
    const { slice, meta } = page(o, messages.filter(item => (!conversationId || item.dm_conversation_id === conversationId) &&
      (!types.size || types.has("MessageCreate"))));
    const fields = o.fields("dm_event.fields");
    const data = slice.map(item => pick({ id: item.id, event_type: "MessageCreate", text: item.text ?? "", sender_id: item.sender_id,
      dm_conversation_id: item.dm_conversation_id, created_at: item.created_at,
      attachments: item.media_keys ? { media_keys: item.media_keys } : undefined }, fields, ["id", "event_type", "text"]));
    return { ...(data.length ? { data } : {}), ...includes(o, { messages: slice }), meta };
  }

  function recent(searchParams: URLSearchParams) {
    const floor = Math.floor((Date.now() - 7 * 86_400_000) / 60_000) * 60_000;
    const after = new Date(floor).toISOString().slice(0, 16) + "Z";
    const start = searchParams.get("start_time");
    if (start !== null && Date.parse(start) < floor) {
      throw invalid({ parameters: { start_time: [start] }, message: "Invalid 'start_time':'" + start + "'. 'start_time' must be on or after " + after });
    }
    const since = searchParams.get("since_id");
    const known = since === null ? undefined : tweets.get(since);
    if (since !== null && (known ? Date.parse(known.created_at) : Number(BigInt(since) >> 22n) + 1_288_834_974_657) < floor) {
      throw invalid({ parameters: { since_id: [since] }, message: "Invalid 'since_id':'" + since + "'. 'since_id' must be a tweet id created after " +
        after + ". Please use a 'since_id' that is larger than " + ((BigInt(floor) - 1_288_834_974_657n) << 22n) });
    }
  }

  function route(method: string, url: URL, input: unknown, hooks: XHooks): { status?: number; body: object } | undefined {
    const path = url.pathname;
    const match = (pattern: RegExp) => pattern.exec(path);
    let m: RegExpExecArray | null;
    if (method === "GET") {
      if (path === "/2/users/me") return { body: userResult(options(url, "user"), [xOwner.id], "id", true, hooks.account()) };
      if ((m = match(/^\/2\/users\/by\/username\/([^/]+)$/))) {
        return { body: userResult(options(url, "user"), [id("username", m[1], handleName)], "username", true) };
      }
      if (path === "/2/users/by") return { body: userResult(options(url, "user", ["usernames"]), many(url, "usernames", handleName), "usernames", false) };
      if (path === "/2/users") return { body: userResult(options(url, "user", ["ids"]), many(url, "ids", digits), "ids", false) };
      if ((m = match(/^\/2\/users\/([^/]+)$/))) return { body: userResult(options(url, "user"), [id("id", m[1])], "id", true) };
      if ((m = match(/^\/2\/users\/([^/]+)\/(tweets|mentions)$/))) {
        const o = options(url, "tweet", m[2] === "tweets" ? [...timeline, "exclude"] : timeline, [5, 100, 10]);
        const user = users.get(id("id", m[1]));
        if (!user) return { body: { errors: [unreadable("user", "id", m[1])] } };
        if (user.protected && !owned(user.id)) return { body: { errors: [unreadable("user", "id", m[1], true)] } };
        const exclude = o.fields("exclude");
        const mention = new RegExp("(?<![\\w@])@" + user.username + "(?!\\w)", "i");
        return { body: tweetPage(o, live().filter(item => m?.[2] === "tweets"
          ? item.author_id === user.id && !(exclude.has("replies") && item.in_reply_to_user_id) &&
            !(exclude.has("retweets") && item.referenced_tweets?.some(ref => ref.type === "retweeted"))
          : mention.test(item.text ?? ""))) };
      }
      if (path === "/2/tweets") return { body: tweetResult(options(url, "tweet", ["ids"]), many(url, "ids", digits), false) };
      if (path === "/2/tweets/search/recent") {
        const o = options(url, "tweet", [...timeline, "query", "next_token", "sort_order"], [10, 100, 10]);
        recent(url.searchParams);
        return { body: tweetPage(o, search(url.searchParams.get("query") ?? ""), "next_token") };
      }
      if ((m = match(/^\/2\/tweets\/([^/]+)$/))) return { body: tweetResult(options(url, "tweet"), [id("id", m[1])], true) };
      if (path === "/2/dm_events") return { body: events(url) };
      if ((m = match(/^\/2\/dm_conversations\/with\/([^/]+)\/dm_events$/))) return { body: events(url, conversation(id("participant_id", m[1]))) };
      if ((m = match(/^\/2\/dm_conversations\/([^/]+)\/dm_events$/))) return { body: events(url, m[1]) };
      return undefined;
    }
    if (method === "POST" && path === "/2/tweets") return { status: 201, body: create(input, hooks) };
    if (method === "DELETE" && (m = match(/^\/2\/tweets\/([^/]+)$/))) {
      const tweet = tweets.get(id("id", m[1]));
      if (tweet && !owned(tweet.author_id)) throw forbidden("You are not authorized to delete this Tweet.");
      const deleted = !!tweet && !tweet.deleted;
      if (tweet) tweet.deleted = true;
      return { body: { data: { deleted } } };
    }
    if ((m = match(/^\/2\/users\/([^/]+)\/(likes|retweets|following)(?:\/([^/]+))?$/)) && (method === "DELETE") === !!m[3] &&
      (method === "POST" || method === "DELETE")) return { body: engage(method, m[1], m[2], input, m[3], hooks) };
    if (method === "POST" && (m = match(/^\/2\/dm_conversations\/with\/([^/]+)\/messages$/))) return send(participant(m[1]), input, hooks);
    if (method === "POST" && (m = match(/^\/2\/dm_conversations\/([^/]+)\/messages$/))) {
      const members = m[1].split("-");
      if (members.length !== 2 || !members.includes(xOwner.id)) throw forbidden("You are not a participant in this conversation.");
      return send(participant(members.find(member => !owned(member)) ?? ""), input, hooks);
    }
    return undefined;
  }

  function adopt(tweetId: string, mediaKey?: string) {
    if (!tweets.has(tweetId)) tweets.set(tweetId, { id: tweetId, author_id: xOwner.id, created_at: new Date(start).toISOString(), order: order++,
      base, conversation_id: tweetId, reply_settings: "everyone", ...(mediaKey ? { attachments: { media_keys: [mediaKey] } } : {}) });
  }
  return { route, adopt };
}
