import { matchesHnNumericFilters } from "./wire.ts"
import { type Fixtures, seed, nowMs } from "./fixtures.ts"
import { jsonResponse } from "./http.ts"
import { inferDiscoveryCity, parsePaginationWindow, DISCOVERY_CITIES } from "./cities.ts"

const STARTUP_PREFIXES = ["Meridian", "Harbor", "Canopy", "Foundry", "Loomwork", "Vesper"] as const;
interface EnrichedHnHit {
  readonly objectID: string;
  readonly storyId: number;
  readonly storyTitle: string;
  readonly title: string;
  readonly author: string;
  readonly commentText: string;
  readonly url: string;
  readonly points: number;
  readonly createdAtMs: number;
  readonly city: string;
  readonly threadKind: "hiring" | "seeking" | "story";
}

function buildEnrichedHnEntries(origin:string): EnrichedHnHit[] {
  const out: EnrichedHnHit[] = [];
  let seq = 0;
  for (const city of DISCOVERY_CITIES) {
    const storyTemplates: ReadonlyArray<{
      readonly kind: "hiring" | "seeking" | "story";
      readonly title: string;
      readonly text: string;
      readonly author: string;
    }> = [
      {
        kind: "story",
        title: `Show HN: Local-first AI agent graph for ${city.label} builders (${city.neighborhoods[0]})`,
        text: `Built an open-source multi-agent coordination tool in ${city.label} (${city.neighborhoods[0]}). Hosting a small 6-person builder coffee this week.`,
        author: `demo_${city.code}_showhn_1`,
      },
      {
        kind: "story",
        title: `Ask HN: Anyone in ${city.label} (${city.neighborhoods[1]}) working on applied AI agents or distributed Postgres?`,
        text: `Just relocated to ${city.neighborhoods[1]}, ${city.locationLabel} and looking to meet engineers and technical founders in person.`,
        author: `demo_${city.code}_askhn_2`,
      },
      {
        kind: "hiring",
        title: `Ask HN: Who is hiring? (${city.label})`,
        text: `${STARTUP_PREFIXES[0]} ${city.code.toUpperCase()} | Founding Staff TypeScript / Postgres Engineer | ${city.locationLabel} (${city.neighborhoods[0]}) | ONSITE / HYBRID | Building consent-first coordination infrastructure.`,
        author: `demo_${city.code}_hiring_1`,
      },
      {
        kind: "hiring",
        title: `Ask HN: Who is hiring? (${city.label})`,
        text: `${STARTUP_PREFIXES[1]} Systems | Senior ML & Retrieval Engineer | ${city.locationLabel} (${city.neighborhoods[2]}) | Hybrid | Working on ranking, cold-start matching, and multi-agent evals.`,
        author: `demo_${city.code}_hiring_2`,
      },
      {
        kind: "seeking",
        title: `Ask HN: Who wants to be hired? (${city.label})`,
        text: `Location: ${city.locationLabel} (${city.neighborhoods[1]}) | Technologies: TypeScript, Rust, Postgres, React | Seeking founding engineer or technical cofounder role locally.`,
        author: `demo_${city.code}_seeker_1`,
      },
      {
        kind: "seeking",
        title: `Ask HN: Who wants to be hired? (${city.label})`,
        text: `Location: ${city.locationLabel} (${city.neighborhoods[2]}) | Technologies: Python, PyTorch, LLM evals | Open to staff ML roles or advisory sprints in ${city.label}.`,
        author: `demo_${city.code}_seeker_2`,
      },
    ];
    for (const tpl of storyTemplates) {
      seq += 1;
      const oid = String(43_100_000 + seed * 1000 + seq);
      out.push({
        objectID: oid,
        storyId: 43_000_000 + seq,
        storyTitle: tpl.title,
        title: tpl.title,
        author: tpl.author,
        commentText: tpl.text,
        url: `${origin}/discovery/hn?tags=story_${43_000_000 + seq}`,
        points: 24 + ((seq * 19 + seed * 7) % 180),
        createdAtMs: nowMs - seq * 3_600_000,
        city: city.code,
        threadKind: tpl.kind,
      });
    }
  }
  return out;
}

