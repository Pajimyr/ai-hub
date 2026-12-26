import type { CommentTarget } from "./CodeComment.tsx"
import type { EditorState } from "@codemirror/state"
import { CONFLICT, type WorkbenchFile, type WorkbenchRequest, type WorkbenchResponse } from "../../shared/workbench.ts"
import { apiUrl } from "../workspace-api.ts"

export class WorkbenchRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

/** One operation on the machine where the thread's agent works. */
export const workbenchRequest = async <Op extends WorkbenchRequest["op"]>(
  threadId: string,
  request: Extract<WorkbenchRequest, { op: Op }>,
  signal?: AbortSignal
): Promise<Extract<WorkbenchResponse, { op: Op }>> => {
  const response = await fetch(apiUrl(`/api/threads/${encodeURIComponent(threadId)}/workbench`), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
    ...(signal ? { signal } : {})
  })
  const data = (await response.json().catch(() => ({}))) as { error?: string }
  if (!response.ok) throw new WorkbenchRequestError(response.status, data.error ?? `Chyba ${response.status}`)
  return data as Extract<WorkbenchResponse, { op: Op }>
}

export interface Tab {
  /** Absolute path on the worker; also the tab's identity. */
  readonly path: string
  readonly name: string
  readonly language: string | undefined
  /** Version of the content the editor started from; saving checks it is still the one on disk. */
  readonly version: string | null
  readonly saved: string
  readonly unreadable?: WorkbenchFile["unreadable"]
  /** The editor's state, kept while another tab is shown. */
  readonly state?: EditorState
  readonly dirty: boolean
  /** Set when a save found a newer file on disk. */
  readonly conflict?: boolean
  /** Hunk mode: the file is shown against HEAD or the index, with its changed hunks marked. */
  readonly hunks?: "HEAD" | "index"
  /** Where to put the caret once the tab is shown. */
  readonly reveal?: { readonly line: number; readonly column: number }
}

export interface ThreadWorkbench {
  readonly open: boolean
  readonly tabs: ReadonlyArray<Tab>
  readonly active: string | undefined
  readonly loading: boolean
  readonly error: string | undefined
  /** When a file was last asked for; the panel comes to the front then. */
  readonly focusAt: number
}

const EMPTY: ThreadWorkbench = { open: false, tabs: [], active: undefined, loading: false, error: undefined, focusAt: 0 }
const states = new Map<string, ThreadWorkbench>()
const listeners = new Set<() => void>()

export const workbenchOf = (threadId: string | undefined): ThreadWorkbench => (threadId && states.get(threadId)) || EMPTY
export const subscribeWorkbench = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const update = (threadId: string, change: (current: ThreadWorkbench) => ThreadWorkbench) => {
  states.set(threadId, change(workbenchOf(threadId)))
  for (const listener of listeners) listener()
}
export const updateTab = (threadId: string, path: string, change: (tab: Tab) => Tab) =>
  update(threadId, (current) => ({ ...current, tabs: current.tabs.map((tab) => (tab.path === path ? change(tab) : tab)) }))

const nameOf = (path: string) => path.split("/").at(-1) ?? path
const tabOf = (file: WorkbenchFile): Tab => ({
  path: file.path,
  name: nameOf(file.path),
  language: file.language,
  version: file.version,
  saved: file.content,
  dirty: false,
  ...(file.unreadable ? { unreadable: file.unreadable } : {})
})

