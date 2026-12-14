import type { ServerResponse } from "node:http";
import { asRecord, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isMarker } from "../data/markers.ts";
import { isLocalHost, token, type Obj } from "./callbacks.ts";

interface PlaidItem { item_id: string; institution_id: string; products: string[]; added: Obj[] }

export interface PlaidEmulatorState {
  seq: number;
  linkTokens: string[];
  publicTokens: Record<string, { institution_id: string; products: string[]; used: boolean }>;
  items: Record<string, PlaidItem>;
}

class PlaidFailure extends Error {
  readonly type: string;
  readonly code: string;
  constructor(type: string, code: string, message: string) {
    super(message);
    this.type = type;
    this.code = code;
  }
}

const institutions: Readonly<Record<string, string>> = {
  ins_109508: "First Platypus Bank", ins_109509: "First Gingham Credit Union", ins_109510: "Tattersall Federal Credit Union",
  ins_109511: "Tartan Bank", ins_109512: "Houndstooth Bank",
};
const productNames = ["assets", "auth", "balance", "identity", "investments", "liabilities", "transactions", "signal", "statements"];
const accountKinds = [
  { key: "checking", name: "Plaid Checking", official: "Plaid Gold Standard 0% Interest Checking", mask: "0000", type: "depository", subtype: "checking", available: 100, current: 110, limit: null },
  { key: "savings", name: "Plaid Saving", official: "Plaid Silver Standard 0.1% Interest Saving", mask: "1111", type: "depository", subtype: "savings", available: 200, current: 210, limit: null },
  { key: "credit", name: "Plaid Credit Card", official: "Plaid Diamond 12.5% APR Interest Credit Card", mask: "3333", type: "credit", subtype: "credit card", available: null, current: 410, limit: 2000 },
] as const;
const history = [
  ["checking", -2500, "2026-11-01", "Example Payroll Co", "INCOME", "INCOME_WAGES", "other"],
  ["checking", 1200, "2026-11-02", "Riverside Apartments Rent", "RENT_AND_UTILITIES", "RENT_AND_UTILITIES_RENT", "other"],
  ["credit", 6.33, "2026-11-03", "Northwind Coffee", "FOOD_AND_DRINK", "FOOD_AND_DRINK_COFFEE", "in store"],
  ["checking", 89.4, "2026-11-04", "Fabrikam Utilities", "RENT_AND_UTILITIES", "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY", "online"],
  ["credit", 54.12, "2026-11-06", "Example Grocery", "FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES", "in store"],
  ["credit", 2.75, "2026-11-07", "Contoso Transit", "TRANSPORTATION", "TRANSPORTATION_PUBLIC_TRANSIT", "in store"],
  ["checking", 25, "2026-11-08", "Transfer to Plaid Saving", "TRANSFER_OUT", "TRANSFER_OUT_SAVINGS", "other"],
  ["savings", -25, "2026-11-08", "Transfer from Plaid Checking", "TRANSFER_IN", "TRANSFER_IN_SAVINGS", "other"],
  ["credit", 500, "2026-11-10", "Tailspin Airlines", "TRAVEL", "TRAVEL_FLIGHTS", "online"],
  ["credit", 18.2, "2026-11-12", "Lakeside Bookshop", "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_BOOKSTORES_AND_NEWSSTANDS", "in store"],
  ["checking", -2500, "2026-11-15", "Example Payroll Co", "INCOME", "INCOME_WAGES", "other"],
  ["credit", 12.5, "2026-11-16", "Northwind Coffee", "FOOD_AND_DRINK", "FOOD_AND_DRINK_COFFEE", "in store"],
] as const;

const uuid = (seed: string) => token(seed, 32, "0123456789abcdef").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
const failure = (type: string, code: string, message: string) => new PlaidFailure(type, code, message);
const missingFields = (fields: readonly string[]) => failure("INVALID_REQUEST", "MISSING_FIELDS", `the following required fields are missing: ${fields.join(", ")}`);
const accountId = (item: PlaidItem, key: string) => token(`${item.item_id}:${key}`, 37);

