import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const revision = "c87fc83cee2efcd0914910287544f97d6b7e59fb";
const source = "apps/app/test/fixtures/twins";
const repo = process.argv[2];
if (!repo || process.argv.length !== 3) throw new Error("Supply the path to a local Grace checkout");
const read = path => execFileSync("git", ["-C", repo, "show", revision + ":" + path], { encoding: "utf8" });
const temp = await mkdtemp(join(tmpdir(), "autogtm-grace-"));
try {
  const feeds = {};
  const views = {};
  await mkdir(join(temp, "src"));
  await writeFile(join(temp, "src/contract.mjs"), 'export const createDefaultCredentials = () => ({displayName:"Fixture owner"});\n');
  for (const site of ["instagram", "facebook", "youtube"]) {
    const module = "sites/" + site + (site === "youtube" ? "/data.mjs" : "/state.mjs");
    await mkdir(join(temp, "sites", site), { recursive: true });
    await writeFile(join(temp, module), read(source + "/" + module));
    const view = "sites/" + site + "/public/" + site + ".js";
    const text = read(source + "/" + view);
    const selectors = {
      instagram: ["ig-post", "ig-media-frame", "ig-caption", "ig-action-bar", "ig-comments-list", "ig-comment-textarea"],
      facebook: ["fb-card", "fb-post-header", "fb-post-body", "fb-reactions-row", "fb-action-bar", "fb-comment-input-box"],
      youtube: ["ytd-browse", "ytd-rich-grid-renderer", "ytd-rich-item-renderer", "ytd-watch-flexy", "ytd-watch-metadata", "ytd-comments"],
    }[site];
    for (const name of selectors) if (!text.includes(name)) throw new Error("Review the changed Grace view " + name);
    views[site] = { path: view, sha256: createHash("sha256").update(text).digest("hex"), selectors };
    const fixture = await import(pathToFileURL(join(temp, module)));
    const posts = site === "youtube" ? fixture.INITIAL_VIDEOS : fixture.createState().getState().posts;
    feeds[site] = posts.map(post => {
      const item = {
        id: post.id, slug: post.shortcode ?? post.id, author: post.authorName ?? post.channel,
        title: post.title ?? post.imageAlt, body: post.body ?? post.caption ?? post.description,
        image: post.imageUrl ?? fixture.makePosterDataUri(post),
        info: {
          byline: post.authorHandle ?? post.authorName ?? post.channel, age: post.timeAgo ?? post.timestamp ?? post.published,
          likes: post.likes, shares: post.shares, location: post.location, duration: post.duration, views: post.views, category: post.category,
        },
        comments: post.comments.map(comment => comment.text).filter(Boolean),
      };
      if (!item.image.startsWith("data:image/svg+xml") || !item.author || !item.title || !item.body) throw new Error("Unexpected fixture");
      return item;
    });
  }
  const output = { source: "gracefultechnology/grace", revision, path: source, views, feeds };
  const cache = join(process.cwd(), ".cache", "gtm");
  await mkdir(cache, { recursive: true });
  const candidate = await mkdtemp(join(cache, "grace-"));
  await writeFile(join(candidate, "grace.json"), JSON.stringify(output, null, 2) + "\n");
  await writeFile(join(candidate, "LICENSE.grace"), read("LICENSE"));
  process.stdout.write(candidate + "\n");
} finally {
  await rm(temp, { recursive: true, force: true });
}
