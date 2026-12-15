type Field = { no:number, value:number | Uint8Array }

export function fields(bytes: Uint8Array) {
  const out: Field[] = []
  let pos = 0
  const varint = () => {
    let [result,scale,byte] = [0,1,128]
    while (byte >= 128) {
      byte = bytes[pos++] ?? 0
      result += (byte & 127) * scale
      scale *= 128
    }
    return result
  }
  while (pos < bytes.length) {
    const tag = varint()
    if ((tag & 7) === 0) out.push({ no:Math.floor(tag / 8), value:varint() })
    else if ((tag & 7) === 2) {
      const length = varint()
      out.push({ no:Math.floor(tag / 8), value:bytes.subarray(pos,pos + length) })
      pos += length
    } else throw new Error("Unexpected wire type " + String(tag & 7))
  }
  return out
}
export const nested = (bytes: Uint8Array, no: number) => fields(bytes).filter(f => f.no === no).map(f => f.value as Uint8Array)
export const scalar = (bytes: Uint8Array, no: number) => fields(bytes).find(f => f.no === no)?.value
export const string = (bytes: Uint8Array, no: number) => Buffer.from(scalar(bytes,no) as Uint8Array).toString("utf8")
