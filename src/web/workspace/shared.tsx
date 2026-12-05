import { createContext, useContext, type ReactNode } from "react"
import type { ResourceConfig, Workspace } from "../../shared/workspaces.ts"
import type { WorkspaceUi } from "../workspace-context.ts"

export type WorkspacePage = "workspace" | "members" | "mcps" | "skills" | "workers" | "automation" | "history"
export const roleLabel = { owner: "Vlastník", admin: "Správce", member: "Člen" }
export const stateLabel: Record<string, string> = {
  queued: "Ve frontě",
  running: "Probíhá",
  done: "Dokončeno",
  interrupted: "Přerušeno",
  abandoned: "Opuštěno",
  cancelled: "Zrušeno",
  approval: "Čeká na schválení",
  failed: "Selhalo",
  unknown: "Neznámý výsledek"
}
export const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
export interface WorkspaceControls extends WorkspaceUi {
  workspace: Workspace
  owner: boolean
  manager: boolean
  busy: boolean
  action: <T = unknown>(op: string, fields?: Record<string, unknown>) => Promise<T>
  resources: (patch: Partial<ResourceConfig>) => Promise<void>
  run: (task: () => Promise<unknown>, notice?: string) => Promise<boolean>
  confirm: (title: string, message: string, label: string, task: () => Promise<unknown>) => void
  onClose: () => void
  onDirtyChange: (dirty: boolean) => void
}
export const WorkspaceControlsContext = createContext<WorkspaceControls | undefined>(undefined)
export function useWorkspaceControls() {
  const controls = useContext(WorkspaceControlsContext)
  if (!controls) throw new Error("Chybí workspace")
  return controls
}

export function Split({
  list,
  children,
  detail,
  onBack
}: {
  list: ReactNode
  children: ReactNode
  detail: boolean
  onBack: () => void
}) {
  return (
    <div className={`ws-split${detail ? " has-detail" : ""}`}>
      <aside className="ws-list">{list}</aside>
      <section className="ws-inspector">
        <button type="button" className="ws-back" onClick={onBack}>
          ‹ Zpět na seznam
        </button>
        {children}
      </section>
    </div>
  )
}
export function Item({
  title,
  subtitle,
  selected,
  onClick
}: {
  title: string
  subtitle?: string
  selected: boolean
  onClick: () => void
}) {
  return (
    <button type="button" className="ws-item" aria-current={selected ? "true" : undefined} onClick={onClick}>
      <strong>{title}</strong>
      {subtitle && <small>{subtitle}</small>}
    </button>
  )
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="ws-placeholder">{children}</div>
}
export function Heading({ title, hint }: { title: string; hint?: string }) {
  return (
    <header className="ws-detail-head">
      <h2>{title}</h2>
      {hint && <p>{hint}</p>}
    </header>
  )
}
