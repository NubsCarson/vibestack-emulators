import { once } from "node:events"
import { Client, DiscordAPIError, Events, GatewayIntentBits, type Role } from "discord.js"

export async function startBot(origin: string, token: string) {
  const client = new Client({ intents: [GatewayIntentBits.Guilds], rest: { api: origin + "/api" } })
  const ready = once(client, Events.ClientReady)
  await client.login(token)
  await ready
  return client
}

export function guildOf(client: Client, id: string) {
  const guild = client.guilds.cache.get(id)
  if (!guild) throw new Error("the bot did not receive guild " + id)
  return guild
}

/** @throws {never} */
export function bits(text: unknown) {
  try {
    return BigInt(String(text))
  } catch {
    return -1n
  }
}

export async function dispatchedBy<T>(client: Client, t: string, run: () => Promise<T>) {
  const seen = nextDispatch(client, t)
  const result = await run()
  return { result, dispatched: await seen }
}

function nextDispatch(client: Client, t: string) {
  return new Promise<Record<string, unknown>>((resolve) => {
    const listen = (packet: { t?: string | null, d?: unknown }) => {
      if (packet.t !== t) return
      client.off(Events.Raw, listen)
      resolve(packet.d as Record<string, unknown>)
    }
    client.on(Events.Raw, listen)
  })
}

/** @throws {never} */
export const roleView = (role: Role) => ({ id: role.id, name: role.name, color: role.color, colors: { ...role.colors } })

export async function rejection(run: () => Promise<unknown>) {
  try {
    await run()
  } catch (error) {
    if (error instanceof DiscordAPIError) return { status: error.status, code: error.code, errors: (error.rawError as { errors?: unknown }).errors }
    throw error
  }
  throw new Error("expected the Discord API to refuse the request")
}
