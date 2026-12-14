import { sha256 } from "./shared.ts";

const videoBase64 = "AAAAGGZ0eXBpc29tAAACAGlzb21pc28y";
const text = "Our community workshop opens on Saturday. The schedule is now available.";
export const socialExamples = {
  x: { channel: "x", accountId: "101", text },
  facebook: { channel: "facebook", accountId: "102", text },
  instagram: { channel: "instagram", accountId: "103", text, imageUrl: "https://media.example.com/workshop.jpg" },
  mastodon: { channel: "mastodon", accountId: "104", text },
  bluesky: { channel: "bluesky", accountId: "did:plc:abcdefghijklmnopqrstuvwx", text },
  tiktok: { channel: "tiktok", accountId: "rehearsal-creator", videoBase64 },
  youtube: {
    channel: "youtube", accountId: "UCabcdefghijklmnopqrstuv", text, videoBase64,
    title: "Workshop preview", madeForKids: false, containsSyntheticMedia: false, privacyStatus: "private",
  },
} as const;
for (const example of Object.values(socialExamples)) Object.freeze(example);
Object.freeze(socialExamples);

export const xVideoExample = Object.freeze({
  channel: "x", accountId: socialExamples.x.accountId, text, videoBase64, original: true,
  assetHash: sha256(Buffer.from(videoBase64, "base64")),
} as const);
export const reelExample = Object.freeze({
  channel: "instagram", accountId: socialExamples.instagram.accountId, text, videoBase64,
  videoUrl: "https://media.example.com/" + sha256(Buffer.from(videoBase64, "base64")) + ".mp4",
} as const);

export const linkedinExample = Object.freeze({
  channel: "linkedin", accountId: "rehearsal-member", organizationId: "1000001", text,
} as const);

export const threadsExample = Object.freeze({
  channel: "threads", accountId: "105", text,
} as const);

const imageBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kvYsAAAAASUVORK5CYII=";
export const pinsExample = Object.freeze({
  channel:"pinterest", accountId:"106", boardId:"501", title:"Field Notes studio palette",
  altText:"White sample from the Field Notes studio palette.", text:"An original color sample for our market walk.",
  link:"https://field-notes.example/", original:true, imageBase64, assetHash:sha256(Buffer.from(imageBase64, "base64")),
} as const);

export type SocialChannel = keyof typeof socialExamples;
