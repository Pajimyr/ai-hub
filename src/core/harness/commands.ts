export interface HarnessCommand<Payload = void> {
  run: (payload: Payload) => void;
}

export interface PromptHarnessCommand<Payload = string> extends HarnessCommand<Payload> {
  readonly kind: "prompt";
}

export interface InteruptHarnessCommand<Payload = void> extends HarnessCommand<Payload> {
  readonly kind: "interrupt";
}

export interface HarnessCommands<PromptPayload = string, InterruptPayload = void> {
  readonly prompt: PromptHarnessCommand<PromptPayload>;
  readonly interrupt: InteruptHarnessCommand<InterruptPayload>;
}
