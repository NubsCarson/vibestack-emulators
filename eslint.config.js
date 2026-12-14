import { machineRules } from "vibestack/eslint"
import ts from "typescript-eslint"
import vibelang from "vibelang/eslint"

export default [
  { ignores: ["gen/**", ".vibe/**", ".vibelang/**", "dist/**"] },
  ...ts.configs.recommended,
  { files: ["**/*.vibe"], languageOptions: { parser: vibelang } },
  machineRules(["src/**/*.{ts,vibe}", "test/**/*.{ts,vibe}", "qa/**/*.mjs"], import.meta.dirname),
  { rules: { "no-console": "error", "no-debugger": "error" } },
]
