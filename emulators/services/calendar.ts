import { createHash } from "node:crypto";
import { asBoolean, asNumber, asRecord, asString } from "vibestack/emulate";
import type { GoogleCalendarEvent, GoogleCalendarReminders, GoogleCalendarTime, GoogleEmulatorState } from "./google.ts";

export const calendarAccessRoles = ["freeBusyReader", "reader", "writer", "owner"];

export function calendarError(code: number, reason: string, message: string) {
  return { error: { errors: [{ domain: "global", reason, message }], code, message } };
}

export function ownCalendar(state: GoogleEmulatorState, id: string): string | undefined {
  return id === "primary" || id === state.email ? "primary" : undefined;
}

const defaultReminders = [{ method: "popup", minutes: 10 }];

export function calendarResource(state: GoogleEmulatorState) {
  return {
    kind: "calendar#calendar", etag: '"1"', id: state.email, summary: state.email, timeZone: "UTC",
    conferenceProperties: { allowedConferenceSolutionTypes: ["hangoutsMeet"] },
  };
}

export function calendarListEntry(state: GoogleEmulatorState) {
  return {
    ...calendarResource(state), kind: "calendar#calendarListEntry",
    colorId: "14", backgroundColor: "#9fe1e7", foregroundColor: "#000000", selected: true, accessRole: "owner",
    defaultReminders, primary: true,
    notificationSettings: {
      notifications: ["eventCreation", "eventChange", "eventCancellation", "eventResponse"].map((type) => ({ type, method: "email" })),
    },
  };
}

export function eventsEnvelope(state: GoogleEmulatorState) {
  return {
    kind: "calendar#events", etag: '"1"', summary: state.email, updated: new Date().toISOString(),
    timeZone: "UTC", accessRole: "owner", defaultReminders,
  };
}

export function wireEvent({ calendarId, ...event }: GoogleCalendarEvent, email: string) {
  const eid = Buffer.from(`${event.id} ${calendarId === "primary" ? email : calendarId}`).toString("base64url");
  return { kind: "calendar#event", ...event, htmlLink: `https://www.google.com/calendar/event?eid=${eid}` };
}

type EventOptions = Pick<GoogleCalendarEvent, "visibility" | "transparency" | "colorId" | "hangoutLink" | "conferenceData">;
const eventChoices = {
  visibility: ["default", "public", "private", "confidential"],
  transparency: ["opaque", "transparent"],
  colorId: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"],
};

export function parseEventOptions(body: Record<string, unknown> | undefined, conferenceDataVersion: string | undefined, key: string): EventOptions | string {
  const options: Record<string, string> = {};
  for (const [field, allowed] of Object.entries(eventChoices)) {
    const value = body?.[field];
    if (value === undefined) continue;
    if (typeof value !== "string" || !allowed.includes(value)) return `Invalid value for: ${field}`;
    options[field] = value;
  }
  const request = conferenceDataVersion === "1" ? asRecord(asRecord(body?.conferenceData)?.createRequest) : undefined;
  if (!request) return options;
  const requestId = asString(request.requestId);
  const type = asString(asRecord(request.conferenceSolutionKey)?.type);
  if (type !== "hangoutsMeet") return "Invalid conference type value.";
  if (!requestId) return "Invalid conference create request.";
  const letters = [...createHash("sha256").update(`${key} ${requestId}`).digest().subarray(0, 10)]
    .map((byte) => String.fromCharCode(97 + (byte % 26))).join("");
  const conferenceId = `${letters.slice(0, 3)}-${letters.slice(3, 7)}-${letters.slice(7)}`;
  const uri = `https://meet.google.com/${conferenceId}`;
  return {
    ...options,
    hangoutLink: uri,
    conferenceData: {
      createRequest: { requestId, conferenceSolutionKey: { type }, status: { statusCode: "success" } },
      entryPoints: [{ entryPointType: "video", uri, label: `meet.google.com/${conferenceId}` }],
      conferenceSolution: {
        key: { type }, name: "Google Meet",
        iconUri: "https://fonts.gstatic.com/s/i/productlogos/meet_2020q4/v6/web-512dp/logo_meet_2020q4_color_2x_web_512dp.png",
      },
      conferenceId,
    },
  };
}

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

export function calendarItems(state: GoogleEmulatorState, calendarId: string, single: boolean, through: number, showDeleted: boolean, timeZone?: string): GoogleCalendarEvent[] {
  const rows = state.events.filter((event) => event.calendarId === calendarId);
  const kept = (event: GoogleCalendarEvent) => showDeleted || event.status !== "cancelled";
  if (!single) return rows.filter((event) => kept(event) || event.recurringEventId !== undefined);
  const exceptions = new Set(rows.filter((event) => event.recurringEventId).map((event) => event.id));
  return rows.flatMap((row) => {
    if (!kept(row)) return [];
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
