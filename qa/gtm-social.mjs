import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { get } from "node:https";
import { startBlueskyReplay, startMastodonReplay } from "../emulators/gtm/fixtures/provider-http.vibe";

const did = "did:plc:z72i7hdynmk6r22z27h6tvur";
const uri = "at://" + did + "/app.bsky.feed.post/3n4nsllwo622v";
const mastodonId = "117762358651459689";
const owner = "13179";
const counter = value => Number.isSafeInteger(value) && value >= 0;

const providers = {
  bluesky: {
    accountId: did, receipt: uri, other: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa",
    host: "public.api.bsky.app", identity: "/xrpc/com.atproto.server.getSession",
    status: "/xrpc/app.bsky.feed.getPosts?uris=" + encodeURIComponent(uri),
    evidence: "anonymous-appview-post-metrics", start: startBlueskyReplay,
    project(data) {
      assert(Array.isArray(data.posts) && data.posts.length === 1);
      const [post] = data.posts;
      assert.equal(post.uri, uri);
      assert.equal(post.author.did, did);
      const { likeCount, replyCount, repostCount } = post;
      const counts = Object.entries({ likeCount, replyCount, repostCount }).filter(([, value]) => value !== undefined);
      assert(counts.length && counts.every(([, value]) => counter(value)));
      return { posts: [{ uri, author: { did }, ...Object.fromEntries(counts) }] };
    },
    accepts({ posts: [post] }) {
      return {
        exactMetrics: ["exact", { views: null, likes: post.likeCount ?? null, comments: post.replyCount ?? null, shares: post.repostCount ?? null }],
        missingCountersAreNull: ["reply", { views: null, comments: 0, likes: null, shares: null }],
        zeroLikes: ["like", { views: null, comments: null, likes: 0, shares: null }],
        zeroReposts: ["repost", { views: null, comments: null, likes: null, shares: 0 }],
      };
    },
    rejects: { rejectedNoCounts: "missing", rejectedMissingPost: "empty", rejectedAmbiguousPost: "ambiguous" },
  },
  mastodon: {
    accountId: owner, receipt: mastodonId, other: "987",
    host: "mastodon.social", identity: "/api/v1/accounts/verify_credentials", status: "/api/v1/statuses/" + mastodonId,
    evidence: "anonymous-public-status-metrics", start: startMastodonReplay,
    project(post) {
      assert.equal(post.id, mastodonId);
      assert.equal(post.account.id, owner);
      const { favourites_count, replies_count, reblogs_count } = post;
      assert([favourites_count, replies_count, reblogs_count].every(counter));
      return { id: mastodonId, account: { id: owner }, favourites_count, replies_count, reblogs_count };
    },
    accepts(post) {
      return {
        exactMetrics: ["exact", { views: null, likes: post.favourites_count, comments: post.replies_count, shares: post.reblogs_count }],
        zeroCounters: ["zero", { views: null, likes: 0, comments: 0, shares: 0 }],
      };
    },
    rejects: { rejectedMissing: "missing" },
  },
};

function providerFor(channel) {
  if (typeof channel !== "string" || !Object.hasOwn(providers, channel)) throw new Error("Unsupported social receipt");
  return providers[channel];
}

function endpoint({ host, status }) {
  return "https://" + host + status;
}

function measurement(provider, data, observedAt) {
  assert.equal(new Date(observedAt).toISOString(), observedAt);
  assert(Date.parse(observedAt) <= Date.now());
  return {
    version: 1, evidence: provider.evidence, endpoint: endpoint(provider), observedAt,
    projection: provider.project(data),
  };
}

export function readSocialReceipt(channel) {
  const provider = providerFor(channel);
  const file = new URL("../emulators/gtm/fixtures/" + channel + "-receipt.json", import.meta.url);
  const raw = readFileSync(file, "utf8");
  const { projection, observedAt } = JSON.parse(raw);
  const sample = measurement(provider, projection, observedAt);
  assert.equal(raw, JSON.stringify(sample) + "\n");
  return sample;
}

export async function captureSocialReceipt(channel) {
  const provider = providerFor(channel);
  const response = await new Promise((resolve, reject) => {
    get(endpoint(provider), {
      agent: false, rejectUnauthorized: true, signal: AbortSignal.timeout(12000),
      headers: { accept: "application/json", "accept-encoding": "identity" },
    }, resolve).once("error", reject);
  });
  try {
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-type"] ?? "", /^application\/json(?:\s*;|$)/i);
    assert.equal(response.headers["content-encoding"] ?? "identity", "identity");
    let size = 0;
    const parts = [];
    for await (const part of response) {
      size += part.length;
      assert(size <= 262144);
      parts.push(part);
    }
    assert(response.complete);
    const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)));
    assert(data && typeof data === "object" && !Array.isArray(data));
    assert(!("error" in data || "errors" in data || data.success === false));
    if (channel === "mastodon") assert.equal(data.visibility, "public");
    return measurement(provider, data, new Date().toISOString());
  } finally {
    response.destroy();
  }
}

export async function startSocialReplay(channel, sample = readSocialReceipt(channel)) {
  const provider = providerFor(channel);
  const { accountId, receipt, other, identity, status } = provider;
  const canonical = measurement(provider, sample.projection, sample.observedAt);
  assert.deepEqual(sample, canonical);
  return {
    lookup: { channel, accountId, receipt }, other, identity, status,
    accepts: provider.accepts(canonical.projection),
    rejects: {
      rejectedOtherOwner: "owner", rejectedOtherPost: "receipt", rejectedNegative: "count", rejectedText: "text",
      ...provider.rejects,
    },
    service: await provider.start(canonical.projection),
  };
}
