import type { Fixtures, SeedCity, SeedEvent } from "./fixtures.ts"
import { jsonResponse, numField, strField } from "./http.ts"

function normalizeCity(raw: string): SeedCity | "" {
  const s = raw.trim().toLowerCase();
  if (s === "nyc" || s.includes("new york") || s.includes("brooklyn") || s.includes("manhattan")) return "nyc";
  if (s === "sf" || s.includes("san francisco")) return "sf";
  if (s === "la" || s.includes("los angeles")) return "la";
  if (s === "chicago" || s === "chi") return "chicago";
  if (s === "miami" || s === "mia") return "miami";
  return "";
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
      api_id: ev.id,
      name: ev.title,
      description: ev.description,
      url: ev.url,
      start_at: new Date(ev.startsAtMs).toISOString(),
      end_at: new Date(ev.endsAtMs).toISOString(),
      timezone:
        ev.city === "nyc" || ev.city === "miami"
          ? "America/New_York"
          : ev.city === "chicago"
            ? "America/Chicago"
            : "America/Los_Angeles",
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

export function eventsRequest(method:string, url:URL, body:Record<string,unknown>, l2:Fixtures):Response | null {
  const path = url.pathname;
  if ((path === "/events/meetup/gql-ext" || path === "/events/meetup/gql") && method === "POST") {
    const query = strField(body, "query", "");
    const variables = (body.variables && typeof body.variables === "object"
      ? (body.variables as Record<string, unknown>)
      : {}) as Record<string, unknown>;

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
    const cityFilter = normalizeCity(strField(filterObj, "city", "") || strField(variables, "city", ""));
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
