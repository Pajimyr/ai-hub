import { defineConfig } from "vitest/config"

export default defineConfig({
  // SQLite, real browser and worker fixtures each start native runtimes. Bound
  // process fan-out so machines with many reported CPUs do not exhaust them.
  test: { maxWorkers: 4, env: { AI_HUB_DEFAULT_RELAYS: "[]" }, include: ["test/*.test.ts", "test/*.test.tsx"] }
})
