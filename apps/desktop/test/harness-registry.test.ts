import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { createHarness, harnesses } from "../src/core/harness/index.ts"
import { HarnessId } from "../src/shared/schema.ts"

describe("application harness registry", () => {
  it("offers only registered SDK harnesses with stable IDs", () => {
    const entries = harnesses.map((Implementation) => new Implementation())
    expect(entries.map((harness) => harness.info.id)).toEqual(["codex", "claude"])
    for (const harness of entries) expect(Schema.decodeUnknownSync(HarnessId)(harness.info.id)).toBe(harness.info.id)
    expect(() => Schema.decodeUnknownSync(HarnessId)("demo")).toThrow()
    expect(() => createHarness("demo")).toThrow("Neznámý harness")
  })
  it("allocates independent command state for concurrent conversations", () => {
    for (const Implementation of harnesses) {
      const first = new Implementation()
      const second = createHarness(first.info.id)
      expect(first.state).not.toBe(second.state)
      expect(first.state.listeners).not.toBe(second.state.listeners)
    }
  })
})