function strings(body: Obj, key: string): string[] | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) throw failure("INVALID_REQUEST", "INVALID_FIELD", `${key} must be an array of strings`);
  return value as string[];
}
function required(body: Obj, keys: readonly string[]) {
  const absent = keys.filter((key) => {
    const value = key.split(".").reduce<unknown>((node, part) => asRecord(node)?.[part], body);
    return value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
  });
  if (absent.length) throw missingFields(absent);
}

function accounts(item: PlaidItem, filter?: readonly string[]): Obj[] {
  return accountKinds.filter((kind) => !filter || filter.includes(accountId(item, kind.key))).map((kind) => ({
    account_id: accountId(item, kind.key), balances: { available: kind.available, current: kind.current, iso_currency_code: "USD", limit: kind.limit, unofficial_currency_code: null },
    holder_category: "personal", mask: kind.mask, name: kind.name, official_name: kind.official, persistent_account_id: token(`${item.institution_id}:${kind.key}`, 64, "0123456789abcdef"),
    subtype: kind.subtype, type: kind.type,
  }));
}

function transactions(item: PlaidItem): Obj[] {
  const seeded = history.map(([key, amount, date, name, primary, detailed, channel], i) => ({
    account_id: accountId(item, key), account_owner: null, amount, authorized_date: date, authorized_datetime: null, category: null, category_id: null, check_number: null,
    counterparties: [], date, datetime: null, iso_currency_code: "USD", location: { address: null, city: null, country: null, lat: null, lon: null, postal_code: null, region: null, store_number: null },
    logo_url: null, merchant_entity_id: null, merchant_name: name, name, payment_channel: channel, payment_meta: { by_order_of: null, payee: null, payer: null, payment_method: null,
      payment_processor: null, ppd_id: null, reason: null, reference_number: null }, pending: false, pending_transaction_id: null,
    personal_finance_category: { confidence_level: "VERY_HIGH", detailed, primary }, transaction_code: null, transaction_id: token(`${item.item_id}:txn:${String(i)}`, 37), transaction_type: "place",
    unofficial_currency_code: null, website: null,
  }));
  return [...seeded, ...item.added];
}

function itemOf(state: PlaidEmulatorState, body: Obj): PlaidItem {
  required(body, ["access_token"]);
  const accessToken = typeof body.access_token === "string" ? body.access_token : "";
  if (!/^access-(sandbox|development|production)-[\w-]+$/.test(accessToken)) {
    throw failure("INVALID_INPUT", "INVALID_ACCESS_TOKEN", "provided access token is in an invalid format. expected format: access-<environment>-<identifier>");
  }
  const item = Object.hasOwn(state.items, accessToken) ? state.items[accessToken] : undefined;
  if (!item) throw failure("ITEM_ERROR", "ITEM_NOT_FOUND", "the Item you requested cannot be found. This Item does not exist, has been previously removed via /item/remove, or has had access removed by the user.");
  return item;
}
const itemBody = (item: PlaidItem) => ({
  available_products: productNames.filter((name) => !item.products.includes(name)), billed_products: item.products, consent_expiration_time: null, error: null,
  institution_id: item.institution_id, institution_name: institutions[item.institution_id] ?? null, item_id: item.item_id, products: item.products, update_type: "background", webhook: "",
});
function accountFilter(body: Obj): string[] | undefined {
  const options = asRecord(body.options);
  return options ? strings(options, "account_ids") : undefined;
}

function encodeCursor(item: PlaidItem, offset: number) {
  return Buffer.from(`${item.item_id}:${String(offset)}`).toString("base64url");
}
function decodeCursor(item: PlaidItem, cursor: unknown): number {
  if (cursor === undefined || cursor === "" || cursor === null) return 0;
  const [owner, offset] = Buffer.from(String(cursor), "base64url").toString("utf8").split(":");
  if (owner !== item.item_id || !/^\d+$/.test(offset ?? "")) throw failure("INVALID_REQUEST", "INVALID_FIELD", "cursor is not valid for this Item");
  return Number(offset);
}

