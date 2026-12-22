import { useContext, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type RefObject, type ReactNode } from "react"
import type { Activity, Approval, ProjectInfo, Thread, UpdateThreadBody } from "../shared/schema.ts"
import { badgeOf, groupThreads, isRunning, sectionOf, type Badge, type Section } from "../shared/threads.ts"
import { WorkspaceContext } from "./workspace-context.ts"
import { DuchIcon } from "./DuchIcon.tsx"
import { Icon } from "./Icon.tsx"
import { anchorOf, Popover, pointAnchor, type Anchor } from "./Popover.tsx"
import { searchThreads } from "./search.ts"
import { threadWorker } from "./shell-data.ts"
import { SnoozeMenu, when } from "./SnoozeMenu.tsx"

export const folderName = (path: string) => path.split("/").filter(Boolean).at(-1) ?? "/"

const SETTLED_SHOWN = 10

const badgeLabel: Record<Badge, string> = {
  approval: "Čeká na schválení",
  question: "Otázka agenta",
  working: "Pracuje",
  failed: "Selhalo",
  woke: "Woke",
  done: "Dokončeno"
}

type Organize = (thread: Thread, patch: UpdateThreadBody, label: string) => void

interface Props {
  readonly workspaceFooter?: ReactNode
  readonly threads: ReadonlyArray<Thread>
  readonly projects: ReadonlyArray<ProjectInfo>
  readonly activity: Readonly<Record<string, Activity>>
  readonly approvals: Readonly<Record<string, ReadonlyArray<Approval>>>
  readonly selectedId: string | undefined
  readonly searchRef: RefObject<HTMLInputElement | null>
  readonly onSelect: (id: string) => void
  readonly onNewThread: (anchor: Anchor) => void
  readonly onOrganize: Organize
  readonly onSettings: () => void
  /** Leaves the open thread and shows the workspace dashboard. */
  readonly onDashboard: () => void
}

interface RowProps {
  readonly thread: Thread
  readonly section: Section
  readonly project: string
  readonly badge: Badge | undefined
  readonly activity: Activity | undefined
  readonly worker: string
  readonly localWorker: boolean
  readonly profile: string | undefined
  readonly now: number
  readonly selected: boolean
  /** One line instead of two: pinned, snoozed and settled rows of the boosted sidebar. */
  readonly compact: boolean
  readonly menuOpen: boolean
  readonly dragging: boolean
  readonly marked: boolean
  readonly snippet: string | undefined
  readonly onSelect: () => void
  readonly onSnooze: (anchor: Anchor) => void
  readonly onContext: (anchor: Anchor) => void
  readonly onOrganize: Organize
  readonly onDragStart: () => void
  readonly onDragEnd: () => void
  readonly onDropBefore: (event: DragEvent) => void
  readonly onDragOverRow: () => void
}

