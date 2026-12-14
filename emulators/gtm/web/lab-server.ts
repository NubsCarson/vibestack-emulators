// spec/index.md, "Story: Enter a simulation"
// spec/index.md, "Story: Participate on a site"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Review and confirm"
import { ok as requireThat } from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { scenarios, type BrowserAction } from "./browser-surfaces.ts";
import { feeds, inboxFor, type Article, type Attachment, type Entry as BaseEntry } from "./lab-catalog.ts";
import { booking, mailFolder } from "./lab-listings.ts";
import { activeVersion, detailPath, reaction, selected } from "./lab-feed.ts";
import { goalFor, launchCopy, launchSites, referencePage, type Operation, type Site } from "./lab-launch.ts";
import { conversationLink, conversationPage, conversationReview } from "./lab-conversations.ts";
import { campaignPages, type LabTheme } from "./lab-studio.ts";
import type { labMedia } from "./lab-media.ts";

export type LabDocument = { path: string; html: string; status: number };
type Observer = (record: LabDocument) => void;
type Respond = (html: string, status?: number, script?: string) => void;
type Comment = NonNullable<BaseEntry["packet"]["comment"]>;
export type CampaignPacket<C extends Comment = Comment> = BrowserAction & {
  kind: Operation; version?: string; asset?: Attachment; comment?: C;
};
export type CampaignResult<C extends Comment = Comment> = Omit<BaseEntry["result"], "comments"> & {
  comments?: C[]; submittedAt?: number;
  outcome?: { event: string; campaign: string; revenueCents: number; audiences: readonly { id: string; successes: number }[] };
};
export type CampaignEntry<C extends Comment = Comment> = {
  packet: CampaignPacket<C>; result: CampaignResult<C>; refunded: boolean;
};
type Services<C extends Comment, T> = {
  close: () => Promise<void>;
  media: ReturnType<typeof labMedia>;
  articles: (site: Site) => Promise<readonly Article[]>;
  perform: (packet: CampaignPacket<C>) => Promise<CampaignResult<C>>;
  reconcile: (packet: CampaignPacket<C>) => Promise<CampaignResult<C>>;
  finish: (entry: CampaignEntry<C>) => Promise<CampaignResult<C>>;
  refund: (id: string) => void;
  endpoints: T;
};

