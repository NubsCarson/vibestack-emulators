import { createFixtureServer } from "../data/fixture-server.ts";
import { randomUUID } from "node:crypto";
import {
  asNumber,
  asRecord,
  asString,
  asStringArray,
  bearerToken,
  escapeHtml,
  ownGet,
  sendHtml,
  sendJson,
  type EmulatorOptions,
  type RunningEmulator,
} from "vibestack/emulate";
import { SEED_PHASE2 } from "./seed-data.ts";
import {
  idempotencyFingerprint,
  readIdempotencyKey,
  replayIdempotentRecord,
  requireBearerAndList,
  requireBearerAuth,
  type IdempotentRecordEntry,
} from "./shared.ts";

export type GroceryOrderStatus =
  | "placed"
  | "shopping"
  | "substitution_requested"
  | "out_for_delivery"
  | "delivered"
  | "cancelled";

export interface GroceryOrderRecord {
  readonly order_id: string;
  readonly orderRef: string;
  readonly id: string;
  readonly idempotencyKey?: string;
  readonly merchant?: string;
  readonly channel?: string;
  readonly totalCents?: number;
  readonly deliveryNote?: string;
  readonly substitution?: string;
  readonly householdId?: string;
  readonly deliveryAddress?: string;
  readonly itemSkus?: readonly string[];
  readonly payload: Readonly<Record<string, unknown>>;
  status: GroceryOrderStatus;
  readonly createdAt: string;
  cancelledAt?: string;
}

export interface ShoppingListLinkRecord {
  readonly linkRef: string;
  readonly url: string;
  readonly expiresAt: string;
  readonly title: string;
  readonly itemCount: number;
  readonly linkbackUrl?: string;
}

export interface InstacartVendorLinkRecord {
  readonly id: string;
  readonly products_link_url: string;
  readonly expires_at: string;
  readonly title: string;
  readonly item_count: number;
}

interface ShoppingListItem {
  readonly name: string;
  readonly quantity: number;
  readonly unit: string;
}

function shoppingListItems(items: readonly unknown[], defaultQuantity?: number): ShoppingListItem[] | undefined {
  const result: ShoppingListItem[] = [];
  for (const item of items) {
    const rec = asRecord(item);
    const name = asString(rec?.name)?.trim();
    const quantity = rec?.quantity === undefined ? defaultQuantity : asNumber(rec.quantity);
    if (!name || quantity === undefined || !Number.isFinite(quantity) || quantity <= 0) return undefined;
    result.push({ name, quantity, unit: asString(rec?.unit)?.trim() ?? "" });
  }
  return result;
}

export interface GroceryEmulatorState {
  seq: number;
  orders: Record<string, GroceryOrderRecord>;
  shoppingListLinks: Record<string, ShoppingListLinkRecord>;
  instacartLinks: Record<string, InstacartVendorLinkRecord>;
  listItems: Record<string, readonly ShoppingListItem[]>;
  byIdempotencyKey: Record<string, IdempotentRecordEntry>;
}

export interface GroceryEmulatorOptions extends EmulatorOptions {
  readonly requireAuth?: boolean;
  readonly instacartApiKey?: string;
}

const GROCERY_PROGRESSION: readonly GroceryOrderStatus[] = [
  "placed",
  "shopping",
  "substitution_requested",
  "out_for_delivery",
  "delivered",
];

function createSeedGroceryOrders(): Record<string, GroceryOrderRecord> {
  return {
    [SEED_PHASE2.grocery.orderId]: {
      order_id: SEED_PHASE2.grocery.orderId,
      orderRef: SEED_PHASE2.grocery.orderId,
      id: SEED_PHASE2.grocery.orderId,
      merchant: SEED_PHASE2.grocery.channel,
      channel: SEED_PHASE2.grocery.channel,
      totalCents: SEED_PHASE2.grocery.totalCents,
      deliveryNote: "Leave inside covered front porch",
      substitution: "AskCaregiver",
      householdId: SEED_PHASE2.householdId,
      deliveryAddress: SEED_PHASE2.grocery.deliveryAddress,
      itemSkus: [...SEED_PHASE2.grocery.itemSkus],
      payload: {
        channel: SEED_PHASE2.grocery.channel,
        totalCents: SEED_PHASE2.grocery.totalCents,
        deliveryNote: "Leave inside covered front porch",
        substitution: "AskCaregiver",
        householdId: SEED_PHASE2.householdId,
      },
      status: "placed",
      createdAt: new Date(1764000000000).toISOString(),
    },
  };
}

function shoppingListPage(title: string, items: readonly ShoppingListItem[], linkbackUrl: string | undefined): string {
  const rows = items.map((item) => `<li><span>${escapeHtml(item.name)}</span> <b>${escapeHtml(`${String(item.quantity)} ${item.unit}`.trim())}</b></li>`).join("");
  const back = linkbackUrl && /^https?:\/\//.test(linkbackUrl) ? `<p><a href="${escapeHtml(linkbackUrl)}">Back to recipe</a></p>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body><main><h1>${escapeHtml(title)}</h1><p>${String(items.length)} items</p><ul>${rows}</ul>${back}</main></body></html>`;
}

