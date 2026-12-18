export type City = "sf" | "nyc" | "la" | "chicago" | "miami";
export const APP_IDS = ["ntwrk", "love", "career", "friendship"] as const;
export type AppId = (typeof APP_IDS)[number];
export const isAppId = (v: unknown): v is AppId => typeof v === "string" && (APP_IDS as readonly string[]).includes(v);

/** Stable names for public sites, Eliza, signed records and reproducible simulation seeds. */
const PUBLIC_APP_IDS = {
  ntwrk: "ntwrk",
  love: "slop",
  career: "peon",
  friendship: "friends",
} as const satisfies Record<AppId, string>;
export type PublicAppId = (typeof PUBLIC_APP_IDS)[AppId];
export function publicAppId<A extends AppId>(app: A): (typeof PUBLIC_APP_IDS)[A] {
  return PUBLIC_APP_IDS[app];
}

/** Accept an existing public identifier only at an input boundary. */
export function toAppId(value: unknown): AppId | undefined {
  return isAppId(value) ? value : APP_IDS.find(app => publicAppId(app) === value);
}

export const ADULT_AGE = 18;
export const MAX_AGE = 120;

export const canJoin = (age: unknown): boolean =>
  typeof age === "number" && age >= 13 && age <= MAX_AGE;
export const canBeMatched = (age: unknown): boolean =>
  typeof age === "number" && age >= ADULT_AGE && age <= MAX_AGE;
export const isMinor = (age: unknown): boolean => !canBeMatched(age);

export function birthKeyOfParts(year: number, month: number, day: number): number | undefined {
  if (![year, month, day].every(Number.isSafeInteger) || year < 0 || year > 9999) return undefined;
  // Date.UTC maps years 0-99 onto 1900-1999, so set the year explicitly:
  // the guard above admits 0-9999 and every admitted year must round-trip.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  const real = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? year * 10000 + month * 100 + day : undefined;
}

export interface Clock { now(): number }
const finite = (v: number, what: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`SimClock ${what} must be a finite number, got ${v}`);
  return v;
};
export class SimClock implements Clock {
  private t: number;
  constructor(t: number = Date.UTC(2026, 9, 5, 16)) { this.t = finite(t, "start time"); }
  now() { return this.t; }
  advance(ms: number) { finite(ms, "advance"); if (ms < 0) throw new Error("time cannot go backwards"); this.t += ms; }
  set(t: number) { finite(t, "time"); if (t < this.t) throw new Error("time cannot go backwards"); this.t = t; }
}
export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/** 32-bit FNV-1a hash of any number of string/number parts. */
export function hash32(...parts: (string | number)[]): number {
  let h = 0x811c9dc5;
  for (const part of parts) {
    const s = String(part);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0x7c; // separator so ("ab","c") != ("a","bc")
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export class Rng {
  private s: number;
  constructor(seed: number | string) {
    this.s = (typeof seed === "number" ? seed : hash32(seed)) >>> 0 || 0x9e3779b9;
  }
  /** Derive an independent stream for a named purpose (does not advance this one). */
  fork(...label: (string | number)[]): Rng {
    return new Rng(hash32(this.s, ...label));
  }
  /** mulberry32: uniform in [0, 1). */
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  bool(p = 0.5): boolean { return this.next() < p; }
  int(min: number, maxInclusive: number): number {
    return min + Math.floor(this.next() * (maxInclusive - min + 1));
  }
  range(min: number, max: number): number { return min + this.next() * (max - min); }
  pick<T>(arr: readonly T[]): T {
    if (!arr.length) throw new Error("pick from empty array");
    return arr[Math.floor(this.next() * arr.length)]!;
  }
  /** Pick k distinct items (order randomized). */
  sample<T>(arr: readonly T[], k: number): T[] {
    return this.shuffle(arr).slice(0, Math.max(0, Math.min(k, arr.length)));
  }
  shuffle<T>(arr: readonly T[]): T[] {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  }
  weighted<T>(items: readonly (readonly [T, number])[]): T {
    const total = items.reduce((s, [, w]) => s + w, 0);
    let r = this.next() * total;
    for (const [item, w] of items) { if ((r -= w) < 0) return item; }
    return items[items.length - 1]![0];
  }
  /** Standard normal via Box-Muller. */
  normal(mean = 0, sd = 1): number {
    const u = Math.max(this.next(), 1e-12), v = this.next();
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  /** Log-normal parameterised by its median and log-space sigma. */
  logNormal(median: number, sigma: number): number {
    return median * Math.exp(this.normal(0, sigma));
  }
}
