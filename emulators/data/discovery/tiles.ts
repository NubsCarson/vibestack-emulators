import { createHash } from "node:crypto"
import { createPngFixture } from "vibestack/emulate"

function md5Hex(raw: string | Uint8Array): string {
  return createHash("md5").update(raw).digest("hex");
}

const MIN_ZOOM = 0;
const MAX_ZOOM = 19;

let cachedTilePng: Uint8Array | null = null;
let cachedTileEtag: string | null = null;

function tilePngAsset(): { png: Uint8Array; etag: string } {
  if (!cachedTilePng || !cachedTileEtag) {
    cachedTilePng = createPngFixture({ width: 256, height: 256, rgba: [20, 24, 34, 255] });
    cachedTileEtag = `"${md5Hex(cachedTilePng)}"`;
  }
  return { png: cachedTilePng, etag: cachedTileEtag };
}

const TILE_PATH_RE = /^\/(?:_mock\/)?tiles\/(-?\d+)\/(-?\d+)\/(-?\d+)\.png$/;

export function tileRequest(method:string, url:URL, ifNoneMatch:string | undefined):Response | null {
  const m = TILE_PATH_RE.exec(url.pathname);
  if (!m) return null;
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }
  const z = Number.parseInt(m[1]!, 10);
  const x = Number.parseInt(m[2]!, 10);
  const y = Number.parseInt(m[3]!, 10);
  const maxCoord = z >= MIN_ZOOM && z <= MAX_ZOOM ? 2 ** z : 0;
  if (
    !Number.isInteger(z) ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    z < MIN_ZOOM ||
    z > MAX_ZOOM ||
    x < 0 ||
    y < 0 ||
    x >= maxCoord ||
    y >= maxCoord
  ) {
    return new Response("Tile out of bounds", {
      status: 404,
      headers: {
        "content-type": "text/plain; charset=utf-8",

      },
    });
  }

  const { png, etag } = tilePngAsset();
  const baseHeaders: Record<string, string> = {
    "content-type": "image/png",
    "content-length": String(png.byteLength),

    etag,
  };
  if (ifNoneMatch?.trim() === etag) {
    return new Response(null, { status: 304, headers: baseHeaders });
  }
  return new Response(method === "HEAD" ? null : new Uint8Array(png), {
    status: 200,
    headers: baseHeaders,
  });
}