export function hnDiscovery(url:URL, l2:Fixtures):Response | null {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit") ?? url.searchParams.get("$limit") ?? 10) || 10));

  if (
    path === "/discovery/hn" ||
    path === "/discovery/hn/api/v1/search" ||
    path === "/discovery/hn/api/v1/search_by_date"
  ) {
    const query = (url.searchParams.get("query") ?? "").trim();
    const tagsParam = (url.searchParams.get("tags") ?? "").trim().toLowerCase();
    const numericFilters = (url.searchParams.get("numericFilters") ?? "").trim();
    const paging = parsePaginationWindow(url, {
      defaultLimit: limit,
      zeroIndexedPage: true,
      limitParams: ["hitsPerPage", "per_page", "limit"],
      offsetParams: ["offset"],
      pageParams: ["page"],
    });
    const qLower = query.toLowerCase();
    const isByDate = path.includes("search_by_date");
    const wantsSeeking = qLower.includes("wants to be hired") || qLower.includes("seeking");
    const wantsHiring = qLower.includes("who is hiring") || qLower.includes("hiring");
    const wantsStoryOnly =
      tagsParam.length > 0 &&
      tagsParam.includes("story") &&
      !tagsParam.includes("comment") &&
      !/story_\d+/.test(tagsParam) &&
      !wantsHiring &&
      !wantsSeeking;
    const storyTagMatch = /story_(\d+)/.exec(tagsParam);
    const filterStoryId = storyTagMatch ? Number(storyTagMatch[1]) : null;
    const explicitCity = (url.searchParams.get("city") ?? "").trim().toLowerCase() || inferDiscoveryCity(query) || "";
    const tokens = qLower
      .replace(/who(?:'s| is)? hiring|who wants to be hired|\bor\b|\band\b/g, " ")
      .split(/[\s,"()]+/)
      .filter((t) => t.length >= 2);

    const seededComments = l2.hnComments;
    const enrichedEntries = buildEnrichedHnEntries(url.origin);
    const seenIds = new Set(seededComments.map((c) => c.objectID));
    const combined: EnrichedHnHit[] = [
      ...seededComments,
      ...enrichedEntries.filter((e) => !seenIds.has(e.objectID)),
    ];

    const algoliaEnvelope = (
      hits: Array<Record<string, unknown>>,
      total: number,
    ) => ({
      hits,
      nbHits: total,
      page: paging.page,
      nbPages: Math.max(1, Math.ceil(total / paging.limit)),
      hitsPerPage: paging.limit,
      exhaustiveNbHits: true,
      exhaustiveTypo: true,
      exhaustive: { nbHits: true, typo: true },
      query,
      params: url.search.replace(/^\?/, ""),
      processingTimeMS: 1,
      serverTimeMS: 1,
      processingTimingsMS: { _request: { roundTrip: 1 }, fetch: { query: 1, scanning: 0, total: 1 }, total: 1 },
    });

    if (wantsStoryOnly) {
      const storiesById = new Map<
        number,
        { storyId: number; storyTitle: string; author: string; url: string; city: string; createdAtMs: number; points: number; count: number }
      >();
      for (const c of combined) {
        const prev = storiesById.get(c.storyId);
        if (!prev) {
          storiesById.set(c.storyId, {
            storyId: c.storyId,
            storyTitle: c.threadKind === "story" ? c.title : c.storyTitle,
            author: c.threadKind === "story" ? c.author : "demo_hiring",
            url: c.threadKind === "story" ? c.url : `${url.origin}/discovery/hn?tags=story_${c.storyId}`,
            city: c.city,
            createdAtMs: c.createdAtMs,
            points: c.threadKind === "story" ? c.points : Math.max(100, c.points * 10),
            count: 1,
          });
        } else {
          prev.count += 1;
          if (c.createdAtMs > prev.createdAtMs) prev.createdAtMs = c.createdAtMs;
        }
      }
      const numericFiltered = [...storiesById.values()].filter((s) => matchesHnNumericFilters(s, numericFilters));
      const cityScoped = explicitCity ? numericFiltered.filter((s) => s.city === explicitCity) : numericFiltered;
      const baseStories = cityScoped.length > 0 ? cityScoped : numericFiltered;
      const matchedStories = baseStories.filter((s) =>
        tokens.length === 0 ? true : tokens.some((tok) => `${s.city} ${s.storyTitle} ${s.author}`.toLowerCase().includes(tok)),
      );
      const stories = [...(matchedStories.length > 0 ? matchedStories : baseStories)].sort((a, b) =>
        isByDate ? b.createdAtMs - a.createdAtMs : b.points - a.points,
      );
      const slice = stories.slice(paging.offset, paging.offset + paging.limit);
      const hits = slice.map((s) => {
        const iso = new Date(s.createdAtMs).toISOString();
        return {
          objectID: String(s.storyId),
          story_id: s.storyId,
          title: s.storyTitle,
          author: s.author,
          url: s.url,
          points: s.points,
          num_comments: s.count,
          created_at_i: Math.floor(s.createdAtMs / 1000),
          created_at: iso,
          updated_at: iso,
          _tags: ["story", "ask_hn", `author_${s.author}`, `story_${s.storyId}`],
          _highlightResult: {
            title: { value: s.storyTitle, matchLevel: "full", matchedWords: [] },
            author: { value: s.author, matchLevel: "none", matchedWords: [] },
          },
        };
      });
      return jsonResponse(algoliaEnvelope(hits, stories.length));
    }

    const numericPool = combined.filter((c) => matchesHnNumericFilters(c, numericFilters));
    const byKind = filterStoryId !== null
      ? numericPool.filter((c) => c.storyId === filterStoryId)
      : wantsSeeking
        ? numericPool.filter((c) => c.threadKind === "seeking")
        : wantsHiring
          ? numericPool.filter((c) => c.threadKind === "hiring")
          : numericPool;
    const byCity = explicitCity ? byKind.filter((c) => c.city === explicitCity) : byKind;
    const basePool = byCity.length > 0 ? byCity : byKind;
    const matched = basePool.filter((c) => {
      if (tokens.length === 0) return true;
      const hay = `${c.city} ${c.title} ${c.commentText} ${c.storyTitle} ${c.author}`.toLowerCase();
      return tokens.some((t) => hay.includes(t));
    });
    const fullList = [...(matched.length > 0 ? matched : basePool)].sort((a, b) => {
      if (isByDate) return b.createdAtMs - a.createdAtMs;
      const aSeeded = seenIds.has(a.objectID) ? 1 : 0;
      const bSeeded = seenIds.has(b.objectID) ? 1 : 0;
      if (aSeeded !== bSeeded) return bSeeded - aSeeded;
      return b.points - a.points;
    });
    const chosen = fullList.slice(paging.offset, paging.offset + paging.limit);
    const hits = chosen.map((c) => {
      const iso = new Date(c.createdAtMs).toISOString();
      return {
        objectID: c.objectID,
        story_id: c.storyId,
        story_title: c.storyTitle,
        title: c.title,
        author: c.author,
        comment_text: c.commentText,
        url: c.url,
        points: c.points,
        num_comments: 1,
        children: [c.storyId],
        created_at_i: Math.floor(c.createdAtMs / 1000),
        created_at: iso,
        updated_at: iso,
        _tags: ["comment", `author_${c.author}`, `story_${c.storyId}`],
        _highlightResult: {
          author: { value: c.author, matchLevel: "none", matchedWords: [] },
          title: { value: c.title, matchLevel: "none", matchedWords: [], fullyHighlighted: false },
          story_text: { value: c.commentText, matchLevel: "none", matchedWords: [], fullyHighlighted: false },
          url: { value: c.url, matchLevel: "none", matchedWords: [] },
        },
      };
    });
    return jsonResponse(algoliaEnvelope(hits, fullList.length));
  }

  return null
}
