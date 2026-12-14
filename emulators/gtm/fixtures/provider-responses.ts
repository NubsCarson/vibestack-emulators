import { socialExamples } from "../api/social-fixtures.ts";

export const apolloPerson = {
  id: "000000000000000000000001", name: "Avery Rowan", title: "Founder",
  organization: { name: "Orbit Tools", primary_domain: "orbit.example" },
  email_status: "verified", email: "Avery@Orbit.Example", match_confidence: "high",
};
export const maskedApolloProfile = {
  id: apolloPerson.id, first_name: "Avery", last_name_obfuscated: "R***", title: null, organization: { name: "Orbit Tools" },
  has_email: true, has_direct_phone: "Yes", contact: apolloPerson, personal_emails: ["private@personal.example"],
};

export const xUser = { id: socialExamples.x.accountId };
export const xPost = { id: "123", author_id: xUser.id, public_metrics: { like_count: 1, reply_count: 2, retweet_count: 3 } };
export const instagramAccount = { instagram_business_account: { id: socialExamples.instagram.accountId } };
export const instagramContainer = { id: "100" };
export const instagramProcessing = { ...instagramContainer, status_code: "IN_PROGRESS" };
export const youtubeChannels = { items: [{ id: socialExamples.youtube.accountId }] };
export const tiktokCreator = { user: { open_id: socialExamples.tiktok.accountId } };

export function instagramComments(receipt: string) {
  const media = { id: receipt, owner: instagramAccount.instagram_business_account, username: "workshop", is_comment_enabled: true };
  const row = {
    id: "711", from: { id: "712", username: "visitor" }, media: { id: receipt },
    text: "Where?", timestamp: "2026-12-01T00:00:00+0000", hidden: false,
  };
  return { media, comments: { data: [row] } };
}

export function youtubeComments(receipt: string) {
  const author = "UC" + "b".repeat(22);
  const channelId = socialExamples.youtube.accountId;
  const video = {
    id: receipt, snippet: { channelId }, status: { privacyStatus: "public", uploadStatus: "processed" },
  };
  const snippet = {
    channelId, videoId: receipt, textDisplay: "Where?", updatedAt: "2026-01-01T00:00:00Z",
    authorChannelId: { value: author },
  };
  const thread = { id: "UgThread", snippet: {
    channelId, videoId: receipt, isPublic: true, canReply: true, totalReplyCount: 0,
    topLevelComment: { id: "UgParent", snippet },
  } };
  const answer = { parentId: "UgParent", textOriginal: "Room 12.", authorChannelId: { value: channelId }, channelId };
  return { author, video, thread, answer, ack: { id: "UgParent.Reply", snippet: answer } };
}

export const marketSignals = {
  hiring: "We are hiring an audio producer in Brooklyn.",
  rfp: "Our Brooklyn team issued an audio guide RFP.",
  html: (fact: string) => "<main><h1>Fictional Market</h1><p>" + fact + "</p></main>",
};

const listing = { id: 301, title: "Documentation Engineer", absolute_url: "https://careers.example/jobs/301" };
export const greenhouseRevisions = {
  promotion: (url: string) => ({
    id: listing.id, title: "Senior Documentation Engineer", absolute_url: url,
    location: { name: "Remote" }, content: "Published job. Contact private@example.test.",
  }),
  contracts: [
    { ...listing, content: "Contract only. Contact jobs@example.test." },
    { ...listing, id: 302, absolute_url: "https://careers.example/jobs/302",
      content: "Private excerpt. ".repeat(43) + "Contract only. Call 6123 4567." },
    { ...listing, id: 303, absolute_url: "https://careers.example/jobs/303",
      descriptionPlain: "Other wording.", descriptionHtml: "<p>Contract only.</p>" },
  ],
  opening: { ...listing, content: "Build tutorials and test code samples." },
  unsafe: { ...listing, title: "Engineer private@example.test" },
};
