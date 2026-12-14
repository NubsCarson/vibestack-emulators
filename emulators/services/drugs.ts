import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asNumber, asRecord, sendJson, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { isLoopbackHost } from "./shared.ts";

type Concept = { readonly rxcui: string; readonly name: string; readonly tty: string; readonly family: string; readonly key: string };
type Label = Record<string, unknown>;

export interface DrugLookupState {
  requests: number;
  lastQuery: string | null;
}

const FAMILIES: Readonly<Record<string, readonly (readonly [string, string, string])[]>> = {
  ibuprofen: [["5640", "ibuprofen", "IN"], ["315431", "ibuprofen 200 MG", "SCDC"], ["316074", "ibuprofen 600 MG", "SCDC"],
    ["371327", "ibuprofen Oral Tablet", "SCDF"], ["310965", "ibuprofen 200 MG Oral Tablet", "SCD"], ["197806", "ibuprofen 600 MG Oral Tablet", "SCD"]],
  acetaminophen: [["161", "acetaminophen", "IN"], ["315266", "acetaminophen 500 MG", "SCDC"], ["315261", "acetaminophen 325 MG", "SCDC"],
    ["370136", "acetaminophen Oral Tablet", "SCDF"], ["198440", "acetaminophen 500 MG Oral Tablet", "SCD"], ["313782", "acetaminophen 325 MG Oral Tablet", "SCD"]],
  metformin: [["6809", "metformin", "IN"], ["235743", "metformin hydrochloride", "PIN"], ["316255", "metformin hydrochloride 500 MG", "SCDC"],
    ["372804", "metformin hydrochloride Oral Tablet", "SCDF"], ["861007", "metformin hydrochloride 500 MG Oral Tablet", "SCD"],
    ["861004", "metformin hydrochloride 1000 MG Oral Tablet", "SCD"]],
  lisinopril: [["29046", "lisinopril", "IN"], ["316151", "lisinopril 10 MG", "SCDC"], ["373444", "lisinopril Oral Tablet", "SCDF"],
    ["314076", "lisinopril 10 MG Oral Tablet", "SCD"], ["314077", "lisinopril 20 MG Oral Tablet", "SCD"]],
  atorvastatin: [["83367", "atorvastatin", "IN"], ["83366", "atorvastatin calcium", "PIN"], ["597966", "atorvastatin 20 MG", "SCDC"],
    ["369991", "atorvastatin Oral Tablet", "SCDF"], ["617310", "atorvastatin 20 MG Oral Tablet", "SCD"]],
  amoxicillin: [["723", "amoxicillin", "IN"], ["315974", "amoxicillin 500 MG", "SCDC"], ["370561", "amoxicillin Oral Capsule", "SCDF"],
    ["308191", "amoxicillin 500 MG Oral Capsule", "SCD"]],
};
const DOSE_FORMS = { "317541": "Oral Tablet", "316965": "Oral Capsule" } as const;
const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
const CONCEPTS: readonly Concept[] = Object.entries(FAMILIES).flatMap(([family, list]) => list.map(([rxcui, name, tty]) => ({ rxcui, name, tty, family, key: normalize(name) })));
const RELATED_TTYS = ["BN", "BPCK", "DF", "DFG", "GPCK", "IN", "MIN", "PIN", "SBD", "SBDC", "SBDF", "SBDFP", "SBDG", "SCD", "SCDC", "SCDF", "SCDFP", "SCDG"];

const properties = (c: Pick<Concept, "rxcui" | "name" | "tty">) => ({ rxcui: c.rxcui, name: c.name, synonym: "", tty: c.tty, language: "ENG", suppress: "N", umlscui: "" });
const forms = (family: string) => Object.entries(DOSE_FORMS)
  .filter(([, name]) => CONCEPTS.some((c) => c.family === family && c.name.endsWith(name)))
  .map(([rxcui, name]) => ({ rxcui, name, tty: "DF" }));

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] ?? 0;
}

const similarity = (a: string, b: string) => 1 - distance(a, b) / Math.max(a.length, b.length, 1);
const tokens = (text: string) => text.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean);

