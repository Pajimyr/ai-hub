import { basicSetup } from "codemirror"
import { getChunks, goToNextChunk, goToPreviousChunk, unifiedMergeView } from "@codemirror/merge"
import { Compartment, EditorState, type Extension } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { Icon } from "../Icon.tsx"
import { appTheme, highlighting, languageFor } from "./editor.ts"
import { FileTree, type TreeMode } from "./FileTree.tsx"
import { clickToDefinition, clientFor, definitionHint, fileUri, setDisplay } from "./lsp.ts"
import {
  activate,
  closeTab,
  dismissError,
  openFile,
  reloadTab,
  saveTab,
  setHunks,
  showPanel,
  subscribeWorkbench,
  updateTab,
  workbenchOf,
  workbenchRequest,
  type Tab
} from "./store.ts"

/** A clean tab follows the file on disk, so edits made by the agent show up while the panel is open. */
const FOLLOW = 4000
const WIDTH_KEY = "ai-hub.workbench-width"
/** The editor may take most of the window; the chat keeps the rest. */
const MAX_SHARE = 0.8
const maxWidth = () => Math.max(320, Math.round(innerWidth * MAX_SHARE))
const TREE_KEY = "ai-hub.workbench-tree"
/** The folder each thread's tree shows, kept while the panel closes and opens again. */
const treeRoots = new Map<string, string>()

interface HunkState {
  readonly path: string
  readonly base: "HEAD" | "index"
  readonly original?: string
  readonly error?: string
}
interface HunkPosition {
  readonly index: number
  readonly count: number
}

