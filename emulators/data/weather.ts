import type { ServerResponse } from "node:http";
import { sendJson } from "vibestack/emulate";

const open = {
  places: [
    { name: "San Francisco", admin1: "Central Visayas", country: "Philippines", country_code: "PH", latitude: 10.64, longitude: 124.37, population: 59000 },
    { name: "San Francisco", admin1: "California", country: "United States", country_code: "US", latitude: 37.7749, longitude: -122.4194, population: 864816 },
    { name: "London", admin1: "England", country: "United Kingdom", country_code: "GB", latitude: 51.5085, longitude: -0.1257, population: 8961989 },
  ],
  forecast: {
    timezone: "America/Los_Angeles",
    current: { temperature_2m: 62.4, apparent_temperature: 60.1, relative_humidity_2m: 68, weather_code: 2, wind_speed_10m: 11.2 },
    daily: {
      time: ["2026-12-08", "2026-12-09"],
      weather_code: [2, 61],
      temperature_2m_max: [64.2, 59.8],
      temperature_2m_min: [50.7, 48.2],
      precipitation_probability_max: [10, 75],
    },
  },
};

type Address = Readonly<Record<string, string>>;
type Area = readonly [osm: string, rank: number, kind: string, name: string, lat: string, lon: string, box: readonly [number, number, number, number], address: Address, importance: number, extratags: Address];

const us = { country: "United States", country_code: "us" };
const gb = { country: "United Kingdom", country_code: "gb" };
const ph = { country: "Philippines", country_code: "ph" };
const areas: readonly Area[] = [
  ["R13512345", 16, "town", "San Francisco", "10.6400123", "124.3700456", [10.58, 10.69, 124.31, 124.42], { town: "San Francisco", state: "Central Visayas", ...ph }, 0.45, { population: "59000" }],
  ["R111968", 16, "city", "San Francisco", "37.7749295", "-122.4194155", [37.6403143, 37.9298443, -123.1738249, -122.2817799], { city: "San Francisco", state: "California", "ISO3166-2-lvl4": "US-CA", ...us }, 0.82, { wikidata: "Q62", population: "864816" }],
  ["R65606", 16, "city", "London", "51.5073219", "-0.1276474", [51.2867601, 51.6918741, -0.5103751, 0.3340155], { city: "London", state: "England", "ISO3166-2-lvl4": "GB-ENG", ...gb }, 0.91, { wikidata: "Q84", population: "8961989" }],
  ["R165475", 8, "state", "California", "36.7014631", "-118.755997", [32.5121, 42.0126, -124.6509, -114.1315], { state: "California", "ISO3166-2-lvl4": "US-CA", ...us }, 0.86, { wikidata: "Q99" }],
  ["R58447", 8, "state", "England", "52.5310214", "-1.2649062", [49.8823, 55.8112, -6.4185, 1.7627], { state: "England", "ISO3166-2-lvl4": "GB-ENG", ...gb }, 0.88, { wikidata: "Q21" }],
  ["R3658590", 8, "region", "Central Visayas", "10.0", "123.8", [9.03, 11.32, 122.98, 124.62], { region: "Central Visayas", ...ph }, 0.55, { wikidata: "Q13777" }],
  ["R148838", 4, "country", "United States", "39.7837304", "-100.445882", [24.9493, 49.5904, -125.0011, -66.9326], us, 0.93, { wikidata: "Q30" }],
  ["R62149", 4, "country", "United Kingdom", "54.7023545", "-3.2765753", [49.8823, 60.8606, -8.6493, 1.7627], gb, 0.92, { wikidata: "Q145" }],
  ["R443174", 4, "country", "Philippines", "12.7503486", "122.7312101", [4.2259, 21.3217, 116.7, 126.8072], ph, 0.84, { wikidata: "Q928" }],
];

const osmTypes: Readonly<Record<string, string>> = { N: "node", W: "way", R: "relation" };
const licence = "Data © OpenStreetMap contributors, ODbL 1.0. http://osm.org/copyright";
const nominatimPlaces = areas.map(([osm, rank, kind, name, lat, lon, box, address, importance, extratags], index) => ({
  place_id: index + 1, licence, osm_type: osmTypes[osm[0]], osm_id: Number(osm.slice(1)), lat, lon,
  category: "boundary", type: "administrative", place_rank: rank, importance, addresstype: kind, name,
  display_name: [...new Set(Object.entries(address).filter(([key]) => !key.startsWith("ISO") && key !== "country_code").map(([, value]) => value))].join(", "),
  address, extratags, boundingbox: box.map(String), box,
}));
type NominatimPlace = typeof nominatimPlaces[number];