type Handler = (state: PlaidEmulatorState, body: Obj, ns: string) => Obj;
const routes: Readonly<Record<string, Handler>> = {
  "/link/token/create": (state, body, ns) => {
    required(body, ["client_name", "language", "country_codes", "user.client_user_id"]);
    const products = strings(body, "products") ?? [];
    const unknown = products.find((name) => !productNames.includes(name));
    if (unknown) throw failure("INVALID_REQUEST", "INVALID_FIELD", `products must be one of ${productNames.join(", ")}, got ${unknown}`);
    const linkToken = `link-sandbox-${uuid(`${ns}:link:${String((state.seq += 1))}`)}`;
    state.linkTokens.push(linkToken);
    return { expiration: new Date(Date.now() + 4 * 3600_000).toISOString().replace(/\.\d+Z$/, "Z"), link_token: linkToken };
  },
  "/sandbox/public_token/create": (state, body, ns) => {
    required(body, ["institution_id", "initial_products"]);
    const institution = String(body.institution_id);
    if (!Object.hasOwn(institutions, institution)) throw failure("INVALID_INPUT", "INVALID_INSTITUTION", "invalid institution_id provided");
    const products = strings(body, "initial_products") ?? [];
    const unknown = products.find((name) => !productNames.includes(name));
    if (unknown) throw failure("INVALID_INPUT", "INVALID_PRODUCT", `invalid product provided: ${unknown}`);
    const publicToken = `public-sandbox-${uuid(`${ns}:public:${String((state.seq += 1))}`)}`;
    state.publicTokens[publicToken] = { institution_id: institution, products, used: false };
    return { public_token: publicToken };
  },
  "/item/public_token/exchange": (state, body, ns) => {
    required(body, ["public_token"]);
    const publicToken = String(body.public_token);
    const pending = Object.hasOwn(state.publicTokens, publicToken) ? state.publicTokens[publicToken] : undefined;
    if (!pending || pending.used) {
      throw failure("INVALID_INPUT", "INVALID_PUBLIC_TOKEN", pending ? "provided public token is expired. Public tokens expire 30 minutes after creation at which point they can no longer be exchanged" : "provided public token is in an invalid format. expected format: public-<environment>-<identifier>");
    }
    pending.used = true;
    const seq = String((state.seq += 1));
    const accessToken = `access-sandbox-${uuid(`${ns}:access:${seq}`)}`;
    const item = { item_id: token(`${ns}:item:${seq}`, 37), institution_id: pending.institution_id, products: pending.products, added: [] };
    state.items[accessToken] = item;
    return { access_token: accessToken, item_id: item.item_id };
  },
  "/item/get": (state, body) => ({ item: itemBody(itemOf(state, body)), status: { last_webhook: null, transactions: null } }),
  "/item/remove": (state, body) => {
    itemOf(state, body);
    state.items = Object.fromEntries(Object.entries(state.items).filter(([key]) => key !== body.access_token));
    return {};
  },
  "/accounts/get": (state, body) => {
    const item = itemOf(state, body);
    return { accounts: accounts(item, accountFilter(body)), item: itemBody(item) };
  },
  "/auth/get": (state, body) => {
    const item = itemOf(state, body);
    const depository = accounts(item, accountFilter(body)).filter((account) => account.type === "depository");
    return {
      accounts: depository, item: itemBody(item),
      numbers: { ach: depository.map((account) => ({ account: `11112222333${String(account.mask)}`, account_id: account.account_id, routing: "011401533", wire_routing: "021000021" })), bacs: [], eft: [], international: [] },
    };
  },
  "/identity/get": (state, body) => {
    const item = itemOf(state, body);
    const owners = [{
      addresses: [{ data: { city: "Springfield", country: "US", postal_code: "00000", region: "ST", street: "100 Example Street" }, primary: true }],
      emails: [{ data: "jordan.rivera@example.test", primary: true, type: "primary" }], names: ["Jordan Rivera"],
      phone_numbers: [{ data: "+1 555 010 0100", primary: true, type: "home" }],
    }];
    return { accounts: accounts(item, accountFilter(body)).map((account) => ({ ...account, owners })), item: itemBody(item) };
  },
  "/transactions/sync": (state, body) => {
    const item = itemOf(state, body);
    const count = body.count === undefined ? 100 : Number(body.count);
    if (!Number.isInteger(count) || count < 1 || count > 500) throw failure("INVALID_REQUEST", "INVALID_FIELD", "count must be an integer between 1 and 500");
    const offset = decodeCursor(item, body.cursor);
    const all = transactions(item);
    const added = all.slice(offset, offset + count);
    return {
      accounts: accounts(item), added, has_more: offset + added.length < all.length, modified: [], next_cursor: encodeCursor(item, offset + added.length), removed: [],
      transactions_update_status: "HISTORICAL_UPDATE_COMPLETE",
    };
  },
  "/sandbox/transactions/create": (state, body) => {
    const item = itemOf(state, body);
    required(body, ["transactions"]);
    const list = Array.isArray(body.transactions) ? body.transactions : [];
    if (list.length > 10) throw failure("INVALID_REQUEST", "INVALID_FIELD", "transactions must contain between 1 and 10 entries");
    const base = transactions(item).length;
    item.added.push(...list.map((raw, i) => {
      const entry = asRecord(raw) ?? {};
      required(entry, ["amount", "date_posted", "date_transacted", "description"]);
      if (typeof entry.amount !== "number") throw failure("INVALID_REQUEST", "INVALID_FIELD", `transactions[${String(i)}].amount must be a number`);
      const description = String(entry.description);
      return {
        ...transactions({ ...item, added: [] })[0], account_id: accountId(item, "checking"), amount: entry.amount, authorized_date: String(entry.date_transacted), date: String(entry.date_posted),
        iso_currency_code: typeof entry.iso_currency_code === "string" ? entry.iso_currency_code : "USD", merchant_name: null, name: description,
        personal_finance_category: { confidence_level: "LOW", detailed: "GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE", primary: "GENERAL_MERCHANDISE" },
        transaction_id: token(`${item.item_id}:txn:${String(base + i)}`, 37),
      };
    }));
    return {};
  },
};

