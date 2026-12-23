import { basicSetup } from "codemirror"
import { Compartment, EditorState, type Extension } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { Icon } from "../Icon.tsx"
import { appTheme, highlighting, languageFor } from "./editor.ts"
import {
  activate,
  closeTab,
  dismissError,
  reloadTab,
  saveTab,
  showPanel,
  subscribeWorkbench,
  updateTab,
  workbenchOf,
  type Tab
} from "./store.ts"

/** A clean tab follows the file on disk, so edits made by the agent show up while the panel is open. */
const FOLLOW = 4000
const WIDTH_KEY = "ai-hub.browser-width"

export const useWorkbench = (threadId: string | undefined) =>
  useSyncExternalStore(subscribeWorkbench, () => workbenchOf(threadId))

const relativeTo = (root: string, path: string) => (path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path)

interface Props {
  readonly threadId: string
  /** The thread's folder: relative paths start here. */
  readonly root: string
  /** Shown while the Browser has the panel; the editor keeps its state meanwhile. */
  readonly hidden: boolean
  /** Browser/Files switch when both are open. */
  readonly switcher?: ReactNode
}

export function Workbench({ threadId, root, hidden, switcher }: Props) {
  const workbench = useWorkbench(threadId)
  const active = workbench.tabs.find((tab) => tab.path === workbench.active)
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const shown = useRef<string | undefined>(undefined)
  const language = useRef(new Compartment())
  const [cursor, setCursor] = useState({ line: 1, column: 1 })
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(WIDTH_KEY))
    return saved >= 320 && saved <= 1200 ? saved : 560
  })
  // The handlers inside the editor outlive renders; they read the current tab through this.
  const current = useRef({ threadId, root })
  current.current = { threadId, root }

  const save = () => {
    const editor = view.current
    const path = shown.current
    if (!editor || !path) return true
    void saveTab(current.current.threadId, current.current.root, path, editor.state.doc.toString())
    return true
  }

  const stateFor = (tab: Tab): EditorState => {
    const extensions: Extension[] = [
      basicSetup,
      appTheme,
      highlighting,
      language.current.of([]),
      keymap.of([{ key: "Mod-s", preventDefault: true, run: save }]),
      EditorView.updateListener.of((update) => {
        if (update.selectionSet || update.docChanged) {
          const head = update.state.selection.main.head
          const line = update.state.doc.lineAt(head)
          setCursor({ line: line.number, column: head - line.from + 1 })
        }
        if (!update.docChanged || !shown.current) return
        const path = shown.current
        const dirty = update.state.doc.toString() !== workbenchOf(current.current.threadId).tabs.find((item) => item.path === path)?.saved
        if (dirty !== workbenchOf(current.current.threadId).tabs.find((item) => item.path === path)?.dirty)
          updateTab(current.current.threadId, path, (item) => ({ ...item, dirty }))
      })
    ]
    return EditorState.create({ doc: tab.saved, extensions })
  }

  /** Puts a tab's text into the editor, loads its grammar and moves to the requested line. */
  const show = (tab: Tab, state: EditorState) => {
    const editor = view.current
    if (!editor) return
    editor.setState(state)
    shown.current = tab.path
    const head = state.selection.main.head
    const line = state.doc.lineAt(head)
    setCursor({ line: line.number, column: head - line.from + 1 })
    void languageFor(tab.path).then((support) => {
      if (support && shown.current === tab.path && view.current) view.current.dispatch({ effects: language.current.reconfigure(support) })
    })
    if (tab.reveal) {
      const target = state.doc.line(Math.min(Math.max(1, tab.reveal.line), state.doc.lines))
      const at = Math.min(target.from + Math.max(0, tab.reveal.column - 1), target.to)
      editor.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) })
      updateTab(threadId, tab.path, ({ reveal: _reveal, ...rest }) => rest)
    }
    if (!hidden) editor.focus()
  }

  // One editor for all tabs; the state of a hidden tab waits in the store.
  useEffect(() => {
    if (!host.current) return
    view.current = new EditorView({ parent: host.current })
    return () => {
      const editor = view.current
      const path = shown.current
      if (editor && path) updateTab(current.current.threadId, path, (tab) => ({ ...tab, state: editor.state }))
      editor?.destroy()
      view.current = null
      shown.current = undefined
    }
  }, [])

  useEffect(() => {
    const editor = view.current
    if (!editor) return
    if (shown.current && shown.current !== active?.path) {
      const leaving = shown.current
      const state = editor.state
      updateTab(threadId, leaving, (tab) => ({ ...tab, state }))
      shown.current = undefined
    }
    if (!active || active.unreadable) return
    if (shown.current === active.path) {
      if (active.reveal) show(active, editor.state)
      return
    }
    show(active, active.state ?? stateFor(active))
    // `show` and `stateFor` only read refs and the tab passed in.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.path, active?.reveal, active?.unreadable, threadId])

  // Follow the file on disk while the tab has no edits of its own.
  useEffect(() => {
    if (hidden || !active || active.dirty || active.unreadable) return
    const path = active.path
    const timer = setInterval(() => {
      void reloadTab(threadId, root, path).then((next) => {
        const editor = view.current
        if (!next || !editor || shown.current !== path) return
        const head = Math.min(editor.state.selection.main.head, next.saved.length)
        const state = stateFor(next)
        show(next, state.update({ selection: { anchor: head } }).state)
      }).catch(() => {})
    }, FOLLOW)
    return () => clearInterval(timer)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden, active?.path, active?.dirty, active?.unreadable, threadId, root])

  const close = (tab: Tab) => {
    if (tab.dirty && !confirm(`Zahodit neuložené změny v ${tab.name}?`)) return
    if (shown.current === tab.path) shown.current = undefined
    closeTab(threadId, tab.path)
  }

  const resolve = async (overwrite: boolean) => {
    const editor = view.current
    if (!active || !editor) return
    if (overwrite) {
      await saveTab(threadId, root, active.path, editor.state.doc.toString(), true)
      return
    }
    const next = await reloadTab(threadId, root, active.path, true).catch(() => undefined)
    if (next) show(next, stateFor(next))
  }

  const resize = (next: number) => {
    const bounded = Math.max(320, Math.min(1200, next))
    setWidth(bounded)
    localStorage.setItem(WIDTH_KEY, String(bounded))
  }

  return (
    <aside className="thread-browser workbench" aria-label="Soubory threadu" hidden={hidden} style={{ width }}>
      <div
        className="browser-resize"
        role="separator"
        aria-label="Šířka panelu"
        aria-orientation="vertical"
        tabIndex={0}
        aria-valuemin={320}
        aria-valuemax={1200}
        aria-valuenow={width}
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return
          event.preventDefault()
          resize(width + (event.key === "ArrowLeft" ? 20 : -20))
        }}
        onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(innerWidth - event.clientX)
        }}
      />
      <header className="browser-head">
        <Icon name="code" size="s" />
        <span title={active ? active.path : root}>{active ? relativeTo(root, active.path) : "Soubory"}</span>
        {switcher}
        <button type="button" className="icon-btn" aria-label="Zavřít soubory" title="Zavřít panel (taby zůstanou)" onClick={() => showPanel(threadId, false)}>
          <Icon name="x" size="s" />
        </button>
      </header>
      {workbench.tabs.length > 0 && (
        <div className="wb-tabs" role="tablist" aria-label="Otevřené soubory">
          {workbench.tabs.map((tab) => (
            <div key={tab.path} className="wb-tab" role="presentation" data-active={tab.path === workbench.active}>
              <button
                type="button"
                role="tab"
                aria-selected={tab.path === workbench.active}
                title={tab.path}
                onClick={() => activate(threadId, tab.path)}
                onAuxClick={(event) => {
                  if (event.button === 1) close(tab)
                }}
              >
                {tab.name}
              </button>
              <button type="button" className={`wb-tab-close${tab.dirty ? " dirty" : ""}`} aria-label={`Zavřít ${tab.name}${tab.dirty ? " (neuloženo)" : ""}`} onClick={() => close(tab)}>
                <span aria-hidden="true" className="wb-dot" />
                <Icon name="x" size="x" />
              </button>
            </div>
          ))}
        </div>
      )}
      {workbench.error && (
        <p className="browser-error wb-error" role="alert">
          {workbench.error}
          <button type="button" className="lnk" onClick={() => dismissError(threadId)}>zavřít</button>
        </p>
      )}
      {active?.conflict && (
        <div className="wb-conflict" role="alert">
          <span>Soubor mezitím změnil někdo jiný (třeba agent).</span>
          <button type="button" className="lnk" onClick={() => void resolve(false)}>Načíst z disku</button>
          <button type="button" className="lnk danger" onClick={() => void resolve(true)}>Přepsat mými změnami</button>
        </div>
      )}
      <div className="wb-editor" ref={host} hidden={!active || !!active.unreadable} />
      {!active && (
        <div className="browser-empty">
          <Icon name="code" />
          <p>{workbench.loading ? "Otevírám soubor…" : "Klikni na soubor v chatu a otevře se tady."}</p>
        </div>
      )}
      {active?.unreadable && (
        <div className="browser-empty">
          <Icon name="code" />
          <p>{active.unreadable === "large" ? "Soubor je na editor příliš velký (víc než 2 MB)." : "Binární soubor nejde v editoru zobrazit."}</p>
        </div>
      )}
      {active && !active.unreadable && (
        <footer className="wb-status">
          <span>{active.language ?? "text"}</span>
          <span>
            Ř {cursor.line}, sl {cursor.column}
          </span>
          <span className="grow" />
          <span className={active.dirty ? "wb-unsaved" : undefined}>{active.dirty ? "Neuloženo · Ctrl+S" : "Uloženo"}</span>
        </footer>
      )}
    </aside>
  )
}
