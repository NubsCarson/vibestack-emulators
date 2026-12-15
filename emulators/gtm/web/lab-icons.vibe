import { escapeHtml as html } from "vibestack/emulate";

const ring = (r: number) => `M${12 + r} 12a${r} ${r} 0 1 1-${2 * r} 0 ${r} ${r} 0 1 1 ${2 * r} 0Z`;
export const labIconPaths = {
  home: "M3 10 12 3l9 7v11h-6v-7H9v7H3Z",
  inbox: "M3 12 6 4h12l3 8v7H3Zm0 0h6l1 3h4l1-3h6",
  list: "M9 6h12M9 12h12M9 18h12M4 6v.01M4 12v.01M4 18v.01",
  bookmark: "M5 3h14v18l-7-5-7 5Z",
  card: "M3 6h18v12H3ZM3 10h18M7 15h3",
  signIn: "M14 3h6v18h-6M3 12h12m-5-5 5 5-5 5",
  signOut: "M10 3H4v18h6M9 12h12m-5-5 5 5-5 5",
  phone: "M7 2h10v20H7ZM11 18h2",
  shield: "M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  compose: "M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1Zm10-10 4 4",
  check: "M4 12.5 9 17.5 20 6.5",
  close: "M6 6l12 12M6 18 18 6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  back: "M20 12H4m6-6-6 6 6 6",
  alert: "M12 3 2 20h20ZM12 10v4M12 17v.01",
  lock: "M5 11h14v10H5ZM8 11V7a4 4 0 0 1 8 0v4",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6",
  send: "M3 11 21 3l-8 18-2-8Z",
  video: "M3 6h13v12H3ZM16 10l5-3v10l-5-3",
  image: "M3 4h18v16H3ZM3 16l5-5 5 5 3-3 5 5M17 8.5v.01",
  comment: "M20 17V8a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v5a5 5 0 0 0 5 5h1l1 4 5-4h1a5 5 0 0 0 4-1Z",
  heart: "M12 21 4 13C-2 6 7 0 12 7c5-7 14-1 8 6Z",
  reset: "M3 4v6h6M3 10a9 9 0 1 1 1 7",
  archive: "M3 4h18v4H3Zm1 4v12h16V8m-11 4h6",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0",
  users: "M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 21a7 6 0 0 1 14 0M16 4a4 4 0 0 1 0 8m3 9a7 6 0 0 0-3-5",
  target: ring(9) + ring(5) + ring(1),
  star: "m12 3 2.9 6 6.6.9-4.8 4.6 1.2 6.5-5.9-3.1L6.1 21l1.2-6.5-4.8-4.6L9.1 9Z",
  clock: ring(9) + "M12 7v5l3 2",
  tag: "M3 3h8l10 10-8 8L3 11ZM8 8v.01",
  briefcase: "M3 7h18v13H3ZM8 7V4h8v3M3 13h18",
  calendar: "M4 5h16v16H4ZM8 3v4m8-4v4M4 10h16",
  pin: "M12 22s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12Zm3-12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  upload: "M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4",
  plus: "M12 4v16M4 12h16",
};
export type LabIcon = keyof typeof labIconPaths;

export function icon(name: LabIcon) {
  return `<svg class="icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${labIconPaths[name]}"/></svg>`;
}

export const tip = (label: string) => ` aria-label="${html(label)}" title="${html(label)}"`;

export const glyph = (name: LabIcon, label: string, className = "glyph") =>
  `<span class="${className}" role="img"${tip(label)}>${icon(name)}</span>`;
