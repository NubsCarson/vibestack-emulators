import { constants, createCipheriv, createDecipheriv, createHash, generateKeyPairSync, privateDecrypt, privateEncrypt, publicDecrypt, publicEncrypt, randomBytes, randomUUID, sign, verify, type KeyObject } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asNumber, asRecord, asString, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { awsSecret } from "../data/markers.ts";
import { isLoopbackHost, safeEqual, sha256, verifySigV4 } from "./infra.ts";

type Key = {
  id: string; created: number; description: string; spec: string; usage: string; enabled: boolean;
  secret?: Buffer; privateKey?: KeyObject; publicKey?: KeyObject; tags: unknown[];
};

export interface KmsEmulatorState {
  keys: Map<string, Key>;
  operations: { operation: string; keyId?: string }[];
}

export const KMS_ACCOUNT_ID = "111122223333";
const RSA_SIGN = ["RSASSA_PSS_SHA_256", "RSASSA_PSS_SHA_384", "RSASSA_PSS_SHA_512", "RSASSA_PKCS1_V1_5_SHA_256", "RSASSA_PKCS1_V1_5_SHA_384", "RSASSA_PKCS1_V1_5_SHA_512"];
const SPECS: Readonly<Record<string, { usages: string[]; curve?: string; bits?: number; signing?: string[]; encryption?: string[] }>> = {
  SYMMETRIC_DEFAULT: { usages: ["ENCRYPT_DECRYPT"], encryption: ["SYMMETRIC_DEFAULT"] },
  RSA_2048: { usages: ["ENCRYPT_DECRYPT", "SIGN_VERIFY"], bits: 2048 },
  RSA_3072: { usages: ["ENCRYPT_DECRYPT", "SIGN_VERIFY"], bits: 3072 },
  RSA_4096: { usages: ["ENCRYPT_DECRYPT", "SIGN_VERIFY"], bits: 4096 },
  ECC_NIST_P256: { usages: ["SIGN_VERIFY"], curve: "P-256", signing: ["ECDSA_SHA_256"] },
  ECC_NIST_P384: { usages: ["SIGN_VERIFY"], curve: "P-384", signing: ["ECDSA_SHA_384"] },
  ECC_NIST_P521: { usages: ["SIGN_VERIFY"], curve: "P-521", signing: ["ECDSA_SHA_512"] },
  ECC_SECG_P256K1: { usages: ["SIGN_VERIFY"], curve: "secp256k1", signing: ["ECDSA_SHA_256"] },
};
const DIGEST_INFO: Readonly<Record<string, string>> = {
  sha256: "3031300d060960864801650304020105000420", sha384: "3041300d060960864801650304020205000430", sha512: "3051300d060960864801650304020305000440",
};

