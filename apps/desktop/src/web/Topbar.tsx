import { useEffect, useRef, useState } from "react"
import type { Thread, UpdateThreadBody } from "../shared/schema.ts"
import { sectionOf } from "../shared/threads.ts"
import { Icon } from "./Icon.tsx"
import { anchorOf, Popover, type Anchor } from "./Popover.tsx"
import { SnoozeMenu, when } from "./SnoozeMenu.tsx"

interface Props {
  /** Absent in a new thread that is still a draft. */
  readonly thread: Thread | undefined
  /** What the bar says when no thread is open; a draft keeps "Nový thread". */
  readonly heading?: string
  readonly onRename: (title: string) => void
  readonly onOrganize: (thread: Thread, patch: UpdateThreadBody, label: string) => void
  readonly onHarness?: () => void
  /** Opens or closes the file panel (tree, editor, git). */
  readonly onFiles?: () => void
  /** Shrinks the chat into a floating window and goes back where you were. */
  readonly onMinimize?: () => void
  readonly filesOpen?: boolean
  readonly onDelete: (thread: Thread) => void
}

export function Topbar({ thread, heading, onRename, onOrganize, onDelete, onHarness, onFiles, filesOpen, onMinimize }: Props) {
  const [menu, setMenu] = useState<{ kind: "thread" | "snooze"; anchor: Anchor }>()
  const [renaming, setRenaming] = useState(false)
  const [now] = useState(Date.now)
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (renaming) field.current?.select()
  }, [renaming])

  const section = thread ? sectionOf(thread, now) : undefined
  const run = (patch: UpdateThreadBody, label: string) => {
    if (!thread) return
    setMenu(undefined)
    onOrganize(thread, patch, label)
  }

  return (
    <header className="top">
      <div className="crumb">
        {!thread ? (
          <span className="ttl">
            <span className={heading ? undefined : "muted"}>{heading ?? "Nový thread"}</span>
          </span>
        ) : renaming ? (
          <input
            ref={field}
            className="ttl rename"
            aria-label="Název threadu"
            defaultValue={thread.title}
            onBlur={(event) => {
              setRenaming(false)
              const next = event.target.value.trim()
              if (next && next !== thread.title) onRename(next)
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur()
              if (event.key === "Escape") {
                event.stopPropagation()
                event.currentTarget.value = thread.title
                event.currentTarget.blur()
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="ttl"
            aria-haspopup="menu"
            aria-expanded={menu?.kind === "thread"}
            onClick={(event) => setMenu({ kind: "thread", anchor: anchorOf(event.currentTarget) })}
          >
            <span>{thread.title}</span>
            <Icon name="chev-d" size="x" />
          </button>
        )}
      </div>
      {thread && menu?.kind === "thread" && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(undefined)} label="Thread">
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
            <button type="button" className="mi" onClick={() => menu && setMenu({ kind: "snooze", anchor: menu.anchor })}>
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
          <hr />
          {onHarness && (
            <button
              type="button"
              className="mi"
              onClick={() => {
                setMenu(undefined)
                onHarness()
              }}
            >
              <Icon name="settings" size="s" />
              Správa agenta
            </button>
          )}
          <button
            type="button"
            className="mi"
            onClick={() => {
              setMenu(undefined)
              setRenaming(true)
            }}
          >
            <Icon name="edit" size="s" />
            Přejmenovat
          </button>
          <button
            type="button"
            className="mi"
            onClick={() => {
              setMenu(undefined)
              void navigator.clipboard?.writeText(`${location.origin}/#${thread.id}`)
            }}
          >
            <Icon name="copy" size="s" />
            Zkopírovat odkaz
          </button>
          <hr />
          <button
            type="button"
            className="mi danger"
            onClick={() => {
              setMenu(undefined)
              onDelete(thread)
            }}
          >
            <Icon name="trash" size="s" />
            Smazat thread
          </button>
        </Popover>
      )}
      {thread && onFiles && (
        <button
          type="button"
          className={`icon-btn top-files${filesOpen ? " on" : ""}`}
          aria-label={filesOpen ? "Zavřít soubory" : "Soubory a git"}
          aria-pressed={filesOpen}
          title={filesOpen ? "Zavřít soubory" : "Soubory a git"}
          onClick={onFiles}
        >
          <Icon name="files-tree" size="s" />
        </button>
      )}
      {thread && onMinimize && (
        <button type="button" className="icon-btn top-minimize" aria-label="Zmenšit chat do okna" title="Zmenšit do okna" onClick={onMinimize}>
          <Icon name="shrink" size="s" />
        </button>
      )}
      {thread && menu?.kind === "snooze" && (
        <SnoozeMenu
          anchor={menu.anchor}
          onClose={() => setMenu(undefined)}
          onPick={(at) => run({ snoozeUntil: at }, `Snoozed do ${when(at)}`)}
        />
      )}
    </header>
  )
}
