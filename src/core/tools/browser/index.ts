// implementace

import type { HarnessTool, HarnessToolAction } from "../tools";
import { HarnessToolBrowserActionGoto } from "./actions/goto";

export class HarnessToolBrowser implements HarnessTool {
  readonly init = () => {};
  readonly name: string = "Browser";
  readonly actions: HarnessToolAction[] = [new HarnessToolBrowserActionGoto()];
}
