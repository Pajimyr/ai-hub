import { defineConfig } from "vitest/config"

export default defineConfig({
  test: { env: { AI_HUB_DEFAULT_RELAYS: "[]" }, include: ["test/*.test.ts", "test/*.test.tsx"] }
})
