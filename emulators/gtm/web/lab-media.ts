// spec/index.md, "Story: Participate on a site"
import { ok as requireThat } from "node:assert/strict";
import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { Attachment } from "./lab-catalog.ts";

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function mediaType(channel: string, kind: string) {
  if (kind === "reel" || kind === "clip" || (kind === "post" && ["youtube", "tiktok"].includes(channel))) return "video/mp4";
  if (kind === "post" && ["instagram", "pinterest"].includes(channel)) return "image/jpeg";
}

export type MediaSource = () => Promise<readonly { file: Attachment; data: Buffer }[]>;

export function labMedia(render: MediaSource) {
  let cache: ReturnType<typeof render> | undefined;
  async function attachment(channel: string, kind: string) {
    const type = mediaType(channel, kind);
    if (!type) return;
    cache ??= render();
    const asset = (await cache).find(row => row.file.type === type);
    requireThat(asset, "No matching test asset");
    return asset.file;
  }
  async function bytes(file: Attachment) {
    const asset = (await cache)?.find(row => row.file.hash === file.hash);
    requireThat(asset && asset.file.type === file.type && asset.data.length === file.bytes &&
      digest(asset.data) === file.hash, "Reviewed asset changed");
    return asset.data;
  }
  async function serve(res: ServerResponse, hash: string, range?: string) {
    const asset = (await cache)?.find(row => row.file.hash === hash);
    requireThat(asset, "Unknown attachment");
    const { file, data } = asset;
    const headers = {
      "content-type": file.type, "cache-control": "private, no-store", "x-content-type-options": "nosniff",
      "accept-ranges": "bytes", "cross-origin-resource-policy": "same-origin",
    };
    if (!range) {
      res.writeHead(200, { ...headers, "content-length": file.bytes });
      res.end(data);
      return;
    }
    const slice = /^bytes=(\d{1,9})-(\d{0,9})$/.exec(range);
    const start = Number(slice?.[1]);
    const end = Math.min(file.bytes - 1, Number(slice?.[2] || file.bytes - 1));
    if (!slice || start > end) {
      res.writeHead(416, { ...headers, "content-range": "bytes */" + file.bytes });
      res.end();
      return;
    }
    res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${file.bytes}`, "content-length": end - start + 1 });
    res.end(data.subarray(start, end + 1));
  }
  return { attachment, bytes, serve };
}
