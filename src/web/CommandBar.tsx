import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Icon, type IconName } from "./Icon.tsx"

export interface Command {
  readonly id: string
  readonly label: string
  readonly icon: IconName
  /** Shown on the right, like "Ctrl+N". */
  readonly keys?: string
  /** More words it is found by. */
  readonly words?: string
  readonly run: () => void
}

const matches = (command: Command, query: string) => {
  const text = `${command.label} ${command.words ?? ""}`.toLocaleLowerCase()
  return query.toLocaleLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word))
}

/** Everything the keyboard can land on, in order: commands, then section headers and threads of the list. */
const ITEMS = ".cb-cmd, .cb-threads .sec-h, .cb-threads .row[data-thread-id], .cb-threads .more"

/**
 * Ctrl+T: one field for commands and threads. Empty, it lists the threads like the AI-Hub menu; typing filters
 * both; when nothing matches, it offers a new chat with the typed text, and asks which project to start it in.
 * Arrows or Ctrl+J/K move, Enter runs or opens (a thread as a chat window, Shift+Enter full size), Ctrl+S settles or un-settles a thread, Esc closes.
 */
export function CommandBar({ commands, query, onQuery, children, onClose, onFull, onSettle, projects, preferred, onCreate }: {
  readonly commands: ReadonlyArray<Command>
  readonly query: string
  readonly onQuery: (query: string) => void
  /** The thread list, filtered by the same query. */
  readonly children: ReactNode
  readonly onClose: () => void
  /** Shift+Enter on a thread: open it full size. */
  readonly onFull: (id: string) => void
  /** Ctrl+S on a thread: settle it, or un-settle a settled one. The bar stays open. */
  readonly onSettle: (id: string) => void
  /** Where a new chat can start. */
  readonly projects: ReadonlyArray<{ readonly id: string; readonly name: string }>
  /** The project picked first when asking where to start a new chat. */
  readonly preferred: string | undefined
  /** A new chat with this text in its composer, in the project (or none). */
  readonly onCreate: (text: string, projectId: string | undefined) => void
}) {
  const [active, setActive] = useState(0)
  /** The second step of a new chat: its text, while the project is picked. */
  const [creating, setCreating] = useState<string>()
  const [where, setWhere] = useState("")
  const [noThreads, setNoThreads] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const shown = commands.filter((command) => matches(command, query)).slice(0, query ? 8 : 5)

  const places = [{ id: undefined, name: "Bez projektu" }, ...projects]
    .filter((place) => place.name.toLocaleLowerCase().includes(where.trim().toLocaleLowerCase()))
  const offerNew = creating === undefined && query.trim() !== "" && shown.length === 0 && noThreads

  // Whether the thread list found anything is only known from what it rendered.
  useLayoutEffect(() => {
    const none = !box.current?.querySelector(".cb-threads .row[data-thread-id]")
    if (none !== noThreads) setNoThreads(none)
    // The list changes with what is typed (and with the threads it is given), not with anything this reads.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [query, children, creating, noThreads])

  const items = () => [...(box.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])]
  const ask = () => {
    setCreating(query.trim())
    setWhere("")
    const at = preferred ? projects.findIndex((project) => project.id === preferred) : -1
    setActive(at + 1)
  }
  // The highlight lives on the DOM, since the thread rows come from the sidebar.
  useEffect(() => {
    const all = items()
    for (const [at, item] of all.entries()) item.classList.toggle("cb-active", at === active)
    all[active]?.scrollIntoView?.({ block: "nearest" })
  })

  return (
    <div className="cb-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="cb" ref={box} role="dialog" aria-label="Command bar">
        <label className="cb-field">
          <Icon name="search" size="s" />
          <input
            autoFocus
            aria-label={creating === undefined ? "Příkaz nebo thread" : "Projekt"}
            placeholder={creating === undefined ? "Příkaz nebo thread…" : "Projekt…"}
            value={creating === undefined ? query : where}
            spellCheck={false}
            onChange={(event) => {
              if (creating === undefined) onQuery(event.target.value)
              else setWhere(event.target.value)
              setActive(0)
            }}
            onKeyDown={(event) => {
              const down = event.key === "ArrowDown" || (event.ctrlKey && (event.key === "j" || event.key === "n"))
              const up = event.key === "ArrowUp" || (event.ctrlKey && (event.key === "k" || event.key === "p"))
              if (down || up) {
                event.preventDefault()
                const count = items().length
                if (count) setActive((at) => (at + (down ? 1 : -1) + count) % count)
              } else if (event.key === "Enter") {
                event.preventDefault()
                const item = items()[active]
                const thread = item?.dataset.threadId
                if (thread && event.shiftKey) { onFull(thread); onClose() }
                else item?.click()
              } else if (event.ctrlKey && event.key.toLowerCase() === "s") {
                event.preventDefault()
                event.stopPropagation()
                const thread = items()[active]?.dataset.threadId
                if (thread) onSettle(thread)
              } else if (event.key === "Escape") {
                event.preventDefault()
                event.stopPropagation()
                // From picking a project, Esc goes back to the text.
                if (creating === undefined) onClose()
                else { setCreating(undefined); setActive(0) }
              }
            }}
          />
          <kbd>Esc</kbd>
        </label>
        {creating !== undefined ? (
          <div className="cb-list">
            <div className="cb-ask">Kde spustit nový chat <b>„{creating}“</b>?</div>
            <section className="cb-commands cb-places" aria-label="Projekty">
              {places.map((place) => (
                <button key={place.id ?? ""} type="button" className="cb-cmd" onMouseDown={(event) => event.preventDefault()} onClick={() => { onClose(); onCreate(creating, place.id) }}>
                  <Icon name={place.id ? "folder" : "edit"} size="s" />
                  <span>{place.name}</span>
                </button>
              ))}
              {places.length === 0 && <div className="cb-none">Žádný projekt tak nejmenuje</div>}
            </section>
          </div>
        ) : (
        <div className="cb-list">
          <div className="cb-threads">{children}</div>
          {offerNew && (
            <section className="cb-commands cb-new" aria-label="Nový chat">
              <button type="button" className="cb-cmd" onMouseDown={(event) => event.preventDefault()} onClick={ask}>
                <Icon name="edit" size="s" />
                <span>Nový chat: „{query.trim()}“</span>
                <kbd>Enter</kbd>
              </button>
            </section>
          )}
          {shown.length > 0 && (
            <section className="cb-commands" aria-label="Příkazy">
              {shown.map((command) => (
                <button key={command.id} type="button" className="cb-cmd" onMouseDown={(event) => event.preventDefault()} onClick={() => { onClose(); command.run() }}>
                  <Icon name={command.icon} size="s" />
                  <span>{command.label}</span>
                  {command.keys && <kbd>{command.keys}</kbd>}
                </button>
              ))}
            </section>
          )}
        </div>
        )}
      </div>
    </div>
  )
}
