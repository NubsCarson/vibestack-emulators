import { contactVariants, findContactKinds, LeakGuard as CompiledGuard, textVariants } from "./guard.ts";
export { findLeaks, type LeakCheckOptions, type LeakOptions } from "./guard.ts";

export const LeakGuard = CompiledGuard;
export type LeakGuard = Pick<CompiledGuard, "check">;

const EXTENDED_TLDS = "com|date|party|help|biz|app|io|co|net|org|me|gg|ai|xyz|ly|gy|gl|gd|ee|ma|to|us|uk|ca";
const SPELLED_OR_SPACED_EXTENDED_DOT = new RegExp(
  `(?<=[a-z0-9])(?:\\s{0,3}(?:\\[\\s{0,2}\\.\\s{0,2}\\]|\\(\\s{0,2}\\.\\s{0,2}\\)|\\{\\s{0,2}\\.\\s{0,2}\\}|<\\s{0,2}\\.\\s{0,2}>)\\s{0,3}|[\\s([{<]+(?:dot|punto)[\\s)\\]}>]+|\\s+\\.\\s*)(?=(?:${EXTENDED_TLDS})\\b)`,
  "g"
);

const URL_OR_BRAND_PATTERNS: RegExp[] = [
  /https?:\/\//i,
  /\bwww\./i,
  new RegExp(`\\b[a-z0-9-]+\\.(?:${EXTENDED_TLDS})\\b`, "i"),
  /\b(?:bit\.ly|tinyurl\.com|t\.co|rb\.gy|t\.me|goo\.gl|ow\.ly|is\.gd|buff\.ly|linktr\.ee|lu\.ma|shorturl\.at)\b/i,
  /\bpartiful\b/i,
  /\blava\s*link\b/i,
  /\bslop\s*\.\s*date\b/i,
  /\bntwrk\s*\.\s*party\b/i,
  /\bpeon\s*\.\s*biz\b/i,
  /\bfriends\s*\.\s*help\b/i,
  /\bthe\s+network\b/i,
  /\bdownload\s+(?:this|the|our|my)\s+app\b/i,
  /\bsign\s+up\s+(?:at|here|via|on)\b/i,
  /\breferral\s+code\b/i,
  /\bpromo\s+code\b/i,
  /\b(?:check|see)\s+(?:out\s+)?(?:my|our)\s+(?:link|bio)\b/i,
  /\b(?:check|see|look at|visit|go to)\s+(?:out\s+)?(?:my|our)\s+profile\b(?!\s+(?:picture|pic|photo)\b)/i,
  /\blink\s+in\s+(?:my|our)\s+bio\b/i,
  /\blink\s+(?:in|on)\s+(?:my|our)\s+profile\b/i,
];

const URL_AND_HANDLE_KINDS: ReadonlySet<string> = new Set(["url", "handle"]);

export function containsUrlOrBrandSpam(text: string): boolean {
  if (!text) return false;
  if (findContactKinds(text, { kinds: URL_AND_HANDLE_KINDS }).length > 0) return true;
  const variants = new Set<string>();
  for (const v of contactVariants(text)) variants.add(v);
  for (const v of textVariants(text)) variants.add(v);
  for (const base of [...variants]) {
    SPELLED_OR_SPACED_EXTENDED_DOT.lastIndex = 0;
    const closed = base.replace(SPELLED_OR_SPACED_EXTENDED_DOT, ".");
    variants.add(closed);
  }
  for (const v of variants) {
    for (const re of URL_OR_BRAND_PATTERNS) {
      if (re.test(v)) return true;
    }
  }
  return false;
}
