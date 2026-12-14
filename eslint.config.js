import { machineRules } from "vibestack/eslint"
import ts from "typescript-eslint"

export default [
  ...ts.configs.recommended,
  machineRules(["src/**/*.ts", "test/**/*.ts", "qa/**/*.mjs"], import.meta.dirname),
  { rules: { "no-console": "error", "no-debugger": "error" } },
]
