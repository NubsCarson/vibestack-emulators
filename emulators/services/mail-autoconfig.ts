import { escapeHtml, sendBytes, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isEmail, localRequest } from "./mail.ts";

export const autoconfigServers = { host: "127.0.0.1", imap: 3143, smtp: 3025 } as const;

export interface MailAutoconfigEmulatorState {
  lookups: string[];
}

const fictional = (domain: string) => /^(?:[a-z0-9-]+\.)*example\.(?:com|net|org)$|^(?:[a-z0-9-]+\.)*(?:example|test)$/.test(domain);

function config(domain: string) {
  const server = (tag: string, type: string, port: number) =>
    `    <${tag} type="${type}">\n      <hostname>${autoconfigServers.host}</hostname>\n      <port>${String(port)}</port>\n      <socketType>plain</socketType>\n` +
    `      <authentication>password-cleartext</authentication>\n      <username>%EMAILADDRESS%</username>\n    </${tag}>\n`;
  const name = escapeHtml(domain);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<clientConfig version="1.1">\n  <emailProvider id="${name}">\n    <domain>${name}</domain>\n` +
    `    <displayName>${name} local mail</displayName>\n    <displayShortName>${name}</displayShortName>\n` +
    server("incomingServer", "imap", autoconfigServers.imap) + server("outgoingServer", "smtp", autoconfigServers.smtp) +
    `  </emailProvider>\n</clientConfig>\n`;
}

export async function createMailAutoconfigEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<MailAutoconfigEmulatorState>> {
  return createFixtureServer<MailAutoconfigEmulatorState>({
    options,
    createInitial: () => ({ lookups: [] }),
    onRequest: (req, res, ctx) => {
      const text = (status: number, body: string) => sendBytes(res, status, Buffer.from(body), "text/plain; charset=utf-8");
      if (!localRequest(req)) return text(403, "Local requests only\n");
      if (req.method !== "GET" && req.method !== "HEAD") return text(405, "Method Not Allowed\n");
      const ispdb = /^\/v1\.1\/([^/]+)$/.exec(req.pathname);
      const wellKnown = ["/.well-known/autoconfig/mail/config-v1.1.xml", "/mail/config-v1.1.xml"].includes(req.pathname);
      if (!ispdb && !wellKnown) return text(404, "Not Found\n");
      const address = req.query.emailaddress;
      if (wellKnown && !isEmail(address)) return text(400, "Pass emailaddress=user@domain\n");
      const domain = (ispdb ? decodeURIComponent(ispdb[1] ?? "") : address?.split("@")[1] ?? "").toLowerCase();
      if (!fictional(domain)) return text(404, "Not Found\n");
      ctx.getState().lookups.push(domain);
      return sendBytes(res, 200, Buffer.from(config(domain)), "text/xml; charset=utf-8");
    },
  });
}
