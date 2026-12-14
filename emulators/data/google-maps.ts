import type { IncomingHttpHeaders } from "node:http";
import { createPngFixture } from "vibestack/emulate";

export interface LatLng { readonly latitude: number; readonly longitude: number }

export interface SeededPlace {
  readonly id: string;
  readonly name: string;
  readonly address: string;
  readonly at: LatLng;
  readonly kinds: readonly string[];
  readonly phone?: string;
  readonly website?: string;
  readonly hours?: readonly string[];
}

export interface SeededAddress { readonly id: string; readonly formatted: string; readonly at: LatLng }

export interface MapsSeed { readonly places: readonly SeededPlace[]; readonly addresses: readonly SeededAddress[] }

export interface MapsAnswer { readonly status: number; readonly type: string; readonly body: Uint8Array }

export const qaHere: LatLng = { latitude: 38.9072, longitude: -77.0369 };

const coffee = ["coffee", "cafe", "café", "espresso"];

export const qaMaps: MapsSeed = {
  places: [
    { id: "qa-farragut-coffee", name: "Farragut Coffee Bar", address: "1101 17th St NW, Washington, DC 20036, USA", at: { latitude: 38.9080, longitude: -77.0352 }, kinds: coffee, hours: ["Monday: 6:30 AM – 6:00 PM"] },
    { id: "qa-scott-circle-espresso", name: "Scott Circle Espresso", address: "1500 Massachusetts Ave NW, Washington, DC 20005, USA", at: { latitude: 38.9083, longitude: -77.0331 }, kinds: coffee },
    { id: "qa-logan-cafe", name: "Logan Circle Cafe", address: "1324 P St NW, Washington, DC 20005, USA", at: { latitude: 38.9097, longitude: -77.0300 }, kinds: coffee },
    { id: "qa-starbucks-metro-center", name: "Starbucks", address: "1201 F St NW, Washington, DC 20004, USA", at: { latitude: 38.8977, longitude: -77.0285 }, kinds: ["starbucks", ...coffee] },
    { id: "qa-starbucks-dupont", name: "Starbucks", address: "1501 Connecticut Ave NW, Washington, DC 20036, USA", at: { latitude: 38.9101, longitude: -77.0437 }, kinds: ["starbucks", ...coffee], phone: "+1 202-555-0177" },
    { id: "qa-starbucks-16th-k", name: "Starbucks", address: "1600 K St NW, Washington, DC 20006, USA", at: { latitude: 38.9060, longitude: -77.0382 }, kinds: ["starbucks", ...coffee], phone: "+1 202-555-0141" },
    { id: "qa-farragut-west-station", name: "Farragut West Station", address: "900 18th St NW, Washington, DC 20006, USA", at: { latitude: 38.9013, longitude: -77.0397 }, kinds: ["metro", "station", "subway"] },
    { id: "qa-1-market-st-sf", name: "1 Market St", address: "1 Market St, San Francisco, CA 94105, USA", at: { latitude: 37.7941, longitude: -122.3951 }, kinds: [] },
  ],
  addresses: [{ id: "qa-address-1150-16th", formatted: "1150 16th St NW, Washington, DC 20036, USA", at: { latitude: 38.9071, longitude: -77.0368 } }],
};

const png = createPngFixture({ width: 256, height: 256, rgba: [236, 240, 244, 255] });
const tileSession = "qa-tile-session";
const speeds: Readonly<Record<string, number>> = { DRIVE: 9, WALK: 1.4, BICYCLE: 4.5, TWO_WHEELER: 9 };

