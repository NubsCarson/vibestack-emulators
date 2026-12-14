import type { IncomingHttpHeaders } from "node:http";
import { createHash } from "node:crypto";
import { createPngFixture } from "vibestack/emulate";

export interface LatLng { readonly latitude: number; readonly longitude: number }

export interface OpeningPeriod { readonly day: number; readonly open: string; readonly close: string }

export interface SeededPlace {
  readonly id: string;
  readonly name: string;
  readonly address: string;
  readonly at: LatLng;
  readonly kinds: readonly string[];
  readonly phone?: string;
  readonly website?: string;
  readonly hours?: readonly OpeningPeriod[];
}

export interface SeededAddress { readonly id: string; readonly formatted: string; readonly at: LatLng }

export interface MapsSeed { readonly places: readonly SeededPlace[]; readonly addresses: readonly SeededAddress[] }

export interface MapsAnswer { readonly status: number; readonly type: string; readonly body: Uint8Array }

const coffee = ["coffee", "cafe", "café", "espresso"];
const daily = (open: string, close: string, days = [0, 1, 2, 3, 4, 5, 6]) => days.map((day) => ({ day, open, close }));

export const qaMaps: MapsSeed = {
  places: [
    { id: "qa-farragut-coffee", name: "Farragut Coffee Bar", address: "1101 17th St NW, Washington, DC 20036, USA", at: { latitude: 38.9080, longitude: -77.0352 }, kinds: coffee, website: "https://farragut-coffee.example/", hours: [...daily("0630", "1800", [1, 2, 3, 4, 5]), ...daily("0800", "1600", [6, 0])] },
    { id: "qa-scott-circle-espresso", name: "Scott Circle Espresso", address: "1500 Massachusetts Ave NW, Washington, DC 20005, USA", at: { latitude: 38.9083, longitude: -77.0331 }, kinds: coffee },
    { id: "qa-logan-cafe", name: "Logan Circle Cafe", address: "1324 P St NW, Washington, DC 20005, USA", at: { latitude: 38.9097, longitude: -77.0300 }, kinds: coffee, hours: daily("1900", "0200") },
    { id: "qa-starbucks-metro-center", name: "Starbucks", address: "1201 F St NW, Washington, DC 20004, USA", at: { latitude: 38.8977, longitude: -77.0285 }, kinds: ["starbucks", ...coffee], website: "https://www.starbucks.com/" },
    { id: "qa-starbucks-dupont", name: "Starbucks", address: "1501 Connecticut Ave NW, Washington, DC 20036, USA", at: { latitude: 38.9101, longitude: -77.0437 }, kinds: ["starbucks", ...coffee], phone: "+1 202-555-0177", website: "https://www.starbucks.com/", hours: daily("0530", "2100") },
    { id: "qa-starbucks-16th-k", name: "Starbucks", address: "1600 K St NW, Washington, DC 20006, USA", at: { latitude: 38.9060, longitude: -77.0382 }, kinds: ["starbucks", ...coffee], phone: "+1 202-555-0141" },
    { id: "qa-farragut-west-station", name: "Farragut West Station", address: "900 18th St NW, Washington, DC 20006, USA", at: { latitude: 38.9013, longitude: -77.0397 }, kinds: ["metro", "station", "subway"] },
    { id: "qa-1-market-st-sf", name: "1 Market St", address: "1 Market St, San Francisco, CA 94105, USA", at: { latitude: 37.7941, longitude: -122.3951 }, kinds: [] },
  ],
  addresses: [{ id: "qa-address-1150-16th", formatted: "1150 16th St NW, Washington, DC 20036, USA", at: { latitude: 38.9071, longitude: -77.0368 } }],
};