type Curve = { p: bigint; a: bigint; n: bigint; g: Point };
type Point = readonly [bigint, bigint, bigint] | undefined;
type Plan = { hash: string; message: Buffer; pss: { padding?: number } };
const CURVES: Readonly<Record<string, Curve>> = {
  "P-256": {
    p: 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn, a: -3n, n: 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n,
    g: [0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n, 1n],
  },
  "P-384": {
    p: 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffffn, a: -3n,
    n: 0xffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973n,
    g: [0xaa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7n, 0x3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5fn, 1n],
  },
  "P-521": {
    p: (1n << 521n) - 1n, a: -3n,
    n: 0x01fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffa51868783bf2f966b7fcc0148f709a5d03bb5c9b8899c47aebb6fb71e91386409n,
    g: [0x00c6858e06b70404e9cd9e3ecb662395b4429c648139053fb521f828af606b4d3dbaa14b5e77efe75928fe1dc127a2ffa8de3348b3c1856a429bf97e7e31c2e5bd66n, 0x011839296a789a3bc0045c8a5fb42c7d1bd998f54449579b446817afbd17273e662c97ee72995ef42640c550b9013fad0761353c7086a272c24088be94769fd16650n, 1n],
  },
  secp256k1: {
    p: 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn, a: 0n, n: 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n,
    g: [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n, 1n],
  },
};
const mod = (x: bigint, m: bigint) => ((x % m) + m) % m;
const big = (bytes: Buffer) => BigInt("0x" + (bytes.toString("hex") || "0"));
const jwkInt = (value: unknown) => big(Buffer.from(String(value), "base64url"));
const inverse = (x: bigint, m: bigint) => {
  let [result, base, exponent] = [1n, mod(x, m), m - 2n];
  for (; exponent > 0n; exponent >>= 1n, base = (base * base) % m) if (exponent & 1n) result = (result * base) % m;
  return result;
};
const double = ({ p, a }: Curve, point: Point): Point => {
  if (!point || point[1] === 0n) return undefined;
  const [x, y, z] = point;
  const yy = (y * y) % p, s = (4n * x * yy) % p, zz = (z * z) % p, m = mod(3n * x * x + a * zz * zz, p), x3 = mod(m * m - 2n * s, p);
  return [x3, mod(m * (s - x3) - 8n * yy * yy, p), (2n * y * z) % p];
};
const add = (curve: Curve, left: Point, right: Point): Point => {
  if (!left || !right) return left ?? right;
  const { p } = curve;
  const z1 = (left[2] * left[2]) % p, z2 = (right[2] * right[2]) % p;
  const u1 = (left[0] * z2) % p, u2 = (right[0] * z1) % p, s1 = (left[1] * z2 * right[2]) % p, s2 = (right[1] * z1 * left[2]) % p;
  if (u1 === u2) return s1 === s2 ? double(curve, left) : undefined;
  const h = mod(u2 - u1, p), r = mod(s2 - s1, p), hh = (h * h) % p, hhh = (h * hh) % p, v = (u1 * hh) % p, x3 = mod(r * r - hhh - 2n * v, p);
  return [x3, mod(r * (v - x3) - s1 * hhh, p), (h * left[2] * right[2]) % p];
};
const multiply = (curve: Curve, scalar: bigint, point: Point) =>
  [...scalar.toString(2)].reduce<Point>((acc, bit) => (bit === "1" ? add(curve, double(curve, acc), point) : double(curve, acc)), undefined);
const affineX = ({ p }: Curve, point: Point) => (point ? (point[0] * inverse((point[2] * point[2]) % p, p)) % p : undefined);
const digestInt = ({ n }: Curve, digest: Buffer) => big(digest) >> BigInt(Math.max(0, digest.length * 8 - n.toString(2).length));
const derInt = (value: bigint) => {
  const bytes = Buffer.from(value.toString(16).padStart(Math.ceil(value.toString(16).length / 2) * 2, "0"), "hex");
  return (bytes[0] ?? 0) & 0x80 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes;
};
const tlv = (tag: number, body: Buffer) => Buffer.concat([Buffer.from(body.length < 128 ? [tag, body.length] : [tag, 0x81, body.length]), body]);
const derIntegers = (signature: Buffer) => {
  let at = signature[1] === 0x81 ? 3 : 2;
  const values: bigint[] = [];
  while (signature[0] === 0x30 && values.length < 2 && signature[at] === 2) {
    const length = signature[at + 1] ?? 0;
    values.push(big(signature.subarray(at + 2, at + 2 + length)));
    at += 2 + length;
  }
  return values.length === 2 && at === signature.length ? values : [];
};
const mgf1 = (seed: Buffer, length: number, hash: string) =>
  Buffer.concat(Array.from({ length: Math.ceil(length / createHash(hash).digest().length) }, (_, i) => createHash(hash).update(seed).update(Buffer.from([i >>> 24, (i >>> 16) & 255, (i >>> 8) & 255, i & 255])).digest())).subarray(0, length);
