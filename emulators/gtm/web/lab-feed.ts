import { escapeHtml as html } from "vibestack/emulate";
import { labStory, type Article, type Entry, type Site } from "./lab-catalog.ts";
import { icon } from "./lab-icons.ts";

const binding = `data-story="${html(labStory)}" data-quint="participate"`;
export function selected(entries: Entry[], target: string, kind: "like" | "save") {
  return entries.find(row => row.packet.kind === kind && row.packet.target === target &&
    row.result.state === "confirmed")?.packet.body === (kind === "like" ? "Like" : "Save");
}

export function reaction(entries: Entry[], target: string, kind: "like" | "save") {
  if (kind === "like") return selected(entries, target, kind) ? "Remove Like" : "Like";
  return selected(entries, target, kind) ? "Remove from saved" : "Save";
}

export function activeVersion(entries: Entry[], target: string) {
  const published = entries.find(row => row.packet.id === target && row.result.state === "confirmed" &&
    ["post", "record", "ad"].includes(row.packet.kind));
  if (!published) return;
  const change = entries.find(row => row.packet.target === target && row.result.state === "confirmed" &&
    (row.packet.kind === "edit" || row.packet.kind === "archive"));
  if (change?.packet.kind === "archive") return;
  const { id, body } = (change ?? published).packet;
  return { id, body };
}

export function detailPath(site: Site, item: Article) {
  const slug = encodeURIComponent(item.slug);
  switch (site.id) {
    case "instagram": return "p/" + slug;
    case "youtube": return "watch?v=" + slug;
    case "x": return "studio/status/" + slug;
    case "linkedin": return "feed/update/" + slug;
    case "reddit": return "r/fieldnotes/comments/" + slug;
    case "github": return "studio/field-notes/discussions/" + slug;
    case "pinterest": return "pin/" + slug;
    case "threads": return "@studio/post/" + slug;
    case "bluesky": return "profile/studio.example/post/" + slug;
    case "mastodon": return "@studio/" + slug;
    case "tiktok": return "@studio/video/" + slug;
    case "discord": return "channels/studio/workshops/" + slug;
    case "apollo": return "people/" + slug;
    case "greenhouse": return "example/jobs/" + slug;
    case "lever": return "example/" + slug;
    case "ashby": return "example/" + slug;
    case "crm": return "contacts/studio/record/0-1/" + slug;
    case "events": return "e/" + slug;
    default: return site.section === "Mail" ? "mail/u/0/inbox/" + slug : "posts/" + slug;
  }
}

function toggle(site: Site, entries: Entry[], item: Article, kind: "like" | "save") {
  const id = html(item.id);
  const verb = reaction(entries, item.id, kind);
  const style = site.id === "instagram" ? "ig-icon-btn" : site.id === "facebook" ? "fb-action-btn" : "yt-action-btn";
  return `<form method="post" action="/${site.id}/review/${kind}">
    <input type="hidden" name="target" value="${id}"><input type="hidden" name="body" value="${verb}">
    <button class="${style}" data-action="${kind}" data-post-id="${id}" aria-label="${verb}" title="${verb}" aria-pressed="${selected(entries, item.id, kind)}" ${binding}>${icon(kind === "like" ? "heart" : "bookmark")}${site.id === "facebook" ? verb : ""}</button></form>`;
}

function discussion(site: Site, item: Article, comments: readonly string[]) {
  const id = html(item.id);
  const field = site.id === "youtube" ? `<input type="text" class="yt-comment-input" id="comment-input" name="body" placeholder="Add a comment..." aria-label="Add a comment" required maxlength="5000">` :
    site.id === "instagram" ? `<textarea rows="1" class="ig-comment-textarea" data-comment-input="${id}" name="body" aria-label="Add a comment…" placeholder="Add a comment…" required maxlength="5000"></textarea>` :
    `<div class="fb-comment-input-box"><textarea name="body" rows="1" data-comment-input="${id}" aria-label="Write a comment…" data-placeholder="Write a comment…" placeholder="Write a comment…" required maxlength="5000"></textarea></div>`;
  const form = `<form class="${site.id === "instagram" ? "ig-comment-form" : "comment-form"}" method="post" action="/${site.id}/review/comment" data-comment-form="${id}">
    <input type="hidden" name="target" value="${id}">${field}
    <button type="submit" ${binding}>Review comment</button></form>`;
  const list = comments.map(text => `<blockquote class="${site.id === "instagram" ? "ig-comment-row" : "comment"}">${html(text)}</blockquote>`).join("");
  if (site.id === "youtube") return `<ytd-comments id="comments">${list}${form}</ytd-comments>`;
  return `<div class="${site.id === "instagram" ? "ig-comments-list" : "fb-comments-list"}">${list}${form}</div>`;
}

