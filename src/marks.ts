import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { icon } from "./ui.ts"

const types = {png:"image/png",svg:"image/svg+xml",webp:"image/webp",ico:"image/x-icon",jpg:"image/jpeg"}
type Mark = {id:string,format:keyof typeof types,sha256:string}
const index = readFileSync(new URL("../emulators/marks/index.json",import.meta.url))
const publicFiles = new Map([["/marks/index.json",{type:"application/json",body:index}]])
const paths = new Map<string,string>()
for (const item of JSON.parse(index.toString()) as Mark[]) {
  if (!/^[a-z]+$/.test(item.id) || paths.has(item.id) || !Object.hasOwn(types,item.format)) throw new Error("Invalid public mark.")
  const path = "/marks/" + item.id + "." + item.format
  const body = readFileSync(new URL("../emulators" + path,import.meta.url))
  if (createHash("sha256").update(body).digest("hex") !== item.sha256) throw new Error("Unexpected asset for " + item.id)
  paths.set(item.id,path)
  publicFiles.set(path,{type:types[item.format],body})
}

export const publicMark = (path:string) => publicFiles.get(path)

// spec/index.md, "Story: Find and select"
type Graphic = "Instagram" | "Verified" | "Options" | "Threads" | "Link icon" | "Posts" | "Reels" | "Tagged" | "Carousel" | "Clip"
const artwork = readFileSync(new URL("../emulators/marks/instagram-profile.json",import.meta.url))
if (createHash("sha256").update(artwork).digest("hex") !== "cbe411c3e7ce0bf71092bf02cf8674b64705414d10ad1109c3476ad5ddd4c5e6")
  throw new Error("Unexpected Instagram profile artwork.")
export const instagram = (JSON.parse(artwork.toString()) as { icons: Record<Graphic,string> }).icons

// spec/index.md, "Story: Enter a simulation"
export function directoryMark(id:string) {
  const src = paths.get(id)
  return src ? `<img class="brand" alt="" width="32" height="32" src="${src}">` : `<span aria-hidden="true" class="brand clip-symbol">${icon("music")}</span>`
}

// spec/index.md, "Story: Find and select"
export function workspaceMark(id: "gmail" | "gcal") {
  const svg = publicMark("/marks/" + id + ".svg")
  if (svg?.type !== "image/svg+xml") throw new Error("Missing workspace graphic")
  return `<img class="brand" alt="" width="32" height="32" src="data:image/svg+xml;base64,${svg.body.toString("base64")}">`
}
