import type { ServerResponse } from "node:http";
import { createPngFixture, sendBytes, sendJson, type EmulatorOptions, type ParsedRequest, type RunningEmulator } from "vibestack/emulate";
import { createFixtureServer } from "../data/fixture-server.ts";
import { isLoopbackHost } from "./shared.ts";

export interface VectorTileState {
  styles: number;
  tilejson: number;
  tiles: number;
  glyphs: number;
  sprites: number;
}

type Point = readonly [number, number];
type Props = Readonly<Record<string, string | number>>;
type Feature = { readonly layer: string; readonly type: 1 | 2 | 3; readonly minzoom: number; readonly parts: readonly (readonly Point[])[]; readonly props: Props };

const EXTENT = 4096;
const MAXZOOM = 14;
const CENTER: Point = [-122.42, 37.77];
const FONTS = ["Noto Sans Regular", "Noto Sans Bold", "Noto Sans Italic"];
const ICONS = ["hospital_11", "pharmacy_11", "bus_11", "park_11", "town_hall_11"];
const at = (dx: number, dy: number): Point => [CENTER[0] + dx, CENTER[1] + dy];
const box = (x0: number, y0: number, x1: number, y1: number): Point[] => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

const FEATURES: readonly Feature[] = [
  { layer: "water", type: 3, minzoom: 0, parts: [box(0.02, -0.04, 0.06, 0.04)], props: { class: "ocean" } },
  { layer: "water", type: 3, minzoom: 10, parts: [box(-0.017, 0.003, -0.013, 0.007)], props: { class: "lake" } },
  { layer: "water_name", type: 1, minzoom: 10, parts: [[at(0.035, 0)]], props: { class: "bay", name: "Lumen Bay", "name:latin": "Lumen Bay" } },
  { layer: "park", type: 3, minzoom: 10, parts: [box(-0.012, -0.012, -0.004, -0.004)], props: { class: "park", name: "Fernwood Park" } },
  { layer: "transportation", type: 2, minzoom: 7, parts: [[at(-0.03, 0), at(0.02, 0)]], props: { class: "primary", name: "Harbor Avenue" } },
  { layer: "transportation", type: 2, minzoom: 9, parts: [[at(0, -0.02), at(0, 0.02)]], props: { class: "secondary", name: "Quarry Road" } },
  ...[-0.016, -0.008, 0.008, 0.016].flatMap((d, i): Feature[] => [
    { layer: "transportation", type: 2, minzoom: 12, parts: [[at(-0.03, d), at(0.02, d)]], props: { class: "minor", name: ["Mill Lane", "Lantern Street", "Orchard Way", "Signal Street"][i] ?? "" } },
    { layer: "transportation", type: 2, minzoom: 12, parts: [[at(d, -0.02), at(d, 0.02)]], props: { class: "minor", name: ["Copper Street", "Ash Street", "Beacon Street", "Pier Street"][i] ?? "" } },
  ]),
  { layer: "transportation", type: 2, minzoom: 14, parts: [[at(-0.011, -0.011), at(-0.008, -0.006), at(-0.005, -0.005)]], props: { class: "path", subclass: "footway" } },
  ...Array.from({ length: 36 }, (_, i): Feature => {
    const [col, row] = [i % 6, Math.floor(i / 6)];
    const [x, y] = [0.001 + col * 0.0025, 0.001 + row * 0.0025];
    return { layer: "building", type: 3, minzoom: 13, parts: [box(x, y, x + 0.0012, y + 0.001)], props: { render_height: 8 + ((i * 7) % 30), render_min_height: 0, colour: "#d9d0c9" } };
  }),
  { layer: "place", type: 1, minzoom: 0, parts: [[at(0.002, 0.002)]], props: { class: "city", name: "Lumen Bay", "name:latin": "Lumen Bay", name_en: "Lumen Bay", rank: 4, capital: 0 } },
  { layer: "place", type: 1, minzoom: 10, parts: [[at(-0.012, 0.012)]], props: { class: "suburb", name: "Cedar Hollow", "name:latin": "Cedar Hollow", name_en: "Cedar Hollow", rank: 11 } },
  { layer: "place", type: 1, minzoom: 10, parts: [[at(0.012, -0.014)]], props: { class: "suburb", name: "Kestrel Heights", "name:latin": "Kestrel Heights", name_en: "Kestrel Heights", rank: 11 } },
  { layer: "poi", type: 1, minzoom: 13, parts: [[at(0.006, 0.009)]], props: { class: "hospital", subclass: "hospital", name: "Lumen Bay General Hospital", rank: 1 } },
  { layer: "poi", type: 1, minzoom: 14, parts: [[at(-0.009, 0.009)]], props: { class: "pharmacy", subclass: "pharmacy", name: "Cedar Hollow Pharmacy", rank: 5 } },
];

