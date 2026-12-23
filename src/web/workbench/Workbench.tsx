import { findReferences, jumpToDeclaration, jumpToDefinition, jumpToTypeDefinition } from "@codemirror/lsp-client"
import { getCM, Vim, vim } from "@replit/codemirror-vim"
import { basicSetup } from "codemirror"
import { getChunks, unifiedMergeView } from "@codemirror/merge"
import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react"
import { Icon } from "../Icon.tsx"
import { appTheme, highlighting, languageFor } from "./editor.ts"
import { FileIcon, FileTree, type TreeMode } from "./FileTree.tsx"
import { CodeComment, type CommentTarget } from "./CodeComment.tsx"
import { FuzzyFind } from "./FuzzyFind.tsx"
import { clickToDefinition, clientFor, definitionHint, fileUri, setDisplay } from "./lsp.ts"
import {
  activate,
  closeTab,
  dismissError,
  openFile,
  reloadTab,
  saveTab,
  sendToChat,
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

/** The diff against the git base, shown inline in the editor. */
const hunkView = (original: string) =>
  unifiedMergeView({ original, mergeControls: false, gutter: true, syntaxHighlightDeletions: true, highlightChanges: true })

/** Unchanged lines that still keep two changes in one hunk: git's three lines of context on each side. */
const HUNK_GAP = 6

/**
 * The hunks as git shows them: changes close together form one block, instead of one stop per changed line.
 * Positions are in the edited document.
 */
export const hunkBlocks = (state: EditorState): ReadonlyArray<{ readonly from: number; readonly to: number }> => {
  const chunks = getChunks(state)?.chunks ?? []
  const doc = state.doc
  const line = (pos: number) => doc.lineAt(Math.min(pos, doc.length)).number
  const blocks: Array<{ from: number; to: number }> = []
  for (const chunk of chunks) {
    const last = blocks.at(-1)
    if (last && line(chunk.fromB) - line(last.to) <= HUNK_GAP + 1) last.to = Math.max(last.to, chunk.toB)
    else blocks.push({ from: chunk.fromB, to: chunk.toB })
  }
  return blocks
}

/** Moves the caret to the start of the next (or previous) hunk block, wrapping around at the ends. */
const goToBlock = (view: EditorView, step: 1 | -1): boolean => {
  const { doc } = view.state
  const starts = hunkBlocks(view.state).map((block) => doc.lineAt(Math.min(block.from, doc.length)).from)
  if (starts.length === 0) return false
  const line = doc.lineAt(view.state.selection.main.head).from
  const at = step > 0
    ? starts.find((start) => start > line) ?? starts[0]!
    : starts.findLast((start) => start < line) ?? starts.at(-1)!
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }), userEvent: "select" })
  return true
}
const nextBlock = (view: EditorView) => goToBlock(view, 1)
const previousBlock = (view: EditorView) => goToBlock(view, -1)

/** Which hunk block the caret is in (or the last one before it), and how many there are. */
const hunkPosition = (state: EditorState): HunkPosition => {
  const blocks = hunkBlocks(state)
  const head = state.selection.main.head
  let index = 0
  for (const [at, block] of blocks.entries()) if (state.doc.lineAt(Math.min(block.from, state.doc.length)).from <= head) index = at + 1
  return { index, count: blocks.length }
}

export const useWorkbench = (threadId: string | undefined) =>
  useSyncExternalStore(subscribeWorkbench, () => workbenchOf(threadId))

const relativeTo = (root: string, path: string) => (path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path)

