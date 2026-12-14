import type { IncomingHttpHeaders } from "node:http"
import { type Fixtures, type SeedCity, type SeedEvent, nowMs, roomFor, seedCity as normalizeCity } from "./fixtures.ts"
import { jsonResponse, numField, strField } from "./http.ts"

const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
const zoneCity: Record<string, SeedCity> = { "America/New_York": "nyc", "America/Chicago": "chicago", "America/Los_Angeles": "sf" }
const validZone = (zone: string) => Intl.supportedValuesOf("timeZone").includes(zone) || zone === "UTC"
const lumaError = (message: string, status: number) => jsonResponse({ message }, status)
const guestStatuses = ["approved", "session", "pending_approval", "invited", "declined", "waitlist"]
const lumaGuests = (event: SeedEvent) => [1, 2, 3].map(n => {
  const at = new Date(Math.min(event.startsAtMs, nowMs) - n * 3_600_000).toISOString()
  return { id: "gst-" + event.id + "-" + n, user_id: "usr-demo-guest-" + n, user_email: "guest" + n + "@example.com",
    user_name: "Demo Guest " + n, user_first_name: "Demo", user_last_name: "Guest " + n, check_in_qr_code: "qr-" + event.id + "-" + n,
    eth_address: null, solana_address: null, invited_at: null, joined_at: at, registered_at: at, phone_number: null,
    registration_answers: null, attribution_params: null, utm_source: null, event_tickets: [] }
})

function lumaWrite(path: string, body: Record<string, unknown>, l2: Fixtures, origin: string): Response {
  const w = l2.writes
  if (!roomFor(w)) return lumaError("Too many requests", 429)
  if (path === "/v1/events/create") {
    const name = strField(body, "name").trim()
    const timezone = strField(body, "timezone")
    const start = Date.parse(strField(body, "start_at"))
    const endRaw = strField(body, "end_at")
    const end = endRaw ? Date.parse(endRaw) : start + 3_600_000
    if (!name || name.length > 200) return lumaError("name is required", 400)
    if (!validZone(timezone)) return lumaError("timezone must be an IANA time zone", 400)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return lumaError("start_at must be a date-time before end_at", 400)
    const geo = record(body.geo_address_json)
    const address = strField(geo, "address") || strField(geo, "query") || strField(geo, "description")
    const city = normalizeCity(address) || zoneCity[timezone] || "nyc"
    const id = "evt-" + seed36(++w.seq)
    w.events.set(id, { id, site: "luma", city, title: name, description: strField(body, "description_md"),
      venueName: address || "Online", venueAddress: address, neighborhood: "", startsAtMs: start, endsAtMs: end,
      priceCents: 0, audienceCeiling: "all_ages", vettedAllAges: false, calendarId: "calendar-" + city,
      url: origin + "/fixtures/events/" + id, tags: [], guests: [], timezone })
    return jsonResponse({ id })
  }
  const eventId = strField(body, "event_id")
  const event = l2.events.get(eventId)
  if (!event || event.site !== "luma") return lumaError("Event not found", 404)
  if (path === "/v1/events/guests/update-status") {
    const status = strField(body, "status")
    const guestId = strField(body, "guest_id")
    const guest = lumaGuests(event).find(g => g.id === guestId || g.user_email === guestId.toLowerCase())
    if (!["approved", "declined", "pending_approval", "waitlist"].includes(status)) return lumaError("Invalid status", 400)
    if (!guest) return lumaError("Guest not found", 404)
    w.statuses.set(event.id + " " + guest.id, status)
    return jsonResponse({})
  }
  if (path === "/v1/events/cancel/request") {
    const token = "cxl-" + seed36(++w.seq) + "-" + event.id
    w.tokens.set(token, event.id)
    return jsonResponse({ cancellation_token: token, is_paid: false,
      guest_count: lumaGuests(event).filter(g => (w.statuses.get(event.id + " " + g.id) ?? "approved") === "approved").length })
  }
  if (w.tokens.get(strField(body, "cancellation_token")) !== event.id) return lumaError("Invalid cancellation token", 400)
  for (const [token, id] of w.tokens) if (id === event.id) w.tokens.delete(token)
  if (!w.events.delete(event.id)) w.cancelled.add(event.id)
  return jsonResponse({})
}