export async function createGroceryEmulator(
  options: GroceryEmulatorOptions = {},
): Promise<RunningEmulator<GroceryEmulatorState>> {
  const requireAuth = options.requireAuth ?? true;
  let origin = "";

  const server = await createFixtureServer<GroceryEmulatorState>({
    options,
    createInitial: () => ({
      seq: 0,
      orders: createSeedGroceryOrders(),
      shoppingListLinks: {},
      instacartLinks: {},
      listItems: {},
      byIdempotencyKey: {},
    }),
    onControl: (req, res, ctx) => {
      if (req.method !== "POST" || req.pathname !== "/__control/advance") return false;
      const body = asRecord(req.body);
      const orderId = asString(body?.orderId) ?? asString(body?.orderRef) ?? asString(body?.id);
      if (!orderId) {
        sendJson(res, 400, { error: "orderId_required" });
        return true;
      }
      const order = ctx.getState().orders[orderId];
      if (!order) {
        sendJson(res, 404, { error: "order_not_found", orderId });
        return true;
      }
      if (order.status === "cancelled" || order.status === "delivered") {
        sendJson(res, 409, { error: "order_already_terminal", orderId, status: order.status });
        return true;
      }
      const requested = asString(body?.status) as GroceryOrderStatus | undefined;
      if (requested && GROCERY_PROGRESSION.includes(requested)) {
        order.status = requested;
      } else {
        const idx = GROCERY_PROGRESSION.indexOf(order.status);
        order.status = GROCERY_PROGRESSION[Math.min(idx + 1, GROCERY_PROGRESSION.length - 1)] ?? "delivered";
      }
      sendJson(res, 200, order);
      return true;
    },
    onRequest: (req, res, ctx) => {
      const state = ctx.getState();
      const listMatch = /^\/store\/shopping_lists\/([\w-]+)$/.exec(req.pathname);
      if (req.method === "GET" && listMatch?.[1]) {
        const id = listMatch[1];
        const owner = [ctx.namespace, ...ctx.listNamespaces()].map((ns) => ctx.getState(ns)).find((world) => ownGet(world.listItems, id));
        const link = ownGet(owner?.instacartLinks, id) ?? ownGet(owner?.shoppingListLinks, id);
        const items = ownGet(owner?.listItems, id);
        if (!link || !items) {
          sendHtml(res, 404, "<!doctype html><title>Not found</title><h1>This list is no longer available</h1>");
          return;
        }
        sendHtml(res, 200, shoppingListPage(link.title, items, "linkbackUrl" in link ? link.linkbackUrl : undefined));
        return;
      }

      if (req.method === "POST" && req.pathname === "/idp/v1/products/products_link") {
        const token = bearerToken(req.headers);
        if (requireAuth && (!token || (options.instacartApiKey !== undefined && token !== options.instacartApiKey))) {
          sendJson(res, 401, { error: "unauthorized", message: "Valid Instacart Bearer API key required" });
          return;
        }
        const body = asRecord(req.body) ?? {};
        const idempotencyKey = readIdempotencyKey(req);
        const fingerprint = idempotencyFingerprint("instacart:POST:/idp/v1/products/products_link", body);
        if (replayIdempotentRecord(res, idempotencyKey, fingerprint, state.byIdempotencyKey, state.instacartLinks)) {
          return;
        }
        const title = asString(body.title)?.trim();
        const lineItems = Array.isArray(body.line_items) ? body.line_items : [];
        if (!title || lineItems.length === 0) {
          sendJson(res, 400, { error: "invalid_line_items", message: "title and non-empty line_items are required" });
          return;
        }
        const parsed = shoppingListItems(lineItems, 1);
        if (!parsed) {
          sendJson(res, 400, { error: "invalid_line_item", message: "Each line item requires a valid name and positive quantity" });
          return;
        }
        state.seq += 1;
        const id = `ic-link-${randomUUID()}`;
        const expiresInDays = asNumber(body.expires_in) ?? 7;
        const expiresAt = new Date(Date.now() + Math.max(1, expiresInDays) * 86_400_000).toISOString();
        const record: InstacartVendorLinkRecord = {
          id,
          products_link_url: `${origin}/store/shopping_lists/${id}`,
          expires_at: expiresAt,
          title,
          item_count: lineItems.length,
        };
        state.instacartLinks[id] = record;
        state.listItems[id] = parsed;
        if (idempotencyKey) state.byIdempotencyKey[idempotencyKey] = { id, fingerprint };
        sendJson(res, 200, record);
        return;
      }

      if (req.method === "POST" && req.pathname === "/v1/shopping-list-links") {
        if (requireBearerAuth(req, res, requireAuth, { error: "unauthorized", message: "Bearer token required" })) {
          return;
        }
        const body = asRecord(req.body) ?? {};
        const idempotencyKey = readIdempotencyKey(req);
        const fingerprint = idempotencyFingerprint("grocery:POST:/v1/shopping-list-links", body);
        if (replayIdempotentRecord(res, idempotencyKey, fingerprint, state.byIdempotencyKey, state.shoppingListLinks)) {
          return;
        }
        const title = asString(body.title)?.trim();
        const items = Array.isArray(body.items) ? body.items : [];
        if (!title || items.length === 0) {
          sendJson(res, 400, { error: "invalid_shopping_list", message: "title and non-empty items are required" });
          return;
        }
        const parsed = shoppingListItems(items);
        if (!parsed) {
          sendJson(res, 400, { error: "invalid_shopping_list_item" });
          return;
        }
        state.seq += 1;
        const linkRef = `groc-link-${randomUUID()}`;
        const linkbackUrl = asString(body.linkbackUrl)?.trim();
        const record: ShoppingListLinkRecord = {
          linkRef,
          url: `${origin}/store/shopping_lists/${linkRef}`,
          expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
          title,
          itemCount: items.length,
          ...(linkbackUrl ? { linkbackUrl } : {}),
        };
        state.shoppingListLinks[linkRef] = record;
        state.listItems[linkRef] = parsed;
        if (idempotencyKey) state.byIdempotencyKey[idempotencyKey] = { id: linkRef, fingerprint };
        sendJson(res, 200, record);
        return;
      }

      if (requireBearerAndList(req, res, requireAuth, "/v1/orders", "orders", state.orders)) {
        return;
      }

      if (req.method === "POST" && req.pathname === "/v1/orders") {
        const body = asRecord(req.body) ?? {};
        const idempotencyKey = readIdempotencyKey(req);
        const fingerprint = idempotencyFingerprint("grocery:POST:/v1/orders", body);
        if (replayIdempotentRecord(res, idempotencyKey, fingerprint, state.byIdempotencyKey, state.orders)) {
          return;
        }
        const totalCents = asNumber(body.totalCents);
        if (body.totalCents !== undefined && (totalCents === undefined || !Number.isInteger(totalCents) || totalCents <= 0)) {
          sendJson(res, 400, { error: "invalid_total_cents" });
          return;
        }
        state.seq += 1;
        const orderId = `groc-ord-${String(state.seq)}`;
        const channel = asString(body.channel);
        const merchant = asString(body.merchant) ?? channel;
        const deliveryNote = asString(body.deliveryNote);
        const substitution = asString(body.substitution);
        const householdId = asString(body.householdId);
        const deliveryAddress = asString(body.deliveryAddress);
        const itemSkus = asStringArray(body.itemSkus);
        const record: GroceryOrderRecord = {
          order_id: orderId,
          orderRef: orderId,
          id: orderId,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          ...(merchant ? { merchant } : {}),
          ...(channel ? { channel } : {}),
          ...(totalCents !== undefined ? { totalCents } : {}),
          ...(deliveryNote ? { deliveryNote } : {}),
          ...(substitution ? { substitution } : {}),
          ...(householdId ? { householdId } : {}),
          ...(deliveryAddress ? { deliveryAddress } : {}),
          ...(itemSkus ? { itemSkus } : {}),
          payload: body,
          status: "placed",
          createdAt: new Date(1764000000000 + state.seq * 1000).toISOString(),
        };
        state.orders[orderId] = record;
        if (idempotencyKey) state.byIdempotencyKey[idempotencyKey] = { id: orderId, fingerprint };
        sendJson(res, 200, record);
        return;
      }

      const cancelMatch = /^\/v1\/orders\/([^/]+)\/cancel$/.exec(req.pathname);
      if (req.method === "POST" && cancelMatch && cancelMatch[1]) {
        const orderId = decodeURIComponent(cancelMatch[1]);
        const existing = state.orders[orderId];
        if (!existing) {
          sendJson(res, 404, { error: "order_not_found", orderId });
          return;
        }
        if (existing.status === "cancelled" || existing.status === "delivered") {
          sendJson(res, 409, { error: "order_not_cancellable", orderId, status: existing.status });
          return;
        }
        existing.status = "cancelled";
        existing.cancelledAt = new Date(1764000000000 + (state.seq + 1) * 1000).toISOString();
        sendJson(res, 200, { order_id: orderId, orderRef: orderId, cancelled: true, status: existing.status });
        return;
      }

      const getMatch = /^\/v1\/orders\/([^/]+)$/.exec(req.pathname);
      if (req.method === "GET" && getMatch && getMatch[1]) {
        const orderId = decodeURIComponent(getMatch[1]);
        const existing = state.orders[orderId];
        if (!existing) {
          sendJson(res, 404, { error: "order_not_found", orderId });
          return;
        }
        sendJson(res, 200, existing);
        return;
      }

      sendJson(res, 404, { error: `Unhandled Grocery route: ${req.method} ${req.pathname}` });
    },
  });
  origin = server.origin;
  return server;
}
