import { createServer } from "node:http";
import { Schema as S } from "effect";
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
  const cases = {
    exact: post,
    owner: { ...post, account: { id: "13178" } },
    receipt: { ...post, id: "117762358651459688" },
    count: { ...post, replies_count: -1 },
  };
  let scenario: keyof typeof cases = "exact";
  const routes: string[] = [];
  let host = "";
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
    if (req.headers.host !== host || req.headers.origin || req.headers.cookie || req.method !== "GET" ||
        req.headers.authorization !== "Bearer rehearsal-mastodon" || (req.url !== identity && req.url !== status)) {
      res.writeHead(404).end();
      return;
    }
    routes.push(req.url);
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(req.url === identity ? post.account : cases[scenario]));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing rehearsal address");
  host = "127.0.0.1:" + address.port;
  return {
    origin: "http://" + host,
    get routes() { return [...routes]; },
    select(next: keyof typeof cases) {
      if (!Object.hasOwn(cases, next)) throw new Error("Unknown Mastodon replay case");
      routes.length = 0;
      scenario = next;
    },
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}
