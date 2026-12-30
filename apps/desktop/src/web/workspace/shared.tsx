import { createContext, useContext, useEffect, useId, type ReactNode } from "react"
import { Icon, type IconName } from "../Icon.tsx"
import type { ResourceConfig, Workspace } from "../../shared/workspaces.ts"
import type { WorkspaceUi } from "../workspace-context.ts"

export type WorkspacePage = "workspace" | "members" | "permissions" | "mcps" | "skills" | "workers" | "assignments"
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
/** In the desktop app, location.origin is the non-network ai-hub:// scheme; webhooks need a reachable one. */
export const webhookOrigin = () => window.aiHubDesktop?.webhookOrigin ?? location.origin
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
  /** Opens another settings page, e.g. from an assignment to the device settings. */
  navigate: (page: WorkspacePage) => void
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
  onBack,
  className
}: {
  list: ReactNode
  children: ReactNode
  detail: boolean
  onBack: () => void
  className?: string
}) {
  return (
    <div className={`ws-split${detail ? " has-detail" : ""}${className ? ` ${className}` : ""}`}>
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

export type Tone = "ok" | "warn" | "bad" | "info" | "off"
/** Compact state label; colour never carries meaning alone, the text always does. */
export function Badge({ tone = "off", icon, children }: { tone?: Tone; icon?: IconName; children: ReactNode }) {
  return (
    <span className={`ws-badge ${tone}`}>
      {icon && <Icon name={icon} size="x" />}
      {children}
    </span>
  )
}
export function Dot({ tone }: { tone: Tone }) {
  return <span className={`wk-dot ${tone}`} aria-hidden="true" />
}
/** A titled card: the building block of the worker pages. */
export function Panel({
  title,
  hint,
  actions,
  children,
  flush
}: {
  title: string
  hint?: ReactNode
  actions?: ReactNode
  children: ReactNode
  flush?: boolean
}) {
  return (
    <section className="wk-panel">
      <header>
        <div>
          <h3>{title}</h3>
          {hint && <p>{hint}</p>}
        </div>
        {actions && <div className="wk-panel-actions">{actions}</div>}
      </header>
      <div className={flush ? "wk-panel-flush" : "wk-panel-body"}>{children}</div>
    </section>
  )
}
export function Switch({
  checked,
  onChange,
  label,
  disabled,
  text
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
  /** Visible caption; the label is used for assistive technology otherwise. */
  text?: ReactNode
}) {
  return (
    <label className="wk-switch">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="wk-switch-track" aria-hidden="true" />
      {text && <span className="wk-switch-text">{text}</span>}
    </label>
  )
}
export function Callout({
  tone = "info",
  icon,
  children
}: {
  tone?: "info" | "warn" | "bad"
  icon?: IconName
  children: ReactNode
}) {
  return (
    <div className={`wk-callout ${tone}`}>
      <Icon name={icon ?? (tone === "info" ? "shield" : "warn")} size="s" />
      <div>{children}</div>
    </div>
  )
}
/** Reports unsaved edits to the page, and clears them when the editor goes away. */
export function useReportDirty(report: (dirty: boolean) => void, dirty: boolean) {
  useEffect(() => {
    report(dirty)
  }, [report, dirty])
  useEffect(
    () => () => {
      report(false)
    },
    [report]
  )
}

export function Field({ label, hint, error, children }: { label: ReactNode; hint?: ReactNode; error?: string; children: (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => ReactNode }) {
  const id = useId()
  const note = `${id}-note`
  return (
    <div className="wk-field">
      <label htmlFor={id}>{label}</label>
      {children({ id, ...(error || hint ? { "aria-describedby": note } : {}), ...(error ? { "aria-invalid": true as const } : {}) })}
      {(error || hint) && <small id={note} className={error ? "wk-error" : "wk-hint"}>{error || hint}</small>}
    </div>
  )
}


/** The "+ …" action pinned under a settings list. */
export function ListAdd({ children, onClick, current }: { children: ReactNode; onClick: () => void; current?: boolean }) {
  return (
    <button type="button" className="btn ws-list-add" aria-current={current ? "true" : undefined} onClick={onClick}>
      <Icon name="plus" size="s" />
      {children}
    </button>
  )
}

const startOfDay = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
/** Short time for lists: today only the time, then "včera", then the date. */
export function shortTime(at: number, now: number) {
  const date = new Date(at)
  const day = startOfDay
  const days = Math.round((day(new Date(now)) - day(date)) / 86_400_000)
  if (days === 0) return date.toLocaleTimeString("cs", { hour: "2-digit", minute: "2-digit" })
  if (days === 1) return "včera"
  return date.toLocaleDateString("cs", { day: "numeric", month: "numeric" })
}
