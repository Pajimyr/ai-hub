import type { HarnessCommands } from "./commands";

export type HarnessInfo = {
  id: string;
  name: string;
  company: string;
};

export interface Harness<PromptPayload = string, InterruptPayload = void> {
  readonly info: HarnessInfo;
  readonly commands: HarnessCommands<PromptPayload, InterruptPayload>;
  readonly run: () => void;
}