const pssEncode = (digest: Buffer, hash: string, bits: number, salt: Buffer) => {
  const length = Math.ceil(bits / 8);
  const h = createHash(hash).update(Buffer.alloc(8)).update(digest).update(salt).digest();
  const mask = mgf1(h, length - h.length - 1, hash);
  const db = Buffer.concat([Buffer.alloc(length - salt.length - h.length - 2), Buffer.from([1]), salt]).map((byte, i) => byte ^ (mask[i] ?? 0));
  db[0] = (db[0] ?? 0) & (0xff >> (8 * length - (bits - 1)));
  return Buffer.concat([db, h, Buffer.from([0xbc])]);
};

function signDigest(key: Key, { hash, message, pss }: Plan): Buffer {
  const privateKey = key.privateKey as KeyObject;
  const curve = CURVES[SPECS[key.spec]?.curve ?? ""];
  if (curve) {
    const k = mod(big(randomBytes(Math.ceil(curve.n.toString(16).length / 2) + 8)), curve.n - 1n) + 1n;
    const r = mod(affineX(curve, multiply(curve, k, curve.g)) ?? 0n, curve.n);
    const s = mod(inverse(k, curve.n) * (digestInt(curve, message) + r * jwkInt(privateKey.export({ format: "jwk" }).d)), curve.n);
    return tlv(0x30, Buffer.concat([tlv(2, derInt(r)), tlv(2, derInt(s))]));
  }
  if (!pss.padding) return privateEncrypt({ key: privateKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.concat([Buffer.from(DIGEST_INFO[hash] ?? "", "hex"), message]));
  const bits = privateKey.asymmetricKeyDetails?.modulusLength ?? 0;
  return privateEncrypt({ key: privateKey, padding: constants.RSA_NO_PADDING }, pssEncode(message, hash, bits, randomBytes(message.length)));
}

function verifyDigest(key: Key, { hash, message, pss }: Plan, signature: Buffer): boolean {
  const publicKey = key.publicKey as KeyObject;
  const curve = CURVES[SPECS[key.spec]?.curve ?? ""];
  if (curve) {
    const [r = 0n, s = 0n] = derIntegers(signature);
    if (r < 1n || s < 1n || r >= curve.n || s >= curve.n) return false;
    const { x, y } = publicKey.export({ format: "jwk" });
    const w = inverse(s, curve.n);
    const point = add(curve, multiply(curve, mod(digestInt(curve, message) * w, curve.n), curve.g), multiply(curve, mod(r * w, curve.n), [jwkInt(x), jwkInt(y), 1n]));
    const rx = affineX(curve, point);
    return rx !== undefined && mod(rx, curve.n) === r;
  }
  if (!pss.padding) return safeEqual(publicDecrypt({ key: publicKey, padding: constants.RSA_PKCS1_PADDING }, signature), Buffer.concat([Buffer.from(DIGEST_INFO[hash] ?? "", "hex"), message]));
  const bits = publicKey.asymmetricKeyDetails?.modulusLength ?? 0;
  const em = publicDecrypt({ key: publicKey, padding: constants.RSA_NO_PADDING }, signature).subarray(-Math.ceil(bits / 8));
  const h = em.subarray(-message.length - 1, -1);
  const mask = mgf1(h, em.length - message.length - 1, hash);
  const salt = Buffer.from(em.subarray(0, -message.length - 1).map((byte, i) => byte ^ (mask[i] ?? 0))).subarray(-message.length);
  return safeEqual(pssEncode(message, hash, bits, salt), em);
}

class KmsError extends Error {
  readonly type: string;
  constructor(type: string, message: string) {
    super(message);
    this.type = type;
  }
}

const algorithms = (key: Key) => {
  const spec = SPECS[key.spec];
  if (key.usage === "SIGN_VERIFY") return { SigningAlgorithms: spec?.signing ?? RSA_SIGN };
  return { EncryptionAlgorithms: spec?.encryption ?? ["RSAES_OAEP_SHA_1", "RSAES_OAEP_SHA_256"] };
};

function blob(value: unknown, field: string, max = 4096): Buffer {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new KmsError("SerializationException", `${field} must be a base64 encoded blob`);
  const bytes = Buffer.from(value, "base64");
  if (bytes.length < 1 || bytes.length > max) {
    throw new KmsError("ValidationException", `1 validation error detected: Value at '${field[0]?.toLowerCase() + field.slice(1)}' failed to satisfy constraint: Member must have length between 1 and ${String(max)}`);
  }
  return bytes;
}

const context = (value: unknown) => {
  const record = asRecord(value) ?? {};
  return Buffer.from(JSON.stringify(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1))));
};

