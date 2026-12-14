import { createFixtureServer } from "../data/fixture-server.ts";
import { fieldMask, metersBetween, openingHours, project, validPlaceId, type LatLng, type OpeningPeriod } from "../data/google-maps.ts";
import { isMarker } from "../data/markers.ts";
import {
  asRecord,
  asString,
  sendJson,
  type EmulatorOptions,
  type RunningEmulator,
} from "vibestack/emulate";

export interface EmulatedPlace {
  readonly id: string;
  readonly displayName: { readonly text: string };
  readonly primaryType: string;
  readonly rating: number;
  readonly userRatingCount: number;
  readonly formattedAddress: string;
  readonly nationalPhoneNumber: string;
  readonly keywords: readonly string[];
  readonly location: LatLng;
  readonly websiteUri?: string;
  readonly hours: readonly OpeningPeriod[];
}

export interface GooglePlacesEmulatorState {
  places: EmulatedPlace[];
  searches: string[];
}

export interface GooglePlacesEmulatorOptions extends EmulatorOptions {
  readonly requireApiKey?: boolean;
}

const weekdays = (open: string, close: string) => [1, 2, 3, 4, 5].map(day => ({ day, open, close }));

function createSeedPlaces(): EmulatedPlace[] {
  return [
    {
      id: "place-riverview-plumbing",
      displayName: { text: "Riverview Plumbing & Drain" },
      primaryType: "plumber",
      rating: 4.9,
      userRatingCount: 284,
      formattedAddress: "120 Riverview Ave, Oakridge, OH 45202",
      nationalPhoneNumber: "(513) 555-0141",
      keywords: ["plumber", "plumbing", "leak", "drain", "pipe", "water", "sink", "toilet"],
      location: { latitude: 39.1031, longitude: -84.5120 },
      hours: weekdays("0800", "1700"),
    },
    {
      id: "place-buckeye-pipes",
      displayName: { text: "Buckeye Heritage Plumbing" },
      primaryType: "plumber",
      rating: 4.7,
      userRatingCount: 162,
      formattedAddress: "842 Cedar Rd, Oakridge, OH 45202",
      nationalPhoneNumber: "(513) 555-0142",
      keywords: ["plumber", "plumbing", "faucet", "drain", "water heater", "pipe", "sink"],
      location: { latitude: 39.1102, longitude: -84.5205 },
      hours: weekdays("0800", "1700"),
      websiteUri: "https://buckeye-heritage-plumbing.example/",
    },
    {
      id: "place-oakridge-electric",
      displayName: { text: "Oakridge Electrical Services" },
      primaryType: "electrician",
      rating: 4.8,
      userRatingCount: 219,
      formattedAddress: "305 Oakridge Blvd, Oakridge, OH 45202",
      nationalPhoneNumber: "(513) 555-0151",
      keywords: ["electrician", "electrical", "outlet", "breaker", "light", "wiring"],
      location: { latitude: 39.1068, longitude: -84.5051 },
      hours: weekdays("0700", "1800"),
      websiteUri: "https://oakridge-electric.example/",
    },
    {
      id: "place-brightline-electric",
      displayName: { text: "Brightline Residential Electric" },
      primaryType: "electrician",
      rating: 4.6,
      userRatingCount: 118,
      formattedAddress: "510 Elm St, Oakridge, OH 45202",
      nationalPhoneNumber: "(513) 555-0152",
      keywords: ["electrician", "electrical", "panel", "switch", "ceiling fan", "wiring"],
      location: { latitude: 39.0989, longitude: -84.5163 },
      hours: weekdays("0700", "1800"),
    },
    {
      id: "place-maple-handyman",
      displayName: { text: "Maple Street Home Repair" },
      primaryType: "handyman",
      rating: 4.7,
      userRatingCount: 193,
      formattedAddress: "418 Maple St, Oakridge, OH 45202",
      nationalPhoneNumber: "(513) 555-0161",
      keywords: ["handyman", "repair", "door", "shelf", "home", "fix", "lock", "grab bar"],
      location: { latitude: 39.1124, longitude: -84.5098 },
      hours: [...weekdays("0800", "1800"), { day: 6, open: "0900", close: "1500" }],
      websiteUri: "https://maple-street-repair.example/",
    },
    {
      id: "place-neighborly-fix",
      displayName: { text: "Neighborly Senior Home Helpers" },
      primaryType: "handyman",
      rating: 4.9,
      userRatingCount: 147,
      formattedAddress: "221 Walnut Ave, Oakridge, OH 45202",
      nationalPhoneNumber: "(513) 555-0162",
      keywords: ["handyman", "repair", "railing", "hinge", "step", "home", "fix"],
      location: { latitude: 39.0957, longitude: -84.5032 },
      hours: [...weekdays("0800", "1800"), { day: 6, open: "0900", close: "1500" }],
    },
    {
      id: "place-comfort-hvac",
      displayName: { text: "Comfort First Heating & Cooling" },
      primaryType: "hvac_contractor",
      rating: 4.8,
      userRatingCount: 311,
      formattedAddress: "600 Sycamore Way, Oakridge, OH 45202",
      nationalPhoneNumber: "(513) 555-0171",
      keywords: ["hvac", "heating", "cooling", "furnace", "air", "ac", "thermostat"],
      location: { latitude: 39.1150, longitude: -84.5240 },
      hours: [0, 1, 2, 3, 4, 5, 6].map(day => ({ day, open: "0700", close: "2100" })),
      websiteUri: "https://comfort-first-hvac.example/",
    },
    {
      id: "place-four-seasons-air",
      displayName: { text: "Four Seasons Furnace & AC" },
      primaryType: "hvac_contractor",
      rating: 4.7,
      userRatingCount: 174,
      formattedAddress: "914 Linden Dr, Oakridge, OH 45202",
      nationalPhoneNumber: "(513) 555-0172",
      keywords: ["hvac", "heating", "cooling", "heat pump", "furnace", "ac", "filter"],
      location: { latitude: 39.0921, longitude: -84.5187 },
      hours: weekdays("0730", "1900"),
    },
  ];
}

