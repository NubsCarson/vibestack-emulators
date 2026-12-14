import { seed, nowMs } from "./fixtures.ts"
import { jsonResponse } from "./http.ts"

const NY_PARTS_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function formatNyLocalTimestamp(ms: number): { localIso: string; datePath: string; dateStr: string; timeStr: string } {
  const parts = Object.fromEntries(
    NY_PARTS_FMT.formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
  );
  const year = parts.year ?? "2026";
  const month = parts.month ?? "11";
  const day = parts.day ?? "01";
  const hour = parts.hour === "24" ? "00" : (parts.hour ?? "14");
  const minute = parts.minute ?? "00";
  const second = parts.second ?? "00";
  return {
    localIso: `${year}-${month}-${day}T${hour}:${minute}:${second}.000`,
    datePath: `${year}/${month}/${day}`,
    dateStr: `${year}-${month}-${day}`,
    timeStr: `${hour}:${minute}`,
  };
}

const MUNICIPAL_CITY_COORDS: Readonly<Record<string, string>> = {
  nyc: "40.7308, -73.9973",
  sf: "37.7694, -122.4862",
  la: "34.0837, -118.2702",
  chicago: "41.8826, -87.6226",
  miami: "25.7999, -80.1995",
  austin: "30.2669, -97.7729",
  london: "51.5245, -0.0754",
};

function slugifyParkTitle(title: string, idx: number): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return slug || `park-event-${idx + 1}`;
}

function buildSocrataParkRows(
  origin: string,
  city: string,
  limit: number,
  nowMs: number,
): Array<Record<string, unknown>> {
  const normalized = city.toLowerCase();
  if (!Object.hasOwn(CITY_VENUES,normalized)) return []
  const coords = MUNICIPAL_CITY_COORDS[normalized] ?? MUNICIPAL_CITY_COORDS.nyc!;
  const venues = CITY_VENUES[normalized] ?? CITY_VENUES.nyc!;
  return venues.slice(0, limit).map((v, i) => {
    const startMs = nowMs + (i + 2) * 86_400_000;
    const endMs = startMs + 7_200_000;
    const startFmt = formatNyLocalTimestamp(startMs);
    const endFmt = formatNyLocalTimestamp(endMs);
    const guid = String(910_000 + seed * 100 + i + 1);
    const title = `${v.neighborhood} Community Park Walk & Coffee #${i + 1}`;
    const slug = slugifyParkTitle(title, i);
    const officialUrl = origin+"/municipal/"+normalized+".json#"+slug;
    return {
      guid,
      event_id: `muni_${normalized}_${i + 1}`,
      link: { url: officialUrl },
      title,
      description: `Open to all ages. Free public gathering near ${v.name} in ${v.neighborhood}.`,
      location: v.name,
      parknames: `${v.neighborhood} Public Plaza`,
      location_description: `${v.address} (${v.neighborhood})`,
      starttime: startFmt.localIso,
      endtime: endFmt.localIso,
      date: startFmt.dateStr,
      start_time: startFmt.timeStr,
      end_time: endFmt.timeStr,
      cost_free: "1",
      categories: "Free|Outdoors|Community",
      coordinates: coords,
      all_ages: true,
      city: normalized,
      url: officialUrl,
    };
  });
}

const CITY_VENUES: Record<string, Array<{ name: string; neighborhood: string; address: string; category: string }>> = {
  nyc: [
    { name: "Demo Bleecker Roasters", neighborhood: "West Village", address: "1 Example Plaza", category: "coffee_shop" },
    { name: "Demo Prospect Books & Tea", neighborhood: "Park Slope", address: "1 Example Plaza", category: "bookstore_cafe" },
    { name: "Demo Dimes Square Listening Bar", neighborhood: "Lower East Side", address: "1 Example Plaza", category: "community_space" },
  ],
  sf: [
    { name: "Demo Valencia Foundry Coffee", neighborhood: "Mission", address: "1 Example Plaza", category: "coffee_shop" },
    { name: "Demo North Beach Espresso Club", neighborhood: "North Beach", address: "1 Example Plaza", category: "cafe" },
  ],
  la: [
    { name: "Demo Silver Lake Vinyl Cafe", neighborhood: "Silver Lake", address: "1 Example Plaza", category: "coffee_shop" },
    { name: "Demo Echo Park Listening Room", neighborhood: "Echo Park", address: "1 Example Plaza", category: "community_space" },
  ],
  chicago: [
    { name: "Demo Logan Square Hearth", neighborhood: "Logan Square", address: "1 Example Plaza", category: "cafe" },
    { name: "Demo Wicker Park Press Coffee", neighborhood: "Wicker Park", address: "1 Example Plaza", category: "coffee_shop" },
  ],
  miami: [
    { name: "Demo Wynwood Courtyard Roasters", neighborhood: "Wynwood", address: "1 Example Plaza", category: "coffee_shop" },
    { name: "Demo Brickell Social Espresso", neighborhood: "Brickell", address: "1 Example Plaza", category: "cafe" },
  ],
  austin: [
    { name: "Demo East Sixth Analog Coffee", neighborhood: "East Austin", address: "1 Example Plaza", category: "coffee_shop" },
    { name: "Demo South Congress Book & Brew", neighborhood: "South Congress", address: "1 Example Plaza", category: "bookstore_cafe" },
  ],
  london: [
    { name: "Demo Shoreditch Press Cafe", neighborhood: "Shoreditch", address: "1 Example Plaza", category: "coffee_shop" },
    { name: "Demo Soho Vinyl & Tea", neighborhood: "Soho", address: "1 Example Plaza", category: "community_space" },
  ],
};

