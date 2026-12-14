import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asNumber, asRecord, sendJson, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { isLoopbackHost } from "./shared.ts";

type Concept = { readonly rxcui: string; readonly name: string; readonly tty: string; readonly family: string };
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
const CONCEPTS: readonly Concept[] = Object.entries(FAMILIES).flatMap(([family, list]) => list.map(([rxcui, name, tty]) => ({ rxcui, name, tty, family })));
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
const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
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
    const exact = CONCEPTS.filter((c) => c.name === wanted);
    const found = exact.length > 0 || search === "0" || search === "1" ? exact
      : CONCEPTS.filter((c) => similarity(c.name, wanted) >= 0.75).sort((a, b) => similarity(b.name, wanted) - similarity(a.name, wanted)).slice(0, 1);
    return sendJson(res, 200, { idGroup: { name: q.name, ...(found.length > 0 ? { rxnormId: found.map((c) => c.rxcui) } : {}) } });
  }
  if (req.pathname === "/REST/drugs.json") {
    if (!q.name) return missing("name");
    const wanted = normalize(q.name);
    const family = CONCEPTS.find((c) => c.name === wanted)?.family;
    if (!family) return sendJson(res, 200, { drugGroup: { name: null } });
    const scds = CONCEPTS.filter((c) => c.family === family && c.tty === "SCD");
    const scd = scds.some((c) => c.name === wanted) ? scds.filter((c) => c.name === wanted) : scds;
    return sendJson(res, 200, { drugGroup: { name: q.name, conceptGroup: [{ tty: "SBD" }, { tty: "SCD", conceptProperties: scd.map(properties) }] } });
  }
  if (req.pathname === "/REST/approximateTerm.json") {
    if (!q.term) return missing("term");
    const max = q.maxEntries === undefined ? 20 : asNumber(q.maxEntries);
    if (max === undefined || !Number.isInteger(max) || max < 1) return sendJson(res, 400, { error: "maxEntries must be a positive integer" });
    const wanted = normalize(q.term);
    const ranked = CONCEPTS.map((c) => ({ c, score: Math.max(similarity(c.name, wanted), c.name.startsWith(wanted) ? 0.9 : 0) }))
      .filter((x) => x.score >= 0.5).sort((a, b) => b.score - a.score || a.c.name.length - b.c.name.length).slice(0, max);
    return sendJson(res, 200, { approximateGroup: { inputTerm: null, ...(ranked.length > 0 ? { candidate: ranked.map(({ c, score }, i) => ({
      rxcui: c.rxcui, rxaui: String(9000000 + CONCEPTS.indexOf(c)), score: (score * 10).toFixed(2), rank: String(i + 1), name: c.name, source: "RXNORM",
    })) } : {}) } });
  }
  if (req.pathname === "/REST/spellingsuggestions.json") {
    if (!q.name) return missing("name");
    const wanted = normalize(q.name);
    const suggestion = CONCEPTS.filter((c) => ["IN", "PIN"].includes(c.tty) && c.name !== wanted && distance(c.name, wanted) <= Math.max(2, Math.floor(c.name.length / 4)))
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
  ibuprofen: ["Pain reliever/fever reducer (NSAID)", "temporarily relieves minor aches and pains from headache, toothache, backache, muscular aches and the common cold, and temporarily reduces fever",
    "Adults and children 12 years and over: take 1 tablet every 4 to 6 hours while symptoms persist. If pain or fever does not respond to 1 tablet, 2 tablets may be used. Do not exceed 6 tablets in 24 hours unless directed by a doctor.",
    "Stomach bleeding warning: this product contains an NSAID, which may cause severe stomach bleeding. The chance is higher if you are age 60 or older, take a blood thinner or have 3 or more alcoholic drinks every day while using this product."],
  acetaminophen: ["Pain reliever/fever reducer", "temporarily relieves minor aches and pains due to headache, muscular aches, backache and the common cold, and temporarily reduces fever",
    "Adults and children 12 years and over: take 2 caplets every 6 hours while symptoms last. Do not take more than 6 caplets in 24 hours unless directed by a doctor.",
    "Liver warning: this product contains acetaminophen. Severe liver damage may occur if you take more than the maximum daily amount, take it with other drugs containing acetaminophen, or have 3 or more alcoholic drinks every day."],
} as const;

