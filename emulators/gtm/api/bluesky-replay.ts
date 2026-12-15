import { Schema as S } from "effect";
import { statusReplay } from "./probe-server.ts";
import { parse } from "./shared.ts";

const did = "did:plc:z72i7hdynmk6r22z27h6tvur";
const uri = "at://" + did + "/app.bsky.feed.post/3n4nsllwo622v";
const count = S.optionalKey(S.Int.check(S.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })));
const projection = S.Struct({
  posts: S.Tuple([S.Struct({
    uri: S.Literal(uri), author: S.Struct({ did: S.Literal(did) }), likeCount: count, replyCount: count, repostCount: count,
  })]),
});

export async function startBlueskyReplay(sample: unknown) {
  const exact = parse(projection, sample);
  const [post] = exact.posts;
  if (post.likeCount === undefined && post.replyCount === undefined && post.repostCount === undefined) {
    throw new Error("Expected at least one public counter");
  }
  const identity = "/xrpc/com.atproto.server.getSession";
  const status = "/xrpc/app.bsky.feed.getPosts?uris=" + encodeURIComponent(uri);
  const binding = { uri, author: { did } };
  const row = (entry: object) => ({ posts: [entry] });
  return statusReplay("Bluesky", identity, { did, handle: "bsky.app" }, status, {
    exact,
    reply: row({ ...binding, replyCount: 0 }),
    like: row({ ...binding, likeCount: 0 }),
    repost: row({ ...binding, repostCount: 0 }),
    owner: row({ ...post, author: { did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa" } }),
    receipt: row({ ...post, uri: uri.slice(0, -1) + "w" }),
    count: row({ ...post, repostCount: -1 }),
    text: row({ ...post, likeCount: "843" }),
    missing: row(binding),
    empty: { posts: [] },
    ambiguous: { posts: [post, post] },
  }, "exact");
}
