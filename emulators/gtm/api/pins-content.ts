import { Schema as S } from "effect";
import { numberId } from "./social-ids.ts";
import { sha256 as sha } from "./shared.ts";

const maxBytes = 8 * 1024 * 1024;
export const hash = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const plain = (limit:number, multiline = false) => S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(limit), S.makeFilter(value =>
  !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]|https?:\/\/|www\.|@|\bbearer\s|\bpin[acr][a-z0-9._~-]{12,}|(?:password|token|secret|api[_ -]?key)\s*[:=]/iu
    .test(multiline ? value.replaceAll("\n", "") : value) && /[\p{L}\p{N}]/u.test(value)));
export const account = { channel:S.Literal("pinterest"), accountId:numberId };
export const content = {
  boardId:numberId, title:plain(100), altText:plain(500), text:plain(800, true),
  link:S.NonEmptyString.check(S.isMaxLength(2048)), assetHash:hash,
};
export const packet = S.Struct({ ...account, ...content, original:S.Literal(true),
  imageBase64:S.NonEmptyString.check(S.isMaxLength(Math.ceil(maxBytes / 3) * 4)) });
export const reviewed = S.Struct({ ...content, submittedAt:S.Int.check(S.isBetween({minimum:1, maximum:Number.MAX_SAFE_INTEGER})) });
export type Review = typeof reviewed.Type;

export function pinDigest(data:Pick<Review, keyof typeof content>) {
  return sha(JSON.stringify([data.boardId, data.title, data.altText, data.text, data.link, data.assetHash]));
}

export class PinContentError extends Error {}

export function publicLink(link: string) {
  const url = URL.parse(link);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port ||
    (url.href !== link && url.origin !== link) || !/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(url.hostname) ||
    url.hostname.split(".").some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    /[?#@%\\=]/.test(link) || /\.(?:localhost|local|localdomain|internal|lan|home|arpa|onion|invalid|test)$/.test(url.hostname) ||
    /(?:^|[./_-])(?:admin|auth|login|logout|oauth|password|reset|session|token)(?:[./_-]|$)/i.test(link)) {
    throw new PinContentError("Review the public HTTPS product page without parameters or credentials.");
  }
  return url;
}

export function image(data:typeof packet.Type) {
  const bytes = Buffer.from(data.imageBase64, "base64");
  if (bytes.length > maxBytes || bytes.length < 32 || bytes.toString("base64") !== data.imageBase64 || sha(bytes) !== data.assetHash) {
    throw new PinContentError("Provide the exact approved image of up to 8 MiB in canonical base64.");
  }
  if (bytes.toString("hex", 0, 16) === "89504e470d0a1a0a0000000d49484452" && bytes.readUInt32BE(16) && bytes.readUInt32BE(20)) {
    let pixels = false;
    for (let at = 33; at + 12 <= bytes.length;) {
      const size = bytes.readUInt32BE(at);
      const type = bytes.toString("latin1", at + 4, at + 8);
      at += 12 + size;
      if (type === "IDAT" && size) pixels = true;
      if (type === "acTL" || type === "IHDR") break;
      if (type === "IEND") {
        if (pixels && !size && at === bytes.length) return "image/png";
        break;
      }
    }
  }
  if (bytes.readUInt16BE(0) === 0xffd8 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9) {
    let frame = false;
    for (let at = 2; at + 4 < bytes.length && bytes[at] === 0xff;) {
      const marker = bytes[at + 1];
      const size = bytes.readUInt16BE(at + 2);
      if (size < 2 || at + 2 + size > bytes.length - 2) break;
      if (marker === 0xc0 || marker === 0xc2) frame = size >= 11 && !!bytes.readUInt16BE(at + 5) && !!bytes.readUInt16BE(at + 7);
      if (marker === 0xda && frame && size >= 8 && at + size + 4 < bytes.length) return "image/jpeg";
      at += size + 2;
    }
  }
  throw new PinContentError("Use one reviewed static PNG or baseline or progressive JPEG.");
}
