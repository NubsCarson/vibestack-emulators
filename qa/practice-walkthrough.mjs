import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function performWithWalkthrough({ walkthrough, page, element, kind, text, origin, step }) {
  const allowedOrigins = [origin];
  const transport = walkthrough.createPlaywrightWalkthroughTransport(page, {
    allowedOrigins, allowSameSiteSubdomains: false, allowNewTabFollow: false, maxConsequence: "stage",
  });
  let refs;
  let selector;
  try {
    await element.scrollIntoViewIfNeeded();
    const engine = walkthrough.createWalkthroughEngine({
      goal: { instruction: "Use the local practice control for " + step, allowedOrigins, maxSteps: 1, requireApprovalForCommit: true, autoDismissBlockers: false },
      transport: {
        ...transport,
        async snapshot(options) {
          const snapshot = await transport.snapshot(options);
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
              !await element.evaluate((node, css) => document.querySelector(css) === node, selector)) return { approved: false };
          return { approved: true, commitGrant: { selector, grantId: randomUUID(), expiresAt: Date.now() + 10_000 } };
        },
      },
    });
    const result = await engine.step();
    assert.equal(result.status, "continue", "Walkthrough " + step + " " + result.status + " " + (result.handoff?.kind ?? result.reason ?? ""));
  } finally {
    transport.dispose();
  }
}