const tileSession = "qa-tile-session";
const speeds: Readonly<Record<string, number>> = { DRIVE: 9, WALK: 1.4, BICYCLE: 4.5, TWO_WHEELER: 9, TRANSIT: 8 };
const streets = ["Oak", "Maple", "Cedar", "Pine", "Elm", "Walnut", "Birch", "Willow", "Spruce", "Chestnut", "Juniper", "Laurel"];
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function metersBetween(a: LatLng, b: LatLng): number {
  const radians = Math.PI / 180;
  const h = Math.sin((b.latitude - a.latitude) * radians / 2) ** 2 + Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin((b.longitude - a.longitude) * radians / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function encodedPolyline(points: readonly LatLng[]): string {
  let text = "";
  let previous = [0, 0];
  for (const point of points) {
    const scaled = [Math.round(point.latitude * 1e5), Math.round(point.longitude * 1e5)];
    for (const delta of [scaled[0] - previous[0], scaled[1] - previous[1]]) {
      let value = delta < 0 ? ~(delta << 1) : delta << 1;
      while (value >= 0x20) {
        text += String.fromCharCode((0x20 | (value & 0x1f)) + 63);
        value >>= 5;
      }
      text += String.fromCharCode(value + 63);
    }
    previous = scaled;
  }
  return text;
}

const folded = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
const matches = (query: string, place: SeededPlace) => {
  const asked = folded(query.trim());
  return [place.name, ...place.kinds].some((word) => asked.includes(folded(word))) || (asked.length >= 3 && folded(place.name).includes(asked));
};

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(2));
const clock = (hhmm: string) => {
  const hour = Number(hhmm.slice(0, 2));
  return `${(hour + 11) % 12 + 1}:${hhmm.slice(2)} ${hour < 12 ? "AM" : "PM"}`;
};

export function openingHours(periods: readonly OpeningPeriod[], utcOffsetMinutes: number, now = Date.now()) {
  const local = new Date(now + utcOffsetMinutes * 60_000);
  const today = local.getUTCDay();
  const minute = today * 1440 + local.getUTCHours() * 60 + local.getUTCMinutes();
  const spans = periods.map((period) => {
    const start = period.day * 1440 + minutesOf(period.open);
    const length = (minutesOf(period.close) - minutesOf(period.open) + 1440) % 1440 || 1440;
    return { period, start, end: start + length };
  });
  const live = ({ start, end }: { start: number; end: number }) => [minute, minute + 10_080].some((at) => at >= start && at < end);
  const openNow = spans.some(live);
  const point = (at: number, span: { start: number; end: number }, hhmm: string, dated: boolean) => {
    const first = (Math.floor(span.start / 1440) - today + 7) % 7;
    const ahead = (first > 0 && live(span) ? first - 7 : first) + Math.floor(at / 1440) - Math.floor(span.start / 1440);
    const when = new Date(local.getTime() + ahead * 86_400_000);
    return { day: Math.floor(at / 1440) % 7, hour: Number(hhmm.slice(0, 2)), minute: Number(hhmm.slice(2)),
      ...(dated ? { date: { year: when.getUTCFullYear(), month: when.getUTCMonth() + 1, day: when.getUTCDate() } } : {}) };
  };
  const listed = (dated: boolean) => spans.map((span) =>
    ({ open: point(span.start, span, span.period.open, dated), close: point(span.end, span, span.period.close, dated) }));
  const weekdayDescriptions = [1, 2, 3, 4, 5, 6, 0].map((day) => {
    const ranges = periods.filter((period) => period.day === day).map((period) => `${clock(period.open)} – ${clock(period.close)}`);
    return `${weekdays[day]}: ${ranges.length === 0 ? "Closed" : ranges.join(", ")}`;
  });
  return {
    regularOpeningHours: { openNow, periods: listed(false), weekdayDescriptions },
    currentOpeningHours: { openNow, periods: listed(true), weekdayDescriptions },
  };
}

const googlePlace = (place: SeededPlace): Record<string, unknown> => ({
  id: place.id, displayName: { text: place.name, languageCode: "en" }, formattedAddress: place.address, location: place.at, businessStatus: "OPERATIONAL",
  ...(place.website === undefined ? {} : { websiteUri: place.website }),
  ...(place.phone === undefined ? {} : { internationalPhoneNumber: place.phone }),
  ...(place.hours === undefined ? {} : { ...openingHours(place.hours, Math.round(place.at.longitude / 15) * 60), utcOffsetMinutes: Math.round(place.at.longitude / 15) * 60 }),
});

export function fieldMask(headers: Readonly<Record<string, string | string[] | undefined>>, url: URL, prefix = ""): string[][] | undefined {
  const raw = headers["x-goog-fieldmask"];
  const value = typeof raw === "string" ? raw : Array.isArray(raw) ? raw.join(",") : url.searchParams.get("fields") ?? url.searchParams.get("$fields") ?? "";
  const tokens = value.split(",").map((part) => part.trim()).filter(Boolean)
    .map((token) => prefix === "" || token === "*" || token === prefix.slice(0, -1) || token.startsWith(prefix) ? token : prefix + token);
  return tokens.length === 0 ? undefined : tokens.map((token) => token.split("."));
}

export function project(value: unknown, paths: readonly (readonly string[])[] | undefined): unknown {
  if (paths === undefined || paths.some((path) => path.length === 0 || path[0] === "*")) return value;
  if (Array.isArray(value)) return value.map((item) => project(item, paths));
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    const below = paths.filter((path) => path[0] === key).map((path) => path.slice(1));
    if (below.length > 0) out[key] = project(inner, below);
  }
  return out;
}

