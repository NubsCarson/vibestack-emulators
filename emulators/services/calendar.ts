import { asBoolean, asNumber, asRecord, asString } from "vibestack/emulate";
import type { GoogleCalendarEvent, GoogleCalendarReminders, GoogleCalendarTime, GoogleEmulatorState } from "./google.ts";

function wallTimeOffset(time: number, formatter: Intl.DateTimeFormat): number {
  const values = Object.fromEntries(formatter.formatToParts(time).map((part) => [part.type, Number(part.value)]));
  return Date.UTC(values.year, values.month - 1, values.day, values.hour, values.minute, values.second) - Math.floor(time / 1000) * 1000;
}

function clockFor(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone, hourCycle: "h23",
    year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  });
}

export function validCalendarZone(zone: string | undefined): boolean {
  if (zone === undefined) return true;
  if (!/^[A-Za-z][A-Za-z0-9_/+-]{0,99}$/.test(zone)) return false;
  try {
    clockFor(zone);
    return true;
  } catch {
    return false;
  }
}

export function validCalendarEvent({ start, end, recurrence }: GoogleCalendarEvent): boolean {
  const validTime = (time: GoogleCalendarTime) => {
    if (!validCalendarZone(time.timeZone) || Boolean(time.dateTime) === Boolean(time.date)) return false;
    if (time.dateTime) return Number.isFinite(Date.parse(time.dateTime));
    return !!time.date && /^\d{4}-\d{2}-\d{2}$/.test(time.date) && Number.isFinite(Date.parse(time.date)) &&
      new Date(time.date).toISOString().slice(0, 10) === time.date;
  };
  if (!validTime(start) || !validTime(end) || Boolean(start.date) !== Boolean(end.date)) return false;
  if (Date.parse(start.dateTime ?? start.date ?? "") >= Date.parse(end.dateTime ?? end.date ?? "")) return false;
  if (!recurrence?.length) return true;
  return recurrence.length === 1 && /^RRULE:FREQ=(?:DAILY|WEEKLY|MONTHLY)(?:;(?:COUNT|INTERVAL)=[1-9]\d{0,4})*$/.test(recurrence[0]);
}

function localInstant(local: number, formatter: Intl.DateTimeFormat): number {
  const earlierOffset = wallTimeOffset(local - 86_400_000, formatter);
  const first = local - earlierOffset;
  const offset = wallTimeOffset(first, formatter);
  if (offset === earlierOffset) return first;
  const adjusted = local - offset;
  return wallTimeOffset(adjusted, formatter) === offset ? adjusted : first;
}

function expandInstances(master: GoogleCalendarEvent, through: number): GoogleCalendarEvent[] {
  const rule = master.recurrence?.find((line) => line.startsWith("RRULE:"));
  if (!rule) return [master];
  const parts = new URLSearchParams(rule.slice(6).replaceAll(";", "&"));
  const frequency = parts.get("FREQ");
  const start = Date.parse(master.start.dateTime ?? master.start.date ?? "");
  const end = Date.parse(master.end.dateTime ?? master.end.date ?? "");
  if (!(start < end) || start >= through) return [];
  const count = Number(parts.get("COUNT") ?? (Number.isFinite(through) ? 10000 : 64));
  const step = Math.max(1, Number(parts.get("INTERVAL") ?? 1));
  const allDay = !!master.start.date;
  const formatter = clockFor(allDay ? "UTC" : master.start.timeZone ?? "UTC");
  const origin = start + wallTimeOffset(start, formatter);
  const day = new Date(origin).getUTCDate();
  const instances: GoogleCalendarEvent[] = [];
  for (let i = 0; i < 10000 && instances.length < count; i++) {
    const local = new Date(origin);
    if (frequency === "MONTHLY") {
      local.setUTCMonth(local.getUTCMonth() + i * step);
      if (local.getUTCDate() !== day) continue;
    } else {
      local.setUTCDate(day + i * step * (frequency === "WEEKLY" ? 7 : 1));
    }
    if (!Number.isFinite(local.getTime())) break;
    const instant = i === 0 ? start : allDay ? local.getTime() : localInstant(local.getTime(), formatter);
    if (!allDay && instant + wallTimeOffset(instant, formatter) !== local.getTime()) continue;
    if (instant >= through) break;
    const stamp = new Date(instant).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    const move = (value: GoogleCalendarTime, at: number) => {
      const iso = new Date(at).toISOString();
      return value.date ? { ...value, date: iso.slice(0, 10) } : { ...value, dateTime: iso };
    };
    instances.push({
      ...master, id: `${master.id}_${stamp}`, recurringEventId: master.id, recurrence: undefined,
      start: move(master.start, instant), end: move(master.end, instant + end - start),
    });
  }
  return instances;
}

export function calendarItems(state: GoogleEmulatorState, calendarId: string, single: boolean, through: number, timeZone?: string): GoogleCalendarEvent[] {
  const rows = state.events.filter((event) => event.calendarId === calendarId);
  if (!single) return rows.filter((event) => event.status !== "cancelled");
  const exceptions = new Set(rows.filter((event) => event.recurringEventId).map((event) => event.id));
  return rows.flatMap((row) => {
    if (row.status === "cancelled") return [];
    if (row.recurringEventId) return [row];
    const limit = row.start.date && Number.isFinite(through)
      ? through + wallTimeOffset(through, clockFor(timeZone ?? row.start.timeZone ?? "UTC"))
      : through;
    return expandInstances(row, limit).filter((item) => !exceptions.has(item.id));
  });
}

export function resolveOccurrence(state: GoogleEmulatorState, calendarId: string, id: string): GoogleCalendarEvent | undefined {
  const match = /^(.+)_(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(id);
  if (!match) return undefined;
  const master = state.events.find((event) => event.id === match[1] && event.calendarId === calendarId);
  if (!master?.recurrence) return undefined;
  const through = Date.parse(`${match[2]}-${match[3]}-${match[4]}T${match[5]}:${match[6]}:${match[7]}Z`) + 1000;
  return expandInstances(master, through).find((event) => event.id === id);
}

export function eventOverlapsWindow(event: GoogleCalendarEvent, timeMin?: string, timeMax?: string, timeZone?: string): boolean {
  const at = (stamp: GoogleCalendarTime) => stamp.date
    ? localInstant(Date.parse(stamp.date), clockFor(timeZone ?? stamp.timeZone ?? "UTC"))
    : Date.parse(stamp.dateTime ?? "");
  const startMs = at(event.start);
  const endMs = at(event.end);
  if (timeMin && Number.isFinite(endMs) && endMs <= Date.parse(timeMin)) return false;
  if (timeMax && Number.isFinite(startMs) && startMs >= Date.parse(timeMax)) return false;
  return true;
}

export function parseReminders(raw: unknown): GoogleCalendarReminders | undefined {
  const rec = asRecord(raw);
  if (!rec) return undefined;
  const overridesRaw = Array.isArray(rec.overrides) ? rec.overrides : undefined;
  const overrides = overridesRaw
    ?.map((entry) => {
      const r = asRecord(entry);
      const method = asString(r?.method);
      const minutes = asNumber(r?.minutes);
      return method && minutes !== undefined ? { method, minutes } : undefined;
    })
    .filter((item): item is { method: string; minutes: number } => item !== undefined);
  return { useDefault: asBoolean(rec.useDefault) ?? true, ...(overrides ? { overrides } : {}) };
}
