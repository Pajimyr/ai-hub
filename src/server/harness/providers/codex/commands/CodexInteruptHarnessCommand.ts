import type { InteruptHarnessCommand } from "../../../commands";

export class CodexInteruptHarnessCommand implements InteruptHarnessCommand {
  readonly kind = "interrupt";
  run = () => {};
}
