import type { ServerResponse } from "node:http";
import { asRecord, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { isMarker } from "../data/markers.ts";
import { body, createLoopbackService, deliver, digest, hmac, now, registerHook, type Delivery, type Hook, type Json } from "./commerce.ts";

export interface LobEmulatorState {
  seq: number;
  addresses: Json[];
  pieces: Json[];
  idempotency: Record<string, string>;
  events: Json[];
  hooks: Hook[];
  deliveries: Delivery[];
}

export const LOB_WEBHOOK_SECRET = "sim-lob-webhook-secret";
const KINDS = { postcards: ["psc_", "postcard"], letters: ["ltr_", "letter"] } as const;
const TRACKING = [["mailed", "Mailed"], ["in_transit", "In Transit"], ["in_local_area", "In Local Area"], ["processed_for_delivery", "Processed for Delivery"], ["delivered", "Delivered"]] as const;
const EVENTS = ["postcard", "letter"].flatMap((r) => ["created", "rendered_pdf", "rendered_thumbnails", "deleted", ...TRACKING.map(([t]) => t)].map((e) => `${r}.${e}`));
const ADDRESS_FIELDS = ["name", "company", "address_line1", "address_line2", "address_city", "address_state", "address_zip", "address_country", "phone", "email", "description"];
const SAMPLES: Record<string, [string, string, string, string, string, string | null, string]> = {
  "commercial highrise": ["deliverable", "100 EXAMPLE PLZ STE 4200", "SAN FRANCISCO", "CA", "94107", "highrise", "Y"],
  "residential highrise": ["deliverable", "250 SAMPLE ST APT 12B", "NEW YORK", "NY", "10001", "highrise", "Y"],
  "residential house": ["deliverable", "1709 FICTION AVE", "SAN FRANCISCO", "CA", "94115", "street", "Y"],
  "po box": ["deliverable", "PO BOX 720114", "SAN FRANCISCO", "CA", "94172", "po_box", "Y"],
  "rural route": ["deliverable", "RR 2 BOX 18", "BRYANS ROAD", "MD", "20616", "rural_route", "Y"],
  "puerto rico": ["deliverable", "1450 CALLE EJEMPLO", "SAN JUAN", "PR", "00926", "street", "Y"],
  military: ["deliverable", "UNIT 2050 BOX 4190", "APO", "AP", "96278", "military", "Y"],
  "department of state": ["deliverable", "UNIT 8900 BOX 4190", "DPO", "AE", "09831", "department_of_state", "Y"],
  deliverable: ["deliverable", "1 SAMPLE HILL BLVD", "SAN FRANCISCO", "CA", "94133", "street", "Y"],
  "missing unit": ["deliverable_missing_unit", "100 EXAMPLE PLZ", "SAN FRANCISCO", "CA", "94107", "highrise", "D"],
  "incorrect unit": ["deliverable_incorrect_unit", "100 EXAMPLE PLZ STE 9999", "SAN FRANCISCO", "CA", "94107", "highrise", "S"],
  "unnecessary unit": ["deliverable_unnecessary_unit", "1709 FICTION AVE APT 1", "SAN FRANCISCO", "CA", "94115", "street", "S"],
  "undeliverable block match": ["undeliverable", "9999 FICTION AVE", "SAN FRANCISCO", "CA", "94115", "street", "N"],
  "undeliverable no match": ["undeliverable", "1 NOWHERE LN", "SAN FRANCISCO", "CA", "94115", null, ""],
};

const fail = (res: ServerResponse, status: number, code: string, message: string) => sendJson(res, status, { error: { message, status_code: status, code } });

function addressProblem(raw: unknown, field: string): string | undefined {
  if (typeof raw === "string") return raw.startsWith("adr_") ? undefined : `${field} must be an address id or an address object`;
  const address = asRecord(raw);
  if (!address) return `${field} is required`;
  if (typeof address.name !== "string" && typeof address.company !== "string") return `${field}.name or ${field}.company is required`;
  if (typeof address.address_line1 !== "string") return `${field}.address_line1 is required`;
  const country = address.address_country ?? "US";
  if (country === "US" && typeof address.address_zip !== "string" && (typeof address.address_city !== "string" || typeof address.address_state !== "string")) {
    return `${field}.address_zip or ${field}.address_city and ${field}.address_state are required`;
  }
  if (typeof address.address_zip === "string" && country === "US" && !/^\d{5}(?:-\d{4})?$/.test(address.address_zip)) return `${field}.address_zip must be a valid ZIP code`;
  return undefined;
}

export async function createLobEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<LobEmulatorState>> {
  return createLoopbackService<LobEmulatorState>({
    options,
    createInitial: () => ({ seq: 0, addresses: [], pieces: [], idempotency: {}, events: [], hooks: [], deliveries: [] }),
    onControl: async (req, res, ctx) => {
      const state = ctx.getState();
      if (req.pathname === "/__control/webhooks" && req.method === "POST") return registerHook(req, res, state.hooks, "ep_", EVENTS);
      const match = /^\/__control\/(psc_|ltr_)(\w+)\/advance$/.exec(req.pathname);
      if (!match || req.method !== "POST") return undefined;
      const piece = state.pieces.find((p) => p.id === `${match[1] ?? ""}${match[2] ?? ""}`);
      if (!piece) return sendJson(res, 404, { ok: false, error: "Unknown mail piece" });
      if (piece.deleted === true) return sendJson(res, 409, { ok: false, error: "Canceled mail pieces are not mailed" });
      const events = piece.tracking_events as Json[];
      const step = TRACKING[events.length];
      if (!step) return sendJson(res, 409, { ok: false, error: "Mail piece was already delivered" });
      const at = now();
      events.push({ id: `evnt_${digest(`${ctx.namespace}:${String(piece.id)}:${step[0]}`, 32)}`, type: "USPS", name: step[1], details: null, location: String(asRecord(piece.to)?.address_zip ?? ""),
        time: at, date_created: at, date_modified: at, object: "tracking_event" });
      piece.date_modified = at;
      await emit(state, ctx.namespace, `${String(piece.object)}.${step[0]}`, piece);
      return sendJson(res, 200, { ok: true, [String(piece.object)]: piece });
    },
    onRequest: async (req, res, ctx) => {
      const state = ctx.getState();
      const auth = req.headers.authorization ?? "";
      if (!auth.startsWith("Basic ")) return fail(res, 401, "unauthorized", "Missing authentication. Send your API key as the Basic auth username.");
      const user = Buffer.from(auth.slice(6), "base64").toString("utf8").split(":")[0];
      if (!isMarker("lob", req.method, req.pathname, "basic-auth username", user)) return fail(res, 401, "unauthorized", "Your API key is not valid. Please sign up on lob.com to get a valid api key.");
      const { pathname: path, method } = req;
      const id = (prefix: string, kind: string) => `${prefix}${digest(`${ctx.namespace}:${kind}:${String(++state.seq)}`, prefix === "adr_" ? 20 : 32)}`;
      const toAddress = (raw: unknown): Json | undefined => {
        if (typeof raw === "string") return state.addresses.find((a) => a.id === raw);
        const input = asRecord(raw) ?? {};
        const at = now();
        const address: Json = { id: id("adr_", "address"), ...Object.fromEntries(ADDRESS_FIELDS.map((f) => [f, input[f] ?? (f === "address_country" ? "UNITED STATES" : null)])),
          metadata: asRecord(input.metadata) ?? {}, date_created: at, date_modified: at, object: "address" };
        if (address.address_country === "US") address.address_country = "UNITED STATES";
        return address;
      };
      if (path === "/v1/addresses" && method === "POST") {
        const problem = addressProblem(body(req), "address");
        if (problem) return fail(res, 422, "invalid", problem.replace(/^address\./, ""));
        const address = toAddress(body(req)) as Json;
        state.addresses.push(address);
        return sendJson(res, 200, address);
      }
      const address = /^\/v1\/addresses\/(adr_\w+)$/.exec(path);
      if (address && method === "GET") {
        const found = state.addresses.find((a) => a.id === address[1]);
        return found ? sendJson(res, 200, found) : fail(res, 404, "not_found", "address not found");
      }
      if (path === "/v1/us_verifications" && method === "POST") {
        const input = body(req);
        const line = String(input.primary_line ?? input.address ?? "").trim();
        if (!line) return fail(res, 422, "invalid", "primary_line is required or address is required");
        if (input.primary_line !== undefined && input.zip_code === undefined && (input.city === undefined || input.state === undefined)) {
          return fail(res, 422, "invalid", "zip_code is required or both city and state are required");
        }
        const sample = SAMPLES[line.toLowerCase()];
        const [deliverability, primary, city, st, zip, record, dpv] = sample ?? ["deliverable", line.toUpperCase(), String(input.city ?? "").toUpperCase(),
          String(input.state ?? "").toUpperCase(), String(input.zip_code ?? ""), "street", "Y"];
        const [number, ...street] = primary.split(" ");
        return sendJson(res, 200, {
          id: `us_ver_${digest(`${ctx.namespace}:ver:${line}`, 24)}`, recipient: input.recipient ?? null, primary_line: primary, secondary_line: "", urbanization: st === "PR" ? "URB EJEMPLO" : "",
          last_line: `${city} ${st} ${zip}`.trim(), deliverability,
          components: { primary_number: number, street_predirection: "", street_name: street.join(" "), street_suffix: "", street_postdirection: "", secondary_designator: "",
            secondary_number: "", pmb_designator: "", pmb_number: "", extra_secondary_designator: "", extra_secondary_number: "", city, state: st, zip_code: zip,
            zip_code_plus_4: deliverability === "undeliverable" ? "" : "0001", zip_code_type: record === "po_box" ? "po_box" : "standard", delivery_point_barcode: "",
            address_type: record === "street" ? "residential" : record === null ? "" : "commercial", record_type: record, default_building_address: false, county: "", county_fips: "",
            carrier_route: "C001", carrier_route_type: "city_delivery", latitude: null, longitude: null },
          deliverability_analysis: { dpv_confirmation: dpv, dpv_cmra: "N", dpv_vacant: "N", dpv_active: dpv === "" ? "" : "Y", dpv_footnotes: dpv === "Y" ? ["AA", "BB"] : dpv === "" ? ["A1"] : ["AA", "N1"],
            ews_match: false, lacs_indicator: "", lacs_return_code: "", suite_return_code: "" },
          lob_confidence_score: { score: deliverability === "undeliverable" ? 0 : 100, level: deliverability === "undeliverable" ? "low" : "high" },
          object: "us_verification",
        });
      }
      const collection = /^\/v1\/(postcards|letters)$/.exec(path);
      if (collection && method === "GET") {
        const [, object] = KINDS[collection[1] as keyof typeof KINDS];
        const limit = Number(req.query.limit ?? 10);
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(res, 422, "invalid", "limit must be less than or equal to 100");
        const all = state.pieces.filter((p) => p.object === object).toReversed();
        const after = req.query.after ? all.findIndex((p) => p.id === req.query.after) + 1 : 0;
        const data = all.slice(after, after + limit);
        const more = after + limit < all.length;
        return sendJson(res, 200, { data, object: "list", next_url: more ? `/v1/${collection[1] ?? ""}?limit=${String(limit)}&after=${String(data.at(-1)?.id)}` : null,
          previous_url: null, count: data.length, total_count: all.length });
      }
      if (collection && method === "POST") {
        const kind = collection[1] as keyof typeof KINDS;
        const [prefix, object] = KINDS[kind];
        const key = req.headers["idempotency-key"] ?? req.query.idempotency_key;
        const replay = key ? state.pieces.find((p) => p.id === state.idempotency[`${kind}:${key}`]) : undefined;
        if (replay) return sendJson(res, 200, replay);
        const input = body(req);
        const required = kind === "postcards" ? ["to", "front", "back", "use_type"] : ["to", "from", "file", "color", "use_type"];
        const missing = required.find((f) => input[f] === undefined);
        if (missing) return fail(res, 422, "invalid", `${missing} is required`);
        if (!["marketing", "operational"].includes(String(input.use_type))) return fail(res, 422, "invalid", "use_type must be one of [marketing, operational]");
        if (kind === "letters" && typeof input.color !== "boolean") return fail(res, 422, "invalid", "color must be a boolean");
        const size = String(input.size ?? "4x6");
        if (kind === "postcards" && !["4x6", "6x9", "6x11"].includes(size)) return fail(res, 422, "invalid", "size must be one of [4x6, 6x9, 6x11]");
        const mail = String(input.mail_type ?? "usps_first_class");
        if (!["usps_first_class", "usps_standard"].includes(mail)) return fail(res, 422, "invalid", "mail_type must be one of [usps_first_class, usps_standard]");
        const parties: Json = { to: null, from: null };
        for (const field of ["to", "from"]) {
          if (input[field] === undefined) continue;
          const problem = addressProblem(input[field], field);
          if (problem) return fail(res, 422, "invalid", problem);
          parties[field] = toAddress(input[field]);
          if (!parties[field]) return fail(res, 404, "not_found", "address not found");
        }
        const metadata = input.metadata === undefined ? {} : asRecord(input.metadata);
        if (!metadata || Object.keys(metadata).length > 20) return fail(res, 422, "invalid", "metadata must be an object with at most 20 keys");
        const sendDate = typeof input.send_date === "string" ? input.send_date : now();
        if (Number.isNaN(Date.parse(sendDate))) return fail(res, 422, "invalid", "send_date must be a valid date");
        const pieceId = id(prefix, object);
        const at = now();
        const asset = `https://lob-assets.example.test/${kind}/${pieceId}`;
        const piece: Json = {
          id: pieceId, description: input.description ?? null, metadata, ...parties,
          url: `${asset}.pdf?version=v1&expires=${String(Math.floor(Date.now() / 1000) + 2_592_000)}&signature=${digest(pieceId, 22)}`, carrier: "USPS", tracking_events: [],
          thumbnails: [1, 2].map((n) => ({ small: `${asset}_thumb_small_${String(n)}.png`, medium: `${asset}_thumb_medium_${String(n)}.png`, large: `${asset}_thumb_large_${String(n)}.png` })),
          mail_type: mail, merge_variables: input.merge_variables ?? null, expected_delivery_date: new Date(Date.parse(sendDate) + 7 * 86_400_000).toISOString().slice(0, 10),
          date_created: at, date_modified: at, send_date: sendDate, use_type: input.use_type, fsc: false, status: "processed", object,
          ...(kind === "postcards" ? { size, front_template_id: null, back_template_id: null }
            : { color: input.color, double_sided: input.double_sided ?? true, address_placement: input.address_placement ?? "top_first_page", extra_service: input.extra_service ?? null,
              return_envelope: input.return_envelope ?? false, perforated_page: input.perforated_page ?? null, template_id: null }),
        };
        state.pieces.push(piece);
        if (key) state.idempotency[`${kind}:${key}`] = pieceId;
        for (const event of ["created", "rendered_pdf", "rendered_thumbnails"]) await emit(state, ctx.namespace, `${object}.${event}`, piece);
        return sendJson(res, 200, piece);
      }
      const one = /^\/v1\/(postcards|letters)\/((?:psc|ltr)_\w+)$/.exec(path);
      if (one && (method === "GET" || method === "DELETE")) {
        const [, object] = KINDS[one[1] as keyof typeof KINDS];
        const piece = state.pieces.find((p) => p.id === one[2] && p.object === object);
        if (!piece || (method === "DELETE" && piece.deleted === true)) return fail(res, 404, "not_found", `${object} not found`);
        if (method === "GET") return sendJson(res, 200, piece);
        if ((piece.tracking_events as Json[]).length > 0) return fail(res, 422, "not_deletable", `${object} has already been mailed and cannot be canceled`);
        piece.deleted = true;
        await emit(state, ctx.namespace, `${object}.deleted`, { id: piece.id, deleted: true });
        return sendJson(res, 200, { id: piece.id, deleted: true });
      }
      return fail(res, 404, "unrecognized_endpoint", "The requested endpoint does not exist.");
    },
  });
}

async function emit(state: LobEmulatorState, namespace: string, type: string, resource: Json) {
  const [object] = type.split(".");
  const event = { id: `evt_${digest(`${namespace}:evt:${String(state.events.length)}:${type}`, 32)}`, body: structuredClone(resource), reference_id: resource.id,
    event_type: { id: type, enabled_for_test: true, resource: `${object ?? ""}s`, object: "event_type" }, date_created: now(), object: "event" };
  state.events.push(event);
  for (const hook of state.hooks.filter((h) => h.events.includes(type))) {
    const payload = JSON.stringify(event);
    const timestamp = String(Date.now());
    await deliver(state.deliveries, type, hook.url, payload, { "lob-signature": hmac("sha256", LOB_WEBHOOK_SECRET, `${timestamp}.${payload}`), "lob-signature-timestamp": timestamp });
  }
}
