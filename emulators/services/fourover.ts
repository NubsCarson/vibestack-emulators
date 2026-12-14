import type { ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { asRecord, sendJson, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { isMarker, markerValues } from "../data/markers.ts";
import { body, createLoopbackService, digest, hmac, now, sha256, type Json } from "./commerce.ts";

export interface FourOverEmulatorState {
  seq: number;
  orders: Json[];
  jobs: Json[];
}

const uuid = (seed: string) => {
  const h = digest(`4over:${seed}`, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const CATEGORIES = [["business-cards", "Business Cards", "Fictional sample business card stocks"], ["postcards", "Postcards", "Fictional sample postcard stocks"]]
  .map(([slug, name, description]) => ({ slug: slug ?? "", category_uuid: uuid(`category:${slug ?? ""}`), category_name: name ?? "", category_description: description ?? "" }));
const RUNSIZES = [250, 500, 1000];
const COLORSPECS = ["4/0", "4/4"];
const TURNAROUNDS = [["standard", "3-5 Business Days", 0], ["rush", "Next Business Day", 0.35]] as const;
const PRODUCTS = [
  ["business-cards", "14PT-BC-MATTE", "14PT Matte Business Cards 2\" x 3.5\"", 18.4],
  ["business-cards", "16PT-BC-GLOSS", "16PT Gloss Business Cards 2\" x 3.5\"", 22.1],
  ["postcards", "14PT-PC-4X6", "14PT Matte Postcards 4\" x 6\"", 41.75],
].map(([category, code, description, base]) => ({ category: String(category), product_uuid: uuid(`product:${String(code)}`), product_code: String(code), product_description: String(description), base: Number(base) }));
const STATUSES = ["Order Received", "Files Approved", "In Production", "Shipped"];

const runsizeUuid = (product: string, size: number) => uuid(`${product}:runsize:${String(size)}`);
const colorUuid = (product: string, spec: string) => uuid(`${product}:colorspec:${spec}`);
const turnUuid = (product: string, size: number, spec: string, turn: string) => uuid(`${product}:turnaround:${String(size)}:${spec}:${turn}`);
const price = (base: number, size: number, spec: string) => base * (size / 250) ** 0.8 * (spec === "4/4" ? 1.25 : 1);
const fail = (res: ServerResponse, status: number, message: string) => sendJson(res, status, { status_code: status, status_text: ({ 401: "Unauthorized", 404: "Not Found", 400: "Bad Request" } as Record<number, string>)[status] ?? "Error", message });

function productView(p: (typeof PRODUCTS)[number], base: string) {
  const category = CATEGORIES.find((c) => c.slug === p.category);
  const options = (name: string, entries: Json[]) => ({ product_option_group_uuid: uuid(`${p.product_uuid}:group:${name}`), product_option_group_name: name, minoccurs: "1", maxoccurs: "1", options: entries });
  return {
    product_uuid: p.product_uuid, product_code: p.product_code, product_description: p.product_description, full_product_path: `${category?.category_name ?? ""}/${p.product_description}`,
    categories: [{ category_uuid: category?.category_uuid, category_name: category?.category_name }],
    product_option_groups: [
      options("Runsize", RUNSIZES.map((size) => ({ option_uuid: runsizeUuid(p.product_uuid, size), option_name: String(size), option_description: `${String(size)} pieces`, runsize_uuid: runsizeUuid(p.product_uuid, size), runsize: String(size) }))),
      options("Colorspec", COLORSPECS.map((spec) => ({ option_uuid: colorUuid(p.product_uuid, spec), option_name: spec, option_description: spec === "4/0" ? "Full color front" : "Full color both sides", colorspec_uuid: colorUuid(p.product_uuid, spec), colorspec: spec }))),
      options("Turn Around Time", RUNSIZES.flatMap((size) => COLORSPECS.flatMap((spec) => TURNAROUNDS.map(([turn, label, extra]) => ({
        option_uuid: turnUuid(p.product_uuid, size, spec, turn), option_name: label, option_description: label, runsize_uuid: runsizeUuid(p.product_uuid, size), runsize: String(size),
        colorspec_uuid: colorUuid(p.product_uuid, spec), colorspec: spec, option_prices: (price(p.base, size, spec) * extra).toFixed(2) }))))),
    ],
    product_base_prices: `${base}/printproducts/products/${p.product_uuid}/baseprices`,
  };
}

function authorized(req: ParsedRequest) {
  const [publicKey] = markerValues("4over", "?apikey");
  const [privateKey] = markerValues("4over", "private key");
  if (!publicKey || !privateKey) return false;
  const header = req.headers.authorization ?? req.headers.authorize;
  const [key, signature] = ["GET", "DELETE"].includes(req.method) ? [req.query.apikey, req.query.signature] : /^API ([^:\s]+):(\w+)$/.exec(header ?? "")?.slice(1) ?? [];
  if (!isMarker("4over", req.method, req.pathname, "?apikey", key) || typeof signature !== "string") return false;
  const expected = Buffer.from(hmac("sha256", sha256(privateKey), req.method));
  const given = Buffer.from(signature.toLowerCase());
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function page<T>(req: ParsedRequest, items: readonly T[]) {
  const max = Math.min(Math.max(Number(req.query.max ?? 20) || 20, 1), 100);
  const offset = Math.max(Number(req.query.offset ?? 0) || 0, 0);
  return { entities: items.slice(offset, offset + max), currentPage: Math.floor(offset / max) + 1, maximumPages: Math.max(1, Math.ceil(items.length / max)), totalResults: items.length };
}

function jobProblem(job: Json): string | undefined {
  const product = PRODUCTS.find((p) => p.product_uuid === job.product_uuid);
  if (!product) return "Invalid product_uuid";
  const size = RUNSIZES.find((s) => runsizeUuid(product.product_uuid, s) === job.runsize_uuid);
  if (size === undefined) return "Invalid runsize_uuid for product";
  const spec = COLORSPECS.find((c) => colorUuid(product.product_uuid, c) === job.colorspec_uuid);
  if (!spec) return "Invalid colorspec_uuid for product";
  if (!TURNAROUNDS.some(([t]) => turnUuid(product.product_uuid, size, spec, t) === job.turnaroundtime_uuid)) return "Invalid turnaroundtime_uuid for runsize and colorspec";
  const ship = asRecord(job.ship_to);
  if (!ship || ["firstname", "address", "city", "state", "zipcode", "country"].some((f) => typeof ship[f] !== "string")) return "ship_to requires firstname, address, city, state, zipcode and country";
  const shipper = asRecord(job.shipper);
  if (typeof shipper?.shipping_method !== "string" || typeof shipper.shipping_code !== "string") return "shipper requires shipping_method and shipping_code";
  if (job.skip_files !== true && !asRecord(job.files)) return "files are required unless skip_files is true";
  return undefined;
}

export async function createFourOverEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<FourOverEmulatorState>> {
  return createLoopbackService<FourOverEmulatorState>({
    options,
    createInitial: () => ({ seq: 0, orders: [], jobs: [] }),
    onControl: (req, res, ctx) => {
      const match = /^\/__control\/jobs\/([\w-]+)\/advance$/.exec(req.pathname);
      if (!match || req.method !== "POST") return undefined;
      const job = ctx.getState().jobs.find((j) => j.job_id === match[1]);
      if (!job) return sendJson(res, 404, { ok: false, error: "Unknown job" });
      const history = job.history as Json[];
      const status = STATUSES[history.length];
      if (!status) return sendJson(res, 409, { ok: false, error: "Job already shipped" });
      history.unshift({ status_code_uuid: uuid(`status:${status}`), status, date_set: now() });
      return sendJson(res, 200, { ok: true, job_id: job.job_id, status });
    },
    onRequest: (req, res, ctx) => {
      if (!authorized(req)) return fail(res, 401, "Authentication failed: send apikey and signature (GET, DELETE) or Authorization: API {public_key}:{signature}");
      const state = ctx.getState();
      const base = `http://${req.headers.host ?? "127.0.0.1"}`;
      const { pathname: path, method } = req;
      if (method === "GET" && path === "/printproducts/categories") {
        return sendJson(res, 200, page(req, CATEGORIES.map((c) => ({ id: c.category_uuid, name: c.category_name, description: c.category_description, products: `${base}/printproducts/categories/${c.category_uuid}/products` }))));
      }
      const category = /^\/printproducts\/categories\/([\w-]+)(\/products)?$/.exec(path);
      if (method === "GET" && category) {
        const found = CATEGORIES.find((c) => c.category_uuid === category[1]);
        if (!found) return fail(res, 404, "Category not found");
        if (!category[2]) return sendJson(res, 200, { category_uuid: found.category_uuid, category_name: found.category_name, category_description: found.category_description, products: `${base}/printproducts/categories/${found.category_uuid}/products` });
        return sendJson(res, 200, page(req, PRODUCTS.filter((p) => p.category === found.slug).map((p) => productView(p, base))));
      }
      if (method === "GET" && path === "/printproducts/products") return sendJson(res, 200, page(req, PRODUCTS.map((p) => productView(p, base))));
      const product = /^\/printproducts\/products\/([\w-]+)(\/baseprices|\/optiongroups)?$/.exec(path);
      if (method === "GET" && product) {
        const found = PRODUCTS.find((p) => p.product_uuid === product[1]);
        if (!found) return fail(res, 404, "Product not found");
        const view = productView(found, base);
        if (product[2] === "/optiongroups") return sendJson(res, 200, page(req, view.product_option_groups));
        if (product[2] === "/baseprices") {
          return sendJson(res, 200, page(req, RUNSIZES.flatMap((size) => COLORSPECS.map((spec) => ({ base_price_uuid: uuid(`${found.product_uuid}:price:${String(size)}:${spec}`),
            product_baseprice: price(found.base, size, spec).toFixed(2), runsize_uuid: runsizeUuid(found.product_uuid, size), runsize: String(size),
            colorspec_uuid: colorUuid(found.product_uuid, spec), colorspec: spec, can_group_ship: true })))));
        }
        return sendJson(res, 200, view);
      }
      if (method === "POST" && path === "/orders") {
        const input = body(req);
        const jobs = Array.isArray(input.jobs) ? input.jobs.map((j) => asRecord(j) ?? {}) : [];
        const failed = (code: string, description: string) => sendJson(res, 400, { order_status: "Fail", customer_order_id: input.order_id ?? null, job_ids: [], payment_response: null,
          errors: [{ job_status: "Failed", internal_id: null, message: { code, description } }] });
        if (typeof input.order_id !== "string" || input.order_id === "") return failed("400", "order_id is required");
        if (jobs.length === 0) return failed("400", "At least one job is required");
        if (state.orders.some((o) => o.customer_order_id === input.order_id)) return failed("409", `Order ID ${input.order_id} already exists`);
        if (!asRecord(input.payment)) return failed("409", "You must post a payment at the time of order.");
        const orderNumber = `X${String(Number.parseInt(digest(`${ctx.namespace}:order:${String(++state.seq)}`, 8), 16) % 9_000_000_000 + 1_000_000_000)}`;
        const accepted: Record<string, Json> = {};
        const errors: Json[] = [];
        const breakdown: Record<string, Json> = {};
        let total = 0;
        for (const [index, job] of jobs.entries()) {
          const jobId = `${orderNumber}-${String(index + 1).padStart(3, "0")}`;
          const problem = jobProblem(job);
          if (problem) {
            errors.push({ job_status: "Failed", internal_id: jobId, message: { code: "400", description: problem } });
            continue;
          }
          const p = PRODUCTS.find((x) => x.product_uuid === job.product_uuid) ?? PRODUCTS[0];
          const size = RUNSIZES.find((s) => runsizeUuid(p.product_uuid, s) === job.runsize_uuid) ?? 250;
          const spec = COLORSPECS.find((c) => colorUuid(p.product_uuid, c) === job.colorspec_uuid) ?? "4/0";
          const rush = turnUuid(p.product_uuid, size, spec, "rush") === job.turnaroundtime_uuid;
          const sets = Math.max(1, Number(job.sets ?? 1) || 1);
          const productPrice = price(p.base, size, spec) * sets;
          const turnaround = rush ? productPrice * 0.35 : 0;
          const shipping = 9.85;
          breakdown[jobId] = { product_price: productPrice.toFixed(2), turnaround_price: turnaround.toFixed(2), shipping_price: shipping.toFixed(2), product_tax: "0.00" };
          total += productPrice + turnaround + shipping;
          accepted[jobId] = { customer_job_id: job.customer_job_id ?? null, status: 200, messages: ["Job created"] };
          state.jobs.push({ job_id: jobId, order: orderNumber, product_uuid: p.product_uuid, history: [{ status_code_uuid: uuid("status:Order Received"), status: "Order Received", date_set: now() }] });
        }
        if (Object.keys(accepted).length === 0) {
          return sendJson(res, 400, { order_status: "Fail", customer_order_id: input.order_id, job_ids: [], payment_response: null, errors });
        }
        const order = { order_status: errors.length ? "Warning" : "Success", customer_order_id: input.order_id, job_ids: accepted, ...(errors.length ? { errors } : {}),
          payment_response: { payment_uuid: uuid(`${orderNumber}:payment`), payment_provider: "Sandbox", requested_amount: total.toFixed(2), authorization_code: digest(orderNumber, 6).toUpperCase(),
            is_test_order: input.is_test_order === true },
          payment_type: "sandbox", job_cost_breakdown: breakdown };
        state.orders.push(order);
        return sendJson(res, 200, order);
      }
      const status = /^\/orders\/([\w-]+)\/status$/.exec(path);
      if (method === "GET" && status) {
        const job = state.jobs.find((j) => j.job_id === status[1]);
        return job ? sendJson(res, 200, { entities: job.history }) : fail(res, 404, "Job not found");
      }
      return fail(res, 404, "Resource not found");
    },
  });
}
