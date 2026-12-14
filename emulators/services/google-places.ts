import { createFixtureServer } from "../data/fixture-server.ts";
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
}

export interface GooglePlacesEmulatorState {
  places: EmulatedPlace[];
  searches: string[];
}

export interface GooglePlacesEmulatorOptions extends EmulatorOptions {
  readonly requireApiKey?: boolean;
}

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
    },
  ];
}

function projectPlaceByFieldMask(place: EmulatedPlace, fieldMaskHeader: string): Record<string, unknown> {
  const tokens = fieldMaskHeader
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (tokens.includes("*") || tokens.includes("places.*")) {
    return {
      id: place.id,
      displayName: place.displayName,
      primaryType: place.primaryType,
      rating: place.rating,
      userRatingCount: place.userRatingCount,
      formattedAddress: place.formattedAddress,
      nationalPhoneNumber: place.nationalPhoneNumber,
    };
  }
  const fields = new Set(tokens.map((t) => (t.startsWith("places.") ? t.slice("places.".length).split(".")[0] : t.split(".")[0])));
  const out: Record<string, unknown> = {};
  if (fields.has("id")) out.id = place.id;
  if (fields.has("displayName")) out.displayName = place.displayName;
  if (fields.has("primaryType")) out.primaryType = place.primaryType;
  if (fields.has("rating")) out.rating = place.rating;
  if (fields.has("userRatingCount")) out.userRatingCount = place.userRatingCount;
  if (fields.has("formattedAddress")) out.formattedAddress = place.formattedAddress;
  if (fields.has("nationalPhoneNumber")) out.nationalPhoneNumber = place.nationalPhoneNumber;
  return out;
}

const fixtureKeys = new Set(["demo-only", "gplaces-test-key", "places-loopback-key", "places-key", "k_places"]);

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
      const detail = req.method === "GET" && /^\/v1\/places\/([A-Za-z0-9_-]+)$/.exec(req.pathname);
      if (detail || (req.method === "POST" && req.pathname === "/v1/places:searchText")) {
        const apiKey = req.headers["x-goog-api-key"];
        const fieldMask = req.headers["x-goog-fieldmask"];
        const origin = "http://127.0.0.1:" + res.socket?.localPort;
        if (req.headers.host !== origin.slice(7) || (req.headers.origin && req.headers.origin !== origin) ||
            req.headers["sec-fetch-site"] === "cross-site" || req.headers.cookie !== undefined ||
            req.headers["x-api-key"] !== undefined || req.headers["proxy-authorization"] !== undefined ||
            (req.headers.authorization !== undefined && req.headers.authorization !== "Bearer demo-only") ||
            (apiKey === undefined ? requireApiKey : !fixtureKeys.has(apiKey)) ||
            [...req.url.searchParams.keys()].some(key => /^(?:key|api[_-]?key|token|access_token)$/i.test(key))) {
          sendJson(res, 403, { error: { code: 403, message: "Use a local fixture marker" } });
          return;
        }
        if (typeof fieldMask !== "string" || fieldMask.trim() === "") {
          sendJson(res, 400, { error: { code: 400, message: "X-Goog-FieldMask header is required" } });
          return;
        }
        if (detail) {
          const place = ctx.getState().places.find(item => item.id === detail[1]);
          if (place) sendJson(res, 200, projectPlaceByFieldMask(place, fieldMask));
          else sendJson(res, 404, { error: { code: 404, status: "NOT_FOUND", message: "Place not found" } });
          return;
        }
        const body = asRecord(req.body);
        const query = (asString(body?.textQuery) ?? "").trim();
        const state = ctx.getState();
        state.searches.push(query);
        const lower = query.toLowerCase();
        const tokens = lower.split(/\s+/).filter(Boolean);
        const matched = tokens.length === 0
          ? state.places
          : state.places.filter((place) => {
              const haystack = `${place.displayName.text} ${place.primaryType} ${place.keywords.join(" ")}`.toLowerCase();
              return tokens.some((token) => haystack.includes(token));
            });
        sendJson(res, 200, {
          places: matched.map((p) => projectPlaceByFieldMask(p, fieldMask)),
        });
        return;
      }

      sendJson(res, 404, { error: `Unhandled Google Places route: ${req.method} ${req.pathname}` });
    },
  });
}
