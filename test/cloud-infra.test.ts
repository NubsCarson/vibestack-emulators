// spec/index.md, "Story: Enter a simulation"
import { constants, createHash, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, verify, type KeyObject } from "node:crypto"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { createServer, request } from "node:http"
import { connect } from "node:http2"
import { crc32 } from "node:zlib"
import puppeteer from "puppeteer-core"
import { expect, test } from "vitest"
import { closeBrowser } from "../qa/close-browser.ts"
import { baseUrlNames, baseUrlPaths } from "../emulators/environment.ts"
import { startProvider } from "../emulators/providers.ts"
import { sigV4Signature } from "../emulators/services/infra.ts"

type Reply = { status: number, headers: Record<string, string | string[] | undefined>, body: Buffer, text: string, json: () => ReturnType<typeof JSON.parse> }
const ACCESS = "AKIASIMULATEDKEY0001"
const SECRET = "sim-aws-secret-access-key"
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex")
const b64 = (data: Buffer | string) => Buffer.from(data).toString("base64")
const amz = (date = new Date()) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")
const jwt = (header: object, claims: object, signer: (input: string) => Buffer) => {
  const input = [header, claims].map(part => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".")
  return input + "." + signer(input).toString("base64url")
}
const now = () => Math.floor(Date.now() / 1000)
const snapshot = async (origin: string, ns: string) => (await raw(origin, "GET", "/__control/state", { "x-vibestack-namespace": ns })).json().state

function raw(origin: string, method: string, path: string, headers: Record<string, string> = {}, body: Buffer | string = ""): Promise<Reply> {
  const { port } = new URL(origin)
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: "127.0.0.1:" + port, ...headers } }, res => {
      const chunks: Buffer[] = []
      res.on("data", (chunk: Buffer) => chunks.push(chunk))
      res.on("end", () => {
        const data = Buffer.concat(chunks)
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data, text: data.toString("utf8"), json: () => JSON.parse(data.toString("utf8")) })
      })
    })
    req.on("error", reject)
    req.end(body)
  })
}

type Signed = { method: string, path: string, headers?: Record<string, string>, body?: Buffer | string, service?: string, region?: string,
  secret?: string, key?: string, date?: Date, payload?: string | null, ns?: string }
function aws(origin: string, { method, path, headers = {}, body = "", service = "s3", region = "us-east-1", secret = SECRET, key = ACCESS, date, payload, ns = "aws" }: Signed) {
  const url = new URL(origin + path)
  const amzDate = amz(date)
  const all: Record<string, string> = { host: headers.host ?? url.host, "x-amz-date": amzDate, "x-vibestack-namespace": ns, ...headers }
  const payloadHash = payload === undefined ? sha(body) : payload
  if (payloadHash !== null) all["x-amz-content-sha256"] = payloadHash
  const names = Object.keys(all).map(n => n.toLowerCase()).sort()
  const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), v]))
  const signature = sigV4Signature({ method, path: url.pathname, query: [...url.searchParams], headers: lower, signedHeaders: names, payloadHash: payloadHash ?? sha(body), amzDate, region, service, secret })
  return { headers: { ...lower, authorization: `AWS4-HMAC-SHA256 Credential=${key}/${amzDate.slice(0, 8)}/${region}/${service}/aws4_request, SignedHeaders=${names.join(";")}, Signature=${signature}` }, amzDate, signature, region }
}
const s3 = (origin: string, options: Signed) => raw(origin, options.method, options.path, aws(origin, options).headers, options.body ?? "")

function presign(origin: string, method: string, path: string, expires = 300, date = new Date()) {
  const url = new URL(origin + path)
  const amzDate = amz(date)
  url.searchParams.set("X-Amz-Algorithm", "AWS4-HMAC-SHA256")
  url.searchParams.set("X-Amz-Credential", `${ACCESS}/${amzDate.slice(0, 8)}/auto/s3/aws4_request`)
  url.searchParams.set("X-Amz-Date", amzDate)
  url.searchParams.set("X-Amz-Expires", String(expires))
  url.searchParams.set("X-Amz-SignedHeaders", "host")
  const signature = sigV4Signature({ method, path: url.pathname, query: [...url.searchParams], headers: { host: url.host }, signedHeaders: ["host"], payloadHash: "UNSIGNED-PAYLOAD", amzDate, region: "auto", service: "s3", secret: SECRET })
  url.searchParams.set("X-Amz-Signature", signature)
  return url.pathname + url.search
}

