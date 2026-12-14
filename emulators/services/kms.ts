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
        if (digest && !algorithm.startsWith("RSASSA_PKCS1")) throw new KmsError("UnsupportedOperationException", "This emulator signs DIGEST messages with RSASSA_PKCS1_V1_5 algorithms only.");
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
            const privateKey = key.privateKey as KeyObject;
            const signature = plan.digest
              ? privateEncrypt({ key: privateKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.concat([Buffer.from(DIGEST_INFO[plan.hash] ?? "", "hex"), plan.message]))
              : sign(plan.hash, plan.message, { key: privateKey, ...plan.pss });
            return ok({ KeyId: arnOf(key.id), Signature: signature.toString("base64"), SigningAlgorithm: plan.algorithm });
          }
          case "Verify": {
            const key = usable(find(body.KeyId) as Key, "SIGN_VERIFY");
            const plan = signing(key, body.SigningAlgorithm);
            const signature = blob(body.Signature, "Signature", 6144);
            const publicKey = key.publicKey as KeyObject;
            let valid: boolean;
            try {
              valid = plan.digest
                ? safeEqual(publicDecrypt({ key: publicKey, padding: constants.RSA_PKCS1_PADDING }, signature), Buffer.concat([Buffer.from(DIGEST_INFO[plan.hash] ?? "", "hex"), plan.message]))
                : verify(plan.hash, plan.message, { key: publicKey, ...plan.pss }, signature);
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
