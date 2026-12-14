export function esc(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;")
}

const ring = (r: number) => `M${12 + r} 12a${r} ${r} 0 1 1-${2 * r} 0 ${r} ${r} 0 1 1 ${2 * r} 0Z`
const paths = {
  search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6",
  home:"M3 10 12 3l9 7v11h-6v-7H9v7H3Z",
  inbox:"M3 12 6 4h12l3 8v7H3Zm0 0h6l1 3h4l1-3h6",
  messages:"M3 5h18v14H3ZM3 6l9 7 9-7",
  chat:"M3 5h18v13H8l-5 4Z",
  compose:"M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1Zm10-10 4 4",
  send:"M3 11 21 3l-8 18-2-8Z",
  signIn:"M14 3h6v18h-6M3 12h12m-5-5 5 5-5 5",
  signOut:"M10 3H4v18h6M9 12h12m-5-5 5 5-5 5",
  reset:"M3 4v6h6M3 10a9 9 0 1 1 1 7",
  restore:"M3 12a9 9 0 1 0 2.6-6.4L3 8M3 3v5h5M12 7v5l3 2",
  target:ring(9) + ring(5) + ring(1),
  check:"M4 12.5 9 17.5 20 6.5",
  close:"M6 6l12 12M6 18 18 6",
  plus:"M12 4v16M4 12h16",
  arrow:"M4 12h16m-6-6 6 6-6 6",
  back:"M20 12H4m6-6-6 6 6 6",
  external:"M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  info:ring(9) + "M12 11v6M12 7.5v.01",
  alert:"M12 3 2 20h20ZM12 10v4M12 17v.01",
  code:"M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16",
  braces:"M8 3H7a2 2 0 0 0-2 2v4l-2 3 2 3v4a2 2 0 0 0 2 2h1M16 3h1a2 2 0 0 1 2 2v4l2 3-2 3v4a2 2 0 0 1-2 2h-1",
  book:"M12 6a2 2 0 0 0-2-2H3v15h7a2 2 0 0 1 2 2ZM12 6a2 2 0 0 1 2-2h7v15h-7a2 2 0 0 0-2 2Z",
  server:"M3 4h18v6H3ZM3 14h18v6H3ZM7 7v.01M7 17v.01",
  list:"M9 6h12M9 12h12M9 18h12M4 6v.01M4 12v.01M4 18v.01",
  lock:"M5 11h14v10H5ZM8 11V7a4 4 0 0 1 8 0v4",
  shield:"M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z",
  eye:"M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  user:"M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0",
  users:"M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 21a7 6 0 0 1 14 0M16 4a4 4 0 0 1 0 8m3 9a7 6 0 0 0-3-5",
  phone:"M7 2h10v20H7ZM11 18h2",
  play:"M7 4v16l13-8Z",
  pause:"M6 4h4v16H6ZM14 4h4v16h-4Z",
  next:"M4 4v16l12-8Zm13 0h3v16h-3Z",
  previous:"M20 4v16L8 12ZM4 4h3v16H4Z",
  volume:"M2 9h4l5-4v14l-5-4H2Zm14-1q4 4 0 8m3-11q7 7 0 14",
  muted:"M2 9h4l5-4v14l-5-4H2Zm14 0 6 6m0-6-6 6",
  cart:"M3 4h2l2.4 11h11l2-8H6.2M10 20a1 1 0 1 1-2 0 1 1 0 1 1 2 0Zm9 0a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z",
  tag:"M3 3h8l10 10-8 8L3 11ZM8 8v.01",
  briefcase:"M3 7h18v13H3ZM8 7V4h8v3M3 13h18",
  calendar:"M4 5h16v16H4ZM8 3v4m8-4v4M4 10h16",
  star:"m12 3 2.9 6 6.6.9-4.8 4.6 1.2 6.5-5.9-3.1L6.1 21l1.2-6.5-4.8-4.6L9.1 9Z",
  heart:"M12 21 4 13C-2 6 7 0 12 7c5-7 14-1 8 6Z",
  like:"M3 10h4v11H3ZM7 11l5-6 1-3q4 1 2 7h5a2 2 0 0 1 2 2l-2 8q0 2-3 2H7",
  bookmark:"M5 3h14v18l-7-5-7 5Z",
  comment:"M20 17V8a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v5a5 5 0 0 0 5 5h1l1 4 5-4h1a5 5 0 0 0 4-1Z",
  trash:"M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14",
  archive:"M3 4h18v4H3Zm1 4v12h16V8m-11 4h6",
  filter:"M3 5h18l-7 8v6l-4 2v-8Z",
  menu:"M3 6h18M3 12h18M3 18h18",
  more:"M4 12h.01 M12 12h.01 M20 12h.01",
  repost:"M3 9l4-4 4 4M7 5v11a3 3 0 0 0 3 3h4m7-4-4 4-4-4m4 4V8a3 3 0 0 0-3-3h-4",
  globe:ring(10) + "M2 12h20M12 2c3 3 4 6.5 4 10s-1 7-4 10c-3-3-4-6.5-4-10s1-7 4-10Z",
  map:"M9 4 3 6v14l6-2 6 2 6-2V4l-6 2ZM9 4v14m6-12v14",
  pin:"M12 22s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12Zm3-12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  clock:ring(9) + "M12 7v5l3 2",
  card:"M3 6h18v12H3ZM3 10h18M7 15h3",
  receipt:"M5 21V3h14v18l-3-2-4 2-4-2ZM9 8h6m-6 4h4",
  file:"M6 3h8l4 4v14H6ZM14 3v4h4M9 12h6M9 16h6",
  bolt:"M13 2 4 14h7l-1 8 9-12h-7Z",
  wifi:"M2 9q10-9 20 0M5.5 12.5q6.5-6 13 0M9 16q3-3 6 0M12 20v.01",
  drop:"M12 3Q4 13 5 16a7 7 0 0 0 14 0Q20 13 12 3Z",
  music:"M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm11-2a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  video:"M3 6h13v12H3ZM16 10l5-3v10l-5-3",
  image:"M3 4h18v16H3ZM3 16l5-5 5 5 3-3 5 5M17 8.5v.01",
  grid:"M4 4h7v7H4ZM13 4h7v7h-7ZM4 13h7v7H4ZM13 13h7v7h-7Z",
  upload:"M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4",
  fullscreen:"M3 9V4h5M16 4h5v5M21 15v5h-5M8 20H3v-5",
  explore:ring(10) + "M15.5 8.5l-2 5-5 2 2-5Z",
  queue:"M4 4h16M4 10h16M4 16h8m3-2 6 4-6 4Z",
  settings:ring(3) + "M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1",
  unread:"M21 11v8H3V5h10M3 6l9 7 3-2.3M22 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  link:"M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  help:ring(9) + "M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17v.01"
}
export type IconName = keyof typeof paths
const solid = new Set<IconName>(["play","pause","next","previous"])

