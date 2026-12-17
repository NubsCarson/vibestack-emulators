import { configDefaults, defineConfig } from "vitest/config"
import vibelang from "vibelang-vite"

export default defineConfig({
  plugins: [vibelang()],
  test: {
    include: ["**/*.test.{vibe,ts,mjs}"],
    exclude: [...configDefaults.exclude, ".cache/**", ".worktrees/**", ".claude/**"],
  },
})
