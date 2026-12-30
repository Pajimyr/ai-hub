import { useContext, useEffect, useState, type ReactNode } from "react"
import type { Approval, Thread } from "../shared/schema.ts"
import { formatTokens } from "./format.ts"
import { Icon, type IconName } from "./Icon.tsx"
import { shellCounts, statusWorker, threadTokens, type ShellCounts, type ThreadTokens } from "./shell-data.ts"
import { useSidebarPanel, type SidebarPanel } from "./sidebarPanel.ts"
import { WorkerMetricsPanel } from "./WorkerMetrics.tsx"
import { WorkspaceContext } from "./workspace-context.ts"

export const SIDEBAR_PANEL_ID = "sidebar-panel"
export const WORKER_PANEL_ID = "worker-panel"

interface Props {
  /** Open workspace; the chip that slides the sidebar up is named after it. */
  readonly workspace: string
  readonly counts: ShellCounts
  /** The worker that is doing, or would do, the work; absent when the workspace has none. */
  readonly worker: { readonly id: string; readonly name: string; readonly online: boolean; readonly local: boolean } | undefined
  /** Real token counts of the open thread; absent when it has none. */
  readonly tokens: ThreadTokens | undefined
  readonly panel: SidebarPanel
  /** Name of the signed-in account, shown on the profile button. */
  readonly account: string | undefined
  readonly onSettings: () => void
  /** The sidebar itself. It floats above the chip and is only reachable while it is open. */
  readonly children: ReactNode
}

function Stat({ icon, count, word, title, tone }: { icon: IconName; count: number; word: string; title: string; tone?: "work" }) {
  return (
    <span className={`sb-chip sb-stat${count === 0 ? " none" : ""}`} title={title} aria-label={`${count} ${word}`} data-stat={word}>
      <span className={`sb-ic${tone ? ` ${tone}` : ""}${tone === "work" && count > 0 ? " spin" : ""}`}><Icon name={icon} size="x" /></span>
      <span>{count}</span>
    </span>
  )
}

type Worker = NonNullable<Props["worker"]>

/** The worker chip; resting on it slides up the load of the worker's machine. */
function WorkerStatus({ worker }: { worker: Worker }) {
  return <WorkerChip worker={worker} panel={useSidebarPanel(".sb-worker")} />
}

function WorkerChip({ worker, panel }: { worker: Worker; panel: SidebarPanel }) {
  const { open, toggle, rootRef, rootProps } = panel
  return (
    <div className="sb-panel-root sb-worker-root" ref={rootRef} {...rootProps}>
      <button
        type="button"
        className="sb-chip sb-worker"
        title={`Worker ${worker.name} je ${worker.online ? "online" : "offline"}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={WORKER_PANEL_ID}
        aria-label={`Vytížení workeru ${worker.name}`}
        onClick={toggle}
      >
        <span className={`sb-ic ${worker.online ? "ok" : "off"}`}><Icon name={worker.local ? "monitor" : "server"} size="x" /></span>
        <span>{worker.name}<span className="sb-word"> · {worker.online ? "online" : "offline"}</span></span>
      </button>
      <div id={WORKER_PANEL_ID} className="sidebar-float worker-float" data-open={open} inert={!open}>
        <WorkerMetricsPanel worker={worker} open={open} />
      </div>
    </div>
  )
}

/**
 * The permanent bottom line of the app. Only the workspace chip opens the sidebar; the rest is read-only
 * state of the open workspace and thread.
 */
export function StatusBar({ workspace, counts, worker, tokens, panel, account, onSettings, children }: Props) {
  const { open, toggle, rootRef, rootProps } = panel
  return (
    <footer className="status-bar" aria-label="Stavový řádek">
      <div className="sb-panel-root" ref={rootRef} {...rootProps}>
        <button
          type="button"
          className="sb-chip sb-workspace"
          aria-haspopup="true"
          aria-expanded={open}
          aria-controls={SIDEBAR_PANEL_ID}
          aria-label={`Sidebar vláken: ${workspace}`}
          onClick={toggle}
        >
          <Icon name="grid" size="x" />
          <span className="sb-workspace-name">{workspace}</span>
        </button>
        <div id={SIDEBAR_PANEL_ID} className="sidebar-float" data-open={open} inert={!open}>
          {children}
        </div>
      </div>
      <i className="sb-sep" aria-hidden="true" />
      <Stat icon="spinner" count={counts.working} word="working" tone="work" title="Vlákna, na kterých agent právě pracuje" />
      <Stat icon="moon" count={counts.snoozed} word="snoozed" title="Odložená vlákna" />
      <Stat icon="circle-check" count={counts.done} word="done" title="Uzavřená vlákna (Settled)" />
      <span className="sb-grow" />
      {worker && <WorkerStatus worker={worker} />}
      {tokens && (
        <>
          <i className="sb-sep sb-tokens-sep" aria-hidden="true" />
          <span className="sb-chip sb-tokens" title="Tokeny, které toto vlákno spotřebovalo (vstup + výstup)">Session {formatTokens(tokens.session)}</span>
          {tokens.context > 0 && (
            <>
              <i className="sb-sep sb-tokens-sep" aria-hidden="true" />
              <span className="sb-chip sb-tokens" title="Kolik tokenů četla poslední odpověď (nový vstup + cache)">Context {formatTokens(tokens.context)}</span>
            </>
          )}
        </>
      )}
      <i className="sb-sep sb-account-sep" aria-hidden="true" />
      <button type="button" className="sb-chip sb-icon-btn account-profile" title={account ?? "Profil"} aria-label="Profil a nastavení účtu" onClick={onSettings}><Icon name="user" size="x" /></button>
      <button type="button" className="sb-chip sb-icon-btn sb-settings" title="Nastavení" aria-label="Nastavení" onClick={onSettings}><Icon name="settings" size="x" /></button>
    </footer>
  )
}

/** Feeds the status bar from live state: thread counts, the worker that does the work and the open thread's tokens. */
export function WorkspaceStatusBar({
  workspace,
  threads,
  approvals,
  thread,
  panel,
  onSettings,
  children
}: {
  readonly workspace: string
  readonly threads: ReadonlyArray<Thread>
  readonly approvals: Readonly<Record<string, ReadonlyArray<Approval>>>
  readonly thread: Thread | undefined
  readonly panel: SidebarPanel
  readonly onSettings: () => void
  readonly children: ReactNode
}) {
  const ui = useContext(WorkspaceContext)
  // A snooze ends by the clock, so the counts follow it; this bar must not re-render the chat every second.
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000)
    return () => clearInterval(timer)
  }, [])
  const chosen = statusWorker(ui?.view, ui?.workspace, thread, now)
  return (
    <StatusBar
      workspace={workspace}
      counts={shellCounts(threads, approvals, now)}
      worker={chosen && { id: chosen.worker.id, name: chosen.worker.name, online: chosen.online, local: !!chosen.worker.local }}
      tokens={threadTokens(thread)}
      panel={panel}
      account={ui?.view.account.name}
      onSettings={onSettings}
    >
      {children}
    </StatusBar>
  )
}
