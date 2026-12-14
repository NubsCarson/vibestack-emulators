// spec/index.md, "Story: Participate on a site"
import { ok as requireThat } from "node:assert/strict";
import { escapeHtml as html } from "vibestack/emulate";
import { icon as mark, tip, type LabIcon } from "./lab-icons.ts";
import { bind, createLabPages, form, hidden, labStyles, link } from "./lab-pages.ts";
import { actions, goalFor, landings, launchCopy, launchSites, type Site } from "./lab-launch.ts";
import { graceViews } from "./lab-grace.ts";
import type { CampaignEntry as Entry } from "./lab-server.ts";

type Icon = "bolt" | "ads" | "chat" | "mail" | "doc" | "users" | "search" | "video" | "rows" | "flask" | "chart" | "lock" | "wallet" | "receipt";
export type LabTheme = {
  sites: ReadonlyMap<string, Site>;
  template: string;
  tokens: string;
  glyph: (name: Icon, size?: number) => string;
  money: (cents: number) => string;
  pinAlt: string;
  labStory: string;
  ownBindings: (page: string) => string;
  labCharge: (amount: number, confirmed: boolean, refunded: boolean) => number;
};

export function campaignPages({ template, tokens, glyph, money, pinAlt, labStory, sites, ownBindings, labCharge }: LabTheme) {
  const labStyle = "<style>" + labStyles.replaceAll("var(--quiet,", "var(--muted-foreground,").replaceAll("var(--bad-wash,", "var(--destructive-wash,") + "</style>";

  function documentPage(title: string, content: string) {
    return template.replace("<title>Campaign lab", () => "<title>" + html(title) + " · Campaign lab")
      .replace(/<section class="lab">[\s\S]*?<\/main>/, () => content + "</main>");
  }

  const icons: Record<string, Icon> = {
    Launch: "bolt", Ads: "ads", Social: "chat", Mail: "mail", Publishing: "doc", Groups: "users", Research: "search", Creative: "video", Records: "rows",
  };
  const icon = (section: string) => glyph(icons[section] ?? "rows");

  function directory() {
    const groups = new Map<string, string[]>();
    for (const site of [...launchSites.values(), ...sites.values()]) {
      const cards = groups.get(site.section) ?? [];
      cards.push(`<a class="card" href="/${site.id}/${site.home}" title="${html(site.title)}" ${bind("labAccess")}>${icon(site.section)}<strong>${html(site.label)}</strong></a>`);
      groups.set(site.section, cards);
    }
    return documentPage("Sites", `<div class="row"><h1>Choose a test workspace</h1>
      <a class="pill" href="/coverage" aria-label="Launch coverage" title="Launch coverage" data-story="${html(labStory)}">${glyph("chart", 16)}</a></div>
      ${[...groups].map(([name, cards]) => `<section id="${name}"><h2>${icon(name)}${name}</h2><div class="grid">${cards.join("")}</div></section>`).join("")}`);
  }

  const noticePage = (title: string, text: string, site?: Site, alert = true) => documentPage(title, `<section class="lab narrow sheet access refused">
      <h1${alert ? ' role="alert"' : ""}>${mark("alert")}${html(text)}</h1><div class="row">${backLink(site)}</div></section>`);

  const backLink = (site?: Site) => site
    ? `<a class="pill" href="/${site.id}/${site.home}" ${bind("participate")}>${mark("home")}Return to workspace</a>` : link("/", "All sites", "participate");

  const charged = (row: Entry) => labCharge(row.packet.amountCents ?? 0, row.result.state === "confirmed", row.refunded);
  const paid = (site: Pick<Site, "id">, kind: string) => kind === "ad" || kind === "walk" || (site.id === "newswire" && kind === "submit");

  const { accessPage, workspacePage, feedPage, composePage, reviewPage, resultPage, inboxPage, composeLink } =
    createLabPages<Entry>({
      documentPage, actions, charged, paid, pinAlt,
      billing: site => site.section === "Ads" || site.id === "newswire" || site.id === "field-notes",
      outcome: entry => entry.result.outcome ? outcomeTable(entry.result.outcome) : "",
    });

  function outcomeTable(outcome: NonNullable<Entry["result"]["outcome"]>) {
    const rows = outcome.audiences.map(row => `<tr><th scope="row">${html(row.id)}</th><td>${row.successes}</td></tr>`);
    return `<section aria-label="Simulated outcomes"><h3>${html(outcome.campaign)}</h3>
      ${rows.length ? `<table aria-label="Confirmed fixture outcomes"><tbody>${rows.join("")}</tbody></table>` : '<p class="quiet">No audience success metric</p>'}
      <output aria-label="Net test revenue">${money(outcome.revenueCents)}</output></section>`;
  }

  function alphaPage(site: Site, query: URLSearchParams) {
    const sections = landings.get(site.id)?.sections;
    requireThat(sections, "Missing Alpha page");
    const selected = query.get("screen");
    requireThat(!query.size || (query.size === 1 && sections.some(row => row.options.some(option => option.value === selected))), "Unknown screen");
    const header = `<nav id="navigation" aria-label="Main">${["Alpha home", "Alpha OS", "Integrations", "Security", "Hardware", "Make it yours"]
      .map((name, index) => link("#" + sections[index].id, name, "selectItem")).join("")}${composeLink(site, "enterprise", "", "Contact us")}</nav>`;
    const body = sections.map(row => {
      const tag = row.id === "alpha" ? "h1" : "h2";
      const selection = row.options.find(option => option.value === selected) ?? row.options.find(option => option.pressed);
      const controls = row.options.map(option =>
        `<button name="screen" value="${html(option.value)}" data-${option.key}="${html(option.value)}" aria-pressed="${option === selection}" ${bind("labCommit")}>${html(option.label)}</button>`);
      const extra = row.id === "alpha" ? link("#alpha-os", "Enterprise Edition", "selectItem") + composeLink(site, "contributors", "", "Open Source") + composeLink(site, "enthusiasts") :
        row.id === "project" ? composeLink(site, "enterprise", "", "Discuss your project") :
        row.id === "hardware" ? composeLink(site, "enterprise", "", "Discuss this design") : "";
      const choices = selection ? `<form class="switch row" action="/alpha-phone/home#${row.id}">${controls.join("")}</form>` : "";
      requireThat(!row.heading.replace(/<br>|<\/?em>/g, "").includes("<"), "Invalid heading");
      return `<section id="${html(row.id)}" class="${html(row.classes)}">
        <${tag}>${row.heading}</${tag}><p>${html(row.text)}</p>${choices}<div class="row">${extra}</div></section>`;
    });
    return `<div class="alpha-page">${header}<div id="stage">${body.join("")}</div></div>`;
  }

  const agents = new Map(["ChatGPT", "Claude", "Grok", "Gemini", "Perplexity", "Cursor", "OpenClaw", "Hermes", "iMessage"]
    .map(name => [name.toLowerCase(), name]));
  const iconLink = (path: string, text: string, name: LabIcon, current = false) =>
    `<a class="icon-btn" href="${html(path)}"${current ? ' aria-current="page"' : ""}${tip(text)} ${bind("search")}>${mark(name)}</a>`;
  function landingPage(site: Site, query: URLSearchParams) {
    const page = landings.get(site.id);
    requireThat(page && (site.id === "alpha-phone" || !query.size), "Unknown launch page");
    const root = "/" + site.id + "/";
    const nav = `<div class="lab"><nav aria-label="Workspace">${iconLink(root + site.home, "Home", "home", true)}${iconLink(root + "activity", "Activity", "list")}
      ${site.id === "field-notes" ? iconLink(root + "billing", "Billing", "card") : iconLink(root + "reference", "Open page reference", "eye")}
      ${form(site, "access/expire", "Sign out", "labAccess")}</nav></div>`;
    const story = bind("labCommit");
    const content = site.id === "alpha-phone" ? alphaPage(site, query) : site.id === "the-network" ?
      `<div class="network-page">${page.content?.replaceAll("<a ", "<a " + story + " ")}</div>` :
      `<article class="walk-page"><h1>Hear the market</h1>
        <p>A self-guided audio walk through local markets.</p>
        <div class="row">${composeLink(site, "pilot", "", "Book a venue pilot")}${composeLink(site, "walk", "", "Try a paid walk")}</div></article>`;
    return documentPage(site.label, nav + content).replace(/<title>[^<]*<\/title>/, () =>
      `<title>${html(page.title)}</title>\n${page.head.join("\n")}`);
  }

  function launchCompose(site: Site, route: string) {
    const agent = site.id === "the-network" && route.startsWith("participate/") ? agents.get(route.slice(12)) : undefined;
    if (agent) {
      return `<article><h2>Requested invitation · ${html(agent)}</h2>
        <div class="row">${site.operations.map(operation => composeLink(site, operation)).join("")}</div></article>`;
    }
    const kind = site.operations.find(name => "compose/" + name === route);
    requireThat(kind, "Unknown launch action");
    const goal = goalFor(site.id, kind);
    const fields = goal === "enterprise" ?
      `<section id="contact" aria-labelledby="project-title"><h2 id="project-title">Discuss your project.</h2>
      <label>Company<input name="company" disabled value="Demo"></label>
      <label>Work email<input type="email" name="email" disabled value="guest@team.example"></label>
      <label>What do you want to build?<textarea disabled name="job">A deployment pilot for a fictional field team.</textarea></label>
      <label>Project focus<select disabled name="focus"><option>Alpha OS and integrations</option></select></label>
      <label>Fleet size (optional)<input disabled name="count" value="10"></label></section>` :
      site.id === "the-network" ?
      `<fieldset><legend>Request</legend>
      <label><input type="checkbox" name="adult" value="yes" required ${bind("labCommit")}>Adult in NYC, eligible to participate</label>
      <label><input type="checkbox" name="requested" value="yes" required ${bind("labCommit")}>Current request for this invitation</label></fieldset>` :
      "";
    return `<article><h2>${actions[kind]}</h2><p>${html(launchCopy[goal])}</p>
      ${form(site, "review/" + kind, "Review fixture", "labCommit", hidden("goal", goal) + fields)}</article>`;
  }

  function labPrototype(document: string) {
    const site = sites.get("meta-ads");
    requireThat(site, "Missing Meta Ads workspace");
    const packet: Entry["packet"] = { id: "example", productId: "lab", accountId: site.id, channel: site.id, kind: "ad", scenario: "silent",
      target: "Brooklyn · Adult workshop audience", body: "The workshop starts at 10 on Saturday.", amountCents: 500 };
    const entry: Entry = { packet, refunded: false, result: { state: "confirmed", text: "Test ad delivered to a synthetic audience",
      receipt: "sim-meta-ads-example", spend: { spentCents: 500, clicks: 6, impressions: 434 } } };
    const main = (page: string) => page.slice(page.indexOf(">", page.indexOf("<main")) + 1, page.lastIndexOf("</main>")).trim();
    const steps = [
      ["Sites", "rows", "labAccess", directory()],
      ["Sign in", "lock", "labAccess", accessPage(site, "out")],
      ["Checkout", "wallet", "labCharge", workspacePage(site, [], reviewPage(site, packet))],
      ["Result", "receipt", "labCommit", workspacePage(site, [entry], resultPage(site, entry, [entry]))],
    ] as const;
    const body = `<section class="lab">\n<h1>Campaign lab</h1>\n<div class="steps">\n${steps.map(([name, icon, action, page]) =>
      `<details><summary ${bind(action)}>${glyph(icon)}${name}</summary>\n${main(page).replace(/<(\/?)h1\b/g, "<$1h2")}\n</details>`).join("\n")}\n</div>\n</section>\n`;
    return document.replace(/(<\/style>\s*<style>[\s\S]*?<\/style>)(?:\s*<style>[\s\S]*?<\/style>)?/, (_, own: string) => own + "\n" + labStyle)
      .replace(/<section class="lab">[\s\S]*?<\/main>/, () => ownBindings(body) + "</main>");
  }
  return {
    accessPage, charged, composePage, directory, feedPage, inboxPage, labPrototype, landingPage, launchCompose,
    noticePage, paid, resultPage, reviewPage, workspacePage, ...graceViews(tokens, glyph),
  };
}
