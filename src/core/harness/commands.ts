export interface HarnessCommand<Payload = void, Result = void> {
  run: (payload: Payload) => Result;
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
  readonly capabilities: CapabilitiesHarnessCommand;
}

// Each adapter supplies its own payload and result types. Keep SDK types out of these contracts.
export interface ConfigureHarnessCommand<Payload, Result = void> extends HarnessCommand<Payload, Result> {
  readonly kind: "configure";
}
export interface StartSessionHarnessCommand<Payload, Result = void> extends HarnessCommand<Payload, Result> {
  readonly kind: "start-session";
}
export interface ResumeSessionHarnessCommand<Payload, Result = void> extends HarnessCommand<Payload, Result> {
  readonly kind: "resume-session";
}
export interface SubscribeEventsHarnessCommand<Payload, Result = () => void> extends HarnessCommand<Payload, Result> {
  readonly kind: "subscribe-events";
}
export interface RunTurnHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "run-turn";
}
export interface WaitHarnessCommand<Payload, Result = Promise<void>> extends HarnessCommand<Payload, Result> {
  readonly kind: "wait";
}
export interface SessionInfoHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "session-info";
}
export interface CapabilitiesHarnessCommand extends HarnessCommand<void, Readonly<Record<string, boolean>>> {
  readonly kind: "capabilities";
}
// Providers implement these only when their transport supports the operation.
export interface ListModelsHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "list-models";
}
export interface ListSkillsHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "list-skills";
}
export interface ListMcpServersHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "list-mcp-servers";
}
export interface CompactHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "compact";
}
export interface ReviewHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "review";
}
export interface SteerHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "steer";
}
export interface ApproveHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "approve";
}
export interface ForkSessionHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "fork-session";
}
export interface SessionHistoryHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "session-history";
}
export interface ReadConfigurationHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "read-configuration";
}
export interface ListSessionsHarnessCommand<Payload, Result> extends HarnessCommand<Payload, Result> {
  readonly kind: "list-sessions";
}
export interface DisposeHarnessCommand<Payload, Result = Promise<void>> extends HarnessCommand<Payload, Result> {
  readonly kind: "dispose";
}
