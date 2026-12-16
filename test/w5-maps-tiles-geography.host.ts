import { fields, nested, scalar, string } from "./health-rides-maps.host.ts"

export type Pixel = readonly [number, number]
export type TileFeature = { layer: string, type: number, props: Record<string, string | number>, parts: Pixel[][] }

const EXTENT = 4096
const unzig = (n: number) => (n % 2 === 0 ? n / 2 : -(n + 1) / 2)

function varints(bytes: Uint8Array) {
  const values: number[] = []
  let [value, scale] = [0, 1]
  for (const byte of bytes) {
    value += (byte & 127) * scale
    scale *= 128
    if (byte < 128) {
      values.push(value)
      ;[value, scale] = [0, 1]
    }
  }
  return values
}

/** @throws {never} */
export function pixel(lon: number, lat: number, z: number): Pixel {
  const sin = Math.sin(lat * Math.PI / 180)
  return [(lon + 180) / 360 * 2 ** z * EXTENT, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 2 ** z * EXTENT]
}

/** @throws {never} */
export const tileOf = (lon: number, lat: number, z: number): Pixel => pixel(lon, lat, z).map(v => Math.floor(v / EXTENT)) as unknown as Pixel

export function decodeTile(bytes: Uint8Array, x: number, y: number): TileFeature[] {
  return nested(bytes, 3).flatMap(layer => {
    const name = string(layer, 1)
    const keys = nested(layer, 3).map(k => Buffer.from(k).toString("utf8"))
    const values = nested(layer, 4).map(v => {
      const [field] = fields(v)
      return field?.no === 1 ? Buffer.from(field.value as Uint8Array).toString("utf8") : unzig(Number(field?.value ?? 0))
    })
    return nested(layer, 2).map(feature => {
      const tags = varints(scalar(feature, 2) as Uint8Array)
      const props: Record<string, string | number> = {}
      for (let i = 0; i + 1 < tags.length; i += 2) props[keys[tags[i] ?? 0] ?? ""] = values[tags[i + 1] ?? 0] ?? ""
      const commands = varints(scalar(feature, 4) as Uint8Array)
      const parts: Pixel[][] = []
      let [cx, cy, at] = [0, 0, 0]
      while (at < commands.length) {
        const command = commands[at++] ?? 0
        const [id, count] = [command & 7, command >> 3]
        if (id === 7) continue
        if (id === 1 && count === 1) parts.push([])
        for (let i = 0; i < count; i++) {
          cx += unzig(commands[at++] ?? 0)
          cy += unzig(commands[at++] ?? 0)
          if (id === 1 && count > 1) parts.push([])
          parts.at(-1)?.push([x * EXTENT + cx, y * EXTENT + cy])
        }
      }
      return { layer: name, type: scalar(feature, 3) as number, props, parts }
    })
  })
}

/** @throws {never} */
export function distanceToLine(point: Pixel, line: readonly Pixel[]) {
  return Math.min(...line.slice(1).map((b, i) => {
    const a = line[i] ?? b
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
    const length = dx * dx + dy * dy
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length))
    return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dy))
  }))
}
