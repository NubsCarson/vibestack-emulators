import { createHmac } from "node:crypto"

export async function postSignedWebhook(url: string, body: string, secret: string, timeoutMs: number): Promise<number> {
  try {
    const response = await fetch(url, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(timeoutMs), headers: {
      "content-type": "application/json", "x-environment": "sandbox", "x-uber-signature": createHmac("sha256", secret).update(body).digest("hex") } });
    const status = response.status;
    await response.body?.cancel();
    return status;
  } catch {
    return 0;
  }
}