const seed36 = (n: number) => (nowMs / 1000 + n).toString(36)

function meetupCreate(variables: Record<string, unknown>, l2: Fixtures, origin: string) {
  const input = record(variables.input)
  const title = strField(input, "title").trim()
  const startsAtMs = Date.parse(strField(input, "startDateTime"))
  const city = /^(nyc|sf|la|chicago|miami)-builders$/.exec(strField(input, "groupUrlname"))?.[1] as SeedCity | undefined
  const duration = /^PT(?:(\d+)H)?(?:(\d+)M)?$/.exec(strField(input, "duration", "PT2H"))
  const failure = !city ? ["groupUrlname", "Group not found"] : !title || title.length > 80 ? ["title", "Title is required"]
    : !Number.isFinite(startsAtMs) || startsAtMs <= nowMs ? ["startDateTime", "Start time must be in the future"]
    : !duration || !(duration[1] || duration[2]) ? ["duration", "Duration must be an ISO-8601 duration"] : undefined
  if (failure || !city || !duration) return { event: null, errors: [{ message: failure?.[1], code: "INVALID_ARGUMENT", field: failure?.[0] }] }
  if (!roomFor(l2.writes)) return { event: null, errors: [{ message: "Too many requests", code: "RATE_LIMITED", field: null }] }
  const id = String(310_000_000 + ++l2.writes.seq)
  const status = strField(input, "publishStatus", "PUBLISHED") === "DRAFT" ? "DRAFT" : "PUBLISHED"
  const event: SeedEvent = { id, site: "meetup", city, title, description: strField(input, "description"),
    venueName: "Demo Community Hall", venueAddress: "1 Example Plaza", neighborhood: "", startsAtMs,
    endsAtMs: startsAtMs + (Number(duration[1] ?? 0) * 60 + Number(duration[2] ?? 0)) * 60_000, priceCents: 0,
    audienceCeiling: "all_ages", vettedAllAges: false, url: origin + "/fixtures/events/" + id, tags: [], guests: [] }
  ;(status === "DRAFT" ? l2.writes.drafts : l2.writes.events).set(id, event)
  return { event: { id, title, eventUrl: event.url, dateTime: new Date(startsAtMs).toISOString(), description: event.description,
    status, group: { urlname: city + "-builders" } }, errors: [] }
}

export function cityDisplayName(city: SeedCity): string {
  if (city === "nyc") return "New York";
  if (city === "sf") return "San Francisco";
  if (city === "chicago") return "Chicago";
  if (city === "miami") return "Miami";
  return "Los Angeles";
}

function toLumaEventEntry(ev: SeedEvent) {
  return {
    api_id: ev.id,
    event: {
      id: ev.id,
      api_id: ev.id,
      name: ev.title,
      description: ev.description,
      url: ev.url,
      start_at: new Date(ev.startsAtMs).toISOString(),
      end_at: new Date(ev.endsAtMs).toISOString(),
      timezone: ev.timezone ??
        (ev.city === "nyc" || ev.city === "miami"
          ? "America/New_York"
          : ev.city === "chicago"
            ? "America/Chicago"
            : "America/Los_Angeles"),
      geo_address_info: {
        city: cityDisplayName(ev.city),
        full_address: `${ev.venueName}, ${ev.venueAddress}`,
        address: ev.venueAddress,
      },
      audience_ceiling: ev.audienceCeiling,
      vetted_all_ages: ev.vettedAllAges,
    },
  };
}