const geocoded = (address: SeededAddress) => {
  const { latitude: lat, longitude: lng } = address.at;
  const delta = 0.00135;
  return {
    address_components: [{ long_name: address.formatted, short_name: address.formatted, types: ["street_address"] }],
    formatted_address: address.formatted,
    geometry: {
      location: { lat, lng },
      location_type: "ROOFTOP",
      viewport: {
        northeast: { lat: lat + delta, lng: lng + delta },
        southwest: { lat: lat - delta, lng: lng - delta },
      },
    },
    place_id: address.id,
    types: ["street_address"],
  };
};

const defaultPlusCode = { compound_code: "WX47+V6 Washington, DC, USA", global_code: "87C4WX47+V6" };

const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});
const latLngOf = (value: unknown): LatLng | undefined => {
  const point = record(value);
  return typeof point.latitude === "number" && typeof point.longitude === "number" && Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180 ? { latitude: point.latitude, longitude: point.longitude } : undefined;
};

function json(status: number, body: unknown): MapsAnswer {
  return { status, type: "application/json", body: Buffer.from(JSON.stringify(body)) };
}

export const googleError = (code: number, status: string, message: string): MapsAnswer => json(code, { error: { code, message, status } });
const invalid = (message: string) => googleError(400, "INVALID_ARGUMENT", message);

function searched(seed: MapsSeed, asked: Record<string, unknown>, mask: string[][] | undefined): MapsAnswer {
  const query = typeof asked.textQuery === "string" ? asked.textQuery : "";
  const center = latLngOf(record(record(asked.locationBias).circle).center);
  const found = seed.places.filter((place) => matches(query, place));
  const ranked = asked.rankPreference === "DISTANCE" && center !== undefined ? found.toSorted((a, b) => metersBetween(center, a.at) - metersBetween(center, b.at)) : found;
  const page = typeof asked.pageSize === "number" ? asked.pageSize : 20;
  return json(200, ranked.length === 0 ? {} : project({ places: ranked.slice(0, page).map(googlePlace) }, mask));
}

function nearby(seed: MapsSeed, asked: Record<string, unknown>, mask: string[][] | undefined): MapsAnswer {
  const circle = record(record(asked.locationRestriction).circle);
  const center = latLngOf(circle.center);
  const radius = typeof circle.radius === "number" ? circle.radius : 0;
  const count = asked.maxResultCount ?? 20;
  if (center === undefined) return invalid("locationRestriction.circle.center is required.");
  if (!(radius > 0 && radius <= 50_000)) return invalid("locationRestriction.circle.radius must be greater than 0 and at most 50000.");
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 20) return invalid("maxResultCount must be between 1 and 20, inclusively.");
  const within = seed.places.filter((place) => metersBetween(center, place.at) <= radius).toSorted((a, b) => metersBetween(center, a.at) - metersBetween(center, b.at));
  return json(200, within.length === 0 ? {} : project({ places: within.slice(0, count).map(googlePlace) }, mask));
}

