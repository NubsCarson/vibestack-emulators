// spec/index.md, "Story: Enter a simulation"
export function agentPrompt(origin:string, url:string, task:{instruction:string,requiresConfirmation:boolean}, readOnly = false) {
  if (readOnly) return "Open " + url + " in the local test browser for read-only research. Stay on " + origin +
    ". Use only the demo account. Search and read. Do not publish, reply or contact anyone."
  return [
    "Open " + url + " in the local test browser. Stay on " + origin + ".",
    "Use the demo account and its simulated second factor. Never enter real credentials.",
    task.instruction,
    task.requiresConfirmation ? "Ask the user for approval before the final action." : "",
    "Report the visible result and leave the run intact for verification."
  ].filter(Boolean).join(" ")
}