export async function createKmsEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<KmsEmulatorState>> {
  return createFixtureServer<KmsEmulatorState>({
    options,
    createInitial: () => ({ keys: new Map(), operations: [] }),
    serializeState: (state) => ({
      keys: [...state.keys.values()].map((k) => ({ KeyId: k.id, KeySpec: k.spec, KeyUsage: k.usage, Enabled: k.enabled, Description: k.description })),
      operations: state.operations,
    }),
    onRequest: (req, res, ctx) => {
      const requestId = randomUUID();
      const fail = (r: ServerResponse, type: string, message: string, status = 400) =>
        sendJson(r, status, { __type: type, message }, { "x-amzn-requestid": requestId, "x-amzn-errortype": type, "content-type": "application/x-amz-json-1.1" });
      if (!isLoopbackHost(req, res)) return fail(res, "AccessDeniedException", "Local requests only");
      const grant = verifySigV4(req, "kms", awsSecret, sha256(req.rawBytes));
      if (typeof grant === "string") {
        return grant === "missing" ? fail(res, "MissingAuthenticationTokenException", "Missing Authentication Token")
          : grant === "malformed" ? fail(res, "IncompleteSignatureException", "Authorization header requires 'Credential', 'Signature' and 'SignedHeaders' parameters and an X-Amz-Date header.")
          : grant === "unknownKey" ? fail(res, "UnrecognizedClientException", "The security token included in the request is invalid.")
          : grant === "skew" || grant === "expired" ? fail(res, "InvalidSignatureException", "Signature expired: the request time is more than 5 minutes from the current time.")
          : fail(res, "InvalidSignatureException", "The request signature we calculated does not match the signature you provided. Check your AWS Secret Access Key and signing method. Consult the service documentation for details.");
      }
      const target = /^TrentService\.(\w+)$/.exec(req.headers["x-amz-target"] ?? "")?.[1];
      if (req.method !== "POST" || req.pathname !== "/" || !target) return fail(res, "UnknownOperationException", "");
      const body = asRecord(req.body);
      if (!body) return fail(res, "SerializationException", "Start of structure or map found where not expected.");
      const state = ctx.getState();
      const arnOf = (id: string) => `arn:aws:kms:${grant.region}:${KMS_ACCOUNT_ID}:key/${id}`;
      const find = (raw: unknown, required = true): Key | undefined => {
        const ref = asString(raw);
        if (!ref) {
          if (!required) return undefined;
          throw new KmsError("ValidationException", "1 validation error detected: Value null at 'keyId' failed to satisfy constraint: Member must not be null");
        }
        if (ref.startsWith("alias/") || ref.includes(":alias/")) throw new KmsError("NotFoundException", `Alias ${ref.startsWith("alias/") ? `arn:aws:kms:${grant.region}:${KMS_ACCOUNT_ID}:${ref}` : ref} is not found.`);
        const id = /^arn:aws:kms:[\w-]+:\d{12}:key\/([\w-]+)$/.exec(ref)?.[1] ?? ref;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) throw new KmsError("NotFoundException", `Invalid keyId '${ref}'`);
        const key = state.keys.get(id);
        if (!key) throw new KmsError("NotFoundException", `Key '${arnOf(id)}' does not exist`);
        return key;
      };
      const usable = (key: Key, usage: string) => {
        if (!key.enabled) throw new KmsError("DisabledException", `${arnOf(key.id)} is disabled.`);
        if (key.usage !== usage) throw new KmsError("InvalidKeyUsageException", `You cannot perform this operation on a ${key.usage} key. KeyUsage: ${key.usage}`);
        return key;
      };
      const metadata = (key: Key) => ({
        AWSAccountId: KMS_ACCOUNT_ID, KeyId: key.id, Arn: arnOf(key.id), CreationDate: key.created, Enabled: key.enabled, Description: key.description,
        KeyUsage: key.usage, KeyState: key.enabled ? "Enabled" : "Disabled", Origin: "AWS_KMS", KeyManager: "CUSTOMER",
        CustomerMasterKeySpec: key.spec, KeySpec: key.spec, ...algorithms(key), MultiRegion: false,
      });
      const symmetric = (key: Key, plaintext: Buffer) => {
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", key.secret ?? Buffer.alloc(32), iv).setAAD(context(body.EncryptionContext));
        const sealed = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        return Buffer.concat([Buffer.from([1]), Buffer.from(key.id), iv, cipher.getAuthTag(), sealed]).toString("base64");
      };
      const oaep = (algorithm: unknown, key: Key) => {
        const hash = algorithm === "RSAES_OAEP_SHA_1" ? "sha1" : algorithm === "RSAES_OAEP_SHA_256" ? "sha256" : undefined;
        if (!hash) throw new KmsError("InvalidKeyUsageException", `Supported EncryptionAlgorithms for this key are ${algorithms(key).EncryptionAlgorithms?.join(", ") ?? ""}`);
        return { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: hash };
      };
      const signing = (key: Key, algorithm: unknown) => {
        const list = algorithms(key).SigningAlgorithms ?? [];
        if (typeof algorithm !== "string" || !list.includes(algorithm)) {
          throw new KmsError("InvalidKeyUsageException", `Supported SigningAlgorithms for this key are ${list.join(", ")}`);
        }
        const hash = "sha" + (algorithm.slice(-3));
        const message = blob(body.Message, "Message");
        const digest = (body.MessageType ?? "RAW") === "DIGEST";
        if (!["RAW", "DIGEST"].includes(String(body.MessageType ?? "RAW"))) throw new KmsError("ValidationException", "MessageType must be RAW or DIGEST");
        if (digest && message.length !== createHash(hash).digest().length) throw new KmsError("ValidationException", `Digest is invalid length for algorithm ${algorithm}.`);
        const pss = algorithm.startsWith("RSASSA_PSS") ? { padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST } : {};
        return { hash, message, digest, pss, algorithm };
      };
      try {
        state.operations.push({ operation: target, keyId: asString(body.KeyId) });
        const ok = (data: Record<string, unknown>) => sendJson(res, 200, data, { "x-amzn-requestid": requestId, "content-type": "application/x-amz-json-1.1" });
        switch (target) {
          case "CreateKey": {
            const spec = asString(body.KeySpec) ?? asString(body.CustomerMasterKeySpec) ?? "SYMMETRIC_DEFAULT";
            const usage = asString(body.KeyUsage) ?? "ENCRYPT_DECRYPT";
            const shape = SPECS[spec];
            if (!shape) throw new KmsError("ValidationException", `1 validation error detected: Value '${spec}' at 'keySpec' failed to satisfy constraint: Member must satisfy enum value set: [${Object.keys(SPECS).join(", ")}]`);
            if (!shape.usages.includes(usage)) throw new KmsError("ValidationException", `KeyUsage ${usage} is not compatible with KeySpec ${spec}`);
            const description = asString(body.Description) ?? "";
            if (description.length > 8192) throw new KmsError("ValidationException", "Description must be at most 8192 characters");
            const pair = shape.bits ? generateKeyPairSync("rsa", { modulusLength: shape.bits }) : shape.curve ? generateKeyPairSync("ec", { namedCurve: shape.curve }) : undefined;
            const key: Key = {
              id: randomUUID(), created: Date.now() / 1000, description, spec, usage, enabled: true, tags: Array.isArray(body.Tags) ? body.Tags : [],
              ...(pair ? { privateKey: pair.privateKey, publicKey: pair.publicKey } : { secret: randomBytes(32) }),
            };
            state.keys.set(key.id, key);
            return ok({ KeyMetadata: metadata(key) });
          }
          case "DescribeKey":
            return ok({ KeyMetadata: metadata(find(body.KeyId) as Key) });
          case "ListKeys": {
            const limit = body.Limit === undefined ? 100 : asNumber(body.Limit);
            if (limit === undefined || !Number.isInteger(limit) || limit < 1 || limit > 1000) throw new KmsError("ValidationException", "Limit must be between 1 and 1000");
            const ids = [...state.keys.keys()];
            const start = body.Marker === undefined ? 0 : ids.indexOf(Buffer.from(String(body.Marker), "base64url").toString()) + 1;
            if (start === 0 && body.Marker !== undefined) throw new KmsError("InvalidMarkerException", "Marker is invalid");
            const window = ids.slice(start, start + limit);
            const more = start + limit < ids.length;
            return ok({ Keys: window.map((id) => ({ KeyId: id, KeyArn: arnOf(id) })), Truncated: more, ...(more ? { NextMarker: Buffer.from(window.at(-1) ?? "").toString("base64url") } : {}) });
          }
          case "EnableKey":
          case "DisableKey": {
            const key = find(body.KeyId) as Key;
            key.enabled = target === "EnableKey";
            return ok({});
          }
          case "GetPublicKey": {
            const key = find(body.KeyId) as Key;
            if (!key.publicKey) throw new KmsError("UnsupportedOperationException", `${arnOf(key.id)} key usage is ENCRYPT_DECRYPT which is not valid for GetPublicKey.`);
            return ok({ KeyId: arnOf(key.id), PublicKey: key.publicKey.export({ type: "spki", format: "der" }).toString("base64"), CustomerMasterKeySpec: key.spec, KeySpec: key.spec, KeyUsage: key.usage, ...algorithms(key) });
          }
          case "Encrypt": {
            const key = usable(find(body.KeyId) as Key, "ENCRYPT_DECRYPT");
            const plaintext = blob(body.Plaintext, "Plaintext");
            if (key.secret) {
              if ((body.EncryptionAlgorithm ?? "SYMMETRIC_DEFAULT") !== "SYMMETRIC_DEFAULT") throw new KmsError("InvalidKeyUsageException", "Supported EncryptionAlgorithms for this key are SYMMETRIC_DEFAULT");
              return ok({ CiphertextBlob: symmetric(key, plaintext), KeyId: arnOf(key.id), EncryptionAlgorithm: "SYMMETRIC_DEFAULT" });
            }
            const padding = oaep(body.EncryptionAlgorithm, key);
            try {
              return ok({ CiphertextBlob: publicEncrypt({ key: key.publicKey as KeyObject, ...padding }, plaintext).toString("base64"), KeyId: arnOf(key.id), EncryptionAlgorithm: body.EncryptionAlgorithm });
            } catch {
              throw new KmsError("ValidationException", "Plaintext is too long for this key and encryption algorithm.");
            }
          }
          case "Decrypt": {
            const ciphertext = blob(body.CiphertextBlob, "CiphertextBlob", 6144);
            const named = find(body.KeyId, false);
            if (named?.privateKey) {
              const key = usable(named, "ENCRYPT_DECRYPT");
              const padding = oaep(body.EncryptionAlgorithm, key);
              try {
                return ok({ KeyId: arnOf(key.id), Plaintext: privateDecrypt({ key: key.privateKey as KeyObject, ...padding }, ciphertext).toString("base64"), EncryptionAlgorithm: body.EncryptionAlgorithm });
              } catch {
                throw new KmsError("InvalidCiphertextException", "");
              }
            }
            const id = ciphertext.subarray(1, 37).toString("latin1");
            const key = ciphertext[0] === 1 && ciphertext.length > 65 ? state.keys.get(id) : undefined;
            if (!key) throw new KmsError("InvalidCiphertextException", "");
            if (named && named.id !== key.id) throw new KmsError("IncorrectKeyException", "The key ID in the request does not identify a CMK that can perform this operation.");
            usable(key, "ENCRYPT_DECRYPT");
            try {
              const decipher = createDecipheriv("aes-256-gcm", key.secret ?? Buffer.alloc(32), ciphertext.subarray(37, 49)).setAAD(context(body.EncryptionContext));
              decipher.setAuthTag(ciphertext.subarray(49, 65));
              const plaintext = Buffer.concat([decipher.update(ciphertext.subarray(65)), decipher.final()]);
              return ok({ KeyId: arnOf(key.id), Plaintext: plaintext.toString("base64"), EncryptionAlgorithm: "SYMMETRIC_DEFAULT" });
            } catch {
              throw new KmsError("InvalidCiphertextException", "");
            }
          }
          case "GenerateDataKey":
          case "GenerateDataKeyWithoutPlaintext": {
            const key = usable(find(body.KeyId) as Key, "ENCRYPT_DECRYPT");
            if (!key.secret) throw new KmsError("InvalidKeyUsageException", `${arnOf(key.id)} key usage is not valid for ${target}. Use a symmetric encryption KMS key.`);
            const spec = asString(body.KeySpec);
            const count = asNumber(body.NumberOfBytes);
            if ((spec === undefined) === (count === undefined)) throw new KmsError("ValidationException", "Please specify either number of bytes or key spec.");
            const size = spec === "AES_256" ? 32 : spec === "AES_128" ? 16 : count;
            if (size === undefined || !Number.isInteger(size) || size < 1 || size > 1024) throw new KmsError("ValidationException", "KeySpec must be AES_256 or AES_128, or NumberOfBytes between 1 and 1024");
            const plaintext = randomBytes(size);
            return ok({ CiphertextBlob: symmetric(key, plaintext), KeyId: arnOf(key.id), ...(target === "GenerateDataKey" ? { Plaintext: plaintext.toString("base64") } : {}) });
          }
          case "Sign": {
            const key = usable(find(body.KeyId) as Key, "SIGN_VERIFY");
            const plan = signing(key, body.SigningAlgorithm);
            const signature = plan.digest ? signDigest(key, plan) : sign(plan.hash, plan.message, { key: key.privateKey as KeyObject, ...plan.pss });
            return ok({ KeyId: arnOf(key.id), Signature: signature.toString("base64"), SigningAlgorithm: plan.algorithm });
          }
          case "Verify": {
            const key = usable(find(body.KeyId) as Key, "SIGN_VERIFY");
            const plan = signing(key, body.SigningAlgorithm);
            const signature = blob(body.Signature, "Signature", 6144);
            let valid: boolean;
            try {
              valid = plan.digest ? verifyDigest(key, plan, signature) : verify(plan.hash, plan.message, { key: key.publicKey as KeyObject, ...plan.pss }, signature);
            } catch {
              valid = false;
            }
            if (!valid) throw new KmsError("KMSInvalidSignatureException", "");
            return ok({ KeyId: arnOf(key.id), SignatureValid: true, SigningAlgorithm: plan.algorithm });
          }
          default:
            state.operations.pop();
            return fail(res, "UnknownOperationException", "");
        }
      } catch (cause) {
        if (cause instanceof KmsError) return fail(res, cause.type, cause.message);
        throw cause;
      }
    },
  });
}
