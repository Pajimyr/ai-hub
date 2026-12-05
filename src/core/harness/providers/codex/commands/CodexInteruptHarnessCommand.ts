import type { InteruptHarnessCommand } from "../../../commands.ts"
export class CodexInteruptHarnessCommand implements InteruptHarnessCommand {
  readonly kind = "interrupt"
  constructor(readonly run: InteruptHarnessCommand["run"]) {}
}
