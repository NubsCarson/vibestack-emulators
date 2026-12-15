/** @throws {never} */
export const partBytes = async (value: FormDataEntryValue): Promise<Uint8Array> => typeof value === "string" ? new Uint8Array(Buffer.from(value)) : new Uint8Array(await value.arrayBuffer())
/** @throws {never} */
export const base64Of = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64")
/** @throws {never} */
export const latin1Of = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1")
/** @throws {never} */
export const utf8Of = (bytes: Uint8Array) => Buffer.from(bytes).toString("utf8")

export async function moduleForm(modules: readonly { name: string; type: string; base64: string }[]) {
  const form = new FormData()
  for (const m of modules) form.append(m.name, new Blob([Buffer.from(m.base64, "base64")], { type: m.type }), m.name)
  const body = new Response(form)
  return { type: body.headers.get("content-type") ?? "multipart/form-data", bytes: new Uint8Array(await body.arrayBuffer()) }
}
