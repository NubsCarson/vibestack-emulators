import { verifyRequestLog } from "./request-log.mjs";
import { referenceCapture } from "../emulators/gtm/web/lab-reference.ts";
import { icon as labIcon, labIconPaths } from "../emulators/gtm/web/lab-icons.ts";
import { channelActions, channelSites } from "../emulators/gtm/web/lab-catalog.ts";
import { mailFolder, workspaceExamples } from "../emulators/gtm/web/lab-listings.ts";
import { createLabPages, labStyles } from "../emulators/gtm/web/lab-pages.ts";
import { conversationPage } from "../emulators/gtm/web/lab-conversations.ts";
import { icon as sharedIcon } from "../src/ui.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { escapeHtml } from "vibestack/emulate";
import { readFileSync } from "node:fs";
import { gtmServiceNames, startGtmService } from "../emulators/gtm/service.ts";
import { linkedinExample, pinsExample, reelExample, socialExamples, threadsExample, xVideoExample } from "../emulators/gtm/api/social-fixtures.ts";
import { apolloFilters, searchQuery } from "../emulators/gtm/api/apollo-query.ts";
import { decodeFeed } from "../emulators/gtm/api/boards-feed.ts";
import { emulatorConnection, startMailEmulator } from "../emulators/gtm/api/mail-emulator.ts";

const token = name => "Bearer rehearsal-" + name;
const json = { "content-type": "application/json" };
const send = body => ({ method: "POST", headers: json, body: JSON.stringify(body) });
const form = fields => ({ method: "POST", body: new URLSearchParams(fields) });

function client(origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  async function request(path, options = {}, expected = 200) {
    const url = new URL(path, origin);
    assert.equal(url.origin, origin);
    const response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, expected, (options.method ?? "GET") + " " + path + " returned " + response.status);
    return response;
  }
  const api = async (...args) => (await request(...args)).json();
  const html = async (...args) => (await request(...args)).text();
  const as = (name, headers) => async (path, options = {}, expected) =>
    api(path, { ...options, headers: { authorization: token(name), ...headers, ...options.headers } }, expected);
  const state = async () => (await api("/__control/state")).state;
  return { origin, request, api, html, as, state };
}

async function apollo({ api, state }) {
  const post = { method: "POST", headers: json };
  const search = "/api/v1/mixed_people/api_search?person_titles%5B%5D=Founder";
  const { people, total_entries } = await api(search, post);
  assert.equal(total_entries, 1);
  assert.equal(people[0].email, undefined);
  const match = "/api/v1/people/match?id=" + people[0].id +
    "&reveal_personal_emails=false&reveal_phone_number=false&run_waterfall_email=false&run_waterfall_phone=false";
  await api(match.replace("emails=false", "emails=true"), post, 422);
  assert.equal((await state()).credits, 0);
  const { person, request_id_str } = await api(match, post);
  assert.equal(person.id, people[0].id);
  assert.equal(person.email, "avery@orbit.example");
  assert.deepEqual((await state()).receipts, [{ request_id_str, id: person.id, credits: 1 }]);
}

async function boards({ api, state }) {
  const greenhouse = await api("/v1/boards/open/jobs?content=true");
  assert.equal(greenhouse.meta.total, 2);
  const lever = await api("/v0/postings/paged?mode=json&skip=50&limit=50");
  assert.equal(lever.length, 3);
  const ashby = await api("/posting-api/job-board/example");
  assert.deepEqual(ashby.jobs.map(job => job.isListed), [true, false]);
  assert.equal((await state()).reads, 3);
  await api("/__control/reset", send({}));
  assert.equal((await state()).reads, 0);
}

