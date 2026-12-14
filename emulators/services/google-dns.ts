import { isIPv4, isIPv6 } from "node:net";
import { asNumber, asRecord, asString, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isLoopbackHost } from "./infra.ts";

type DnsRecord = { name: string; type: number; TTL: number; data: string };

export interface GoogleDnsEmulatorState {
  records: DnsRecord[];
  queries: { name: string; type: number; status: number }[];
}

const TYPES: Readonly<Record<string, number>> = { A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28, SRV: 33, DS: 43, DNSKEY: 48, HTTPS: 65, CAA: 257, ANY: 255 };
const ZONE = "example.test.";
const SOA = { name: ZONE, type: 6, TTL: 300, data: "ns1.example.test. hostmaster.example.test. 2026121401 7200 3600 1209600 300" };
const ROOT_SOA = { name: ".", type: 6, TTL: 86400, data: "a.root-servers.net. nstld.verisign-grs.com. 2026121400 1800 900 604800 86400" };
const label = /^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+$/;
const fqdn = (name: string) => (name.endsWith(".") ? name : name + ".").toLowerCase();

const seed = (): DnsRecord[] => [
  SOA,
  ...["ns1", "ns2"].map((ns) => ({ name: ZONE, type: 2, TTL: 21600, data: `${ns}.example.test.` })),
  { name: ZONE, type: 1, TTL: 300, data: "192.0.2.80" },
  { name: ZONE, type: 28, TTL: 300, data: "2001:db8::80" },
  { name: ZONE, type: 15, TTL: 3600, data: "10 mail.example.test." },
  { name: ZONE, type: 15, TTL: 3600, data: "20 backup-mail.example.test." },
  { name: ZONE, type: 16, TTL: 3600, data: "v=spf1 mx -all" },
  { name: "_dmarc.example.test.", type: 16, TTL: 3600, data: "v=DMARC1; p=reject; rua=mailto:dmarc@example.test" },
  { name: "www.example.test.", type: 5, TTL: 300, data: "example.test." },
  { name: "api.example.test.", type: 5, TTL: 60, data: "edge.example.test." },
  { name: "edge.example.test.", type: 1, TTL: 60, data: "192.0.2.90" },
  { name: "edge.example.test.", type: 1, TTL: 60, data: "192.0.2.91" },
  { name: "mail.example.test.", type: 1, TTL: 3600, data: "192.0.2.25" },
  { name: "backup-mail.example.test.", type: 1, TTL: 3600, data: "192.0.2.26" },
  { name: "ns1.example.test.", type: 1, TTL: 21600, data: "192.0.2.53" },
  { name: "ns2.example.test.", type: 1, TTL: 21600, data: "192.0.2.54" },
  { name: "_sip._tcp.example.test.", type: 33, TTL: 3600, data: "10 60 5060 sip.example.test." },
  { name: "sip.example.test.", type: 1, TTL: 3600, data: "192.0.2.50" },
  { name: "sip.example.test.", type: 28, TTL: 3600, data: "2001:db8::50" },
];

function parseType(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === "") return 1;
  if (/^\d+$/.test(raw)) return Number(raw) >= 1 && Number(raw) <= 65535 ? Number(raw) : undefined;
  return TYPES[raw.toUpperCase()];
}

function recordProblem(type: number, data: string): string | undefined {
  if (type === 1 && !isIPv4(data)) return "A data must be an IPv4 address";
  if (type === 28 && !isIPv6(data)) return "AAAA data must be an IPv6 address";
  if ((type === 5 || type === 2) && !label.test(fqdn(data))) return "data must be a host name";
  if (type === 15 && !/^\d{1,5} \S+\.$/.test(data)) return "MX data must look like '10 mail.example.test.'";
  if (type === 33 && !/^\d{1,5} \d{1,5} \d{1,5} \S+\.$/.test(data)) return "SRV data must look like '10 60 5060 sip.example.test.'";
  return undefined;
}

