import type { CanUseTool } from "@anthropic-ai/claude-agent-sdk"
import type { ApproveHarnessCommand } from "../../../commands.ts"
import type { ClaudeState } from "../state.ts"

export class ClaudeApproveHarnessCommand implements ApproveHarnessCommand<{ state: ClaudeState; id: string; decision: Awaited<ReturnType<CanUseTool>> }, void> {
  readonly kind = "approve"
  readonly run = ({ state, id, decision }: { state: ClaudeState; id: string; decision: Awaited<ReturnType<CanUseTool>> }): void => {
    const resolve = state.approvals.get(id)
    if (!resolve) throw new Error("Schválení už není aktivní")
    state.approvals.delete(id)
    resolve(decision)
  }
}