function metersBetween(a: LatLng, b: LatLng): number {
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

const googlePlace = (place: SeededPlace): Record<string, unknown> => ({
  id: place.id, displayName: { text: place.name, languageCode: "en" }, formattedAddress: place.address, location: place.at,
  ...(place.website === undefined ? {} : { websiteUri: place.website }),
  ...(place.phone === undefined ? {} : { internationalPhoneNumber: place.phone }),
  ...(place.hours === undefined ? {} : { regularOpeningHours: { weekdayDescriptions: place.hours } }),
});

function maskedFields(headers: IncomingHttpHeaders, prefix: string): ReadonlySet<string> | undefined {
  const raw = headers["x-goog-fieldmask"];
  const value = typeof raw === "string" ? raw : Array.isArray(raw) ? raw.join(",") : "";
  if (value.trim() === "") return undefined;
  const tokens = value.split(",").map((part) => part.trim()).filter(Boolean);
  if (tokens.length === 0 || tokens.includes("*")) return undefined;
  const fields = new Set<string>();
  for (const token of tokens) {
    const stripped = prefix !== "" && token.startsWith(prefix) ? token.slice(prefix.length) : token;
    const top = stripped.split(".")[0];
    if (top === "*") return undefined;
    if (top) fields.add(top);
  }
  return fields.size > 0 ? fields : undefined;
}

function projectPlace(place: SeededPlace, fields: ReadonlySet<string> | undefined): Record<string, unknown> {
  const full = googlePlace(place);
  if (fields === undefined) return full;
  const projected: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(full)) {
    if (fields.has(k)) projected[k] = v;
  }
  return projected;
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

function searched(seed: MapsSeed, asked: Record<string, unknown>, headers: IncomingHttpHeaders): MapsAnswer {
  const query = typeof asked.textQuery === "string" ? asked.textQuery : "";
  const center = latLngOf(record(record(asked.locationBias).circle).center);
  const found = seed.places.filter((place) => matches(query, place));
  const ranked = asked.rankPreference === "DISTANCE" && center !== undefined ? found.toSorted((a, b) => metersBetween(center, a.at) - metersBetween(center, b.at)) : found;
  const page = typeof asked.pageSize === "number" ? asked.pageSize : 20;
  const fields = maskedFields(headers, "places.");
  return json(200, ranked.length === 0 ? {} : { places: ranked.slice(0, page).map((place) => projectPlace(place, fields)) });
}

function nearby(seed: MapsSeed, asked: Record<string, unknown>, headers: IncomingHttpHeaders): MapsAnswer {
  const circle = record(record(asked.locationRestriction).circle);
  const center = latLngOf(circle.center);
  const radius = typeof circle.radius === "number" ? circle.radius : 0;
  if (center === undefined) return json(400, { error: { code: 400, status: "INVALID_ARGUMENT" } });
  const within = seed.places.filter((place) => metersBetween(center, place.at) <= radius).toSorted((a, b) => metersBetween(center, a.at) - metersBetween(center, b.at));
  const count = typeof asked.maxResultCount === "number" ? asked.maxResultCount : 20;
  const fields = maskedFields(headers, "places.");
  return json(200, within.length === 0 ? {} : { places: within.slice(0, count).map((place) => projectPlace(place, fields)) });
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

function routed(asked: Record<string, unknown>): MapsAnswer {
  const from = latLngOf(record(record(asked.origin).location).latLng);
  const to = latLngOf(record(record(asked.destination).location).latLng);
  const mode = typeof asked.travelMode === "string" ? asked.travelMode : "DRIVE";
  const speed = Object.hasOwn(speeds, mode) ? speeds[mode] : undefined;
  if (from === undefined || to === undefined) return json(400, { error: { code: 400, status: "INVALID_ARGUMENT" } });
  if (speed === undefined) return json(200, {});
  const corner = { latitude: to.latitude, longitude: from.longitude };
  const legs = [metersBetween(from, corner), metersBetween(corner, to)].map(Math.round);
  const distanceMeters = legs[0] + legs[1];
  const northward = to.latitude >= from.latitude ? "north" : "south";
  const turn = (to.longitude >= from.longitude) === (to.latitude >= from.latitude) ? "RIGHT" : "LEFT";
  return json(200, {
    routes: [{
      distanceMeters, duration: `${Math.max(1, Math.round(distanceMeters / speed))}s`, staticDuration: `${Math.max(1, Math.round(distanceMeters / speed))}s`,
      polyline: { encodedPolyline: encodedPolyline([from, corner, to]) },
      legs: [{
        steps: [
          { distanceMeters: legs[0], startLocation: { latLng: from }, navigationInstruction: { maneuver: "DEPART", instructions: `Head ${northward} on 16th St NW` } },
          { distanceMeters: legs[1], startLocation: { latLng: corner }, navigationInstruction: { maneuver: `TURN_${turn}`, instructions: `Turn ${turn.toLowerCase()} onto K St NW` } },
        ],
      }],
    }],
  });
}

export function googleMaps(method: string, url: URL, headers: IncomingHttpHeaders, payload: unknown): MapsAnswer {
  const route = method + " " + url.pathname;
  const asked = record(payload);
  if (route === "POST /places.googleapis.com/v1/places:searchText") return searched(qaMaps, asked, headers);
  if (route === "POST /places.googleapis.com/v1/places:searchNearby") return nearby(qaMaps, asked, headers);
  const detail = /^\/places\.googleapis\.com\/v1\/places\/([^/]+)$/.exec(url.pathname);
  if (method === "GET" && detail !== null) {
    const place = qaMaps.places.find((one) => one.id === decodeURIComponent(detail[1]));
    if (place) return json(200, projectPlace(place, maskedFields(headers, "")));
  }
  if (route === "GET /maps.googleapis.com/maps/api/geocode/json") return geocode(qaMaps, url);
  if (route === "POST /routes.googleapis.com/directions/v2:computeRoutes") return routed(asked);
  if (route === "POST /tile.googleapis.com/v1/createSession") {
    return json(200, { session: tileSession, expiry: String(Math.floor(Date.now() / 1000) + 86_400), tileWidth: 256, tileHeight: 256, imageFormat: "png" });
  }
  if (method === "GET" && /^\/tile\.googleapis\.com\/v1\/2dtiles\/\d+\/\d+\/\d+$/.test(url.pathname)) {
    return url.searchParams.get("session") === tileSession ? { status: 200, type: "image/png", body: png } : json(401, { error: { code: 401, status: "UNAUTHENTICATED" } });
  }
  if (route === "GET /tile.googleapis.com/tile/v1/viewport") return json(200, { copyright: "Map data ©2026 QA", maxZoomRects: [{ maxZoom: 21 }] });
  return json(404, { error: { code: 404, status: "NOT_FOUND" } });
}