const LAYERS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  water: { class: "String" }, water_name: { class: "String", name: "String", "name:latin": "String" }, park: { class: "String", name: "String" },
  transportation: { class: "String", subclass: "String", name: "String" }, building: { render_height: "Number", render_min_height: "Number", colour: "String" },
  place: { class: "String", name: "String", "name:latin": "String", name_en: "String", rank: "Number", capital: "Number" },
  poi: { class: "String", subclass: "String", name: "String", rank: "Number" },
};

const varint = (n: number, out: number[]) => {
  let v = n;
  while (v > 127) {
    out.push((v % 128) | 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
};
const zigzag = (n: number) => (n >= 0 ? n * 2 : -n * 2 - 1);
const key = (field: number, wire: number, out: number[]) => varint(field * 8 + wire, out);
const uint = (field: number, n: number, out: number[]) => {
  key(field, 0, out);
  varint(n, out);
};
const bytes = (field: number, payload: readonly number[] | Uint8Array, out: number[]) => {
  key(field, 2, out);
  varint(payload.length, out);
  for (const b of payload) out.push(b);
};
const text = (field: number, value: string, out: number[]) => bytes(field, Buffer.from(value, "utf8"), out);
const packed = (field: number, values: readonly number[], out: number[]) => {
  const inner: number[] = [];
  for (const v of values) varint(v, inner);
  bytes(field, inner, out);
};

function project([lon, lat]: Point, z: number, x: number, y: number): Point {
  const scale = 2 ** z;
  const sin = Math.sin((lat * Math.PI) / 180);
  const wx = ((lon + 180) / 360) * scale;
  const wy = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale;
  return [Math.round((wx - x) * EXTENT), Math.round((wy - y) * EXTENT)];
}

function clip(ring: readonly Point[], lo: number, hi: number): Point[] {
  let out = [...ring];
  for (const [axis, bound, keepAbove] of [[0, lo, true], [0, hi, false], [1, lo, true], [1, hi, false]] as const) {
    const input = out;
    out = [];
    const inside = (p: Point) => (keepAbove ? p[axis] >= bound : p[axis] <= bound);
    input.forEach((current, i) => {
      const prev = input[(i + input.length - 1) % input.length] ?? current;
      const cross = (): Point => {
        const t = (bound - prev[axis]) / (current[axis] - prev[axis]);
        const other = 1 - axis;
        const value = Math.round(prev[other] + t * (current[other] - prev[other]));
        return axis === 0 ? [bound, value] : [value, bound];
      };
      if (inside(current)) {
        if (!inside(prev)) out.push(cross());
        out.push(current);
      } else if (inside(prev)) out.push(cross());
    });
  }
  return out;
}

function geometry(feature: Feature, z: number, x: number, y: number): number[] | undefined {
  const buffer = 64;
  const near = (part: readonly Point[]) => {
    const xs = part.map(([px]) => px);
    const ys = part.map(([, py]) => py);
    return Math.max(...xs) >= -buffer && Math.min(...xs) <= EXTENT + buffer && Math.max(...ys) >= -buffer && Math.min(...ys) <= EXTENT + buffer;
  };
  const parts = feature.parts.map((part) => part.map((p) => project(p, z, x, y)))
    .map((part) => (feature.type === 3 ? clip(part, -buffer, EXTENT + buffer) : part))
    .filter((part) => part.length >= (feature.type === 1 ? 1 : feature.type === 2 ? 2 : 3) && near(part));
  if (parts.length === 0) return undefined;
  const commands: number[] = [];
  let [cx, cy] = [0, 0];
  const step = ([px, py]: Point) => {
    commands.push(zigzag(px - cx), zigzag(py - cy));
    [cx, cy] = [px, py];
  };
  for (const part of parts) {
    const area = part.reduce((sum, [px, py], i) => {
      const [nx, ny] = part[(i + 1) % part.length] ?? [px, py];
      return sum + px * ny - nx * py;
    }, 0);
    const points = feature.type === 3 && area < 0 ? [...part].reverse() : part;
    if (feature.type === 1) {
      commands.push(1 | (points.length << 3));
      points.forEach(step);
      continue;
    }
    const [first, ...rest] = points;
    if (!first) continue;
    commands.push(1 | (1 << 3));
    step(first);
    commands.push(2 | (rest.length << 3));
    rest.forEach(step);
    if (feature.type === 3) commands.push(7 | (1 << 3));
  }
  return commands;
}

export function vectorTile(z: number, x: number, y: number): Buffer {
  const tile: number[] = [];
  for (const name of Object.keys(LAYERS)) {
    const keys: string[] = [];
    const values: (string | number)[] = [];
    const features: number[][] = [];
    FEATURES.filter((f) => f.layer === name && z >= f.minzoom).forEach((feature) => {
      const geom = geometry(feature, z, x, y);
      if (!geom) return;
      const tags = Object.entries(feature.props).flatMap(([k, v]) => {
        if (!keys.includes(k)) keys.push(k);
        if (!values.includes(v)) values.push(v);
        return [keys.indexOf(k), values.indexOf(v)];
      });
      const out: number[] = [];
      uint(1, FEATURES.indexOf(feature) + 1, out);
      packed(2, tags, out);
      uint(3, feature.type, out);
      packed(4, geom, out);
      features.push(out);
    });
    if (features.length === 0) continue;
    const layer: number[] = [];
    uint(15, 2, layer);
    text(1, name, layer);
    for (const f of features) bytes(2, f, layer);
    for (const k of keys) text(3, k, layer);
    for (const v of values) {
      const value: number[] = [];
      if (typeof v === "string") text(1, v, value);
      else uint(6, zigzag(v), value);
      bytes(4, value, layer);
    }
    uint(5, EXTENT, layer);
    bytes(3, layer, tile);
  }
  return Buffer.from(tile);
}

export function glyphRange(fontstack: string, start: number): Buffer {
  const stack: number[] = [];
  text(1, fontstack, stack);
  text(2, `${String(start)}-${String(start + 255)}`, stack);
  for (let id = Math.max(start, 32); id <= Math.min(start + 255, 126); id += 1) {
    const glyph: number[] = [];
    const [width, height] = id === 32 ? [0, 0] : [10, 14];
    uint(1, id, glyph);
    if (width > 0) {
      const pad = 3;
      const bitmap: number[] = [];
      for (let py = 0; py < height + pad * 2; py += 1) {
        for (let px = 0; px < width + pad * 2; px += 1) {
          const dx = Math.max(pad - px, px - (pad + width - 1), 0);
          const dy = Math.max(pad - py, py - (pad + height - 1), 0);
          const inside = Math.min(px - pad, pad + width - 1 - px, py - pad, pad + height - 1 - py);
          bitmap.push(Math.max(0, Math.min(255, Math.round(192 + (dx || dy ? -Math.hypot(dx, dy) * 24 : Math.min(inside, 2) * 24)))));
        }
      }
      bytes(2, bitmap, glyph);
    }
    uint(3, width, glyph);
    uint(4, height, glyph);
    uint(5, zigzag(1), glyph);
    uint(6, zigzag(-10), glyph);
    uint(7, id === 32 ? 6 : 12, glyph);
    bytes(3, glyph, stack);
  }
  const out: number[] = [];
  bytes(1, stack, out);
  return Buffer.from(out);
}

function sprite(ratio: number) {
  const size = 15 * ratio;
  return Object.fromEntries(ICONS.map((name, i) => [name, { x: i * size, y: 0, width: size, height: size, pixelRatio: ratio }]));
}

const PALETTES = {
  liberty: { name: "Liberty", background: "#f8f4f0", water: "#9ecae1", park: "#d8e8c8", building: "#dfdbd7", primary: "#fcd6a4", minor: "#ffffff", text: "#333333" },
  bright: { name: "Bright", background: "#f8f4f0", water: "#a0c8f0", park: "#c8e6a0", building: "#e0d8cf", primary: "#ffc345", minor: "#ffffff", text: "#2e2e2e" },
  positron: { name: "Positron", background: "#f2f3f0", water: "#c2c8ca", park: "#e6e9e5", building: "#e4e4e4", primary: "#ffffff", minor: "#ffffff", text: "#6b6b6b" },
} as const;

function style(name: keyof typeof PALETTES, origin: string) {
  const c = PALETTES[name];
  const label = (id: string, layer: string, font: string, size: number,
    { layout = {}, ...rest }: { readonly minzoom?: number; readonly filter?: unknown; readonly layout?: Readonly<Record<string, unknown>> } = {}) => ({
    id, type: "symbol", source: "openmaptiles", "source-layer": layer, ...rest,
    layout: { "text-field": ["coalesce", ["get", "name:latin"], ["get", "name"]], "text-font": [font], "text-size": size, ...layout },
    paint: { "text-color": c.text, "text-halo-color": "#ffffff", "text-halo-width": 1.2 },
  });
  return {
    version: 8, name: c.name, center: [...CENTER], zoom: 13,
    metadata: { "openmaptiles:version": "3.x", "vibestack:synthetic": true },
    sources: { openmaptiles: { type: "vector", url: `${origin}/planet` } },
    sprite: `${origin}/sprites/ofm`,
    glyphs: `${origin}/fonts/{fontstack}/{range}.pbf`,
    layers: [
      { id: "background", type: "background", paint: { "background-color": c.background } },
      { id: "park", type: "fill", source: "openmaptiles", "source-layer": "park", paint: { "fill-color": c.park } },
      { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water", paint: { "fill-color": c.water } },
      { id: "building", type: "fill", source: "openmaptiles", "source-layer": "building", minzoom: 13, paint: { "fill-color": c.building, "fill-outline-color": "#cfc8c1" } },
      { id: "highway-path", type: "line", source: "openmaptiles", "source-layer": "transportation", filter: ["==", ["get", "class"], "path"], paint: { "line-color": "#cba", "line-dasharray": [1.5, 0.75], "line-width": 1 } },
      { id: "highway-minor", type: "line", source: "openmaptiles", "source-layer": "transportation", filter: ["==", ["get", "class"], "minor"], paint: { "line-color": c.minor, "line-width": ["interpolate", ["linear"], ["zoom"], 12, 0.5, 14, 4] } },
      { id: "highway-secondary", type: "line", source: "openmaptiles", "source-layer": "transportation", filter: ["==", ["get", "class"], "secondary"], paint: { "line-color": c.primary, "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1, 14, 6] } },
      { id: "highway-primary", type: "line", source: "openmaptiles", "source-layer": "transportation", filter: ["==", ["get", "class"], "primary"], paint: { "line-color": c.primary, "line-width": ["interpolate", ["linear"], ["zoom"], 7, 1, 14, 8] } },
      label("highway-name", "transportation", "Noto Sans Regular", 11, { minzoom: 13, layout: { "symbol-placement": "line" } }),
      label("water-name", "water_name", "Noto Sans Italic", 13),
      label("poi", "poi", "Noto Sans Regular", 11, { layout: { "icon-image": ["concat", ["get", "class"], "_11"], "text-offset": [0, 1.2], "text-anchor": "top" } }),
      label("place-suburb", "place", "Noto Sans Regular", 12, { filter: ["==", ["get", "class"], "suburb"] }),
      label("place-city", "place", "Noto Sans Bold", 16, { filter: ["==", ["get", "class"], "city"] }),
    ],
  };
}

const tileJson = (origin: string) => ({
  tilejson: "3.0.0", name: "OpenMapTiles (synthetic)", description: "Synthetic OpenMapTiles-schema vector tiles for local tests",
  attribution: "Synthetic emulator data; OpenMapTiles schema", scheme: "xyz", format: "pbf",
  tiles: [`${origin}/tiles/{z}/{x}/{y}.pbf`], minzoom: 0, maxzoom: MAXZOOM, bounds: [-180, -85.0511, 180, 85.0511], center: [...CENTER, 13],
  vector_layers: Object.entries(LAYERS).map(([id, fields]) => ({ id, fields, minzoom: Math.min(...FEATURES.filter((f) => f.layer === id).map((f) => f.minzoom)), maxzoom: MAXZOOM })),
});

function serve(req: ParsedRequest, res: ServerResponse, state: VectorTileState) {
  const origin = `http://${req.headers.host ?? ""}`;
  const shared = { "cross-origin-resource-policy": "cross-origin", "cache-control": "no-cache" };
  const missing = () => sendJson(res, 404, { error: "Not Found" }, shared);
  const styleMatch = /^\/styles\/([a-z]+)(?:\/style\.json)?$/.exec(req.pathname);
  if (styleMatch) {
    const name = styleMatch[1] ?? "";
    if (!Object.hasOwn(PALETTES, name)) return missing();
    state.styles += 1;
    return sendJson(res, 200, style(name as keyof typeof PALETTES, origin), shared);
  }
  if (req.pathname === "/planet") {
    state.tilejson += 1;
    return sendJson(res, 200, tileJson(origin), shared);
  }
  const tile = /^\/tiles\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(req.pathname);
  if (tile) {
    const [z, x, y] = tile.slice(1).map(Number) as [number, number, number];
    if (z > MAXZOOM || x >= 2 ** z || y >= 2 ** z) return missing();
    state.tiles += 1;
    return sendBytes(res, 200, vectorTile(z, x, y), "application/x-protobuf", shared);
  }
  const font = /^\/fonts\/([^/]+)\/(\d+)-(\d+)\.pbf$/.exec(req.pathname);
  if (font) {
    const stack = decodeURIComponent(font[1] ?? "");
    const [start, end] = [Number(font[2]), Number(font[3])];
    if (!stack.split(",").some((f) => FONTS.includes(f.trim())) || start % 256 !== 0 || end !== start + 255 || end > 65535) return missing();
    state.glyphs += 1;
    return sendBytes(res, 200, glyphRange(stack, start), "application/x-protobuf", shared);
  }
  const icons = /^\/sprites\/ofm(@2x)?\.(json|png)$/.exec(req.pathname);
  if (icons) {
    const ratio = icons[1] ? 2 : 1;
    state.sprites += 1;
    if (icons[2] === "json") return sendJson(res, 200, sprite(ratio), shared);
    return sendBytes(res, 200, createPngFixture({ width: 15 * ratio * ICONS.length, height: 15 * ratio, rgba: [214, 69, 65, 255], grid: true }), "image/png", shared);
  }
  return missing();
}

export async function createVectorTileEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator<VectorTileState>> {
  return createFixtureServer<VectorTileState>({
    options,
    createInitial: () => ({ styles: 0, tilejson: 0, tiles: 0, glyphs: 0, sprites: 0 }),
    onRequest: (req, res, ctx) => {
      if (!isLoopbackHost(req, res)) return sendJson(res, 403, { error: "Requests must use a loopback Host." });
      if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "Method Not Allowed" }, { allow: "GET, HEAD" });
      serve(req, res, ctx.getState());
    },
  });
}
