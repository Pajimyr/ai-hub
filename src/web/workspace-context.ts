import type { Anchor } from "./Popover.tsx"
import { createContext } from "react"
import type { Workspace, WorkspacesView } from "../shared/workspaces.ts"

export interface WorkspaceUi {
  readonly onSwitchWorkspace?: (anchor: Anchor) => void
  readonly view: WorkspacesView
  readonly workspace: Workspace | undefined
  readonly createRequested: boolean
  readonly now: number
  readonly refresh: () => Promise<void>
}
export const WorkspaceContext = createContext<WorkspaceUi | undefined>(undefined)