async function community({ as }) {
  const youtube = as("youtube");
  const post = { channel: "youtube", receipt: "local_00001" };
  assert.equal((await youtube("/__control/seed", send(post))).seeded, true);
  assert.equal((await youtube("/__control/seed", send(post))).seeded, false);
  const path = "/youtube/v3/commentThreads?videoId=" + post.receipt + "&part=snippet&order=time&textFormat=plainText&maxResults=10";
  const { items } = await youtube(path);
  const [question, stop] = items.map(row => row.snippet.topLevelComment);
  assert.equal(stop.snippet.textDisplay, "STOP");
  const reply = (parentId, code) => youtube("/youtube/v3/comments?part=snippet",
    send({ snippet: { parentId, textOriginal: "The demo starts at noon." } }), code);
  await reply(stop.id, 400);
  await reply(question.id, 200);
  await reply(question.id, 400);
  assert.deepEqual((await youtube(path)).items.map(row => row.snippet.totalReplyCount), [1, 0]);
}

async function mail({ as }) {
  const gmail = as("gmail");
  const base = "/gmail/v1/users/me/";
  const before = await gmail(base + "profile");
  assert.equal(before.messagesTotal, 0);
  const raw = Buffer.from("To: example@studio.example\r\nSubject: Workshop\r\n\r\nDraft for local review.").toString("base64url");
  const draft = await gmail(base + "drafts", send({ message: { raw } }));
  assert.deepEqual(draft.message.labelIds, ["DRAFT"]);
  await gmail(base + "messages/send", send({ raw }), 404);
  const after = await gmail(base + "profile");
  assert.equal(after.threadsTotal, 1);
  assert.equal(after.messagesTotal, 1);
  assert.notEqual(after.historyId, before.historyId);
}

async function marketing({ html, state }) {
  const path = "/action/email/message";
  const binding = escapeHtml('spec/index.md, "Story: Participate on a site"');
  assert.ok((await html(path)).includes('data-story="' + binding + '" data-quint="participate"'));
  const action = {
    productId: "demo", accountId: "operator", id: "first", target: "operator@studio.example",
    subject: "Workshop", body: "Would you like a local preview?", amountCents: "0", scenario: "stop",
  };
  await assert.rejects(html("https://outside.invalid/"), assert.AssertionError);
  const desk = await html("/");
  assert.match(desk, /<title>Channel lab<\/title>[\s\S]*Channel lab<\/strong>[\s\S]*<h1>Channel lab<\/h1>/);
  for (const kind of ["Send message", "Search", "Run test ad"]) assert.match(desk, new RegExp(`<nav class="tiles" aria-label="${kind}">`));
  assert.match(await html(path, { ...form(action), headers: { origin: "https://outside.invalid" } }, 403), /Local requests only/);
  assert.equal((await state()).deliveries, 0);
  assert.match(await html(path, form(action)), /data-state="confirmed"/);
  assert.match(await html(path, form(action)), /data-replayed="true"/);
  assert.match(await html("/inbox"), /STOP\. Please unsubscribe/);
  assert.match(await html(path, form({ ...action, id: "later" }), 403), /Recipient unsubscribed/);
  const result = await state();
  assert.equal(result.deliveries, 1);
  assert.equal(result.replies, 1);
}

async function pageReels({ as, origin }) {
  const page = as("page-reels");
  const path = "/v27.0/me/video_reels";
  const { video_id, upload_url } = await page(path, form({ upload_phase: "start" }));
  assert.equal(upload_url, origin + "/video-upload/v27.0/" + video_id);
  const body = Buffer.from(socialExamples.youtube.videoBase64, "base64");
  const upload = {
    method: "POST", body, headers: {
      authorization: "OAuth rehearsal-page-reels", "content-type": "application/octet-stream",
      offset: "0", file_size: String(body.length),
    },
  };
  assert.equal((await page(upload_url, upload)).success, true);
  const description = "Local workshop preview";
  const finish = form({ upload_phase: "finish", video_state: "PUBLISHED", video_id, description });
  assert.equal((await page(path, finish)).success, true);
  const video = "/v27.0/" + video_id;
  const result = await page(video + "?fields=status,created_time,from,id,description");
  assert.equal(result.description, description);
  assert.equal(result.status.publishing_phase.publish_status, "published");
  assert.equal(result.rehearsal_video_sha256, createHash("sha256").update(body).digest("hex"));
  const metrics = await page(video + "/video_insights?metric=blue_reels_play_count");
  assert.equal(metrics.data[0].values[0].value, 83);
}