const placeTypes = (place: EmulatedPlace) => [place.primaryType, "point_of_interest", "establishment"];
const publicPlace = (place: EmulatedPlace) => ({
  id: place.id, displayName: place.displayName, primaryType: place.primaryType, types: placeTypes(place), rating: place.rating,
  userRatingCount: place.userRatingCount, formattedAddress: place.formattedAddress, nationalPhoneNumber: place.nationalPhoneNumber,
  location: place.location, businessStatus: "OPERATIONAL", ...(place.websiteUri === undefined ? {} : { websiteUri: place.websiteUri }),
  ...openingHours(place.hours, -300), utcOffsetMinutes: -300,
});

const googleError = (code: number, status: string, message: string) => ({ error: { code, message, status } });

function nearby(places: readonly EmulatedPlace[], body: Record<string, unknown> | undefined) {
  const circle = asRecord(asRecord(body?.locationRestriction)?.circle);
  const center = asRecord(circle?.center);
  const radius = circle?.radius;
  const count = body?.maxResultCount ?? 20;
  const types = (name: string) => { const listed = body?.[name]; return Array.isArray(listed) ? listed.filter(type => typeof type === "string") : []; };
  if (typeof center?.latitude !== "number" || typeof center.longitude !== "number" || Math.abs(center.latitude) > 90 || Math.abs(center.longitude) > 180) {
    return googleError(400, "INVALID_ARGUMENT", "locationRestriction.circle.center is required.");
  }
  if (typeof radius !== "number" || !(radius > 0 && radius <= 50_000)) return googleError(400, "INVALID_ARGUMENT", "locationRestriction.circle.radius must be greater than 0 and at most 50000.");
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 20) return googleError(400, "INVALID_ARGUMENT", "maxResultCount must be between 1 and 20, inclusively.");
  const at = { latitude: center.latitude, longitude: center.longitude };
  const [included, primary, excluded] = ["includedTypes", "includedPrimaryTypes", "excludedTypes"].map(types);
  const found = places.filter(place => metersBetween(at, place.location) <= radius &&
    (included.length === 0 || included.some(type => placeTypes(place).includes(type))) &&
    (primary.length === 0 || primary.includes(place.primaryType)) && !excluded.includes(place.primaryType))
    .toSorted((a, b) => body?.rankPreference === "DISTANCE" ? metersBetween(at, a.location) - metersBetween(at, b.location) : b.userRatingCount - a.userRatingCount);
  return found.length === 0 ? {} : { places: found.slice(0, count).map(publicPlace) };
}

