import { createHash } from "node:crypto"
import { directoryMark, publicMark } from "../src/marks.vibe"

export function mark(id) {
  return directoryMark(id).replace(/src="(\/marks\/[^"]+)"/,(_,path)=>{
    const {type,body} = publicMark(path)
    return `src="data:${type};base64,${body.toString("base64")}"`
  })
}

export function hash(text) {
  return createHash("sha256").update(text).digest("base64")
}

export const openReport = `
function openReportEntry() {
  const row = document.getElementById(location.hash.slice(1))
  if (row?.tagName !== "DETAILS" || row.hidden) return
  row.open = true
  row.scrollIntoView({block:"start"})
}
window.addEventListener("hashchange",openReportEntry)
openReportEntry()
`

export const style = `
:root{color-scheme:light;--paper:#f7f9fb;--line:#dce4eb;--ink:#11273b;--muted:#53677b;--pine:#07654f}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.5 system-ui,sans-serif}
header{background:#102438;color:#fff;padding:18px 0 36px}
header div,main{width:min(1100px,91vw);margin:auto}
.brandline,summary,.meta,.filters,footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.brandline{color:#baf2d7;font-weight:650;font-size:14px}
.brandline b{display:grid;place-items:center;color:var(--ink);background:#afe4ce;border-radius:7px;width:27px;height:27px}
time{font:12px ui-monospace,monospace;color:#c4d0dd;margin-left:auto}
h1{margin:26px 0 4px;font-size:clamp(26px,4vw,40px);line-height:1.22;letter-spacing:-.04em}
header p{color:#c4d0dd;margin:10px 0;max-width:76ch}
.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:-18px 0 20px}
.metrics div,details{border:1px solid var(--line);border-radius:12px;background:white}
.metrics div{display:flex;flex-direction:column-reverse;align-items:flex-start;padding:17px}
dt,.meta,.steps,td span,footer{font-size:13px;color:var(--muted)}
dd{margin:0;font-size:26px;line-height:1.2;font-weight:700;font-variant-numeric:tabular-nums}
.filters{align-items:flex-end;margin:20px 0 12px}
.filters label{display:grid;gap:4px;font-size:13px;font-weight:600;min-width:0}
.filters label:first-child{flex:1 1 280px}
input,select,button{color:inherit;background:white;border:1px solid #a6b6c6;min-height:40px;font:500 14px system-ui;border-radius:8px;padding:8px 12px;min-width:0;max-width:100%}
button,select,summary{cursor:pointer}
button:hover,summary:hover{background:#f2faf8}
:focus-visible{outline:3px solid #248290;outline-offset:2px}
output{font-size:14px;color:var(--muted);display:block;margin:12px 0}
details{margin-bottom:10px}
summary{padding:13px 16px;border-radius:11px;list-style:none;flex-wrap:nowrap}
summary::-webkit-details-marker{display:none}
summary:after{content:"";width:8px;height:8px;border:solid #65798b;border-width:0 2px 2px 0;transform:rotate(45deg);margin:0 3px 4px 6px}
details[open] summary:after{transform:rotate(225deg);margin:4px 3px 0 6px}
strong{margin-right:auto;font-size:16px}
.brand{display:grid;place-items:center;width:30px;height:30px;object-fit:contain;flex:none}
#x>summary .brand{background:#0f1419;border-radius:6px;padding:5px}
.clip-symbol svg{width:24px}
.passed,.response{border-radius:6px;font-size:13px;background:#e5f6ee;color:var(--pine);padding:4px 8px;font-weight:600;white-space:nowrap}
.steps{min-width:68px;text-align:right;font-variant-numeric:tabular-nums}
.grid{overflow:auto;border-radius:0 0 11px 11px;max-height:65vh}
table{border-collapse:separate;border-spacing:0;width:100%;font-size:14px}
th,td{text-align:left;padding:11px 14px;vertical-align:middle;border-top:1px solid var(--line)}
td:first-child{color:var(--muted);font-variant-numeric:tabular-nums}
th{position:sticky;top:0;background:#f2f6fa;font-size:12px;color:var(--muted);white-space:nowrap}
td b{display:block;overflow-wrap:anywhere;min-width:120px}
code{color:#385977;font:13px ui-monospace,SFMono-Regular,monospace;display:block}
td:last-child{min-width:165px}
[data-result=refused] .response{background:#fff2df;color:#8a4504}
[hidden]{display:none}
footer{margin:24px 0 40px;overflow-wrap:anywhere}
footer code{font-size:12px;min-width:0}
@media(max-width:700px){
.metrics{grid-template-columns:repeat(2,1fr);gap:8px}
.metrics div{padding:10px 14px}
dd{font-size:22px}
.filters{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.filters label:first-child,.filters button{grid-column:1/-1}
input,select{font-size:16px;width:100%}
summary{padding:12px 9px;gap:7px}
.steps{display:none}.passed{font-size:12px}
time{display:block;margin:0;width:100%}
}
@media print{header{background:white;color:black}header p,time{color:#334}.metrics{margin:0}.filters,button,output{display:none}.grid{max-height:none;overflow:visible}th,td{padding:5px}th{position:static}}
`
