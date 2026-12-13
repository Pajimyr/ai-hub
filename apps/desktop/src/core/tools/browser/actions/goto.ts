import type { HarnessToolAction } from "../../tools";

export class HarnessToolBrowserActionGoto implements HarnessToolAction {
  readonly name: string = "goto";
  readonly run = () => {};
}
