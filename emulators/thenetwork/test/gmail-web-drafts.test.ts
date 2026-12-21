import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SimClock } from "../primitives.ts";
import { startMockServices, type MockServicesServer } from "../index.ts";
import { createMockGmailClient, type MockGmailClient } from "../services/gmail-web.ts";

describe("Gmail twin drafts", () => {
  let mock: MockServicesServer;
  let gm: MockGmailClient;
  const startMs = Date.UTC(2026, 10, 1, 14, 0, 0);
  const mail = { slot: "1", account: "operator@example.test", to: ["owner@bleecker.example"], subject: "QR Kit", bodyText: "Shipping your kit today." };

  beforeAll(async () => {
    mock = await startMockServices({ port: 0, clock: new SimClock(startMs), seed: 42 });
    gm = createMockGmailClient(mock);
  });

  afterAll(async () => {
    await mock.stop(true);
  });

  beforeEach(async () => {
    await gm.configure({ fault: "none", clearDrafts: true, clearSent: true, clearRows: true });
  });

  async function post(path: string, fields: Record<string, unknown> = {}) {
    const res = await fetch(`${mock.url}/gmail/api/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...mail, ...fields }),
    });
    return { status: res.status, json: (await res.json()) as { draft?: { id: string } } };
  }

  it("keeps one draft per compose window, only in its own account, and removes it once sent", async () => {
    const draftId = (await post("mock-draft")).json.draft?.id;
    await post("mock-draft", { draftId, subject: "QR Kit v2" });
    expect((await gm.state()).drafts).toMatchObject([{ id: draftId, slot: "1", subject: "QR Kit v2" }]);
    expect((await post("mock-draft", { draftId, slot: "2" })).status).toBe(404);
    const page = async (slot: string) => (await fetch(gm.slotUrl(slot))).text();
    expect(await page("1")).toContain("QR Kit v2");
    expect(await page("2")).not.toContain("QR Kit v2");
    await post("mock-sent", { draftId, subject: "QR Kit v2" });
    expect(await gm.state()).toMatchObject({ drafts: [], sent: [{ subject: "QR Kit v2" }] });
  });

  it("saves no draft while the session is expired or challenged", async () => {
    await gm.setFault("session_expired");
    expect((await post("mock-draft")).status).toBe(401);
    await gm.setFault("captcha");
    expect((await post("mock-draft")).status).toBe(403);
    expect((await gm.state()).drafts).toEqual([]);
  });
});
