import { useEffect, useState, type ReactNode } from "react"
import type { Approval, ProjectInfo, Settings, Thread } from "../shared/schema.ts"
import { badgeOf, isDraft } from "../shared/threads.ts"
import { formatRelativeTime } from "./format.ts"
import { Icon } from "./Icon.tsx"

export function NewThread({ threads, projects, approvals, sendKey, onSelect, onStart, composer }: {
  threads: ReadonlyArray<Thread>
  projects: ReadonlyArray<ProjectInfo>
  approvals: Readonly<Record<string, ReadonlyArray<Approval>>>
  sendKey: Settings["sendKey"]
  onSelect: (id: string) => void
  onStart?: (text: string, projectId: string | undefined) => void
  composer?: ReactNode
}) {
  const [text, setText] = useState("")
  const [projectId, setProjectId] = useState("")
  const recent = threads.filter(thread => !isDraft(thread)).toSorted((a, b) => b.updatedAt - a.updatedAt).slice(0, 3)
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.isComposing || document.querySelector("dialog[open]")) return
      const thread = recent[Number(event.key) - 1]
      if (thread) { event.preventDefault(); onSelect(thread.id) }
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [recent, onSelect])
  const send = () => { if (text.trim()) onStart?.(text.trim(), projectId || undefined) }
  return (
    <section className="new-thread" aria-label="Nový thread">
      <div className="new-thread-column">
        <header><h1>Na čem budeme pracovat?</h1><p>Popiš úkol, nebo pokračuj v rozdělané práci.</p></header>
        {composer ?? <div>
          <div className="composer-context">
            <Icon name="folder" size="x" />
            <select aria-label="Projekt nového threadu" value={projectId} onChange={event => setProjectId(event.target.value)}>
              <option value="">Bez projektu</option>
              {projects.filter(project => !project.missing && project.archivedAt === undefined).map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </div>
          <form className="composer start-composer" onSubmit={event => { event.preventDefault(); send() }}>
            <textarea aria-label="Zadání nového threadu" placeholder="Zeptej se na cokoli, nebo napiš / pro příkazy" value={text} onChange={event => setText(event.target.value)} onKeyDown={event => {
              if (event.key === "Enter" && (sendKey === "enter" ? !event.shiftKey : event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); send() }
            }} />
            <div className="composer-keys"><span>{sendKey === "enter" ? "Enter" : "Ctrl+Enter"} odeslat</span><span>Shift+Enter nový řádek</span><span>/ příkazy</span><span>@ soubory</span><span># issues</span><button type="submit" className="send" aria-label="Začít thread" disabled={!text.trim()}><Icon name="up" size="s" /></button></div>
          </form>
        </div>}
        {recent.length > 0 && <div className="recent-threads">
          <div className="recent-heading"><span>Pokračovat</span><kbd>Alt + 1–3</kbd></div>
          {recent.map((thread, index) => {
            const badge = badgeOf(thread, approvals[thread.id] ?? [])
            return <button type="button" className="recent-thread" key={thread.id} onClick={() => onSelect(thread.id)}>
              <i className={`thread-status ${badge ?? "idle"}`} /><span className="recent-title">{thread.title}</span><span className="recent-project">{projects.find(project => project.id === thread.projectId)?.name ?? "bez projektu"}</span>
              {badge && <span className={`recent-state ${badge}`}>{({ approval: "čeká na schválení", question: "čeká na odpověď", working: "pracuje", failed: "selhalo", done: "hotovo", woke: "woke" })[badge]}</span>}
              <time className="recent-age">{formatRelativeTime(thread.updatedAt)}</time><kbd>{index + 1}</kbd>
            </button>
          })}
        </div>}
      </div>
    </section>
  )
}