function credentials(body: Obj, headers: Readonly<Record<string, string>>, method: string, path: string) {
  const id = headers["plaid-client-id"] ?? body.client_id;
  const secret = headers["plaid-secret"] ?? body.secret;
  const absent = [...(id === undefined ? ["client_id"] : []), ...(secret === undefined ? ["secret"] : [])];
  if (absent.length) throw missingFields(absent);
  if (!isMarker("plaid", method, path, "plaid-client-id", id) || !isMarker("plaid", method, path, "plaid-secret", secret)) {
    throw failure("INVALID_INPUT", "INVALID_API_KEYS", "invalid client_id or secret provided");
  }
}

function sendFailure(res: ServerResponse, error: PlaidFailure, requestId: string) {
  sendJson(res, error.type === "API_ERROR" ? 500 : error.code === "NOT_FOUND" ? 404 : 400, {
    display_message: null, documentation_url: `https://plaid.com/docs/errors/${error.type.toLowerCase().replaceAll("_", "-")}/#${error.code.toLowerCase()}`,
    error_code: error.code, error_code_reason: null, error_message: error.message, error_type: error.type, request_id: requestId, suggested_action: null,
  });
}

export async function createPlaidEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<PlaidEmulatorState>> {
  return createFixtureServer<PlaidEmulatorState>({
    options,
    createInitial: () => ({ seq: 0, linkTokens: [], publicTokens: {}, items: {} }),
    onRequest: (req, res, ctx) => {
      const state = ctx.getState();
      const requestId = token(`${ctx.namespace}:request:${String((state.seq += 1))}`, 15);
      try {
        if (!isLocalHost(req, res)) throw failure("INVALID_REQUEST", "INVALID_HEADERS", "the emulator answers loopback requests only");
        const handler = req.method === "POST" && Object.hasOwn(routes, req.pathname) ? routes[req.pathname] : undefined;
        if (!handler) throw failure("INVALID_REQUEST", "NOT_FOUND", "not found");
        const body = asRecord(req.body);
        if (!body || !(req.headers["content-type"] ?? "").includes("application/json")) throw failure("INVALID_REQUEST", "INVALID_BODY", "body could not be parsed as JSON");
        credentials(body, req.headers, req.method, req.pathname);
        sendJson(res, 200, { ...handler(state, body, ctx.namespace), request_id: requestId });
      } catch (cause) {
        if (!(cause instanceof PlaidFailure)) throw cause;
        sendFailure(res, cause, requestId);
      }
    },
  });
}