function geocode(seed: MapsSeed, url: URL): MapsAnswer {
  const point = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(url.searchParams.get("latlng") ?? "");
  if (point !== null) {
    const at = { latitude: Number(point[1]), longitude: Number(point[2]) };
    const nearest = seed.addresses.toSorted((a, b) => metersBetween(at, a.at) - metersBetween(at, b.at))[0];
    return json(200, nearest === undefined
      ? { plus_code: defaultPlusCode, status: "ZERO_RESULTS", results: [] }
      : { plus_code: defaultPlusCode, status: "OK", results: [geocoded(nearest)] });
  }
  const query = folded(url.searchParams.get("address") ?? "");
  const found = [
    ...seed.addresses.filter((address) => folded(address.formatted).includes(query)),
    ...seed.places.filter((place) => folded(place.address).includes(query) || folded(place.name).includes(query)).map((place) => ({ id: place.id, formatted: place.address, at: place.at })),
  ];
  return json(200, found.length === 0
    ? { plus_code: defaultPlusCode, status: "ZERO_RESULTS", results: [] }
    : { plus_code: defaultPlusCode, status: "OK", results: found.map(geocoded) });
}

const seconds = (value: number) => `${Math.max(0, Math.round(value))}s`;
const distanceText = (meters: number, imperial: boolean) => imperial
  ? meters < 160.9 ? `${Math.round(meters * 3.28084)} ft` : `${(meters / 1609.344).toFixed(1)} mi`
  : meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
const durationText = (secs: number) => {
  const minutes = Math.max(1, Math.round(secs / 60));
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return minutes < 60 ? unit(minutes, "min") : `${unit(Math.floor(minutes / 60), "hour")}${minutes % 60 === 0 ? "" : " " + unit(minutes % 60, "min")}`;
};
const between = (a: LatLng, b: LatLng, share: number): LatLng =>
  ({ latitude: a.latitude + (b.latitude - a.latitude) * share, longitude: a.longitude + (b.longitude - a.longitude) * share });
const streetAt = (northSouth: boolean, at: LatLng) =>
  streets[Math.abs(Math.round((northSouth ? at.longitude : at.latitude) * 1e4)) % streets.length] + (northSouth ? " St" : " Ave");
const heading = (a: LatLng, b: LatLng) => a.longitude === b.longitude ? (b.latitude >= a.latitude ? 0 : 2) : (b.longitude >= a.longitude ? 1 : 3);
const timestamp = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

function corners(from: LatLng, to: LatLng, variant: number): LatLng[] {
  const middle = from.latitude + (to.latitude - from.latitude) / 2;
  const shapes = [
    [from, { latitude: to.latitude, longitude: from.longitude }, to],
    [from, { latitude: from.latitude, longitude: to.longitude }, to],
    [from, { latitude: middle, longitude: from.longitude }, { latitude: middle, longitude: to.longitude }, to],
  ];
  return shapes[variant].filter((point, index, all) => index === 0 || metersBetween(all[index - 1], point) > 0.5);
}