const placesRoute = /^(?:GET \/v1\/places\/[^/]+|POST \/v1\/places:(?:searchText|searchNearby))$/;

export async function createGooglePlacesEmulator(
  options: GooglePlacesEmulatorOptions = {},
): Promise<RunningEmulator<GooglePlacesEmulatorState>> {
  const requireApiKey = options.requireApiKey ?? true;

  return createFixtureServer<GooglePlacesEmulatorState>({
    options,
    createInitial: () => ({
      places: createSeedPlaces(),
      searches: [],
    }),
    onRequest: (req, res, ctx) => {
      const detail = req.method === "GET" ? /^\/v1\/places\/([^/]+)$/.exec(req.pathname) : null;
      if (placesRoute.test(req.method + " " + req.pathname)) {
        const { headers } = req;
        const origin = "http://127.0.0.1:" + res.socket?.localPort;
        const marked = (name: string, value: string | undefined) => value === undefined || isMarker("google-places", req.method, req.pathname, name, value);
        const queried = [...req.url.searchParams.keys()].filter(key => /^(?:key|api[_-]?key|token|access_token)$/i.test(key));
        if (headers.host !== origin.slice(7) || (headers.origin && headers.origin !== origin) ||
            headers["sec-fetch-site"] === "cross-site" || headers.cookie !== undefined ||
            headers["x-api-key"] !== undefined || headers["proxy-authorization"] !== undefined ||
            !marked("authorization", headers.authorization) || !marked("x-goog-api-key", headers["x-goog-api-key"]) ||
            queried.some(key => key !== "key" || req.url.searchParams.getAll(key).length !== 1 || !marked("?key", req.url.searchParams.get(key) ?? "")) ||
            (requireApiKey && headers["x-goog-api-key"] === undefined && headers.authorization === undefined && queried.length === 0)) {
          sendJson(res, 403, { error: { code: 403, message: "Use a local fixture marker" } });
          return;
        }
        const mask = fieldMask(headers, req.url, detail ? "" : "places.");
        if (mask === undefined) {
          sendJson(res, 400, googleError(400, "INVALID_ARGUMENT", "FieldMask is a required parameter. See https://cloud.google.com/apis/docs/system-parameters on how to provide it."));
          return;
        }
        const state = ctx.getState();
        if (detail) {
          const place = state.places.find(item => item.id === detail[1]);
          if (!validPlaceId(detail[1])) sendJson(res, 400, googleError(400, "INVALID_ARGUMENT", `Not a valid Place ID: ${JSON.stringify(detail[1])}`));
          else if (place) sendJson(res, 200, project(publicPlace(place), mask));
          else sendJson(res, 404, googleError(404, "NOT_FOUND", "Place not found"));
          return;
        }
        const body = asRecord(req.body);
        if (req.pathname === "/v1/places:searchNearby") {
          const answer = nearby(state.places, body);
          sendJson(res, "error" in answer ? 400 : 200, "error" in answer ? answer : project(answer, mask));
          return;
        }
        const query = (asString(body?.textQuery) ?? "").trim();
        state.searches.push(query);
        const lower = query.toLowerCase();
        const tokens = lower.split(/\s+/).filter(Boolean);
        const matched = tokens.length === 0
          ? state.places
          : state.places.filter((place) => {
              const haystack = `${place.displayName.text} ${place.primaryType} ${place.keywords.join(" ")}`.toLowerCase();
              return tokens.some((token) => haystack.includes(token));
            });
        sendJson(res, 200, matched.length === 0 ? {} : project({ places: matched.map(publicPlace) }, mask));
        return;
      }

      sendJson(res, 404, { error: `Unhandled Google Places route: ${req.method} ${req.pathname}` });
    },
  });
}
