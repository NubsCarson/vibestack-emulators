import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Schema as S } from "effect";
import { escapeHtml as html } from "vibestack/emulate";
import { labStory } from "./lab-catalog.ts";
import { icon, tip } from "./lab-icons.ts";

function requireThat(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(reason);
}

const text = S.NonEmptyString;
const key = S.String.check(S.isPattern(/^[a-z0-9-]+$/));
const sha = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const entry = S.Struct({
  key, scene: text, title: text, heading: text, html: text,
  hash: sha, tags: S.Record(text, S.Int), large: S.optionalKey(sha), small: S.optionalKey(sha),
});
const product = S.Struct({
  source: text, label: text, style: text, views: S.Int, url: text, input: text, pages: S.NonEmptyArray(entry),
  overlays: S.optionalKey(S.Record(key, S.Struct({ page: key, open: key }))),
  inquiry: S.optionalKey(key), notice: S.optionalKey(text),
});
const decode = S.decodeUnknownSync(S.Struct({ date: text, inputs: S.Record(text, sha), products: S.Record(key, product) }));
const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const bind = `data-story="${html(labStory)}" data-quint="participate"`;
const portrait = "(max-width:700px) and (orientation:portrait),(max-aspect-ratio:4/5)";

export function referenceCapture(data: unknown, scenes: URL) {
  const capture = decode(data);
  const find = (id: string) => Object.hasOwn(capture.products, id) ? capture.products[id] : undefined;

  function sourceDetails(id: string) {
    const source = find(id);
    if (!source) return;
    return {
      date: capture.date, evidence: source.source, hash: capture.inputs[source.input], path: "/" + id + "/reference",
      pages: source.pages.map(row => ({ view: row.key, heading: row.heading, observedTags: row.tags, sha256: row.hash })),
    };
  }

  function backdrop(row: typeof entry.Type) {
    function image(size: "large" | "small") {
      const bytes = readFileSync(new URL(row.key + "-" + size + ".jpg", scenes));
      requireThat(hash(bytes) === row[size], "Unexpected background asset");
      return "url(data:image/jpeg;base64," + bytes.toString("base64") + ")";
    }
    if (!row.large && !row.small) return "";
    return `#stage{background:${image("large")} center/cover no-repeat}
      #stage>:is(.sky,.night,.deep,.waves,.shadow,#scene,#spin,.hotspots){display:none!important}
      .turn{visibility:hidden!important}.closeout h2{margin-left:0}
      @media ${portrait}{#stage{background-image:${image("small")}}.story.active:not(.closeout){transform:none!important}}`;
  }

  function referencePage(id: string, query: URLSearchParams) {
    const source = find(id);
    requireThat(source && source.pages.length === source.views, "Unknown reference");
    requireThat(!query.size || query.size === 1 && query.has("view"), "Use one reference view");
    const view = query.get("view") ?? source.pages[0].key;
    const overlay = source.overlays && Object.hasOwn(source.overlays, view) ? source.overlays[view] : undefined;
    const row = source.pages.find(item => item.key === (overlay?.page ?? view));
    requireThat(row && hash(row.html) === row.hash && !/url\(|@import|<\/style/i.test(source.style), "Unavailable reference");
    requireThat(!/<(?:script|iframe|object|embed|base|style|link)\b|\s(?:src|srcset|action|formaction|on\w+)=|href="(?!\/(?!\/)|#)/i.test(row.html),
      "Reference must stay local");
    const root = "/" + id + "/";
    const controls = `<form action="${root}reference" id="lab-sections" method="get"></form>
      <div id="qa-tools" role="region" aria-label="Offline reference" data-reference="${row.hash}" ${bind}>
        <strong title="Offline reference">${icon("shield")}${html(source.label)}</strong>
        <a class="icon-btn" href="${root}home"${tip("Return to workspace")} ${bind}>${icon("back")}</a>
      </div>`;
    const style = `<meta name="robots" content="noindex,nofollow">
      <style>${source.style}
      *,*::before,*::after{animation:none!important;transition:none!important}
      #qa-tools{--chrome:#142537;--on-chrome:#fff;--chrome-accent:#ade3ca;--radius-pill:999px;--shadow:0 4px 14px #1d28331f;
        display:flex;position:fixed;left:50%;bottom:6px;transform:translateX(-50%);width:max-content;
        z-index:20000;gap:.5rem;align-items:center;max-width:98vw;border-radius:var(--radius-pill);padding:.2rem .3rem .2rem .85rem;
        color:var(--on-chrome);background:var(--chrome);font:600 12px/1.4 system-ui,sans-serif;box-shadow:var(--shadow)}
      #qa-tools strong{display:inline-flex;align-items:center;gap:.35rem;color:var(--chrome-accent)}
      #qa-tools .icon{width:16px;height:16px;flex:none}
      #qa-tools .icon-btn{display:inline-grid;place-items:center;width:2rem;height:2rem;border-radius:var(--radius-pill);color:var(--on-chrome)}
      #qa-tools .icon-btn:hover{background:#ffffff26}
      #qa-continue{font-weight:650;text-decoration:underline;text-underline-offset:2px}#contact form button[disabled]{display:none}
      dialog[open]{display:block;position:fixed;z-index:10000;inset:0;margin:auto;max-height:85svh;overflow:auto}
      body:has(dialog[open])::before{content:"";position:fixed;inset:0;z-index:9999;background:#05103975}
      @media(max-width:600px){#qa-tools{font-size:10px;bottom:0}.foot{bottom:34px!important}}
      ${backdrop(row)}</style>`;
    let body = row.html.replaceAll('data-qa-nav=""', () => bind);
    if (source.inquiry) {
      body = body.replace(/<p class="destination">.*?<\/p>/, () =>
        `<p class="destination"><a id="qa-continue" href="${root}compose/${source.inquiry}" ${bind}>Review fictional inquiry</a></p>`);
    }
    if (source.notice) body = body.replace(source.notice, () => "No email will be sent.");
    body = body.replace("</head>", () => style + "</head>").replace("</body>", () => controls + "</body>");
    if (overlay?.open === "navigation") {
      body = body.replace('<nav id="navigation"', '<nav class="open" id="navigation"')
        .replace('aria-expanded="false"', 'aria-expanded="true"').replace('value="' + view + '"', () => 'value="' + overlay.page + '"');
    } else if (overlay) {
      body = body.replace('id="' + overlay.open + '">', () => 'id="' + overlay.open + '" open>')
        .replace("<header", "<header inert").replace("<main", "<main inert");
    }
    return body;
  }

  return { sourceDetails, referencePage };
}
