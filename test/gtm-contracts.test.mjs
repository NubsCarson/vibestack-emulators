import { expect, test } from "vitest";
import { gtmServiceNames, startGtmService } from "../emulators/gtm/service.vibe";
import { boardParity, replayBoard, validateBoardReplay } from "../qa/board-parity.mjs";
import { checkContract, providerProbes } from "../qa/gtm-contracts.mjs";

// spec/index.md, "Story: Find and select"
test("replays three public board shapes and refuses unreviewed inputs before any capture", async () => {
  await expect(boardParity(["--capture-public", "other"])).rejects.toThrow("Usage:");
  expect(() => replayBoard("other")).toThrow("Unsupported service");
  const saved = replayBoard("greenhouse");
  expect(() => validateBoardReplay("lever", saved)).toThrow("Wrong capture source");
  expect(() => validateBoardReplay("greenhouse", { ...saved, extra: "unreviewed" })).toThrow();
  const report = await boardParity();
  expect(report).toMatchObject({
    credentialed: false, registryUpdated: false,
    results: ["greenhouse", "lever", "ashbyhq"].map(service => ({
      service, evidence: "offline-shape-replay", match: true, issues: [],
    })),
  });
});

// spec/index.md, "Story: Enter a simulation / Only this machine reaches a site, by a loopback name or a hostname the catalog lists"
test("each GTM service satisfies its loopback contract including refused operations", async () => {
  expect(Object.keys(providerProbes).sort()).toEqual([...gtmServiceNames].sort());
  for (const name of gtmServiceNames) {
    const server = await startGtmService(name);
    try {
      const report = { calls: 0, omittedFields: [] };
      await checkContract(name, Number(new URL(server.origin).port), report);
      expect(report.calls, name).toBeGreaterThan(1);
      expect(report.omittedFields, name).toEqual([]);
    } finally {
      await server.close();
    }
  }
}, 30000);