/** Which hunk the caret is in (or the last one before it), and how many there are. */
const hunkPosition = (state: EditorState): HunkPosition => {
  const chunks = getChunks(state)?.chunks ?? []
  const head = state.selection.main.head
  let index = 0
  for (const [at, chunk] of chunks.entries()) if (chunk.fromB <= head) index = at + 1
  return { index, count: chunks.length }
}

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
  const lsp = useRef(new Compartment())
  const merge = useRef(new Compartment())
  /** The base the editor shows hunks against, per file; refreshed while the tab is followed. */
  const originals = useRef(new Map<string, string>())
  const [hunk, setHunk] = useState<HunkState>()
  const [position, setPosition] = useState<HunkPosition>({ index: 0, count: 0 })
  const [tree, setTree] = useState<TreeMode | "">(() => {
    const saved = localStorage.getItem(TREE_KEY)
    return saved === "files" || saved === "git" || saved === "" ? saved : "files"
  })
  const [treeRoot, setTreeRootState] = useState(() => treeRoots.get(threadId) ?? root)
  const setTreeRoot = (next: string) => {
    treeRoots.set(threadId, next)
    setTreeRootState(next)
  }
  const showTree = (mode: TreeMode | "") => {
    setTree(mode)
    localStorage.setItem(TREE_KEY, mode)
  }
  /** Jumps to another file wait here until its tab is in the editor. */
  const waiting = useRef(new Map<string, ((view: EditorView | null) => void)[]>())
  const [server, setServer] = useState<{ path: string; state: "connecting" | "ready" | "none"; message?: string }>()
  const [cursor, setCursor] = useState({ line: 1, column: 1 })
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(WIDTH_KEY))
    return saved >= 320 ? Math.min(saved, maxWidth()) : 640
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
      lsp.current.of([]),
      merge.current.of([]),
      clickToDefinition,
      definitionHint,
      keymap.of([
        { key: "Mod-s", preventDefault: true, run: save },
        { key: "F7", preventDefault: true, run: goToNextChunk },
        { key: "Shift-F7", preventDefault: true, run: goToPreviousChunk }
      ]),
      EditorView.updateListener.of((update) => {
        if (update.selectionSet || update.docChanged || update.transactions.some((transaction) => transaction.reconfigured))
          setPosition(hunkPosition(update.state))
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
    setPosition(hunkPosition(state))
    applyHunks(tab)
    const head = state.selection.main.head
    const line = state.doc.lineAt(head)
    setCursor({ line: line.number, column: head - line.from + 1 })
    void languageFor(tab.path).then((support) => {
      if (support && shown.current === tab.path && view.current) view.current.dispatch({ effects: language.current.reconfigure(support) })
    })
    connect(tab.path)
    for (const resolve of waiting.current.get(tab.path) ?? []) resolve(editor)
    waiting.current.delete(tab.path)
    if (tab.reveal) {
      const target = state.doc.line(Math.min(Math.max(1, tab.reveal.line), state.doc.lines))
      const at = Math.min(target.from + Math.max(0, tab.reveal.column - 1), target.to)
      editor.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) })
      updateTab(threadId, tab.path, ({ reveal: _reveal, ...rest }) => rest)
    }
    if (!hidden) editor.focus()
  }

  /**
   * Shows the tab's changes against its git base as hunks, or leaves hunk mode. The base is fetched once
   * and then refreshed while the tab follows the disk.
   */
  const applyHunks = (tab: Tab, refresh = false) => {
    const editor = view.current
    if (!editor) return
    if (!tab.hunks) {
      setHunk(undefined)
      if (getChunks(editor.state)) editor.dispatch({ effects: merge.current.reconfigure([]) })
      return
    }
    const base = tab.hunks
    const key = `${base}:${tab.path}`
    const install = (original: string) => {
      const target = view.current
      if (!target || shown.current !== tab.path) return
      const changed = originals.current.get(key) !== original || !getChunks(target.state)
      originals.current.set(key, original)
      setHunk({ path: tab.path, base, original })
      if (!changed) return
      target.dispatch({
        effects: merge.current.reconfigure(
          unifiedMergeView({ original, mergeControls: false, gutter: true, syntaxHighlightDeletions: true, highlightChanges: true })
        )
      })
    }
    const known = originals.current.get(key)
    if (known !== undefined && !refresh) install(known)
    else setHunk((previous) => (previous?.path === tab.path && previous.base === base ? previous : { path: tab.path, base }))
    if (known !== undefined && !refresh) return
    void workbenchRequest(current.current.threadId, { op: "git-show", root: current.current.root, path: tab.path, ref: base }).then(
      (result) => install(result.content ?? ""),
      (error: unknown) => {
        if (shown.current === tab.path) setHunk({ path: tab.path, base, error: error instanceof Error ? error.message : String(error) })
      }
    )
  }

  const jump = (direction: 1 | -1) => {
    const editor = view.current
    if (!editor) return
    ;(direction === 1 ? goToNextChunk : goToPreviousChunk)(editor)
    editor.focus()
  }

  /** Attaches the tab to its language server; definitions, references, hover and errors come from there. */
  const connect = (path: string) => {
    const connection = clientFor(threadId, root, path, (message) => {
      setServer((previous) => (previous?.path === path ? { path, state: "none", message } : previous))
    })
    if (!connection) {
      setServer({ path, state: "none" })
      return
    }
    setServer({ path, state: "connecting" })
    void connection.client.then((client) => {
      const editor = view.current
      if (!editor || shown.current !== path) return
      editor.dispatch({ effects: lsp.current.reconfigure(client.plugin(fileUri(path), connection.language)) })
      setServer({ path, state: "ready" })
    }, () => {})
  }

  // A definition in another file opens it in a tab; the jump continues once the tab is shown.
  useEffect(() => {
    setDisplay(threadId, (path) => {
      const editor = view.current
      if (editor && shown.current === path) return Promise.resolve(editor)
      return new Promise((resolve) => {
        const list = waiting.current.get(path) ?? []
        list.push(resolve)
        waiting.current.set(path, list)
        setTimeout(() => resolve(null), 15_000)
        void openFile(threadId, root, path)
      })
    })
    return () => setDisplay(threadId, undefined)
  }, [threadId, root])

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

  // Opening a file moves the tree to the project it belongs to: its nearest git repository, or its
  // folder when it is outside the tree and not in any repository.
  const activePath = active?.path
  useEffect(() => {
    if (!activePath) return
    let live = true
    const folder = activePath.slice(0, activePath.lastIndexOf("/")) || "/"
    void workbenchRequest(threadId, { op: "git-status", root: folder }).then(
      (status) => {
        const shownRoot = treeRoots.get(threadId) ?? root
        const next = status.top ?? (activePath.startsWith(`${shownRoot}/`) ? shownRoot : folder)
        if (live && next !== shownRoot) setTreeRoot(next)
      },
      () => {}
    )
    return () => {
      live = false
    }
    // `setTreeRoot` only writes the map and state.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath, threadId, root])

  // Hunk mode switched on or off (or to another base) for the tab in the editor.
  useEffect(() => {
    if (active && shown.current === active.path) applyHunks(active)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.hunks])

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
      // The base moves too, e.g. when the agent stages or commits.
      const tab = workbenchOf(threadId).tabs.find((item) => item.path === path)
      if (tab?.hunks && shown.current === path) applyHunks(tab, true)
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
    const bounded = Math.max(320, Math.min(maxWidth(), next))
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
        aria-valuemax={maxWidth()}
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
        <button
          type="button"
          className={`icon-btn wb-tree-toggle${tree ? " on" : ""}`}
          aria-label={tree ? "Skrýt strom souborů" : "Zobrazit strom souborů"}
          aria-pressed={!!tree}
          title={tree ? "Skrýt strom souborů" : "Zobrazit strom souborů"}
          onClick={() => showTree(tree ? "" : "files")}
        >
          <Icon name="files-tree" size="s" />
        </button>
        {switcher}
        <button type="button" className="icon-btn" aria-label="Zavřít soubory" title="Zavřít panel (taby zůstanou)" onClick={() => showPanel(threadId, false)}>
          <Icon name="x" size="s" />
        </button>
      </header>
      <div className="wb-body">
      {tree && (
        <FileTree threadId={threadId} root={treeRoot} base={root} active={active?.path} mode={tree} onMode={showTree} onRoot={setTreeRoot} />
      )}
      <div className="wb-main">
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
      {active && !active.unreadable && hunk?.path === active.path && active.hunks && (
        <div className="wb-hunks" role="toolbar" aria-label="Hunky">
          <Icon name="diff" size="x" />
          <span className="wb-hunks-label">
            Hunky proti
          </span>
          <div className="side-switch" role="tablist" aria-label="Základ porovnání">
            <button type="button" role="tab" aria-selected={active.hunks === "HEAD"} title="Všechny necommitnuté změny" onClick={() => setHunks(threadId, active.path, "HEAD")}>
              HEAD
            </button>
            <button type="button" role="tab" aria-selected={active.hunks === "index"} title="Jen změny, které nejsou ve stage" onClick={() => setHunks(threadId, active.path, "index")}>
              indexu
            </button>
          </div>
          <span className="grow" />
          {hunk.error ? (
            <span className="wb-hunks-error">{hunk.error}</span>
          ) : hunk.original === undefined ? (
            <span className="wb-hunks-count">Načítám…</span>
          ) : (
            <>
              <span className="wb-hunks-count" aria-live="polite">
                {position.count === 0 ? "Žádné změny" : `Hunk ${Math.max(1, position.index)} / ${position.count}`}
              </span>
              <button type="button" className="icon-btn" aria-label="Předchozí hunk" title="Předchozí hunk (Shift+F7)" disabled={position.count === 0} onClick={() => jump(-1)}>
                <Icon name="up" size="x" />
              </button>
              <button type="button" className="icon-btn wb-down" aria-label="Další hunk" title="Další hunk (F7)" disabled={position.count === 0} onClick={() => jump(1)}>
                <Icon name="up" size="x" />
              </button>
            </>
          )}
          <button type="button" className="icon-btn" aria-label="Vypnout hunky" title="Vypnout hunky" onClick={() => setHunks(threadId, active.path, undefined)}>
            <Icon name="x" size="x" />
          </button>
        </div>
      )}
      <div className="wb-editor" ref={host} hidden={!active || !!active.unreadable} />
      {!active && (
        <div className="browser-empty">
          <Icon name="code" />
          <p>{workbench.loading ? "Otevírám soubor…" : tree ? "Vyber soubor ve stromu nebo klikni na soubor v chatu." : "Klikni na soubor v chatu a otevře se tady."}</p>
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
          {server?.path === active.path && (
            <span className={`wb-lsp ${server.state}`} title={server.message ?? (server.state === "ready" ? "Ctrl+klik nebo F12: definice · Shift+F12: reference · najetí myší: typ a dokumentace" : undefined)}>
              {server.state === "ready" ? "LSP" : server.state === "connecting" ? "LSP…" : "bez LSP"}
            </span>
          )}
          <span>
            Ř {cursor.line}, sl {cursor.column}
          </span>
          <span className="grow" />
          {!active.hunks && (
            <button type="button" className="wb-status-btn" title="Zobrazit změny souboru jako hunky (proti HEAD)" onClick={() => setHunks(threadId, active.path, "HEAD")}>
              <Icon name="diff" size="x" /> Hunky
            </button>
          )}
          <span className={active.dirty ? "wb-unsaved" : undefined}>{active.dirty ? "Neuloženo · Ctrl+S" : "Uloženo"}</span>
        </footer>
      )}
      </div>
      </div>
    </aside>
  )
}
