// spec/index.md, "Story: Participate on a site"
import { isListing, listingCategories, listingCities } from "../gen/index.ts"
import type { Entry } from "../gen/index.store.ts"
import { readFileSync } from "node:fs"
import { esc, field, icon, tip } from "./ui.ts"

export type Section = { node:number, icon:string, title:string, heading:string, links:string[][] }
export type RegionGroup = { name:string, tag:"a" | "button", items:string[] } | { name:string, tag:"div", items:RegionGroup[] }
type Directory = { source:string, areas:string[], nearby:string[], sections:Section[][], regions:RegionGroup[], guides:string[][], footer:string[] }
export const directory: Directory = JSON.parse(readFileSync(new URL("../research/classified-directory.json",import.meta.url),"utf8"))
type PhoneDirectory = { source:string, sections:[string,[string,string][]][] }
export const phoneDirectory: PhoneDirectory = JSON.parse(readFileSync(new URL("../research/classified-mobile.json",import.meta.url),"utf8"))
export type City = { id: string, name: string, areas: string[], nearby: string[] }
export type Listing = { city: string, title: string, category: string, dollars: number }
const regions: Record<string, Omit<City,"id">> = {
  sfbay: { name:"SF bay area", areas:directory.areas, nearby:directory.nearby },
  seattle: { name:"seattle-tacoma", areas:["see","est","tac"], nearby:["bellingham","olympic pen","skagit","wenatchee","yakima"] },
  portland: { name:"portland", areas:["mlt","wsc","clk"], nearby:["bend","corvallis","eugene","salem","east oregon"] },
  austin: { name:"austin", areas:[], nearby:["college station","killeen","san antonio","san marcos","waco"] }
}
export const cities: City[] = listingCities.map(id => {
  const region = regions[id]
  if (!region) throw new Error("Missing city " + id)
  return { id, ...region }
})
export const city = (id: string) => cities.find(c => c.id === id)
export const cityPath = (base: string, id: string, posting = false) =>
  id === "sfbay" && !posting ? base : base + id + (posting ? "/post" : "/")

export function listingEntry(text: string, detail: string, city: string, category: string, compensation: string) {
  const dollars = /^\d{1,6}$/.test(compensation) ? Number(compensation) : -1
  if (!isListing(city, category, dollars)) return undefined
  return { refId:city, text, detail:[detail,category,String(dollars)].join(" · ") }
}

export function listing(entry: Entry): Listing {
  const parts = entry.detail.split(" · ")
  const dollars = Number(parts.pop())
  const category = parts.pop() ?? ""
  return { city:entry.target, title:parts.join(" · "), category, dollars:Number.isSafeInteger(dollars) ? dollars : 0 }
}

// spec/index.md, "Story: Find and select"
export function citySwitcher(base: string, current: City, run: string, areas = "") {
  const story = `data-story='spec/index.md, "Story: Find and select"'`
  const links = cities.map(c => `<a href="${esc(cityPath(base,c.id))}?run=${run}" ${story}${c.id === current.id ? ' aria-current="page"' : ""}>${esc(c.name)}</a>`)
  return `<button tabindex="0" class="bd-button cl-goto-location-picker link-like" type="button" popovertarget="cl-cities" ${story}><span aria-hidden="true" class="icon icom-"></span><span class="label">${esc(current.name)}</span></button>${areas}
    <nav id="cl-cities" class="cl-cities" popover aria-label="Cities">${links.join("")}</nav>`
}

export function postLink(base: string, current: City, run: string) {
  return `<a class="icon-btn" href="${esc(cityPath(base,current.id,true))}?run=${run}"${tip("post an ad")}>${icon("plus")}</a>`
}

// spec/index.md, "Story: Participate on a site"
export function postingFields() {
  const options = listingCategories.map(name => `<option>${esc(name)}</option>`).join("")
  return field("tag","category",`<select name="category" required>${options}</select>`)
    + field("compose","posting title",'<input name="detail" required maxlength="160" placeholder="posting title" autofocus>')
    + field("card","compensation",'<input name="compensation" required inputmode="numeric" pattern="[0-9]{1,6}" maxlength="6" placeholder="compensation">')
    + `<label><span class="sr-only">posting body</span><textarea name="text" required maxlength="1500" rows="5" placeholder="posting body"></textarea></label>`
}