/** What `:w` and `:q` do in each editor; the vim commands are global, the editors are not. */
interface VimActions {
  readonly save: () => void
  readonly close: () => void
  /** Space+f: the fuzzy file finder. */
  readonly find: () => void
  /** hj / hk: the next or previous hunk, turning hunks on when they are off. */
  readonly hunk: (step: 1 | -1) => void
  /** Ctrl+J/K or Ctrl+↓/↑: the next or previous changed file in git. */
  readonly gitFile: (step: 1 | -1) => void
  /** Ctrl+L or Ctrl+→: over to the chat. */
  readonly toChat: () => void
  /** Space+h: hunk mode on (against HEAD) or off. */
  readonly toggleHunks: () => void
  /** Space+c: a comment on the current or selected lines, added to the chat's composer. */
  readonly comment: () => void
}
// Kept on the editor itself under a global symbol, so the commands still find it after a hot reload of this module.
const ACTIONS = Symbol.for("ai-hub.workbench.vimActions")
const actionsOf = (cm: unknown): VimActions | undefined => {
  const view = (cm as { cm6?: EditorView }).cm6 as (EditorView & { [ACTIONS]?: VimActions }) | undefined
  return view?.[ACTIONS]
}
Vim.defineEx("write", "w", (cm: unknown) => actionsOf(cm)?.save())
Vim.defineEx("quit", "q", (cm: unknown) => actionsOf(cm)?.close())
Vim.defineEx("wq", "wq", (cm: unknown) => { actionsOf(cm)?.save(); actionsOf(cm)?.close() })
Vim.defineEx("xit", "x", (cm: unknown) => { actionsOf(cm)?.save(); actionsOf(cm)?.close() })

type VimState = { insertMode?: boolean; visualMode?: boolean; inputState: { operator?: unknown; motion?: unknown; keyBuffer: unknown[]; prefixRepeat: unknown[] } }
const vimOf = (view: EditorView) => (getCM(view) as unknown as { state?: { vim?: VimState } } | null)?.state?.vim
/** Normal mode with nothing typed yet: no count, operator or half a command. */
const vimIdle = (view: EditorView) => {
  const state = vimOf(view)
  return !!state && !state.insertMode && !state.visualMode && !state.inputState.operator && !state.inputState.motion
    && state.inputState.keyBuffer.length === 0 && state.inputState.prefixRepeat.length === 0
}
/** Visual mode with nothing half typed: Space+c there comments on the selection. */
const vimVisualIdle = (view: EditorView) => {
  const state = vimOf(view)
  return !!state?.visualMode && !state.inputState.operator && state.inputState.keyBuffer.length === 0
}
const vimNormal = (view: EditorView) => { const state = vimOf(view); return !!state && !state.insertMode }

/**
 * Two-key commands vim itself cannot map over its own one-key ones (Space and h move the cursor):
 * after Space or h the editor waits briefly for f, j or k, and otherwise hands the key to vim as usual.
 * Also the Ctrl jumps: to the chat, and between changed files. Runs before vim, so vim never sees them.
 */
const pendingKeys = new WeakMap<EditorView, { readonly key: "<Space>" | "h"; readonly timer: ReturnType<typeof setTimeout> }>()
const WAIT = 350
const replay = (view: EditorView, key: string) => {
  const cm = getCM(view)
  if (cm) Vim.handleKey(cm, key, "user")
}
const editorKeys = Prec.highest(EditorView.domEventHandlers({
  keydown(event, view) {
    const actions = (view as EditorView & { [ACTIONS]?: VimActions })[ACTIONS]
    if (!actions || event.metaKey) return false
    const take = () => { event.preventDefault(); event.stopPropagation(); return true }
    if (event.ctrlKey && !event.altKey && !event.shiftKey) {
      const normal = vimNormal(view)
      if (event.key === "l" || (event.key === "ArrowRight" && normal)) { actions.toChat(); return take() }
      if (event.key === "j" || (event.key === "ArrowDown" && normal)) { actions.gitFile(1); return take() }
      if (event.key === "k" || (event.key === "ArrowUp" && normal)) { actions.gitFile(-1); return take() }
      return false
    }
    if (event.ctrlKey || event.altKey) return false
    const pending = pendingKeys.get(view)
    if (pending) {
      clearTimeout(pending.timer)
      pendingKeys.delete(view)
      if (pending.key === "<Space>" && event.key === "f") { actions.find(); return take() }
      if (pending.key === "<Space>" && event.key === "h") { actions.toggleHunks(); return take() }
      if (pending.key === "<Space>" && event.key === "c") { actions.comment(); return take() }
      if (pending.key === "h" && (event.key === "j" || event.key === "k")) { actions.hunk(event.key === "j" ? 1 : -1); return take() }
      replay(view, pending.key)
      return false
    }
    if ((event.key === " " || event.key === "h") && (vimIdle(view) || (event.key === " " && vimVisualIdle(view)))) {
      const key = event.key === " " ? "<Space>" : "h"
      pendingKeys.set(view, { key, timer: setTimeout(() => { pendingKeys.delete(view); replay(view, key) }, WAIT) })
      return take()
    }
    return false
  }
}))

