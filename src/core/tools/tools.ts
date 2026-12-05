import { HarnessToolBrowser } from "./browser";

export interface HarnessTool {
  name: string;
  actions: HarnessToolAction[];
  init: () => void;
}

export interface HarnessToolAction {
  name: string;
  run: () => void;
}

export const tools = [new HarnessToolBrowser()];
