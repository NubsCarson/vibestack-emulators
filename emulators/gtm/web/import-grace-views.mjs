import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const help = String.raw`Rebuild the 32 synthetic Facebook, Instagram and YouTube views from a local Grace Git checkout.
The importer verifies the pinned renderer inputs and MIT license. It prints a new review directory under .cache/gtm.

From the shared emulator checkout, install Playwright in a temporary directory.
  tools=$(mktemp -d)
  cp emulators/gtm/web/import-grace-views.mjs "$tools/"
  printf '{"private":true}\n' > "$tools/package.json"
  pnpm --dir "$tools" add -D playwright@1.65.0
  pnpm --dir "$tools" exec playwright install chromium
  node "$tools/import-grace-views.mjs" /path/to/grace

Or run the exported importer from an AutoGTM checkout with Playwright and Chromium installed.
  node emulators/.shared/gtm/web/import-grace-views.mjs /path/to/grace

Compare grace-views.json and LICENSE.grace with emulators/gtm/web in the shared checkout.
After reviewing and copying the files there, run pnpm manifest, pnpm gtm:test and pnpm check --frozen.
Run pnpm gtm:export after committing. It reads the committed emulators/gtm tree.
`;
if (process.argv[2] === "--help") {
  process.stdout.write(help);
  process.exit(0);
}

const revision = "c87fc83cee2efcd0914910287544f97d6b7e59fb";
const expected = "012a72df1581b44d587bb24323feb8afefa33c50fe156f7d9c56dc9c71669da3";
const checkout = process.argv[2];
if (process.argv.length !== 3 || !checkout) throw new Error(help);
const source = "apps/app/test/fixtures/twins";
const read = path => execFileSync("git", ["-C", checkout, "show", revision + ":" + path], { maxBuffer: 8 * 1024 * 1024 });
const sites = ["facebook", "instagram", "youtube"];
const file = (site, name) => "sites/" + site + "/" + name;
const shell = site => site === "youtube" ? "youtube.html" : "index.html";
const data = site => site === "youtube" ? "data.mjs" : "state.mjs";
const inputs = new Map();
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
for (const site of sites) {
  const files = [shell(site), site + ".js", site + ".css", ...(site === "instagram" ? ["icons.js"] : [])];
  for (const name of [data(site), ...files.map(name => "public/" + name)]) {
    const path = file(site, name);
    inputs.set(path, read(source + "/" + path));
  }
}
const input = [...inputs.keys()].sort().map(key => digest(inputs.get(key)) + "  " + key + "\n").join("");
assert.equal(digest(input), expected, "Review any change to Grace before using its fixture renderers");
const license = read("LICENSE");
assert.equal(digest(license), "fe7af7798230b5b9b6b68de94c34366ef3b166151da34746a4f6a9fd53a448da", "Review the Grace license");
const { chromium } = await import("playwright").catch(cause => {
  throw new Error(help, { cause });
});
const browser = await chromium.launch();
const sandbox = mkdtempSync(join(tmpdir(), "grace-views-"));
const output = { revision, inputs: expected, products: {}, assets: {} };
try {
  mkdirSync(join(sandbox, "src"));
  writeFileSync(join(sandbox, "src/contract.mjs"),
    'export const createDefaultCredentials = () => ({displayName:"Fixture owner",username:"mholloway",email:"guest@team.example"});\n');
  for (const id of sites) {
    const path = file(id, data(id));
    mkdirSync(join(sandbox, file(id, "")), { recursive: true });
    writeFileSync(join(sandbox, path), inputs.get(path));
    const fixture = await import(pathToFileURL(join(sandbox, path)));
    const model = fixture.createState();
    const state = model.getState();
    state.signedIn = true;
    if (id === "instagram") state.currentUser = state.profiles.find(user => user.isSelf);
    if (id === "facebook") state.user = { name: "Fixture owner", email: "guest@team.example", avatar: state.people[0].avatar };
    if (id === "youtube") state.user = { displayName: "Fixture owner", handle: "@studio", initials: "FS" };
    const videos = id === "youtube" ? model.raw.videos : [];
    output.products[id] = await render(id, state, videos);
  }
  assert.equal(Object.values(output.products).reduce((sum, site) => sum + site.pages.length, 0), 32);
  const cache = join(process.cwd(), ".cache", "gtm");
  mkdirSync(cache, { recursive: true });
  const candidate = mkdtempSync(join(cache, "grace-views-"));
  writeFileSync(join(candidate, "grace-views.json"), JSON.stringify(output, null, 2) + "\n");
  writeFileSync(join(candidate, "LICENSE.grace"), license);
  process.stdout.write(candidate + "\n");
} finally {
  await browser.close();
  rmSync(sandbox, { recursive: true, force: true });
}

