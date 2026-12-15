/** @throws {never} */
export const now = () => performance.now()
/** @throws {never} */
export function lenient(text: string): ReturnType<typeof JSON.parse> {
  try { return text ? JSON.parse(text) : {} } catch { return { text } }
}
