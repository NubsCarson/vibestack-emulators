import type { Fixtures, SeedCity } from "./fixtures.ts"
import { jsonResponse, numField, strField } from "./http.ts"

function normalizeCity(raw: string): SeedCity | "" {
  const s = raw.trim().toLowerCase();

  const code = /^(nyc|sf|la|chi|mia)(?:\s*,.*)?$/.exec(s)?.[1];
  if (code === "nyc" || s.includes("new york") || s.includes("brooklyn") || s.includes("manhattan")) return "nyc";
  if (code === "sf" || s.includes("san francisco") || s.includes("bay area")) return "sf";
  if (code === "la" || s.includes("los angeles")) return "la";
  if (code === "chi" || s.includes("chicago")) return "chicago";
  if (code === "mia" || s.includes("miami")) return "miami";
  return "";
}

function matchesQuery(haystack: string, query: string): boolean {
  const tokens = query.toLowerCase().split(/[\s,]+/).map((t) => t.trim()).filter((t) => t.length >= 2);
  if (tokens.length === 0) return true;
  const hay = haystack.toLowerCase();
  return tokens.some((t) => hay.includes(t));
}

export function freelanceRequest(method:string, url:URL, body:Record<string,unknown>, l2:Fixtures):Response | null {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path==="/jobs/yc" || path.startsWith("/jobs/yc/")) {
    const sub = path.slice("/jobs/yc".length) || "/";
    if ((sub === "/jobs" || sub === "/v1/jobs" || sub === "/") && method === "GET") {
      const city = normalizeCity(url.searchParams.get("city") ?? "");
      const q = (url.searchParams.get("q") ?? url.searchParams.get("query") ?? url.searchParams.get("role") ?? "").trim();
      const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit") ?? "20") || 20));
      const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);

      const matched = [...l2.ycJobs.values()]
        .filter((j) => (!city || j.city === city || j.remote))
        .filter((j) => matchesQuery(`${j.company} ${j.title} ${j.description} ${j.skills.join(" ")}`, q));
      const jobs = matched.slice((page - 1) * limit, page * limit);

      return jsonResponse({ platform: "ycombinator", jobs, total: matched.length, page });
    }

    return null
  }
  if (path !== "/exchange/upwork" && !path.startsWith("/exchange/upwork/")) return null
  const sub = path.slice("/exchange/upwork".length) || "/";
  if ((sub === "/graphql" || sub.startsWith("/graphql/")) && method === "POST") {
    const queryStr = strField(body, "query", "");
    const variables = (body.variables && typeof body.variables === "object" && !Array.isArray(body.variables)
      ? (body.variables as Record<string, unknown>)
      : {}) as Record<string, unknown>;
    const filterObj = (variables.filter && typeof variables.filter === "object" && !Array.isArray(variables.filter)
      ? (variables.filter as Record<string, unknown>)
      : variables.marketPlaceJobFilter && typeof variables.marketPlaceJobFilter === "object" && !Array.isArray(variables.marketPlaceJobFilter)
        ? (variables.marketPlaceJobFilter as Record<string, unknown>)
        : {}) as Record<string, unknown>;
    const paginationObj = (filterObj.pagination_eq && typeof filterObj.pagination_eq === "object"
      ? (filterObj.pagination_eq as Record<string, unknown>)
      : variables.pagination && typeof variables.pagination === "object"
        ? (variables.pagination as Record<string, unknown>)
        : {}) as Record<string, unknown>;
    const city = normalizeCity(
      strField(filterObj, "city", "") || strField(variables, "city", ""),
    );
    const q = (
      strField(filterObj, "searchExpression_eq", "") ||
      strField(filterObj, "query", "") ||
      strField(variables, "query", "") ||
      strField(variables, "q", "") ||
      strField(variables, "searchExpression", "")
    ).trim();
    const limit = Math.max(
      1,
      Math.min(50, numField(paginationObj, "first", 0) || numField(variables, "first", 0) || numField(variables, "limit", 20)),
    );

    const openJobs = [...l2.upworkJobs.values()].filter((j) => j.status === "open");
    const byCity = openJobs.filter((j) => !city || j.city === city || j.remote);
    const matched = byCity.filter((j) => matchesQuery(`${j.title} ${j.description} ${j.category} ${j.skills.join(" ")}`, q));
    const chosen = matched.slice(0, limit);

    const edges = chosen.map((j) => {
      const amountDollars = Number((j.budgetCents / 100).toFixed(2));
      return {
        node: {
          id: j.id,
          ciphertext: `~01${j.id.replace(/[^a-z0-9]/gi, "").padEnd(16, "0").slice(0, 16)}`,
          title: j.title,
          description: j.description,
          createdDateTime: new Date(j.postedAtMs).toISOString(),
          category: j.category,
          amount: j.budgetType === "fixed" ? { rawValue: String(amountDollars), currency: "USD" } : null,
          hourlyBudgetMin: j.budgetType === "hourly" ? { rawValue: String(amountDollars), currency: "USD" } : null,
          hourlyBudgetMax: j.budgetType === "hourly" ? { rawValue: String(Math.round(amountDollars * 1.25)), currency: "USD" } : null,
          skills: j.skills.map((name) => ({ name })),
          client: { companyName: j.clientName },
          location: { city: j.city },
          url: j.url,
        },
      };
    });

    const connection = { totalCount: matched.length, edges };
    const usesSearchAlias = queryStr.includes("marketplaceJobPostingsSearch");
    return jsonResponse({
      data: usesSearchAlias
        ? { marketplaceJobPostingsSearch: connection, marketplaceJobPostings: connection }
        : { marketplaceJobPostings: connection, marketplaceJobPostingsSearch: connection },
    });
  }

  if ((sub === "/jobs" || sub === "/v1/jobs" || sub === "/api/v1/jobs" || sub === "/") && method === "GET") {
    const city = normalizeCity(url.searchParams.get("city") ?? "");
    const q = (url.searchParams.get("q") ?? url.searchParams.get("query") ?? url.searchParams.get("skills") ?? "").trim();
    const category = (url.searchParams.get("category") ?? "").trim().toLowerCase();
    const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit") ?? "20") || 20));
    const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);

    const matched = [...l2.upworkJobs.values()]
      .filter((j) => j.status === "open")
      .filter((j) => (!city || j.city === city || j.remote))
      .filter((j) => (!category || j.category.toLowerCase() === category))
      .filter((j) => matchesQuery(`${j.title} ${j.description} ${j.category} ${j.skills.join(" ")}`, q));
    const jobs = matched
      .slice((page - 1) * limit, page * limit)
      .map((j) => ({ ...j, summary: j.description }));

    return jsonResponse({ platform: "upwork", jobs, total: matched.length, page });
  }
  return null
}
