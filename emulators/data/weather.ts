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

const met = {
  places: [
    {
      place_id: 1,
      lat: "10.6400123",
      lon: "124.3700456",
      name: "San Francisco",
      display_name: "San Francisco, Central Visayas, Philippines",
      importance: 0.45,
      address: { city: "San Francisco", state: "Central Visayas", country: "Philippines", country_code: "ph" },
    },
    {
      place_id: 2,
      lat: "37.7749295",
      lon: "-122.4194155",
      name: "San Francisco",
      display_name: "San Francisco, California, United States",
      importance: 0.82,
      address: { city: "San Francisco", state: "California", country: "United States", country_code: "us" },
    },
    {
      place_id: 3,
      lat: "51.5073219",
      lon: "-0.1276474",
      name: "London",
      display_name: "London, England, United Kingdom",
      importance: 0.91,
      address: { city: "London", state: "England", country: "United Kingdom", country_code: "gb" },
    },
  ],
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

function matchesNominatimQuery(place: typeof met.places[number], query: string): boolean {
  const cleaned = query.trim().toLowerCase();
  if (cleaned === "") return false;
  const tokens = cleaned
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const haystack = [
    place.name,
    place.display_name,
    place.address.city ?? "",
    place.address.state ?? "",
    place.address.country,
    place.address.country_code,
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
  if (id === "nominatim" && pathname === "/search") {
    const q = searchParams.get("q") ?? "";
    const limit = Math.max(1, Math.min(Number(searchParams.get("limit") ?? "8") || 8, 20));
    return sendJson(res, 200, met.places.filter(place => matchesNominatimQuery(place, q)).slice(0, limit));
  }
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