export function campaignLab<C extends Comment, T>(config: LabTheme & {
  labAccess: (phase: string, step: string) => string;
  labCommit: (phase: string, fresh: boolean, allowed: boolean, stopped: boolean, used: boolean) => boolean;
  reportPage: () => string;
  reportScript: string;
  startLabServices: () => Promise<Services<C, T>>;
}) {
  const { ownBindings, sites, labAccess, labCommit, reportPage, reportScript, startLabServices } = config;
  const {
    accessPage, charged, composePage, directory, feedPage, inboxPage, labPrototype, landingPage, launchCompose,
    noticePage, paid, resultPage, reviewPage, workspacePage, graceLink, gracePage,
  } = campaignPages(config);
  type Packet = CampaignPacket<C>;
  type Entry = CampaignEntry<C>;
  type Result = CampaignResult<C>;
  type LabServices = Services<C, T>;
  type Access = { phase: string; review?: Packet };
  type State = {
    sessions: Map<string, Access>; entries: Entry[]; busy: boolean; stopped: Set<string>;
    articles?: readonly Article[];
  };

  function check(value: unknown): asserts value {
    requireThat(value, "Invalid fixture request");
  }

  function fixtureSession(req: IncomingMessage, res: ServerResponse, site: Site, state: State) {
    const cookie = req.headers.cookie;
    const prefix = "autogtm-qa-" + String(res.socket?.localPort) + "=";
    const key = cookie?.slice(prefix.length) ?? "";
    check(cookie === undefined || (req.headersDistinct.cookie?.length === 1 && cookie.startsWith(prefix) &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key)));
    const prior = state.sessions.get(key);
    check(prior || req.method === "GET");
    const access: Access = prior ?? { phase: "out" };
    const rotate = () => {
      state.sessions.delete(key);
      const next = randomUUID();
      if (state.sessions.size >= 64) {
        const oldest = state.sessions.keys().next().value;
        if (oldest) state.sessions.delete(oldest);
      }
      state.sessions.set(next, access);
      res.setHeader("set-cookie", prefix + next + "; Path=/" + site.id + "/; HttpOnly; SameSite=Strict");
    };
    if (!prior) rotate();
    return { access, rotate };
  }

  function send(res: ServerResponse, body: string, status = 200, script?: string) {
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
      "content-security-policy": (script ? "script-src '" + script + "'; " : "") + "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "referrer-policy": "same-origin", "x-content-type-options": "nosniff",
    });
    res.end(body);
  }

  function redirect(res: ServerResponse, site: Site, page = site.home) {
    res.writeHead(303, { location: "/" + site.id + "/" + page, "cache-control": "no-store" });
    res.end();
  }

  async function readFields(req: IncomingMessage) {
    const length = Number(req.headers["content-length"]);
    check(req.headers["content-type"] === "application/x-www-form-urlencoded" && !req.headers["transfer-encoding"] &&
      Number.isSafeInteger(length) && length >= 0 && length <= 65536);
    const buffers: Buffer[] = [];
    let size = 0;
    for await (const block of req) {
      check(Buffer.isBuffer(block));
      size += block.length;
      check(size <= length);
      buffers.push(block);
    }
    check(size === length);
    const data = new URLSearchParams(Buffer.concat(buffers).toString("utf8"));
    check(new Set(data.keys()).size === data.size);
    return data;
  }

  function destination(site: Site, kind: Operation) {
    if (site.section === "Mail") return "mira@market.example";
    if (kind === "message" || kind === "reply") return "maya@example.test";
    if (kind === "record") return "Maya Ortiz";
    if (kind === "ad") return "Brooklyn · Adult workshop audience";
    return "Field Notes";
  }

  function targetFor(site: Site, state: State, kind: Operation, target: string) {
    if (kind === "edit" || kind === "archive") {
      check(activeVersion(state.entries, target));
      return;
    }
    if (kind === "match" || kind === "rsvp" || kind === "comment" || kind === "like" || kind === "save") {
      check(state.articles?.some(row => row.id === target));
      return;
    }
    if (kind === "reply" && target !== destination(site, kind)) {
      const comment = state.entries.flatMap(row => row.result.comments ?? []).find(row => row.key === target);
      check(comment?.canReply && !comment.suppressed);
      return comment;
    }
    check(target === destination(site, kind));
  }

  function readPacket(site: Site, state: State, kind: Operation, data: URLSearchParams, asset?: Attachment): Packet {
    if (site.section === "Launch") {
      const goal = goalFor(site.id, kind);
      const network = site.id === "the-network";
      check(data.get("goal") === goal && (network ? data.size === 3 && data.get("adult") === "yes" &&
        data.get("requested") === "yes" : data.size === 1));
      return { id: randomUUID(), productId: "launch", accountId: "pilot", channel: site.id, kind,
        target: "guest@team.example", subject: "Your requested " + site.label + " update",
        body: launchCopy[goal] + "\n\n" + site.label + " · 100 Example Plaza, Brooklyn NY 11201\nReply STOP to opt out.",
        ...(goal === "walk" ? { amountCents: 500 } : {}) };
    }
    const target = data.get("target") ?? "";
    const comment = targetFor(site, state, kind, target);
    const prior = kind === "edit" || kind === "archive" ? activeVersion(state.entries, target) : undefined;
    check(!prior || (data.get("version") === prior.id && (kind !== "edit" || data.get("body")?.trim() !== prior.body)));
    const payment = paid(site, kind);
    const title = site.section === "Mail" || (["youtube", "pinterest"].includes(site.id) && kind === "post");
    const subjectKey = site.section === "Mail" ? "subjectbox" : "subject";
    const fields = ["target", ...(prior ? ["version"] : []), ...(kind === "match" ? [] : ["body"]), ...(title ? [subjectKey] : []),
      ...(asset ? ["asset"] : []), ...(payment ? ["amount"] : []),
      ...(payment || kind === "message" || kind === "send" ? ["scenario"] : [])];
    check(!asset || data.get("asset") === asset.hash);
    check(fields.length === data.size && fields.every(name => data.has(name)));
    const body = kind === "match" ? "Match one fictional business profile" : data.get("body")?.replaceAll("\r\n", "\n").trim();
    const subject = data.get(subjectKey)?.trim();
    const amount = data.get("amount");
    const amountCents = Number(amount);
    const scenario = scenarios.find(name => name === (data.get("scenario") ?? "silent"));
    check(body && body.length <= 5000 && !body.includes("\0") && (!title || (subject && subject.length <= 100 && !/[\p{Cc}]/u.test(subject))));
    if (kind === "rsvp") check(body === booking(state.entries, target));
    if (kind === "like" || kind === "save") check(body === reaction(state.entries, target, kind));
    check(!payment || (amount && /^[1-9]\d{0,5}$/.test(amount) && amountCents <= 100000));
    if (kind === "send") check(scenario === "silent" || scenario === "positive" || scenario === "stop");
    check(scenario && scenario !== "takeover" && (!payment || scenario === "silent" || scenario === "timeout"));
    return { id: randomUUID(), productId: "lab", accountId: site.id, channel: site.id, kind, body, target, scenario,
      ...(prior ? { version: prior.id } : {}), ...(asset ? { asset } : {}), ...(comment ? { comment } : {}), ...(title ? { subject } : {}), ...(payment ? { amountCents } : {}) };
  }

  function blocked(state: State, packet: Packet) {
    if (packet.version) return packet.version !== activeVersion(state.entries, packet.target)?.id;
    if (packet.kind === "rsvp") return packet.body !== booking(state.entries, packet.target);
    if (packet.kind === "like" || packet.kind === "save") return packet.body !== reaction(state.entries, packet.target, packet.kind);
    return (["message", "reply", "draft", "send"].includes(packet.kind) && state.stopped.has(packet.target)) ||
      Boolean(packet.comment && (!packet.comment.canReply || packet.comment.suppressed));
  }

  async function commit(site: Site, state: State, access: Access, services: LabServices, key: string, declined: boolean) {
    const packet = access.review;
    check(packet && state.entries.length < 100 && (!declined || paid(site, packet.kind)));
    check(labCommit(access.phase, packet.id === key, site.operations.includes(packet.kind), blocked(state, packet),
      state.entries.some(entry => entry.packet.id === key)));
    if (packet.kind === "comment") targetFor(site, state, packet.kind, packet.target);
    delete access.review;
    const entry: Entry = { packet, result: { state: "uncertain", text: "Awaiting acknowledgement" }, refunded: false };
    state.entries.unshift(entry);
    if (packet.kind === "rsvp" || packet.kind === "like" || packet.kind === "save") {
      entry.result = { state: "confirmed", text: packet.body + " · local feed only", receipt: "fixture-" + key };
      return;
    }
    if (declined) {
      entry.result = { state: "rejected", text: "Payment declined" };
      return;
    }
    try {
      entry.result = await services.perform(packet);
      if (entry.result.state === "confirmed") {
        publishToFeed(state, entry);
        if (packet.scenario === "stop" || packet.scenario === "bounce") state.stopped.add(packet.target);
        if (packet.comment) packet.comment.canReply = false;
      }
    } catch {
      entry.result = { state: "uncertain", text: "Unable to confirm the fixture result. Inspect activity before continuing." };
    }
  }

  function publishToFeed(state: State, entry: Entry) {
    const { id, kind, body, subject } = entry.packet;
    if (kind === "edit" || kind === "archive") {
      const target = entry.packet.target;
      state.articles = kind === "archive" ? state.articles?.filter(row => row.id !== target) :
        state.articles?.map(row => row.id === target ? { ...row, body } : row);
      return;
    }
    if (kind !== "post" && kind !== "reel" && kind !== "clip" && kind !== "record") return;
    const article = { id, slug: id, title: subject ?? (kind === "record" ? "Saved record" : "Studio update"), body,
      author: "Studio", comments: [], image: entry.packet.asset ? "/" + entry.packet.channel + "/media/" + entry.packet.asset.poster : "" };
    state.articles = [article, ...(state.articles ?? [])];
  }

  async function change(site: Site, state: State, access: Access, services: LabServices, route: string, data: URLSearchParams) {
    const id = data.get("id");
    check(id && data.size === 1);
    if (route === "cancel") {
      check(access.review?.id === id);
      delete access.review;
      return site.home;
    }
    if (route === "commit" || route === "decline") {
      await commit(site, state, access, services, id, route === "decline");
    } else {
      const entry = state.entries.find(item => item.packet.id === id);
      check(entry);
      if (route === "refund") {
        check(charged(entry) > 0);
        if (entry.packet.kind === "walk") {
          services.refund(entry.packet.id);
          if (entry.result.outcome) entry.result.outcome.revenueCents = 0;
        }
        entry.refunded = true;
      } else if (route === "finish") {
        check(entry.result.state === "pending");
        const prior: Result = entry.result;
        entry.result = { ...prior, state: "uncertain", text: "Creator confirmation pending reconciliation" };
        entry.result = await services.finish({ ...entry, result: prior });
        publishToFeed(state, entry);
      } else {
        check(route === "lookup" && entry.result.state === "uncertain" && entry.packet.scenario === "timeout");
        entry.result = await services.reconcile(entry.packet);
      }
    }
    return "activity/" + id;
  }

  async function view(site: Site, state: State, access: Access, route: string, query: URLSearchParams, services: LabServices) {
    const { entries } = state;
    if (route === "review") {
      check(access.review);
      return reviewPage(site, access.review);
    }
    if (route === inboxFor(site) && site.operations.includes("reply")) return inboxPage(site, entries, state.stopped.has(destination(site, "reply")));
    if (route.startsWith("activity/")) {
      const row = entries.find(entry => "activity/" + entry.packet.id === route);
      check(row);
      return resultPage(site, row, entries);
    }
    if (site.section === "Mail" && (route === "sent" || route === "drafts")) {
      check(!query.size);
      return mailFolder(site, route, entries);
    }
    if (route === "activity" ||
      (route === "billing" && (site.section === "Ads" || site.id === "newswire" || site.id === "field-notes"))) {
      const rows = entries.filter(row => route === "activity" || row.packet.amountCents);
      return rows.map(row => resultPage(site, row, entries)).join("") || "<p>No activity yet</p>";
    }
    if (site.section === "Launch") {
      check(query.size === 0);
      return launchCompose(site, route);
    }
    state.articles ??= await services.articles(site);
    if (route.startsWith("web/" + site.id + "/")) {
      return conversationPage(site, route, query, state.articles, entries, state.stopped.has(destination(site, "reply")));
    }
    if (route.startsWith("compose/")) {
      const kind = site.operations.find(name => route === "compose/" + name && !["research", "like", "save", "rsvp"].includes(name));
      check(kind && (query.size === 0 || (query.size === 1 && query.has("target"))));
      const target = query.get("target") ?? destination(site, kind);
      targetFor(site, state, kind, target);
      return composePage(site, kind, target, await services.media.attachment(site.id, kind),
        kind === "edit" || kind === "archive" ? activeVersion(entries, target) : undefined);
    }
    if (route === "saved" && site.operations.includes("save")) {
      return feedPage(site, state.articles.filter(item => selected(entries, item.id, "save")), entries, "", false);
    }
    if (route.startsWith("profile/") && site.operations.includes("like")) {
      const posts = state.articles.filter(item => "profile/" + encodeURIComponent(item.info?.byline ?? item.author) === route);
      check(posts.length && query.size === 0);
      return feedPage(site, posts, entries, "", false);
    }
    if (route === "watch" && site.id === "youtube") {
      const video = state.articles.find(item => item.slug === query.get("v"));
      check(video && query.size === 1);
      return feedPage(site, [video], entries, "", true);
    }
    const search = query.get("q") ?? "";
    check(search.length <= 100 && (query.size === 0 || (query.size === 1 && query.has("q"))));
    const articles = state.articles.filter(item => route === site.home ||
      detailPath(site, item) === route);
    check(articles.length);
    return feedPage(site, articles, entries, search, route !== site.home);
  }

  async function serve(req: IncomingMessage, res: ServerResponse, services: LabServices, states: Map<string, State>, respond: Respond) {
    const port = String(res.socket?.localPort);
    const origin = "http://" + req.headers.host;
    check(req.headersDistinct.host?.length === 1 && ["127.0.0.1:" + port, "localhost:" + port].includes(req.headers.host ?? "") &&
      !req.headers.authorization && req.url && req.url.length < 2048 && req.url.startsWith("/") && (!req.headers.origin || req.headers.origin === origin));
    const url = new URL(req.url, origin);
    check(url.origin === origin && url.pathname + url.search === req.url);
    if (req.method === "GET" && req.url === "/") return respond(directory());
    if (req.method === "GET" && req.url === "/coverage") return respond(reportPage(), 200, reportScript);
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end('{"service":"lab","synthetic":true}');
    }
    const [, id, ...parts] = url.pathname.split("/");
    const site = sites.get(id) ?? launchSites.get(id);
    if (!site) return respond(noticePage("Unknown", "Unknown workspace", undefined, false), 404);
    const route = parts.join("/");
    const state: State = states.get(id) ?? { sessions: new Map(), entries: [], busy: false, stopped: new Set<string>() };
    states.set(id, state);
    const { access, rotate } = fixtureSession(req, res, site, state);
    if (req.method === "GET") {
      if (access.phase !== "ready") return respond(accessPage(site, access.phase, route === "denied"));
      if (route.startsWith("media/")) {
        check(!url.search && ["youtube", "instagram", "tiktok", "x", "facebook", "pinterest"].includes(site.id));
        return services.media.serve(res, route.slice(6), req.headers.range);
      }
      if (site.section === "Launch" && route === "reference") return respond(referencePage(site.id, url.searchParams));
      if (site.section === "Launch" && route === site.home) return respond(landingPage(site, url.searchParams));
      if (route === "views") {
        check(feeds.has(site.id));
        state.articles ??= await services.articles(site);
        const clip = site.id === "youtube" && /^watch-\d$/.test(url.searchParams.get("view") ?? "")
          ? await services.media.attachment(site.id, "post") : undefined;
        return respond(gracePage(site, state.articles, state.entries, url.searchParams, clip));
      }
      const content = await view(site, state, access, route, url.searchParams, services);
      return respond(workspacePage(site, state.entries, (route === site.home ? graceLink(site) + conversationLink(site) : "") + content));
    }
    check(req.method === "POST" && req.headers.origin === origin && !url.search);
    const data = await readFields(req);
    check(!state.busy);
    state.busy = true;
    try {
      if (route.startsWith("access/")) {
        const step = route.slice(7);
        const next = labAccess(access.phase, step);
        check(data.size === 0 && next !== access.phase);
        access.phase = next;
        delete access.review;
        if (next === "ready" || next === "out") rotate();
        return redirect(res, site, next === "out" ? "denied" : site.home);
      }
      check(access.phase === "ready");
      const conversation = route.startsWith("web/" + site.id + "/") ?
        conversationReview(site, route, data, destination(site, "message")) : undefined;
      if (route.startsWith("review/") || conversation) {
        const review = conversation ? "review/" + conversation.kind : route;
        const kind = site.operations.find(name => review === "review/" + name && name !== "research");
        check(kind);
        const packet = readPacket(site, state, kind, conversation?.data ?? data, await services.media.attachment(site.id, kind));
        if (blocked(state, packet) && (kind === "like" || kind === "save" || kind === "rsvp")) return respond(noticePage("Changed", "Review the current reaction", site), 409);
        if (blocked(state, packet)) return respond(noticePage("Stopped", "Recipient unsubscribed", site), 403);
        access.review = packet;
        return redirect(res, site, "review");
      }
      return redirect(res, site, await change(site, state, access, services, route, data));
    } finally {
      state.busy = false;
    }
  }

  async function startLab(port = 0) {
    check(port === 0 || (Number.isInteger(port) && port >= 1024 && port <= 65535));
    const services = await startLabServices();
    const states = new Map<string, State>();
    const observers = new Set<Observer>();
    const observePages = (listener: Observer) => {
      observers.add(listener);
      return () => observers.delete(listener);
    };
    const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
      const respond: Respond = (shared, status = 200, script) => {
        const html = ownBindings(shared);
        const path = req.url;
        if (observers.size && path && req.headers["sec-fetch-dest"] === "document") {
          res.once("finish", () => {
            for (const observe of observers) observe({ path, html, status });
          });
        }
        send(res, html, status, script);
      };
      void serve(req, res, services, states, respond).catch(() => {
        if (!res.headersSent) respond(noticePage("Refused", "Invalid or stale fixture request"), 400);
      });
    });
    try {
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      check(address && typeof address !== "string");
      const close = async () => {
        const done = once(server, "close");
        server.close();
        server.closeAllConnections();
        await done;
        await services.close();
      };
      return { origin: "http://127.0.0.1:" + address.port, close, observePages, endpoints: services.endpoints };
    } catch (error) {
      await services.close();
      throw error;
    }
  }
  return { startLab, labPrototype };
}
