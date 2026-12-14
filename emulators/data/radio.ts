import type { ServerResponse } from "node:http";
import { createWavFixture, sendBytes, sendJson } from "vibestack/emulate";

const stations = [
  "news", "classical", "oldies", "bigband", "jazz", "country",
  "npr-news", "classical-mpr", "wqxr", "wbgo", "wwoz", "bluegrass-country",
];

export const isStationRead = (method: string, pathname: string) =>
  (method === "GET" || method === "HEAD") && /^\/[a-z-]+\.mp3$/.test(pathname);

export function radio() {
  const tracks = new Map(stations.map((station, index) => [
    `/${station}.mp3`, createWavFixture({ durationMs: 5000, frequencyHz: 220 + index * 40, amplitude: 0.05 }),
  ]));
  return (res: ServerResponse, method: string, pathname: string, range: string | undefined, played: string[]) => {
    const track = tracks.get(pathname);
    if (!track || (method !== "GET" && method !== "HEAD")) {
      sendJson(res, 404, { error: "Station unavailable" });
      return;
    }
    const headers: Record<string, string> = { "accept-ranges": "bytes", "cache-control": "no-store",
      "access-control-expose-headers": "Accept-Ranges, Content-Length, Content-Range, Content-Type" };
    const match = range && /^bytes=(\d*)-(\d*)$/.exec(range);
    let start = 0;
    let end = track.length - 1;
    if (range) {
      if (!match || (!match[1] && !match[2])) {
        sendBytes(res, 416, Buffer.alloc(0), "audio/wav", { ...headers, "content-range": `bytes */${track.length}` });
        return;
      }
      start = match[1] ? Number(match[1]) : Math.max(0, track.length - Number(match[2]));
      if (match[1] && match[2]) end = Math.min(end, Number(match[2]));
      if (start > end) {
        sendBytes(res, 416, Buffer.alloc(0), "audio/wav", { ...headers, "content-range": `bytes */${track.length}` });
        return;
      }
      headers["content-range"] = `bytes ${start}-${end}/${track.length}`;
    }
    if (method === "GET") {
      if (played.length >= 64) played.shift();
      played.push(pathname.slice(1, -4));
    }
    sendBytes(res, range ? 206 : 200, track.subarray(start, end + 1), "audio/wav", headers);
  };
}