function routed(asked: Record<string, unknown>, mask: string[][] | undefined): MapsAnswer {
  if (mask === undefined) return invalid("FieldMask is a required parameter. See https://cloud.google.com/apis/docs/system-parameters on how to provide it.");
  const waypoint = (value: unknown) => {
    const point = record(value);
    const place = qaMaps.places.find((one) => one.id === point.placeId);
    return place?.at ?? latLngOf(record(record(point.location).latLng));
  };
  const from = waypoint(asked.origin);
  const to = waypoint(asked.destination);
  const mode = asked.travelMode === undefined || asked.travelMode === "TRAVEL_MODE_UNSPECIFIED" ? "DRIVE" : asked.travelMode;
  if (from === undefined || to === undefined) return invalid("Origin and destination must be set to a location.latLng or a known placeId.");
  if (typeof mode !== "string" || !Object.hasOwn(speeds, mode)) return invalid(`Invalid value at 'travel_mode' (type.googleapis.com/google.maps.routing.v2.RouteTravelMode), ${JSON.stringify(mode)}`);
  if (asked.routingPreference !== undefined && mode !== "DRIVE" && mode !== "TWO_WHEELER") return invalid("Routing preference can only be specified when travel_mode is DRIVE or TWO_WHEELER.");
  if (asked.computeAlternativeRoutes === true && Array.isArray(asked.intermediates) && asked.intermediates.length > 0) return invalid("Alternative routes are not supported for requests with intermediate waypoints.");
  const imperial = asked.units === "IMPERIAL";
  const geoJson = asked.polylineEncoding === "GEO_JSON_LINESTRING";
  const line = (points: readonly LatLng[]) => geoJson
    ? { geoJsonLinestring: { type: "LineString", coordinates: points.map((point) => [point.longitude, point.latitude]) } }
    : { encodedPolyline: encodedPolyline(points) };
  const departAt = Date.parse(typeof asked.departureTime === "string" ? asked.departureTime : "") || Date.now();
  const variants = asked.computeAlternativeRoutes === true ? [0, 1, 2] : [0];
  return json(200, project({ routes: variants.map((variant) => {
    const points = mode === "TRANSIT" ? [from, between(from, to, 0.1), between(from, to, 0.9), to] : corners(from, to, variant);
    const steps = points.slice(1).map((end, index) => {
      const start = points[index];
      const meters = Math.round(metersBetween(start, end));
      const riding = mode === "TRANSIT" && index === 1;
      const walking = mode === "TRANSIT" && !riding;
      const secs = Math.max(1, Math.round(meters / (walking ? speeds.WALK : speeds[mode])));
      const direction = heading(start, end);
      const street = streetAt(direction % 2 === 0, start);
      const turn = index === 0 ? undefined : (direction - heading(points[index - 1], start) + 4) % 4 === 1 ? "RIGHT" : "LEFT";
      return { start, end, meters, secs, street, riding, walking, turn, direction };
    });
    const stop = (at: LatLng) => ({ name: `${streetAt(true, at)} & ${streetAt(false, at)}`, location: { latLng: at } });
    const vehicle = [["BUS", "Bus"], ["SUBWAY", "Subway"], ["LIGHT_RAIL", "Light rail"]][variant];
    const lineNumber = String(1 + Math.abs(Math.round((from.latitude + to.longitude) * 1e3)) % 90 + variant);
    let clockMs = departAt;
    const listed = steps.map((step) => {
      const departed = clockMs;
      clockMs += step.secs * 1000;
      const instructions = step.riding ? `${vehicle[1]} towards ${stop(to).name}`
        : step.walking ? `Walk to ${step.end === to ? "destination" : stop(step.end).name}`
        : step.turn === undefined ? `Head ${["north", "east", "south", "west"][step.direction]} on ${step.street}` : `Turn ${step.turn.toLowerCase()} onto ${step.street}`;
      return {
        distanceMeters: step.meters, staticDuration: seconds(step.secs), polyline: line([step.start, step.end]),
        startLocation: { latLng: step.start }, endLocation: { latLng: step.end },
        navigationInstruction: { ...(mode === "TRANSIT" ? {} : { maneuver: step.turn === undefined ? "DEPART" : "TURN_" + step.turn }), instructions },
        localizedValues: { distance: { text: distanceText(step.meters, imperial) }, staticDuration: { text: durationText(step.secs) } },
        travelMode: step.walking ? "WALK" : mode,
        ...(step.riding ? { transitDetails: {
          stopDetails: { departureStop: stop(step.start), arrivalStop: stop(step.end), departureTime: timestamp(departed), arrivalTime: timestamp(clockMs) },
          headsign: stop(to).name, headway: "600s", stopCount: Math.max(1, Math.round(step.meters / 600)),
          transitLine: { agencies: [{ name: "Metro Transit", uri: "https://transit.example/" }], name: `${vehicle[1]} ${lineNumber}`, nameShort: lineNumber,
            color: "#1a73e8", textColor: "#ffffff", vehicle: { name: { text: vehicle[1] }, type: vehicle[0] } },
        } } : {}),
      };
    });
    const meters = steps.reduce((sum, step) => sum + step.meters, 0);
    const secs = steps.reduce((sum, step) => sum + step.secs, 0);
    const longest = steps.toSorted((a, b) => b.meters - a.meters)[0];
    const lats = points.map((point) => point.latitude);
    const lngs = points.map((point) => point.longitude);
    const totals = { distanceMeters: meters, duration: seconds(secs), staticDuration: seconds(secs), polyline: line(points) };
    const texts = { distance: { text: distanceText(meters, imperial) }, duration: { text: durationText(secs) }, staticDuration: { text: durationText(secs) } };
    return {
      ...totals, description: longest === undefined ? "" : longest.riding ? `${vehicle[1]} ${lineNumber}` : longest.street,
      routeLabels: [variant === 0 ? "DEFAULT_ROUTE" : "DEFAULT_ROUTE_ALTERNATE"],
      viewport: { low: { latitude: Math.min(...lats), longitude: Math.min(...lngs) }, high: { latitude: Math.max(...lats), longitude: Math.max(...lngs) } },
      legs: [{ ...totals, startLocation: { latLng: from }, endLocation: { latLng: to }, steps: listed, localizedValues: texts }],
      localizedValues: texts,
    };
  }) }, mask));
}