// Language-server jumps with the usual vim keys: gd definition, gD declaration, gy type, gr references.
const lspJumps: ReadonlyArray<readonly [string, string, (view: EditorView) => boolean]> = [
  ["gd", "lspDefinition", jumpToDefinition],
  ["gD", "lspDeclaration", jumpToDeclaration],
  ["gy", "lspTypeDefinition", jumpToTypeDefinition],
  ["gr", "lspReferences", findReferences]
]
for (const [keys, name, command] of lspJumps) {
  Vim.defineAction(name, (cm: unknown) => { const view = (cm as { cm6?: EditorView }).cm6; if (view) command(view) })
  Vim.mapCommand(keys, "action", name, {}, { context: "normal" })
}

interface Props {
  readonly threadId: string
  /** The thread's folder: relative paths start here. */
  readonly root: string
  /** Shown while the Browser has the panel; the editor keeps its state meanwhile. */
  readonly hidden: boolean
  /** Browser/Files switch when both are open. */
  readonly switcher?: ReactNode
  /** Playing the close animation before unmounting. */
  readonly closing?: boolean
}

export function Workbench({ threadId, root, hidden, switcher, closing = false }: Props) {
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
  const current = useRef({ threadId, root, treeRoot: root })
  // The handlers inside the editor outlive renders; they read the current thread and folders through this.
  current.current = { threadId, root, treeRoot }
  const [finding, setFinding] = useState(false)
  const [commenting, setCommenting] = useState<CommentTarget>()
  /** A short "added to the chat" confirmation after Space+c. */
  const [noted, setNoted] = useState(0)
  useEffect(() => {
    if (noted === 0) return
    const timer = setTimeout(() => setNoted(0), 1600)
    return () => clearTimeout(timer)
  }, [noted])
  // The panel's own normal mode (tree and empty editor): `:` commands, Space+f, j/k through the rows.
  const [panelCommand, setPanelCommand] = useState<string>()
  const [panelNotice, setPanelNotice] = useState("")
  const leader = useRef(false)

  const save = () => {
    const editor = view.current
    const path = shown.current
    if (!editor || !path) return true
    void saveTab(current.current.threadId, current.current.root, path, editor.state.doc.toString())
    return true
  }

  const stateFor = (tab: Tab): EditorState => {
    const extensions: Extension[] = [
      // Our two-key and Ctrl commands, then vim, so both win over the default keymap; ":w" saves and ":q" closes the tab.
      editorKeys,
      vim({ status: true }),
      basicSetup,
      appTheme,
      highlighting,
      language.current.of([]),
      lsp.current.of([]),
      // A tab in hunk mode whose base is known starts with the diff in, so a reload from disk does not flash it off.
      merge.current.of(tab.hunks && originals.current.has(`${tab.hunks}:${tab.path}`) ? hunkView(originals.current.get(`${tab.hunks}:${tab.path}`)!) : []),
      clickToDefinition,
      definitionHint,
      keymap.of([
        { key: "Mod-s", preventDefault: true, run: save },
        // Ctrl+T is the app's command bar, not the editor's "swap two letters".
        { key: "Mod-t", run: () => true },
        { key: "F7", preventDefault: true, run: nextBlock },
        { key: "Shift-F7", preventDefault: true, run: previousBlock }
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
        effects: merge.current.reconfigure(hunkView(original))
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
    ;(direction === 1 ? nextBlock : previousBlock)(editor)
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
    const created = new EditorView({ parent: host.current })
    view.current = created
    Object.assign(created, { [ACTIONS]: {
      save: () => { save() },
      find: () => setFinding(true),
      hunk: (step) => {
        const go = () => (step > 0 ? nextBlock(created) : previousBlock(created))
        if (getChunks(created.state)) { go(); return }
        const path = shown.current
        if (!path) return
        // Hunks were off: turn them on against HEAD and jump once they are in.
        setHunks(current.current.threadId, path, "HEAD")
        let tries = 40
        const wait = () => {
          if (getChunks(created.state)) go()
          else if (tries-- > 0) setTimeout(wait, 50)
        }
        wait()
      },
      gitFile: (step) => {
        const { threadId: thread, treeRoot: folder } = current.current
        const here = shown.current
        void workbenchRequest(thread, { op: "git-status", root: here ? here.slice(0, here.lastIndexOf("/")) || folder : folder }).then((status) => {
          // The same order as in the Git list: staged first, then the rest; deleted files cannot be opened.
          const entries = [
            ...status.files.filter((file) => file.staged !== " " && file.staged !== "?" && file.staged !== "D").map((file) => ({ path: file.path, base: "HEAD" as const })),
            ...status.files.filter((file) => file.unstaged !== " " && file.unstaged !== "D").map((file) => ({ path: file.path, base: "index" as const }))
          ]
          if (entries.length === 0) return
          const at = entries.findIndex((entry) => entry.path === here && entry.base === workbenchOf(thread).tabs.find((tab) => tab.path === here)?.hunks)
          const from = at >= 0 ? at : entries.findIndex((entry) => entry.path === here)
          const next = entries[from < 0 ? (step > 0 ? 0 : entries.length - 1) : (from + step + entries.length) % entries.length]!
          void openFile(thread, status.top ?? folder, next.path, next.base)
        }, () => {})
      },
      toChat: () => document.querySelector<HTMLElement>("main.thread-main")?.focus({ preventScroll: true }),
      toggleHunks: () => {
        const path = shown.current
        if (!path) return
        const on = workbenchOf(current.current.threadId).tabs.find((tab) => tab.path === path)?.hunks
        setHunks(current.current.threadId, path, on ? undefined : "HEAD")
      },
      comment: () => {
        const path = shown.current
        if (!path) return
        const { doc, selection } = created.state
        const range = selection.main
        const first = doc.lineAt(range.from)
        // A selection ending at the start of a line (as linewise visual mode leaves it) stops on the line before.
        const last = doc.lineAt(range.to > range.from && doc.lineAt(range.to).from === range.to ? range.to - 1 : range.to)
        const tab = workbenchOf(current.current.threadId).tabs.find((open) => open.path === path)
        setCommenting({ path, from: first.number, to: last.number, code: doc.sliceString(first.from, last.to), language: tab?.language })
      },
      close: () => {
        if (!shown.current) return
        closeTab(current.current.threadId, shown.current)
        // The last tab gone, focus goes back to the chat, where the next ":q" closes the editor and then the chat.
        if (workbenchOf(current.current.threadId).tabs.length === 0) document.querySelector<HTMLElement>("main.thread-main")?.focus({ preventScroll: true })
      }
    } satisfies VimActions })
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

  const runPanel = (text: string) => {
    setPanelCommand(undefined)
    const name = text.trim()
    if (name === "q" || name === "q!" || name === "quit" || name === "close") {
      showPanel(threadId, false)
      document.querySelector<HTMLElement>("main.thread-main")?.focus({ preventScroll: true })
    } else if (name) setPanelNotice(`Neznámý příkaz :${name} (umím :q)`)
  }
  /** Keys in the panel outside the editor and text fields: vim-like normal mode for the tree. */
  const onPanelKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement
    if (event.defaultPrevented || event.metaKey || target.closest(".cm-editor, .wb-fuzzy, .vim-cmd") || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
    const actions = (view.current as (EditorView & { [ACTIONS]?: VimActions }) | null)?.[ACTIONS]
    const take = () => { event.preventDefault(); event.stopPropagation() }
    const key = event.key
    if (event.ctrlKey) {
      if (event.altKey || event.shiftKey) return
      if (key === "l" || key === "ArrowRight") { take(); actions?.toChat() }
      else if (key === "j" || key === "ArrowDown") { take(); actions?.gitFile(1) }
      else if (key === "k" || key === "ArrowUp") { take(); actions?.gitFile(-1) }
      return
    }
    if (event.altKey) return
    if (leader.current) {
      leader.current = false
      if (key === "f") { take(); setFinding(true); return }
    }
    if (key === " ") {
      // Space waits for f; on its own it does nothing here (it would press the focused row).
      take()
      leader.current = true
      setTimeout(() => { leader.current = false }, 600)
    } else if (key === "j" || key === "k") {
      take()
      const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(".wb-tree-row:not(:disabled)")]
      const at = rows.indexOf(document.activeElement as HTMLElement)
      const next = rows[at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + (key === "j" ? 1 : -1)))]
      next?.focus()
      next?.scrollIntoView?.({ block: "nearest" })
    } else if (key === ":") {
      take()
      setPanelNotice("")
      setPanelCommand("")
    } else if (key === "i" && active) {
      take()
      view.current?.focus()
    } else if (key === "Escape") take()
  }

  return (
    <aside className={`thread-browser workbench${closing ? " closing" : ""}`} inert={closing} aria-label="Soubory threadu" hidden={hidden} style={{ width }} tabIndex={-1} onKeyDown={onPanelKey}>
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
          resize(width + (event.key === "ArrowRight" ? 20 : -20))
        }}
        onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(event.clientX - event.currentTarget.parentElement!.getBoundingClientRect().left)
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
      {noted !== 0 && <div className="wb-noted" role="status">{noted < 0 ? "Komentář odeslán" : "Komentář přidán do chatu"}</div>}
      {commenting && (
        <CodeComment
          target={commenting}
          onAdd={(note, send) => {
            sendToChat(threadId, commenting, note, send)
            setCommenting(undefined)
            setNoted(send ? -Date.now() : Date.now())
            view.current?.focus()
          }}
          onClose={() => {
            setCommenting(undefined)
            view.current?.focus()
          }}
        />
      )}
      {finding && (
        <FuzzyFind
          threadId={threadId}
          root={treeRoot}
          onOpen={(path) => {
            setFinding(false)
            void openFile(threadId, treeRoot, path).then(() => view.current?.focus())
          }}
          onClose={() => {
            setFinding(false)
            view.current?.focus()
          }}
        />
      )}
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
                <FileIcon name={tab.name} />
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
      {/* The editor shows its own vim line; without an open file the panel shows this one. */}
      {!active && (
        <div className="vim-line" aria-live="polite">
          {panelCommand !== undefined ? (
            <label className="vim-cmd">
              <span aria-hidden="true">:</span>
              <input
                autoFocus
                aria-label="Příkaz"
                value={panelCommand}
                spellCheck={false}
                onChange={(event) => setPanelCommand(event.target.value)}
                onBlur={() => setPanelCommand(undefined)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); runPanel(panelCommand) }
                  else if (event.key === "Escape" || (event.key === "Backspace" && panelCommand === "")) { event.preventDefault(); event.stopPropagation(); setPanelCommand(undefined) }
                }}
              />
            </label>
          ) : (
            <>
              <span className="vim-mode normal">NORMAL</span>
              <span className="vim-notice">{panelNotice || "Space f najít · j/k pohyb · Enter otevřít · Ctrl+J/K změny · Ctrl+L chat · :q zavřít"}</span>
            </>
          )}
        </div>
      )}
    </aside>
  )
}
