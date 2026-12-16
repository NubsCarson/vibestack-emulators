import { createHash } from "node:crypto"
import { InputMedia, Long, Photo, Voice, type Message, type tl } from "@mtcute/core"
import type { TelegramClient } from "@mtcute/web"

type Updates = tl.TypeUpdates

/** @throws {never} */
export const md5 = (bytes: Uint8Array) => createHash("md5").update(bytes).digest("hex")
/** @throws {never} */
export const bytesOf = (size: number, seed: number) => Buffer.from(Array.from({ length: size }, (_, i) => (i * 31 + seed) & 255))
/** @throws {never} */
export const concatBytes = (parts: readonly Uint8Array[]) => Buffer.concat(parts)
/** @throws {never} */
export const fileId = (n: number) => Long.fromNumber(n)

export const savePart = (client: TelegramClient, id: number, part: number, bytes: Uint8Array) => client.call({ _: "upload.saveFilePart", fileId: fileId(id), filePart: part, bytes })
export const saveBigPart = (client: TelegramClient, id: number, part: number, total: number, bytes: Uint8Array) =>
  client.call({ _: "upload.saveBigFilePart", fileId: fileId(id), filePart: part, fileTotalParts: total, bytes })

export async function saveParts(client: TelegramClient, id: number, parts: readonly Uint8Array[]) {
  for (const [part, bytes] of parts.entries()) await savePart(client, id, part, bytes)
}

/** @throws {never} */
export const inputFile = (id: number, parts: number, name: string, md5Checksum = ""): tl.RawInputFile => ({ _: "inputFile", id: fileId(id), parts, name, md5Checksum })
/** @throws {never} */
export const inputFileBig = (id: number, parts: number, name: string): tl.RawInputFileBig => ({ _: "inputFileBig", id: fileId(id), parts, name })

export const sendDocument = (client: TelegramClient, peer: tl.TypeInputPeer, file: tl.TypeInputFile, mimeType: string, attributes: tl.TypeDocumentAttribute[], randomId: number, message = "") =>
  client.call({ _: "messages.sendMedia", peer, media: { _: "inputMediaUploadedDocument", file, mimeType, attributes }, message, randomId: Long.fromNumber(randomId) })

export const sendPhoto = (client: TelegramClient, peer: tl.TypeInputPeer, file: tl.TypeInputFile, randomId: number, message = "") =>
  client.call({ _: "messages.sendMedia", peer, media: { _: "inputMediaUploadedPhoto", file }, message, randomId: Long.fromNumber(randomId) })

/** @throws {never} */
export function messagesOf(updates: Updates) {
  const list = updates._ === "updates" ? updates.updates : []
  return list.flatMap((u) => (u._ === "updateNewMessage" || u._ === "updateNewChannelMessage" ? [u.message] : []))
}

/** @throws {never} */
export const kindsOf = (updates: Updates) => (updates._ === "updates" ? updates.updates.map((u) => u._) : [updates._])

export function mediaOf(updates: Updates) {
  const message = messagesOf(updates)[0]
  if (message?._ !== "message" || !message.media) throw new Error("expected a message with media")
  return message.media
}

export async function documentBytes(client: TelegramClient, media: tl.TypeMessageMedia) {
  if (media._ !== "messageMediaDocument" || media.document?._ !== "document") throw new Error("expected a document")
  const d = media.document
  const result = await client.call({ _: "upload.getFile", location: { _: "inputDocumentFileLocation", id: d.id, accessHash: d.accessHash, fileReference: d.fileReference, thumbSize: "" }, offset: 0, limit: 1048576 })
  if (result._ !== "upload.file") throw new Error("expected upload.file")
  return { bytes: Buffer.from(result.bytes), type: result.type._, document: d }
}

export async function sendPhotoMedia(client: TelegramClient, peer: string, file: Uint8Array) {
  return client.sendMedia(peer, InputMedia.photo(file, { fileName: "cover.png" }))
}

export async function sendVoiceMedia(client: TelegramClient, peer: string, file: Uint8Array) {
  return client.sendMedia(peer, InputMedia.voice(file, { fileMime: "audio/ogg", duration: 3, waveform: [1, 2, 3, 4, 5] }))
}

export function photoOf(message: Message | undefined) {
  if (!(message?.media instanceof Photo)) throw new Error("expected a photo")
  return message.media
}

export function voiceOf(message: Message | undefined) {
  if (!(message?.media instanceof Voice)) throw new Error("expected a voice note")
  return message.media
}

export const downloadOf = async (client: TelegramClient, media: Photo | Voice) => Buffer.from(await client.downloadAsBuffer(media))