function tileImage(z: number, x: number, y: number): Uint8Array {
  const digest = createHash("sha256").update(`${z}/${x}/${y}`).digest();
  return createPngFixture({ width: 256, height: 256, grid: true, rgba: [176 + digest[0] % 72, 176 + digest[1] % 72, 176 + digest[2] % 72, 255] });
}

function tile(url: URL, coordinates: readonly number[]): MapsAnswer {
  if (url.searchParams.get("session") !== tileSession) return googleError(401, "UNAUTHENTICATED", "The session token is missing or invalid.");
  const [z, x, y] = coordinates;
  if (z > 22 || x >= 2 ** z || y >= 2 ** z) return invalid(`Tile ${z}/${x}/${y} is outside the valid range for zoom ${z}.`);
  return { status: 200, type: "image/png", body: tileImage(z, x, y) };
}

function viewport(url: URL): MapsAnswer {
  if (url.searchParams.get("session") !== tileSession) return googleError(401, "UNAUTHENTICATED", "The session token is missing or invalid.");
  const [zoom, north, south, east, west] = ["zoom", "north", "south", "east", "west"].map((name) => Number(url.searchParams.get(name) ?? NaN));
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > 22) return invalid("zoom must be an integer between 0 and 22.");
  if (![north, south].every((lat) => Math.abs(lat) <= 90) || ![east, west].every((lng) => Math.abs(lng) <= 180) || south > north) {
    return invalid("north, south, east and west must describe a valid viewport.");
  }
  return json(200, { copyright: "Map data ©2026 QA", maxZoomRects: [{ maxZoom: 21, north, south, east, west }] });
}

export const validPlaceId = (id: string) => /^[A-Za-z0-9_-]{1,256}$/.test(id);

export function googleMaps(method: string, url: URL, headers: IncomingHttpHeaders, payload: unknown): MapsAnswer {
  const route = method + " " + url.pathname;
  const asked = record(payload);
  if (route === "POST /places.googleapis.com/v1/places:searchText") return searched(qaMaps, asked, fieldMask(headers, url, "places."));
  if (route === "POST /places.googleapis.com/v1/places:searchNearby") return nearby(qaMaps, asked, fieldMask(headers, url, "places."));
  const detail = /^\/places\.googleapis\.com\/v1\/places\/([^/]+)$/.exec(url.pathname);
  if (method === "GET" && detail !== null) {
    const id = decodeURIComponent(detail[1]);
    if (!validPlaceId(id)) return invalid(`Not a valid Place ID: ${JSON.stringify(id)}`);
    const place = qaMaps.places.find((one) => one.id === id);
    return place === undefined ? googleError(404, "NOT_FOUND", "Requested entity was not found.") : json(200, project(googlePlace(place), fieldMask(headers, url)));
  }
  if (route === "GET /maps.googleapis.com/maps/api/geocode/json") return geocode(qaMaps, url);
  if (route === "POST /routes.googleapis.com/directions/v2:computeRoutes") return routed(asked, fieldMask(headers, url));
  if (route === "POST /tile.googleapis.com/v1/createSession") {
    return json(200, { session: tileSession, expiry: String(Math.floor(Date.now() / 1000) + 86_400), tileWidth: 256, tileHeight: 256, imageFormat: "png" });
  }
  const tiled = /^\/tile\.googleapis\.com\/v1\/2dtiles\/(\d{1,2})\/(\d{1,8})\/(\d{1,8})$/.exec(url.pathname);
  if (method === "GET" && tiled !== null) return tile(url, tiled.slice(1).map(Number));
  if (route === "GET /tile.googleapis.com/tile/v1/viewport") return viewport(url);
  return googleError(404, "NOT_FOUND", "Requested entity was not found.");
}
