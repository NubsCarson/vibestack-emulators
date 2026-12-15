import type { ServerResponse } from "node:http";
import { matchPath, searchPath } from "../api/apollo-query.ts";
import { jobFeedExamples } from "../api/boards-feed.ts";
import { listenFixture, probe } from "../api/probe-server.ts";
import { threadsExample } from "../api/social-fixtures.ts";
import {
  apolloPerson, instagramAccount, instagramComments, instagramContainer, instagramProcessing,
  tiktokCreator, xPost, xUser, youtubeChannels, youtubeComments,
} from "./provider-responses.ts";

const json = (res: ServerResponse, body: unknown) => res.end(JSON.stringify(body));
const notFound = (res: ServerResponse) => res.writeHead(404).end();

export function startFeedProbe() {
  const feeds = new Map(Object.entries(jobFeedExamples).map(([name, data]) => ["GET /" + name, data]));
  return probe("boards", { exact: null }, "exact", ({ route }, res) => {
    if (!feeds.has(route)) return notFound(res);
    json(res, feeds.get(route));
  });
}

export function startApolloProbe() {
  return probe("apollo", { exact: "", malformed: "malformed", oversize: "oversize", html: "html" }, "exact",
    ({ route }, res, mode) => {
      if (route === "POST " + searchPath) return json(res, { people: [apolloPerson] });
      if (route !== "POST " + matchPath) return notFound(res);
      if (mode === "html") return res.writeHead(200, { "content-type": "text/html" }).end("private");
      if (mode === "malformed") return res.end("{private");
      if (mode === "oversize") return json(res, { person: apolloPerson, padding: "a".repeat(2 * 1024 * 1024) });
      json(res, { person: apolloPerson });
    });
}

const failures = {
  disconnect: 0, redirect: 307, unauthorized: 401, forbidden: 403, limited: 429, timeout: 408, unavailable: 503,
  partial: "partial",
} as const;

function acknowledge(res: ServerResponse, response: number | string | object) {
  if (response === 0) return res.destroy();
  if (response === 307) return res.writeHead(307, { location: "/unapproved" }).end("private");
  if (typeof response === "number") return res.writeHead(response).end("private");
  if (typeof response === "string") return res.writeHead(201).end(response);
  json(res, response);
}

export function startXPostProbe() {
  return probe("x", {
    ...failures, invalid: 422, conflict: { data: { id: "123" }, errors: ["private"] },
    malformedId: { data: { id: "private" } }, oversize: { data: { id: "123" }, extra: "x".repeat(262144) },
  }, "disconnect", ({ route }, res, response) => {
    if (route === "GET /2/users/me") return json(res, { data: xUser });
    if (route !== "POST /2/tweets") return notFound(res);
    if (typeof response === "object") res.statusCode = 201;
    acknowledge(res, response);
  });
}

export function startXMetricsProbe() {
  const count = (like_count: number | string) => ({ ...xPost, public_metrics: { ...xPost.public_metrics, like_count } });
  return probe("x", {
    exact: xPost, otherPost: { ...xPost, id: "456" }, otherAuthor: { ...xPost, author_id: "102" },
    missing: { id: "123" }, video: { ...xPost, attachments: { media_keys: ["13_123"] } },
    nullMedia: { ...xPost, attachments: null }, negative: count(-1), fraction: count(0.5),
    overflow: count(Number.MAX_SAFE_INTEGER + 1), text: count("sensitive"),
  }, "exact", ({ route }, res, data) => {
    if (route === "GET /2/users/me") return json(res, { data: xUser });
    if (route !== "GET /2/tweets/123") return notFound(res);
    json(res, { data });
  });
}

export function startThreadsProbe() {
  const { accountId } = threadsExample;
  return probe("threads", { redirect: 307, misdirected: 421, oversize: "oversize", conflict: "conflict" }, "redirect",
    ({ route }, res, mode) => {
      if (route === "GET /v1.0/me") return json(res, { id: accountId });
      if (route !== "POST /v1.0/" + accountId + "/threads") return notFound(res);
      if (mode === 307) res.writeHead(307, { location: "/private-value" });
      if (mode === 421) res.writeHead(421);
      if (mode === "oversize") res.write(" ".repeat(262144));
      json(res, mode === "conflict" ? { id: "12", error: { message: "private-value" } } : { id: "12" });
    });
}

export function startContainerProbe() {
  return probe("instagram", { processing: null }, "processing", ({ route }, res) => {
    if (route === "GET /v27.0/me") return json(res, instagramAccount);
    if (route === "POST /v27.0/103/media") return json(res, instagramContainer);
    if (route === "GET /v27.0/100") return json(res, instagramProcessing);
    notFound(res);
  });
}

