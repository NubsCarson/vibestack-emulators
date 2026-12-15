import { randomBytes } from "node:crypto";

export const randomBase64url = (size: number) => randomBytes(size).toString("base64url");
export const textBytes = (text: string) => Buffer.from(text);

export async function multipartFields(bytes: Uint8Array, type: string): Promise<Record<string, string>> {
  const form = await new Response(new Uint8Array(bytes), { headers: { "content-type": type } }).formData().catch(() => new FormData());
  return Object.fromEntries([...form].filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}
