import { socialExamples } from "./social-fixtures.ts";

export const xOwner = Object.freeze({ id: socialExamples.x.accountId, name: "Field Notes Rehearsal", username: "studio_rehearse" });

const profile = (id: string, name: string, username: string, created_at: string, description: string, location: string,
  isProtected: boolean, [followers, following, tweets, listed, likes, media]: readonly number[]) => Object.freeze({
  id, name, username, created_at, description, location, protected: isProtected,
  counts: Object.freeze({ followers_count: followers, following_count: following, tweet_count: tweets,
    listed_count: listed, like_count: likes, media_count: media }),
});

export const xUsers = Object.freeze([
  profile(xOwner.id, xOwner.name, xOwner.username, "2019-03-14T16:00:00.000Z",
    "Workshops, studio notes and local events.", "Rehearsal City", false, [1280, 312, 418, 14, 96, 12]),
  profile("2001", "Harbor Bakery", "harbor_bakery", "2016-05-02T08:00:00.000Z",
    "Neighborhood bakery. Fresh loaves every morning.", "Harbor Street", false, [5310, 220, 2140, 31, 870, 64]),
  profile("2002", "Riverside Library", "riverside_books", "2012-09-20T12:00:00.000Z",
    "Books, story time and community rooms.", "Riverside", false, [9020, 140, 6120, 88, 410, 230]),
  profile("2003", "Quiet Garden Club", "quiet_garden", "2021-04-11T07:30:00.000Z",
    "Members-only seed swaps and garden days.", "Community Garden", true, [210, 90, 330, 2, 40, 5]),
]);

export const xTweets = Object.freeze([
  { id: "1860000000000000101", author: "2001", hoursAgo: 50, text: "Fresh sourdough is out of the oven. Stop by before noon! #bakery" },
  { id: "1860000000000000102", author: "2002", hoursAgo: 30,
    text: "Story time moves to the main hall this week. Thanks @studio_rehearse for the new posters! https://riverside-library.example/events" },
  { id: "1860000000000000103", author: "2001", hoursAgo: 20, replyTo: "1860000000000000102",
    text: "@riverside_books We will bring cinnamon rolls for story time. #bakery" },
  { id: "1860000000000000104", author: "2003", hoursAgo: 10, text: "Seed swap at the community garden on Sunday. #gardening" },
  { id: "1860000000000000105", author: "2002", hoursAgo: 4, text: "@studio_rehearse Could you share the workshop schedule for Saturday?" },
].map(tweet => Object.freeze(tweet)));

export const xMessages = Object.freeze([
  Object.freeze({ id: "1860000000000000201", sender: "2002", hoursAgo: 3, text: "Hi! Are there seats left for the Saturday workshop?" }),
]);
