import type { WorkerCommand } from "../server/workspaces/protocol.ts"

/** Authenticate every mutation field while omitting only the signature itself. */
export const workflowSignaturePayload = (command: WorkerCommand) => {
  const { signature: _signature, ...workflows } = command.workflows ?? { jobs: [], cancel: [] }
  return JSON.stringify({ ...command, workflows })
}
