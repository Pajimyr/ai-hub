import { CodexHarness } from "./providers/codex/index.ts"
import { ClaudeHarness } from "./providers/claude/index.ts"

/** The implementations offered by the application. Each execution gets its own state. */
export const harnesses = [CodexHarness, ClaudeHarness] as const

export const createHarness = (id: string) => {
  const Implementation = harnesses.find((Candidate) => new Candidate().info.id === id)
  if (!Implementation) throw new Error(`Neznámý harness: ${id}`)
  return new Implementation()
}