export function startInstagramReplyProbe() {
  const { media, comments } = instagramComments("710");
  return probe("instagram", {
    ...failures, invalid: 400, parent: { id: "711" }, post: { id: "710" },
    conflict: { id: "713", error: "private" }, oversize: { id: "714", extra: "z".repeat(262144) }, exact: { id: "715" },
  }, "exact", ({ route }, res, reply) => {
    if (route === "GET /v27.0/me") return json(res, instagramAccount);
    if (route === "GET /v27.0/710") return json(res, media);
    if (route === "GET /v27.0/710/comments") return json(res, comments);
    if (route === "POST /v27.0/711/replies") return acknowledge(res, reply);
    notFound(res);
  });
}

export function startInstagramCursorProbe() {
  const { media, comments } = instagramComments("710");
  return probe("instagram", { missing: undefined, malformed: "bad?after=other", repeated: "25.case_1-a" }, "missing",
    ({ route, url }, res, after) => {
      if (route === "GET /v27.0/me") return json(res, instagramAccount);
      if (route === "GET /v27.0/710") return json(res, media);
      if (route !== "GET /v27.0/710/comments") return notFound(res);
      const data = url.searchParams.has("after") ? comments.data.map(row => ({ ...row, id: "714" })) : comments.data;
      json(res, { data, paging: { next: url.origin + "/wrong?after=forged", cursors: { after } } });
    });
}

export function startYoutubeReplyProbe() {
  const { author, video, thread, answer, ack } = youtubeComments("workshop123");
  const videos = (items: object[]) => ({ items, reply: ack });
  const reply = (value: object) => ({ items: [video], reply: value });
  const changed = (fields: object) => reply({ ...ack, snippet: { ...answer, ...fields } });
  return probe("youtube", {
    exact: reply(ack), missing: videos([]), duplicate: videos([video, video]), otherPost: videos([{ ...video, id: "workshop124" }]),
    otherOwner: videos([{ ...video, snippet: { channelId: author } }]),
    processing: videos([{ ...video, status: { ...video.status, uploadStatus: "uploaded" } }]),
    private: videos([{ ...video, status: { ...video.status, privacyStatus: "private" } }]),
    empty: reply({}), parentId: reply({ ...ack, id: "UgParent" }), threadId: reply({ ...ack, id: "UgThread" }),
    wrongParent: changed({ parentId: "UgThread" }), wrongAuthor: changed({ authorChannelId: { value: author } }),
    wrongChannel: changed({ channelId: author }), wrongPost: changed({ videoId: "workshop124" }),
    wrongText: changed({ textOriginal: "Changed" }), held: changed({ moderationStatus: "heldForReview" }),
  }, "exact", ({ route }, res, value) => {
    if (route === "GET /youtube/v3/channels") return json(res, youtubeChannels);
    if (route === "GET /youtube/v3/videos") return json(res, { items: value.items });
    if (route === "GET /youtube/v3/commentThreads") return json(res, { items: [thread] });
    if (route === "POST /youtube/v3/comments") return json(res, value.reply);
    notFound(res);
  });
}

export async function startUploadProbe() {
  let escaped = 0;
  const other = await listenFixture((req, res) => {
    escaped++;
    req.resume();
    res.writeHead(403).end();
  });
  try {
    const server = await probe("upload", {
      crossOrigin: "foreign", wrongPath: "path", credentials: "credentials", redirect: "local",
    }, "crossOrigin", ({ route, url }, res, mode) => {
      const destination = mode === "foreign" ? other.origin : mode === "path" ? url.origin + "/wrong" :
        mode === "credentials" ? url.origin.replace("http://", "http://user@") : url.origin;
      if (route === "PUT /video/" || route === "PUT /upload/youtube/v3/videos") {
        return res.writeHead(307, { location: other.origin + "/redirect" }).end();
      }
      if (route === "GET /youtube/v3/channels") return json(res, youtubeChannels);
      if (route === "POST /upload/youtube/v3/videos") {
        res.setHeader("location", destination + "/upload/youtube/v3/videos?uploadType=resumable&upload_id=secret-part");
        return res.end();
      }
      if (route === "GET /v2/user/info/") return json(res, { data: tiktokCreator, error: { code: "ok" } });
      if (route !== "POST /v2/post/publish/inbox/video/init/") return notFound(res);
      const data = { upload_url: destination + "/video/?upload_id=555&upload_token=secret-part", publish_id: "v_inbox_file~v2.555" };
      json(res, { data, error: { code: "ok" } });
    });
    return {
      origin: server.origin, select: server.select,
      get attempts() { return server.attempts; },
      get requests() { return server.requests; },
      get escaped() { return escaped; },
      async close() { await Promise.all([server.close(), other.close()]); },
    };
  } catch (error) {
    await other.close();
    throw error;
  }
}
