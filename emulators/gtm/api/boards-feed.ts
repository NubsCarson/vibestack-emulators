import { readFileSync } from "node:fs";
import { Schema as S } from "effect";

const opt = S.optionalKey;
const line = S.String.check(S.isMaxLength(2048));
const field = opt(line);
const nullable = opt(S.NullOr(line));
const flag = opt(S.Boolean);

const name = S.Struct({ name: nullable });
const description = opt(S.NullOr(S.String.check(S.isMaxLength(250000))));
export const posting = S.Struct({
  id: opt(S.Union([S.Int, line])),
  title: field, text: field, absolute_url: field, hostedUrl: field, jobUrl: field, applyUrl: field,
  location: opt(S.NullOr(S.Union([name, line]))),
  departments: opt(S.NullOr(S.Array(name).check(S.isMaxLength(100)))),
  department: nullable, team: nullable,
  categories: opt(S.Struct({
    location: nullable, allLocations: opt(S.NullOr(S.Array(line).check(S.isMaxLength(100)))), department: nullable, team: nullable,
  })),
  descriptionPlain: description, descriptionHtml: description, description, content: description,
  createdAt: opt(S.NullOr(S.Int)), first_published: nullable, publishedAt: nullable, updated_at: nullable,
  isListed: flag, listed: flag, isOpen: flag, open: flag, active: flag, isActive: flag, isPublished: flag, published: flag,
  closed: flag, isClosed: flag, archived: flag, isArchived: flag,
  status: field, state: field, closedAt: nullable, closed_at: nullable,
});
const postings = S.Array(posting).check(S.isMaxLength(1000));
const boardFeed = S.Struct({ jobs: postings, meta: opt(S.JsonObject) });
export const decodeFeed = S.decodeUnknownOption(S.Union([postings, boardFeed]));

function example<T>(name: string, schema: S.Decoder<T>): T {
  const path = new URL("./fixtures/" + name + ".json", import.meta.url);
  const data: unknown = JSON.parse(readFileSync(path, "utf8"));
  return S.decodeUnknownSync(schema, { onExcessProperty: "error" })(data);
}

export const jobFeedExamples = {
  get greenhouse() { return example("greenhouse", boardFeed); },
  get lever() { return example("lever", postings); },
  get ashby() { return example("ashby", boardFeed); },
};