async function render(id, state, videos) {
  const resource = name => inputs.get(file(id, "public/" + name));
  const youtube = id === "youtube";
  const style = resource(id + ".css").toString().replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/([^{}]+)\{[^{}]*\}/g, (rule, selector) =>
      /login|signup|signin|fb-create-account|fb-wordmark|\.g-/.test(selector) ? "" : rule);
  assert.doesNotMatch(style, /url\(|@import|<\/style/i);
  const origin = "https://grace-fixtures.example";
  const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => errors.push(error.message.slice(0, 100)));
  await context.routeWebSocket("**/*", socket => socket.close());
  await context.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (url.origin === origin) {
      if (request.resourceType() === "document" && request.method() === "GET") {
        return route.fulfill({ body: resource(shell(id)), contentType: "text/html; charset=utf-8" });
      }
      if (path === "/api/" + id + "/state") return route.fulfill({ json: state });
      if (youtube && path === "/api/youtube/bootstrap") return route.fulfill({ json: { state, videos } });
      if (youtube && path === "/api/youtube/player") return route.fulfill({ json: { player: state.player } });
      const name = path.split("/").at(-1);
      if (name && resource(name) && /\.(js|css)$/.test(name)) {
        return route.fulfill({ body: resource(name), contentType: name.endsWith(".css") ? "text/css" : "text/javascript" });
      }
    }
    errors.push(url.origin + path);
    return route.abort();
  });
  const routes = { "/": "home" };
  if (id === "instagram") {
    routes["/explore/"] = "explore";
    state.profiles.forEach((profile, index) => { routes["/" + profile.handle + "/"] = "profile-" + index; });
    state.posts.forEach((post, index) => { routes["/p/" + post.id + "/"] = "post-" + index; });
  }
  if (id === "facebook") Object.assign(routes, { "/friends": "friends", "/watch": "watch", "/groups/feed/": "groups" });
  if (youtube) videos.forEach((video, index) => { routes["/watch?v=" + video.id] = "watch-" + index; });
  const items = (youtube ? videos : state.posts).map(item => item.id);
  const pages = [];
  const capture = async (key, path, video, label) => {
    const pageData = await page.evaluate(adapt, { id, routes, items, key, video });
    assert.deepEqual(errors, [], "Unexpected Grace traffic or render error");
    const html = pageData.html.replace(/data:image\/svg\+xml[^"'<> ]+/g, value => {
      assert.ok(decodeURIComponent(value).trim().endsWith("</svg>"), "Incomplete SVG image");
      const first = value.indexOf(",") + 1;
      const svg = decodeURIComponent(value.slice(first)).replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[a-fA-F\d]+);)/g, "&amp;");
      const image = value.slice(0, first) + encodeURIComponent(svg).replaceAll("'", "%27");
      const hash = digest(image);
      output.assets[hash] = image;
      return "__grace_svg_" + hash + "__";
    });
    assert.doesNotMatch(html, /<script|<iframe|<object|type="(?:password|email)"|href="(?!\/(?!\/)|#)|\bon\w+=|(?:href|action)="[^"]*(?:login|signin)|\bsrc="(?!__grace_svg_)/i);
    pages.push({ key, path, label, tags: pageData.tags, html, hash: digest(html) });
  };
  try {
    for (const [path, key] of Object.entries(routes)) {
      await page.goto(origin + path);
      const selector = youtube ? key === "home" ? "ytd-rich-grid-renderer" : "ytd-watch-metadata" :
        id === "instagram" ? ".ig-main" : ".fb-logo-link";
      await page.locator(selector).first().waitFor({ state: "attached" });
      const video = youtube ? new URL(origin + path).searchParams.get("v") : null;
      await capture(key, path, video, await page.title());
      if (id === "instagram" && key === "home") {
        await page.locator('[data-action="toggle-search"]').first().click();
        await page.locator("#ig-search-input").waitFor();
        await capture("search", path, null, "Search");
      }
      if (youtube && key === "home") {
        const chips = page.locator("yt-chip-cloud-chip-renderer");
        for (let index = 1; index < await chips.count(); index++) {
          const label = await chips.nth(index).textContent();
          await chips.nth(index).click();
          await capture("category-" + index, path, null, label.trim());
        }
      }
    }
  } catch (error) {
    process.stderr.write(id + " " + page.url() + " " + JSON.stringify(errors).slice(0, 300) + "\n");
    throw error;
  } finally {
    await context.close();
  }
  return { style, styleHash: digest(style), items, pages };
}

