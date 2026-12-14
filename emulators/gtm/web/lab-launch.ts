// spec/index.md, "Story: Participate on a site"
import { ok as requireThat } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Schema as S } from "effect";
import { channelActions, type Site as ChannelSite } from "./lab-catalog.ts";
import { referenceCapture } from "./lab-reference.ts";

export const outcomeActions = {
  contributors: "Record a first build", enthusiasts: "Record trial signup", enterprise: "Record evaluation meeting",
  gatherings: "Confirm gathering invitation", introductions: "Confirm introduction invitation",
  pilot: "Record venue pilot", walk: "Buy the test walk",
};
export type Goal = keyof typeof outcomeActions;
export const actions = { ...outcomeActions, ...channelActions };
export type Operation = keyof typeof actions;
export type Site = ChannelSite<Operation>;
const words = S.NonEmptyString;
function load<T>(name: string, schema: S.Decoder<T>) {
  return S.decodeUnknownSync(schema)(JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8")));
}
export const landings = new Map(Object.entries(load("./launch/launch-pages.json", S.Record(words, S.Struct({
  source: words, provenance: words, title: words, head: S.Array(words), content: S.optionalKey(words),
  sections: S.optionalKey(S.Array(S.Struct({
    id: words, classes: words, heading: words, text: S.String,
    options: S.Array(S.Struct({ key: S.Literals(["screen", "model"]), value: words, label: words, pressed: S.Boolean })),
  }))),
})))));
export const launchSites = new Map<string, Site>();
function launch(id: string, label: string, ...operations: Goal[]) {
  const page = landings.get(id);
  requireThat(page && !launchSites.has(id), "Missing product page");
  launchSites.set(id, { id, label, home: "home", title: page.title, prompt: page.provenance, section: "Launch",
    operations, deliverables: [], metrics: [] });
}
launch("alpha-phone", "Alpha Phone", "contributors", "enthusiasts", "enterprise");
launch("the-network", "The Network", "gatherings", "introductions");
launch("field-notes", "Field Notes", "pilot", "walk");

const goals = new Map(Object.entries(outcomeActions));
export const launchCopy: Record<Goal, string> = {
  contributors: "Here is the requested first-build checklist. Let us know when the starter project builds.",
  enthusiasts: "Here is the requested trial demonstration. You can choose whether to sign up.",
  enterprise: "Here is the requested deployment plan. We can discuss a pilot at an evaluation meeting.",
  gatherings: "You asked for an invitation to a small gathering in New York. Please confirm if you would like to attend.",
  introductions: "Please confirm the invitation you requested. An introduction requires separate agreement from both people.",
  pilot: "Here is the requested venue pilot outline. We can book a first recording at your market.",
  walk: "Here is the sample walk you requested. The full fictional market walk costs five test dollars.",
};
export function goalFor(channel: string, kind: string): Goal {
  const goal = Object.keys(launchCopy).find(key => key === kind);
  requireThat(goal && goals.has(goal) && launchSites.get(channel)?.operations.some(op => op === goal), "Unknown launch goal");
  return goal as Goal;
}

export const { referencePage, sourceDetails } = referenceCapture(
  JSON.parse(readFileSync(new URL("./launch/reference-pages.json", import.meta.url), "utf8")),
  new URL("./launch/reference-scenes/", import.meta.url),
);
