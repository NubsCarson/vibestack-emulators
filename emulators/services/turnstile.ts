import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
import { asRecord, asString, sendBytes, sendJson, type EmulatorOptions, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { turnstileSecrets, turnstileSitekeys } from "../data/markers.ts";
import { isLoopbackHost } from "./infra.ts";

type Token = { sitekey: string; action: string; cdata: string; hostname: string; issuedAt: number; spentWith?: string };

export interface TurnstileEmulatorState {
  tokens: Record<string, Token>;
  verifications: { success: boolean; errors: string[] }[];
}

export const TURNSTILE_DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";
const [passSecret, failSecret, spentSecret, siteSecret] = turnstileSecrets;
const siteKey = turnstileSitekeys.at(-1);
const blocking = new Set(["2x00000000000000000000AB", "2x00000000000000000000BB"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const widget = `(function () {
  var script = document.currentScript;
  var src = new URL(script ? script.src : location.href);
  var base = src.origin;
  var run = src.searchParams.get("run");
  var widgets = {};
  var count = 0;
  function fn(name) { return typeof name === "function" ? name : name && typeof window[name] === "function" ? window[name] : undefined; }
  function find(id) { return widgets[id] || Object.values(widgets).find(function (w) { return w.container === id; }) || Object.values(widgets)[0]; }
  function solve(w) {
    w.label.textContent = "Verifying...";
    var headers = { "content-type": "application/json" };
    if (run) headers["x-vibestack-namespace"] = run;
    fetch(base + "/cdn-cgi/challenge-platform/turnstile/token", { method: "POST", headers: headers,
      body: JSON.stringify({ sitekey: w.params.sitekey, action: w.params.action || "", cdata: w.params.cData || w.params.cdata || "", hostname: location.hostname }) })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
      .then(function (r) {
        if (!r.ok) { w.label.textContent = "Verification failed"; w.box.checked = false; var e = fn(w.params["error-callback"]); if (e) e(String(r.body.code || 110200)); return; }
        w.token = r.body.token; w.issued = Date.now(); w.input.value = w.token; w.label.textContent = "Success!"; w.box.disabled = true;
        var c = fn(w.params.callback); if (c) c(w.token);
      });
  }
  function render(container, params) {
    var el = typeof container === "string" ? document.querySelector(container) : container;
    if (!el || !params || !params.sitekey) throw new Error("Turnstile: a container and sitekey are required");
    var id = "cf-chl-widget-" + (++count);
    var wrap = document.createElement("div");
    wrap.id = id;
    wrap.setAttribute("role", "group");
    wrap.setAttribute("aria-label", "Cloudflare Turnstile");
    var label = document.createElement("label");
    var box = document.createElement("input");
    box.type = "checkbox";
    var text = document.createElement("span");
    text.textContent = "Verify you are human";
    label.append(box, text);
    var input = document.createElement("input");
    input.type = "hidden";
    input.name = params["response-field-name"] || "cf-turnstile-response";
    wrap.append(label, input);
    el.append(wrap);
    var w = { id: id, container: el, params: params, box: box, label: text, input: input, wrap: wrap };
    widgets[id] = w;
    box.addEventListener("change", function () { if (box.checked) solve(w); });
    if (/^[12]x0{20}BB$/.test(params.sitekey) || params.appearance === "execute") { label.hidden = true; solve(w); }
    return id;
  }
  function attrs(el) {
    var params = {};
    for (var i = 0; i < el.attributes.length; i++) { var a = el.attributes[i]; if (a.name.indexOf("data-") === 0) params[a.name.slice(5)] = a.value; }
    return params;
  }
  function scan() { document.querySelectorAll(".cf-turnstile").forEach(function (el) { if (!el.dataset.rendered) { el.dataset.rendered = "1"; render(el, attrs(el)); } }); }
  window.turnstile = {
    render: render,
    ready: function (cb) { cb(); },
    getResponse: function (id) { var w = find(id); return w && w.token; },
    isExpired: function (id) { var w = find(id); return !!(w && w.token && Date.now() - w.issued > 300000); },
    reset: function (id) { var w = find(id); if (w) { w.token = undefined; w.input.value = ""; w.box.checked = false; w.box.disabled = false; w.label.textContent = "Verify you are human"; } },
    remove: function (id) { var w = find(id); if (w) { w.wrap.remove(); delete widgets[w.id]; } },
    execute: function (id) { var w = find(id); if (w) solve(w); }
  };
  if (src.searchParams.get("render") !== "explicit") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scan); else scan();
  }
  var onload = fn(src.searchParams.get("onload"));
  if (onload) onload();
})();
`;

function verdict(res: ServerResponse, success: boolean, errors: string[], token?: Token) {
  sendJson(res, 200, {
    success, "error-codes": errors,
    ...(success ? { challenge_ts: new Date(token?.issuedAt ?? Date.now()).toISOString(), hostname: token?.hostname ?? "example.com", action: token?.action ?? "", cdata: token?.cdata ?? "", metadata: { interactive: false } } : {}),
  });
}

export async function createTurnstileEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<TurnstileEmulatorState>> {
  return createFixtureServer<TurnstileEmulatorState>({
    options,
    createInitial: () => ({ tokens: {}, verifications: [] }),
    serializeState: (state) => ({ issued: Object.keys(state.tokens).length, spent: Object.values(state.tokens).filter((t) => t.spentWith !== undefined).length, verifications: state.verifications }),
    onRequest: async (req, res, ctx) => {
      if (!isLoopbackHost(req, res)) return sendJson(res, 403, { success: false, "error-codes": ["bad-request"] });
      const state = ctx.getState();
      if (req.method === "GET" && req.pathname === "/turnstile/v0/api.js") {
        return sendBytes(res, 200, Buffer.from(widget), "text/javascript; charset=utf-8", { "cache-control": "no-store" });
      }
      if (req.pathname === "/cdn-cgi/challenge-platform/turnstile/token" && req.method === "POST") {
        const body = asRecord(req.body) ?? {};
        const [sitekey, action, cdata] = [asString(body.sitekey) ?? "", asString(body.action) ?? "", asString(body.cdata) ?? ""];
        if (!turnstileSitekeys.includes(sitekey)) return sendJson(res, 400, { code: 110100, error: "Invalid sitekey" });
        if (!/^[\w-]{0,32}$/.test(action) || !/^[\w-]{0,255}$/.test(cdata)) return sendJson(res, 400, { code: 110200, error: "Invalid action or cData" });
        if (blocking.has(sitekey)) return sendJson(res, 403, { code: 300030, error: "Challenge failed" });
        const origin = asString(req.headers.origin);
        const hostname = asString(body.hostname) ?? (origin && URL.canParse(origin) ? new URL(origin).hostname : "localhost");
        if (sitekey !== siteKey) return sendJson(res, 200, { token: TURNSTILE_DUMMY_TOKEN });
        const token = "0." + randomBytes(96).toString("base64url");
        state.tokens[token] = { sitekey, action, cdata, hostname, issuedAt: Date.now() };
        return sendJson(res, 200, { token });
      }
      if (req.pathname !== "/turnstile/v0/siteverify") return sendJson(res, 404, { success: false, "error-codes": ["bad-request"] });
      if (req.method !== "POST") return sendJson(res, 405, { success: false, "error-codes": ["bad-request"] });
      const type = req.headers["content-type"] ?? "";
      const form = /^multipart\/form-data/i.test(type)
        ? await new Response(new Uint8Array(req.rawBytes), { headers: { "content-type": type } }).formData().catch(() => new FormData())
        : undefined;
      const body = form ? Object.fromEntries([...form].filter(([, value]) => typeof value === "string")) : asRecord(req.body) ?? {};
      const [secret, response, key] = [asString(body.secret), asString(body.response), asString(body.idempotency_key)];
      const answer = (success: boolean, errors: string[], token?: Token) => {
        state.verifications.push({ success, errors });
        verdict(res, success, errors, token);
      };
      if (!secret) return answer(false, ["missing-input-secret"]);
      if (!turnstileSecrets.includes(secret)) return answer(false, ["invalid-input-secret"]);
      if (!response) return answer(false, ["missing-input-response"]);
      if (response.length > 2048 || (key !== undefined && !uuid.test(key))) return answer(false, ["invalid-input-response"]);
      if (secret === passSecret) return answer(true, []);
      if (secret === failSecret) return answer(false, ["invalid-input-response"]);
      if (secret === spentSecret) return answer(false, ["timeout-or-duplicate"]);
      const token = Object.hasOwn(state.tokens, response) ? state.tokens[response] : undefined;
      if (secret !== siteSecret || !token) return answer(false, ["invalid-input-response"]);
      if (token.spentWith !== undefined) return token.spentWith === key && key !== "" ? answer(true, [], token) : answer(false, ["timeout-or-duplicate"]);
      token.spentWith = key ?? "";
      if (Date.now() - token.issuedAt > 300_000) return answer(false, ["timeout-or-duplicate"]);
      return answer(true, [], token);
    },
  });
}
