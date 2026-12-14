import { type Fixtures, type SeedEvent, nowMs, seed } from "./fixtures.ts"
import { escapeXml, jsonResponse } from "./http.ts"
import { cityDisplayName } from "./events.ts"

function eventToJsonLd(ev:SeedEvent) {
  return {
    "@context": "https://schema.org",
    "@type": "Event",
    identifier: ev.id,
    name: ev.title,
    description: ev.description,
    startDate: new Date(ev.startsAtMs).toISOString(),
    endDate: new Date(ev.endsAtMs).toISOString(),
    url: ev.url,
    isAccessibleForFree: ev.priceCents === 0,
    location: {
      "@type": "Place",
      name: ev.venueName,
      address: {
        "@type": "PostalAddress",
        streetAddress: ev.venueAddress,
        addressLocality: cityDisplayName(ev.city),
      },
    },
  };
}

export function discoverEvents(method:string, url:URL, body:Record<string,unknown>, l2:Fixtures):Response | null {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit") ?? url.searchParams.get("$limit") ?? 10) || 10));

  if (path === "/discovery/meetup" || path.startsWith("/discovery/meetup/")) {
    if (method !== "POST" && method !== "GET") {
      return jsonResponse({ error: "method_not_allowed" }, 405);
    }
    const queryStr = typeof body.query === "string" ? body.query : "";
    const variables = body.variables && typeof body.variables === "object" && !Array.isArray(body.variables)
      ? (body.variables as Record<string, unknown>)
      : {};
    const filter = variables.filter && typeof variables.filter === "object" && !Array.isArray(variables.filter)
      ? (variables.filter as Record<string, unknown>)
      : {};
    const city = (
      typeof filter.city === "string" && filter.city.trim()
        ? filter.city.trim()
        : url.searchParams.get("city") ?? "nyc"
    ).toLowerCase();
    const meetupEvents = [...l2.events.values()]
      .filter((e) => e.site === "meetup" && (!city || e.city === city))
      .slice(0, limit);
    const fallbackEvents =
      meetupEvents.length > 0
        ? meetupEvents
        : Array.from({ length: Math.min(limit, 3) }, (_, i) => ({
            id: `meetup_${seed}_${i + 1}`,
            city,
            title: `${city.toUpperCase()} Neighborhood Founders & Coffee Meetup #${i + 1}`,
            url: `${url.origin}/discovery/meetup#${i+1}`,
            startsAtMs: nowMs + (i + 2) * 86_400_000,
            description: `Weekly small-group public meetup in ${city.toUpperCase()} for builders and friends.`,
            venueName: `Local Roasters #${i + 1}`,
            guests: [],
          }));
    if (queryStr.includes("eventSearch")) {
      const edges = fallbackEvents.map((e, i) => ({
        node: {
          id: e.id,
          title: e.title,
          eventUrl: e.url,
          dateTime: new Date(e.startsAtMs).toISOString(),
          description: e.description,
          rsvps: { totalCount: Math.max(e.guests.length, 18 + i * 6) },
          group: { name: `${city.toUpperCase()} Builders Club`, urlname: `${city}-builders` },
          venue: { name: e.venueName },
        },
      }));
      return jsonResponse({ data: { eventSearch: { edges } } });
    }
    const edges = fallbackEvents.map((e, i) => ({
      node: {
        result: {
          id: e.id,
          title: e.title,
          eventUrl: e.url,
          dateTime: new Date(e.startsAtMs).toISOString(),
          description: e.description,
          going: Math.max(e.guests.length, 18 + i * 6),
          group: { name: `${city.toUpperCase()} Builders Club`, urlname: `${city}-builders`, city },
          venue: { name: e.venueName, city },
        },
      },
    }));
    return jsonResponse({ data: { keywordSearch: { edges } } });
  }
  const evtMatch = /^\/discovery\/(luma|eventbrite)(?:\/(.*))?$/.exec(path);
  if (evtMatch) {
    const source = evtMatch[1] as "luma" | "eventbrite";
    const rawTail = (evtMatch[2] ?? "nyc").toLowerCase();
    const city = rawTail.includes("san-francisco") || rawTail === "sf"
      ? "sf"
      : rawTail.includes("los-angeles") || rawTail === "la"
        ? "la"
        : rawTail.includes("chicago")
          ? "chicago"
          : rawTail.includes("miami")
            ? "miami"
            : rawTail.includes("austin")
              ? "austin"
              : rawTail.includes("london")
                ? "london"
                : rawTail.includes("new-york") || rawTail === "nyc"
                  ? "nyc"
                  : rawTail.split("/")[0] || "nyc";
    const stored = [...l2.events.values()]
      .filter((e) => e.site === source && e.city === city)
      .slice(0, limit)
      .map((e) => ({
        id: e.id,
        name: e.title,
        start_at: new Date(e.startsAtMs).toISOString(),
        url: e.url,
        guests_count: e.guests.length,
      }));
    const events =
      stored.length > 0
        ? stored
        : [
            { id: `${source}_${city}_1`, name: `${city.toUpperCase()} Founders & Creators Salon`, start_at: new Date(nowMs + 2 * 86_400_000).toISOString() },
            { id: `${source}_${city}_2`, name: `${city.toUpperCase()} Sunday Coffee Run`, start_at: new Date(nowMs + 3 * 86_400_000).toISOString() },
          ];
    return jsonResponse({ source, city, events });
  }

  const id = /^\/discovery\/partiful\/(?:e\/)?([A-Za-z0-9_-]+)$/.exec(path)?.[1]
  if (id) {
    const event = l2.events.get(id)
    if (!event || event.site !== "partiful") return jsonResponse({ error:"event_not_found" },404)
    const title = escapeXml(event.title)
    const schema = JSON.stringify(eventToJsonLd(event)).replaceAll("<","\\u003c")
    const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title><main><p>Local demo event</p><h1>${title}</h1><p>${escapeXml(event.description)}</p><time>${new Date(event.startsAtMs).toISOString()}</time><p>${escapeXml(event.venueName)}</p></main><script type="application/ld+json">${schema}</script></html>`
    return new Response(page,{headers:{"content-type":"text/html; charset=utf-8"}})
  }
  return null
}
