import { readFileSync } from "node:fs"

export const buttonsText = () => readFileSync(new URL("./buttons.html", import.meta.url), "utf8")
export const parseJson = <T>(text: string): T => JSON.parse(text) as T