async function pinterest({ as }) {
  const pins = as("pinterest");
  const { boardId, title, text, altText, link, imageBase64 } = pinsExample;
  const { id } = await pins("/v5/pins", send({
    board_id: boardId, title, description: text, alt_text: altText, link,
    media_source: { source_type: "image_base64", content_type: "image/png", data: imageBase64 },
  }), 201);
  const pin = await pins("/v5/pins/" + id + "?pin_metrics=true");
  assert.equal(pin.title, title);
  assert.equal(pin.board_id, boardId);
  assert.equal(pin.pin_metrics.lifetime_metrics.comment, 3);
}

async function professional({ request, as }) {
  const headers = {
    authorization: token("linkedin"), "x-restli-protocol-version": "2.0.0", "linkedin-version": "202611",
  };
  const post = send({
    author: "urn:li:person:" + linkedinExample.accountId, commentary: linkedinExample.text,
    visibility: "PUBLIC", lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false,
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
  });
  const created = await request("/rest/posts", { ...post, headers: { ...headers, ...json } }, 201);
  const id = created.headers.get("x-restli-id");
  await created.body?.cancel();
  assert.match(id, /^urn:li:share:\d+$/);
  const linkedin = as("linkedin", headers);
  const published = await linkedin("/rest/posts/" + encodeURIComponent(id) + "?viewContext=READER");
  assert.equal(published.id, id);
  assert.equal(published.commentary, linkedinExample.text);
}

async function social({ as, api, request }) {
  const x = as("x");
  const { accountId, text } = socialExamples.x;
  await api("/2/tweets", send({ text }), 401);
  const { data } = await x("/2/tweets", send({ text }), 201);
  const post = await x("/2/tweets/" + data.id + "?tweet.fields=author_id,public_metrics");
  assert.equal(post.data.text, text);
  assert.equal(post.data.author_id, accountId);
  assert.equal(post.data.public_metrics.impression_count, 83);
  const tiktok = as("tiktok");
  const bytes = Buffer.from(socialExamples.tiktok.videoBase64, "base64");
  const start = await tiktok("/v2/post/publish/inbox/video/init/", send({
    source_info: { source: "FILE_UPLOAD", video_size: bytes.length, chunk_size: bytes.length, total_chunk_count: 1 },
  }));
  const { upload_url, publish_id } = start.data;
  await request(upload_url, { method: "PUT", body: bytes, headers: {
    "content-type": "video/mp4", "content-range": "bytes 0-" + (bytes.length - 1) + "/" + bytes.length,
  } }, 201);
  const published = await tiktok("/_rehearsal/publish", send({ receipt: "inbox:" + publish_id }));
  const query = async fields => {
    const result = await tiktok("/v2/video/query/?fields=" + fields, send({ filters: { video_ids: [published.id] } }));
    assert.equal(result.data.videos.length, 1);
    return result.data.videos[0];
  };
  const counters = "id,view_count,like_count,comment_count,share_count";
  const legacy = await query(counters);
  assert.equal(legacy.id, published.id);
  assert.ok(!Object.hasOwn(legacy, "create_time"));
  const { create_time, ...video } = await query(counters + ",create_time");
  assert.ok(Number.isSafeInteger(create_time) && create_time > 0 && create_time <= Math.floor(Date.now() / 1000));
  assert.deepEqual(video, legacy);
}

async function threads({ as }) {
  const client = as("threads");
  const { accountId, text } = threadsExample;
  const path = "/v1.0/" + accountId + "/threads";
  const container = await client(path, form({ media_type: "TEXT", text }));
  const status = async () => (await client("/v1.0/" + container.id + "?fields=id,status")).status;
  assert.equal(await status(), "FINISHED");
  const post = await client(path + "_publish", form({ creation_id: container.id }));
  assert.equal(await status(), "PUBLISHED");
  const view = await client("/v1.0/" + post.id + "?fields=id,owner,text,media_type,timestamp");
  assert.equal(view.text, text);
  assert.equal(view.owner.id, accountId);
}