/** "src/a.ts:12", "src/a.ts:12:5" and "src/a.ts#L12" point at a line. */
export const parseLocation = (reference: string) => {
  const match = /^(.*?)(?::(\d+)(?::(\d+))?|#L(\d+)(?:-L?\d+)?)$/.exec(reference)
  if (!match) return { path: reference }
  const line = Number(match[2] ?? match[4])
  return { path: match[1]!, reveal: { line, column: Number(match[3] ?? 1) } }
}

/** Opens (or switches to) a file in the thread's editor panel; `hunks` turns on hunk mode for it. */
export async function openFile(threadId: string, root: string, reference: string, hunks?: "HEAD" | "index") {
  const { path, reveal } = parseLocation(reference)
  update(threadId, (current) => ({ ...current, open: true, loading: true, error: undefined, focusAt: Date.now() }))
  try {
    const { file } = await workbenchRequest(threadId, { op: "read", root, path })
    update(threadId, (current) => {
      const existing = current.tabs.find((tab) => tab.path === file.path)
      const extra = { ...(reveal ? { reveal } : {}), ...(hunks ? { hunks } : {}) }
      const tabs = existing
        ? current.tabs.map((tab) => (tab.path === file.path ? { ...tab, ...extra } : tab))
        : [...current.tabs, { ...tabOf(file), ...extra }]
      return { ...current, tabs, active: file.path, loading: false }
    })
  } catch (error) {
    update(threadId, (current) => ({ ...current, loading: false, error: error instanceof Error ? error.message : String(error) }))
  }
}

export const setHunks = (threadId: string, path: string, hunks: "HEAD" | "index" | undefined) =>
  updateTab(threadId, path, ({ hunks: _hunks, ...tab }) => (hunks ? { ...tab, hunks } : tab))
/** Opening the panel also brings it in front of the Browser. */
export const showPanel = (threadId: string, open: boolean) =>
  update(threadId, (current) => ({ ...current, open, ...(open ? { focusAt: Date.now() } : {}) }))
export const activate = (threadId: string, path: string) => update(threadId, (current) => ({ ...current, active: path }))
export const dismissError = (threadId: string) => update(threadId, (current) => ({ ...current, error: undefined }))

export function closeTab(threadId: string, path: string) {
  update(threadId, (current) => {
    const index = current.tabs.findIndex((tab) => tab.path === path)
    const tabs = current.tabs.filter((tab) => tab.path !== path)
    const active = current.active === path ? (tabs[Math.min(index, tabs.length - 1)]?.path ?? undefined) : current.active
    return { ...current, tabs, active }
  })
}

/** Saves the editor's text over the version it loaded; a newer file on disk is reported, not overwritten. */
export async function saveTab(threadId: string, root: string, path: string, content: string, force = false) {
  const tab = workbenchOf(threadId).tabs.find((item) => item.path === path)
  if (!tab) return
  try {
    const version = force ? (await workbenchRequest(threadId, { op: "read", root, path })).file.version : tab.version
    const saved = await workbenchRequest(threadId, { op: "write", root, path, content, version })
    updateTab(threadId, path, (current) => ({ ...current, version: saved.version, saved: content, dirty: false, conflict: false }))
  } catch (error) {
    if (error instanceof WorkbenchRequestError && error.status === 409 && error.message === CONFLICT) {
      updateTab(threadId, path, (current) => ({ ...current, conflict: true }))
      return
    }
    update(threadId, (current) => ({ ...current, error: error instanceof Error ? error.message : String(error) }))
  }
}

/**
 * Takes the file as it is on disk now. Returns the new tab when the content changed, so the editor can
 * replace its document; an unsaved tab is left alone unless `discard` says to drop the edits.
 */
export async function reloadTab(threadId: string, root: string, path: string, discard = false): Promise<Tab | undefined> {
  const tab = workbenchOf(threadId).tabs.find((item) => item.path === path)
  if (!tab || (tab.dirty && !discard)) return undefined
  const { file } = await workbenchRequest(threadId, { op: "read", root, path })
  if (file.version === tab.version && !discard) return undefined
  // Hunk mode and a pending jump are read again now: they may have been switched while the file was loading.
  const now = workbenchOf(threadId).tabs.find((item) => item.path === path)
  if (!now || (now.dirty && !discard)) return undefined
  const next: Tab = { ...tabOf(file), ...(now.reveal ? { reveal: now.reveal } : {}), ...(now.hunks ? { hunks: now.hunks } : {}) }
  updateTab(threadId, path, () => next)
  return next
}

/**
 * A code comment the editor hands to a thread's chat composer (Space+c). App attaches the code and puts a reference in the draft.
 * Goes through a window event, not a list kept in this module, so a hot reload of either side cannot split them.
 */
type ChatNote = { readonly threadId: string; readonly target: CommentTarget; readonly note: string; readonly send: boolean }
const CHAT_NOTE = "ai-hub:chat-note"
export const sendToChat = (threadId: string, target: CommentTarget, note: string, send = false) => { window.dispatchEvent(new CustomEvent<ChatNote>(CHAT_NOTE, { detail: { threadId, target, note, send } })) }
export const onChatNote = (listener: (note: ChatNote) => void) => {
  const handle = (event: Event) => listener((event as CustomEvent<ChatNote>).detail)
  window.addEventListener(CHAT_NOTE, handle)
  return () => { window.removeEventListener(CHAT_NOTE, handle) }
}