export async function profilePhotos(client: TelegramClient, user: tl.TypeInputUser, limit = 100, maxId = 0) {
  const result = await client.call({ _: "photos.getUserPhotos", userId: user, offset: 0, maxId: Long.fromNumber(maxId), limit })
  return { kind: result._, count: result._ === "photos.photosSlice" ? result.count : result.photos.length, photos: result.photos }
}

export function inputPhotoOf(photo: tl.TypePhoto | undefined): tl.RawInputPhoto {
  if (photo?._ !== "photo") throw new Error("expected a photo")
  return { _: "inputPhoto", id: photo.id, accessHash: photo.accessHash, fileReference: photo.fileReference }
}

export async function uploaded(client: TelegramClient, file: Uint8Array, fileName: string) {
  return (await client.uploadFile({ file, fileName })).inputFile
}

export async function inputUserOf(client: TelegramClient, username: string): Promise<tl.RawInputUser> {
  const peer = await client.resolvePeer(username)
  if (peer._ !== "inputPeerUser") throw new Error("expected a user")
  return { _: "inputUser", userId: peer.userId, accessHash: peer.accessHash }
}

export async function userPeerOf(client: TelegramClient, username: string): Promise<tl.RawInputPeerUser> {
  const peer = await client.resolvePeer(username)
  if (peer._ !== "inputPeerUser") throw new Error("expected a user")
  return peer
}

export async function lastMessages(client: TelegramClient, peer: tl.TypeInputPeer, limit = 5) {
  const result = await client.call({ _: "messages.getHistory", peer, offsetId: 0, offsetDate: 0, addOffset: 0, limit, maxId: 0, minId: 0, hash: Long.ZERO })
  if (result._ === "messages.messagesNotModified") throw new Error("expected messages")
  return result.messages
}

/** @throws {never} */
export function summary(message: tl.TypeMessage | undefined) {
  if (message?._ === "messageService") return { service: message.action._, replyTo: message.replyTo?._ === "messageReplyHeader" ? message.replyTo.replyToMsgId : undefined }
  if (message?._ !== "message") return { empty: true }
  return { text: message.message, pinned: message.pinned ?? false, fwdFrom: message.fwdFrom ? { from: message.fwdFrom.fromId, channelPost: message.fwdFrom.channelPost, savedFrom: message.fwdFrom.savedFromPeer, savedId: message.fwdFrom.savedFromMsgId } : undefined, media: message.media?._ }
}

export const forward = (client: TelegramClient, fromPeer: tl.TypeInputPeer, toPeer: tl.TypeInputPeer, id: number[], randomId: number[], extra: { dropAuthor?: boolean, dropMediaCaptions?: boolean } = {}) =>
  client.call({ _: "messages.forwardMessages", fromPeer, toPeer, id, randomId: randomId.map((n) => Long.fromNumber(n)), ...extra })

export const pin = (client: TelegramClient, peer: tl.TypeInputPeer, id: number, extra: { unpin?: boolean, silent?: boolean, pmOneside?: boolean } = {}) =>
  client.call({ _: "messages.updatePinnedMessage", peer, id, ...extra })

/** @throws {never} */
export function pinsOf(updates: Updates) {
  const list = updates._ === "updates" ? updates.updates : []
  return list.flatMap((u) => (u._ === "updatePinnedMessages" || u._ === "updatePinnedChannelMessages" ? [{ kind: u._, pinned: u.pinned ?? false, messages: u.messages }] : []))
}

/** @throws {never} */
export function fragmentOf(url: string) {
  const fragment = new URLSearchParams(new URL(url).hash.slice(1))
  const data = new URLSearchParams(fragment.get("tgWebAppData") ?? "")
  const check = [...data].filter(([k]) => k !== "hash").sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n")
  return { data, check, platform: fragment.get("tgWebAppPlatform") }
}

/** @throws {never} */
export const idOf = (messages: readonly tl.TypeMessage[], text: string) => messages.find((m) => m._ === "message" && m.message === text)?.id ?? 0

export async function avatarOf(client: TelegramClient, username: string) {
  const [user] = await client.getUsers(username)
  if (!user?.photo) throw new Error("expected a profile photo")
  return Buffer.from(await client.downloadAsBuffer(user.photo.big))
}

export async function fullChat(client: TelegramClient, chatId: number) {
  const result = await client.call({ _: "messages.getFullChat", chatId })
  if (result.fullChat._ !== "chatFull") throw new Error("expected chatFull")
  const participants = result.fullChat.participants
  return { pinned: result.fullChat.pinnedMsgId, participants: participants._ === "chatParticipants" ? participants.participants.map((p) => p._ + ":" + String(p.userId)) : [], users: result.users.length }
}