export function icon(name: IconName, filled = solid.has(name)) {
  return `<svg class="icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="${filled ? 0 : 1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
}

export const tip = (label: string) => ` aria-label="${esc(label)}" title="${esc(label)}"`

export const glyph = (name: IconName, label: string, extra = "") =>
  `<span class="${[...new Set(["glyph",...extra.split(" ").filter(Boolean)])].join(" ")}" role="img"${tip(label)}>${icon(name)}</span>`

export const iconLink = (href: string, label: string, name: IconName) =>
  `<a class="icon-btn" href="${esc(href)}"${tip(label)}>${icon(name)}</a>`

export function iconize(control: string, label: string, name: IconName, { attrs = "", filled = false, caption = "" } = {}) {
  const text = ">" + esc(label) + "</button>"
  if (!control.includes(text) || /<button[^>]*\s(?:aria-label|class)=/.test(control)) return control
  const shape = caption ? "" : ' class="icon-btn"'
  return control.replace(text, () => `${shape}${tip(label)}${attrs ? " " + attrs : ""}>${icon(name, filled || undefined)}${esc(caption)}</button>`)
}

export function withIcon(control: string, label: string, name: IconName) {
  const text = ">" + esc(label) + "</button>"
  return control.includes(text) ? control.replace(text, () => `>${icon(name)}${esc(label)}</button>`) : control
}

export const empty = (text = "No matches", name: IconName = "search") => `<p class="empty">${icon(name)}${esc(text)}</p>`

export const count = (query: string, n: number, title = "Results") =>
  `<p role="status" class="count">${query ? `<q>${esc(query)}</q>` : ""}<b title="${esc(title)}">${n}</b></p>`

export const field = (name: IconName, label: string, control: string) =>
  `<label class="field" title="${esc(label)}">${icon(name)}<span class="sr-only">${esc(label)}</span>${control}</label>`

export const choice = (name: IconName, label: string, key: string, options: string[][]) =>
  `<fieldset class="choice"><legend title="${esc(label)}">${icon(name)}<span class="sr-only">${esc(label)}</span></legend>${options.map(([value,text],i) =>
    `<label><input type="radio" name="${key}" value="${esc(value)}" required${i ? "" : " checked"}>${esc(text)}</label>`).join("")}</fieldset>`

export function moment(text: string) {
  const [, day, time] = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?$/.exec(text) ?? []
  if (!day) return esc(text)
  const shown = new Date(`${day}T${time ?? "00:00"}:00Z`).toLocaleString("en-US",
    {weekday:"short",month:"short",day:"numeric",...(time ? {hour:"numeric",minute:"2-digit"} : {}),timeZone:"UTC"})
  return `<time datetime="${time ? day + "T" + time : day}">${esc(shown)}</time>`
}

export const facts = (parts: [IconName, string, string][], extra = "") =>
  `<ul class="${["facts",extra].filter(Boolean).join(" ")}">${parts.map(([name,label,text]) =>
    text ? `<li title="${esc(label)}">${icon(name)}${moment(text)}</li>` : `<li>${glyph(name,label)}</li>`).join("")}</ul>`

export const outcome = (name: IconName, label: string, amount: string) =>
  `<p role="status" class="outcome">${glyph(name,label,"seal")}${amount}</p>`
