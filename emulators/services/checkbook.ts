import { asRecord, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { isLocalHost, token, type Obj } from "./callbacks.ts";

export interface CheckbookEmulatorState {
  seq: number;
  checks: Obj[];
}

const statuses = ["UNPAID", "IN_PROCESS", "PAID", "VOID", "EXPIRED", "FAILED", "PRINTED", "MAILED", "REFUNDED"];
const moves: Readonly<Record<string, readonly string[]>> = {
  UNPAID: ["IN_PROCESS", "PAID", "EXPIRED", "FAILED"],
  IN_PROCESS: ["PAID", "FAILED"],
  PAID: ["REFUNDED"],
};
const stamp = () => new Date().toISOString().replace("T", " ").slice(0, 19);

function newCheck(state: CheckbookEmulatorState, ns: string, body: Obj): Obj | string {
  const absent = ["recipient", "name", "amount"].find((key) => body[key] === undefined || body[key] === "");
  if (absent) return `Missing parameter: ${absent}`;
  if (typeof body.recipient !== "string" || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.recipient)) return "Invalid recipient: expected an email address";
  if (typeof body.name !== "string" || !body.name.trim()) return "Invalid name";
  const amount = body.amount;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return "Invalid amount: expected a positive number with at most two decimals";
  if (amount > 1_000_000) return "Invalid amount: exceeds the account limit";
  if (body.number !== undefined && !Number.isInteger(body.number)) return "Invalid number";
  if (body.description !== undefined && typeof body.description !== "string") return "Invalid description";
  state.seq += 1;
  const check = {
    id: token(`${ns}:check:${String(state.seq)}`, 32, "0123456789abcdef"), amount, date: stamp(), description: body.description ?? null, name: body.name.trim(),
    number: body.number ?? 1000 + state.checks.length, recipient: body.recipient, status: "UNPAID",
  };
  state.checks.push(check);
  return check;
}

export async function createCheckbookEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<CheckbookEmulatorState>> {
  return createFixtureServer<CheckbookEmulatorState>({
    options,
    createInitial: () => ({ seq: 0, checks: [] }),
    onControl: (req, res, ctx) => {
      const match = /^\/__control\/checks\/([^/]+)$/.exec(req.pathname);
      if (!match || req.method !== "POST") return false;
      const check = ctx.getState().checks.find((c) => c.id === match[1]);
      const status = typeof req.params.status === "string" ? req.params.status : "";
      if (!check) sendJson(res, 404, { ok: false, error: "Check not found" });
      else if (!(moves[String(check.status)] ?? []).includes(status)) sendJson(res, 409, { ok: false, error: `A ${String(check.status)} check cannot become ${status || "blank"}` });
      else sendJson(res, 200, { ok: true, check: Object.assign(check, { status }) });
      return true;
    },
    onRequest: (req, res, ctx) => {
      if (!isLocalHost(req, res)) return sendJson(res, 403, { error: "Local requests only" });
      const auth = req.headers.authorization;
      if (!auth) return sendJson(res, 401, { error: "Missing Authorization header" });
      if (!isMarker("checkbook", req.method, req.pathname, "authorization", auth)) return sendJson(res, 401, { error: "Invalid credentials" });
      const state = ctx.getState();
      const one = /^\/v3\/check\/([0-9a-f]{32})$/.exec(req.pathname);
      if (req.method === "POST" && req.pathname === "/v3/check/digital") {
        const body = asRecord(req.body);
        if (!body) return sendJson(res, 400, { error: "Request body must be a JSON object" });
        const check = newCheck(state, ctx.namespace, body);
        return typeof check === "string" ? sendJson(res, 400, { error: check }) : sendJson(res, 201, check);
      }
      if (req.method === "GET" && req.pathname === "/v3/check") {
        const page = Number(req.query.page ?? 1);
        const perPage = Number(req.query.per_page ?? 10);
        const status = req.query.status?.toUpperCase();
        if (!Number.isInteger(page) || page < 1) return sendJson(res, 400, { error: "Invalid page" });
        if (!Number.isInteger(perPage) || perPage < 1 || perPage > 250) return sendJson(res, 400, { error: "Invalid per_page" });
        if (status !== undefined && !statuses.includes(status)) return sendJson(res, 400, { error: "Invalid status" });
        const matching = state.checks.filter((c) => !status || c.status === status).reverse();
        return sendJson(res, 200, { checks: matching.slice((page - 1) * perPage, page * perPage), page, pages: Math.max(1, Math.ceil(matching.length / perPage)), total: matching.length });
      }
      if (one && (req.method === "GET" || req.method === "DELETE")) {
        const check = state.checks.find((c) => c.id === one[1]);
        if (!check) return sendJson(res, 404, { error: "Check not found" });
        if (req.method === "GET") return sendJson(res, 200, check);
        if (check.status !== "UNPAID") return sendJson(res, 400, { error: `Check cannot be voided because its status is ${String(check.status)}` });
        check.status = "VOID";
        return sendJson(res, 200, {});
      }
      return sendJson(res, 404, { error: "Not found" });
    },
  });
}