function references() {
  const digest = text => createHash("sha256").update(text).digest("hex");
  const notice = "This form sends an email to the sample team.";
  const shell = (heading, dialog) => `<!doctype html><html lang="en"><head><title>${heading}</title></head><body><header>
    <button class="menu" aria-expanded="false" aria-controls="navigation" type="submit" form="lab-sections" name="view" value="menu" data-qa-nav="">Menu</button>
    <nav id="navigation" aria-label="Main"><a href="/sample-launch/reference?view=security" data-qa-nav="">Security</a></nav></header>
    <main><h1>${heading}</h1><p class="destination">Email <a href="/sample-launch/reference?view=inquiry" data-qa-nav="">us</a></p></main>
    <dialog aria-labelledby="${dialog}-title" id="${dialog}"><h2 id="${dialog}-title">${heading}</h2><p>${notice}</p></dialog></body></html>`;
  const page = (key, heading, dialog) => {
    const html = shell(heading, dialog);
    return { key, scene: key, title: heading, heading, html, hash: digest(html), tags: { main: 1, dialog: 1 } };
  };
  const capture = {
    date: "2026-01-01", inputs: { "/": digest("sample") },
    products: { "sample-launch": {
      source: "Fictional launch page", label: "Local prerender", style: "body{margin:0}", views: 2, url: "http://127.0.0.1/",
      input: "/", pages: [page("home", "Launch", "contact"), page("security", "Security", "data")],
      overlays: { menu: { page: "home", open: "navigation" }, inquiry: { page: "home", open: "contact" }, data: { page: "security", open: "data" } },
      inquiry: "enterprise", notice,
    } },
  };
  const { referencePage, sourceDetails } = referenceCapture(capture, new URL("./reference-scenes/", import.meta.url));
  assert.equal(sourceDetails("missing"), undefined);
  assert.throws(() => referencePage("missing", new URLSearchParams()), /Unknown reference/u);
  const { pages, hash } = sourceDetails("sample-launch");
  assert.equal(hash, capture.inputs["/"]);
  assert.deepEqual(pages.map(row => row.view), ["home", "security"]);
  for (const { view, sha256 } of pages) {
    const html = referencePage("sample-launch", new URLSearchParams({ view }));
    assert.ok(html.includes('data-reference="' + sha256 + '"'));
    assert.doesNotMatch(html, /<script\b|This form sends an email/iu);
  }
  const inquiry = referencePage("sample-launch", new URLSearchParams({ view: "inquiry" }));
  assert.match(inquiry, /href="\/sample-launch\/compose\/enterprise"/u);
  assert.match(inquiry, /No email will be sent/u);
  const binding = escapeHtml('spec/index.md, "Story: Participate on a site"');
  assert.ok(inquiry.includes('data-story="' + binding + '" data-quint="participate"'));
  assert.match(inquiry, /id="contact" open>/u);
  assert.match(inquiry, /<main inert/u);
  const menu = referencePage("sample-launch", new URLSearchParams({ view: "menu" }));
  assert.match(menu, /<nav class="open" id="navigation"/u);
  assert.match(menu, /aria-expanded="true"/u);
  assert.match(referencePage("sample-launch", new URLSearchParams({ view: "data" })), /id="data" open>/u);
  assert.throws(() => referencePage("sample-launch", new URLSearchParams({ view: "home", extra: "1" })), /one reference view/u);
}

