import type { HarnessId, PermissionMode, Decision } from "./schema.ts"
import type { HarnessEvent, ApprovalRequest } from "./harness-events.ts"

/** Opt-in worker protocol. Device credentials never grant coordinator/admin commands. */
export interface DeviceTurn {
  version: 1
  accountId: string
  workspaceId: string
  runId: string
  threadId: string
  provider: HarnessId
  model: string
  effort?: string
  prompt: string
  cwd: string
  mode: PermissionMode
  instructions?: string
  resume?: string
}
export type DeviceCommand = { action: "submit"; turn: DeviceTurn }
  | { action: "cancel"; runId: string }
  | { action: "decision"; runId: string; approvalId: string; decision: Decision }
export interface DeviceRun {
  runId: string
  threadId: string
  status: "running" | "done" | "interrupted"
  prompt: string
  provider: HarnessId
  model: string
  cwd: string
  mode: PermissionMode
  createdAt: number
  events: HarnessEvent[]
  approval?: { id: string; request: ApprovalRequest }
}
export interface DeviceWorkerState {
  version: 1
  grant: { id: string; accountId: string; workspaceId: string; roots: string[]; providers: HarnessId[]; maxMode: PermissionMode }
  runs: DeviceRun[]
}
