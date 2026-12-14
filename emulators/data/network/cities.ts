interface PaginationWindow {
  readonly offset: number;
  readonly limit: number;
  readonly page: number;
}

export function parsePaginationWindow(
  url: URL,
  opts: {
    readonly defaultLimit: number;
    readonly maxLimit?: number;
    readonly zeroIndexedPage?: boolean;
    readonly limitParams?: readonly string[];
    readonly offsetParams?: readonly string[];
    readonly pageParams?: readonly string[];
  },
): PaginationWindow {
  const maxLimit = opts.maxLimit ?? 50;
  let rawLimit: string | null = null;
  for (const key of opts.limitParams ?? ["per_page", "per-page", "limit", "$limit"]) {
    const val = url.searchParams.get(key);
    if (val !== null && val.trim() !== "") {
      rawLimit = val;
      break;
    }
  }
  const parsedLimit = rawLimit !== null ? Number(rawLimit) : opts.defaultLimit;
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0
    ? Math.max(1, Math.min(maxLimit, Math.floor(parsedLimit)))
    : opts.defaultLimit;

  for (const key of opts.offsetParams ?? ["offset", "start", "from"]) {
    const val = url.searchParams.get(key);
    if (val !== null && val.trim() !== "") {
      const parsed = Number(val);
      if (Number.isFinite(parsed) && parsed >= 0) {
        const offset = Math.floor(parsed);
        const pageIndex = Math.floor(offset / limit);
        return { offset, limit, page: opts.zeroIndexedPage ? pageIndex : pageIndex + 1 };
      }
    }
  }

  let rawPage: string | null = null;
  for (const key of opts.pageParams ?? ["page"]) {
    const val = url.searchParams.get(key);
    if (val !== null && val.trim() !== "") {
      rawPage = val;
      break;
    }
  }
  if (rawPage !== null) {
    const parsedPage = Number(rawPage);
    if (Number.isFinite(parsedPage)) {
      const pageIdx = opts.zeroIndexedPage
        ? Math.max(0, Math.floor(parsedPage))
        : Math.max(0, Math.floor(parsedPage) - 1);
      return {
        offset: pageIdx * limit,
        limit,
        page: opts.zeroIndexedPage ? pageIdx : pageIdx + 1,
      };
    }
  }

  return { offset: 0, limit, page: opts.zeroIndexedPage ? 0 : 1 };
}

export function inferDiscoveryCity(haystack: string): string | null {
  const lower = haystack.toLowerCase();
  if (/\b(?:nyc|new\s+york|manhattan|brooklyn|williamsburg|soho|west\s+village|nyu|columbia|cornell\s+tech|i57206974|i78577930|i4405261073)\b|ucnyc/.test(lower)) return "nyc";
  if (/\b(?:sf|san\s+francisco|bay\s+area|mission\s+district|hayes\s+valley|ucsf|stanford|berkeley|i180670191|i97018004)\b|ucsf/.test(lower)) return "sf";
  if (/\b(?:la|los\s+angeles|silver\s+lake|venice|santa\s+monica|ucla|caltech|usc|i161318765|i1174212|i122411786)\b|ucla/.test(lower)) return "la";
  if (/\b(?:chicago|west\s+loop|logan\s+square|river\s+north|uchicago|northwestern|i40347166|i111979921)\b|ucchicago/.test(lower)) return "chicago";
  if (/\b(?:miami|wynwood|brickell|coral\s+gables|umiami|i145608581)\b|ucmiami/.test(lower)) return "miami";
  if (/\b(?:austin|east\s+austin|south\s+congress|zilker|ut\s+austin|i86519309)\b|ucaustin/.test(lower)) return "austin";
  if (/\b(?:london|shoreditch|soho\s+london)\b|uclondon/.test(lower)) return "london";
  if (/\b(?:boston|cambridge)\b|ucboston/.test(lower)) return "boston";
  if (/\b(?:seattle|capitol\s+hill\s+seattle)\b|ucseattle/.test(lower)) return "seattle";
  return null;
}

interface DiscoveryCityMeta {
  readonly code: string;
  readonly label: string;
  readonly state: string;
  readonly stateFullName: string;
  readonly zip: string;
  readonly lat: number;
  readonly lon: number;
  readonly locationLabel: string;
  readonly neighborhoods: readonly [string, string, string];

  readonly institutions: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

export const DISCOVERY_CITIES: readonly DiscoveryCityMeta[] = [
  {
    code: "nyc",
    label: "New York",
    state: "NY",
    stateFullName: "New York",
    zip: "10016",
    lat: 40.7421,
    lon: -73.974,
    locationLabel: "New York, NY",
    neighborhoods: ["West Village", "Williamsburg", "SoHo"],

    institutions: [
      { id: "I57206974", name: "Demo Department of Research" },
      { id: "I78577930", name: "Demo Department of Research" },
      { id: "I4405261073", name: "Demo Department of Research" },
    ],
  },
  {
    code: "sf",
    label: "San Francisco",
    state: "CA",
    stateFullName: "California",
    zip: "94110",
    lat: 37.7631,
    lon: -122.4586,
    locationLabel: "San Francisco, CA",
    neighborhoods: ["Mission", "Hayes Valley", "North Beach"],

    institutions: [
      { id: "I180670191", name: "Demo Department of Research" },
      { id: "I97018004", name: "Demo Department of Research" },
    ],
  },
  {
    code: "la",
    label: "Los Angeles",
    state: "CA",
    stateFullName: "California",
    zip: "90095",
    lat: 34.0662,
    lon: -118.4452,
    locationLabel: "Los Angeles, CA",
    neighborhoods: ["Silver Lake", "Venice", "Echo Park"],

    institutions: [
      { id: "I161318765", name: "Demo Department of Research" },
      { id: "I1174212", name: "Demo Department of Research" },
      { id: "I122411786", name: "Demo Department of Research" },
    ],
  },
  {
    code: "chicago",
    label: "Chicago",
    state: "IL",
    stateFullName: "Illinois",
    zip: "60611",
    lat: 41.8947,
    lon: -87.6213,
    locationLabel: "Chicago, IL",
    neighborhoods: ["West Loop", "Logan Square", "River North"],

    institutions: [
      { id: "I40347166", name: "Demo Department of Research" },
      { id: "I111979921", name: "Demo Department of Research" },
    ],
  },
  {
    code: "miami",
    label: "Miami",
    state: "FL",
    stateFullName: "Florida",
    zip: "33136",
    lat: 25.7905,
    lon: -80.2102,
    locationLabel: "Miami, FL",
    neighborhoods: ["Wynwood", "Brickell", "Coconut Grove"],

    institutions: [
      { id: "I145608581", name: "Demo Department of Research" },
    ],
  },
  {
    code: "austin",
    label: "Austin",
    state: "TX",
    stateFullName: "Texas",
    zip: "78712",
    lat: 30.2747,
    lon: -97.7341,
    locationLabel: "Austin, TX",
    neighborhoods: ["East Austin", "South Congress", "Zilker"],

    institutions: [
      { id: "I86519309", name: "Demo Department of Research" },
    ],
  },
];

export const DISCOVERY_CITY_BY_CODE = new Map(DISCOVERY_CITIES.map((c) => [c.code, c]));
