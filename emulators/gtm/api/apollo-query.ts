import { Schema as S } from "effect";

export const searchPath = "/api/v1/mixed_people/api_search";
export const matchPath = "/api/v1/people/match";
export const bulkMatchPath = "/api/v1/people/bulk_match";
export const enrichPath = "/api/v1/organizations/enrich";
export const apolloApiKey = "sim-apollo-api-key";
export const personIdSchema = S.String.check(S.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/));
const domainPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
export const domainSchema = S.String.check(S.isMaxLength(253), S.isPattern(domainPattern));
const term = S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(200), S.isPattern(/^[^@\p{Cc}\p{Cf}]+$/u));
const terms = S.Array(term).check(S.isMinLength(1), S.isMaxLength(99));
const seniority = S.Literals(["owner", "founder", "c_suite", "partner", "vp", "head", "director", "manager", "senior", "entry", "intern"]);
const filters = S.Struct({
  person_titles: S.optionalKey(terms),
  person_locations: S.optionalKey(terms),
  person_seniorities: S.optionalKey(S.Array(seniority).check(S.isMinLength(1), S.isMaxLength(11))),
  organization_locations: S.optionalKey(terms),
  q_organization_domains_list: S.optionalKey(S.Array(domainSchema).check(S.isMinLength(1), S.isMaxLength(100))),
  q_keywords: S.optionalKey(term),
  page: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 500 }))),
  per_page: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 100 }))),
});

export const arrays = ["person_titles", "person_locations", "person_seniorities", "organization_locations", "q_organization_domains_list"] as const;
export const switches = ["reveal_personal_emails", "reveal_phone_number", "run_waterfall_email", "run_waterfall_phone"] as const;
export const maxQueryBytes = 4096;
export const invalid = () => new Error("Invalid Apollo search filters.");
const secret = /(?:^|[^a-z\d])(?:bearer\b|authorization\b|(?:api|private)[ _-]?key|(?:access|refresh)[ _-]?token|client[ _-]?secret|(?:password|secret|token)[:= _-]|sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{20}|eyJ[\w-]{12})/iu;

export function validApolloId(value: unknown): value is string {
  return S.is(personIdSchema)(value) && !secret.test(value) && !/^(?:[0-9]-?){7,15}$/.test(value);
}

function safeTerm(value: string) {
  const normalized = value.normalize("NFKC");
  return !secret.test(normalized) && !/[@＝=\\?<>|\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFD]|%[a-f\d]{2}/iu.test(normalized) &&
    !/(?:\p{Nd}[ .()+-]*){7}|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:mailto|tel|https?|ftp):|\/\/|\bwww\.|[\p{L}\d-]+\.[\p{L}]{2,}(?=$|[^\p{L}])/iu.test(normalized);
}

export function apolloFilters(query: unknown) {
  if (!query || typeof query !== "object" || Array.isArray(query) ||
    (Object.getPrototypeOf(query) !== Object.prototype && Object.getPrototypeOf(query) !== null) ||
    Object.values(query).some(value => Array.isArray(value) && value.length > 100)) throw invalid();
  const decoded = S.decodeUnknownOption(filters, { onExcessProperty: "error" })(query);
  if (decoded._tag === "None") throw invalid();
  const { page = 1, per_page = 25, ...criteria } = decoded.value;
  if (!Object.keys(criteria).length) throw new Error("Apollo search requires a filter.");
  for (const key of arrays) {
    const values = criteria[key] ?? [];
    const distinct = new Set(values.map(value => value.normalize("NFKC").replace(/\s+/gu, " ").toLowerCase()));
    if (distinct.size !== values.length ||
      values.some(value => key === "q_organization_domains_list" ? secret.test(value) : !safeTerm(value))) throw invalid();
  }
  if (criteria.q_keywords && !safeTerm(criteria.q_keywords)) throw invalid();
  return { ...criteria, page, per_page };
}

const flag = S.Union([S.Boolean, S.Literals(["true", "false"])]);
const person = S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(100));
export const matchDetail = S.Struct({
  id: S.optionalKey(personIdSchema),
  email: S.optionalKey(S.String.check(S.isMaxLength(254), S.isPattern(/^[^\s@]+@(?:[a-z\d-]+\.)+[a-z]{2,63}$/i))),
  hashed_email: S.optionalKey(S.String.check(S.isPattern(/^(?:[a-f\d]{32}|[a-f\d]{64})$/i))),
  first_name: S.optionalKey(person), last_name: S.optionalKey(person), name: S.optionalKey(person.check(S.isMaxLength(200))),
  organization_name: S.optionalKey(term), domain: S.optionalKey(domainSchema),
  linkedin_url: S.optionalKey(S.String.check(S.isMaxLength(200),
    S.isPattern(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[\w-]{3,100}\/?$/i))),
});
export const matchOptions = S.Struct({
  reveal_personal_emails: S.optionalKey(flag), reveal_phone_number: S.optionalKey(flag),
  run_waterfall_email: S.optionalKey(flag), run_waterfall_phone: S.optionalKey(flag), poll_only: S.optionalKey(flag),
  webhook_url: S.optionalKey(S.String.check(S.isMaxLength(2048), S.isPattern(/^https:\/\/[^\s/?#]+\.[^\s]+$/))),
});
export type MatchDetail = typeof matchDetail.Type;

export function apolloDetail(input: unknown): MatchDetail {
  const decoded = S.decodeUnknownOption(matchDetail, { onExcessProperty: "error" })(input);
  if (decoded._tag === "None") throw invalid();
  const { id, first_name, last_name, name, organization_name } = decoded.value;
  if ((id !== undefined && !validApolloId(id)) ||
    [first_name, last_name, name, organization_name].some(value => value !== undefined && !safeTerm(value))) throw invalid();
  return decoded.value;
}

export function searchQuery(input: ReturnType<typeof apolloFilters>) {
  const params = new URLSearchParams();
  for (const key of arrays) for (const value of input[key] ?? []) params.append(key + "[]", value);
  if (input.q_keywords) params.set("q_keywords", input.q_keywords);
  params.set("page", String(input.page));
  params.set("per_page", String(input.per_page));
  return params;
}