export function feedCard(site: Site, item: Article, detail: boolean, entries: Entry[], replies: readonly string[], player: string) {
  const { info } = item;
  const id = html(item.id);
  const base = "/" + site.id + "/";
  const author = html(info?.byline ?? item.author);
  const profile = base + "profile/" + encodeURIComponent(info?.byline ?? item.author);
  const age = html(info?.age ?? "Just now");
  const likes = (info?.likes ?? 0) + Number(selected(entries, item.id, "like"));
  const image = item.image ? `<img class="${site.id === "facebook" ? "fb-post-media" : "photo"}" src="${html(item.image)}" alt="${html(item.title)}">` : "";
  const title = html(item.title);
  const href = base + detailPath(site, item);
  const video = site.id === "youtube";
  const heading = `<h3><a href="${href}" ${video ? 'id="video-title-link" class="yt-card-title" data-nav="true"' : ""} ${binding}>${title}</a></h3>`;
  const byline = `<a href="${profile}" data-nav="${profile}" ${binding}>${author}</a>`;
  const like = toggle(site, entries, item, "like");
  const save = toggle(site, entries, item, "save");
  const comment = `<a class="${site.id === "facebook" ? "pill" : "icon-btn"}" data-action="focus-comment" data-post-id="${id}" href="${base}compose/comment?target=${encodeURIComponent(item.id)}" aria-label="Comment" title="Comment" ${binding}>${icon("comment")}${site.id === "facebook" ? "Comment" : ""}</a>`;
  const comments = [...item.comments, ...replies];
  const text = html(item.body);
  const thread = detail ? discussion(site, item, comments) : "";
  if (video) {
    const thumbnail = `<a class="yt-thumb-wrap" data-nav="true" href="${href}" ${binding}>${image}<span class="yt-duration-badge">${html(info?.duration ?? "Fixture video")}</span></a>`;
    const card = `<article data-post-id="${id}">${player || thumbnail}
      <div class="yt-card-meta"><div class="yt-card-text">${heading}<div class="yt-card-sub">${byline}</div>
      <div class="yt-card-sub">${html(info?.views ?? "Fixture views")} • ${age}</div></div></div>
      <p class="copy">${text}</p><div class="row"><like-button-view-model>${like}</like-button-view-model>
      <span data-like-count="${id}">${likes} likes</span>${save}${comment}</div></article>`;
    return detail ? `<ytd-watch-flexy><ytd-watch-metadata>${card}</ytd-watch-metadata>${thread}</ytd-watch-flexy>` :
      `<ytd-rich-item-renderer>${card}</ytd-rich-item-renderer>`;
  }
  if (site.id === "instagram") {
    return `<article class="ig-post" data-post-id="${id}">
      <header class="ig-post-header"><div class="ig-post-header-left"><div class="ig-handle-row">${byline} • <time>${age}</time></div>
      <div class="ig-post-location">${html(info?.location ?? "")}</div></div></header>
      <div class="ig-media-frame">${player || image}</div><div class="ig-action-bar row"><div class="ig-action-left row">${like}${comment}</div>${save}</div>
      <div class="ig-likes-line" data-like-count="${id}">${likes} likes</div>
      <div class="ig-caption"><strong>${author}</strong> <span>${text}</span></div>${heading}${thread}</article>`;
  }
  return `<div class="fb-card" role="article" data-post-id="${id}">
    <div class="fb-post-header"><div class="fb-post-author-wrap"><div class="fb-post-author-meta">
    <div class="fb-post-author-name">${byline}</div><div class="fb-post-submeta">${age} · Public</div></div></div></div>
    <div class="fb-post-body">${text}</div>${player || image}${heading}
    <div class="fb-reactions-row"><span class="fb-reactions-left" role="toolbar" aria-label="See who reacted to this">
      <span data-like-count="${id}">${likes}</span> likes</span>
      <span class="fb-reactions-right">${comments.length} comments · ${info?.shares ?? 0} shares</span></div>
    <div class="fb-action-bar row">${like}${comment}${save}</div>${thread}</div>`;
}
