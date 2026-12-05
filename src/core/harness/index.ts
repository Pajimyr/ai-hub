import { CodexHarness } from "./providers/codex";

import { ClaudeHarness } from "./providers/claude";

export const harnesses = [new CodexHarness(), new ClaudeHarness()];