const xmlValues = (text: string, tag: string) => [...text.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, "g"))]
  .map(m => (m[1] ?? "").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"))

test("Each cloud infrastructure base URL variable belongs to one service", () => {
  const manifest: { entries: { service: string, baseUrlEnv: string }[] } = JSON.parse(readFileSync(new URL("../emulators/manifest.json", import.meta.url), "utf8"))
  const owners = new Map<string, string[]>()
  for (const entry of manifest.entries) {
    for (const name of [...baseUrlNames(entry), ...Object.keys(baseUrlPaths[entry.service] ?? {})]) owners.set(name, [...owners.get(name) ?? [], entry.service])
  }
  const infra = ["cloudflare", "turnstile", "s3", "kms", "apns", "fcm", "livekit", "daily", "google-dns"]
  expect(infra.every(service => manifest.entries.some(entry => entry.service === service))).toBe(true)
  expect([...owners].filter(([, services]) => services.length > 1 && services.some(service => infra.includes(service)))).toEqual([])
  expect(owners.get("CLOUDFLARE_API_BASE_URL")).toEqual(["cloudflare-ai"])
})

test("AWS SigV4 signing reproduces the documented example signatures", () => {
  const vector = { amzDate: "20130524T000000Z", region: "us-east-1", service: "s3", secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" }
  const empty = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  expect(sigV4Signature({ ...vector, method: "GET", path: "/test.txt", query: [],
    headers: { host: "examplebucket.s3.amazonaws.com", range: "bytes=0-9", "x-amz-content-sha256": empty, "x-amz-date": "20130524T000000Z" },
    signedHeaders: ["host", "range", "x-amz-content-sha256", "x-amz-date"], payloadHash: empty }))
    .toBe("f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41")
  expect(sigV4Signature({ ...vector, method: "GET", path: "/test.txt", headers: { host: "examplebucket.s3.amazonaws.com" }, signedHeaders: ["host"], payloadHash: "UNSIGNED-PAYLOAD",
    query: [["X-Amz-Algorithm", "AWS4-HMAC-SHA256"], ["X-Amz-Credential", "AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request"], ["X-Amz-Date", "20130524T000000Z"], ["X-Amz-Expires", "86400"], ["X-Amz-SignedHeaders", "host"]] }))
    .toBe("aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404")
})

test("S3 and R2 clients store objects with SigV4, presigned URLs, multipart uploads and S3 errors", async () => {
  const server = await startProvider("s3")
  const { origin } = server
  try {
    const code = (reply: Reply) => xmlValues(reply.text, "Code")[0]
    expect(code(await raw(origin, "GET", "/"))).toBe("AccessDenied")
    expect(code(await s3(origin, { method: "GET", path: "/", secret: "wrong-secret" }))).toBe("SignatureDoesNotMatch")
    expect(code(await s3(origin, { method: "GET", path: "/", key: "AKIAUNKNOWNKEY000000" }))).toBe("InvalidAccessKeyId")
    expect(code(await s3(origin, { method: "GET", path: "/", date: new Date(Date.now() - 20 * 60_000) }))).toBe("RequestTimeTooSkewed")
    const unsigned = await s3(origin, { method: "GET", path: "/", payload: null })
    expect([unsigned.status, code(unsigned)]).toEqual([400, "InvalidRequest"])
    const lying = await raw(origin, "PUT", "/photos/x.txt", aws(origin, { method: "PUT", path: "/photos/x.txt", body: "one" }).headers, "two")
    expect([lying.status, code(lying)]).toEqual([400, "XAmzContentSHA256Mismatch"])

    expect((await s3(origin, { method: "PUT", path: "/photos" })).status).toBe(200)
    const again = await s3(origin, { method: "PUT", path: "/photos" })
    expect([again.status, code(again)]).toEqual([409, "BucketAlreadyOwnedByYou"])
    expect(code(await s3(origin, { method: "PUT", path: "/Bad_Name" }))).toBe("InvalidBucketName")
    expect(xmlValues((await s3(origin, { method: "GET", path: "/" })).text, "Name")).toEqual(["photos"])
    expect((await s3(origin, { method: "HEAD", path: "/photos" })).headers["x-amz-bucket-region"]).toBe("us-east-1")
    expect((await s3(origin, { method: "HEAD", path: "/missing" })).status).toBe(404)

    const text = "Hello from the emulator"
    const md5 = createHash("md5").update(text).digest()
    const put = await s3(origin, { method: "PUT", path: "/photos/albums/2026/cat%20one.txt", body: text,
      headers: { "content-type": "text/plain", "x-amz-meta-owner": "ada", "content-md5": md5.toString("base64") } })
    expect([put.status, put.headers.etag]).toEqual([200, `"${md5.toString("hex")}"`])
    const badDigest = await s3(origin, { method: "PUT", path: "/photos/bad.txt", body: text, headers: { "content-md5": b64(createHash("md5").update("other").digest()) } })
    expect([badDigest.status, code(badDigest)]).toEqual([400, "BadDigest"])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.from(text)))
    expect((await s3(origin, { method: "PUT", path: "/photos/albums/2026/dog.txt", body: text, headers: { "x-amz-checksum-crc32": crc.toString("base64") } })).headers["x-amz-checksum-crc32"]).toBe(crc.toString("base64"))
    expect(code(await s3(origin, { method: "PUT", path: "/photos/crc.txt", body: text, headers: { "x-amz-checksum-crc32": "AAAAAA==" } }))).toBe("BadDigest")
    const checked = await s3(origin, { method: "GET", path: "/photos/albums/2026/dog.txt", headers: { "x-amz-checksum-mode": "ENABLED" } })
    expect([checked.status, checked.headers["x-amz-checksum-crc32"]]).toEqual([200, crc.toString("base64")])
    const slice = await s3(origin, { method: "GET", path: "/photos/albums/2026/dog.txt", headers: { "x-amz-checksum-mode": "ENABLED", range: "bytes=0-4" } })
    expect([slice.status, slice.text, slice.headers["x-amz-checksum-crc32"]]).toEqual([206, "Hello", undefined])
    const guarded = await s3(origin, { method: "PUT", path: "/photos/albums/2026/dog.txt", body: "x", headers: { "if-none-match": "*" } })
    expect([guarded.status, code(guarded)]).toEqual([412, "PreconditionFailed"])

    const got = await s3(origin, { method: "GET", path: "/photos/albums/2026/cat%20one.txt" })
    expect([got.status, got.text, got.headers["content-type"], got.headers["x-amz-meta-owner"]]).toEqual([200, text, "text/plain", "ada"])
    const part = await s3(origin, { method: "GET", path: "/photos/albums/2026/cat%20one.txt", headers: { range: "bytes=0-4" } })
    expect([part.status, part.text, part.headers["content-range"]]).toEqual([206, "Hello", `bytes 0-4/${text.length}`])
    expect(code(await s3(origin, { method: "GET", path: "/photos/albums/2026/cat%20one.txt", headers: { range: "bytes=500-" } }))).toBe("InvalidRange")
    expect((await s3(origin, { method: "GET", path: "/photos/albums/2026/cat%20one.txt", headers: { "if-none-match": put.headers.etag as string } })).status).toBe(304)
    const head = await s3(origin, { method: "HEAD", path: "/photos/albums/2026/cat%20one.txt" })
    expect([head.status, head.headers["content-length"], head.body.length]).toEqual([200, String(text.length), 0])
    const missing = await s3(origin, { method: "GET", path: "/photos/none.txt" })
    expect([missing.status, code(missing), xmlValues(missing.text, "Key")[0]]).toEqual([404, "NoSuchKey", "none.txt"])
    const missingHead = await s3(origin, { method: "HEAD", path: "/photos/none.txt" })
    expect([missingHead.status, missingHead.body.length]).toEqual([404, 0])

    for (const key of ["albums/2025/old.txt", "readme.txt"]) await s3(origin, { method: "PUT", path: "/photos/" + key, body: key })
    const grouped = await s3(origin, { method: "GET", path: "/photos?list-type=2&prefix=albums%2F&delimiter=%2F" })
    expect(xmlValues(grouped.text, "Prefix")).toEqual(["albums/", "albums/2025/", "albums/2026/"])
    expect(xmlValues(grouped.text, "KeyCount")).toEqual(["2"])
    const first = await s3(origin, { method: "GET", path: "/photos?list-type=2&max-keys=2" })
    expect([xmlValues(first.text, "Key"), xmlValues(first.text, "IsTruncated")]).toEqual([["albums/2025/old.txt", "albums/2026/cat one.txt"], ["true"]])
    const token = encodeURIComponent(xmlValues(first.text, "NextContinuationToken")[0] ?? "")
    const second = await s3(origin, { method: "GET", path: "/photos?list-type=2&max-keys=2&continuation-token=" + token })
    expect([xmlValues(second.text, "Key"), xmlValues(second.text, "IsTruncated")]).toEqual([["albums/2026/dog.txt", "readme.txt"], ["false"]])
    expect(xmlValues((await s3(origin, { method: "GET", path: "/photos?prefix=readme" })).text, "Key")).toEqual(["readme.txt"])

    const copied = await s3(origin, { method: "PUT", path: "/photos/backup/readme.txt", headers: { "x-amz-copy-source": "/photos/readme.txt" } })
    expect([copied.status, xmlValues(copied.text, "ETag")[0]]).toEqual([200, `"${createHash("md5").update("readme.txt").digest("hex")}"`])
    expect((await s3(origin, { method: "GET", path: "/photos/backup/readme.txt" })).text).toBe("readme.txt")
    expect(code(await s3(origin, { method: "PUT", path: "/photos/readme.txt", headers: { "x-amz-copy-source": "photos/readme.txt" } }))).toBe("InvalidRequest")
    expect(code(await s3(origin, { method: "PUT", path: "/photos/c.txt", headers: { "x-amz-copy-source": "photos/nothing.txt" } }))).toBe("NoSuchKey")

    const port = new URL(origin).port
    const hosted = await s3(origin, { method: "GET", path: "/readme.txt", headers: { host: `photos.localhost:${port}` } })
    expect([hosted.status, hosted.text]).toEqual([200, "readme.txt"])
    expect((await raw(origin, "GET", "/photos/readme.txt", { host: `example.com:${port}` })).status).toBe(403)

    const link = presign(origin, "GET", "/photos/readme.txt")
    expect((await raw(origin, "GET", link, { "x-vibestack-namespace": "aws" })).text).toBe("readme.txt")
    expect(code(await raw(origin, "GET", link.replace(/X-Amz-Signature=\w{4}/, "X-Amz-Signature=0000"), { "x-vibestack-namespace": "aws" }))).toBe("SignatureDoesNotMatch")
    const stale = await raw(origin, "GET", presign(origin, "GET", "/photos/readme.txt", 60, new Date(Date.now() - 3600_000)), { "x-vibestack-namespace": "aws" })
    expect([stale.status, code(stale), xmlValues(stale.text, "Message")[0]]).toEqual([403, "AccessDenied", "Request has expired"])
    expect((await raw(origin, "PUT", presign(origin, "PUT", "/photos/uploaded.txt"), { "x-vibestack-namespace": "aws" }, "via presign")).status).toBe(200)
    expect((await s3(origin, { method: "GET", path: "/photos/uploaded.txt" })).text).toBe("via presign")

    const chunks = [Buffer.alloc(70_000, "a"), Buffer.from("tail")]
    const streamed = (tamper: boolean) => {
      const headers = { "content-encoding": "aws-chunked", "x-amz-decoded-content-length": String(chunks[0]!.length + chunks[1]!.length) }
      const signed = aws(origin, { method: "PUT", path: "/photos/streamed.txt", headers, payload: "STREAMING-AWS4-HMAC-SHA256-PAYLOAD" })
      const day = signed.amzDate.slice(0, 8)
      const key = [day, "us-east-1", "s3", "aws4_request"].reduce<Buffer>((k, part) => createHmac("sha256", k).update(part).digest(), Buffer.from("AWS4" + SECRET))
      let previous = signed.signature
      const frames = [...chunks, Buffer.alloc(0)].map(data => {
        const toSign = ["AWS4-HMAC-SHA256-PAYLOAD", signed.amzDate, `${day}/us-east-1/s3/aws4_request`, previous, sha(""), sha(data)].join("\n")
        previous = createHmac("sha256", key).update(toSign).digest("hex")
        return Buffer.concat([Buffer.from(`${data.length.toString(16)};chunk-signature=${previous}\r\n`), tamper && data.length === 4 ? Buffer.from("TAIL") : data, Buffer.from("\r\n")])
      })
      return raw(origin, "PUT", "/photos/streamed.txt", signed.headers, Buffer.concat(frames))
    }
    expect((await streamed(false)).status).toBe(200)
    const decoded = await s3(origin, { method: "GET", path: "/photos/streamed.txt" })
    expect([decoded.body.equals(Buffer.concat(chunks)), decoded.headers["content-encoding"]]).toEqual([true, undefined])
    expect(code(await streamed(true))).toBe("SignatureDoesNotMatch")

    const created = await s3(origin, { method: "POST", path: "/photos/big.bin?uploads", headers: { "content-type": "application/octet-stream" } })
    const uploadId = xmlValues(created.text, "UploadId")[0] ?? ""
    expect(uploadId).not.toBe("")
    const big = Buffer.alloc(5 * 1024 * 1024, 7)
    const upload = async (n: number, body: Buffer) => (await s3(origin, { method: "PUT", path: `/photos/big.bin?partNumber=${n}&uploadId=${uploadId}`, body })).headers.etag as string
    const [one, two] = [await upload(1, big), await upload(2, Buffer.from("end"))]
    const complete = (parts: [number, string][]) => s3(origin, { method: "POST", path: "/photos/big.bin?uploadId=" + uploadId,
      body: `<CompleteMultipartUpload>${parts.map(([n, e]) => `<Part><PartNumber>${n}</PartNumber><ETag>${e}</ETag></Part>`).join("")}</CompleteMultipartUpload>` })
    expect(code(await complete([[2, two], [1, one]]))).toBe("InvalidPartOrder")
    expect(code(await complete([[1, '"0000"'], [2, two]]))).toBe("InvalidPart")
    expect(code(await s3(origin, { method: "PUT", path: `/photos/big.bin?partNumber=0&uploadId=${uploadId}`, body: "x" }))).toBe("InvalidArgument")
    const done = await complete([[1, one], [2, two]])
    expect([done.status, xmlValues(done.text, "ETag")[0]]).toEqual([200, expect.stringMatching(/^"[0-9a-f]{32}-2"$/)])
    expect((await s3(origin, { method: "HEAD", path: "/photos/big.bin" })).headers["content-length"]).toBe(String(big.length + 3))
    expect(code(await s3(origin, { method: "PUT", path: `/photos/big.bin?partNumber=3&uploadId=${uploadId}`, body: "x" }))).toBe("NoSuchUpload")
    const small = xmlValues((await s3(origin, { method: "POST", path: "/photos/small.bin?uploads" })).text, "UploadId")[0] ?? ""
    const tiny = [(await s3(origin, { method: "PUT", path: `/photos/small.bin?partNumber=1&uploadId=${small}`, body: "a" })).headers.etag as string,
      (await s3(origin, { method: "PUT", path: `/photos/small.bin?partNumber=2&uploadId=${small}`, body: "b" })).headers.etag as string]
    expect(code(await s3(origin, { method: "POST", path: "/photos/small.bin?uploadId=" + small,
      body: `<CompleteMultipartUpload><Part><PartNumber>1</PartNumber><ETag>${tiny[0]}</ETag></Part><Part><PartNumber>2</PartNumber><ETag>${tiny[1]}</ETag></Part></CompleteMultipartUpload>` }))).toBe("EntityTooSmall")
    expect((await s3(origin, { method: "DELETE", path: "/photos/small.bin?uploadId=" + small })).status).toBe(204)
    expect(code(await s3(origin, { method: "DELETE", path: "/photos/small.bin?uploadId=" + small }))).toBe("NoSuchUpload")

    const notEmpty = await s3(origin, { method: "DELETE", path: "/photos" })
    expect([notEmpty.status, code(notEmpty)]).toEqual([409, "BucketNotEmpty"])
    expect((await s3(origin, { method: "DELETE", path: "/photos/readme.txt" })).status).toBe(204)
    expect((await s3(origin, { method: "GET", path: "/photos/readme.txt" })).status).toBe(404)
    expect(xmlValues((await s3(origin, { method: "GET", path: "/", ns: "elsewhere" })).text, "Name")).toEqual([])
    const state = (await raw(origin, "GET", "/__control/state", { "x-vibestack-namespace": "aws" })).json()
    expect(Object.keys(state.state.buckets.photos.objects)).toContain("big.bin")
    expect(JSON.stringify((await raw(origin, "GET", "/__control/requests", { "x-vibestack-namespace": "aws" })).json())).not.toContain(ACCESS)
    expect((await raw(origin, "POST", "/__control/reset", { "x-vibestack-namespace": "aws" }, "{}")).status).toBe(200)
    expect(xmlValues((await s3(origin, { method: "GET", path: "/" })).text, "Name")).toEqual([])
  } finally { await server.stop() }
}, 60000)

