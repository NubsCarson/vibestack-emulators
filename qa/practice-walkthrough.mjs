import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function localResultLink(element, step) {
  if (step !== "selectItem") return false;
  const link = await element.evaluate((node, step) => {
    if (!(node instanceof HTMLAnchorElement)) return false;
    const form = document.getElementById(node.dataset.submit);
    if (!(form instanceof HTMLFormElement) || !form.hidden || form.parentElement !== node.parentElement ||
      form.elements.namedItem("operation")?.value !== step || !form.id || document.querySelectorAll("#" + CSS.escape(form.id)).length !== 1 || form.method !== "post" || form.action !== location.href || form.target ||
      node.target || node.hasAttribute("download") || node.getAttribute("role") !== "button" ||
      node.getAttribute("href") !== "#" + form.id || node.dataset.submit !== form.id ||
      document.getElementById(form.id) !== form) return null;
    return true;
  }, step);
  assert.notEqual(link, null, "Expected a local result link with its own form");
  return link;
}

async function resolveAncestor(snapshot, element) {
  if (!snapshot.elements.some(e => e.targetSelector === null)) return snapshot;
  const observed = await element.evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    if (width <= 0 || height <= 0 || !node.isConnected) return null;
    const path = [];
    for (let current = node; current && current !== document.documentElement; current = current.parentElement) {
      if (current.id && document.querySelectorAll("#" + CSS.escape(current.id)).length === 1) {
        path.unshift("#" + CSS.escape(current.id));
        const selector = path.join(" > ");
        if (selector.length > 256 || document.querySelectorAll(selector).length !== 1 || document.querySelector(selector) !== node) return null;
        return { selector, bounds: { x, y, width, height }, tag: node.localName };
      }
      const peers = [...current.parentElement.children].filter(other => other.localName === current.localName);
      path.unshift(current.localName + ":nth-of-type(" + (peers.indexOf(current) + 1) + ")");
    }
    return null;
  });
  if (!observed) return snapshot;
  const matches = snapshot.elements.filter(e => e.tag === observed.tag && !e.frame && !e.inShadowRoot &&
    Object.keys(observed.bounds).every(k => e.bounds?.[k] === observed.bounds[k]));
  if (matches.length !== 1 || matches[0].targetSelector !== null || matches[0].sensitive || matches[0].disabled || matches[0].readOnly) return snapshot;
  return { ...snapshot, elements: snapshot.elements.map(e => e === matches[0] ? { ...e, targetSelector: observed.selector } : e) };
}

export async function performWithWalkthrough({ walkthrough, page, element, kind, text, origin, step }) {
  const allowedOrigins = [origin];
  const transport = walkthrough.createPlaywrightWalkthroughTransport(page, {
    allowedOrigins, allowSameSiteSubdomains: false, allowNewTabFollow: false, maxConsequence: "stage",
  });
  let refs;
  let selector;
  let anchored = false;
  try {
    await element.scrollIntoViewIfNeeded();
    const engine = walkthrough.createWalkthroughEngine({
      goal: { instruction: "Use the local practice control for " + step, allowedOrigins, maxSteps: 1, requireApprovalForCommit: true, autoDismissBlockers: false },
      transport: {
        ...transport,
        async snapshot(options) {
          const raw = await transport.snapshot(options);
          const snapshot = selector ? raw : await resolveAncestor(raw, element);
          if (raw !== snapshot) anchored = true;
          refs = walkthrough.sanitizeObservationForPlanner(snapshot).refToElement;
          return snapshot;
        },
      },
      planner: {
        async plan({ observation }) {
          const controls = observation.controls.filter(c => !c.disabled && !c.readOnly && !c.sensitive);
          const candidates = controls.map(c => refs.get(c.ref)?.targetSelector);
          const index = await element.evaluate((node, selectors) => selectors.findIndex(css => {
            if (!css) return false;
            try { return document.querySelectorAll(css).length === 1 && document.querySelector(css) === node; }
            catch { return false; }
          }), candidates);
          assert.ok(index >= 0, "Walkthrough cannot resolve a unique control for " + step);
          selector = candidates[index];
          const action = { kind, ref: controls[index].ref, reason: "Exercise the local " + step + " control" };
          if (kind !== "click") action.text = text;
          return { action };
        },
      },
      ports: {
        async issueCommitGrant({ actionKind, targetSelector }) {
          if (kind !== "click" || actionKind !== kind || !selector || selector !== targetSelector ||
              new URL(page.url()).origin !== origin ||
              !await element.evaluate((node, css) => document.querySelectorAll(css).length === 1 && document.querySelector(css) === node, selector)) return { approved: false };
          return { approved: true, commitGrant: { selector, grantId: randomUUID(), expiresAt: Date.now() + 10_000 } };
        },
      },
    });
    const result = await engine.step();
    assert.equal(result.status, "continue", "Walkthrough " + step + " " + result.status + " " + (result.handoff?.kind ?? result.reason ?? ""));
    return anchored;
  } finally {
    transport.dispose();
  }
}