function rxnav(req: ParsedRequest, res: ServerResponse) {
  const q = req.query;
  const missing = (name: string) => sendJson(res, 400, { error: `Required parameter '${name}' is missing` });
  if (req.method !== "GET") return sendJson(res, 405, { error: "Method Not Allowed" });
  if (req.pathname === "/REST/rxcui.json") {
    if (!q.name) return missing("name");
    const search = q.search ?? "0";
    if (!["0", "1", "2", "9"].includes(search)) return sendJson(res, 400, { error: "search must be 0, 1, 2 or 9" });
    const wanted = normalize(q.name);
    const exact = CONCEPTS.filter((c) => c.key === wanted);
    const found = exact.length > 0 || search === "0" || search === "1" ? exact
      : CONCEPTS.filter((c) => similarity(c.key, wanted) >= 0.75).sort((a, b) => similarity(b.key, wanted) - similarity(a.key, wanted)).slice(0, 1);
    return sendJson(res, 200, { idGroup: { name: q.name, ...(found.length > 0 ? { rxnormId: found.map((c) => c.rxcui) } : {}) } });
  }
  if (req.pathname === "/REST/drugs.json") {
    if (!q.name) return missing("name");
    const wanted = normalize(q.name);
    const family = CONCEPTS.find((c) => c.key === wanted)?.family;
    if (!family) return sendJson(res, 200, { drugGroup: { name: null } });
    const scds = CONCEPTS.filter((c) => c.family === family && c.tty === "SCD");
    const scd = scds.some((c) => c.key === wanted) ? scds.filter((c) => c.key === wanted) : scds;
    return sendJson(res, 200, { drugGroup: { name: q.name, conceptGroup: [{ tty: "SBD" }, { tty: "SCD", conceptProperties: scd.map(properties) }] } });
  }
  if (req.pathname === "/REST/approximateTerm.json") {
    if (!q.term) return missing("term");
    const max = q.maxEntries === undefined ? 20 : asNumber(q.maxEntries);
    if (max === undefined || !Number.isInteger(max) || max < 1) return sendJson(res, 400, { error: "maxEntries must be a positive integer" });
    const wanted = normalize(q.term);
    const ranked = CONCEPTS.map((c) => ({ c, score: Math.max(similarity(c.key, wanted), c.key.startsWith(wanted) ? 0.9 : 0) }))
      .filter((x) => x.score >= 0.5).sort((a, b) => b.score - a.score || a.c.name.length - b.c.name.length).slice(0, max);
    return sendJson(res, 200, { approximateGroup: { inputTerm: null, ...(ranked.length > 0 ? { candidate: ranked.map(({ c, score }, i) => ({
      rxcui: c.rxcui, rxaui: String(9000000 + CONCEPTS.indexOf(c)), score: (score * 10).toFixed(2), rank: String(i + 1), name: c.name, source: "RXNORM",
    })) } : {}) } });
  }
  if (req.pathname === "/REST/spellingsuggestions.json") {
    if (!q.name) return missing("name");
    const wanted = normalize(q.name);
    const suggestion = CONCEPTS.filter((c) => ["IN", "PIN"].includes(c.tty) && c.key !== wanted && distance(c.key, wanted) <= Math.max(2, Math.floor(c.name.length / 4)))
      .map((c) => c.name);
    return sendJson(res, 200, { suggestionGroup: { name: q.name, suggestionList: suggestion.length > 0 ? { suggestion } : null } });
  }
  const concept = /^\/REST\/rxcui\/(\d+)\/(allrelated|properties|ndcs)\.json$/.exec(req.pathname);
  if (!concept) return sendJson(res, 404, { error: "Not Found" });
  const [, rxcui = "", resource] = concept;
  const found = CONCEPTS.find((c) => c.rxcui === rxcui);
  if (resource === "properties") return sendJson(res, 200, found ? { properties: properties(found) } : {});
  if (resource === "ndcs") {
    const ndc = LABELS.filter((l) => found && asArray(l, "openfda.rxcui").includes(found.rxcui))
      .flatMap((l) => asArray(l, "openfda.package_ndc")).map((code) => code.split("-").map((part, i) => part.padStart([5, 4, 2][i] ?? 0, "0")).join(""));
    return sendJson(res, 200, { ndcGroup: { rxcui: null, ndcList: ndc.length > 0 ? { ndc } : {} } });
  }
  const related = found ? [...CONCEPTS.filter((c) => c.family === found.family), ...forms(found.family)] : [];
  return sendJson(res, 200, { allRelatedGroup: { rxcui, conceptGroup: RELATED_TTYS.map((tty) => {
    const list = related.filter((c) => c.tty === tty);
    return list.length > 0 ? { tty, conceptProperties: list.map(properties) } : { tty };
  }) } });
}

