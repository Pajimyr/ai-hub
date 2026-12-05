export interface HarnessCommand<Payload = void> {
  run: (payload: Payload) => void;
}

export interface PromptHarnessCommand extends HarnessCommand<string> {
  readonly kind: "prompt";
}

export interface InteruptHarnessCommand extends HarnessCommand {
  readonly kind: "interrupt";
}

export interface HarnessCommands {
  readonly prompt: PromptHarnessCommand;
  readonly interrupt: InteruptHarnessCommand;
}