const met = {
  timeseries: [
    {
      time: "2026-12-09T12:00:00Z",
      data: {
        instant: { details: { air_temperature: 17.0, relative_humidity: 68, wind_speed: 5.0 } },
        next_1_hours: { summary: { symbol_code: "partlycloudy_day" }, details: { precipitation_amount: 0 } },
        next_6_hours: { summary: { symbol_code: "partlycloudy_day" }, details: { precipitation_amount: 0 } },
      },
    },
    {
      time: "2026-12-09T18:00:00Z",
      data: {
        instant: { details: { air_temperature: 11.0, relative_humidity: 74, wind_speed: 4.0 } },
        next_6_hours: { summary: { symbol_code: "fair_night" }, details: { precipitation_amount: 0 } },
      },
    },
    {
      time: "2026-12-10T06:00:00Z",
      data: {
        instant: { details: { air_temperature: 9.0, relative_humidity: 80, wind_speed: 6.0 } },
        next_6_hours: { summary: { symbol_code: "clearsky_night" }, details: { precipitation_amount: 0 } },
      },
    },
    {
      time: "2026-12-10T12:00:00Z",
      data: {
        instant: { details: { air_temperature: 15.0, relative_humidity: 84, wind_speed: 7.0 } },
        next_6_hours: { summary: { symbol_code: "lightrain_day" }, details: { precipitation_amount: 1.4 } },
      },
    },
  ],
};

function matchesNominatimQuery(place: NominatimPlace, query: string): boolean {
  const cleaned = query.trim().toLowerCase();
  if (cleaned === "") return false;
  const tokens = cleaned
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const haystack = [
    place.name,
    place.display_name,
    ...Object.values(place.address),
  ]
    .join(" ")
    .toLowerCase();
  const aliasTokens: Readonly<Record<string, string>> = {
    ca: "california",
    ny: "new york",
    uk: "united kingdom",
    us: "united states",
    usa: "united states",
  };
  return tokens.every((token) => haystack.includes(token) || (Object.hasOwn(aliasTokens, token) && haystack.includes(aliasTokens[token])));
}

function isIdentifyingUserAgent(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 8) return false;
  return !/^(?:node|undici|curl|wget|python|okhttp)/i.test(trimmed);
}

const zoomRanks = [[3, 4], [5, 8], [8, 12], [10, 16], [12, 18], [13, 20], [14, 22], [15, 24], [16, 26], [17, 27], [18, 30]];
const nominatimError = (res: ServerResponse, message: string) => sendJson(res, 400, { error: { code: 400, message } });

const without = (row: Record<string, unknown>, ...names: string[]) => Object.fromEntries(Object.entries(row).filter(([name]) => !names.includes(name)));

function nominatimFormat(places: readonly NominatimPlace[], params: URLSearchParams, addressByDefault: boolean) {
  const format = params.get("format") ?? "jsonv2";
  const flag = (name: string, fallback: boolean) => (params.get(name) ?? (fallback ? "1" : "0")) === "1";
  const rows = places.map(place => ({
    ...without(place, "box", "category", "address", "extratags", "boundingbox"), ...(format === "jsonv2" ? { category: place.category } : { class: place.category }),
    ...(flag("addressdetails", addressByDefault) ? { address: place.address } : {}),
    ...(flag("extratags", false) ? { extratags: place.extratags } : {}),
    ...(flag("namedetails", false) ? { namedetails: { name: place.name } } : {}),
    boundingbox: place.boundingbox,
  }));
  if (format !== "geojson") return rows;
  return { type: "FeatureCollection", licence, features: rows.map((row, index) => ({
    type: "Feature", properties: without(row, "licence", "lat", "lon", "boundingbox"),
    bbox: [places[index].box[2], places[index].box[0], places[index].box[3], places[index].box[1]],
    geometry: { type: "Point", coordinates: [Number(places[index].lon), Number(places[index].lat)] },
  })) };
}