const OTC_TEXT = {
  ibuprofen: ["Relieves pain and lowers fever (NSAID)", "eases everyday aches such as headache, toothache, back and muscle soreness and cold discomfort, and brings a fever down for a short time",
    "Ages 12 and up: swallow 1 tablet with water every 4 to 6 hours as needed. A second tablet may be taken if 1 does not help. Limit: 6 tablets in any 24-hour period unless a clinician advises otherwise.",
    "Stomach bleeding: as an NSAID, this medicine can cause serious bleeding in the stomach. Your risk goes up past age 60, with 3 or more alcoholic drinks a day, or alongside blood-thinning medicines."],
  acetaminophen: ["Relieves pain and lowers fever", "eases headache, muscle and back soreness and cold discomfort for a short time, and brings a fever down",
    "Ages 12 and up: take 2 caplets every 6 hours as needed. Limit: 6 caplets in any 24-hour period unless a clinician advises otherwise.",
    "Liver: this medicine contains acetaminophen. Going over the daily limit, combining it with other acetaminophen products, or having 3 or more alcoholic drinks a day while using it can seriously harm the liver."],
} as const;

const RX_TEXT = {
  metformin: ["a biguanide glucose-lowering agent", "together with diet and physical activity to help adults with type 2 diabetes mellitus control blood glucose",
    "Begin at 500 mg by mouth twice daily with food. Raise the daily dose by 500 mg no more than once a week as tolerated, to a ceiling of 2,000 mg per day.",
    "Severe kidney impairment, metabolic acidosis of any duration, or a known allergy to metformin.",
    "Lactic acidosis: metformin can bring on lactic acidosis, which may be fatal. The risk is greater with poor kidney function, iodinated contrast studies, surgery, low-oxygen conditions and heavy alcohol use."],
  lisinopril: ["an angiotensin converting enzyme (ACE) inhibitor", "to lower blood pressure in adults and in children aged 6 and older with hypertension",
    "For hypertension begin with 10 mg once a day, then titrate to the blood pressure reached; most patients settle on 20 to 40 mg once a day.",
    "Prior angioedema, whether linked to an earlier ACE inhibitor or hereditary or idiopathic, and use together with aliskiren in patients who have diabetes.",
    "Fetal toxicity: stop this medicine once pregnancy is confirmed. Medicines acting on the renin-angiotensin system can harm or kill an unborn baby."],
  atorvastatin: ["an HMG-CoA reductase inhibitor (statin)", "with diet to lower LDL-C in adults with primary hyperlipidemia, and to lower the chance of heart attack and stroke in adults at elevated risk",
    "Begin with 10 mg or 20 mg once a day at any hour, with or without a meal. Doses run from 10 mg to 80 mg once a day.",
    "Acute liver failure, decompensated cirrhosis, or a known allergy to atorvastatin or any inactive ingredient.", ""],
  amoxicillin: ["a penicillin-class antibacterial", "to treat ear, nose, throat, urinary tract, skin and lower respiratory infections caused by bacteria that respond to it",
    "Adults take 250 mg three times a day or 500 mg twice a day, depending on where the infection is and how severe it is, with food.",
    "A previous serious allergic reaction to amoxicillin or to any other beta-lactam antibiotic.", ""],
} as const;

const PRODUCTS: readonly (readonly [string, string, string, string, string, string])[] = [
  ["ibuprofen", "310965", "Ibuprofen", "Example Health Supply Co.", "72001-101", "20251104"],
  ["ibuprofen", "310965", "Pain Reliever IB", "Lumen Bay Wellness LLC", "72002-214", "20250612"],
  ["acetaminophen", "198440", "Extra Strength Pain Reliever", "Example Health Supply Co.", "72001-305", "20250918"],
  ["metformin", "861007", "Metformin Hydrochloride", "Example Generics LLC", "72003-500", "20251020"],
  ["lisinopril", "314076", "Lisinopril", "Example Generics LLC", "72003-610", "20250301"],
  ["atorvastatin", "617310", "Atorvastatin Calcium", "Cedar Hollow Laboratories Inc.", "72004-020", "20241115"],
  ["amoxicillin", "308191", "Amoxicillin", "Cedar Hollow Laboratories Inc.", "72004-500", "20250707"],
];

