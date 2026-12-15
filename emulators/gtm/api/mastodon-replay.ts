import { Schema as S } from "effect";
import { statusReplay } from "./probe-server.ts";
import { parse } from "./shared.ts";

const count = S.Int.check(S.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));
const projection = S.Struct({
  id: S.Literal("117762358651459689"), account: S.Struct({ id: S.Literal("13179") }),
  favourites_count: count, replies_count: count, reblogs_count: count,
});

export async function startMastodonReplay(sample: unknown) {
  const post = parse(projection, sample);
  const identity = "/api/v1/accounts/verify_credentials";
  const status = "/api/v1/statuses/" + post.id;
  const binding = { id: post.id, account: post.account };
  return statusReplay("Mastodon", identity, post.account, status, {
    exact: post,
    zero: { ...binding, favourites_count: 0, replies_count: 0, reblogs_count: 0 },
    owner: { ...post, account: { id: "13178" } },
    receipt: { ...post, id: "117762358651459688" },
    count: { ...post, replies_count: -1 },
    missing: { ...binding, replies_count: post.replies_count, reblogs_count: post.reblogs_count },
    text: { ...post, favourites_count: "843" },
  }, "exact");
}
