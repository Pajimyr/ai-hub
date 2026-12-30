import { useContext, useEffect, useState } from "react"
import type { Approval, ProjectInfo, Thread } from "../shared/schema.ts"
import { isDraft } from "../shared/threads.ts"
import { formatTokens } from "./format.ts"
import { Icon, type IconName } from "./Icon.tsx"
import { anchorOf, type Anchor } from "./Popover.tsx"
import {
  ago,
  dashboardStats,
  elapsed,
  greeting,
  isOnline,
  projectSummaries,
  runningThreads,
  subtitle,
  threadWord,
  threadWorker,
  todayActivity,
  workerLoad,
  workersOf,
  type ActivityKind
} from "./shell-data.ts"
import { WorkspaceContext } from "./workspace-context.ts"

interface Props {
  readonly workspace: string
  readonly threads: ReadonlyArray<Thread>
  readonly projects: ReadonlyArray<ProjectInfo>
  readonly approvals: Readonly<Record<string, ReadonlyArray<Approval>>>
  readonly onSelect: (id: string) => void
  /** Opens the project picker for a new thread, anchored at the button. */
  readonly onNewThread: (anchor: Anchor) => void
  readonly onAddProject: () => void
  readonly onAutomation: () => void
}

const activityIcon: Record<ActivityKind, IconName> = { done: "circle-check", failed: "warn", waiting: "hand", snoozed: "moon", settled: "checks" }
const activityText: Record<ActivityKind, (title: string, thread: Thread) => string> = {
  done: (title) => `${title} dokončeno`,
  failed: (title) => `${title} selhalo`,
  waiting: (title) => `${title} čeká na schválení`,
  snoozed: (title) => `${title} odloženo`,
  settled: (title) => `${title} uzavřeno`
}
const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform)
const providerName = (id: string) => (id === "codex" ? "Codex" : id === "claude" ? "Claude" : id)

function Header({ label, count }: { label: string; count?: number }) {
  return (
    <div className="dash-section-head">
      <span>{label}</span>
      {count !== undefined && <span className="dash-count">{count}</span>}
    </div>
  )
}

/**
 * The default screen when no thread is open: what runs, what waits, projects and workers of the open
 * workspace. It carries no composer; a new thread starts from the button.
 */
