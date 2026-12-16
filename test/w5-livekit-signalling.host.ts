import { gzipSync } from "node:zlib"
import type { Page } from "puppeteer-core"
import { enc } from "./w4-realtime-voice-wave4.host.ts"

type Publication = { trackSid:string }
type Room = {
  state:string
  localParticipant:{ sid:string }
  connect:(url:string, token:string) => Promise<void>
  simulateScenario:(scenario:string) => Promise<void>
  on:(event:string, handler:(...args:unknown[]) => void) => void
}
type Client = { Room:new (options:{ singlePeerConnection:boolean }) => Room, RoomEvent:Record<string, string> }
type Received = { text:string, from:string | null, kind:number, topic:string | null }
type Lab = { LivekitClient:Client, rooms?:Record<string, Room>, inbox?:Record<string, Received[]>, log?:Record<string, string[]> }

/** @throws {never} */
export function wrapped(join:Uint8Array, gzip:boolean) {
  const bytes = gzip ? gzipSync(join) : join
  return Buffer.from(enc([1,gzip ? 1 : 0],[2,bytes])).toString("base64").replace(/\+/g,"-").replace(/\//g,"_")
}

export async function joinDual(url:string, tokens:Record<string, string>) {
  const lab = window as unknown as Lab
  const client = lab.LivekitClient
  lab.rooms = {}
  lab.inbox = {}
  lab.log = {}
  const joined: Record<string, { state:string, sid:string }> = {}
  for (const [identity,token] of Object.entries(tokens)) {
    const room = new client.Room({ singlePeerConnection:false })
    const inbox: Received[] = []
    const log: string[] = []
    lab.inbox[identity] = inbox
    lab.log[identity] = log
    room.on(client.RoomEvent.DataReceived ?? "dataReceived",(payload,participant,kind,topic) => inbox.push({
      text:new TextDecoder().decode(payload as Uint8Array), from:(participant as { identity?:string } | undefined)?.identity ?? null, kind:typeof kind === "number" ? kind : -1, topic:typeof topic === "string" ? topic : null }))
    room.on(client.RoomEvent.TrackSubscribed ?? "trackSubscribed",(track,publication,participant) =>
      log.push(`subscribed ${(participant as { identity:string }).identity} ${(publication as Publication).trackSid} ${(track as { kind:string }).kind}`))
    for (const event of ["SignalReconnecting","Reconnecting","Reconnected","Disconnected"]) room.on(client.RoomEvent[event] ?? event,() => log.push(event))
    await room.connect(url,token)
    lab.rooms[identity] = room
    joined[identity] = { state:room.state, sid:room.localParticipant.sid }
  }
  return joined
}

export async function resumeSignal(identity:string) {
  await (window as unknown as Lab).rooms?.[identity]?.simulateScenario("signal-reconnect")
}

export const logOf = (identity:string) => (window as unknown as Lab).log?.[identity] ?? []
export const logged = (identity:string, entry:string) => ((window as unknown as Lab).log?.[identity] ?? []).includes(entry)
export const stateOf = (identity:string) => (window as unknown as Lab).rooms?.[identity]?.state ?? ""

export async function waitForLog(page:Page, identity:string, entry:string) {
  await page.waitForFunction(logged,{ timeout:20000 },identity,entry)
  return page.evaluate(logOf,identity)
}
