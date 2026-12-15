import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";
import type { ServerResponse } from "node:http";
import { asBoolean, asNumber, asRecord, asString, bearerToken, parseCookies, sendJson, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { decodeJwt, digestId, encodeJwt, isLoopbackHost, nowSeconds, verifyJwt } from "./infra.ts";

type Problem = { code: number; message: string };
type Zone = { id: string; name: string; created_on: string };
type DnsRecord = {
  id: string; zone_id: string; zone_name: string; name: string; type: string; content: string; proxied: boolean; proxiable: boolean;
  ttl: number; priority?: number; comment: string | null; tags: string[]; created_on: string; modified_on: string;
};
type Hyperdrive = {
  id: string; name: string; origin: { host: string; port: number; database: string; user: string; scheme: string }; password: string;
  caching: Record<string, unknown>; created_on: string; modified_on: string;
};
type R2Bucket = { name: string; jurisdiction: string; location: string; storage_class: "Standard" | "InfrequentAccess"; creation_date: string };
type R2Object = { body: Buffer; type: string; etag: string; uploaded: string; storage_class: R2Bucket["storage_class"] };
type WorkerDomain = { id: string; zone_id: string; zone_name: string; hostname: string; service: string; environment: string; cert_id: string };

export interface CloudflareEmulatorState {
  zones: Zone[];
  dns: DnsRecord[];
  hyperdrive: Hyperdrive[];
  domains: WorkerDomain[];
  buckets: R2Bucket[];
  objects: Map<R2Bucket, Map<string, R2Object>>;
  bucketLocations: Record<string, string>;
  accessTokens: { email: string; aud: string; sub: string; jti: string }[];
}

export const CLOUDFLARE_ACCOUNT_ID = digestId("cloudflare:account");
const ACCOUNT = { id: CLOUDFLARE_ACCOUNT_ID, name: "Example Account", type: "standard", settings: { enforce_twofactor: false }, created_on: "2026-01-05T00:00:00Z" };
const TYPES = ["A", "AAAA", "CNAME", "MX", "TXT", "NS"];
const hostname = /^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const stamp = () => new Date().toISOString();

function seed(): CloudflareEmulatorState {
  const created = "2026-01-05T00:00:00Z";
  const zones = ["example.com", "example.org"].map((name) => ({ id: digestId("cloudflare:zone:" + name), name, created_on: created }));
  const record = (zone: Zone, name: string, type: string, content: string, extra: Partial<DnsRecord> = {}): DnsRecord => ({
    id: digestId(`cloudflare:dns:${name}:${type}`), zone_id: zone.id, zone_name: zone.name, name, type, content,
    proxied: false, proxiable: ["A", "AAAA", "CNAME"].includes(type), ttl: 1, comment: null, tags: [], created_on: created, modified_on: created, ...extra,
  });
  const [com, org] = zones as [Zone, Zone];
  return {
    zones,
    dns: [
      record(com, "example.com", "A", "192.0.2.10", { proxied: true }),
      record(com, "www.example.com", "CNAME", "example.com", { proxied: true }),
      record(com, "example.com", "MX", "mail.example.com", { priority: 10, ttl: 3600 }),
      record(com, "example.com", "TXT", "v=spf1 -all", { ttl: 3600 }),
      record(org, "example.org", "AAAA", "2001:db8::10"),
    ],
    hyperdrive: [],
    domains: [],
    buckets: [],
    objects: new Map(),
    bucketLocations: {},
    accessTokens: [],
  };
}

const zoneView = (zone: Zone) => ({
  id: zone.id, name: zone.name, status: "active", paused: false, type: "full", development_mode: 0,
  name_servers: ["ada.ns.cloudflare.com", "bob.ns.cloudflare.com"], original_name_servers: null, original_registrar: null, original_dnshost: null,
  created_on: zone.created_on, modified_on: zone.created_on, activated_on: zone.created_on,
  meta: { step: 2, custom_certificate_quota: 0, page_rule_quota: 3, phishing_detected: false },
  owner: { id: null, type: "user", email: null }, account: { id: ACCOUNT.id, name: ACCOUNT.name },
  permissions: ["#dns_records:edit", "#dns_records:read", "#zone:read"],
  plan: { id: "0feeeeeeeeeeeeeeeeeeeeeeeeeeeeee", name: "Free Website", price: 0, currency: "USD", frequency: "", is_subscribed: false, can_subscribe: false, legacy_id: "free", legacy_discount: false, externally_managed: false },
});
const dnsView = (r: DnsRecord) => ({ ...r, locked: false, meta: { auto_added: false, managed_by_apps: false, managed_by_argo_tunnel: false }, settings: {} });
const hyperdriveView = ({ id, name, origin, caching, created_on, modified_on }: Hyperdrive) =>
  ({ id, name, origin, caching, created_on, modified_on });

function envelope(res: ServerResponse, status: number, result: unknown, info?: Record<string, number | string | boolean | string[]>) {
  sendJson(res, status, { success: true, errors: [], messages: [], result, ...(info ? { result_info: info } : {}) });
}
function failure(res: ServerResponse, status: number, ...errors: Problem[]) {
  sendJson(res, status, { success: false, errors, messages: [], result: null });
}

function page<T>(req: ParsedRequest, items: T[], perPageDefault: number, perPageMax: number): { items: T[]; info: Record<string, number> } | Problem {
  const pageNo = req.query.page === undefined ? 1 : Number(req.query.page);
  const per = req.query.per_page === undefined ? perPageDefault : Number(req.query.per_page);
  if (!Number.isInteger(pageNo) || pageNo < 1 || !Number.isInteger(per) || per < 1 || per > perPageMax) return { code: 1001, message: "Invalid pagination parameters" };
  const slice = items.slice((pageNo - 1) * per, pageNo * per);
  return { items: slice, info: { page: pageNo, per_page: per, count: slice.length, total_count: items.length, total_pages: Math.max(1, Math.ceil(items.length / per)) } };
}

function dnsProblem(zone: Zone, input: Record<string, unknown>, state: CloudflareEmulatorState, current?: DnsRecord): Problem | DnsRecord {
  const type = asString(input.type)?.toUpperCase() ?? current?.type;
  if (!type) return { code: 9000, message: "DNS record type is required." };
  if (!TYPES.includes(type)) return { code: 9004, message: `Record type ${type} is not supported.` };
  const rawName = (asString(input.name) ?? current?.name)?.toLowerCase().replace(/\.$/, "");
  if (!rawName) return { code: 9007, message: "DNS name is required." };
  const name = rawName === "@" ? zone.name : rawName === zone.name || rawName.endsWith("." + zone.name) ? rawName : `${rawName}.${zone.name}`;
  if (!hostname.test(name)) return { code: 9007, message: "DNS name is invalid." };
  const content = asString(input.content) ?? current?.content;
  if (!content) return { code: 9005, message: "Content for record is required." };
  if (type === "A" && !isIPv4(content)) return { code: 9005, message: "Content for A record must be a valid IPv4 address." };
  if (type === "AAAA" && !isIPv6(content)) return { code: 9006, message: "Content for AAAA record must be a valid IPv6 address." };
  if (["CNAME", "MX", "NS"].includes(type) && !hostname.test(content.toLowerCase().replace(/\.$/, ""))) return { code: 9007, message: `Content for ${type} record is invalid.` };
  if (type === "TXT" && content.length > 2048) return { code: 9100, message: "Content for TXT record is too long." };
  const ttl = input.ttl === undefined ? current?.ttl ?? 1 : asNumber(input.ttl);
  if (ttl === undefined || !Number.isInteger(ttl) || (ttl !== 1 && (ttl < 60 || ttl > 86400))) {
    return { code: 9021, message: "Invalid TTL. Must be between 60 and 86400 seconds, or 1 for Automatic." };
  }
  const proxiable = ["A", "AAAA", "CNAME"].includes(type);
  const proxied = input.proxied === undefined ? (current?.type === type ? current.proxied : false) : asBoolean(input.proxied);
  if (proxied === undefined) return { code: 9003, message: "proxied must be a boolean." };
  if (proxied && !proxiable) return { code: 9004, message: `This record type cannot be proxied.` };
  const priority = input.priority === undefined ? current?.priority : asNumber(input.priority);
  if (type === "MX" && (priority === undefined || !Number.isInteger(priority) || priority < 0 || priority > 65535)) {
    return { code: 9101, message: "MX records require a priority between 0 and 65535." };
  }
  const others = state.dns.filter((r) => r.zone_id === zone.id && r.name === name && r.id !== current?.id);
  if (others.some((r) => r.type === type && r.content === content)) return { code: 81058, message: "An identical record already exists." };
  if ((type === "CNAME" && others.length > 0) || others.some((r) => r.type === "CNAME")) {
    return { code: 81053, message: "An A, AAAA, or CNAME record with that host already exists." };
  }
  const now = stamp();
  const tags = Array.isArray(input.tags) ? input.tags.filter((t): t is string => typeof t === "string") : current?.tags ?? [];
  const comment = input.comment === undefined ? current?.comment ?? null : asString(input.comment) ?? null;
  return {
    id: current?.id ?? randomBytes(16).toString("hex"), zone_id: zone.id, zone_name: zone.name, name, type, content, proxied, proxiable, ttl,
    ...(type === "MX" ? { priority } : {}), comment, tags, created_on: current?.created_on ?? now, modified_on: now,
  };
}

function hyperdriveProblem(input: Record<string, unknown>, state: CloudflareEmulatorState, current?: Hyperdrive): Problem | Hyperdrive {
  const name = asString(input.name) ?? current?.name;
  if (!name || !/^[a-zA-Z0-9_-]{1,64}$/.test(name)) return { code: 2001, message: "name: must be 1-64 letters, digits, '-' or '_'" };
  if (state.hyperdrive.some((c) => c.name === name && c.id !== current?.id)) return { code: 2017, message: `A Hyperdrive config named ${name} already exists` };
  const origin = asRecord(input.origin) ?? (current ? {} : undefined);
  if (!origin) return { code: 2001, message: "origin: field required" };
  const pick = (key: "host" | "database" | "user") => asString(origin[key]) ?? current?.origin[key];
  const [host, database, user] = [pick("host"), pick("database"), pick("user")];
  const password = asString(origin.password) ?? current?.password;
  const scheme = asString(origin.scheme) ?? current?.origin.scheme ?? "postgres";
  const port = origin.port === undefined ? current?.origin.port : asNumber(origin.port);
  for (const [key, value] of Object.entries({ host, database, user, password })) if (!value) return { code: 2001, message: `origin.${key}: field required` };
  if (port === undefined || !Number.isInteger(port) || port < 1 || port > 65535) return { code: 2001, message: "origin.port: must be between 1 and 65535" };
  if (!["postgres", "postgresql", "mysql"].includes(scheme)) return { code: 2001, message: "origin.scheme: must be one of postgres, postgresql, mysql" };
  const caching = asRecord(input.caching) ?? current?.caching ?? { disabled: false };
  const now = stamp();
  return {
    id: current?.id ?? randomBytes(16).toString("hex"), name, origin: { host: host ?? "", port, database: database ?? "", user: user ?? "", scheme }, password: password ?? "",
    caching, created_on: current?.created_on ?? now, modified_on: now,
  };
}

function domainProblem(input: Record<string, unknown>, state: CloudflareEmulatorState): Problem | WorkerDomain {
  const [zoneId, host, service] = [asString(input.zone_id), asString(input.hostname)?.toLowerCase(), asString(input.service)];
  if (!host || !service || !zoneId) return { code: 100100, message: "zone_id, hostname and service are required" };
  const zone = state.zones.find((z) => z.id === zoneId);
  if (!zone) return { code: 100101, message: `Zone ${zoneId} not found` };
  if (!hostname.test(host) || (host !== zone.name && !host.endsWith("." + zone.name))) return { code: 100116, message: "Hostname must be within the zone" };
  const environment = asString(input.environment) ?? "production";
  const existing = state.domains.find((d) => d.hostname === host);
  if (existing && existing.service !== service && input.override_existing_origin !== true) {
    return { code: 100118, message: "Hostname already has an associated origin. Set override_existing_origin to replace it." };
  }
  if (!existing && state.dns.some((r) => r.name === host) && input.override_existing_dns_record !== true) {
    return { code: 100117, message: "Hostname already has externally managed DNS records. Set override_existing_dns_record to replace them." };
  }
  return { id: existing?.id ?? randomBytes(16).toString("hex"), zone_id: zone.id, zone_name: zone.name, hostname: host, service, environment, cert_id: digestId("cert:" + host, 36) };
}

function r2List(req: ParsedRequest, res: ServerResponse, buckets: R2Bucket[], jurisdiction: string) {
  const { direction = "asc", order = "name", name_contains: phrase = "", start_after: after, cursor, per_page = "20" } = req.query;
  const per = Number(per_page);
  const invalid = () => failure(res, 400, { code: 1001, message: "Invalid R2 list parameters" });
  if (!/^\d+$/.test(per_page) || per < 1 || per > 1000 || order !== "name" || !["asc", "desc"].includes(direction) ||
      (after !== undefined && cursor !== undefined)) return invalid();
  const scoped = buckets.filter((b) => b.jurisdiction === jurisdiction);
  const sorted = scoped.filter((b) => b.name.includes(phrase)).sort((a, b) => a.name < b.name ? -1 : 1);
  if (direction === "desc") sorted.reverse();
  const token = (b: R2Bucket) => digestId(JSON.stringify([req.namespace, jurisdiction, direction, phrase, b.name]));
  let start = 0;
  if (cursor !== undefined) {
    start = sorted.findIndex((b) => token(b) === cursor) + 1;
    if (!start) return invalid();
  } else if (after !== undefined) {
    start = sorted.findIndex((b) => direction === "asc" ? b.name > after : b.name < after);
    if (start < 0) start = sorted.length;
  }
  const page = sorted.slice(start, start + per);
  const last = page.at(-1);
  return envelope(res, 200, { buckets: page }, {
    per_page: per, total_count: scoped.length, ...(last && start + per < sorted.length ? { cursor: token(last) } : {}),
  });
}

const validClass = (value: unknown): value is R2Bucket["storage_class"] => value === "Standard" || value === "InfrequentAccess";

function listObjects(req: ParsedRequest, res: ServerResponse, bucket: R2Bucket, objects: Map<string, R2Object>) {
  const { prefix = "", delimiter, cursor, start_after: after, per_page = "20" } = req.query;
  const per = Number(per_page);
  const invalid = () => failure(res, 400, { code: 1001, message: "Invalid object list parameters" });
  if (!/^\d+$/.test(per_page) || per < 1 || per > 1000 || (cursor !== undefined && after !== undefined) ||
      (delimiter !== undefined && [...delimiter].length !== 1)) return invalid();
  const rows = new Map<string, R2Object | undefined>();
  for (const [key, object] of objects) {
    if (!key.startsWith(prefix)) continue;
    const cut = delimiter === undefined ? -1 : key.indexOf(delimiter, prefix.length);
    if (cut >= 0 && delimiter) rows.set(key.slice(0, cut + delimiter.length), undefined);
    else rows.set(key, object);
  }
  const compare = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));
  const keys = [...rows.keys()].filter(key => after === undefined || compare(key, after) > 0).sort(compare);
  const token = (key: string) => digestId(JSON.stringify([req.namespace, bucket.jurisdiction, bucket.name, prefix, delimiter, key]));
  const start = cursor === undefined ? 0 : keys.findIndex(key => token(key) === cursor) + 1;
  if (cursor !== undefined && !start) return invalid();
  const selected = keys.slice(start, start + per);
  const delimited: string[] = [];
  const result = selected.flatMap(key => {
    const object = rows.get(key);
    if (!object) { delimited.push(key); return []; }
    return [{ key, size: object.body.length, etag: object.etag, last_modified: object.uploaded, storage_class: object.storage_class,
      http_metadata: { contentType: object.type }, custom_metadata: {}, ssec: false }];
  });
  const more = start + per < keys.length;
  return envelope(res, 200, result, { per_page: per, is_truncated: more, delimited, ...(more ? { cursor: token(selected[per - 1]) } : {}) });
}

