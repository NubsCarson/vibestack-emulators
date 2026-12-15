import { readFileSync } from "node:fs"

const read = path => readFileSync(new URL(path, import.meta.url))
const template = read("portal.html").toString("utf8")
const assets = new Map([
  ["/portal/portal.css", { body: read("portal.css"), type: "text/css" }],
  ["/portal/Wikipedia-logo-v2.png", { body: read("assets/Wikipedia-logo-v2.png"), type: "image/png" }],
  ["/portal/Wikipedia-logo-v2@2x.png", { body: read("assets/Wikipedia-logo-v2-2x.png"), type: "image/png" }],
  ["/portal/sprite-e49fbf32.svg", { body: read("assets/sprite-e49fbf32.svg"), type: "image/svg+xml" }],
  ["/portal/wikipedia-wordmark-en-25.svg", { body: read("assets/wikipedia-wordmark-en-25.svg"), type: "image/svg+xml" }],
  ["/portal/wikipedia-tagline-en-25.svg", { body: read("assets/wikipedia-tagline-en-25.svg"), type: "image/svg+xml" }],
  ["/portal/enwiki-25.svg", { body: read("assets/enwiki-25.svg"), type: "image/svg+xml" }],
  ["/portal/Solar_System_True_Color_EN.png", { body: read("assets/Solar_System_True_Color_EN.png"), type: "image/png" }],
  ["/portal/Solar_System_True_Color_EN-960.png", { body: read("assets/Solar_System_True_Color_EN-960.png"), type: "image/png" }],
  ["/portal/Plane_of_Ecliptic.jpg", { body: read("assets/Plane_of_Ecliptic.jpg"), type: "image/jpeg" }],
  ["/portal/Inner_solar_system_objects_top_view_for_wiki.png", { body: read("assets/Inner_solar_system_objects_top_view_for_wiki.png"), type: "image/png" }],
  ["/portal/Interstellar_medium_annotated.jpg", { body: read("assets/Interstellar_medium_annotated.jpg"), type: "image/jpeg" }],
  ["/portal/NOTICE", { body: read("NOTICE"), type: "text/plain" }],
  ["/portal/LICENSE", { body: read("LICENSE"), type: "text/plain" }]
])

export const portalAsset = pathname => assets.get(pathname)

// spec/index.md, "Story: Find and select"
export function renderPortal({ actionUrl, version, buttonHtml }) {
  if (!/^\/sites\/wikipedia\/\?run=[a-zA-Z0-9_-]{1,64}$/.test(actionUrl) || !/^[a-zA-Z0-9_-]{1,128}$/.test(version)) {
    throw new Error("Expected a local Wikipedia run and workspace version")
  }
  const attributes = buttonHtml.match(/\bdata-(?:story|quint|action)=(?:'[^'<>]+'|"[^"<>]+")/g)
  if (attributes?.length !== 3 || !attributes.includes('data-quint="search"') || !attributes.includes('data-action="search"')
    || !attributes.some(attr => attr.startsWith("data-story="))) throw new Error("Missing search binding")
  return template.replace("{actionUrl}", actionUrl).replace("{version}", version)
    .replace("{mainPage}", actionUrl.replace("/?","/wiki/Main_Page?"))
    .replace("{binding}", () => attributes.join(" "))
}
