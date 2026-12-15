// spec/index.md, "Story: Enter a simulation"
import type { Driver } from "../../gen/index.conformance.ts"
import { Workspaces } from "../../src/workspace.vibe"

let runs = new Workspaces()
export const driver: Driver = {
  reset() { runs = new Workspaces() },
  dispatch(key, event) { return runs.dispatch(key, event) },
  receive(key, value) { return runs.receive(key, value) },
  observe(key) { return runs.read(key).state }
}