test("KMS keys encrypt, decrypt, generate data keys, sign and verify with KMS error shapes", async () => {
  const server = await startProvider("kms")
  const { origin } = server
  try {
    const kms = async (target: string, data: object, options: Partial<Signed> = {}) => {
      const body = JSON.stringify(data)
      const headers = { "content-type": "application/x-amz-json-1.1", "x-amz-target": "TrentService." + target }
      const reply = await raw(origin, "POST", "/", aws(origin, { method: "POST", path: "/", body, headers, service: "kms", payload: null, ns: "keys", ...options }).headers, body)
      return { status: reply.status, type: reply.headers["x-amzn-errortype"], ...reply.json() }
    }
    expect((await kms("ListKeys", {}, { secret: "nope" })).__type).toBe("InvalidSignatureException")
    expect((await kms("ListKeys", {}, { key: "AKIAUNKNOWNKEY000000" })).__type).toBe("UnrecognizedClientException")
    expect((await kms("Explode", {})).__type).toBe("UnknownOperationException")
    const missing = await raw(origin, "POST", "/", { "x-amz-target": "TrentService.ListKeys" }, "{}")
    expect([missing.status, missing.json().__type]).toEqual([400, "MissingAuthenticationTokenException"])

    const symmetric = (await kms("CreateKey", { Description: "app secrets" })).KeyMetadata
    expect(symmetric).toMatchObject({ KeySpec: "SYMMETRIC_DEFAULT", KeyUsage: "ENCRYPT_DECRYPT", KeyState: "Enabled", AWSAccountId: "111122223333", EncryptionAlgorithms: ["SYMMETRIC_DEFAULT"] })
    expect(symmetric.Arn).toBe(`arn:aws:kms:us-east-1:111122223333:key/${symmetric.KeyId}`)
    expect((await kms("DescribeKey", { KeyId: symmetric.Arn })).KeyMetadata.Description).toBe("app secrets")
    const context = { tenant: "acme" }
    const sealed = await kms("Encrypt", { KeyId: symmetric.KeyId, Plaintext: b64("card vault"), EncryptionContext: context })
    expect(sealed).toMatchObject({ status: 200, KeyId: symmetric.Arn, EncryptionAlgorithm: "SYMMETRIC_DEFAULT" })
    const opened = await kms("Decrypt", { CiphertextBlob: sealed.CiphertextBlob, EncryptionContext: context })
    expect(Buffer.from(opened.Plaintext, "base64").toString()).toBe("card vault")
    expect((await kms("Decrypt", { CiphertextBlob: sealed.CiphertextBlob, EncryptionContext: { tenant: "other" } })).__type).toBe("InvalidCiphertextException")
    expect((await kms("Encrypt", { KeyId: symmetric.KeyId, Plaintext: b64(Buffer.alloc(4097)) })).__type).toBe("ValidationException")
    const dataKey = await kms("GenerateDataKey", { KeyId: symmetric.KeyId, KeySpec: "AES_256" })
    expect(Buffer.from(dataKey.Plaintext, "base64").length).toBe(32)
    expect((await kms("Decrypt", { CiphertextBlob: dataKey.CiphertextBlob })).Plaintext).toBe(dataKey.Plaintext)
    expect((await kms("GenerateDataKey", { KeyId: symmetric.KeyId })).__type).toBe("ValidationException")
    expect((await kms("DescribeKey", { KeyId: randomUUID() })).__type).toBe("NotFoundException")
    expect((await kms("DescribeKey", { KeyId: "alias/missing" })).__type).toBe("NotFoundException")

    const rsa = (await kms("CreateKey", { KeySpec: "RSA_2048", KeyUsage: "SIGN_VERIFY" })).KeyMetadata
    expect(rsa.SigningAlgorithms).toContain("RSASSA_PSS_SHA_256")
    const message = b64("release v1.2.3")
    for (const algorithm of ["RSASSA_PSS_SHA_256", "RSASSA_PKCS1_V1_5_SHA_256"]) {
      const signature = (await kms("Sign", { KeyId: rsa.KeyId, Message: message, SigningAlgorithm: algorithm })).Signature
      expect((await kms("Verify", { KeyId: rsa.KeyId, Message: message, Signature: signature, SigningAlgorithm: algorithm })).SignatureValid).toBe(true)
      const tampered = await kms("Verify", { KeyId: rsa.KeyId, Message: b64("release v9"), Signature: signature, SigningAlgorithm: algorithm })
      expect([tampered.status, tampered.__type]).toEqual([400, "KMSInvalidSignatureException"])
    }
    const digest = createHash("sha256").update("release v1.2.3").digest()
    const digestSignature = (await kms("Sign", { KeyId: rsa.KeyId, Message: b64(digest), MessageType: "DIGEST", SigningAlgorithm: "RSASSA_PKCS1_V1_5_SHA_256" })).Signature
    const rsaPublic = createPublicKey({ key: Buffer.from((await kms("GetPublicKey", { KeyId: rsa.KeyId })).PublicKey, "base64"), format: "der", type: "spki" })
    expect(verify("sha256", Buffer.from("release v1.2.3"), rsaPublic, Buffer.from(digestSignature, "base64"))).toBe(true)
    expect((await kms("Encrypt", { KeyId: rsa.KeyId, Plaintext: message })).__type).toBe("InvalidKeyUsageException")
    expect((await kms("Sign", { KeyId: rsa.KeyId, Message: message, SigningAlgorithm: "ECDSA_SHA_256" })).__type).toBe("InvalidKeyUsageException")

    const ecc = (await kms("CreateKey", { KeySpec: "ECC_NIST_P256", KeyUsage: "SIGN_VERIFY" })).KeyMetadata
    const ecSignature = (await kms("Sign", { KeyId: ecc.KeyId, Message: message, SigningAlgorithm: "ECDSA_SHA_256" })).Signature
    const ecPublic = createPublicKey({ key: Buffer.from((await kms("GetPublicKey", { KeyId: ecc.KeyId })).PublicKey, "base64"), format: "der", type: "spki" })
    expect(verify("sha256", Buffer.from("release v1.2.3"), ecPublic, Buffer.from(ecSignature, "base64"))).toBe(true)
    expect((await kms("CreateKey", { KeySpec: "ECC_NIST_P256", KeyUsage: "ENCRYPT_DECRYPT" })).__type).toBe("ValidationException")

    const pssDigest = b64(digest)
    const pssSigned = (await kms("Sign", { KeyId: rsa.KeyId, Message: pssDigest, MessageType: "DIGEST", SigningAlgorithm: "RSASSA_PSS_SHA_256" })).Signature
    expect(verify("sha256", Buffer.from("release v1.2.3"), { key: rsaPublic, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(pssSigned, "base64"))).toBe(true)
    const pssRaw = (await kms("Sign", { KeyId: rsa.KeyId, Message: message, SigningAlgorithm: "RSASSA_PSS_SHA_256" })).Signature
    for (const signature of [pssSigned, pssRaw]) {
      expect((await kms("Verify", { KeyId: rsa.KeyId, Message: pssDigest, MessageType: "DIGEST", Signature: signature, SigningAlgorithm: "RSASSA_PSS_SHA_256" })).SignatureValid).toBe(true)
    }
    expect((await kms("Verify", { KeyId: rsa.KeyId, Message: b64(createHash("sha256").update("other").digest()), MessageType: "DIGEST", Signature: pssSigned, SigningAlgorithm: "RSASSA_PSS_SHA_256" })).__type).toBe("KMSInvalidSignatureException")
    for (const [spec, hash] of [["ECC_SECG_P256K1", "sha256"], ["ECC_NIST_P256", "sha256"], ["ECC_NIST_P384", "sha384"], ["ECC_NIST_P521", "sha512"]] as const) {
      const signer = (await kms("CreateKey", { KeySpec: spec, KeyUsage: "SIGN_VERIFY" }, { ns: "digests" })).KeyMetadata
      const algorithm = "ECDSA_SHA_" + hash.slice(3)
      const call = (target: string, data: object) => kms(target, { KeyId: signer.KeyId, SigningAlgorithm: algorithm, ...data }, { ns: "digests" })
      const prehashed = b64(createHash(hash).update("transfer 1 unit").digest())
      const signed = await call("Sign", { Message: prehashed, MessageType: "DIGEST" })
      expect([signed.status, signed.SigningAlgorithm]).toEqual([200, algorithm])
      const publicKey = createPublicKey({ key: Buffer.from((await call("GetPublicKey", {})).PublicKey, "base64"), format: "der", type: "spki" })
      expect(verify(hash, Buffer.from("transfer 1 unit"), publicKey, Buffer.from(signed.Signature, "base64"))).toBe(true)
      const rawSigned = (await call("Sign", { Message: b64("transfer 1 unit") })).Signature
      for (const signature of [signed.Signature, rawSigned]) expect((await call("Verify", { Message: prehashed, MessageType: "DIGEST", Signature: signature })).SignatureValid).toBe(true)
      expect((await call("Verify", { Message: b64("transfer 1 unit"), Signature: signed.Signature })).SignatureValid).toBe(true)
      const forged = await call("Verify", { Message: b64(createHash(hash).update("transfer 9 units").digest()), MessageType: "DIGEST", Signature: signed.Signature })
      expect([forged.status, forged.__type]).toEqual([400, "KMSInvalidSignatureException"])
      expect((await call("Verify", { Message: prehashed, MessageType: "DIGEST", Signature: b64("not der") })).__type).toBe("KMSInvalidSignatureException")
      expect((await call("Sign", { Message: b64(Buffer.alloc(20)), MessageType: "DIGEST" })).__type).toBe("ValidationException")
    }
    expect((await kms("ListKeys", {}, { ns: "digests" })).Keys).toHaveLength(4)

    const wrap = (await kms("CreateKey", { KeySpec: "RSA_2048", KeyUsage: "ENCRYPT_DECRYPT" })).KeyMetadata
    const wrapped = await kms("Encrypt", { KeyId: wrap.KeyId, Plaintext: b64("session key"), EncryptionAlgorithm: "RSAES_OAEP_SHA_256" })
    const unwrapped = await kms("Decrypt", { KeyId: wrap.KeyId, CiphertextBlob: wrapped.CiphertextBlob, EncryptionAlgorithm: "RSAES_OAEP_SHA_256" })
    expect(Buffer.from(unwrapped.Plaintext, "base64").toString()).toBe("session key")
    expect((await kms("Decrypt", { KeyId: rsa.KeyId, CiphertextBlob: sealed.CiphertextBlob })).__type).toBe("InvalidKeyUsageException")
    const spare = (await kms("CreateKey", {})).KeyMetadata
    expect((await kms("Decrypt", { KeyId: spare.KeyId, CiphertextBlob: sealed.CiphertextBlob, EncryptionContext: context })).__type).toBe("IncorrectKeyException")

    expect((await kms("DisableKey", { KeyId: symmetric.KeyId })).status).toBe(200)
    expect((await kms("Encrypt", { KeyId: symmetric.KeyId, Plaintext: message })).__type).toBe("DisabledException")
    expect((await kms("DescribeKey", { KeyId: symmetric.KeyId })).KeyMetadata.KeyState).toBe("Disabled")
    await kms("EnableKey", { KeyId: symmetric.KeyId })
    expect((await kms("Encrypt", { KeyId: symmetric.KeyId, Plaintext: message })).status).toBe(200)

    const page = await kms("ListKeys", { Limit: 2 })
    expect([page.Keys.length, page.Truncated]).toEqual([2, true])
    const next = await kms("ListKeys", { Limit: 2, Marker: page.NextMarker })
    expect([next.Keys.map((k: { KeyId: string }) => k.KeyId), next.Truncated]).toEqual([[ecc.KeyId, wrap.KeyId], true])
    expect((await kms("ListKeys", { Marker: next.NextMarker })).Keys).toEqual([{ KeyId: spare.KeyId, KeyArn: spare.Arn }])
    expect((await kms("ListKeys", { Marker: "bm9wZQ" })).__type).toBe("InvalidMarkerException")
    expect((await kms("ListKeys", {}, { ns: "other-keys" })).Keys).toEqual([])
    expect((await kms("DescribeKey", { KeyId: symmetric.KeyId }, { ns: "other-keys" })).__type).toBe("NotFoundException")
    expect((await raw(origin, "POST", "/__control/reset", { "x-vibestack-namespace": "keys" }, "{}")).status).toBe(200)
    expect((await kms("ListKeys", {})).Keys).toEqual([])
  } finally { await server.stop() }
}, 60000)

test("Cloudflare API manages zones, DNS records, Hyperdrive configs, Workers domains and Access tokens", async () => {
  const server = await startProvider("cloudflare")
  const { origin } = server
  try {
    const cf = async (method: string, path: string, data?: object, headers: Record<string, string> = { authorization: "Bearer sim-cloudflare-api-token" }) => {
      const reply = await raw(origin, method, "/client/v4" + path, { "content-type": "application/json", "x-vibestack-namespace": "edge", ...headers }, data ? JSON.stringify(data) : "")
      return { status: reply.status, ...reply.json() }
    }
    expect(await cf("GET", "/zones", undefined, {})).toMatchObject({ status: 400, success: false, errors: [{ code: 9106 }] })
    expect(await cf("GET", "/zones", undefined, { authorization: "Bearer other" })).toMatchObject({ status: 403, errors: [{ code: 9109 }] })
    expect(await cf("GET", "/zones", undefined, { authorization: "Token x" })).toMatchObject({ status: 400, errors: [{ code: 6003 }] })
    expect((await cf("GET", "/user/tokens/verify")).result.status).toBe("active")

    const zones = await cf("GET", "/zones")
    expect(zones).toMatchObject({ success: true, errors: [], messages: [], result_info: { page: 1, count: 2, total_count: 2, total_pages: 1 } })
    const zone = zones.result.find((z: { name: string }) => z.name === "example.com")
    const account = zone.account.id
    const buckets = "/accounts/" + account + "/r2/buckets"
    const eu = { authorization: "Bearer sim-cloudflare-api-token", "cf-r2-jurisdiction": "eu" }
    const changeClass = { authorization: "Bearer sim-cloudflare-api-token", "cf-r2-storage-class": "InfrequentAccess" }
    const other = { authorization: "Bearer sim-cloudflare-api-token", "x-vibestack-namespace": "elsewhere" }
    expect(await cf("POST", buckets, { name: "garden-logs" }, {})).toMatchObject({ status: 400, errors: [{ code: 9106 }] })
    expect(await cf("GET", "/accounts/unknown/r2/buckets")).toMatchObject({ status: 403, errors: [{ code: 9109 }] })
    for (const name of ["ab","a".repeat(64),"bad.UPPER","-abc","abc-",3]) {
      expect(await cf("POST",buckets,{name})).toMatchObject({ status:400, success:false, result:null, errors:[{code:10005}] })
    }
    for (const input of [{storageClass:"cold"},{locationHint:"moon"},{locationHint:null},{storageClass:1}]) {
      expect(await cf("POST",buckets,{name:"garden-bad",...input})).toMatchObject({status:400,success:false})
    }
    expect((await cf("GET",buckets,undefined,{...eu,"cf-r2-jurisdiction":"missing"})).status).toBe(400)
    expect(await cf("GET",buckets)).toMatchObject({status:200,result:{buckets:[]},result_info:{per_page:20,total_count:0}})
    const garden = {name:"garden-logs",locationHint:"apac",storageClass:"Standard"}
    const createdBucket = await cf("POST",buckets,garden)
    expect(createdBucket).toMatchObject({status:200,success:true,errors:[],messages:[],result:{
      name:"garden-logs",jurisdiction:"default",location:"apac",storage_class:"Standard",creation_date:expect.any(String)
    }})
    expect(new Date(createdBucket.result.creation_date).toISOString()).toBe(createdBucket.result.creation_date)
    expect((await cf("GET",buckets+"/garden-logs")).result).toEqual(createdBucket.result)
    expect(await cf("POST",buckets,garden)).toMatchObject({status:409,errors:[{code:10073}]})
    expect((await cf("POST",buckets,{name:"garden-logs",storageClass:"InfrequentAccess"},eu)).result)
      .toMatchObject({jurisdiction:"eu",location:"weur",storage_class:"InfrequentAccess"})
    expect((await cf("GET",buckets,undefined,eu)).result_info.total_count).toBe(1)
    expect((await cf("GET",buckets,undefined,other)).result.buckets).toEqual([])
    expect((await cf("GET",buckets+"/garden-logs",undefined,other)).status).toBe(404)
    expect((await cf("PATCH",buckets+"/garden-logs",{storageClass:"InfrequentAccess"})).status).toBe(400)
    expect((await cf("PATCH",buckets+"/garden-logs",undefined,{...eu,"cf-r2-storage-class":"invalid"})).status).toBe(400)
    expect((await cf("GET",buckets+"/garden-logs")).result).toEqual(createdBucket.result)
    expect((await cf("PATCH",buckets+"/garden-logs",undefined,changeClass)).result)
      .toEqual({...createdBucket.result,storage_class:"InfrequentAccess"})
    expect((await cf("GET",buckets+"/garden-logs")).result.storage_class).toBe("InfrequentAccess")
    expect((await cf("PUT",buckets+"/garden-logs",garden)).status).toBe(405)
    for (const name of ["garden-archive","storage","a".repeat(63)]) {
      expect((await cf("POST",buckets,{name})).result.storage_class).toBe("Standard")
    }
    const query = "?name_contains=garden&per_page=1&order=name&direction=desc"
    const first = await cf("GET",buckets+query)
    expect(first.result_info).toEqual({total_count:4,per_page:1,cursor:expect.any(String)})
    expect(first.result.buckets).toEqual([expect.objectContaining({name:"garden-logs"})])
    const next = buckets+query+"&cursor="+encodeURIComponent(first.result_info.cursor)
    const last = await cf("GET",next)
    expect(last.result_info).toEqual({total_count:4,per_page:1})
    expect(last.result.buckets).toEqual([expect.objectContaining({name:"garden-archive"})])
    expect((await cf("GET",next,undefined,eu)).status).toBe(400)
    expect((await cf("GET",next+"&start_after=garden-logs")).status).toBe(400)
    expect((await cf("GET",buckets+"?start_after=garden-logs")).result.buckets).toEqual([expect.objectContaining({name:"storage"})])
    expect((await cf("GET",buckets+"?start_after=z")).result.buckets).toEqual([])
    for (const bad of ["cursor=bogus","per_page=1001","per_page=0","per_page=1.5","direction=left","order=created"]) {
      expect(await cf("GET",buckets+"?"+bad)).toMatchObject({status:400,success:false,result:null})
    }
    expect(await cf("DELETE",buckets+"/garden-logs")).toMatchObject({status:200,result:{},success:true})
    for (const method of ["GET","PATCH","DELETE"]) {
      expect(await cf(method,buckets+"/garden-logs")).toMatchObject({status:404,errors:[{code:10006}]})
    }
    expect((await cf("GET",buckets+"/garden-logs",undefined,eu)).result.location).toBe("weur")
    const metrics = (bucketName:string,accountTag=account) => cf("POST","/graphql",{
      operationName:"getR2StorageMetrics", variables:{accountTag,filter:{bucketName}},
      query:"query getR2StorageMetrics { viewer { accounts { r2StorageAdaptiveGroups { max { objectCount payloadSize metadataSize } } } } }"
    })
    expect((await metrics("garden-logs")).data.viewer.accounts[0].r2StorageAdaptiveGroups).toEqual([])
    expect((await metrics("eu_garden-logs")).data.viewer.accounts[0].r2StorageAdaptiveGroups[0].max)
      .toEqual({objectCount:0,payloadSize:0,metadataSize:0})
    expect(await metrics("eu_garden-logs","other")).toMatchObject({status:403,data:null})
    expect(await cf("POST","/graphql",{operationName:"getR2StorageMetrics"})).toMatchObject({status:400,data:null})
    expect((await cf("POST",buckets,{name:"garden-logs",locationHint:"oc"})).result.location).toBe("apac")
    expect((await snapshot(origin,"edge")).buckets).toHaveLength(5)
    expect((await cf("POST",buckets,{name:"other-run"},other)).status).toBe(200)

    const item = buckets + "/garden-logs"
    const objects = item + "/objects"
    const key = "files/東京/data + title.bin"
    const file = objects + "/" + key.split("/").map(encodeURIComponent).join("/")
    const object = (method: string, path = file, body: Buffer | string = "", headers: Record<string, string> = {}) =>
      raw(origin, method, "/client/v4" + path, { "x-vibestack-namespace":"edge", authorization:"Bearer sim-cloudflare-api-token", ...headers }, body)
    expect(await cf("GET",file)).toMatchObject({status:404,errors:[{code:10007}]})
    const bytes = Buffer.from([0, 255, 42, 128, 13, 10])
    const etag = createHash("md5").update(bytes).digest("hex")
    const written = await object("PUT",file,bytes,{"content-type":"application/octet-stream"})
    expect(written.status).toBe(200)
    const metadata = written.json().result
    expect(metadata).toEqual({key,etag,size:"6",storage_class:"Standard",version:expect.any(String),uploaded:expect.any(String)})
    const read = await object("GET")
    expect(read.status).toBe(200)
    expect(read.body).toEqual(bytes)
    expect(read.headers).toMatchObject({"content-type":"application/octet-stream","content-length":"6",etag:'"'+etag+'"',
      "last-modified":new Date(metadata.uploaded).toUTCString()})
    expect((await object("GET",objects+"/"+encodeURIComponent(key))).body).toEqual(bytes)
    expect((await object("GET",file,"",{"if-none-match":'W/"'+etag+'"'})).status).toBe(304)
    const modified = String(read.headers["last-modified"])
    expect((await object("GET",file,"",{"if-modified-since":modified})).status).toBe(304)
    expect((await object("GET",file,"",{"if-none-match":'"other"',"if-modified-since":modified})).status).toBe(200)
    expect(await cf("GET",file,undefined,eu)).toMatchObject({status:404,errors:[{code:10007}]})
    expect(await cf("GET",file,undefined,other)).toMatchObject({status:404,errors:[{code:10006}]})
    expect((await cf("GET",file,undefined,{})).status).toBe(400)
    expect((await cf("PUT",file,{}, {authorization:"Bearer other"})).status).toBe(403)
    expect((await object("POST")).status).toBe(405)
    expect((await object("PUT",file,"reject",{"cf-r2-storage-class":"invalid"})).status).toBe(400)
    expect((await object("PUT",file,"reject",{"cf-r2-jurisdiction":"moon"})).status).toBe(400)
    expect((await object("PUT",file,Buffer.alloc(1024*1024+1))).status).toBe(413)
    expect((await object("GET")).body).toEqual(bytes)
    expect(await cf("DELETE",item)).toMatchObject({status:409,errors:[{code:10008}]})
    for (const invalid of ["","%zz","%00",encodeURIComponent("é".repeat(513))]) {
      expect((await object("PUT",objects+"/"+invalid)).status).toBe(400)
    }
    const extra = objects + "/files/a.txt"
    const updated = (await object("PUT",file,"restored bytes",{"content-type":"text/plain",...changeClass})).json().result
    expect(updated.version).not.toEqual(metadata.version)
    expect(updated.storage_class).toBe("InfrequentAccess")
    expect((await object("GET")).text).toBe("restored bytes")
    expect((await object("PUT",extra,"abc")).status).toBe(200)
    expect((await object("PUT",objects+"/files/nested/c")).status).toBe(200)
    const objectsPage = await cf("GET",objects+"?prefix=files/&per_page=1")
    expect(objectsPage.result_info).toMatchObject({per_page:1,is_truncated:true,cursor:expect.any(String)})
    expect(objectsPage.result).toEqual([expect.objectContaining({key:"files/a.txt",size:3})])
    const cursor = objectsPage.result_info.cursor
    const rest = await cf("GET",objects+"?prefix=files/&cursor="+cursor)
    expect(rest.result_info.is_truncated).toBe(false)
    expect(rest.result).toEqual([expect.objectContaining({key:"files/nested/c",size:0}),
      expect.objectContaining({key,size:14,storage_class:"InfrequentAccess",etag:updated.etag,http_metadata:{contentType:"text/plain"}})])
    const folders = await cf("GET",objects+"?prefix=files/&delimiter=/&start_after=files/a.txt")
    expect(folders.result).toEqual([])
    expect(folders.result_info.delimited).toEqual(["files/nested/","files/東京/"])
    expect((await cf("GET",objects+"?prefix=files/&cursor="+cursor,undefined,eu)).status).toBe(400)
    for (const bad of ["per_page=0","per_page=1001","cursor="+cursor,"delimiter=two","start_after=a&cursor="+cursor]) {
      expect((await cf("GET",objects+"?"+bad)).status).toBe(400)
    }
    expect((await metrics("garden-logs")).data.viewer.accounts[0].r2StorageAdaptiveGroups[0].max)
      .toMatchObject({objectCount:3,payloadSize:17})
    expect(JSON.stringify(await snapshot(origin,"edge"))).not.toContain("restored bytes")
    expect(await cf("DELETE",file)).toMatchObject({status:200,result:{key}})
    expect((await object("GET")).status).toBe(404)
    expect((await cf("DELETE",extra)).status).toBe(200)
    expect((await cf("DELETE",objects+"/files/nested/c")).status).toBe(200)
    expect((await cf("DELETE",item)).status).toBe(200)
    expect((await cf("POST",buckets,garden)).status).toBe(200)
    expect((await cf("GET",objects)).result).toEqual([])
    expect((await object("PUT",file,"reset me",eu)).status).toBe(200)
    expect((await object("GET",file,"",eu)).text).toBe("reset me")
    expect((await object("GET")).status).toBe(404)
    expect((await cf("DELETE",objects)).status).toBe(405)
    expect((await object("GET",file,"",eu)).text).toBe("reset me")
    expect((await metrics("eu_garden-logs")).data.viewer.accounts[0].r2StorageAdaptiveGroups[0].max)
      .toMatchObject({objectCount:1,payloadSize:8})

    expect((await cf("GET", "/zones?name=example.org")).result.map((z: { name: string }) => z.name)).toEqual(["example.org"])
    expect((await cf("GET", "/zones?per_page=500")).errors[0].code).toBe(1001)
    expect((await cf("GET", "/zones/" + zone.id)).result.status).toBe("active")
    expect(await cf("GET", "/zones/not-a-zone")).toMatchObject({ status: 400, errors: [{ code: 7003 }, { code: 7000 }] })
    expect(await cf("GET", "/zones/" + "0".repeat(32))).toMatchObject({ status: 404, errors: [{ code: 1001 }] })

    const dns = "/zones/" + zone.id + "/dns_records"
    expect((await cf("GET", dns)).result_info.total_count).toBe(4)
    expect((await cf("GET", dns + "?type=MX")).result).toMatchObject([{ content: "mail.example.com", priority: 10 }])
    const created = await cf("POST", dns, { type: "A", name: "api", content: "192.0.2.44", ttl: 300, proxied: true, comment: "edge" })
    expect(created.result).toMatchObject({ name: "api.example.com", type: "A", content: "192.0.2.44", proxied: true, proxiable: true, ttl: 300, comment: "edge", zone_name: "example.com" })
    expect(await cf("POST", dns, { type: "A", name: "bad", content: "not-an-ip" })).toMatchObject({ status: 400, errors: [{ code: 9005 }] })
    expect((await cf("POST", dns, { type: "A", name: "api", content: "192.0.2.44" })).errors[0].code).toBe(81058)
    expect((await cf("POST", dns, { type: "A", name: "www", content: "192.0.2.9" })).errors[0].code).toBe(81053)
    expect((await cf("POST", dns, { type: "TXT", name: "note", content: "hi", proxied: true })).errors[0].code).toBe(9004)
    expect((await cf("POST", dns, { type: "MX", name: "@", content: "mx.example.com" })).errors[0].code).toBe(9101)
    const record = dns + "/" + created.result.id
    expect((await cf("PATCH", record, { ttl: 30 })).errors[0].code).toBe(9021)
    expect((await cf("PATCH", record, { ttl: 120 })).result).toMatchObject({ ttl: 120, proxied: true, content: "192.0.2.44" })
    expect((await cf("PUT", record, { type: "A", name: "api.example.com", content: "192.0.2.45" })).result).toMatchObject({ ttl: 1, proxied: false, content: "192.0.2.45" })
    expect((await cf("GET", dns + "?name=api.example.com")).result.map((r: { id: string }) => r.id)).toEqual([created.result.id])

    const hyperdrive = "/accounts/" + account + "/hyperdrive/configs"
    const origin1 = { host: "db.example.com", port: 5432, database: "app", user: "app", password: "pw-123", scheme: "postgres" }
    const config = await cf("POST", hyperdrive, { name: "app-db", origin: origin1 })
    expect(config.result).toMatchObject({ name: "app-db", origin: { host: "db.example.com", port: 5432, database: "app", user: "app", scheme: "postgres" }, caching: { disabled: false } })
    expect(JSON.stringify(config)).not.toContain("pw-123")
    expect(await cf("POST", hyperdrive, { name: "app-db", origin: origin1 })).toMatchObject({ status: 409, errors: [{ code: 2017 }] })
    expect((await cf("POST", hyperdrive, { name: "second", origin: { ...origin1, host: undefined } })).status).toBe(400)
    expect((await cf("PATCH", hyperdrive + "/" + config.result.id, { caching: { disabled: true } })).result.caching).toEqual({ disabled: true })
    const inspected = await snapshot(origin, "edge")
    expect([inspected.hyperdrive.map((c: { name: string }) => c.name), JSON.stringify(inspected)]).toEqual([["app-db"], expect.not.stringContaining("pw-123")])
    expect((await cf("GET", hyperdrive)).result.map((c: { name: string }) => c.name)).toEqual(["app-db"])
    expect((await cf("GET", "/accounts/" + "f".repeat(32) + "/hyperdrive/configs")).errors[0].code).toBe(9109)
    expect((await cf("DELETE", hyperdrive + "/" + config.result.id)).success).toBe(true)
    expect((await cf("GET", hyperdrive + "/" + config.result.id)).status).toBe(404)

    const domains = "/accounts/" + account + "/workers/domains"
    const attach = { zone_id: zone.id, hostname: "api.example.com", service: "api-worker", environment: "production" }
    expect(await cf("PUT", domains, attach)).toMatchObject({ status: 409, errors: [{ code: 100117 }] })
    const domain = await cf("PUT", domains, { ...attach, override_existing_dns_record: true })
    expect(domain.result).toMatchObject({ hostname: "api.example.com", service: "api-worker", zone_name: "example.com" })
    expect((await cf("PUT", domains, { ...attach, service: "other" })).errors[0].code).toBe(100118)
    expect((await cf("PUT", domains, { ...attach, hostname: "api.example.org" })).errors[0].code).toBe(100116)
    expect((await cf("GET", domains + "?service=api-worker")).result.map((d: { id: string }) => d.id)).toEqual([domain.result.id])
    expect((await cf("DELETE", domains + "/" + domain.result.id)).success).toBe(true)
    expect((await cf("GET", domains)).result).toEqual([])
    expect((await cf("GET", domains + "/" + domain.result.id)).status).toBe(404)
    expect((await cf("DELETE", record)).result).toEqual({ id: created.result.id })
    expect(await cf("GET", record)).toMatchObject({ status: 404, errors: [{ code: 81044 }] })

    const certs = (await raw(origin, "GET", "/cdn-cgi/access/certs")).json()
    const [jwk] = certs.keys
    expect(jwk).toMatchObject({ kty: "RSA", alg: "RS256", use: "sig", kid: expect.stringMatching(/^[0-9a-f]{64}$/) })
    const issued = (await raw(origin, "POST", "/__control/access/token", { "content-type": "application/json", "x-vibestack-namespace": "edge" },
      JSON.stringify({ email: "ada@example.com", aud: "aud-tag-123" }))).json()
    const [header, claims, signature] = issued.token.split(".")
    expect(verify("sha256", Buffer.from(header + "." + claims), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(signature, "base64url"))).toBe(true)
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toMatchObject({ aud: ["aud-tag-123"], email: "ada@example.com", iss: origin, type: "app" })
    const identity = await raw(origin, "GET", "/cdn-cgi/access/get-identity", { cookie: "CF_Authorization=" + issued.token, "x-vibestack-namespace": "edge" })
    expect([identity.status, identity.json().email]).toEqual([200, "ada@example.com"])
    expect((await snapshot(origin, "edge")).accessTokens).toEqual([{ email: "ada@example.com", aud: "aud-tag-123" }])
    expect((await raw(origin, "GET", "/cdn-cgi/access/get-identity", { cookie: "CF_Authorization=" + issued.token.slice(0, -4) + "AAAA", "x-vibestack-namespace": "edge" })).status).toBe(401)
    expect((await raw(origin, "POST", "/__control/access/token", { "content-type": "application/json" }, JSON.stringify({ email: "ada@example.com" }))).status).toBe(400)

    expect((await cf("GET", dns, undefined, { authorization: "Bearer sim-cloudflare-api-token", "x-vibestack-namespace": "elsewhere" })).result_info.total_count).toBe(4)
    expect((await cf("GET", "/accounts/" + account + "/hyperdrive/configs", undefined, { authorization: "Bearer sim-cloudflare-api-token", "x-vibestack-namespace": "elsewhere" })).result).toEqual([])
    expect(JSON.stringify((await raw(origin, "GET", "/__control/requests", { "x-vibestack-namespace": "edge" })).json())).not.toContain("sim-cloudflare-api-token")
    await cf("POST", dns, { type: "A", name: "temp", content: "192.0.2.77" })
    expect((await raw(origin, "POST", "/__control/reset", { "x-vibestack-namespace": "edge" }, "{}")).status).toBe(200)
    expect((await cf("GET", dns)).result_info.total_count).toBe(4)
    expect((await cf("GET",buckets)).result.buckets).toEqual([])
    expect((await cf("GET",buckets,undefined,eu)).result.buckets).toEqual([])
    expect(await cf("GET",file,undefined,eu)).toMatchObject({status:404,errors:[{code:10006}]})
    expect((await cf("POST",buckets,{name:"garden-logs"},eu)).status).toBe(200)
    expect(await cf("GET",file,undefined,eu)).toMatchObject({status:404,errors:[{code:10007}]})
    expect((await cf("GET",buckets,undefined,other)).result.buckets).toEqual([expect.objectContaining({name:"other-run"})])
    expect((await cf("POST",buckets,{name:"garden-logs",locationHint:"oc"})).result.location).toBe("oc")
  } finally { await server.stop() }
}, 60000)

test("Turnstile widget tokens pass siteverify once and the published test keys behave as documented", async () => {
  const server = await startProvider("turnstile")
  const { origin } = server
  const app = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" })
    res.end(`<!doctype html><form id="signup"><div class="cf-turnstile" data-sitekey="0x4AAAAAAAsimTurnstileSite" data-action="signup" data-cdata="abc" data-callback="solved"></div></form>
      <script>window.solved = token => { document.body.dataset.token = token }</script><script src="${origin}/turnstile/v0/api.js?run=widget" async defer></script>`)
  })
  app.listen(0, "127.0.0.1")
  await once(app, "listening")
  const appPort = (app.address() as { port: number }).port
  const browser = await puppeteer.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" })
  try {
    const verifyToken = async (secret: string | undefined, response: string | undefined, ns = "widget", extra: Record<string, string> = {}) => {
      const form = new URLSearchParams({ ...(secret ? { secret } : {}), ...(response ? { response } : {}), ...extra })
      return (await raw(origin, "POST", "/turnstile/v0/siteverify", { "content-type": "application/x-www-form-urlencoded", "x-vibestack-namespace": ns }, form.toString())).json()
    }
    expect(await verifyToken(undefined, "x")).toEqual({ success: false, "error-codes": ["missing-input-secret"] })
    expect(await verifyToken("0x4AAAAAAAwrong", "x")).toEqual({ success: false, "error-codes": ["invalid-input-secret"] })
    expect(await verifyToken("1x0000000000000000000000000000000AA", undefined)).toEqual({ success: false, "error-codes": ["missing-input-response"] })
    expect(await verifyToken("1x0000000000000000000000000000000AA", "XXXX.DUMMY.TOKEN.XXXX")).toMatchObject({ success: true, "error-codes": [] })
    expect(await verifyToken("2x0000000000000000000000000000000AA", "XXXX.DUMMY.TOKEN.XXXX")).toEqual({ success: false, "error-codes": ["invalid-input-response"] })
    expect(await verifyToken("3x0000000000000000000000000000000AA", "XXXX.DUMMY.TOKEN.XXXX")).toEqual({ success: false, "error-codes": ["timeout-or-duplicate"] })
    expect(await verifyToken("0x4AAAAAAAsimTurnstileSecretKey", "XXXX.DUMMY.TOKEN.XXXX")).toEqual({ success: false, "error-codes": ["invalid-input-response"] })
    const multipart = async (fields: Record<string, string>, ns = "widget") => {
      const form = new FormData()
      for (const [name, value] of Object.entries(fields)) form.append(name, value)
      return (await fetch(origin + "/turnstile/v0/siteverify", { method: "POST", body: form, headers: { "x-vibestack-namespace": ns } })).json()
    }
    expect(await multipart({ secret: "1x0000000000000000000000000000000AA", response: "XXXX.DUMMY.TOKEN.XXXX" })).toMatchObject({ success: true, "error-codes": [] })
    expect(await multipart({ response: "XXXX.DUMMY.TOKEN.XXXX" })).toEqual({ success: false, "error-codes": ["missing-input-secret"] })
    expect(await multipart({ secret: "2x0000000000000000000000000000000AA", response: "XXXX.DUMMY.TOKEN.XXXX" })).toEqual({ success: false, "error-codes": ["invalid-input-response"] })

    const issue = async (sitekey: string, ns = "widget") => raw(origin, "POST", "/cdn-cgi/challenge-platform/turnstile/token",
      { "content-type": "application/json", "x-vibestack-namespace": ns }, JSON.stringify({ sitekey, action: "login", hostname: "app.example.com" }))
    expect((await issue("1x00000000000000000000AA")).json()).toEqual({ token: "XXXX.DUMMY.TOKEN.XXXX" })
    expect((await issue("2x00000000000000000000AB")).status).toBe(403)
    expect((await issue("0x4AAAAAAAunknown")).status).toBe(400)

    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${appPort}/`)
    const box = await page.waitForSelector("#signup input[type=checkbox]")
    expect(await page.$eval("#signup label", label => label.textContent)).toBe("Verify you are human")
    await box?.click()
    await page.waitForFunction(() => document.body.dataset.token)
    const token = await page.$eval("#signup input[name=cf-turnstile-response]", input => (input as HTMLInputElement).value)
    expect(token).toBe(await page.evaluate(() => document.body.dataset.token))
    expect(await page.evaluate(() => (window as unknown as { turnstile: { getResponse(): string } }).turnstile.getResponse())).toBe(token)
    expect(await verifyToken("0x4AAAAAAAsimTurnstileSecretKey", token, "elsewhere")).toEqual({ success: false, "error-codes": ["invalid-input-response"] })
    expect(await verifyToken("0x4AAAAAAAsimTurnstileSecretKey", token)).toMatchObject({ success: true, hostname: "127.0.0.1", action: "signup", cdata: "abc" })
    expect(await verifyToken("0x4AAAAAAAsimTurnstileSecretKey", token)).toEqual({ success: false, "error-codes": ["timeout-or-duplicate"] })

    const second = (await issue("0x4AAAAAAAsimTurnstileSite")).json().token
    const key = randomUUID()
    expect(await multipart({ secret: "0x4AAAAAAAsimTurnstileSecretKey", response: second, idempotency_key: key })).toMatchObject({ success: true, action: "login", hostname: "app.example.com" })
    expect(await verifyToken("0x4AAAAAAAsimTurnstileSecretKey", second, "widget", { idempotency_key: key })).toMatchObject({ success: true })
    expect(await verifyToken("0x4AAAAAAAsimTurnstileSecretKey", second, "widget", { idempotency_key: randomUUID() })).toMatchObject({ success: false, "error-codes": ["timeout-or-duplicate"] })
    const state = (await raw(origin, "GET", "/__control/state", { "x-vibestack-namespace": "widget" })).json().state
    expect([state.issued, state.spent]).toEqual([2, 2])
    expect((await raw(origin, "POST", "/__control/reset", { "x-vibestack-namespace": "widget" }, "{}")).status).toBe(200)
    expect((await raw(origin, "GET", "/__control/state", { "x-vibestack-namespace": "widget" })).json().state.issued).toBe(0)
  } finally {
    await closeBrowser(browser)
    app.close()
    await server.stop()
  }
}, 60000)

test("APNs and FCM accept signed provider credentials, record deliveries and answer real error reasons", async () => {
  const apns = await startProvider("apns")
  const fcm = await startProvider("fcm")
  try {
    const key = (await raw(apns.origin, "GET", "/__control/apns/key")).json()
    expect(key).toMatchObject({ keyId: "SIMKEY0001", teamId: "SIMTEAM001", privateKey: expect.stringContaining("BEGIN PRIVATE KEY") })
    const provider = (signingKey: KeyObject, iat = now(), kid = "SIMKEY0001") =>
      jwt({ alg: "ES256", kid }, { iss: "SIMTEAM001", iat }, input => sign("sha256", Buffer.from(input), { key: signingKey, dsaEncoding: "ieee-p1363" }))
    const good = provider(createPrivateKey(key.privateKey))
    const device = "a".repeat(64)
    const push = (token: string, headers: Record<string, string>, body = JSON.stringify({ aps: { alert: "Hi" } }), method = "POST") =>
      raw(apns.origin, method, "/3/device/" + token, { "x-vibestack-namespace": "phones", "apns-topic": "com.example.app", ...headers }, body)
    const auth = { authorization: "bearer " + good }
    const sent = await push(device, { ...auth, "apns-collapse-id": "news" })
    expect([sent.status, sent.headers["apns-id"], sent.body.length]).toEqual([200, expect.stringMatching(/^[0-9a-f-]{36}$/), 0])
    const reason = async (reply: Promise<Reply>) => { const r = await reply; return [r.status, r.json().reason] }
    expect(await reason(push(device, {}))).toEqual([403, "MissingProviderToken"])
    expect(await reason(push(device, { authorization: "bearer " + provider(generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey) }))).toEqual([403, "InvalidProviderToken"])
    expect(await reason(push(device, { authorization: "bearer " + provider(createPrivateKey(key.privateKey), now(), "OTHERKEY01") }))).toEqual([403, "InvalidProviderToken"])
    expect(await reason(push(device, { authorization: "bearer " + provider(createPrivateKey(key.privateKey), now() - 7200) }))).toEqual([403, "ExpiredProviderToken"])
    expect(await reason(push(device, { ...auth, "apns-topic": "" }))).toEqual([400, "MissingTopic"])
    expect(await reason(push("xyz", auth))).toEqual([400, "BadDeviceToken"])
    expect(await reason(push(device, { ...auth, "apns-priority": "7" }))).toEqual([400, "BadPriority"])
    expect(await reason(push(device, { ...auth, "apns-push-type": "voip" }))).toEqual([400, "TopicDisallowed"])
    expect(await reason(push(device, auth, ""))).toEqual([400, "PayloadEmpty"])
    expect(await reason(push(device, auth, JSON.stringify({ aps: { alert: "x".repeat(5000) } })))).toEqual([413, "PayloadTooLarge"])
    expect(await reason(push(device, auth, "", "GET"))).toEqual([405, "MethodNotAllowed"])
    const h2 = connect(apns.origin)
    const h2push = (headers: Record<string, string>, body: string) => new Promise<[number, string | string[] | undefined, string]>((resolve, reject) => {
      const stream = h2.request({ ":method": "POST", ":path": "/3/device/" + device, "x-vibestack-namespace": "phones", "apns-topic": "com.example.app", ...headers })
      let text = ""
      stream.on("response", reply => stream.on("data", (chunk: Buffer) => { text += chunk.toString() }).on("end", () => resolve([Number(reply[":status"]), reply["apns-id"], text])))
      stream.on("error", reject)
      stream.end(body)
    })
    try {
      const pinned = randomUUID()
      expect(await h2push({ ...auth, "apns-id": pinned, "apns-push-type": "background", "apns-priority": "5" }, JSON.stringify({ aps: { "content-available": 1 } }))).toEqual([200, pinned, ""])
      const refused = await h2push({}, JSON.stringify({ aps: { alert: "Hi" } }))
      expect([refused[0], JSON.parse(refused[2]).reason]).toEqual([403, "MissingProviderToken"])
      const forged = await h2push({ ...auth, ":authority": "example.com:" + new URL(apns.origin).port }, JSON.stringify({ aps: { alert: "Hi" } }))
      expect([forged[0], JSON.parse(forged[2]).reason]).toEqual([403, "Forbidden"])
    } finally { h2.close() }
    expect((await snapshot(apns.origin, "phones")).deliveries.map((d: { id: string, pushType: string }) => d.pushType)).toEqual(["alert", "background"])
    await raw(apns.origin, "POST", "/__control/apns/unregister", { "content-type": "application/json", "x-vibestack-namespace": "phones" }, JSON.stringify({ token: device }))
    const gone = await push(device, auth)
    expect([gone.status, gone.json()]).toEqual([410, { reason: "Unregistered", timestamp: expect.any(Number) }])
    expect((await push(device, auth).then(() => raw(apns.origin, "GET", "/__control/state", { "x-vibestack-namespace": "phones" }))).json().state.deliveries)
      .toMatchObject([{ token: device, topic: "com.example.app", pushType: "alert", priority: 10, collapseId: "news", payload: { aps: { alert: "Hi" } } }, { pushType: "background", priority: 5 }])
    expect((await snapshot(apns.origin, "other")).deliveries).toEqual([])
    await raw(apns.origin, "POST", "/__control/reset", { "x-vibestack-namespace": "phones" }, "{}")
    expect(await snapshot(apns.origin, "phones")).toEqual({ deliveries: [], unregistered: {} })

    const account = (await raw(fcm.origin, "GET", "/__control/service-account")).json()
    expect(account).toMatchObject({ type: "service_account", project_id: "sim-fcm-project", token_uri: fcm.origin + "/token" })
    const assertion = (signingKey: KeyObject | string, scope = "https://www.googleapis.com/auth/firebase.messaging") => jwt({ alg: "RS256", typ: "JWT", kid: account.private_key_id },
      { iss: account.client_email, scope, aud: account.token_uri, iat: now(), exp: now() + 3600 }, input => sign("sha256", Buffer.from(input), signingKey))
    const token = async (form: Record<string, string>) => {
      const reply = await raw(fcm.origin, "POST", "/token", { "content-type": "application/x-www-form-urlencoded", "x-vibestack-namespace": "phones" }, new URLSearchParams(form).toString())
      return { status: reply.status, ...reply.json() }
    }
    const bearer = "urn:ietf:params:oauth:grant-type:jwt-bearer"
    const issued = await token({ grant_type: bearer, assertion: assertion(account.private_key) })
    expect(issued).toMatchObject({ status: 200, token_type: "Bearer", expires_in: 3599, access_token: expect.stringMatching(/^ya29\./) })
    expect(await token({ grant_type: bearer, assertion: assertion(generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey) })).toMatchObject({ status: 400, error: "invalid_grant" })
    expect(await token({ grant_type: bearer, assertion: assertion(account.private_key, "https://www.googleapis.com/auth/drive") })).toMatchObject({ status: 400, error: "invalid_scope" })
    const refresh = { grant_type: "refresh_token", client_id: "sim-fcm-client-id.apps.googleusercontent.com", client_secret: "sim-fcm-client-secret", refresh_token: "sim-fcm-refresh-token" }
    expect((await token(refresh)).access_token).toMatch(/^ya29\./)
    expect(await token({ ...refresh, client_secret: "nope" })).toMatchObject({ status: 401, error: "invalid_client" })
    const send = async (message: object, project = "sim-fcm-project", access = issued.access_token as string, extra: object = {}) => {
      const reply = await raw(fcm.origin, "POST", `/v1/projects/${project}/messages:send`,
        { "content-type": "application/json", authorization: "Bearer " + access, "x-vibestack-namespace": "phones" }, JSON.stringify({ message, ...extra }))
      return { status: reply.status, ...reply.json() }
    }
    const registration = "fcm-device-token:APA91b" + "x".repeat(40)
    const delivered = await send({ token: registration, notification: { title: "Order ready", body: "Pick it up" }, data: { orderId: "42" } })
    expect(delivered).toMatchObject({ status: 200, name: expect.stringMatching(/^projects\/sim-fcm-project\/messages\/0:\d+%[0-9a-f]+$/) })
    expect(await send({ topic: "news" })).toMatchObject({ status: 200 })
    expect(await send({ token: registration }, "sim-fcm-project", "ya29.forged")).toMatchObject({ status: 401, error: { status: "UNAUTHENTICATED" } })
    expect(await send({ token: registration }, "other-project")).toMatchObject({ status: 403, error: { status: "PERMISSION_DENIED" } })
    expect(await send({ notification: { title: "x" } })).toMatchObject({ status: 400, error: { status: "INVALID_ARGUMENT", message: "Recipient of the message is not set.",
      details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: "INVALID_ARGUMENT" }, { fieldViolations: [{ field: "message" }] }] } })
    expect(await send({ token: registration, data: { count: 3 } })).toMatchObject({ status: 400, error: { status: "INVALID_ARGUMENT" } })
    expect(await send({ token: "short" })).toMatchObject({ status: 400, error: { message: "The registration token is not a valid FCM registration token" } })
    expect(await send({ token: registration }, "sim-fcm-project", issued.access_token, { validate_only: true })).toMatchObject({ name: "projects/sim-fcm-project/messages/fake_message_id" })
    await raw(fcm.origin, "POST", "/__control/fcm/unregister", { "content-type": "application/json", "x-vibestack-namespace": "phones" }, JSON.stringify({ token: registration }))
    expect(await send({ token: registration })).toMatchObject({ status: 404, error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } })
    const deliveries = (await raw(fcm.origin, "GET", "/__control/state", { "x-vibestack-namespace": "phones" })).json().state.deliveries
    expect(deliveries.map((d: { token: string, topic?: string }) => d.topic ?? d.token)).toEqual([registration, "news"])
    expect((await snapshot(fcm.origin, "other")).deliveries).toEqual([])
    await raw(fcm.origin, "POST", "/__control/reset", { "x-vibestack-namespace": "phones" }, "{}")
    expect(await send({ topic: "news" })).toMatchObject({ status: 401 })
  } finally {
    await apns.stop()
    await fcm.stop()
  }
}, 60000)

test("LiveKit RoomService and Daily REST manage rooms, participants and meeting tokens", async () => {
  const livekit = await startProvider("livekit")
  const daily = await startProvider("daily")
  try {
    const token = (claims: object, secret = "sim-livekit-api-secret") =>
      jwt({ alg: "HS256", typ: "JWT" }, { iss: "APIsimLiveKitKey", nbf: now() - 5, exp: now() + 600, ...claims }, input => createHmac("sha256", secret).update(input).digest())
    const admin = token({ sub: "server", video: { roomCreate: true, roomList: true, roomAdmin: true } })
    const rpc = async (method: string, body: object, access = admin) => {
      const reply = await raw(livekit.origin, "POST", "/twirp/livekit.RoomService/" + method,
        { "content-type": "application/json", "x-vibestack-namespace": "calls", ...(access ? { authorization: "Bearer " + access } : {}) }, JSON.stringify(body))
      return { status: reply.status, ...reply.json() }
    }
    const room = await rpc("CreateRoom", { name: "standup", emptyTimeout: 120, max_participants: 5 })
    expect(room).toMatchObject({ status: 200, name: "standup", sid: expect.stringMatching(/^RM_/), empty_timeout: 120, max_participants: 5, num_participants: 0, creation_time: expect.stringMatching(/^\d+$/) })
    expect((await rpc("CreateRoom", { name: "standup" })).sid).toBe(room.sid)
    expect(await rpc("CreateRoom", {})).toMatchObject({ status: 400, code: "invalid_argument" })
    expect(await rpc("CreateRoom", { name: "x" }, "")).toMatchObject({ status: 401, code: "unauthenticated" })
    expect(await rpc("CreateRoom", { name: "x" }, token({ video: { roomCreate: true } }, "wrong-secret"))).toMatchObject({ status: 401, code: "unauthenticated" })
    expect(await rpc("CreateRoom", { name: "x" }, token({ exp: now() - 10, video: { roomCreate: true } }))).toMatchObject({ status: 401, msg: "token is expired" })
    expect(await rpc("CreateRoom", { name: "x" }, token({ video: { roomList: true } }))).toMatchObject({ status: 403, code: "permission_denied" })
    expect((await rpc("ListRooms", {})).rooms.map((r: { name: string }) => r.name)).toEqual(["standup"])

    const join = async (identity: string, tracks: object[], grants: object = { roomJoin: true, room: "standup" }) => (await raw(livekit.origin, "POST", "/__control/join",
      { "content-type": "application/json", "x-vibestack-namespace": "calls" }, JSON.stringify({ token: token({ sub: identity, name: identity.toUpperCase(), video: grants }), tracks }))).json()
    expect((await join("ada", [{ type: "AUDIO" }, { type: "VIDEO", name: "camera" }])).participant).toMatchObject({ identity: "ada", name: "ADA", state: "ACTIVE", is_publisher: true })
    expect((await join("eve", [], { room: "standup" })).ok).toBe(false)
    const [ada] = (await rpc("ListParticipants", { room: "standup" })).participants
    expect(ada.tracks.map((t: { type: string }) => t.type)).toEqual(["AUDIO", "VIDEO"])
    expect((await rpc("ListRooms", { names: ["standup"] })).rooms[0]).toMatchObject({ num_participants: 1, num_publishers: 1 })
    expect((await rpc("MutePublishedTrack", { room: "standup", identity: "ada", track_sid: ada.tracks[0].sid, muted: true })).track).toMatchObject({ sid: ada.tracks[0].sid, muted: true })
    expect(await rpc("MutePublishedTrack", { room: "standup", identity: "ada", track_sid: "TR_missing", muted: true })).toMatchObject({ status: 404, code: "not_found" })
    expect(await rpc("UpdateParticipant", { room: "standup", identity: "ada", metadata: "{\"hand\":true}", attributes: { role: "host" } }))
      .toMatchObject({ status: 200, metadata: "{\"hand\":true}", attributes: { role: "host" }, version: 3 })
    expect(await rpc("SendData", { room: "standup", data: b64("ping"), kind: "RELIABLE", topic: "chat", destination_identities: ["ada"] })).toMatchObject({ status: 200 })
    expect(await rpc("SendData", { room: "standup", data: "***" })).toMatchObject({ status: 400, code: "invalid_argument" })
    expect((await snapshot(livekit.origin, "calls")).data).toEqual([{ room: "standup", topic: "chat", kind: "RELIABLE", bytes: b64("ping"), destination_identities: ["ada"] }])
    expect(await rpc("ListParticipants", { room: "standup" }, token({ video: { roomAdmin: true, room: "other" } }))).toMatchObject({ status: 403 })
    expect(await rpc("RemoveParticipant", { room: "standup", identity: "ada" })).toMatchObject({ status: 200 })
    expect(await rpc("RemoveParticipant", { room: "standup", identity: "ada" })).toMatchObject({ status: 404, code: "not_found" })
    expect(await rpc("ListParticipants", { room: "ghost" })).toMatchObject({ status: 404, code: "not_found" })
    expect((await raw(livekit.origin, "POST", "/twirp/livekit.RoomService/Nope", { "content-type": "application/json", authorization: "Bearer " + admin }, "{}")).json().code).toBe("bad_route")
    expect((await snapshot(livekit.origin, "other")).rooms).toEqual([])
    expect(await rpc("DeleteRoom", { room: "standup" })).toMatchObject({ status: 200 })
    expect(await rpc("DeleteRoom", { room: "standup" })).toMatchObject({ status: 404, code: "not_found" })
    await rpc("CreateRoom", { name: "later" })
    await raw(livekit.origin, "POST", "/__control/reset", { "x-vibestack-namespace": "calls" }, "{}")
    expect((await rpc("ListRooms", {})).rooms).toEqual([])

    const api = async (method: string, path: string, body?: object, key = "sim-daily-api-key", query = "") => {
      const reply = await raw(daily.origin, method, "/v1" + path + query, { "content-type": "application/json", "x-vibestack-namespace": "calls", authorization: "Bearer " + key }, body ? JSON.stringify(body) : "")
      return { status: reply.status, ...reply.json() }
    }
    expect(await api("GET", "/rooms", undefined, "other")).toMatchObject({ status: 401, error: "authentication-error" })
    const created = await api("POST", "/rooms", { name: "design-review", privacy: "private", properties: { max_participants: 8, enable_chat: true, exp: now() + 3600 } })
    expect(created).toMatchObject({ status: 200, name: "design-review", privacy: "private", api_created: true, url: daily.origin + "/design-review", config: { max_participants: 8, enable_chat: true } })
    expect(await api("POST", "/rooms", { name: "design-review" })).toMatchObject({ status: 400, error: "invalid-request-error" })
    expect(await api("POST", "/rooms", { properties: { teleport: true } })).toMatchObject({ status: 400, info: "properties: unknown property 'teleport'" })
    expect(await api("POST", "/rooms", { privacy: "secret" })).toMatchObject({ status: 400 })
    const anonymous = await api("POST", "/rooms", {})
    expect(anonymous.name).toMatch(/^[A-Za-z0-9]{20}$/)
    expect(await api("GET", "/rooms")).toMatchObject({ total_count: 2, data: [{ name: "design-review" }, { name: anonymous.name }] })
    expect((await api("GET", "/rooms", undefined, undefined, "?limit=1&starting_after=" + created.id)).data.map((r: { name: string }) => r.name)).toEqual([anonymous.name])
    expect((await api("POST", "/rooms/design-review", { privacy: "public", properties: { enable_chat: false } })).config).toMatchObject({ enable_chat: false, max_participants: 8 })
    const meeting = await api("POST", "/meeting-tokens", { properties: { room_name: "design-review", is_owner: true, user_name: "Ada" } })
    expect(meeting.token.split(".")).toHaveLength(3)
    expect(await api("GET", "/meeting-tokens/" + meeting.token)).toMatchObject({ status: 200, room_name: "design-review", is_owner: true, user_name: "Ada" })
    expect(await api("GET", "/meeting-tokens/" + meeting.token.slice(0, -3) + "abc")).toMatchObject({ status: 400, error: "invalid-request-error" })
    const early = (await api("POST", "/meeting-tokens", { properties: { room_name: "design-review", nbf: now() + 600 } })).token
    expect((await api("GET", "/meeting-tokens/" + early)).status).toBe(400)
    expect((await api("GET", "/meeting-tokens/" + early, undefined, undefined, "?ignore_nbf=true")).status).toBe(200)
    expect(await api("POST", "/meeting-tokens", { properties: { exp: now() - 60 } })).toMatchObject({ status: 400 })
    expect(await api("DELETE", "/rooms/design-review")).toMatchObject({ deleted: true, name: "design-review" })
    expect(await api("GET", "/rooms/design-review")).toMatchObject({ status: 404, error: "not-found" })
    expect((await snapshot(daily.origin, "other")).rooms).toEqual([])
    await raw(daily.origin, "POST", "/__control/reset", { "x-vibestack-namespace": "calls" }, "{}")
    expect((await api("GET", "/rooms")).total_count).toBe(0)
  } finally {
    await livekit.stop()
    await daily.stop()
  }
}, 60000)

test("DNS-over-HTTPS JSON answers the fixture zone and NXDOMAIN elsewhere", async () => {
  const server = await startProvider("google-dns")
  try {
    const resolve = async (query: string, ns = "dns") => {
      const reply = await raw(server.origin, "GET", "/resolve?" + query, { "x-vibestack-namespace": ns })
      return { status: reply.status, ...reply.json() }
    }
    expect(await resolve("name=example.test&type=A")).toMatchObject({ Status: 0, RD: true, RA: true, Question: [{ name: "example.test.", type: 1 }], Answer: [{ name: "example.test.", type: 1, TTL: 300, data: "192.0.2.80" }] })
    expect((await resolve("name=www.example.test")).Answer).toEqual([
      { name: "www.example.test.", type: 5, TTL: 300, data: "example.test." }, { name: "example.test.", type: 1, TTL: 300, data: "192.0.2.80" }])
    expect((await resolve("name=example.test&type=MX")).Answer.map((a: { data: string }) => a.data)).toEqual(["10 mail.example.test.", "20 backup-mail.example.test."])
    expect((await resolve("name=example.test&type=txt")).Answer[0].data).toBe("v=spf1 mx -all")
    expect((await resolve("name=_sip._tcp.example.test&type=SRV")).Answer[0].data).toBe("10 60 5060 sip.example.test.")
    expect((await resolve("name=sip.example.test&type=28")).Answer[0].data).toBe("2001:db8::50")
    expect((await resolve("name=api.example.test&type=CNAME")).Answer).toEqual([{ name: "api.example.test.", type: 5, TTL: 60, data: "edge.example.test." }])
    const nodata = await resolve("name=mail.example.test&type=AAAA")
    expect([nodata.Status, nodata.Answer, nodata.Authority[0].type]).toEqual([0, undefined, 6])
    expect(await resolve("name=_tcp.example.test&type=A")).toMatchObject({ Status: 0 })
    expect(await resolve("name=nope.example.test")).toMatchObject({ Status: 3, Authority: [{ name: "example.test.", type: 6 }] })
    expect(await resolve("name=unknown-site.example")).toMatchObject({ Status: 3, Authority: [{ name: ".", type: 6 }] })
    expect((await resolve("type=A")).status).toBe(400)
    expect((await resolve("name=example.test&type=BOGUS")).status).toBe(400)
    expect((await resolve("name=bad..name")).status).toBe(400)
    const add = (body: object) => raw(server.origin, "POST", "/__control/records", { "content-type": "application/json", "x-vibestack-namespace": "dns" }, JSON.stringify(body))
    expect((await add({ name: "new.example.test", type: "A", data: "192.0.2.123", ttl: 30 })).status).toBe(200)
    expect((await add({ name: "outside.example", type: "A", data: "192.0.2.1" })).status).toBe(400)
    expect((await add({ name: "x.example.test", type: "A", data: "nope" })).status).toBe(400)
    expect((await resolve("name=new.example.test")).Answer).toEqual([{ name: "new.example.test.", type: 1, TTL: 30, data: "192.0.2.123" }])
    expect((await resolve("name=new.example.test", "other")).Status).toBe(3)
    expect((await snapshot(server.origin, "dns")).queries.length).toBeGreaterThan(10)
    await raw(server.origin, "POST", "/__control/reset", { "x-vibestack-namespace": "dns" }, "{}")
    expect((await resolve("name=new.example.test")).Status).toBe(3)
  } finally { await server.stop() }
})