function labPages() {
  for (const name of Object.keys(labIconPaths)) assert.equal(labIcon(name), sharedIcon(name), "lab icon " + name + " matches the shared set");
  const tokens = css => new Map([...css.matchAll(/(--[\w-]+):([^;}]+)/g)].map(([, name, value]) => [name, value.trim()]));
  const literal = value => { while (/^var\(--[\w-]+,.*\)$/.test(value)) value = value.replace(/^var\(--[\w-]+,(.*)\)$/, "$1"); return value; };
  const shared = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.deepEqual(new Map([...tokens(labStyles.slice(0, labStyles.indexOf("}")))].map(([name, value]) => [name, literal(value)])),
    tokens(shared.slice(shared.indexOf(":root"), shared.indexOf("}", shared.indexOf(":root")))), "lab tokens match the shared set");
  const sites = channelSites();
  const pages = createLabPages({
    documentPage: (title, content) => content, actions: channelActions, charged: entry => entry.packet.amountCents ?? 0,
    paid: () => false, billing: () => true, outcome: () => "", pinAlt: "Pin",
  });
  const packet = { id: "first", productId: "demo", accountId: "operator", channel: "email", kind: "message", target: "maya@example.test", subject: "Workshop", body: "Saturday at 10." };
  const entry = { packet, result: { state: "confirmed", text: "Accepted", receipt: "sim-1", reply: "STOP", metrics: { impressions: 5, clicks: 1 } }, refunded: false };
  const email = sites.get("email");
  const linkedin = sites.get("linkedin");
  const rendered = [
    ...["out", "challenge", "consent"].map(phase => pages.accessPage(email, phase, phase === "challenge")),
    pages.workspacePage(email, [entry], pages.feedPage(email, workspaceExamples(email), [entry], "", false)),
    pages.composePage(email, "message", "maya@example.test"), pages.reviewPage(email, { ...packet, amountCents: 300 }),
    pages.resultPage(email, entry, [entry]), pages.inboxPage(email, [entry], true),
    conversationPage(linkedin, "web/linkedin/feed", new URLSearchParams(), workspaceExamples(linkedin), [], false),
  ];
  for (const html of rendered) {
    for (const [control, label, title] of html.matchAll(/<(?:a|button)[^>]*class="icon-btn"[^>]*?aria-label="([^"]*)" title="([^"]*)"[^>]*>/g)) {
      assert.equal(label, title, "tooltip equals the accessible name");
      assert.match(control, /data-story="spec\/index\.md, &quot;Story: [^"]+" data-quint="\w+"/);
    }
    assert.equal(html.match(/class="icon-btn"/g)?.length ?? 0, [...html.matchAll(/class="icon-btn"[^>]*aria-label=/g)].length, "every icon-only control has a name");
    assert.doesNotMatch(html, /class="pill (?:ok|warn|bad)"|No money moves|history retained|No password needed|Measures<\/h3>|Start again/);
    for (const svg of html.match(/<svg\b[^>]*>/g) ?? []) assert.match(svg, /class="icon"[^>]*aria-hidden="true"/);
  }
  const workspace = rendered[3];
  for (const name of ["Home", "Inbox", "Activity", "Billing", "Sign out"]) assert.match(workspace, new RegExp(`aria-label="${name}" title="${name}"`));
  assert.match(workspace, /<button type="submit" class="icon-btn" aria-label="Sign out" title="Sign out" data-story="[^"]+" data-quint="signOut">/);
  assert.match(workspace, /<span class="stat" title="Recorded attempts">.*1<span class="sr-only"> attempts<\/span>/);
  assert.match(rendered[1], /role="alert">.*Access denied or expired<\/p>/);
  assert.match(rendered[1], /Deny<\/button><\/form><form [^>]+><button type="submit" data-story="[^"]+Enter a simulation[^"]+" data-quint="verify">/);
  assert.match(rendered[0], /data-quint="signIn">.*Use fixture account<\/button>/);
  assert.match(rendered[5], /action="\/email\/cancel">.*data-quint="search">.*action="\/email\/commit">.*data-quint="checkout">/s);
  assert.match(rendered[5], /class="stat warn" title="Test balance">.*300 USD cents/);
  assert.match(rendered[6], /class="state confirmed">.*confirmed · Accepted/);
  assert.match(rendered[6], /<dl class="metric" data-metrics="[^"]+"><div><dt>impressions<\/dt><dd>5<\/dd>/);
  assert.match(rendered[7], /class="stat bad">.*Replies closed/);
}

