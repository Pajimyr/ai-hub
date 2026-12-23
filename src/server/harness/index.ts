import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { Context, Effect, Layer, Schema } from "effect"
import { createHarness, harnesses } from "../../core/harness/index.ts"
import { CodexHarness } from "../../core/harness/providers/codex/index.ts"
import { ClaudeHarness } from "../../core/harness/providers/claude/index.ts"
import { HarnessId, type CommandInfo, type HarnessRuntimeInfo } from "../../shared/schema.ts"
import type { TurnRequest } from "./types.ts"
import { executeCodex, listCodexCommands, readCodexModels } from "./codex.ts"
import { runClaude, listClaudeCommands, readClaudeModels } from "./claude.ts"
import { probeBinary } from "./settings.ts"

/** Application boundary: SDK events become chat events without another provider abstraction. */
export class HarnessRuntime extends Context.Service<HarnessRuntime, {
  readonly providerSettings?: (id: HarnessId) => import("../../shared/provider-settings.ts").ProviderSettings | undefined
  readonly native?: boolean
  readonly queued?: boolean
  readonly remote?: boolean
  readonly interrupt?: (threadId: string) => void
  readonly canRecover?: (threadId: string, replyId: string) => boolean
  readonly canResume?: (threadId: string) => boolean
  readonly infos: ReadonlyArray<HarnessRuntimeInfo>
  readonly execute: (id: HarnessId, request: TurnRequest) => Promise<void>
  readonly commands: (id: HarnessId, cwd: string, settings?: import("../../shared/provider-settings.ts").ProviderSettings) => Promise<ReadonlyArray<CommandInfo>>
}>()("ai-hub/HarnessRuntime") {}

const exec = promisify(execFile)
export const HarnessRuntimeLive = Layer.effect(HarnessRuntime, Effect.gen(function*() {
  const infos = yield* Effect.promise(() => Promise.all(harnesses.map(async (Implementation): Promise<HarnessRuntimeInfo> => {
    const harness = new Implementation()
    const id = Schema.decodeUnknownSync(HarnessId)(harness.info.id)
    const available = await exec(probeBinary(id), ["--version"], { timeout: 10_000 }).then(() => true, () => false)
    const models = available ? await (harness instanceof CodexHarness ? readCodexModels() : readClaudeModels()) : []
    return { id, name: harness.info.name, available, models }
  })))
  return {
    infos,
    execute: async (id, request) => {
      const harness = createHarness(id)
      if (harness instanceof CodexHarness) await executeCodex(request, harness)
      else if (harness instanceof ClaudeHarness) await runClaude(request, harness)
    },
    commands: (id, cwd, settings) => id === "codex" ? listCodexCommands(cwd, settings) : listClaudeCommands(cwd, settings)
  }
}))
