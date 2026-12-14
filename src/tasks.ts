import type { Site } from "./catalog.ts"
import type { Session } from "../gen/index.ts"
import { receipts, quote, latest } from "./workspace.ts"
import { listing } from "./classifieds.ts"

// spec/index.md, "Story: Find and select"
// spec/index.md, "Story: Exchange messages"
// spec/index.md, "Story: Participate on a site"
// spec/index.md, "Story: Review and confirm"
type Mission = { task: string, done: (s: Session) => boolean, confirm?: boolean }
const actual = (kind: string, target: string, text?: string) => (s: Session) =>
  s.history.some(e => e.kind === kind && e.target === target && (text === undefined || e.text === text))
const booked = (target: string, amount: number) => (s: Session) =>
  receipts(s).some((e,i) => !latest(s,String(i + 1),"cancelBooking") && e.target === target && quote(e).total === amount)
const missions: Record<string,Mission> = {
  craigslist: { task:"Publish a listing titled Community garden.", done:s => s.history.some(e => e.kind === "post" && listing(e).title === "Community garden"), confirm:true },
  linkedin: { task:"Send a connection request to Maya Chen.", done:actual("friend","Maya Chen"), confirm:true },
  x: { task:"Comment “Wonderful!” on Lantern is live.", done:actual("comment","launch","Wonderful!"), confirm:true },
  tiktok: { task:"Play Night sky in 15 seconds, then pause it.", done:s => {
    const media = s.history.filter(e => e.kind === "play" || e.kind === "pause")
    return media.some((e,i) => e.kind === "pause" && e.target === "sky" && media[i-1]?.kind === "play" && media[i-1]?.target === "sky")
  }},
  instagram: { task:"Comment “Wonderful!” on Sunrise over the bay.", done:actual("comment","sunrise","Wonderful!"), confirm:true },
  facebook: { task:"Send Maya Chen a friend request.", done:actual("friend","Maya Chen"), confirm:true },
  chase: { task:"Schedule the $64.20 payment to Lantern Electric.", done:booked("power",6420), confirm:true },
  youtube: { task:"Comment “Wonderful!” on Tour of the Solar System.", done:actual("comment","solar","Wonderful!"), confirm:true },
  spotify: { task:"Add Moonlit Avenue to a playlist named Late night.", done:actual("playlist","moon","Late night") },
  instacart: { task:"Place a local order for one pound of Honeycrisp apples with no other items.", done:s =>
    receipts(s).some(e => quote(e).total === 329 && quote(e).description.startsWith("Honeycrisp apples · ")), confirm:true },
  uber: { task:"Request an UberX from Home to Penn Station.", done:s =>
    receipts(s).some((e,i) => !latest(s,String(i + 1),"cancelBooking") && e.target === "station" && quote(e).title === "UberX ride" && quote(e).description === "Home → Penn Station"), confirm:true },
  taskrabbit: { task:"Confirm one hour of furniture assembly with Maya Chen.", done:booked("desk",4200), confirm:true },
  wikipedia: { task:"Edit the Solar System article to say “An edited planetary system.”", done:actual("editArticle","solar","An edited planetary system."), confirm:true },
  google: { task:"Open the Lantern Observatory visitor information result.", done:s => s.view === "item" && s.selected === "lantern" },
  cloudflare: { task:"Add an A record named docs in lantern.test pointing at 192.0.2.42.", done:s =>
    s.history.some((e,i) => e.kind === "addRecord" && e.target === "lantern" && e.text === "docs" && e.detail === "192.0.2.42" && !latest(s,"dns-" + i,"deleteRecord")), confirm:true },
  gmail: { task:"Reply to Observatory open night with “Friday works for me.”", done:actual("reply","m1","Friday works for me."), confirm:true },
  gcal: { task:"RSVP Yes to the Planning meeting.", done:s => latest(s,"planning","respond")?.text === "Yes", confirm:true }
}

export function taskFor(site: Site, run: string, state: Session) {
  const mission: Mission = site.readOnly
    ? { task:"Use search for read-only research.", done:s => !!s.query }
    : missions[site.id]
  return {
    id:site.id, title:site.title, startPath:site.path + "?run=" + run,
    instruction:mission.task, requiresConfirmation:mission.confirm ?? false,
    completed:state.phase === "Active" && mission.done(state)
  }
}
