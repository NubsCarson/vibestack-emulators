import { canBeMatched, canJoin, isMinor } from "../primitives.ts";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type AgeAssuranceMethod =
  | "on_device_facial_estimation"
  | "carrier_telco_age"
  | "school_domain_guardian"
  | "yoti_kid_zero_storage";

export type VerifiedAgeBand = "under_13" | "minor_13_17" | "adult_18_plus";

export interface SignedAgeAssuranceToken {
  readonly tokenId: string;
  readonly provider: string;
  readonly method: AgeAssuranceMethod;
  readonly subjectHash: string;
  readonly ageBand: VerifiedAgeBand;
  readonly assuranceLevel: "high" | "medium";
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
  readonly nonce: string;
  /** Optional exact birth date stored ONLY in the isolated platform age authority (never public). */
  readonly birthDateExact?: string;
  readonly signature: string;
}

/**
 * Keys that represent raw government ID scans or biometric templates prohibited under
 * IL BIPA, TX CUBI, NY SAFE for Kids, NYCDPA, and COPPA zero-retention rules.
 */
const PROHIBITED_BIOMETRIC_OR_ID_KEYS = new Set([
  "idimage",
  "id_image",
  "idscan",
  "id_scan",
  "govid",
  "gov_id",
  "govidbytes",
  "documentscan",
  "document_scan",
  "documentimage",
  "document_image",
  "selfie",
  "selfiebase64",
  "selfie_base64",
  "selfiebytes",
  "biometrictemplate",
  "biometric_template",
  "facevector",
  "face_vector",
  "faceembedding",
  "face_embedding",
  "rawphoto",
  "raw_photo",
  "passportimage",
  "driverslicenseimage",
]);

export class BiometricRetentionProhibitedError extends Error {
  readonly code = "BIOMETRIC_OR_RAW_ID_PROHIBITED" as const;
  constructor(field: string) {
    super(`Raw government ID images and biometric templates are prohibited (rejected field: ${field}).`);
    this.name = "BiometricRetentionProhibitedError";
  }
}

/**
 * Recursively asserts that a payload carries ZERO raw government ID scans, selfies, or
 * biometric templates. Throws `BiometricRetentionProhibitedError` on any violation.
 */
export function assertZeroBiometricRetention(payload: unknown): void {
  const seen = new WeakSet<object>();
  const stack: Array<{ value: unknown; key: string }> = [{ value: payload, key: "(root)" }];
  while (stack.length > 0) {
    const { value, key } = stack.pop()!;
    if (typeof value === "string") {
      if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(value)) {
        throw new BiometricRetentionProhibitedError(key);
      }
      continue;
    }
    if (value === null || value === undefined || typeof value !== "object") continue;
    if (seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) stack.push({ value: item, key });
      continue;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const norm = k.trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
      const squashed = norm.replace(/_/g, "");
      if (PROHIBITED_BIOMETRIC_OR_ID_KEYS.has(norm) || PROHIBITED_BIOMETRIC_OR_ID_KEYS.has(squashed)) {
        throw new BiometricRetentionProhibitedError(k);
      }
      stack.push({ value: v, key: k });
    }
  }
}

export function hashSubjectId(subjectId: string): string {
  return createHash("sha256").update(`age-subject-v1:${subjectId.trim()}`).digest("hex");
}

export function signAgeAssuranceToken(
  unsigned: Omit<SignedAgeAssuranceToken, "signature">,
  secret: string,
): SignedAgeAssuranceToken {
  const signature = createHmac("sha256", secret)
    .update(
      JSON.stringify([
        "age-assurance-v1",
        unsigned.tokenId,
        unsigned.provider,
        unsigned.method,
        unsigned.subjectHash,
        unsigned.ageBand,
        unsigned.assuranceLevel,
        unsigned.issuedAtMs,
        unsigned.expiresAtMs,
        unsigned.nonce,
        unsigned.birthDateExact ?? null,
      ]),
    )
    .digest("hex");
  return { ...unsigned, signature };
}

export function verifyAgeAssuranceSignature(
  token: SignedAgeAssuranceToken,
  secret: string,
): boolean {
  const { signature, ...unsigned } = token;
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = signAgeAssuranceToken(unsigned, secret).signature;
  const a = Buffer.from(signature, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function ageBandFromBirthDate(birthDate: string, asOfMs: number): VerifiedAgeBand | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate.trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const parsed = new Date(Date.UTC(y, mo - 1, d));
  if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() !== mo - 1 || parsed.getUTCDate() !== d) return null;
  const now = new Date(asOfMs);
  let age = now.getUTCFullYear() - y;
  const curMo = now.getUTCMonth() + 1;
  const curD = now.getUTCDate();
  if (curMo < mo || (curMo === mo && curD < d)) age -= 1;
  if (age < 0 || age > 120) return null;
  if (!canJoin(age)) return "under_13";
  if (isMinor(age)) return "minor_13_17";
  return canBeMatched(age) ? "adult_18_plus" : "minor_13_17";
}
