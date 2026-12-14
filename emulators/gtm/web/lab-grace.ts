// spec/index.md, "Story: Participate on a site"
import { ok as requireThat } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Schema as S } from "effect";
import { escapeHtml as html } from "vibestack/emulate";
import { inboxFor, type Article, type Attachment, type Entry, type Site } from "./lab-catalog.ts";
import { reaction, selected } from "./lab-feed.ts";
import { icon as mark, tip } from "./lab-icons.ts";
import { bind as binding } from "./lab-pages.ts";

const text = S.NonEmptyString;
const sha = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const views = S.Struct({
  style: text, styleHash: sha, items: S.NonEmptyArray(text),
  pages: S.NonEmptyArray(S.Struct({
    key: text, path: text, label: text, html: text, hash: sha, tags: S.Record(text, S.Int),
  })),
});
const raw = readFileSync(new URL("./social-views.json", import.meta.url), "utf8");
const source = S.decodeUnknownSync(S.Struct({
  products: S.Struct({ instagram: views, facebook: views, youtube: views }),
  assets: S.Record(sha, S.String.check(S.isPattern(/^data:image\/svg\+xml[^<>"'\s]+$/))),
}))(JSON.parse(raw));
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const revision = digest(raw);
const bind = binding("participate");

function product(id: string) {
  if (id === "instagram" || id === "facebook" || id === "youtube") return source.products[id];
  return undefined;
}

export function graceDetails(id: string) {
  const site = product(id);
  if (site) return {
    evidence: "Signed-in Grace fixture with fictional records", revision, hash: revision,
    path: "/" + id + "/views", date: "Grace " + revision.slice(0, 8),
    pages: site.pages.map(item => ({
      view: item.key, path: item.path, heading: item.label, observedTags: item.tags, sha256: item.hash,
    })),
  };
}

export function graceViews(tokens: string, icon: (name: "flask", size: number) => string) {
  function graceLink(site: Site) {
    if (!product(site.id)) return "";
    return `<a class="pill" href="/${site.id}/views" ${bind}>${icon("flask", 16)}Open Grace layout</a>`;
  }

  function controls(site: Site, key: string) {
    const root = "/" + site.id + "/";
    return `<nav id="grace-tools" aria-label="Grace fixture" ${bind}>
      <span role="img" aria-label="Fictional data" title="Fictional data">${icon("flask", 14)}</span>
      <a href="${root}views"${key === "home" ? ' aria-current="page"' : ""}${tip("Feed")} ${bind}>${mark("home")}</a>
      <a href="${root}compose/post"${tip("Create post")} ${bind}>${mark("compose")}</a>
      <a href="${root}${inboxFor(site)}"${tip("Inbox")} ${bind}>${mark("inbox")}</a>
      <a href="${root}saved"${tip("Saved")} ${bind}>${mark("bookmark")}</a>
      <a href="${root}${site.home}"${tip("Return to workspace")} ${bind}>${mark("back")}</a>
    </nav>`;
  }

  function gracePage(site: Site, articles: readonly Article[], entries: Entry[], query: URLSearchParams, clip?: Attachment) {
    const catalog = product(site.id);
    requireThat(catalog && (query.size === 0 || query.size === 1 && query.has("view")), "Unknown Grace page");
    const key = query.get("view") ?? "home";
    const row = catalog.pages.find(page => page.key === key);
    requireThat(row && digest(row.html) === row.hash && digest(catalog.style) === catalog.styleHash && !/url\(|@import|<\/style/i.test(catalog.style), "Missing Grace layout");
    requireThat(!/<(?:script|iframe|object|embed|base|style|link)\b|\s(?:srcset|formaction|on\w+)=|\bsrc="(?!__view_svg_)|\s(?:href|action)="(?!\/(?!\/)|#)/i.test(row.html),
      "Keep Grace navigation local");
    const style = `<meta name="robots" content="noindex,nofollow">
      <style>${tokens.replaceAll(":root", "#grace-tools")}${catalog.style}
      body{padding-bottom:74px!important}
      #grace-tools{display:flex;position:fixed;left:50%;bottom:6px;transform:translateX(-50%);width:max-content;
        z-index:20000;gap:.5rem 1rem;align-items:center;justify-content:center;flex-wrap:wrap;max-width:97vw;
        border-radius:16px;padding:9px 14px;background:var(--card);color:var(--foreground);font:13px/1.4 var(--font-sans);
        border:1px solid var(--border);box-shadow:var(--shadow-md)}
      #grace-tools a{display:inline-flex;padding:4px;border-radius:8px;color:var(--muted-foreground);text-decoration:none}
      #grace-tools a:hover{color:var(--primary);background:var(--accent)}
      #grace-tools a[aria-current]{color:var(--primary)}
      #grace-tools span{display:inline-flex;color:var(--primary)}
      [aria-disabled=true],button:disabled{cursor:not-allowed!important}
      button[aria-pressed=true][data-post-id]{color:oklch(0.527 0.137 150.1)!important;background:oklch(0.96 0.02 159.8)!important;border-radius:8px}
      button.ig-icon-btn,.fb-action-btn{background:none;border:0}
      .fb-comment-textbox{resize:vertical;border:0;background:none;font:inherit}
      .qa-clip{padding:10px 14px;margin-top:10px;border-radius:12px;background:oklch(0.958 0.02 279.9);font:14px/1.4 ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif}
      .qa-clip summary{font-weight:650;cursor:pointer}
      .qa-clip video{display:block;max-width:100%;max-height:56vh;margin:12px auto}
      #movie_player .ytp-chrome-bottom{padding:8px 12px 6px}
      #movie_player .ytp-chrome-bottom :is(.ytp-progress-bar-container,.ytp-right-controls,.ytp-volume-area,#ytp-play-btn){display:none}
      #movie_player .ytp-chrome-bottom .ytp-chrome-controls{justify-content:flex-end}
      .qa-response{display:block;font:14px/1.5 system-ui,sans-serif;padding:6px;overflow-wrap:anywhere}
      .fb-comment-composer:has(.qa-response){flex-wrap:wrap}
      .qa-response+.fb-comment-input-box{flex-basis:100%}
      yt-chip-cloud-chip-renderer a{color:inherit;text-decoration:none}
      html{scroll-padding-bottom:95px}
      .ig-comment-textarea,.fb-comment-textbox,.yt-comment-input{min-width:0}
      @media(max-width:1120px){
        .fb-banner{grid-template-columns:auto 1fr auto}
        .fb-nav-tab{max-width:12vw}
        .fb-shell{grid-template-columns:minmax(0,590px);justify-content:center}
        .fb-left-rail,.fb-right-rail,.ig-right-rail{display:none}
        .ig-main{min-width:0}
        ytd-watch-flexy{display:block;max-width:860px}
        ytd-watch-flexy #secondary{margin-top:2rem}
        ytd-rich-grid-renderer{grid-template-columns:repeat(2,minmax(0,1fr))}
      }
      @media(max-width:820px){
        .ig-shell{display:block}
        .ig-sidebar,.ig-sidebar.narrow{position:static;width:100%;padding:4px 10px;flex-direction:row;align-items:center;gap:2px}
        .ig-sidebar .ig-nav-label,.ig-sidebar [data-action=toggle-more]{display:none}
        .ig-sidebar{border:0}
        .ig-sidebar>div:first-child{display:flex;align-items:center;justify-content:space-between;width:100%}
        .ig-sidebar [aria-label=Threads],.ig-sidebar [aria-label=Reels]{display:none}
        .ig-sidebar-brand{margin:0;padding:0;max-width:30vw}
        .ig-sidebar-brand svg{max-width:28vw}
        .ig-nav-list{flex-direction:row;gap:0}
        .ig-nav-item{padding:0 2.2vw}
        .ig-main{margin:0;padding:10px}
        .ig-search-drawer{top:58px;left:0;max-width:100%;bottom:95px}
        .ig-profile-header{flex-wrap:wrap;gap:16px;padding:6px 8px 24px}
        .ig-profile-avatar{width:80px;height:80px}
        .ig-profile-stats,.ig-profile-top-row,.ig-profile-tabs{flex-wrap:wrap;gap:10px}
        .ig-grid-3{grid-template-columns:repeat(3,minmax(0,1fr))}
        .fb-banner{display:flex;flex-wrap:wrap;padding:6px;gap:4px;height:auto;justify-content:center}
        .fb-banner-left{flex:1;min-width:0;max-width:85vw}
        .fb-banner-right{max-width:46px}
        .fb-banner-right .fb-circle-btn{display:none}
        .fb-search-box{width:auto;min-width:0}
        .fb-center-nav{order:3;width:100%;height:40px}
        .fb-nav-tab{flex:1;max-width:none;font-size:12px}
        .fb-shell{padding:114px 6px 42px}
        .fb-feed-col,.fb-comment-input-box,.fb-comment-composer{min-width:0}
        .fb-comment-textbox{font-family:inherit}
        .fb-action-btn{padding:4px;font-size:13px}
        ytd-mini-guide-renderer,#voice-search-button,ytd-masthead #end,ytd-masthead #start yt-icon-button{display:none}
        ytd-masthead{padding:0 10px}
        #page-manager{padding-left:0}
        yt-searchbox,ytd-masthead #center,.ytSearchboxComponentInput,.ytSearchboxComponentSearchForm,.ytSearchboxComponentInputBox{min-width:0}
        .ytSearchboxComponentSearchButton{width:40px}
        .ytp-volume-panel,.ytp-settings-button,.ytp-size-button,.ytp-subtitles-button{display:none}
        ytd-rich-grid-renderer,ytd-watch-flexy{padding:12px}
        ytd-video-owner-renderer{flex-wrap:wrap}
      }
      @media(max-width:700px){
        html{scroll-padding-bottom:120px}
        ytd-rich-grid-renderer{grid-template-columns:minmax(0,1fr)}
        body{padding-bottom:74px!important}#grace-tools{gap:6px 12px;bottom:0;font-size:12px}}
      </style>`;
    const shell = row.html.replaceAll('data-view-bind=""', () => bind)
      .replace("</head>", () => style + "</head>")
      .replace("<body ", () => `<body data-reference="${row.hash}" ${bind} `)
      .replace("</body>", () => controls(site, row.key) + "</body>");
    return shell.replace(/__view_(\w+?)_([a-f0-9]+)__/g, (_, kind: string, value: string) => {
      if (kind === "svg") {
        const image = source.assets[value];
        requireThat(image && digest(image) === value, "Unknown fixture image");
        return image;
      }
      const target = catalog.items[Number(value)];
      const article = articles.find(item => item.id === target);
      requireThat(article, "Unknown fixture post");
      if (kind === "like" || kind === "save") return reaction(entries, target, kind);
      if (kind === "likeactive" || kind === "saveactive") return String(selected(entries, target, kind === "likeactive" ? "like" : "save"));
      if (kind === "likes") return ((article.info?.likes ?? 0) + Number(selected(entries, target, "like"))).toLocaleString("en-US");
      if (kind === "preview") {
        requireThat(clip && clip.type === "video/mp4", "No local video");
        return `<details class="qa-clip"><summary ${bind}>Open local video</summary>
          <p>Field Notes campaign clip</p>
          <video controls muted playsinline preload="none" aria-label="Field Notes preview" ${bind}
            src="/youtube/media/${clip.hash}" poster="/youtube/media/${clip.poster}"></video></details>`;
      }
      const comments = entries.filter(entry => entry.packet.target === target && entry.packet.kind === "comment" && entry.result.state === "confirmed");
      if (kind === "count") {
        const count = article.comments.length + comments.length;
        return count + (site.id === "youtube" ? " Comment" : " comment") + (count === 1 ? "" : "s");
      }
      requireThat(kind === "comments", "Unknown Grace control");
      return comments.reverse().map(entry => `<p class="qa-response"><b>Studio</b> ${html(entry.packet.body)}</p>`).join("");
    });
  }
  return { graceLink, gracePage };
}