async function clientHelpers() {
  const query = searchQuery(apolloFilters({ person_titles: ["Founder", "Owner"], q_keywords: "bakery", page: 2, per_page: 10 }));
  assert.equal(query.toString(), "person_titles%5B%5D=Founder&person_titles%5B%5D=Owner&q_keywords=bakery&page=2&per_page=10");
  const feed = decodeFeed({ jobs: [{ id: 7, title: "Baker", absolute_url: "https://jobs.example/7" }] });
  assert.equal(feed._tag, "Some");
  assert.equal(decodeFeed({ jobs: "none" })._tag, "None");
  for (const [example, channel] of [[xVideoExample, "x"], [reelExample, "instagram"]]) {
    assert.equal(example.channel, channel);
    assert.equal(example.accountId, socialExamples[channel].accountId);
  }
  const digest = createHash("sha256").update(Buffer.from(xVideoExample.videoBase64, "base64")).digest("hex");
  assert.equal(xVideoExample.assetHash, digest);
  assert.equal(reelExample.videoUrl, "https://media.example.com/" + digest + ".mp4");
  const mail = await startMailEmulator();
  try { assert.equal(emulatorConnection(mail), undefined); } finally { await mail.close(); }
}

function deliveryNotices() {
  const site = channelSites().get("email");
  const target = "missing@studio.example";
  const packet = { id: "bounced", productId: "demo", accountId: "operator", channel: "email", kind: "send", target,
    subject: "Workshop", body: "Would you like a local preview?", scenario: "bounce" };
  const entries = [{ packet, result: { state: "confirmed", text: "Sent", reply: "Delivery failed." }, refunded: false }];
  const inbox = mailFolder(site, "inbox", entries);
  assert.match(inbox, /<span email="mailer-daemon@googlemail\.com">Mail Delivery Subsystem<\/span>/u);
  assert.match(inbox, /Delivery Status Notification \(Failure\)/u);
  assert.match(inbox, /wasn&#39;t delivered to missing@studio\.example/u);
  assert.match(inbox, /data-bounce-to="missing@studio\.example"/u);
  const sent = mailFolder(site, "sent", entries);
  assert.match(sent, /<span email="studio@field-notes\.example">Studio<\/span>/u);
  assert.doesNotMatch(sent, /mailer-daemon/u);
  assert.doesNotMatch(mailFolder(site, "inbox", [{ ...entries[0], packet: { ...packet, scenario: "positive" } }]), /mailer-daemon/u);
}

const scenarios = { apollo, boards, community, mail, marketing, "page-reels": pageReels, pinterest, professional, social, threads };

export async function runGtmSmoke() {
  assert.deepEqual(Object.keys(scenarios).sort(), [...gtmServiceNames].sort());
  await assert.rejects(startGtmService("constructor"), /Choose a GTM service/);
  await assert.rejects(startGtmService("boards", 443), /port/);
  references();
  labPages();
  deliveryNotices();
  await clientHelpers();
  const passed = [];
  for (const name of gtmServiceNames) {
    const service = await startGtmService(name);
    try {
      const local = client(service.origin);
      const health = await local.api("/health");
      const identities = { marketing: "gtm-rehearsal", pinterest: "pins" };
      assert.equal(health.service, identities[name] ?? name);
      await scenarios[name](local);
      if (["apollo","boards","marketing"].includes(name)) await verifyRequestLog(service.origin);
      passed.push(name);
    } catch (cause) {
      throw new Error("GTM service smoke failed for " + name, { cause });
    } finally {
      await service.close();
    }
  }
  return passed;
}

if (import.meta.main) {
  const passed = await runGtmSmoke();
  process.stdout.write("Verified " + passed.length + " local GTM services · " + passed.join(", ") + "\n");
}