export function eventsRequest(method:string, url:URL, body:Record<string,unknown>, l2:Fixtures, headers:IncomingHttpHeaders):Response | null {
  const path = url.pathname;
  if ((path === "/events/meetup/gql-ext" || path === "/events/meetup/gql") && method === "POST") {
    const query = strField(body, "query", "");
    const variables = record(body.variables);
    if (/^\s*mutation\b/.test(query)) {
      if (headers.authorization === undefined) return jsonResponse({ errors: [{ message: "Not authorized", extensions: { code: "UNAUTHORIZED" } }], data: null }, 401);
      return jsonResponse({ data: { createEvent: meetupCreate(variables, l2, url.origin) } });
    }

    const filterObj = (variables.filter && typeof variables.filter === "object" && !Array.isArray(variables.filter)
      ? (variables.filter as Record<string, unknown>)
      : {}) as Record<string, unknown>;
    const qText = (
      strField(filterObj, "query", "") ||
      strField(variables, "query", "") ||
      strField(variables, "keywords", "") ||
      strField(variables, "filterQuery", "")
    )
      .trim()
      .toLowerCase();
    const cityFilter = normalizeCity(strField(filterObj, "city", "") || strField(filterObj, "location", "") ||
      strField(variables, "city", "") || strField(variables, "location", ""));
    const lat = numField(filterObj, "lat", 0) || numField(variables, "lat", 0);
    const lon = numField(filterObj, "lon", 0) || numField(variables, "lon", 0);
    const inferredCity: SeedCity | "" =
      cityFilter ||
      (lat > 41 && lon < -85
        ? "chicago"
        : lat > 40
          ? "nyc"
          : lat > 37
            ? "sf"
            : lat > 33
              ? "la"
              : lat > 24 && lat < 28
                ? "miami"
                : "");
    const firstLimit = Math.max(
      1,
      Math.min(
        50,
        numField(variables, "first", 0) ||
          numField((variables.input && typeof variables.input === "object" ? (variables.input as Record<string, unknown>) : {}), "first", 0) ||
          25,
      ),
    );

    const matched = [...l2.events.values()]
      .filter((e) => e.site === "meetup")
      .filter((e) => (!inferredCity || e.city === inferredCity))
      .filter((e) => {
        if (!qText) return true;
        const hay = `${e.title} ${e.description} ${e.neighborhood} ${e.tags.join(" ")}`.toLowerCase();
        return qText.split(/\s+/).every((tok) => hay.includes(tok));
      })
      .slice(0, firstLimit);

    if (query.includes("eventSearch")) {
      const eventSearchEdges = matched.map((e, i) => ({
        node: {
          id: e.id,
          title: e.title,
          eventUrl: e.url,
          dateTime: new Date(e.startsAtMs).toISOString(),
          description: e.description,
          rsvps: { totalCount: Math.max(e.guests.length, 18 + i * 4) },
          group: {
            name: `${cityDisplayName(e.city)} Builders Club`,
            urlname: `${e.city}-builders`,
            city: cityDisplayName(e.city),
          },
          venue: {
            name: e.venueName,
            city: cityDisplayName(e.city),
            address: e.venueAddress,
          },
          isFree: e.priceCents === 0,
        },
      }));
      return jsonResponse({ data: { eventSearch: { count: eventSearchEdges.length, edges: eventSearchEdges } } });
    }

    const edges = matched.map((e) => ({
      node: {
        result: {
          id: e.id,
          title: e.title,
          eventUrl: e.url,
          dateTime: new Date(e.startsAtMs).toISOString(),
          description: e.description,
          venue: {
            name: e.venueName,
            city: cityDisplayName(e.city),
            address: e.venueAddress,
          },
          going: e.guests.length + 18,
          isFree: e.priceCents === 0,
        },
      },
    }));

    return jsonResponse({ data: { keywordSearch: { count: edges.length, edges } } });
  }

  const lumaPath = path.slice("/events/luma".length)
  if (path.startsWith("/events/luma/") && method === "POST" &&
      ["/v1/events/create", "/v1/events/guests/update-status", "/v1/events/cancel/request", "/v1/events/cancel"].includes(lumaPath)) {
    if (headers["x-luma-api-key"] === undefined) return lumaError("Missing x-luma-api-key header", 401)
    return lumaWrite(lumaPath, body, l2, url.origin)
  }
  if (lumaPath === "/v1/events/guests/list" && method === "GET") {
    const event = l2.events.get(url.searchParams.get("event_id") ?? "")
    if (!event || event.site !== "luma") return lumaError("Event not found", 404)
    const wanted = url.searchParams.get("approval_status")
    const limit = Number(url.searchParams.get("pagination_limit") ?? 50)
    const cursor = url.searchParams.get("pagination_cursor")
    const start = cursor === null ? 0 : /^gc-\d+$/.test(cursor) ? Number(cursor.slice(3)) : NaN
    if (wanted !== null && !guestStatuses.includes(wanted)) return lumaError("approval_status must be one of " + guestStatuses.join(", "), 400)
    if (!Number.isInteger(limit) || limit < 1) return lumaError("pagination_limit must be a positive integer", 400)
    if (!Number.isFinite(start)) return lumaError("Invalid pagination_cursor", 400)
    const guests = lumaGuests(event).map(g => ({ ...g, approval_status: l2.writes.statuses.get(event.id + " " + g.id) ?? "approved" }))
      .filter(g => wanted === null || g.approval_status === wanted)
    const entries = guests.slice(start, start + Math.min(limit, 100))
    const more = start + entries.length < guests.length
    return jsonResponse({ entries, has_more: more, ...more ? { next_cursor: "gc-" + (start + entries.length) } : {} })
  }
  if (
    (path === "/events/luma/v1/calendars/events/list" ||
      path === "/events/luma/v1/organizations/events/list" ||
      path === "/events/luma/v1/calendar/list-events" ||
      path === "/events/luma/v1/events/list") &&
    method === "GET"
  ) {
    const city = normalizeCity(url.searchParams.get("city") ?? "");
    const calendarId = url.searchParams.get("calendar_api_id") ?? "";
    const limitParam = Number(url.searchParams.get("pagination_limit") ?? "50") || 50;
    const entries = [...l2.events.values()]
      .filter((e) => e.site === "luma")
      .filter((e) => (!city || e.city === city))
      .filter((e) => (!calendarId || e.calendarId === calendarId))
      .slice(0, Math.max(1, Math.min(100, limitParam)))
      .map(toLumaEventEntry);
    return jsonResponse({ entries, has_more: false });
  }

  const ebOrgMatch = /^\/events\/eventbrite\/v3\/organizations\/([^/]+)\/events\/?$/.exec(path);
  if (ebOrgMatch && method === "GET") {
    const orgId = decodeURIComponent(ebOrgMatch[1]!);
    if (orgId !== "all" && ![...l2.events.values()].some(e => e.site === "eventbrite" && e.orgId === orgId)) {
      return jsonResponse({ status_code: 404, error_description: "The organization you requested does not exist.", error: "NOT_FOUND" }, 404);
    }
    const city = normalizeCity(url.searchParams.get("city") ?? "");
    const events = [...l2.events.values()]
      .filter((e) => e.site === "eventbrite")
      .filter((e) => orgId === "all" || e.orgId === orgId)
      .filter((e) => (!city || e.city === city))
      .map((e) => ({
        id: e.id,
        name: { text: e.title, html: e.title },
        description: { text: e.description, html: `<p>${e.description}</p>` },
        url: e.url,
        start: { utc: new Date(e.startsAtMs).toISOString(), local: new Date(e.startsAtMs).toISOString() },
        end: { utc: new Date(e.endsAtMs).toISOString(), local: new Date(e.endsAtMs).toISOString() },
        is_free: e.priceCents === 0,
        organization_id: e.orgId ?? orgId,
        venue: {
          name: e.venueName,
          address: { localized_address_display: e.venueAddress, city: cityDisplayName(e.city) },
        },
      }));
    return jsonResponse({
      pagination: { object_count: events.length, page_number: 1, page_size: 50, page_count: 1, has_more_items: false },
      events,
    });
  }
  if (path === "/events/partiful/v1/events" && method === "GET") {
    const city = normalizeCity(url.searchParams.get("city") ?? "");
    const events = [...l2.events.values()]
      .filter((e) => e.site === "partiful")
      .filter((e) => (!city || e.city === city));
    return jsonResponse({ events, total: events.length });
  }
  const partifulGet = /^\/events\/partiful\/v1\/events\/([^/]+)$/.exec(path);
  if (partifulGet && method === "GET") {
    const id = decodeURIComponent(partifulGet[1]!);
    const ev = l2.events.get(id);
    if (!ev || ev.site !== "partiful") {
      return jsonResponse({ error: "event_not_found", id }, 404);
    }
    return jsonResponse({ event: ev });
  }
  return null
}
