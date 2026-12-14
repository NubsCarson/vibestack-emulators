import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import type { RequestOptions } from "node:https";
import { Readable } from "node:stream";

export const address = "93.184.216.34";
export const directoryUrl = "https://directory.example.org/exhibitors";
export const organizationUrl = "https://market.example.org/contact";
export const pageHeaders = { "content-type": "text/html", "set-cookie": "ignored=value" };

type Reply = {
  statusCode: number;
  body: string | Buffer | Buffer[];
  headers: Record<string, string>;
  onResponse?: () => void;
};

export function researchTransport() {
  const pending: Reply[] = [];
  function lookup(host: string): Promise<{ address: string }[]> {
    return Promise.reject(new Error("Unexpected DNS lookup for " + host));
  }
  function get(options: RequestOptions, respond: (body: Readable) => void) {
    options.signal?.throwIfAborted();
    const next = pending.shift();
    if (!next) throw new Error("Unexpected HTTPS request");
    const { body, statusCode, headers, onResponse } = next;
    const chunks = Array.isArray(body) ? body : [typeof body === "string" ? Buffer.from(body) : body];
    respond(Object.assign(Readable.from(chunks), {
      statusCode,
      headers: { "content-type": "text/html; charset=UTF-8", ...headers },
    }));
    onResponse?.();
    return new EventEmitter();
  }
  function reply(statusCode: number, body: Reply["body"] = "", headers: Record<string, string> = {}, onResponse?: () => void) {
    pending.push({ statusCode, body, headers, onResponse });
  }
  function reset() {
    pending.length = 0;
  }
  return { lookup, get, reply, reset };
}

export function researchMedia(mime: "image/jpeg" | "video/mp4") {
  const jpeg = mime === "image/jpeg";
  const bytes = Buffer.from(jpeg ? "/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==" : "AAAAGGZ0eXBpc29tAAACAGlzb21pc28y", "base64");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const url = "https://media.example.org/" + digest + (jpeg ? ".jpg" : ".mp4");
  return { url, bytes, digest };
}

export const directoryText = "Our independent venue in Brooklyn offers guided walks.";
export const directoryCard = (host: string, name = "Demo Gallery", description = directoryText) =>
  '<article><a href="https://' + host + '/">' + name + '</a><p>' + description + '</p></article>';
export const organizationHeading = "<h1>Fictional Market</h1>";
export const organizationContact = organizationHeading + '<a href="mailto:press@market.example.org">Contact</a><a href="/newsroom">Newsroom</a>';

export const publisherUrl = "https://example.org/";
export const feedUrl = publisherUrl + "news.xml";
export const feedType = { "content-type": 'application/rss+xml; charset="UTF-8"' };
export const rss = '<rss version="2.0"><channel><title>Weekly</title><link>https://example.org/</link>' +
  '<item><title>Museums reopen</title><link>https://example.org/arts</link><author>Robin Lake</author>' +
  '<pubDate>Mon, 06 Jan 2025 12:00:00 GMT</pubDate></item></channel></rss>';
export const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><title>Weekly</title><link href="https://example.org/"/>' +
  '<link rel="self" href="https://example.org/news.xml"/><entry><title>Museums reopen</title>' +
  '<link href="https://example.org/arts"/><author><name>Mira Vale</name></author>' +
  '<updated>2025-01-06T12:00:00Z</updated></entry></feed>';

export const retailHtml = '<title>Retail</title><h1>Oregon market</h1><a href="/pricing">Pricing</a>';
export const acmeHtml = `
    <title>Acme &amp; Co</title>
    <meta name="description" content="Warehouse planning for small retailers.">
    <link rel="canonical" href="/">
    <link rel="preconnect" href="https://unused.invalid/">
    <script type="application/ld+json">
      {"@graph":[{"@type":"Organization","sameAs":["https://www.linkedin.com/company/acme/?trk=abc","mailto:personal@acme.test"]},
                 {"@type":"Person","sameAs":"https://github.com/personal"}]}
    </script>
    <script>document.title = "Script ran"; document.cookie = "tracking=1"</script>
    <style>.hidden { display: none }</style>
    <nav><a href="/pricing?utm_source=test#plans">Pricing</a><a href="/login">Account</a></nav>
    <main>
      <h1>Warehouse planning</h1>
      <h2>Who uses Acme?</h2><p>We serve 60 shops in Oregon.</p>
      <p>We serve 60 shops in Oregon.</p>
      <p hidden>Hidden text</p><p class="hidden">Hidden claim</p>
      <p>Contact Jane&#64;acme.test</p><p>Jane [at] acme [dot] test</p>
      <img src="https://unused.invalid/media"><iframe src="https://unused.invalid/frame"></iframe>
      <a href="mailto:jane@acme.test">Email</a>
      <a href="https://linkedin.com/in/personal">Founder</a>
      <a href="https://github.com/personal">Author</a>
      <a href="https://x.com/acme/status/123">Post</a>
      <a href="https://acme.test.evil.test/about">External</a>
      <a href="https://x.com.evil.test/acme">External</a>
      <a href="https://user:password@acme.test/team">Private</a>
      <a href="http://acme.test/careers">Insecure</a>
      <a href="/contact?email=jane%40acme.test">Personal</a>
      <a href="/unrelated">Other</a>
    </main>
    <footer>
      <a href="https://x.com/acme?ref=tracker">Follow us</a><a href="/about">About</a>
      <a href="https://github.com/personal">Website by Jane</a>
      <a href="https://www.youtube.com/@acme">Acme videos</a>
    </footer>
  `;