const uuid = (seed: string) => {
  const h = createHash("sha256").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

const LABELS: readonly Label[] = PRODUCTS.map(([family, rxcui, brand, maker, ndc, effective], index) => {
  const scd = CONCEPTS.find((c) => c.rxcui === rxcui);
  const strength = /\d+ MG/.exec(scd?.name ?? "")?.[0].replace(" MG", " mg") ?? "";
  const form = scd?.name.endsWith("Capsule") ? "capsule" : "tablet";
  const substance = (CONCEPTS.find((c) => c.family === family && c.tty === "PIN") ?? CONCEPTS.find((c) => c.family === family && c.tty === "IN"))?.name ?? family;
  const id = uuid(`label:${String(index)}`);
  const set_id = uuid(`set:${String(index)}`);
  const otc = family === "ibuprofen" || family === "acetaminophen";
  const openfda = {
    brand_name: [brand], generic_name: [substance.toUpperCase()], manufacturer_name: [maker], product_ndc: [ndc], package_ndc: [`${ndc}-01`, `${ndc}-02`],
    product_type: [otc ? "HUMAN OTC DRUG" : "HUMAN PRESCRIPTION DRUG"], route: ["ORAL"], substance_name: [substance.toUpperCase()], rxcui: [rxcui],
    spl_id: [id], spl_set_id: [set_id], is_original_packager: [true], ...(otc ? {} : { application_number: [`ANDA99${String(1000 + index * 7).padStart(4, "0")}`] }),
  };
  const base = { effective_time: effective, version: String(2 + (index % 4)), id, set_id, openfda,
    package_label_principal_display_panel: [`NDC ${ndc}-01 ${brand} ${strength} ${form}s. Synthetic emulator label for ${maker}.`] };
  if (family === "ibuprofen" || family === "acetaminophen") {
    const [purpose, uses, directions, warning] = OTC_TEXT[family];
    return { ...base, spl_product_data_elements: [`${brand} ${substance} ${substance.toUpperCase()}`],
      active_ingredient: [`Active ingredient (in each ${form}) ${substance} ${strength}`], purpose: [`Purpose ${purpose}`],
      indications_and_usage: [`Uses ${uses}`], warnings: [`Warnings ${warning}`], do_not_use: [`Do not use if ${substance} or another pain or fever medicine has ever caused you an allergic reaction.`],
      stop_use: ["Stop taking this and talk to a clinician if pain lasts beyond 10 days or fever beyond 3 days, or if either gets worse."],
      keep_out_of_reach_of_children: ["Store where children cannot reach it. If too much is swallowed, seek medical help or call a poison center at once."],
      dosage_and_administration: [`Directions ${directions}`], inactive_ingredient: ["Inactive ingredients colloidal silicon dioxide, corn starch, microcrystalline cellulose, stearic acid"],
      questions: ["Questions or comments? Call 1-555-0100 (synthetic emulator number)."] };
  }
  const [kind, indication, dosing, contraindication, boxed] = RX_TEXT[family as keyof typeof RX_TEXT];
  return { ...base, spl_product_data_elements: [`${substance} ${substance.toUpperCase()}`],
    description: [`${substance} ${form}s, ${strength}, for oral use contain ${substance}, ${kind}.`],
    indications_and_usage: [`1 INDICATIONS AND USAGE ${substance} is ${kind} indicated ${indication}.`],
    dosage_and_administration: [`2 DOSAGE AND ADMINISTRATION ${dosing}`], contraindications: [`4 CONTRAINDICATIONS ${contraindication}`],
    adverse_reactions: [`6 ADVERSE REACTIONS The most common adverse reactions reported in synthetic trial summaries for ${substance} were headache, nausea and dizziness.`],
    ...(boxed ? { boxed_warning: [`WARNING: ${boxed}`] } : {}) };
});

function fieldValues(record: unknown, path: string): unknown[] {
  if (Array.isArray(record)) return record.flatMap((item) => fieldValues(item, path));
  if (path === "") return [record];
  const [head = "", ...rest] = path.split(".");
  const next = asRecord(record)?.[head];
  return next === undefined ? [] : fieldValues(next, rest.join("."));
}

const asArray = (record: Label, path: string) => fieldValues(record, path).map(String);
const allText = (record: unknown): string[] =>
  Array.isArray(record) ? record.flatMap(allText) : asRecord(record) ? Object.values(record as object).flatMap(allText) : [String(record)];

const SYNTAX = "Syntax error in search parameter";
type Clause = { readonly path?: string; readonly kind: "exists" | "missing" | "exact" | "range" | "text" | "prefix"; readonly terms: readonly string[] };

function parseClause(clause: string): Clause | undefined {
  if (clause.endsWith(":")) return undefined;
  const colon = /^([A-Za-z_][\w.]*):(.+)$/.exec(clause);
  const field = colon?.[1];
  const raw = colon ? colon[2] ?? "" : clause;
  if (field === "_exists_" || field === "_missing_") return { path: raw, kind: field === "_exists_" ? "exists" : "missing", terms: [] };
  const range = /^\[(\S+) TO (\S+)\]$/.exec(raw);
  if (raw.startsWith("[")) return range ? { path: field, kind: "range", terms: [range[1] ?? "", range[2] ?? ""] } : undefined;
  const quoted = /^"([^"]*)"$/.exec(raw);
  if (raw.includes('"') && !quoted) return undefined;
  const text = quoted ? quoted[1] ?? "" : raw;
  const wildcard = !quoted && /[*?]/.test(text);
  if (field?.endsWith(".exact")) return wildcard ? undefined : { path: field.slice(0, -6), kind: "exact", terms: [text] };
  const terms = tokens(text);
  if (wildcard) return /^[^*?]+\*$/.test(text) && terms.length === 1 ? { path: field, kind: "prefix", terms } : undefined;
  return terms.length > 0 ? { path: field, kind: "text", terms } : undefined;
}

