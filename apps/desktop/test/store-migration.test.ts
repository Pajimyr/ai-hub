import { describe, expect, it } from "vitest"
import { migrateLegacyHarness } from "../src/server/store.ts"

describe("removed demo migration", () => {
  it("preserves messages, projects and real sessions while replacing offline settings", () => {
    const messages = [{ role: "assistant", text: "old demo answer" }]
    const real = { provider: "codex", model: "model", session: { id: "real" } }
    const data = JSON.parse(migrateLegacyHarness(JSON.stringify({
      settings: { defaultProvider: "demo", defaultModel: "demo-fast", theme: "dark" },
      projects: [{ id: "p" }],
      threads: [{ provider: "demo", title: "Offline", model: "demo-fast", session: { id: "fake" }, messages }, real]
    })))
    expect(data.settings).toEqual({ defaultProvider: "claude", defaultModel: "default", theme: "dark" })
    expect(data.threads[0]).toEqual({ provider: "claude", model: "default", title: "Offline (Demo)", messages })
    expect(data.threads[1]).toEqual(real)
    expect(data.projects).toEqual([{ id: "p" }])
    expect(migrateLegacyHarness(migrateLegacyHarness(JSON.stringify(data)))).toBe(JSON.stringify(data))
  })
  it("leaves malformed data for the existing backup and recovery path", () => {
    expect(migrateLegacyHarness("broken")).toBe("broken")
  })
})