function nominatim(res: ServerResponse, pathname: string, params: URLSearchParams) {
  const format = params.get("format") ?? "jsonv2";
  if (!["json", "jsonv2", "geojson"].includes(format)) return nominatimError(res, "Parameter 'format' must be one of: json, jsonv2, geojson.");
  if (pathname === "/search") {
    const limit = Math.max(1, Math.min(Number(params.get("limit") ?? "10") || 10, 40));
    const q = params.get("q") ?? "";
    const found = nominatimPlaces.filter(place => matchesNominatimQuery(place, q)).toSorted((a, b) => b.importance - a.importance);
    return sendJson(res, 200, nominatimFormat(found.slice(0, limit), params, false));
  }
  if (pathname === "/lookup") {
    const ids = (params.get("osm_ids") ?? "").split(",").map(id => id.trim().toUpperCase()).filter(id => /^[NWR]\d+$/.test(id));
    if (ids.length === 0) return nominatimError(res, "Parameter 'osm_ids' must list ids such as N123,W456,R789.");
    if (ids.length > 50) return nominatimError(res, "Too many object IDs requested; at most 50 are allowed.");
    const found = ids.flatMap(id => nominatimPlaces.filter(place => place.osm_type === osmTypes[id[0]] && place.osm_id === Number(id.slice(1))));
    return sendJson(res, 200, nominatimFormat(found, params, false));
  }
  const [lat, lon] = ["lat", "lon"].map(name => params.get(name)?.trim() || NaN).map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return nominatimError(res, "Parameter 'lat' and 'lon' must be numbers.");
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return nominatimError(res, "Invalid coordinates");
  const zoom = Math.max(0, Math.min(18, Math.round(Number(params.get("zoom") ?? "18")) || 0));
  const rank = zoomRanks.findLast(([level]) => level <= zoom)?.[1] ?? 2;
  const best = nominatimPlaces
    .filter(({ box, place_rank }) => place_rank <= rank && lat >= box[0] && lat <= box[1] && lon >= box[2] && lon <= box[3])
    .toSorted((a, b) => b.place_rank - a.place_rank)[0];
  if (best === undefined) return sendJson(res, 200, { error: "Unable to geocode" });
  const rows = nominatimFormat([best], params, true);
  sendJson(res, 200, Array.isArray(rows) ? rows[0] : rows);
}

export function weather(id: string, res: ServerResponse, method: string, url: URL, agent: string) {
  const { searchParams, pathname } = url;
  if (method !== "GET") return sendJson(res, 405, { error: true, reason: "Method not allowed" });
  if (id !== "open-meteo" && !isIdentifyingUserAgent(agent)) {
    return sendJson(res, 403, { error: "Forbidden: identifying User-Agent header is required" });
  }
  if (id === "open-meteo" && pathname === "/v1/search") {
    const name = searchParams.get("name") ?? "";
    const count = Number(searchParams.get("count") ?? "10");
    if (!Number.isSafeInteger(count) || count < 1) return sendJson(res, 400, { error: true, reason: "Invalid count" });
    const results = open.places.filter(place => place.name.toLowerCase() === name.toLowerCase()).slice(0,count);
    return sendJson(res, 200, results.length ? { results, generationtime_ms: 0.1 } : { generationtime_ms: 0.1 });
  }
  if (id === "nominatim" && ["/search", "/reverse", "/lookup"].includes(pathname)) return nominatim(res, pathname, searchParams);
  const forecast = id === "open-meteo" && pathname === "/v1/forecast";
  if (!forecast && !(id === "met" && pathname === "/weatherapi/locationforecast/2.0/compact")) {
    return sendJson(res, 404, { error: "Not found" });
  }
  const latitude = Number(searchParams.get(forecast ? "latitude" : "lat")?.trim() || NaN);
  const longitude = Number(searchParams.get(forecast ? "longitude" : "lon")?.trim() || NaN);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    return forecast ? sendJson(res, 400, { error: true, reason: "Latitude must be in range of -90 to 90°. Longitude must be in range of -180 to 180°." })
      : sendJson(res, 422, { error: "Invalid lat/lon coordinates" });
  }
  if (forecast) {
    const days = Number(searchParams.get("forecast_days") ?? "7");
    if (!Number.isSafeInteger(days) || days < 1) return sendJson(res, 400, { error: true, reason: "Invalid forecast_days" });
    const { timezone, current } = open.forecast;
    const daily = Object.fromEntries(Object.entries(open.forecast.daily).map(([key, values]) => [key, values.slice(0, days)]));
    return sendJson(res, 200, { latitude, longitude, timezone, current, daily });
  }
  sendJson(res, 200, {
    type: "Feature", geometry: { type: "Point", coordinates: [longitude, latitude, 0] },
    properties: {
      meta: {
        updated_at: "2026-12-09T12:00:00Z",
        units: { air_temperature: "celsius", relative_humidity: "%", wind_speed: "m/s", precipitation_amount: "mm" },
      },
      timeseries: met.timeseries,
    },
  });
}