function matches(record: Label, { path, kind, terms }: Clause): boolean {
  const values = path ? fieldValues(record, path).map(String) : allText(record);
  if (kind === "exists" || kind === "missing") return (values.length > 0) === (kind === "exists");
  if (kind === "exact") return values.includes(terms[0] ?? "");
  if (kind === "range") return values.some((v) => v >= (terms[0] ?? "") && v <= (terms[1] ?? ""));
  if (kind === "prefix") return values.some((value) => tokens(value).some((have) => have.startsWith(terms[0] ?? "")));
  return values.some((value) => {
    const have = tokens(value);
    return have.some((_, i) => terms.every((w, j) => have[i + j] === w));
  });
}

function search(records: readonly Label[], expression: string): readonly Label[] | undefined {
  type Test = (record: Label) => boolean;
  const parts = expression.match(/[()]|(?:[^\s"[()]+|"[^"]*"?|\[[^\]]*\]?)+/g) ?? [];
  let at = 0;
  function unary(): Test | undefined {
    const part = parts[at++];
    if (part === "NOT") {
      const inner = unary();
      return inner && ((record) => !inner(record));
    }
    if (part === "(") {
      const inner = any();
      return parts[at++] === ")" ? inner : undefined;
    }
    const clause = part === undefined || [")", "AND", "OR"].includes(part) ? undefined : parseClause(part);
    return clause && ((record) => matches(record, clause));
  }
  function all(): Test | undefined {
    const items: Test[] = [];
    for (;;) {
      const item = unary();
      if (!item) return undefined;
      items.push(item);
      if (parts[at] !== "AND") break;
      at += 1;
    }
    return (record) => items.every((item) => item(record));
  }
  function any(): Test | undefined {
    const [wanted, excluded]: [Test[], Test[]] = [[], []];
    do {
      if (parts[at] === "OR" && wanted.length + excluded.length > 0) at += 1;
      const negated = parts[at] === "NOT";
      const item = all();
      if (!item) return undefined;
      (negated ? excluded : wanted).push(item);
    } while (at < parts.length && parts[at] !== ")");
    return (record) => (wanted.length === 0 || wanted.some((item) => item(record))) && excluded.every((item) => item(record));
  }
  const test = parts.length > 0 ? any() : undefined;
  return test && at === parts.length ? records.filter(test) : undefined;
}

function openFda(req: ParsedRequest, res: ServerResponse) {
  const bad = (message: string) => sendJson(res, 400, { error: { code: "BAD_REQUEST", message } });
  const none = () => sendJson(res, 404, { error: { code: "NOT_FOUND", message: "No matches found!" } });
  if (req.method !== "GET") return sendJson(res, 405, { error: { code: "METHOD_NOT_ALLOWED", message: "Only GET requests are supported." } });
  if (req.pathname !== "/drug/label.json") return none();
  const q = req.query;
  const integer = (name: string, fallback: number) => {
    const value = q[name] === undefined ? fallback : asNumber(q[name]);
    return value !== undefined && Number.isInteger(value) && value >= 0 ? value : undefined;
  };
  const counting = q.count !== undefined;
  const limit = integer("limit", counting ? 100 : 1);
  const skip = integer("skip", 0);
  if (limit === undefined) return bad(`Invalid limit parameter: ${q.limit ?? ""}`);
  if (skip === undefined) return bad(`Invalid skip parameter: ${q.skip ?? ""}`);
  if (limit > 1000) return bad("Limit cannot exceed 1000 results for search requests. Use the skip or search_after param to get additional results.");
  if (skip > 25000) return bad("Skip value must 25000 or less.");
  const matched = q.search === undefined || q.search.trim() === "" ? LABELS : search(LABELS, q.search);
  if (!matched) return bad(SYNTAX);
  const meta = { disclaimer: "Do not rely on openFDA to make decisions regarding medical care. This emulator serves synthetic labels only.",
    terms: "https://open.fda.gov/terms/", license: "https://open.fda.gov/license/", last_updated: "2026-12-01" };
  if (counting) {
    const field = q.count ?? "";
    const exact = field.endsWith(".exact");
    const counts = new Map<string, number>();
    for (const record of matched) {
      const terms = new Set(fieldValues(record, exact ? field.slice(0, -6) : field).flatMap((v) => (exact ? [String(v)] : tokens(String(v)))));
      for (const term of terms) counts.set(term, (counts.get(term) ?? 0) + 1);
    }
    const results = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([term, count]) => ({ term, count }));
    return results.length > 0 ? sendJson(res, 200, { meta, results }) : none();
  }
  const [sortField, direction = "asc"] = (q.sort ?? "").split(":");
  if (q.sort !== undefined && (!sortField || !["asc", "desc"].includes(direction))) return bad(`Invalid sort parameter: ${q.sort}`);
  const ordered = sortField ? [...matched].sort((a, b) => {
    const [x = "", y = ""] = [String(fieldValues(a, sortField)[0] ?? ""), String(fieldValues(b, sortField)[0] ?? "")];
    return direction === "desc" ? y.localeCompare(x) : x.localeCompare(y);
  }) : matched;
  const results = ordered.slice(skip, skip + limit);
  if (results.length === 0) return none();
  sendJson(res, 200, { meta: { ...meta, results: { skip, limit, total: matched.length } }, results });
}