export function Dashboard({ workspace, threads, projects, approvals, onSelect, onNewThread, onAddProject, onAutomation }: Props) {
  const ui = useContext(WorkspaceContext)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  // Alt+1–3 continue the most recently touched threads, as on the former start screen.
  const recent = threads.filter((thread) => !isDraft(thread)).toSorted((a, b) => b.updatedAt - a.updatedAt).slice(0, 3)
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.isComposing || document.querySelector("dialog[open]")) return
      const thread = recent[Number(event.key) - 1]
      if (thread) {
        event.preventDefault()
        onSelect(thread.id)
      }
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [recent, onSelect])

  const stats = dashboardStats(threads, approvals, now)
  const running = runningThreads(threads, approvals)
  const summaries = projectSummaries(projects, threads, now)
  const activity = todayActivity(threads, approvals, now)
  const workers = workersOf(ui?.view, ui?.workspace)
  const tiles: ReadonlyArray<{ icon: IconName; tone: string; name: string; value: string }> = [
    { icon: "spinner", tone: "work", name: "Working", value: String(stats.working) },
    { icon: "hand", tone: "wait", name: "Čeká na tebe", value: String(stats.waiting) },
    { icon: "circle-check", tone: "ok", name: "Dokončeno dnes", value: String(stats.doneToday) },
    { icon: "gauge", tone: "", name: "Tokeny dnes", value: formatTokens(stats.tokensToday) }
  ]

  return (
    <section className="dashboard" aria-label="Přehled workspace">
      <div className="dash-content">
        <header className="dash-header">
          <div>
            <h1>{greeting(now)}</h1>
            <p>{subtitle(workspace, stats.working, stats.waiting)}</p>
          </div>
          <button type="button" className="btn dash-automation" onClick={onAutomation}>
            <Icon name="workflow" size="s" />
            Automatizace
          </button>
          <button type="button" className="dash-new" onClick={(event) => onNewThread(anchorOf(event.currentTarget))}>
            <Icon name="plus" size="x" />
            <span>Nové vlákno</span>
            <kbd>{isMac() ? "⌘ N" : "Ctrl N"}</kbd>
          </button>
        </header>
        <div className="dash-stats">
          {tiles.map((tile) => (
            <div className="dash-tile" key={tile.name}>
              <div className="dash-tile-top">
                <span className={`dash-ic ${tile.tone}${tile.tone === "work" && stats.working > 0 ? " spin" : ""}`}><Icon name={tile.icon} size="x" /></span>
                {tile.name}
              </div>
              <div className="dash-value">{tile.value}</div>
            </div>
          ))}
        </div>
        <div className="dash-columns">
          <div className="dash-main">
            <section aria-label="Běží právě teď">
              <Header label="Běží právě teď" count={running.length} />
              {running.length === 0 ? (
                <p className="dash-empty">Právě nic neběží.</p>
              ) : (
                <div className="dash-rows">
                  {running.map(({ thread, startedAt, blocked }) => {
                    const project = projects.find((p) => p.id === thread.projectId)?.name ?? "bez projektu"
                    const worker = threadWorker(ui?.view, ui?.workspace, thread)
                    return (
                      <button type="button" className="dash-run" key={thread.id} data-thread-id={thread.id} onClick={() => onSelect(thread.id)}>
                        <span className={`dash-ic ${blocked ? "wait" : "work spin"}`}><Icon name={blocked ? "hand" : "spinner"} size="s" /></span>
                        <span className="dash-run-text">
                          <span className="dash-run-title">{thread.title}</span>
                          <span className="dash-run-meta">{project} · {worker.name} · {providerName(thread.provider)}{blocked ? " · čeká na tebe" : ""}</span>
                        </span>
                        <span className={`dash-track${blocked ? " paused" : ""}`} role="presentation"><i /></span>
                        <time className="dash-time">{elapsed(startedAt, now)}</time>
                      </button>
                    )
                  })}
                </div>
              )}
            </section>
            <section aria-label="Projekty">
              <Header label="Projekty" count={summaries.length} />
              {summaries.length === 0 ? (
                <div className="dash-empty">
                  Zatím žádný projekt. Projekt je pojmenovaný odkaz na adresář, ve kterém agent pracuje.
                  <div>
                    <button type="button" className="btn pri" onClick={onAddProject}>
                      <Icon name="plus" size="s" />
                      Přidat projekt
                    </button>
                  </div>
                </div>
              ) : (
                <div className="dash-projects">
                  {summaries.map(({ project, working, snoozed, done, latest }) => {
                    const worker = latest ? threadWorker(ui?.view, ui?.workspace, latest) : undefined
                    return (
                      <button
                        type="button"
                        className="dash-project"
                        key={project.id}
                        disabled={!latest}
                        title={latest ? `Otevřít poslední vlákno: ${latest.title}` : "Projekt zatím nemá žádné vlákno"}
                        onClick={() => latest && onSelect(latest.id)}
                      >
                        <span className="dash-project-top">
                          <Icon name="folder" size="s" />
                          <span className="dash-project-text">
                            <span className="dash-project-name">{project.name}</span>
                            <span className="dash-project-path">{project.missing ? "adresář chybí" : project.path}</span>
                          </span>
                          {worker && <span className="dash-tag">{worker.name}</span>}
                        </span>
                        <span className="dash-project-stats">
                          <span className="dash-dot work">{working} working</span>
                          <span className="dash-dot snoozed">{snoozed} odloženo</span>
                          <span className="dash-dot done">{done} hotovo</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </section>
          </div>
          <aside className="dash-aside">
            <section aria-label="Workery">
              <Header label="Workery" count={workers.length} />
              {workers.length === 0 ? (
                <p className="dash-empty">Workspace nemá přiřazený worker.</p>
              ) : (
                <div className="dash-box">
                  {workers.map((worker) => {
                    const online = isOnline(worker, now)
                    const load = workerLoad(ui?.view, ui?.workspace, worker)
                    const providers = worker.providers.filter((p) => p.available).map((p) => p.name)
                    return (
                      <div className="dash-worker" key={worker.id}>
                        <i className={`dash-online${online ? "" : " off"}`} />
                        <span className="dash-worker-text">
                          <span className="dash-worker-name">{worker.name}</span>
                          <span className="dash-worker-meta">{[providers.join(", "), load > 0 ? `${load} ${threadWord(load)}` : ""].filter(Boolean).join(" · ") || (worker.local ? "lokální" : "vzdálený")}</span>
                        </span>
                        <span className={`dash-worker-state${online ? "" : " off"}`}>{online ? "online" : worker.local ? "vypnutý" : "offline"}</span>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
            <section aria-label="Aktivita dnes">
              <Header label="Aktivita dnes" />
              {activity.length === 0 ? (
                <p className="dash-empty">Dnes zatím žádná aktivita.</p>
              ) : (
                <ul className="dash-activity">
                  {activity.map((entry) => (
                    <li key={entry.id}>
                      <button type="button" onClick={() => onSelect(entry.thread.id)}>
                        <Icon name={activityIcon[entry.kind]} size="x" />
                        <span className="dash-activity-text">{activityText[entry.kind](entry.thread.title, entry.thread)}</span>
                        <time className="dash-time">{ago(entry.at, now)}</time>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </div>
      </div>
    </section>
  )
}
