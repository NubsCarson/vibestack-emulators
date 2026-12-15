import { Refusal } from "./workspace.vibe"

export function refuse(message: string, status: number): never { throw new Refusal(message, status) }