function adapt({ id, routes, items, key, video }) {
  const doc = document.documentElement.cloneNode(true);
  const body = doc.querySelector("body");
  const tags = {};
  for (const el of doc.querySelectorAll("*")) tags[el.localName] = (tags[el.localName] ?? 0) + 1;
  if (doc.querySelector('[type="password"],[type="email"]')) throw new Error("Only fictional feeds are allowed");
  const path = "/" + id + "/";
  const local = view => path + "grace?view=" + view;
  const bind = el => el.setAttribute("data-grace-bind", "");
  const disable = el => {
    el.setAttribute("aria-disabled", "true");
    el.setAttribute("tabindex", "-1");
    if (el.matches("button,input,textarea,select")) el.disabled = true;
  };
  const replace = (el, tag) => {
    const node = document.createElement(tag);
    for (const attr of Array.from(el.attributes)) node.setAttribute(attr.name, attr.value);
    node.append(...el.childNodes);
    el.replaceWith(node);
    return node;
  };
  const link = (el, href) => {
    const anchor = el.matches("a") ? el : replace(el, "a");
    anchor.href = href;
    anchor.removeAttribute("type");
    anchor.removeAttribute("disabled");
    if (anchor.hasAttribute("data-nav")) anchor.dataset.nav = href;
    bind(anchor);
    return anchor;
  };
  const token = (key, target) => {
    const index = items.indexOf(target);
    if (index < 0) throw new Error("Missing post for " + key);
    return "__grace_" + key + "_" + index + "__";
  };
  const hidden = (form, target) => {
    const el = document.createElement("input");
    el.type = "hidden";
    el.name = "target";
    el.value = target;
    form.append(el);
  };
  const submit = (form, action, target) => {
    form.setAttribute("action", path + "review/" + action);
    form.method = "post";
    form.autocomplete = "off";
    bind(form);
    hidden(form, target);
  };
  for (const el of doc.querySelectorAll("script,style,iframe,base,link,object,embed,noscript,meta[http-equiv]")) el.remove();
  for (const el of doc.querySelectorAll("*")) {
    for (const name of el.getAttributeNames()) {
      if (/^on|^(srcset|action|ping|formaction|target|download|autofocus|integrity|crossorigin|nonce)$/i.test(name)) el.removeAttribute(name);
    }
    if (el.hasAttribute("src") && !el.getAttribute("src").startsWith("data:image/svg+xml")) el.removeAttribute("src");
  }
  body.dataset.qaView = key;
  for (const anchor of doc.querySelectorAll("a")) {
    const href = anchor.getAttribute("href");
    if (Object.hasOwn(routes, href)) link(anchor, local(routes[href]));
    else if (href === "/playlist?list=WL" || href === "/feed/playlists") link(anchor, path + "saved");
    else {
      anchor.removeAttribute("href");
      anchor.removeAttribute("data-nav");
      disable(anchor);
    }
  }
  for (const toggle of doc.querySelectorAll('[data-action="toggle-search"]')) {
    link(toggle, local(key === "search" ? "home" : "search"));
  }
  const chips = doc.querySelectorAll("yt-chip-cloud-chip-renderer");
  chips.forEach((el, index) => {
    const a = document.createElement("a");
    a.append(...el.childNodes);
    a.setAttribute("role", "tab");
    a.setAttribute("aria-selected", el.getAttribute("aria-selected") || "false");
    el.removeAttribute("role");
    el.removeAttribute("tabindex");
    el.removeAttribute("aria-selected");
    el.append(a);
    link(a, local(index ? "category-" + index : "home"));
  });
  const input = doc.querySelector("#ig-search-input,#fb-search-input,#search-form #search");
  if (input) {
    const form = input.closest("form") ?? document.createElement("form");
    if (!form.parentNode) {
      form.id = "grace-search";
      body.append(form);
      input.setAttribute("form", form.id);
    }
    form.setAttribute("action", path + ({ instagram: "feed", facebook: "home", youtube: "channel/studio" })[id]);
    form.method = "get";
    input.name = "q";
    input.maxLength = 100;
    input.autocomplete = "off";
    bind(form);
    bind(input);
    const icon = doc.querySelector("#search-icon-legacy");
    if (icon) {
      icon.type = "submit";
      icon.setAttribute("form", form.id);
      bind(icon);
    }
  }
  for (const el of doc.querySelectorAll('[data-action="like"],[data-action="save"],#like-btn,#save-btn')) {
    const kind = el.dataset.action ?? (el.id === "like-btn" ? "like" : "save");
    const target = el.dataset.postId ?? video;
    const form = document.createElement("form");
    form.id = "review-" + kind + "-" + items.indexOf(target);
    form.hidden = true;
    submit(form, kind, target);
    body.append(form);
    const button = el.matches("button") ? el : replace(el, "button");
    button.type = "submit";
    button.name = "body";
    button.setAttribute("form", form.id);
    button.value = token(kind, target);
    button.setAttribute("aria-label", token(kind, target));
    button.setAttribute("aria-pressed", token(kind + "active", target));
    button.dataset.postId = target;
    bind(button);
    if (id === "facebook") {
      for (const item of button.childNodes) {
        if (item.nodeType === Node.TEXT_NODE && item.textContent.trim()) item.textContent = token(kind, target);
      }
    }
    if (id === "youtube" && kind === "save") button.textContent = token(kind, target);
  }
  for (const el of doc.querySelectorAll("[data-like-count],#like-count")) {
    el.textContent = token("likes", el.getAttribute("data-like-count") ?? video) + (id === "instagram" ? " likes" : "");
  }
  for (const el of doc.querySelectorAll(".fb-reactions-right span:first-child,ytd-comments h2")) {
    el.textContent = token("count", el.closest(".fb-card")?.dataset.postId ?? video);
    el.setAttribute("data-comment-count", "");
  }
  if (video) {
    doc.querySelector("#player-visual-state").textContent = "Grace fixture · Still image";
    const player = doc.querySelector("#movie_player");
    player.classList.remove("playing-mode");
    player.after(document.createTextNode(token("preview", video)));
    const like = doc.querySelector("#like-btn");
    like.firstChild.textContent = token("like", video) + " ";
    doc.querySelector("#dislike-btn").textContent = "Dislike";
    doc.querySelector("#ytp-play-btn").textContent = "▶";
    doc.querySelector("#ytp-mute-btn").textContent = "Vol";
    doc.querySelector("#ytp-fullscreen-btn").textContent = "□";
    const next = doc.querySelector(".ytp-next-button");
    if (next) next.textContent = "▶|";
  }
  for (const el of doc.querySelectorAll('[data-action="focus-comment"]')) {
    link(el, path + "compose/comment?target=" + encodeURIComponent(el.dataset.postId)).setAttribute("aria-label", "Comment");
  }
  for (const el of doc.querySelectorAll('[data-action="open-share"]')) {
    link(el, path + "compose/message").setAttribute("aria-label", "Share");
  }
  for (const el of doc.querySelectorAll(".fb-comment-input-box,.ig-comment-form,#comment-form")) {
    const form = el.matches("form") ? el : replace(el, "form");
    const field = form.querySelector("[data-comment-input],#comment-input");
    const target = field.dataset.commentInput ?? video;
    submit(form, "comment", target);
    const box = field.matches("div") ? replace(field, "textarea") : field;
    box.removeAttribute("contenteditable");
    box.name = "body";
    if (box.dataset.placeholder) box.placeholder = box.dataset.placeholder;
    box.required = true;
    box.maxLength = 5000;
    bind(box);
    const button = form.querySelector("button");
    button.type = "submit";
    button.disabled = false;
    button.setAttribute("aria-label", "Review comment");
    button.textContent = "Review";
    bind(button);
    form.before(document.createTextNode(token("comments", target)));
  }
  for (const item of doc.querySelectorAll('button,select,textarea,input:not([type="hidden"]),[role="button"],[role="tab"],[contenteditable]')) {
    if (!item.hasAttribute("data-grace-bind")) {
      item.removeAttribute("contenteditable");
      disable(item);
    }
  }
  for (const el of doc.querySelectorAll("[aria-disabled=true]")) el.title = "Unavailable in this fixture";
  for (const form of doc.querySelectorAll("form:not([data-grace-bind])")) form.setAttribute("inert", "");
  return { html: "<!doctype html>" + doc.outerHTML, tags };
}