export async function createGoogleDnsEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<GoogleDnsEmulatorState>> {
  return createFixtureServer<GoogleDnsEmulatorState>({
    options,
    createInitial: () => ({ records: seed(), queries: [] }),
    onControl: (req, res, ctx) => {
      if (req.method !== "POST" || req.pathname !== "/__control/records") return false;
      const body = asRecord(req.body) ?? {};
      const name = fqdn(asString(body.name) ?? "");
      const type = parseType(asString(body.type) ?? String(asNumber(body.type) ?? ""));
      const data = asString(body.data) ?? "";
      const ttl = asNumber(body.ttl) ?? 300;
      const problem = !label.test(name) || (name !== ZONE && !name.endsWith("." + ZONE)) ? `name must be inside ${ZONE}`
        : type === undefined || type === 255 || type === 6 ? "type must be a record type such as A, AAAA, MX, TXT, SRV or CNAME"
        : !data ? "data is required" : !Number.isInteger(ttl) || ttl < 0 ? "ttl must be a non-negative integer" : recordProblem(type, data);
      if (problem || type === undefined) {
        sendJson(res, 400, { ok: false, error: problem });
        return true;
      }
      const record = { name, type, TTL: ttl, data };
      ctx.getState().records.push(record);
      sendJson(res, 200, { ok: true, record });
      return true;
    },
    onRequest: (req, res, ctx) => {
      if (!isLoopbackHost(req, res)) return sendJson(res, 403, { error: "Local requests only" });
      if (req.pathname !== "/resolve") return sendJson(res, 404, { error: "Not found" });
      if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "Method not allowed" });
      const rawName = req.query.name;
      if (!rawName) return sendJson(res, 400, { error: "Required parameter 'name' is missing" });
      const name = fqdn(rawName);
      if (name.length > 254 || !(name === "." || label.test(name))) return sendJson(res, 400, { error: `Invalid name: ${rawName}` });
      const type = parseType(req.query.type);
      if (type === undefined) return sendJson(res, 400, { error: `Invalid type: ${req.query.type ?? ""}` });
      if (req.query.ct !== undefined && req.query.ct !== "application/x-javascript" && req.query.ct !== "application/dns-json") {
        return sendJson(res, 415, { error: "Only JSON responses are supported" });
      }
      const state = ctx.getState();
      const inZone = (n: string) => n === ZONE || n.endsWith("." + ZONE);
      const exists = (n: string) => state.records.some((r) => r.name === n || r.name.endsWith("." + n));
      const answer: DnsRecord[] = [];
      let current = name;
      for (let hop = 0; hop < 8; hop += 1) {
        const cname = type !== 5 && type !== 255 ? state.records.find((r) => r.name === current && r.type === 5) : undefined;
        if (!cname) break;
        answer.push(cname);
        current = fqdn(cname.data);
      }
      answer.push(...state.records.filter((r) => r.name === current && (type === 255 || r.type === type) && !answer.includes(r)));
      const status = answer.length > 0 || (inZone(current) && exists(current)) ? 0 : 3;
      const answered = answer.some((r) => r.name === current && (type === 255 || r.type === type));
      const authority = answered ? [] : [inZone(current) ? SOA : ROOT_SOA];
      state.queries.push({ name, type, status });
      return sendJson(res, 200, {
        Status: status, TC: false, RD: true, RA: true, AD: false, CD: req.query.cd === "1" || req.query.cd === "true",
        Question: [{ name, type }],
        ...(answer.length > 0 ? { Answer: answer.map((r) => ({ name: r.name, type: r.type, TTL: r.TTL, data: r.data })) } : {}),
        ...(authority.length > 0 ? { Authority: authority } : {}),
        Comment: inZone(current) ? "Response from 192.0.2.53." : "Response from 198.41.0.4.",
      }, { "cache-control": "private, max-age=" + String(Math.min(...[...answer, ...authority].map((r) => r.TTL), 300)) });
    },
  });
}