const RX_TEXT = {
  metformin: ["a biguanide that lowers blood glucose", "as an adjunct to diet and exercise to improve glycemic control in adults with type 2 diabetes mellitus",
    "Start with 500 mg orally twice a day with meals. Increase in 500 mg weekly increments based on glycemic control and tolerability, up to a maximum of 2,000 mg per day.",
    "Severe renal impairment, acute or chronic metabolic acidosis, and hypersensitivity to metformin.",
    "Lactic acidosis: postmarketing cases of metformin-associated lactic acidosis have resulted in death, hypothermia, hypotension and bradyarrhythmias. Risk increases with renal impairment, contrast imaging, surgery, hypoxic states and excessive alcohol intake."],
  lisinopril: ["an angiotensin converting enzyme (ACE) inhibitor", "for the treatment of hypertension in adults and pediatric patients 6 years and older, to lower blood pressure",
    "The usual starting dose for hypertension is 10 mg once daily. Adjust the dose according to blood pressure response; the usual range is 20 to 40 mg once daily.",
    "History of angioedema related to previous ACE inhibitor treatment, hereditary or idiopathic angioedema, and coadministration with aliskiren in patients with diabetes.",
    "Fetal toxicity: when pregnancy is detected, discontinue as soon as possible. Drugs that act directly on the renin-angiotensin system can cause injury and death to the developing fetus."],
  atorvastatin: ["an HMG-CoA reductase inhibitor (statin)", "as an adjunct to diet to reduce LDL-C in adults with primary hyperlipidemia and to reduce the risk of myocardial infarction and stroke in adults at increased risk",
    "The recommended starting dosage is 10 mg or 20 mg once daily, taken at any time of day with or without food. The dosage range is 10 mg to 80 mg once daily.",
    "Acute liver failure or decompensated cirrhosis, and hypersensitivity to atorvastatin or any excipient.", ""],
  amoxicillin: ["a penicillin-class antibacterial", "for the treatment of infections of the ear, nose, throat, genitourinary tract, skin and lower respiratory tract caused by susceptible bacteria",
    "Adults: 500 mg every 12 hours or 250 mg every 8 hours, depending on the site and severity of the infection. Take at the start of a meal.",
    "History of a serious hypersensitivity reaction to amoxicillin or to other beta-lactam antibacterials.", ""],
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
      indications_and_usage: [`Uses ${uses}`], warnings: [`Warnings ${warning}`], do_not_use: [`Do not use if you have ever had an allergic reaction to ${substance} or any other pain reliever/fever reducer.`],
      stop_use: ["Stop use and ask a doctor if pain gets worse or lasts more than 10 days, or fever gets worse or lasts more than 3 days."],
      keep_out_of_reach_of_children: ["Keep out of reach of children. In case of overdose, get medical help or contact a Poison Control Center right away."],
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
type Clause = { readonly path?: string; readonly kind: "exists" | "missing" | "exact" | "range" | "text"; readonly terms: readonly string[] };

function parseClause(clause: string): Clause | undefined {
  const colon = /^([A-Za-z_][\w.]*):(.+)$/.exec(clause);
  const field = colon?.[1];
  const raw = colon ? colon[2] ?? "" : clause;
  if (field === "_exists_" || field === "_missing_") return { path: raw, kind: field === "_exists_" ? "exists" : "missing", terms: [] };
  const range = /^\[(\S+) TO (\S+)\]$/.exec(raw);
  if (raw.startsWith("[")) return range ? { path: field, kind: "range", terms: [range[1] ?? "", range[2] ?? ""] } : undefined;
  const quoted = /^"([^"]*)"$/.exec(raw);
  if (raw.includes('"') && !quoted) return undefined;
  const text = quoted ? quoted[1] ?? "" : raw;
  if (field?.endsWith(".exact")) return { path: field.slice(0, -6), kind: "exact", terms: [text] };
  const terms = tokens(text);
  return terms.length > 0 ? { path: field, kind: "text", terms } : undefined;
}

function matches(record: Label, { path, kind, terms }: Clause): boolean {
  const values = path ? fieldValues(record, path).map(String) : allText(record);
  if (kind === "exists" || kind === "missing") return (values.length > 0) === (kind === "exists");
  if (kind === "exact") return values.includes(terms[0] ?? "");
  if (kind === "range") return values.some((v) => v >= (terms[0] ?? "") && v <= (terms[1] ?? ""));
  return values.some((value) => {
    const have = tokens(value);
    return have.some((_, i) => terms.every((w, j) => have[i + j] === w));
  });
}

function search(records: readonly Label[], expression: string): readonly Label[] | undefined {
  const groups: Clause[][] = [[]];
  let joinAnd = false;
  for (const part of expression.match(/(?:[^\s"[]+|"[^"]*"?|\[[^\]]*\]?)+/g) ?? []) {
    if (part === "AND" || part === "OR") {
      joinAnd = part === "AND";
      continue;
    }
    const clause = parseClause(part);
    if (!clause) return undefined;
    if (!joinAnd && (groups.at(-1) ?? []).length > 0) groups.push([]);
    groups.at(-1)?.push(clause);
    joinAnd = false;
  }
  if (groups.every((g) => g.length === 0)) return undefined;
  return records.filter((record) => groups.some((group) => group.length > 0 && group.every((clause) => matches(record, clause))));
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
