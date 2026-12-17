import { MINUTE, type City } from "../primitives.ts";

const cityZones: Record<City, string> = {
  sf: "America/Los_Angeles",
  nyc: "America/New_York",
  la: "America/Los_Angeles",
  chicago: "America/Chicago",
  miami: "America/New_York",
};

export function timeZoneOf(city: string): string {
  const key = city.trim().toLowerCase();
  return Object.hasOwn(cityZones, key) ? cityZones[key as City] : "America/New_York";
}

/** Local date and time parts. `weekday`: Monday = 0 ... Sunday = 6. */
export interface LocalParts { year: number; month: number; day: number; hour: number; minute: number; weekday: number }
const WEEKDAY_INDEX: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};
const fmtCache = new Map<string, Intl.DateTimeFormat>();
const QUARTER_HOUR = 15 * MINUTE;
const OFFSET_CACHE_LIMIT = 4096;
const offsetCache = new Map<string, Map<number, number>>();

function formatLocalParts(ts: number, tz: string): LocalParts {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short" });
    fmtCache.set(tz, f);
  }
  const parts = f.formatToParts(ts);
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let weekday = -1;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    switch (part.type) {
      case "year": year = +part.value; break;
      case "month": month = +part.value; break;
      case "day": day = +part.value; break;
      case "hour": hour = +part.value % 24; break;
      case "minute": minute = +part.value; break;
      case "weekday": weekday = WEEKDAY_INDEX[part.value] ?? -1; break;
    }
  }
  return { year, month, day, hour, minute, weekday };
}

export function localParts(ts: number, tz: string): LocalParts {
  if (!Number.isFinite(ts) || ts < 0) return formatLocalParts(ts, tz);
  const bucket = Math.floor(ts / QUARTER_HOUR);
  let tzMap = offsetCache.get(tz);
  if (!tzMap) {
    tzMap = new Map();
    offsetCache.set(tz, tzMap);
  }
  let offset = tzMap.get(bucket);
  if (offset === undefined) {
    const baseTs = bucket * QUARTER_HOUR;
    const p = formatLocalParts(baseTs, tz);
    offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - baseTs;
    if (tzMap.size >= OFFSET_CACHE_LIMIT) tzMap.clear();
    tzMap.set(bucket, offset);
  }
  const local = new Date(ts + offset);
  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth() + 1,
    day: local.getUTCDate(),
    hour: local.getUTCHours(),
    minute: local.getUTCMinutes(),
    weekday: (local.getUTCDay() + 6) % 7,
  };
}

/** Resolve a local wall-clock hour to UTC. Round fractional hours to minutes before applying the zone offset. */
export function fromLocal(y: number, mo: number, d: number, h: number, tz: string): number {
  const guess = Date.UTC(y, mo - 1, d, 0, Math.round(h * 60));
  const off = (ts: number) => { const p = localParts(ts, tz); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ts / MINUTE) * MINUTE; };
  let ts = guess - off(guess);
  ts = guess - off(ts);
  // A wall-clock time inside a spring-forward gap does not exist: use the first instant after the
  // gap (02:30 -> 03:00), not an hour early (engine-attention-plans-17).
  const local = (t: number) => { const p = localParts(t, tz); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute); };
  for (let i = 0; i < 12 && local(ts) < guess; i++) ts = Math.floor(ts / (15 * MINUTE)) * 15 * MINUTE + 15 * MINUTE;
  return ts;
}
