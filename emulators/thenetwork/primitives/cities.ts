import type { City } from "../primitives.ts";

function normText(text: string): string {
  return text.toLowerCase().replace(/['\u2019\u02bc]/g, "").replace(/[^a-z0-9\s/-]+/g, " ").replace(/\s+/g, " ").trim();
}

const cities: { id: City; names: string[]; neighborhoods: string[] }[] = [
  {
    id: "sf",
    names: ["sf", "san francisco", "bay area", "san fran"],
    neighborhoods: [
      "mission district", "mission", "the mission", "valencia", "dolores", "hayes valley", "hayes",
      "civic center", "soma / yerba buena", "soma", "yerba buena", "south of market", "mission bay",
      "embarcadero / fidi", "embarcadero", "fidi sf", "ferry building", "downtown sf", "north beach",
      "telegraph hill", "chinatown sf", "marina / cow hollow", "marina", "cow hollow", "presidio",
      "crissy field", "pac heights", "russian hill / polk", "russian hill", "polk", "polk gulch",
      "nob hill", "lower haight / duboce", "lower haight", "duboce", "duboce triangle",
      "alamo square", "nopa", "haight", "castro / noe valley", "castro", "noe valley", "noe",
      "potrero hill / dogpatch", "potrero", "potrero hill", "dogpatch", "inner sunset / richmond",
      "sunset", "inner sunset", "richmond", "inner richmond", "golden gate park",
      "oakland / temescal", "oakland", "temescal", "lake merritt", "uptown oakland", "rockridge",
      "berkeley", "downtown berkeley", "elmwood",
    ],
  },
  {
    id: "nyc",
    names: ["nyc", "new york city", "new york", "manhattan", "brooklyn", "queens", "bronx"],
    neighborhoods: [
      "flatiron / union square", "flatiron", "union square", "gramercy", "nomad", "west village",
      "greenwich village", "bleecker", "east village", "alphabet city", "st marks", "astor place",
      "lower east side", "les", "chinatown nyc", "two bridges", "soho / nolita", "soho", "nolita",
      "noho", "tribeca", "little italy", "chelsea / meatpacking", "chelsea", "meatpacking",
      "high line", "little island", "midtown west / hudson yards", "midtown nyc",
      "midtown manhattan", "midtown west", "hudson yards", "hells kitchen", "penn station",
      "moynihan", "rockefeller", "financial district / seaport", "fidi nyc", "seaport",
      "battery park", "battery park city", "wall street", "upper west side", "uws", "lincoln center",
      "upper east side", "ues", "yorkville", "harlem / morningside", "harlem", "morningside heights",
      "columbia", "williamsburg", "greenpoint", "bushwick", "domino", "gowanus / park slope",
      "gowanus", "park slope", "carroll gardens", "cobble hill", "boerum hill", "fort greene",
      "prospect heights", "bay ridge / sunset park", "bay ridge", "sunset park", "dyker heights",
      "astoria / lic", "astoria", "long island city", "lic", "sunnyside", "south bronx / mott haven",
      "south bronx", "mott haven", "concourse", "st george / staten island", "staten island",
      "st george",
    ],
  },
  {
    id: "la",
    names: ["la", "los angeles", "socal", "dtla", "hollywood", "santa monica", "silver lake"],
    neighborhoods: [
      "arts district / dtla", "arts district", "downtown la", "little tokyo", "silverlake",
      "echo park", "los feliz", "griffith park", "koreatown", "ktown", "mid-wilshire",
      "west hollywood / fairfax", "west hollywood", "weho", "fairfax", "melrose", "beverly grove",
      "culver city", "culver", "palms", "westside", "brentwood", "venice / abbot kinney", "venice",
      "abbot kinney", "mar vista", "marina del rey", "highland park", "nela", "eagle rock",
      "pasadena",
    ],
  },
  {
    id: "chicago",
    names: ["chicago", "chi", "chicagoland", "windy city", "the loop", "west loop", "wicker park", "logan square"],
    neighborhoods: [
      "loop", "downtown chicago", "millennium park", "riverwalk", "west loop / fulton market",
      "fulton market", "ogilvie", "greektown", "river north", "mag mile", "streeterville",
      "gold coast", "wicker park / bucktown", "bucktown", "ukrainian village", "west town",
      "the 606", "avondale", "humboldt park", "lincoln park", "old town", "depaul", "lakeview",
      "wrigleyville", "boystown", "southport", "north center", "uptown", "andersonville",
      "ravenswood", "balmoral", "hyde park", "uchicago", "kenwood",
    ],
  },
  {
    id: "miami",
    names: ["miami", "mia", "south beach", "sobe", "miami beach", "brickell", "wynwood", "coral gables"],
    neighborhoods: [
      "brickell key", "underline", "downtown / arts entertainment", "downtown miami",
      "arts district miami", "bayfront", "museum park", "design district / midtown",
      "design district", "midtown miami", "coconut grove", "the grove", "grove", "gables",
      "miracle mile", "little havana", "calle ocho", "lincoln road", "mid-beach", "mid beach",
      "faena",
    ],
  },
];

const exact = new Map<string, City>();
const phrases: [RegExp, City][] = [];
for (const city of cities) {
  for (const name of [...city.names, ...city.neighborhoods]) exact.set(name, city.id);
  for (const name of city.names) {
    if (name.length >= 4) phrases.push([new RegExp("\\b" + name + "\\b"), city.id]);
  }
}

export function resolveCity(text: string): City | undefined {
  const query = normText(text);
  return exact.get(query) ?? phrases.find(([pattern]) => pattern.test(query))?.[1];
}
