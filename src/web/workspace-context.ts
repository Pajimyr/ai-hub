import { createContext } from "react"
import type { Workspace, WorkspacesView } from "../shared/workspaces.ts"

export interface WorkspaceUi {
  readonly view: WorkspacesView
  readonly workspace: Workspace | undefined
  readonly createRequested: boolean
  readonly now: number
  readonly refresh: () => Promise<void>
}
export const WorkspaceContext = createContext<WorkspaceUi | undefined>(undefined)