function r2Objects(req: ParsedRequest, res: ServerResponse, bucket: R2Bucket, objects: Map<string, R2Object>, path: string) {
  const invalid = (message: string) => failure(res, 400, { code: 1001, message });
  const collection = path === "/objects";
  if (collection ? req.method !== "GET" : !["GET", "PUT", "DELETE"].includes(req.method)) {
    return failure(res, 405, { code: 10405, message: "Method not allowed" });
  }
  if (collection) return listObjects(req, res, bucket, objects);
  let key: string;
  try { key = decodeURIComponent(path.slice("/objects/".length)); }
  catch { return invalid("Invalid object key"); }
  if (!key || Buffer.byteLength(key) > 1024 || /\p{Cc}/u.test(key)) return invalid("Invalid object key");
  if (req.method === "PUT") {
    const storage = req.headers["cf-r2-storage-class"] ?? bucket.storage_class;
    if (!validClass(storage)) return invalid("Invalid cf-r2-storage-class header");
    const body = req.rawBytes;
    const etag = createHash("md5").update(body).digest("hex");
    const uploaded = stamp();
    objects.set(key, { body, type: req.headers["content-type"] ?? "application/octet-stream", etag, uploaded, storage_class: storage });
    return envelope(res, 200, { key, etag, uploaded, size: String(body.length), storage_class: storage, version: randomUUID() });
  }
  if (req.method === "DELETE") {
    objects.delete(key);
    return envelope(res, 200, { key });
  }
  const object = objects.get(key);
  if (!object) return failure(res, 404, { code: 10007, message: "Object not found" });
  const etag = '"' + object.etag + '"';
  const modified = new Date(object.uploaded).toUTCString();
  const none = req.headers["if-none-match"];
  const cached = none === undefined ? Date.parse(req.headers["if-modified-since"] ?? "") >= Date.parse(modified)
    : none.split(",").some(tag => tag.trim() === "*" || tag.trim().replace(/^W\//, "") === etag);
  res.setHeader("etag", etag);
  res.setHeader("last-modified", modified);
  res.setHeader("cache-control", "no-cache");
  if (cached) { res.writeHead(304); res.end(); return; }
  res.writeHead(200, { "content-type": object.type, "content-length": object.body.length,
    "content-security-policy": "sandbox; default-src 'none'", "x-content-type-options": "nosniff" });
  res.end(object.body);
}

function r2Bucket(req: ParsedRequest, res: ServerResponse, state: CloudflareEmulatorState, pathName?: string, objectsPath?: string) {
  const jurisdiction = req.headers["cf-r2-jurisdiction"] ?? "default";
  const invalid = (message: string) => failure(res, 400, { code: 1001, message });
  if (!["default", "eu", "us", "fedramp", "fedramp-high"].includes(jurisdiction)) return invalid("Unknown jurisdiction");
  if (!pathName && req.method === "GET") return r2List(req, res, state.buckets, jurisdiction);
  if (!objectsPath && !(pathName ? ["GET", "PATCH", "DELETE"].includes(req.method) : req.method === "POST")) {
    return failure(res, 405, { code: 10405, message: "Method not allowed" });
  }
  const body = asRecord(req.body) ?? {};
  const name = pathName ?? asString(body.name);
  if (!name || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(name)) return failure(res, 400, { code: 10005, message: "Invalid bucket name" });
  const index = state.buckets.findIndex((b) => b.name === name && b.jurisdiction === jurisdiction);
  const bucket = state.buckets[index];
  if (req.method === "POST" && !objectsPath) {
    if (bucket) return failure(res, 409, { code: 10073, message: "Bucket already exists" });
    const { locationHint, storageClass = "Standard" } = body;
    if (!validClass(storageClass)) return invalid("Invalid storage class");
    const regions = jurisdiction === "default" ? ["wnam", "enam", "apac", "eeur", "weur", "oc"]
      : jurisdiction === "eu" ? ["weur", "eeur"] : ["enam", "wnam"];
    if (locationHint !== undefined && (typeof locationHint !== "string" || !regions.includes(locationHint))) return invalid("Invalid location hint");
    const key = jurisdiction + ":" + name;
    const location = state.bucketLocations[key] ??= locationHint ?? regions[0];
    const created = { name, jurisdiction, location, storage_class: storageClass, creation_date: stamp() };
    state.buckets.push(created);
    return envelope(res, 200, created);
  }
  if (!bucket) return failure(res, 404, { code: 10006, message: "Bucket not found" });
  if (objectsPath) {
    const objects = state.objects.get(bucket) ?? new Map<string, R2Object>();
    state.objects.set(bucket, objects);
    return r2Objects(req, res, bucket, objects, objectsPath);
  }
  if (req.method === "DELETE") {
    if (state.objects.get(bucket)?.size) return failure(res, 409, { code: 10008, message: "Bucket is not empty" });
    state.objects.delete(bucket);
    state.buckets.splice(index, 1);
    return envelope(res, 200, {});
  }
  if (req.method === "PATCH") {
    const storage = req.headers["cf-r2-storage-class"];
    if (!validClass(storage)) return invalid("Invalid cf-r2-storage-class header");
    bucket.storage_class = storage;
  }
  return envelope(res, 200, bucket);
}

function filterBy<T extends object>(items: T[], wanted: Readonly<Record<string, string | undefined>>): T[] {
  return items.filter((item) => Object.entries(wanted).every(([key, value]) => value === undefined || String((item as Record<string, unknown>)[key]).toLowerCase() === value.toLowerCase()));
}

export async function createCloudflareEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<CloudflareEmulatorState>> {
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = keys.publicKey.export({ format: "jwk" });
  const kid = digestId("access:" + String(jwk.n), 64);
  const issue = (origin: string, claims: { email: string; aud: string; sub: string; jti: string; ttl: number; country: string }) => {
    const iat = nowSeconds();
    return encodeJwt({ alg: "RS256", kid, typ: "JWT" }, {
      aud: [claims.aud], email: claims.email, exp: iat + claims.ttl, iat, nbf: iat, iss: origin, type: "app",
      identity_nonce: claims.jti.slice(0, 16), sub: claims.sub, country: claims.country,
    }, (input) => sign("sha256", Buffer.from(input), keys.privateKey));
  };
  return createFixtureServer<CloudflareEmulatorState>({
    options,
    createInitial: seed,
    serializeState: ({ zones, dns, domains, buckets, hyperdrive, accessTokens }) => ({
      zones, dns, domains, buckets, hyperdrive: hyperdrive.map(hyperdriveView), accessTokens: accessTokens.map(({ email, aud }) => ({ email, aud })),
    }),
    onControl: (req, res, ctx) => {
      if (req.method !== "POST" || req.pathname !== "/__control/access/token") return false;
      const body = asRecord(req.body) ?? {};
      const [email, aud] = [asString(body.email), asString(body.aud)];
      const ttl = asNumber(body.ttl) ?? 86400;
      if (!email || !/^[^@\s]+@[^@\s]+$/.test(email) || !aud || !Number.isInteger(ttl) || ttl < 1) {
        sendJson(res, 400, { ok: false, error: "Send email, aud and an optional positive integer ttl" });
        return true;
      }
      const grant = { email, aud, sub: randomUUID(), jti: randomBytes(16).toString("hex") };
      ctx.getState().accessTokens.push(grant);
      const token = issue("http://" + (req.headers.host ?? "127.0.0.1"), { ...grant, ttl, country: asString(body.country) ?? "US" });
      sendJson(res, 200, { ok: true, token, header: "Cf-Access-Jwt-Assertion", cookie: "CF_Authorization" });
      return true;
    },
    onRequest: (req, res, ctx) => {
      if (!isLoopbackHost(req, res)) return failure(res, 403, { code: 10000, message: "Local requests only" });
      const state = ctx.getState();
      const origin = "http://" + (req.headers.host ?? "");
      if (req.method === "GET" && req.pathname === "/cdn-cgi/access/certs") {
        return sendJson(res, 200, { keys: [{ kid, kty: "RSA", alg: "RS256", use: "sig", e: jwk.e, n: jwk.n }] });
      }
      if (req.method === "GET" && req.pathname === "/cdn-cgi/access/get-identity") {
        const jwt = decodeJwt(parseCookies(req.headers.cookie).CF_Authorization ?? req.headers["cf-access-jwt-assertion"]);
        const exp = asNumber(jwt?.claims.exp) ?? 0;
        const grant = state.accessTokens.find((g) => g.sub === jwt?.claims.sub);
        if (!jwt || jwt.header.kid !== kid || !verifyJwt(jwt, keys.publicKey) || exp < nowSeconds() || jwt.claims.iss !== origin || !grant) {
          return sendJson(res, 401, { err: "unauthorized" });
        }
        return sendJson(res, 200, {
          id: grant.jti, name: grant.email.split("@")[0], email: grant.email, user_uuid: grant.sub, account_id: ACCOUNT.id, iat: jwt.claims.iat,
          ip: "127.0.0.1", auth_status: "NONE", common_name: "", service_token_status: false, is_warp: false, is_gateway: false,
          idp: { id: digestId("access:idp"), type: "onetimepin" }, geo: { country: jwt.claims.country }, groups: [], devicePosture: {}, version: 2,
        });
      }
      if (!req.pathname.startsWith("/client/v4/")) return failure(res, 404, { code: 7000, message: "No route for that URI" });
      const auth = req.headers.authorization;
      if (!auth && !req.headers["x-auth-key"]) return failure(res, 400, { code: 9106, message: "Missing X-Auth-Key, X-Auth-Email or Authorization headers" });
      if (auth && !bearerToken(req.headers)) {
        return sendJson(res, 400, { success: false, errors: [{ code: 6003, message: "Invalid request headers", error_chain: [{ code: 6111, message: "Invalid format for Authorization header" }] }], messages: [], result: null });
      }
      if (!isMarker("cloudflare", req.method, req.pathname, "authorization", auth)) return failure(res, 403, { code: 9109, message: "Invalid access token" });
      const path = req.pathname.slice("/client/v4".length);
      const body = asRecord(req.body) ?? {};
      if (path === "/graphql" && req.method === "POST" && body.operationName === "getR2StorageMetrics") {
        const variables = asRecord(body.variables);
        const name = asString(asRecord(variables?.filter)?.bucketName);
        const query = asString(body.query);
        if (!query?.includes("r2StorageAdaptiveGroups") || !name) {
          return sendJson(res, 400, { data: null, errors: [{ message: "Invalid R2 storage query" }] });
        }
        if (variables?.accountTag !== ACCOUNT.id) return sendJson(res, 403, { data: null, errors: [{ message: "Unknown account" }] });
        const found = state.buckets.find((b) => (b.jurisdiction === "default" ? b.name : b.jurisdiction + "_" + b.name) === name);
        const objects = found && state.objects.get(found);
        const payloadSize = [...(objects?.values() ?? [])].reduce((bytes, object) => bytes + object.body.length, 0);
        const groups = found ? [{ max: { objectCount: objects?.size ?? 0, payloadSize, metadataSize: 0 }, dimensions: { datetime: stamp() } }] : [];
        return sendJson(res, 200, { data: { viewer: { accounts: [{ r2StorageAdaptiveGroups: groups }] } }, errors: [] });
      }
      const route = (pattern: RegExp) => pattern.exec(path);
      if (req.method === "GET" && path === "/user/tokens/verify") {
        return sendJson(res, 200, { success: true, errors: [], messages: [{ code: 10000, message: "This API Token is valid and active", type: null }], result: { id: digestId("cloudflare:token"), status: "active" } });
      }
      if (req.method === "GET" && path === "/accounts") return envelope(res, 200, [ACCOUNT], { page: 1, per_page: 20, count: 1, total_count: 1, total_pages: 1 });
      const account = route(/^\/accounts\/([^/]+)(\/.*)?$/);
      if (account && account[1] !== ACCOUNT.id) return failure(res, 403, { code: 9109, message: "Unauthorized to access requested resource" });
      if (account && req.method === "GET" && !account[2]) return envelope(res, 200, ACCOUNT);
      if (req.method === "GET" && path === "/zones") {
        const zones = state.zones.filter((z) => (!req.query.name || z.name === req.query.name.toLowerCase()) &&
          (!req.query.status || req.query.status === "active") && (!req.query["account.id"] || req.query["account.id"] === ACCOUNT.id));
        const paged = page(req, zones, 20, 50);
        return "code" in paged ? failure(res, 400, paged) : envelope(res, 200, paged.items.map(zoneView), paged.info);
      }
      const zoneMatch = route(/^\/zones\/([^/]+)(\/dns_records(?:\/([^/]+))?)?$/);
      if (zoneMatch) {
        const zone = state.zones.find((z) => z.id === zoneMatch[1]);
        if (!zone) {
          return /^[0-9a-f]{32}$/.test(zoneMatch[1] ?? "")
            ? failure(res, 404, { code: 1001, message: "Invalid zone identifier" })
            : failure(res, 400, { code: 7003, message: `Could not route to ${req.pathname}, perhaps your object identifier is invalid?` }, { code: 7000, message: "No route for that URI" });
        }
        if (!zoneMatch[2]) return req.method === "GET" ? envelope(res, 200, zoneView(zone)) : failure(res, 405, { code: 10405, message: "Method not allowed" });
        const recordId = zoneMatch[3];
        if (!recordId) {
          if (req.method === "GET") {
            const order = req.query.order;
            const rows = filterBy(state.dns.filter((r) => r.zone_id === zone.id), {
              type: req.query.type, name: req.query["name.exact"] ?? req.query.name, content: req.query["content.exact"] ?? req.query.content, proxied: req.query.proxied,
            });
            const sorted = order && ["type", "name", "content", "ttl", "proxied"].includes(order)
              ? [...rows].sort((a, b) => String(a[order as keyof DnsRecord]).localeCompare(String(b[order as keyof DnsRecord])) * (req.query.direction === "desc" ? -1 : 1))
              : rows;
            const paged = page(req, sorted, 100, 5000);
            return "code" in paged ? failure(res, 400, paged) : envelope(res, 200, paged.items.map(dnsView), paged.info);
          }
          if (req.method !== "POST") return failure(res, 405, { code: 10405, message: "Method not allowed" });
          const created = dnsProblem(zone, body, state);
          if ("code" in created) return failure(res, 400, created);
          state.dns.push(created);
          return envelope(res, 200, dnsView(created));
        }
        const index = state.dns.findIndex((r) => r.id === recordId && r.zone_id === zone.id);
        const current = state.dns[index];
        if (!current) return failure(res, 404, { code: 81044, message: "Record does not exist." });
        if (req.method === "GET") return envelope(res, 200, dnsView(current));
        if (req.method === "DELETE") {
          state.dns.splice(index, 1);
          return envelope(res, 200, { id: current.id });
        }
        if (req.method !== "PUT" && req.method !== "PATCH") return failure(res, 405, { code: 10405, message: "Method not allowed" });
        if (req.method === "PUT" && ["type", "name", "content"].some((k) => body[k] === undefined)) return failure(res, 400, { code: 9000, message: "type, name and content are required." });
        const updated = dnsProblem(zone, req.method === "PUT" ? { ...body, ttl: body.ttl ?? 1, proxied: body.proxied ?? false } : body, state, current);
        if ("code" in updated) return failure(res, 400, updated);
        state.dns[index] = updated;
        return envelope(res, 200, dnsView(updated));
      }
      const buckets = account && /^\/r2\/buckets(?:\/([^/]+)(\/objects(?:\/.*)?)?)?$/.exec(account[2] ?? "");
      if (buckets) return r2Bucket(req, res, state, buckets[1], buckets[2]);
      const hyper = account && /^\/hyperdrive\/configs(?:\/([^/]+))?$/.exec(account[2] ?? "");
      if (hyper) {
        const id = hyper[1];
        if (!id && req.method === "GET") return envelope(res, 200, state.hyperdrive.map(hyperdriveView));
        if (!id && req.method === "POST") {
          const created = hyperdriveProblem(body, state);
          if ("code" in created) return failure(res, created.code === 2017 ? 409 : 400, created);
          state.hyperdrive.push(created);
          return envelope(res, 200, hyperdriveView(created));
        }
        const index = state.hyperdrive.findIndex((c) => c.id === id);
        const current = state.hyperdrive[index];
        if (!id || !current) return failure(res, 404, { code: 2005, message: "Hyperdrive config not found" });
        if (req.method === "GET") return envelope(res, 200, hyperdriveView(current));
        if (req.method === "DELETE") {
          state.hyperdrive.splice(index, 1);
          return envelope(res, 200, null);
        }
        if (req.method !== "PUT" && req.method !== "PATCH") return failure(res, 405, { code: 10405, message: "Method not allowed" });
        if (req.method === "PUT" && (!body.name || !asRecord(body.origin)?.password)) return failure(res, 400, { code: 2001, message: "name and origin with password are required" });
        const updated = hyperdriveProblem(body, state, current);
        if ("code" in updated) return failure(res, updated.code === 2017 ? 409 : 400, updated);
        state.hyperdrive[index] = updated;
        return envelope(res, 200, hyperdriveView(updated));
      }
      const domains = account && /^\/workers\/domains(?:\/([^/]+))?$/.exec(account[2] ?? "");
      if (domains) {
        const id = domains[1];
        if (!id && req.method === "GET") {
          return envelope(res, 200, filterBy(state.domains, Object.fromEntries(["zone_name", "service", "zone_id", "hostname", "environment"].map((k) => [k, req.query[k]]))));
        }
        if (!id && req.method === "PUT") {
          const attached = domainProblem(body, state);
          if ("code" in attached) return failure(res, attached.code >= 100117 ? 409 : attached.code === 100101 ? 404 : 400, attached);
          state.domains = [...state.domains.filter((d) => d.hostname !== attached.hostname), attached];
          return envelope(res, 200, attached);
        }
        const current = state.domains.find((d) => d.id === id);
        if (!id || !current) return failure(res, 404, { code: 100114, message: "Domain not found" });
        if (req.method === "GET") return envelope(res, 200, current);
        if (req.method === "DELETE") {
          state.domains = state.domains.filter((d) => d !== current);
          return envelope(res, 200, null);
        }
        return failure(res, 405, { code: 10405, message: "Method not allowed" });
      }
      return failure(res, 400, { code: 7000, message: "No route for that URI" });
    },
  });
}
