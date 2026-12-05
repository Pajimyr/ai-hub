import type { HarnessContext, HarnessInput, HarnessResult } from "./harness.ts"
export interface HarnessCommand<Payload = void, Result = void> {
  run: (payload: Payload) => Result
}
export interface PromptHarnessCommand extends HarnessCommand<{ input: HarnessInput; context: HarnessContext }, Promise<HarnessResult>> {
  readonly kind: "prompt"
}
export interface InteruptHarnessCommand extends HarnessCommand {
  readonly kind: "interrupt"
}
export interface HarnessCommands {
  readonly prompt: PromptHarnessCommand
  readonly interrupt: InteruptHarnessCommand
}
