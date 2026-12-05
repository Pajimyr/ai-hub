import type { HarnessCommands } from "./commands";

export type HarnessInfo = {
  id: string;
  name: string;
  company: string;
};

export interface Harness {
  readonly info: HarnessInfo;
  readonly commands: HarnessCommands;
  readonly run: () => void;
}