function ThreadRow({
  thread,
  section,
  project,
  badge,
  worker,
  localWorker,
  profile,
  now,
  selected,
  compact,
  menuOpen,
  dragging,
  marked,
  snippet,
  onSelect,
  onSnooze,
  onContext,
  onOrganize,
  onDragStart,
  onDragEnd,
  onDropBefore,
  onDragOverRow
}: RowProps) {
  const needs = badge === "approval" || badge === "question" || badge === "failed" || badge === "woke"
  const last = thread.messages.findLast((message) => message.role === "assistant")
  const working = badge === "working"
  const done = !working && last?.status === "done"
  const state = badge === "approval" || badge === "question" || badge === "failed" || badge === "woke" ? badge : working ? "working" : done ? "done" : "idle"
  const timestamp = working ? last?.createdAt ?? thread.updatedAt : done ? last.createdAt + (last.durationMs ?? 0) : thread.updatedAt
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000))
  const age = seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m` : seconds < 86400 ? `${Math.floor(seconds / 3600)}h` : `${Math.floor(seconds / 86400)}d`
  const initials = profile?.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase()
  const settle = (event: { stopPropagation: () => void }) => {
    event.stopPropagation()
    onOrganize(thread, { settled: true }, "Thread settled")
  }
  return (
    <div
      className={["row", compact && "compact", needs && "attn", menuOpen && "menuopen", dragging && "drag", marked && "ins"].filter(Boolean).join(" ")}
      data-thread-id={thread.id}
      role="button"
      tabIndex={0}
      draggable
      aria-current={selected ? "true" : undefined}
      title={[project, badge && badgeLabel[badge], thread.snoozedUntil ? `do ${when(thread.snoozedUntil)}` : ""]
        .filter(Boolean)
        .join(" · ")}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          onSelect()
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        onContext(pointAnchor(event))
      }}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move"
        event.dataTransfer.setData("text/plain", thread.id)
        onDragStart()
      }}
      onDragEnd={onDragEnd}
      onDragOver={() => section === "pinned" && onDragOverRow()}
      onDrop={onDropBefore}
    >
      {compact ? (
        <div className="main">
          {section === "pinned" && (
            <span className={`thread-state ${state}`}>
              <Icon name={state === "working" ? "loader" : state === "done" ? "check" : state === "failed" || state === "approval" ? "warn" : state === "idle" ? "circle-check" : "bell"} size="x" />
            </span>
          )}
          <span className="t">{thread.title}</span>
          {section === "pinned" && <span className="thread-pj">{project}</span>}
          <time className="thread-age">{section === "snoozed" && thread.snoozedUntil ? when(thread.snoozedUntil) : age}</time>
          {snippet && <span className="snippet">{snippet}</span>}
        </div>
      ) : (
      <div className="main">
        <div className="thread-title-line">
          <span className="t">{thread.title}</span>
          <span className={`thread-state ${state}`} title={working ? "Délka aktuálního běhu" : done ? "Čas od dokončení" : badge ? badgeLabel[badge] : undefined}>
            <time className="thread-age">{section === "snoozed" && thread.snoozedUntil ? when(thread.snoozedUntil) : age}</time>
            {state !== "idle" && <Icon name={state === "working" ? "loader" : state === "done" ? "check" : state === "failed" || state === "approval" ? "warn" : "bell"} size="x" />}
          </span>
        </div>
        <div className="thread-details">
          <span className="thread-project"><Icon name="folder" size="x" />{project}</span>
          <span aria-hidden="true">·</span>
          <span className="thread-worker" title={`Worker: ${worker}`}><Icon name={localWorker ? "monitor" : "server"} size="x" />{worker}</span>
          <span className="thread-provider">{thread.provider === "codex" ? "Codex" : thread.provider === "claude" ? "Claude" : thread.provider}</span>
          {initials && <span className="thread-profile" title={`Profil providera: ${profile}`}>{initials}</span>}
        </div>
        {snippet && <span className="snippet">{snippet}</span>}
      </div>
      )}
      <div className="slot">
        <span className="acts">
          {section === "settled" ? (
            <button
              type="button"
              className="icon-btn"
              title="Un-settle"
              aria-label={`Un-settle: ${thread.title}`}
              onClick={(event) => {
                event.stopPropagation()
                onOrganize(thread, { settled: false }, "Thread un-settled")
              }}
            >
              <Icon name="up" size="s" />
            </button>
          ) : section === "snoozed" ? (
            <button
              type="button"
              className="icon-btn"
              title="Wake thread"
              aria-label={`Wake: ${thread.title}`}
              onClick={(event) => {
                event.stopPropagation()
                onOrganize(thread, { snoozeUntil: null }, "Thread woken")
              }}
            >
              <Icon name="bell" size="s" />
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn"
              title="Snooze"
              aria-label={`Snooze: ${thread.title}`}
              onClick={(event) => {
                event.stopPropagation()
                onSnooze(anchorOf(event.currentTarget))
              }}
            >
              <Icon name="clock" size="s" />
            </button>
          )}
          {section !== "settled" && (
            <button
              type="button"
              className="icon-btn"
              title="Settle (Ctrl+Shift+S)"
              aria-label={`Settle: ${thread.title}`}
              onClick={settle}
            >
              <Icon name="check" size="s" />
            </button>
          )}
        </span>
      </div>
    </div>
  )
}

type Menu =
  | { readonly kind: "snooze"; readonly thread: Thread; readonly anchor: Anchor }
  | { readonly kind: "context"; readonly thread: Thread; readonly anchor: Anchor }

const verbFor = (from: Section, to: Section): string | undefined => {
  if (from === to) return to === "pinned" ? "Přeřadit" : undefined
  if (to === "pinned") return "Připnout"
  if (to === "settled") return "Settle"
  if (to === "active") return from === "pinned" ? "Odepnout" : from === "settled" ? "Un-settle" : "Wake"
  return undefined
}

const shelfKey = "ai-hub.shelves"
const readShelves = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem(shelfKey) ?? "{}") as Record<string, boolean>
  } catch {
    return {}
  }
}

export function Sidebar({
  workspaceFooter,
  threads,
  projects,
  activity,
  approvals,
  selectedId,
  searchRef,
  onSelect,
  onNewThread,
  onOrganize,
  onSettings,
  onDashboard
}: Props) {
  const ui = useContext(WorkspaceContext)
  const sidebarRef = useRef<HTMLElement>(null)
  const positions = useRef(new Map<string, { left: number; top: number; section: string }>())
  useLayoutEffect(() => {
    const nodes = sidebarRef.current?.querySelectorAll<HTMLElement>("[data-thread-id]")
    const next = new Map<string, { left: number; top: number; section: string }>()
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    nodes?.forEach((node) => {
      const id = node.dataset.threadId!
      const previous = positions.current.get(id)
      const rect = node.getBoundingClientRect()
      const target = { left: rect.left, top: rect.top, section: node.closest(".sec")?.className ?? "" }
      if (node.getAnimations?.().length) {
        const animation = node.getAnimations()[0]
        if (animation?.playState === "running") return
      }
      next.set(id, target)
      if (!reduced && previous && (previous.top !== target.top || previous.left !== target.left)) {
        let moving = node
        let layer: HTMLElement | undefined
        if (previous.section !== target.section && typeof node.animate === "function") {
          layer = document.createElement("div")
          layer.className = "sidebar sidebar-motion-layer"
          layer.setAttribute("aria-hidden", "true")
          Object.assign(layer.style, { position: "fixed", left: `${target.left}px`, top: `${target.top}px`, width: `${rect.width}px`, height: `${rect.height}px` })
          layer.append(node.cloneNode(true))
          document.body.append(layer)
          moving = layer
          node.style.visibility = "hidden"
        }
        const animation = moving.animate?.([
          { transform: `translate(${previous.left - target.left}px, ${previous.top - target.top}px)`, zIndex: 2 },
          { transform: "translate(0, 0)", zIndex: 2 }
        ], { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" })
        if (layer && animation) {
          const finish = () => { layer.remove(); node.style.removeProperty("visibility") }
          animation.addEventListener("finish", finish, { once: true })
          animation.addEventListener("cancel", finish, { once: true })
        }
      }
    })
    for (const [id, position] of positions.current) if (!next.has(id) && sidebarRef.current?.querySelector(`[data-thread-id="${id}"]`)) next.set(id, position)
    positions.current = next
  })
  const [query, setQuery] = useState("")
  const [shelves, setShelves] = useState<Record<string, boolean>>(readShelves)
  const [moreSettled, setMoreSettled] = useState(false)
  const [menu, setMenu] = useState<Menu>()
  const [drag, setDrag] = useState<string>()
  const [over, setOver] = useState<Section | undefined>()
  /** The pinned row a dragged thread would land in front of. */
  const [before, setBefore] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now)

  // Sections depend on the clock: a snooze ends without any event for the sidebar.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const projectName = (thread: Thread) =>
    (thread.projectId ? projects.find((p) => p.id === thread.projectId)?.name : undefined) ?? "bez projektu"

  const searching = query.trim() !== ""
  const hits = searchThreads(threads.filter((t) => t.messages.length > 0), query, projectName)
  const snippets = new Map(hits.map((h) => [h.thread.id, h.snippet]))
  const sections = groupThreads(hits.map((h) => h.thread), now, approvals)
  const total = threads.filter((t) => t.messages.length > 0).length

  const toggleShelf = (key: string) => {
    const next = { ...shelves, [key]: !(shelves[key] ?? key !== "settled") }
    setShelves(next)
    try {
      localStorage.setItem(shelfKey, JSON.stringify(next))
    } catch {
      // Private mode: the shelves just reset next time.
    }
  }

  const drop = (to: Section, event: DragEvent, beforeId: string | null) => {
    event.preventDefault()
    event.stopPropagation()
    const thread = threads.find((t) => t.id === drag)
    setDrag(undefined)
    setOver(undefined)
    setBefore(null)
    if (!thread) return
    const from = sectionOf(thread, now)
    if (from === to && to !== "pinned") return
    if (to === "pinned") onOrganize(thread, { pinned: true, before: beforeId }, from === "pinned" ? "Pořadí změněno" : "Thread pinned")
    else if (to === "settled") onOrganize(thread, { settled: true }, "Thread settled")
    else if (to === "active") {
      if (from === "pinned") onOrganize(thread, { pinned: false }, "Thread unpinned")
      else if (from === "settled") onOrganize(thread, { settled: false }, "Thread un-settled")
      else if (from === "snoozed") onOrganize(thread, { snoozeUntil: null }, "Thread woken")
    }
  }

  const dragged = drag ? threads.find((t) => t.id === drag) : undefined
  const draggedFrom = dragged ? sectionOf(dragged, now) : undefined

  const rows = (list: ReadonlyArray<Thread>, section: Section, compact = false) =>
    list.map((thread) => (
      <ThreadRow
        key={thread.id}
        thread={thread}
        section={section}
        project={projectName(thread)}
        badge={badgeOf(thread, approvals[thread.id] ?? [])}
        activity={activity[thread.id]}
        now={now}
        {...(() => {
          const { name, local, profile } = threadWorker(ui?.view, ui?.workspace, thread)
          return { worker: name, localWorker: local, profile }
        })()}
        selected={thread.id === selectedId}
        compact={compact}
        menuOpen={menu?.thread.id === thread.id}
        dragging={drag === thread.id}
        marked={section === "pinned" && drag !== undefined && before === thread.id && drag !== thread.id}
        snippet={snippets.get(thread.id)}
        onSelect={() => onSelect(thread.id)}
        onSnooze={(anchor) => setMenu({ kind: "snooze", thread, anchor })}
        onContext={(anchor) => setMenu({ kind: "context", thread, anchor })}
        onOrganize={onOrganize}
        onDragStart={() => setDrag(thread.id)}
        onDragEnd={() => {
          setDrag(undefined)
          setOver(undefined)
          setBefore(null)
        }}
        onDragOverRow={() => setBefore(thread.id)}
        onDropBefore={(event) => drop("pinned", event, thread.id)}
      />
    ))

  const droppable = (section: Section) => drag !== undefined && section !== "snoozed" && verbFor(draggedFrom ?? section, section) !== undefined

  const dropProps = (section: Section) => ({
    onDragOver: (event: DragEvent) => {
      if (!droppable(section)) return
      event.preventDefault()
      setOver(section)
      if (section === "pinned" && (event.target as HTMLElement).closest(".row") === null) setBefore(null)
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver((o) => (o === section ? undefined : o))
    },
    onDrop: (event: DragEvent) => drop(section, event, null)
  })

  const head = (section: Section, title: string, count?: number, shelf?: string) => {
    const verb = over === section && draggedFrom ? verbFor(draggedFrom, section) : undefined
    const inner = (
      <>
        {shelf && <Icon name={shelf === "working" ? "loader" : shelf === "snoozed" ? "clock" : shelf === "pinned" ? "pin" : "checks"} size="s" className={shelf === "working" ? "working-spinner" : undefined} />}
        <span>{title}</span>
        {verb && <span className="verb">{verb}</span>}
        {count !== undefined && <span className="n">{count}</span>}
        {shelf && <Icon name="chev-d" size="s" className="chev" />}
      </>
    )
    return shelf ? (
      <button type="button" className="sec-h" aria-expanded={searching || (shelves[shelf] ?? shelf !== "settled")} onClick={() => toggleShelf(shelf)}>
        {inner}
      </button>
    ) : (
      <div className="sec-h">{inner}</div>
    )
  }

  const shelf = (key: "pinned" | "working" | "snoozed" | "settled", title: string, list: ReadonlyArray<Thread>, section: Section) => {
    const dropping = key === "pinned" && list.length === 0 && drag !== undefined
    if (list.length === 0 && !dropping) return null
    const open = searching || dropping || (shelves[key] ?? key !== "settled")
    const cut = key === "settled" && !moreSettled && !searching && list.length > SETTLED_SHOWN
    const shown = cut ? list.slice(0, SETTLED_SHOWN) : list
    return (
      <section
        className={["sec shelf", `shelf-${key}`, open ? "" : "closed", droppable(section) ? "can" : "", over === section ? "over" : ""].filter(Boolean).join(" ")}
        {...(key === "working" || key === "snoozed" ? {} : dropProps(section))}
      >
        {head(section, title, list.length, key)}
        {open && (
          <div className="rows">
            {dropping && <div className="drop-ph">Přetáhni sem pro připnutí</div>}
            {rows(shown, section, key !== "working")}
            {cut && (
              <button type="button" className="more" onClick={() => setMoreSettled(true)}>
                Zobrazit další ({list.length - SETTLED_SHOWN})
              </button>
            )}
          </div>
        )}
      </section>
    )
  }

  // The boosted sidebar has no Active list: what runs is under Working (also while it waits for the user),
  // the rest is pinned, snoozed or settled, and everything else is reached by search or the dashboard.
  const results = searching ? sections.active.filter((t) => !isRunning(t)) : []
  const working = [...sections.working, ...sections.active.filter(isRunning)]
  const nothing = sections.pinned.length + results.length + working.length + sections.snoozed.length + sections.settled.length === 0

  return (
    <aside ref={sidebarRef} className="sidebar" aria-label="Thready">
      <div className="sb-head">
        {workspaceFooter ?? <div className="brand"><DuchIcon fast={false} size={22} />AI Hub</div>}
        <div className="sb-search-row">
          <label className="search">
            <Icon name="search" size="s" />
            <input
              ref={searchRef}
              type="search"
              aria-label="Hledat v threadech"
              placeholder="Hledat thready"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return
                event.stopPropagation()
                setQuery("")
              }}
            />
          </label>
          <button type="button" className="icon-btn sb-new" title="Nový thread (Ctrl+N)" aria-label="Nový thread" onClick={(event) => onNewThread(anchorOf(event.currentTarget))}><Icon name="edit" size="s" /></button>
        </div>
      </div>
      <nav className="scroll" aria-label="Thready workspace">
        {total === 0 ? (
          <p className="empty centered">
            Zatím žádné thready.
            <br />
            Začni novým threadem <kbd>Ctrl N</kbd>
          </p>
        ) : (
          <>
            {shelf("pinned", "Připnuté", sections.pinned, "pinned")}
            {results.length > 0 && (
              <section className="sec shelf shelf-results">
                <div className="sec-h"><Icon name="search" size="s" /><span>Výsledky</span><span className="n">{results.length}</span></div>
                <div className="rows">{rows(results, "active")}</div>
              </section>
            )}
            <div className="dock">
              {shelf("working", "Working", working, "active")}
              {shelf("snoozed", "Snoozed", sections.snoozed, "snoozed")}
              {shelf("settled", "Settled", sections.settled, "settled")}
            </div>
            {searching && nothing && <p className="empty">Nic nenalezeno pro „{query}“.</p>}
            {!searching && nothing && <p className="empty">Nic neběží ani není připnuté. Ostatní thready najdeš na dashboardu nebo přes <kbd>Ctrl K</kbd>.</p>}
          </>
        )}
      </nav>
      <div className="sb-account">
        <button type="button" className="account-profile" title={ui?.view.account.name ?? "Profil"} aria-label="Profil a nastavení účtu" onClick={onSettings}><Icon name="user" size="s" /></button>
        <button
          type="button"
          className="sb-dashboard"
          aria-current={selectedId === undefined ? "page" : undefined}
          title="Zpět na dashboard"
          onClick={onDashboard}
        >
          <Icon name="grid" size="s" />
          Dashboard
        </button>
        <button type="button" className="icon-btn sb-settings" aria-label="Nastavení" onClick={onSettings}><Icon name="settings" size="s" /></button>
      </div>
      {menu?.kind === "snooze" && (
        <SnoozeMenu
          anchor={menu.anchor}
          onClose={() => setMenu(undefined)}
          onPick={(at) => {
            onOrganize(menu.thread, { snoozeUntil: at }, `Snoozed do ${when(at)}`)
            setMenu(undefined)
          }}
        />
      )}
      {menu?.kind === "context" && (
        <ContextMenu
          thread={menu.thread}
          anchor={menu.anchor}
          onClose={() => setMenu(undefined)}
          onSnooze={(anchor) => setMenu({ kind: "snooze", thread: menu.thread, anchor })}
          onOrganize={onOrganize}
        />
      )}
    </aside>
  )
}

function ContextMenu({
  thread,
  anchor,
  onClose,
  onSnooze,
  onOrganize
}: {
  readonly thread: Thread
  readonly anchor: Anchor
  readonly onClose: () => void
  readonly onSnooze: (anchor: Anchor) => void
  readonly onOrganize: Organize
}) {
  const [now] = useState(Date.now)
  const section = sectionOf(thread, now)
  const run = (patch: UpdateThreadBody, label: string) => {
    onClose()
    onOrganize(thread, patch, label)
  }
  return (
    <Popover anchor={anchor} onClose={onClose} label="Thread">
      {section === "pinned" ? (
        <button type="button" className="mi" onClick={() => run({ pinned: false }, "Thread unpinned")}>
          <Icon name="pin" size="s" />
          Odepnout
        </button>
      ) : (
        <button type="button" className="mi" onClick={() => run({ pinned: true }, "Thread pinned")}>
          <Icon name="pin" size="s" />
          Připnout
        </button>
      )}
      {section === "snoozed" ? (
        <button type="button" className="mi" onClick={() => run({ snoozeUntil: null }, "Thread woken")}>
          <Icon name="bell" size="s" />
          Wake thread
        </button>
      ) : (
        <button type="button" className="mi" onClick={() => onSnooze(anchor)}>
          <Icon name="clock" size="s" />
          Snooze…
        </button>
      )}
      {section === "settled" ? (
        <button type="button" className="mi" onClick={() => run({ settled: false }, "Thread un-settled")}>
          <Icon name="up" size="s" />
          Un-settle thread
        </button>
      ) : (
        <button type="button" className="mi" onClick={() => run({ settled: true }, "Thread settled")}>
          <Icon name="check" size="s" />
          Settle thread
          <span className="kb">Ctrl ⇧ S</span>
        </button>
      )}
    </Popover>
  )
}

