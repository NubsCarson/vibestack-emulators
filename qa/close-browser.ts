import type { ChildProcess } from "node:child_process"
import { Socket } from "node:net"

type LaunchedBrowser = { close(): Promise<void>, process?(): ChildProcess | null }

export async function closeBrowser(browser?: LaunchedBrowser) {
  const child = browser?.process?.()
  await browser?.close()
  if (child?.stderr instanceof Socket && (child.exitCode !== null || child.signalCode !== null)) child.stderr.unref()
}
