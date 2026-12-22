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

  it("sends from the default send-as address while the mailbox stays signed in to its account", async () => {
    await gm.configure({ sendAsBySlot: { "1": "other@example.test" } });
    expect(await (await fetch(gm.slotUrl("1"))).text()).toContain('const SEND_AS = "other@example.test"');
    expect(await (await fetch(gm.slotUrl("2"))).text()).toContain('const SEND_AS = ""');
    await post("mock-sent");
    expect((await gm.state()).sent).toMatchObject([{ account: mail.account, from: "other@example.test" }]);
    await gm.configure({ sendAsBySlot: {} });
    await post("mock-sent");
    expect((await gm.state()).sent).toMatchObject([{ from: "other@example.test" }, { from: mail.account }]);
  });

  it("keeps the Sent copy when the acknowledgement is lost", async () => {
    await gm.setFault("lost_receipt");
    const draftId = (await post("mock-draft")).json.draft?.id;
    expect((await post("mock-sent", { draftId })).status).toBe(502);
    expect(await gm.state()).toMatchObject({ drafts: [], sent: [{ subject: mail.subject, to: mail.to }] });
  });
});
