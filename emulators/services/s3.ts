import { createHash, createHmac, randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
import { crc32 } from "node:zlib";
import { CORS_HEADERS, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { awsSecret } from "../data/markers.ts";
import { isLoopbackHost, sha256, verifySigV4, type SigV4Grant } from "./infra.ts";

type Stored = { body: Buffer; etag: string; lastModified: Date; headers: Record<string, string>; parts?: number };
type Upload = { bucket: string; key: string; initiated: Date; headers: Record<string, string>; parts: Map<number, { etag: string; body: Buffer }> };
type Bucket = { created: Date; region: string; objects: Map<string, Stored> };

export interface S3EmulatorState {
  buckets: Map<string, Bucket>;
  uploads: Map<string, Upload>;
}

const NS = "http://s3.amazonaws.com/doc/2006-03-01/";
const MIN_PART = 5 * 1024 * 1024;
const OWNER = { id: sha256("s3:owner"), name: "example-owner" };
const kept = /^(?:content-type|content-encoding|content-disposition|content-language|cache-control|expires|x-amz-meta-[\w.-]+|x-amz-checksum-(?:crc32|crc32c|sha1|sha256)|x-amz-storage-class|x-amz-website-redirect-location)$/;
const messages: Readonly<Record<string, [number, string]>> = {
  AccessDenied: [403, "Access Denied"],
  AuthorizationHeaderMalformed: [400, "The authorization header is malformed."],
  AuthorizationQueryParametersError: [400, "Query-string authentication version 4 requires the X-Amz-Algorithm, X-Amz-Credential, X-Amz-Signature, X-Amz-Date, X-Amz-SignedHeaders, and X-Amz-Expires parameters."],
  BadDigest: [400, "The Content-MD5 or checksum value that you specified did not match what the server received."],
  BucketAlreadyOwnedByYou: [409, "Your previous request to create the named bucket succeeded and you already own it."],
  BucketNotEmpty: [409, "The bucket you tried to delete is not empty"],
  EntityTooSmall: [400, "Your proposed upload is smaller than the minimum allowed object size."],
  IncompleteBody: [400, "You did not provide the number of bytes specified by the Content-Length HTTP header."],
  InvalidAccessKeyId: [403, "The AWS Access Key Id you provided does not exist in our records."],
  InvalidArgument: [400, "Invalid Argument"],
  InvalidBucketName: [400, "The specified bucket is not valid."],
  InvalidPart: [400, "One or more of the specified parts could not be found.  The part may not have been uploaded, or the specified entity tag may not match the part's entity tag."],
  InvalidPartOrder: [400, "The list of parts was not in ascending order. Parts must be ordered by part number."],
  InvalidRange: [416, "The requested range is not satisfiable"],
  InvalidRequest: [400, "Invalid Request"],
  MalformedXML: [400, "The XML you provided was not well-formed or did not validate against our published schema."],
  MethodNotAllowed: [405, "The specified method is not allowed against this resource."],
  NoSuchBucket: [404, "The specified bucket does not exist"],
  NoSuchKey: [404, "The specified key does not exist."],
  NoSuchUpload: [404, "The specified upload does not exist. The upload ID may be invalid, or the upload may have been aborted or completed."],
  NotImplemented: [501, "A header you provided implies functionality that is not implemented"],
  PreconditionFailed: [412, "At least one of the pre-conditions you specified did not hold"],
  RequestTimeTooSkewed: [403, "The difference between the request time and the current time is too large."],
  SignatureDoesNotMatch: [403, "The request signature we calculated does not match the signature you provided. Check your key and signing method."],
  XAmzContentSHA256Mismatch: [400, "The provided 'x-amz-content-sha256' header does not match what was computed."],
};

class S3Error extends Error {
  readonly code: string;
  readonly detail: Record<string, string>;
  constructor(code: string, detail: Record<string, string> = {}, message?: string) {
    super(message ?? messages[code]?.[1] ?? code);
    this.code = code;
    this.detail = detail;
  }
}

const esc = (value: string) => value.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c] ?? c);
const tag = (name: string, value: string | number | boolean | undefined) => (value === undefined ? "" : `<${name}>${esc(String(value))}</${name}>`);
const xml = (root: string, inner: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="${NS}">${inner}</${root}>`;
const validBucket = (name: string) => /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name) && !/\.\.|^\d+\.\d+\.\d+\.\d+$/.test(name);
const md5 = (data: Buffer) => createHash("md5").update(data).digest();
const unquote = (etag: string) => etag.replace(/^"|"$/g, "").replace(/^&quot;|&quot;$/g, "");

function reply(res: ServerResponse, status: number, headers: Record<string, string>, body?: Buffer | string, head = false) {
  const bytes = body === undefined ? Buffer.alloc(0) : Buffer.from(body);
  res.writeHead(status, {
    ...CORS_HEADERS, "access-control-expose-headers": "ETag, Content-Range, Content-Length, x-amz-request-id, x-amz-version-id",
    "x-amz-request-id": randomBytes(8).toString("hex").toUpperCase(), "x-amz-id-2": randomBytes(24).toString("base64"),
    ...(body === undefined ? {} : { "content-type": "application/xml" }), ...headers, "content-length": String(headers["content-length"] ?? bytes.length),
  });
  res.end(head ? undefined : bytes);
}

function decodeChunked(body: Buffer, grant: SigV4Grant): { data: Buffer; trailers: Record<string, string> } {
  const signed = grant.payloadHash.startsWith("STREAMING-AWS4-HMAC-SHA256-PAYLOAD");
  const chunks: Buffer[] = [];
  let at = 0;
  let previous = grant.signature;
  for (;;) {
    const eol = body.indexOf("\r\n", at);
    if (eol < 0) throw new S3Error("IncompleteBody");
    const [size = "", ...ext] = body.subarray(at, eol).toString("latin1").split(";");
    const length = Number.parseInt(size, 16);
    if (!/^[0-9a-f]+$/i.test(size) || eol + 2 + length > body.length) throw new S3Error("IncompleteBody");
    const data = body.subarray(eol + 2, eol + 2 + length);
    if (signed) {
      const sig = ext.find((e) => e.startsWith("chunk-signature="))?.slice(16);
      const toSign = ["AWS4-HMAC-SHA256-PAYLOAD", grant.amzDate, grant.scope, previous, sha256(""), sha256(data)].join("\n");
      const expected = createHmac("sha256", grant.signingKey).update(toSign).digest("hex");
      if (sig !== expected) throw new S3Error("SignatureDoesNotMatch");
      previous = expected;
    }
    at = eol + 2 + length;
    if (length === 0) break;
    chunks.push(data);
    at += 2;
  }
  const trailers = Object.fromEntries(body.subarray(at).toString("latin1").split("\r\n").filter((l) => l.includes(":"))
    .map((l) => [l.slice(0, l.indexOf(":")).trim().toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]));
  return { data: Buffer.concat(chunks), trailers };
}

function checksums(body: Buffer, headers: Record<string, string>) {
  const md = headers["content-md5"];
  if (md !== undefined && md !== md5(body).toString("base64")) throw new S3Error("BadDigest", {}, "The Content-MD5 you specified did not match what we received.");
  const computed: Record<string, () => string> = {
    "x-amz-checksum-crc32": () => { const b = Buffer.alloc(4); b.writeUInt32BE(crc32(body)); return b.toString("base64"); },
    "x-amz-checksum-sha1": () => createHash("sha1").update(body).digest("base64"),
    "x-amz-checksum-sha256": () => createHash("sha256").update(body).digest("base64"),
  };
  for (const [name, compute] of Object.entries(computed)) {
    if (headers[name] !== undefined && headers[name] !== compute()) {
      throw new S3Error("BadDigest", {}, `The ${name.slice(15).toUpperCase()} you specified did not match the calculated checksum.`);
    }
  }
}

function list(req: ParsedRequest, name: string, bucket: Bucket, v2: boolean): string {
  const q = req.query;
  const prefix = q.prefix ?? "";
  const delimiter = q.delimiter ?? "";
  const maxKeys = q["max-keys"] === undefined ? 1000 : Number(q["max-keys"]);
  if (!Number.isInteger(maxKeys) || maxKeys < 0) throw new S3Error("InvalidArgument", { ArgumentName: "max-keys" }, "Provided max-keys not an integer or within integer range");
  if (q["encoding-type"] !== undefined && q["encoding-type"] !== "url") throw new S3Error("InvalidArgument", { ArgumentName: "encoding-type" }, "Invalid Encoding Method specified in Request");
  let after = v2 ? q["start-after"] ?? "" : q.marker ?? "";
  if (v2 && q["continuation-token"] !== undefined) {
    after = Buffer.from(q["continuation-token"], "base64url").toString("utf8");
    if (!after) throw new S3Error("InvalidArgument", { ArgumentName: "continuation-token" }, "The continuation token provided is incorrect");
  }
  const keys = [...bucket.objects.keys()].filter((k) => k.startsWith(prefix) && k > after).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const items: ({ key: string } | { prefix: string })[] = [];
  let last = "";
  let truncated = false;
  for (const key of keys) {
    const rest = key.slice(prefix.length);
    const cut = delimiter ? rest.indexOf(delimiter) : -1;
    const common = cut >= 0 ? prefix + rest.slice(0, cut + delimiter.length) : undefined;
    const previous = items.at(-1);
    if (common !== undefined && previous && "prefix" in previous && previous.prefix === common) {
      last = key;
      continue;
    }
    if (items.length >= Math.min(maxKeys, 1000)) {
      truncated = true;
      break;
    }
    items.push(common !== undefined ? { prefix: common } : { key });
    last = key;
  }
  const enc = (value: string) => (q["encoding-type"] === "url" ? encodeURIComponent(value) : value);
  const contents = items.map((item) => {
    if ("prefix" in item) return `<CommonPrefixes>${tag("Prefix", enc(item.prefix))}</CommonPrefixes>`;
    const object = bucket.objects.get(item.key);
    const owner = !v2 || q["fetch-owner"] === "true" ? `<Owner>${tag("ID", OWNER.id)}${tag("DisplayName", OWNER.name)}</Owner>` : "";
    return `<Contents>${tag("Key", enc(item.key))}${tag("LastModified", object?.lastModified.toISOString())}${tag("ETag", object?.etag)}${tag("Size", object?.body.length)}${owner}${tag("StorageClass", "STANDARD")}</Contents>`;
  });
  const head = tag("Name", name) + tag("Prefix", enc(prefix)) + (delimiter ? tag("Delimiter", enc(delimiter)) : "") + tag("MaxKeys", maxKeys) +
    (q["encoding-type"] ? tag("EncodingType", "url") : "") + tag("IsTruncated", truncated);
  const paging = v2
    ? tag("KeyCount", items.length) + tag("ContinuationToken", q["continuation-token"]) + tag("StartAfter", q["start-after"] && enc(q["start-after"])) +
      (truncated ? tag("NextContinuationToken", Buffer.from(last).toString("base64url")) : "")
    : tag("Marker", enc(q.marker ?? "")) + (truncated && delimiter ? tag("NextMarker", enc(last)) : "");
  return xml("ListBucketResult", head + paging + contents.join(""));
}

function range(header: string | undefined, size: number): [number, number] | undefined {
  if (!header) return undefined;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return undefined;
  const [start, end] = m[1] === "" ? [Math.max(0, size - Number(m[2])), size - 1] : [Number(m[1]), m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1)];
  if (start >= size || start > end) throw new S3Error("InvalidRange", { RangeRequested: header, ActualObjectSize: String(size) });
  return [start, end];
}

function storedHeaders(headers: Record<string, string>, trailers: Record<string, string> = {}): Record<string, string> {
  const stored = Object.fromEntries(Object.entries({ ...headers, ...trailers }).filter(([k]) => kept.test(k)));
  const encoding = (stored["content-encoding"] ?? "").split(",").map((token) => token.trim()).filter((token) => token && token.toLowerCase() !== "aws-chunked").join(", ");
  if (encoding) stored["content-encoding"] = encoding;
  else delete stored["content-encoding"];
  return stored;
}

export async function createS3Emulator(options: EmulatorOptions = {}): Promise<RunningEmulator<S3EmulatorState>> {
  return createFixtureServer<S3EmulatorState>({
    options: { ...options, maxBodyBytes: options.maxBodyBytes ?? 64 * 1024 * 1024 },
    createInitial: () => ({ buckets: new Map(), uploads: new Map() }),
    serializeState: (state) => ({
      buckets: Object.fromEntries([...state.buckets].map(([name, b]) => [name, {
        region: b.region, objects: Object.fromEntries([...b.objects].map(([key, o]) => [key, { size: o.body.length, etag: o.etag, contentType: o.headers["content-type"] ?? "binary/octet-stream" }])),
      }])),
      uploads: [...state.uploads].map(([uploadId, u]) => ({ uploadId, bucket: u.bucket, key: u.key, parts: [...u.parts.keys()] })),
    }),
    onRequest: (req, res, ctx) => {
      const head = req.method === "HEAD";
      let resource = "/";
      try {
        if (!isLoopbackHost(req, res, true)) throw new S3Error("AccessDenied");
        const host = (req.headers.host ?? "").toLowerCase().replace(/:\d+$/, "");
        const virtual = host.endsWith(".localhost") ? host.slice(0, -".localhost".length) : undefined;
        const raw = req.url.pathname;
        const slash = raw.indexOf("/", 1);
        const bucketName = virtual ?? decodeURIComponent(slash < 0 ? raw.slice(1) : raw.slice(1, slash));
        const key = decodeURIComponent(virtual !== undefined ? raw.slice(1) : slash < 0 ? "" : raw.slice(slash + 1));
        resource = "/" + [bucketName, key].filter(Boolean).join("/");
        if (!req.url.searchParams.has("X-Amz-Algorithm") && req.headers.authorization && !req.headers["x-amz-content-sha256"]) {
          throw new S3Error("InvalidRequest", {}, "Missing required header for this request: x-amz-content-sha256");
        }
        const grant = verifySigV4(req, "s3", awsSecret, undefined);
        if (typeof grant === "string") {
          const presigned = req.url.searchParams.has("X-Amz-Algorithm");
          throw grant === "missing" ? new S3Error("AccessDenied")
            : grant === "malformed" ? new S3Error(presigned ? "AuthorizationQueryParametersError" : "AuthorizationHeaderMalformed")
            : grant === "unknownKey" ? new S3Error("InvalidAccessKeyId")
            : grant === "skew" ? new S3Error("RequestTimeTooSkewed")
            : grant === "expired" ? new S3Error("AccessDenied", {}, "Request has expired")
            : grant === "contentHash" ? new S3Error("XAmzContentSHA256Mismatch")
            : new S3Error("SignatureDoesNotMatch");
        }
        let body = req.rawBytes;
        let trailers: Record<string, string> = {};
        if (grant.payloadHash.startsWith("STREAMING-")) {
          ({ data: body, trailers } = decodeChunked(req.rawBytes, grant));
          const declared = req.headers["x-amz-decoded-content-length"];
          if (declared !== undefined && Number(declared) !== body.length) throw new S3Error("IncompleteBody");
        }
        checksums(body, { ...req.headers, ...trailers });
        const state = ctx.getState();
        const q = req.url.searchParams;
        const origin = "http://" + (req.headers.host ?? "");
        if (!bucketName) {
          if (req.method !== "GET") throw new S3Error("MethodNotAllowed");
          const buckets = [...state.buckets].map(([name, b]) => `<Bucket>${tag("Name", name)}${tag("CreationDate", b.created.toISOString())}${tag("BucketRegion", b.region)}</Bucket>`);
          return reply(res, 200, {}, xml("ListAllMyBucketsResult", `<Owner>${tag("ID", OWNER.id)}${tag("DisplayName", OWNER.name)}</Owner><Buckets>${buckets.join("")}</Buckets>`));
        }
        const bucket = state.buckets.get(bucketName);
        if (!key) {
          if (req.method === "PUT") {
            if ([...q.keys()].some((k) => !k.startsWith("X-Amz-") && k !== "x-id")) throw new S3Error("NotImplemented");
            if (!validBucket(bucketName)) throw new S3Error("InvalidBucketName", { BucketName: bucketName });
            if (bucket) throw new S3Error("BucketAlreadyOwnedByYou", { BucketName: bucketName });
            const constraint = /<LocationConstraint>([^<]*)<\/LocationConstraint>/.exec(body.toString("utf8"))?.[1];
            if (body.length > 0 && !/<CreateBucketConfiguration[\s>]/.test(body.toString("utf8"))) throw new S3Error("MalformedXML");
            state.buckets.set(bucketName, { created: new Date(), region: constraint || grant.region, objects: new Map() });
            return reply(res, 200, { location: "/" + bucketName });
          }
          if (!bucket) throw new S3Error("NoSuchBucket", { BucketName: bucketName });
          if (head) return reply(res, 200, { "x-amz-bucket-region": bucket.region, "x-amz-access-point-alias": "false" }, undefined, true);
          if (req.method === "DELETE") {
            if (bucket.objects.size > 0) throw new S3Error("BucketNotEmpty", { BucketName: bucketName });
            state.buckets.delete(bucketName);
            return reply(res, 204, {});
          }
          if (req.method !== "GET") throw new S3Error(req.method === "POST" ? "NotImplemented" : "MethodNotAllowed");
          if (q.has("location")) return reply(res, 200, {}, xml("LocationConstraint", esc(bucket.region === "us-east-1" ? "" : bucket.region)));
          if (q.has("uploads") || q.has("versions") || q.has("cors") || q.has("policy")) throw new S3Error("NotImplemented");
          return reply(res, 200, {}, list(req, bucketName, bucket, q.get("list-type") === "2"));
        }
        if (!bucket) throw new S3Error("NoSuchBucket", { BucketName: bucketName });
        const uploadId = q.get("uploadId");
        const upload = uploadId === null ? undefined : state.uploads.get(uploadId);
        if (uploadId !== null && (!upload || upload.bucket !== bucketName || upload.key !== key)) throw new S3Error("NoSuchUpload", { UploadId: uploadId });
        if (req.method === "POST" && q.has("uploads")) {
          const id = randomBytes(36).toString("base64url");
          state.uploads.set(id, { bucket: bucketName, key, initiated: new Date(), headers: storedHeaders(req.headers), parts: new Map() });
          return reply(res, 200, {}, xml("InitiateMultipartUploadResult", tag("Bucket", bucketName) + tag("Key", key) + tag("UploadId", id)));
        }
        if (req.method === "PUT" && upload) {
          if (req.headers["x-amz-copy-source"]) throw new S3Error("NotImplemented");
          const partNumber = Number(q.get("partNumber"));
          if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
            throw new S3Error("InvalidArgument", { ArgumentName: "partNumber", ArgumentValue: q.get("partNumber") ?? "" }, "Part number must be an integer between 1 and 10000, inclusive");
          }
          const etag = `"${md5(body).toString("hex")}"`;
          upload.parts.set(partNumber, { etag, body });
          return reply(res, 200, { etag });
        }
        if (req.method === "POST" && upload && uploadId !== null) {
          const text = body.toString("utf8");
          const parts = [...text.matchAll(/<Part>([\s\S]*?)<\/Part>/g)].map((m) => ({
            number: Number(/<PartNumber>\s*(\d+)\s*<\/PartNumber>/.exec(m[1] ?? "")?.[1]), etag: unquote(/<ETag>([^<]*)<\/ETag>/.exec(m[1] ?? "")?.[1]?.trim() ?? ""),
          }));
          if (!/<CompleteMultipartUpload[\s>]/.test(text) || parts.length === 0 || parts.some((p) => !Number.isInteger(p.number))) throw new S3Error("MalformedXML");
          if (parts.some((p, i) => i > 0 && p.number <= (parts[i - 1]?.number ?? 0))) throw new S3Error("InvalidPartOrder");
          const chosen = parts.map((p) => {
            const stored = upload.parts.get(p.number);
            if (!stored || unquote(stored.etag) !== p.etag) throw new S3Error("InvalidPart", { UploadId: uploadId, PartNumber: String(p.number), ETag: p.etag });
            return stored;
          });
          const small = chosen.findIndex((p, i) => i < chosen.length - 1 && p.body.length < MIN_PART);
          if (small >= 0) throw new S3Error("EntityTooSmall", { ProposedSize: String(chosen[small]?.body.length), MinSizeAllowed: String(MIN_PART), PartNumber: String(parts[small]?.number) });
          const etag = `"${md5(Buffer.concat(chosen.map((p) => md5(p.body)))).toString("hex")}-${String(chosen.length)}"`;
          bucket.objects.set(key, { body: Buffer.concat(chosen.map((p) => p.body)), etag, lastModified: new Date(), headers: upload.headers, parts: chosen.length });
          state.uploads.delete(uploadId);
          return reply(res, 200, {}, xml("CompleteMultipartUploadResult", tag("Location", `${origin}/${bucketName}/${encodeURI(key)}`) + tag("Bucket", bucketName) + tag("Key", key) + tag("ETag", etag)));
        }
        if (req.method === "DELETE" && upload && uploadId !== null) {
          state.uploads.delete(uploadId);
          return reply(res, 204, {});
        }
        if (uploadId !== null) throw new S3Error("NotImplemented");
        const existing = bucket.objects.get(key);
        if (req.method === "PUT") {
          const copy = req.headers["x-amz-copy-source"];
          const ifNone = req.headers["if-none-match"];
          if (ifNone === "*" && existing) throw new S3Error("PreconditionFailed", { Condition: "If-None-Match" });
          const ifMatch = req.headers["if-match"];
          if (ifMatch !== undefined && (!existing || unquote(ifMatch) !== unquote(existing.etag))) {
            if (!existing) throw new S3Error("NoSuchKey", { Key: key });
            throw new S3Error("PreconditionFailed", { Condition: "If-Match" });
          }
          if (copy !== undefined) {
            const source = decodeURIComponent(copy.split("?")[0] ?? "").replace(/^\//, "");
            const cut = source.indexOf("/");
            const [fromBucket, fromKey] = cut < 0 ? [source, ""] : [source.slice(0, cut), source.slice(cut + 1)];
            const from = state.buckets.get(fromBucket)?.objects.get(fromKey);
            if (!state.buckets.has(fromBucket)) throw new S3Error("NoSuchBucket", { BucketName: fromBucket });
            if (!from) throw new S3Error("NoSuchKey", { Key: fromKey });
            const replace = req.headers["x-amz-metadata-directive"] === "REPLACE";
            if (fromBucket === bucketName && fromKey === key && !replace) {
              throw new S3Error("InvalidRequest", {}, "This copy request is illegal because it is trying to copy an object to itself without changing the object's metadata, storage class, website redirect location or encryption attributes.");
            }
            const object = { body: from.body, etag: from.etag, lastModified: new Date(), headers: replace ? storedHeaders(req.headers) : from.headers };
            bucket.objects.set(key, object);
            return reply(res, 200, {}, `<?xml version="1.0" encoding="UTF-8"?>\n<CopyObjectResult>${tag("LastModified", object.lastModified.toISOString())}${tag("ETag", object.etag)}</CopyObjectResult>`);
          }
          const etag = `"${md5(body).toString("hex")}"`;
          const headers = storedHeaders(req.headers, trailers);
          bucket.objects.set(key, { body, etag, lastModified: new Date(), headers });
          return reply(res, 200, { etag, ...Object.fromEntries(Object.entries(headers).filter(([k]) => k.startsWith("x-amz-checksum-"))) });
        }
        if (req.method === "DELETE") {
          bucket.objects.delete(key);
          return reply(res, 204, {});
        }
        if (req.method !== "GET" && !head) throw new S3Error("MethodNotAllowed");
        if (!existing) throw new S3Error("NoSuchKey", { Key: key });
        const matchHeader = req.headers["if-match"];
        if (matchHeader !== undefined && unquote(matchHeader) !== unquote(existing.etag) && matchHeader !== "*") throw new S3Error("PreconditionFailed", { Condition: "If-Match" });
        const modified = Math.floor(existing.lastModified.getTime() / 1000) * 1000;
        const since = req.headers["if-modified-since"];
        const unmodified = req.headers["if-unmodified-since"];
        if (unmodified !== undefined && matchHeader === undefined && modified > Date.parse(unmodified)) throw new S3Error("PreconditionFailed", { Condition: "If-Unmodified-Since" });
        const noneMatch = req.headers["if-none-match"];
        if ((noneMatch !== undefined && (noneMatch === "*" || unquote(noneMatch) === unquote(existing.etag))) ||
            (noneMatch === undefined && since !== undefined && modified <= Date.parse(since))) {
          return reply(res, 304, { etag: existing.etag, "last-modified": existing.lastModified.toUTCString(), "content-length": "0" }, undefined, true);
        }
        const window = range(req.headers.range, existing.body.length);
        const overrides = Object.fromEntries(["content-type", "content-language", "expires", "cache-control", "content-disposition", "content-encoding"]
          .flatMap((name) => (q.get("response-" + name) === null ? [] : [[name, q.get("response-" + name) ?? ""]])));
        const checksumMode = req.headers["x-amz-checksum-mode"] === "ENABLED";
        const headers = {
          "content-type": "binary/octet-stream",
          ...Object.fromEntries(Object.entries(existing.headers).filter(([k]) => (checksumMode && !window) || !k.startsWith("x-amz-checksum-"))),
          ...overrides, etag: existing.etag, "last-modified": existing.lastModified.toUTCString(), "accept-ranges": "bytes",
          ...(existing.parts ? { "x-amz-mp-parts-count": String(existing.parts) } : {}),
          ...(window ? { "content-range": `bytes ${String(window[0])}-${String(window[1])}/${String(existing.body.length)}` } : {}),
        };
        const payload = window ? existing.body.subarray(window[0], window[1] + 1) : existing.body;
        return reply(res, window ? 206 : 200, { ...headers, "content-length": String(payload.length) }, payload, head);
      } catch (cause) {
        if (!(cause instanceof S3Error)) throw cause;
        const status = messages[cause.code]?.[0] ?? 400;
        const detail = Object.entries(cause.detail).map(([k, v]) => tag(k, v)).join("");
        const id = randomBytes(8).toString("hex").toUpperCase();
        const body = `<?xml version="1.0" encoding="UTF-8"?>\n<Error>${tag("Code", cause.code)}${tag("Message", cause.message)}${detail}${tag("Resource", resource)}${tag("RequestId", id)}${tag("HostId", randomBytes(24).toString("base64"))}</Error>`;
        return reply(res, status, {}, body, head);
      }
    },
  });
}