function drugServer(serve: (req: ParsedRequest, res: ServerResponse) => void, service: string, refuse: (res: ServerResponse) => void) {
  return (options: EmulatorOptions = {}): Promise<RunningEmulator<DrugLookupState>> => createFixtureServer<DrugLookupState>({
    options,
    createInitial: () => ({ requests: 0, lastQuery: null }),
    onRequest: (req, res, ctx) => {
      if (!isLoopbackHost(req, res)) return sendJson(res, 403, { error: { code: "FORBIDDEN", message: "Requests must use a loopback Host." } });
      const key = req.query.api_key;
      if (key !== undefined && !isMarker(service, req.method, req.pathname, "?api_key", key)) return refuse(res);
      const state = ctx.getState();
      state.requests += 1;
      state.lastQuery = req.query.search ?? req.query.name ?? req.query.term ?? req.pathname;
      serve(req, res);
    },
  });
}

export const createRxNavEmulator = drugServer(rxnav, "rxnav", (res) => sendJson(res, 400, { error: "RxNav does not use API keys" }));
export const createOpenFdaEmulator = drugServer(openFda, "openfda", (res) =>
  sendJson(res, 403, { error: { code: "API_KEY_INVALID", message: "An invalid api_key was supplied. Get one at https://open.fda.gov/apis/authentication/" } }));