export function buildCityOpenDataRows(
  city: string,
  limit: number,
  nowMs: number,
): Array<Record<string, unknown>> {
  const normalized = city.toLowerCase();
  if (!Object.hasOwn(CITY_VENUES,normalized)) return []
  const venues = CITY_VENUES[normalized] ?? CITY_VENUES.nyc!;
  return venues.slice(0, limit).map((v, i) => {
    if (normalized === "nyc") {
      const iso = new Date(nowMs - 86_400_000).toISOString();
      return {
        camis: `NYC-${1000 + i}`,
        dba: v.name,
        boro: v.neighborhood,
        street: v.address,
        zipcode: "10014",
        cuisine_description: v.category,
        grade: "A",
        grade_date: iso,
        record_date: iso,
        inspection_date: iso,
        inspection_type: "Cycle Inspection / Initial Inspection",
        action: "Violations were cited in the following area(s).",
        violation_code: "10F",
        violation_description: "Synthetic test record.",
        critical_flag: "Not Critical",
        score: "8",

      };
    }
    if (normalized === "sf") {
      return {
        business_id: `SF-${1000 + i}`,
        business_name: v.name,
        business_address: v.address,
        business_city: "San Francisco",
        business_postal_code: "94110",

        inspection_score: "96",
      };
    }
    if (normalized === "la") {
      return {
        location_account: `LA-${1000 + i}`,
        dba_name: v.name,
        business_name: v.name,
        street_address: v.address,
        city: "Los Angeles",
        zip_code: "90026",
        primary_naics_description: v.category,
      };
    }
    if (normalized === "chicago") {
      return {
        inspection_id: `CHI-${1000 + i}`,
        license_id: `CHI-LIC-${1000 + i}`,
        dba_name: v.name,
        doing_business_as_name: v.name,
        address: v.address,
        city: "Chicago",
        zip: "60647",
        zip_code: "60647",
        facility_type: v.category,
        license_description: "Tavern / Cafe",
        results: "Pass",
        license_status: "AAI",
      };
    }
    if (normalized === "miami") {
      return {
        permit_id: `MIA-${1000 + i}`,
        business_name: v.name,
        address: v.address,
        city: "Miami",
        zip_code: "33127",
        category: v.category,
      };
    }
    if (normalized === "london") {
      return {
        fhrs_id: `LDN-${1000 + i}`,
        business_name: v.name,
        address_line_1: v.address,
        post_code: "E2 7DP",
        rating_value: "5",
        business_type: v.category,
      };
    }
    return {
      facility_id: `ATX-${1000 + i}`,
      restaurant_name: v.name,
      address: v.address,
      zip_code: "78702",
      score: "95",
    };
  });
}

export function civicRequest(url:URL):Response | null {
  const path = url.pathname
  const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit") ?? url.searchParams.get("$limit") ?? 10) || 10));

  const openDataMatch = /^\/discovery\/opendata\/([^/]+)$/.exec(path);
  if (openDataMatch || path === "/discovery/nyc_open_data") {
    const city = (openDataMatch?.[1] ?? url.searchParams.get("city") ?? "nyc").toLowerCase();
    const rows = buildCityOpenDataRows(city, limit, nowMs);
    return jsonResponse(rows);
  }

  const municipalMatch = /^\/municipal\/([^/]+?)(?:\.json)?$/.exec(path);
  if (municipalMatch) {
    const city = decodeURIComponent(municipalMatch[1]!).toLowerCase();
    const rows = buildSocrataParkRows(url.origin, city, limit, nowMs);
    return jsonResponse(rows);
  }

  if (
    path === "/discovery/nyc-parks" ||
    path === "/discovery/nyc_parks" ||
    path === "/public-events/nyc-parks.json" ||
    path === "/public-events/resource/w3wp-dpdi.json"
  ) {
    const parks = buildSocrataParkRows(url.origin, "nyc", limit, nowMs);
    return jsonResponse(parks);
  }

  if (path === "/discovery/city_open_data") {
    const host = (url.searchParams.get("host") ?? "").toLowerCase();
    const city = host.includes("sfgov")
      ? "sf"
      : host.includes("lacity")
        ? "la"
        : host.includes("chicago")
          ? "chicago"
          : host.includes("austin")
            ? "austin"
            : host.includes("miami")
              ? "miami"
              : host.includes("london")
                ? "london"
                : host.includes("cityofnewyork")
                  ? "nyc"
                  : (url.searchParams.get("city") ?? "sf").toLowerCase();
    const rows = buildCityOpenDataRows(city, limit, nowMs);
    return jsonResponse(rows);
  }

  return null
}
