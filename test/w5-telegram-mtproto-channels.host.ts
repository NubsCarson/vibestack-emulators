import { Long, type tl } from "@mtcute/core"
import type { TelegramClient } from "@mtcute/web"

type Filter = tl.TypeChannelParticipantsFilter

export function inputChannelOf(chat: tl.TypeChat | undefined): tl.RawInputChannel {
  if (chat?._ !== "channel" && chat?._ !== "channelForbidden") throw new Error("expected a channel")
  return { _: "inputChannel", channelId: chat.id, accessHash: chat.accessHash ?? Long.ZERO }
}

export const peerOf = (channel: tl.RawInputChannel): tl.RawInputPeerChannel => ({ _: "inputPeerChannel", channelId: channel.channelId, accessHash: channel.accessHash })

export async function resolveChannel(client: TelegramClient, username: string) {
  const resolved = await client.call({ _: "contacts.resolveUsername", username })
  return { resolved, chat: resolved.chats[0], channel: inputChannelOf(resolved.chats[0]) }
}

export async function history(client: TelegramClient, channel: tl.RawInputChannel) {
  const result = await client.call({ _: "messages.getHistory", peer: peerOf(channel), offsetId: 0, offsetDate: 0, addOffset: 0, limit: 20, maxId: 0, minId: 0, hash: Long.ZERO })
  if (result._ !== "messages.channelMessages") throw new Error("expected messages.channelMessages")
  return result
}

/** @throws {never} */
export const withAccessHash = (channel: tl.RawInputChannel, hash: number): tl.RawInputChannel => ({ ...channel, accessHash: Long.fromNumber(hash) })

/** @throws {never} */
export function textsOf(result: tl.messages.TypeMessages | tl.updates.TypeChannelDifference) {
  const list = "messages" in result ? result.messages : "newMessages" in result ? result.newMessages : []
  return list.map((m) => (m._ === "message" ? m.message : m._))
}

export async function fullChannel(client: TelegramClient, channel: tl.RawInputChannel) {
  const full = await client.call({ _: "channels.getFullChannel", channel })
  if (full.fullChat._ !== "channelFull") throw new Error("expected channelFull")
  return { full: full.fullChat, chats: full.chats }
}

export const participants = (client: TelegramClient, channel: tl.RawInputChannel, filter: Filter) =>
  client.call({ _: "channels.getParticipants", channel, filter, offset: 0, limit: 50, hash: Long.ZERO }).then((result) => {
    if (result._ !== "channels.channelParticipants") throw new Error("expected participants")
    return { count: result.count, kinds: result.participants.map((p) => p._ + ":" + ("userId" in p ? String(p.userId) : "")) }
  })

export const difference = (client: TelegramClient, channel: tl.RawInputChannel, pts: number, limit = 100) =>
  client.call({ _: "updates.getChannelDifference", channel, filter: { _: "channelMessagesFilterEmpty" }, pts, limit })

export const send = (client: TelegramClient, channel: tl.RawInputChannel, message: string, randomId: number) =>
  client.call({ _: "messages.sendMessage", peer: peerOf(channel), message, randomId: Long.fromNumber(randomId) })

export async function dialogs(client: TelegramClient) {
  const result = await client.call({ _: "messages.getDialogs", offsetDate: 0, offsetId: 0, offsetPeer: { _: "inputPeerEmpty" }, limit: 50, hash: Long.ZERO })
  if (result._ === "messages.dialogsNotModified") throw new Error("expected dialogs")
  const titles = new Map(result.chats.map((c) => [c.id, c._ + ":" + ("title" in c ? c.title : "")]))
  return result.dialogs.map((d) => (d._ !== "dialog" ? { chat: d._ } : d.peer._ === "peerChannel" ? { chat: titles.get(d.peer.channelId), pts: d.pts, unread: d.unreadCount } : { chat: d.peer._ }))
}

export function forbiddenOf(result: Awaited<ReturnType<TelegramClient["call"]>>) {
  const chats = (result as { chats?: tl.TypeChat[] }).chats ?? []
  return inputChannelOf(chats.find((c) => c._ === "channelForbidden"))
}

/** @throws {never} */
export function topIn(result: Awaited<ReturnType<TelegramClient["call"]>>, channelId: number) {
  const messages = (result as { messages?: tl.TypeMessage[] }).messages ?? []
  return messages.find((m) => m.peerId?._ === "peerChannel" && m.peerId.channelId === channelId)
}

/** @throws {never} */
export function channelUpdatesOf(result: tl.TypeUpdates) {
  return (result._ === "updates" ? result.updates : []).map((u) => (u._ === "updateNewChannelMessage" ? u._ + ":" + String(u.pts) + ":" + String(u.ptsCount) : u._))
}
