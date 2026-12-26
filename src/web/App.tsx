"use client"

import { HarnessDialog } from "./HarnessDialog.tsx"
import { Icon } from "./Icon.tsx"
import { ThreadBrowser, useThreadBrowser } from "./ThreadBrowser.tsx"
import { onChatNote, showPanel, workbenchOf } from "./workbench/store.ts"
import { commentFile, commentName } from "./workbench/CodeComment.tsx"
import { attachmentRef, referencedNames } from "../shared/attachment-refs.ts"
import { useWorkbench, Workbench } from "./workbench/Workbench.tsx"

import { NewThread } from "./NewThread.tsx"

import { useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "../shared/limits.ts"
import type { Approval, Attachment, IssueRef, Thread, UpdateThreadBody } from "../shared/schema.ts"
import { badgeOf, organizing, sectionOf, isDraft as isDraftThread } from "../shared/threads.ts"
import { api } from "./api.ts"
import { InlineApprovals, QuestionBanner } from "./Approvals.tsx"
import { Composer } from "./Composer.tsx"
import { ConfirmDialog } from "./ConfirmDialog.tsx"
import { ChatWindow } from "./ChatWindow.tsx"
import { CommandBar, type Command } from "./CommandBar.tsx"
import { closeChatWindow, neighbour, openChatWindow, raiseChatWindow, resizeChatWindow, stepChatWindow, useChatWindows, type Direction } from "./chatWindows.ts"
import { AutomationPage } from "./AutomationPage.tsx"
import { Dashboard } from "./Dashboard.tsx"
import { FolderDialog } from "./FolderDialog.tsx"
import { Messages } from "./Messages.tsx"
import { ModeChip, ModelChip, confirmFull } from "./Pickers.tsx"
import type { Anchor } from "./Popover.tsx"
import { ProjectMenu } from "./ProjectMenu.tsx"
import { SettingsModal } from "./SettingsModal.tsx"
import { Sidebar } from "./Sidebar.tsx"
import { useSidebarPanel } from "./sidebarPanel.ts"
import { isRunning, useServerState } from "./state.ts"
import { WorkspaceStatusBar } from "./StatusBar.tsx"
import { Topbar } from "./Topbar.tsx"
import { mentioned } from "./triggers.ts"
import { useExit } from "./useExit.ts"
import { useVim } from "./useVim.tsx"
import { WorkspaceContext } from "./workspace-context.ts"

type ChatField = { readonly current: HTMLTextAreaElement | null }

type ByThread<A> = Readonly<Record<string, A | undefined>>

interface Outgoing {
  readonly text: string
  readonly attachments: ReadonlyArray<Attachment>
  readonly issues: ReadonlyArray<IssueRef>
}

interface Toast {
  readonly id: number
  readonly label: string
  readonly undo: () => void
}

/** Focuses an element as soon as it is on the page, so the next key goes to the chat just shown. */
const focusSoon = (selector: string, tries = 20) => {
  const node = document.querySelector<HTMLElement>(selector)
  if (node) node.focus({ preventScroll: true })
  else if (tries > 0) setTimeout(() => focusSoon(selector, tries - 1), 25)
}

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)

export function App({ remote = false, workspaceSettingsRequested = false, onWorkspaceSettingsClose, workspaceFooter }: { remote?: boolean; workspaceSettingsRequested?: boolean; onWorkspaceSettingsClose?: () => void; workspaceFooter?: ReactNode }) {
  const state = useServerState()
  const [wanted, setSelectedId] = useState(() => location.hash.slice(1) || undefined)
  const [automationOpen, setAutomationOpen] = useState(() => new URLSearchParams(location.search).get("view") === "automation" && !location.hash)
  const [automationDirty, setAutomationDirty] = useState(false)
  const [leaveAutomation, setLeaveAutomation] = useState<{ threadId?: string }>()
  const [drafts, setDrafts] = useState<ByThread<string>>({})
  const [files, setFiles] = useState<ByThread<ReadonlyArray<Attachment>>>({})
  const [uploading, setUploading] = useState<ByThread<number>>({})
  const [queued, setQueued] = useState<ByThread<Outgoing>>({})
  /** Issues picked with "#" for each draft. */
  const [picked, setPicked] = useState<ByThread<ReadonlyArray<IssueRef>>>({})
  const panel = useSidebarPanel()
  const hidePanel = panel.hide
  const ui = useContext(WorkspaceContext)
  const [harnessThreadId, setHarnessThreadId] = useState<string>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [commandBar, setCommandBar] = useState(false)
  const [commandQuery, setCommandQuery] = useState("")
  const [folder, setFolder] = useState<"add" | "find">()
  const [newMenu, setNewMenu] = useState<Anchor>()
  const [deleting, setDeleting] = useState<Thread>()
  const [risk, setRisk] = useState<() => void>()
  const [toast, setToast] = useState<Toast>()
  const [composerHeight, setComposerHeight] = useState(120)
  const [error, setError] = useState<string>()
  const input = useRef<HTMLTextAreaElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const composerBox = useRef<HTMLDivElement | null>(null)

  const { settings, harnesses, projects } = state
  // A link to a thread that is gone (a draft that was dropped) leads nowhere.
  const selectedId = state.loaded && wanted && !state.threads[wanted] ? undefined : wanted
  const thread: Thread | undefined = selectedId ? state.threads[selectedId] : undefined
  const browser = useThreadBrowser(thread?.id)
  // The Browser and the file editor share the panel on the right; with both open a switch picks one.
  const workbench = useWorkbench(thread?.id)
  const browserOpen = !!browser.state?.open
  const [side, setSide] = useState<"browser" | "files">("files")
  const [seen, setSeen] = useState({ focusAt: workbench.focusAt, browserOpen })
  if (seen.focusAt !== workbench.focusAt || seen.browserOpen !== browserOpen) {
    // A file just asked for, or a Browser just opened, comes to the front.
    if (seen.focusAt !== workbench.focusAt && workbench.focusAt) setSide("files")
    else if (browserOpen && !seen.browserOpen) setSide("browser")
    setSeen({ focusAt: workbench.focusAt, browserOpen })
  }
  const showing = browserOpen && workbench.open ? side : browserOpen ? "browser" : "files"
  const switcher = browserOpen && workbench.open ? (
    <div className="side-switch" role="tablist" aria-label="Panel">
      <button type="button" role="tab" aria-selected={showing === "browser"} onClick={() => setSide("browser")}>Browser</button>
      <button type="button" role="tab" aria-selected={showing === "files"} onClick={() => setSide("files")}>Soubory</button>
    </div>
  ) : undefined
  // Panels stay mounted for a moment after closing so they can animate out.
  const [browserShown, browserClosing] = useExit(thread && browserOpen && showing === "browser" ? thread.id : undefined, 220)
  const [filesShown, filesClosing] = useExit(thread && workbench.open ? thread.id : undefined, 220)
  const isDraft = thread !== undefined && isDraftThread(thread)
  const project = thread?.projectId ? projects.find((p) => p.id === thread.projectId) : undefined
  const chatWindows = useChatWindows()
  /** The chat maximized with "m": while it is the full-size one, the other windows are hidden. */
  const [awayFor, setAwayFor] = useState<string | undefined>()
  const mainRef = useRef<HTMLElement>(null)
  /** Shrinks the full-size chat into its window, focused in normal mode so "m" brings it back. */
  const shrink = (id: string) => {
    setAwayFor(undefined)
    openChatWindow(id)
    setSelectedId(undefined)
    history.replaceState(null, "", location.pathname + location.search)
    focusSoon(`.chat-window[data-thread="${id}"]`)
  }
  /** Focuses the front-most chat window other than `except`, in normal mode, so closing one lands on the next. */
  const focusNextWindow = (except?: string) => {
    const next = chatWindows.findLast((w) => w.id !== except)
    if (!next) return
    raiseChatWindow(next.id)
    focusSoon(`.chat-window[data-thread="${next.id}"]`)
  }
  const closeWindow = (id: string) => {
    closeChatWindow(id)
    focusNextWindow(id)
  }
  const quit = () => {
    if (wanted && workbenchOf(wanted).open) {
      showPanel(wanted, false)
      mainRef.current?.focus({ preventScroll: true })
    } else {
      setSelectedId(undefined)
      focusNextWindow(wanted)
    }
  }
  const fullVim = useVim({
    root: mainRef,
    input,
    commands: {
      // ":q" closes one layer at a time: first the code editor beside the chat, then the chat itself.
      q: () => quit(), "q!": () => quit(), quit: () => quit(), close: () => quit(),
      code: () => { if (wanted) showPanel(wanted, true) },
      min: () => { if (wanted) shrink(wanted) }
    },
    toggle: () => { if (wanted) shrink(wanted) },
    toggleLabel: "do okna",
    // With the editor beside the chat, Ctrl+H / Ctrl+← goes over to it (and Ctrl+L / Ctrl+→ there comes back).
    onLeft: wanted && workbenchOf(wanted).open && showing === "files"
      ? () => {
        // Into the editor when a file is open there, else onto the tree (or the panel itself).
        const target = (workbenchOf(wanted).active ? document.querySelector<HTMLElement>(".workbench .cm-content") : null)
          ?? document.querySelector<HTMLElement>(".workbench .wb-tree-row") ?? document.querySelector<HTMLElement>(".workbench")
        target?.focus({ preventScroll: true })
      }
      : undefined
  })
  /** What a chat needs to know about its thread, for the full-size one and for each window alike. */
  const situation = (target: Thread) => {
    const approvals: ReadonlyArray<Approval> = state.approvals[target.id] ?? []
    return {
      running: isRunning(target),
      approvals,
      questionApproval: approvals.find((a) => a.questions !== undefined),
      permissionRequests: approvals.filter((a) => a.questions === undefined),
      project: target.projectId ? projects.find((p) => p.id === target.projectId) : undefined
    }
  }

  const report = useCallback((cause: unknown) => {
    setError(cause instanceof Error ? cause.message : String(cause))
  }, [])

  const selectThread = useCallback((id: string | undefined) => {
    setSelectedId(id)
    setAutomationOpen(false)
    setAutomationDirty(false)
    setError(undefined)
    const url = new URL(location.href)
    if (url.searchParams.get("view") === "automation") url.searchParams.delete("view")
    url.hash = id ?? ""
    history.replaceState(null, "", url)
    // Choosing a thread is what the floating sidebar was opened for.
    hidePanel()
  }, [hidePanel])

  const select = useCallback((id: string | undefined) => {
    if (automationDirty) setLeaveAutomation({ threadId: id })
    else selectThread(id)
  }, [automationDirty, selectThread])

  const openAutomation = () => {
    selectThread(undefined)
    const url = new URL(location.href)
    url.searchParams.set("view", "automation")
    history.replaceState(null, "", url)
    setAutomationOpen(true)
  }

  useEffect(() => {
    if (!automationDirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [automationDirty])

  const defaults = () => {
    if (!settings) return undefined
    const usable = harnesses.find((p) => p.id === settings.defaultProvider && p.available)
    const provider = usable ?? harnesses.find((p) => p.available)
    const model = usable?.models.some(m => m.id === settings.defaultModel) ? settings.defaultModel : provider?.models[0]?.id
    return provider && model ? { provider: provider.id, model } : undefined
  }

  const newThread = (projectId: string | undefined) => {
    const chosen = defaults()
    if (!chosen) { report(new Error("Nejdřív přiřaď workspace zapnutý worker v Nastavení → Workery.")); return }
    try {
      localStorage.setItem("ai-hub.lastProject", projectId ?? "")
    } catch {
      // Remembering the last project is a convenience only.
    }
    api.createThread(projectId, chosen.provider, chosen.model).then((created) => {
      select(created.id)
      setTimeout(() => input.current?.focus(), 50)
    }, report)
  }

  /** Ctrl+N goes where the user is: the open thread's project, else the last one used. */
  const defaultProject = (): string | undefined => {
    if (thread) return thread.projectId
    try {
      const last = localStorage.getItem("ai-hub.lastProject")
      return last && projects.some((p) => p.id === last) ? last : undefined
    } catch {
      return undefined
    }
  }

  /** Puts a message that was not sent back into the composer. */
  const restore = useCallback((id: string, message: Outgoing) => {
    setDrafts((d) => ({ ...d, [id]: [message.text, d[id]].filter(Boolean).join("\n") }))
    setFiles((f) => ({ ...f, [id]: [...message.attachments, ...(f[id] ?? [])] }))
    setPicked((p) => ({ ...p, [id]: [...message.issues, ...(p[id] ?? [])] }))
  }, [])

  const unqueue = useCallback(
    (id: string) => {
      const message = queued[id]
      if (!message) return
      setQueued((all) => ({ ...all, [id]: undefined }))
      restore(id, message)
    },
    [queued, restore]
  )

  const deliver = useCallback(
    (id: string, message: Outgoing) => {
      setError(undefined)
      api.send(id, message.text, message.attachments.map((a) => a.id), message.issues).catch((cause: unknown) => {
        // Never lose what the user typed.
        restore(id, message)
        report(cause)
      })
    },
    [report, restore]
  )

  const addFiles = (id: string, chosen: ReadonlyArray<File>) => {
    const free = MAX_ATTACHMENTS - (files[id]?.length ?? 0) - (uploading[id] ?? 0)
    if (chosen.length > free) report(new Error(`K jedné zprávě jde přidat nejvýš ${MAX_ATTACHMENTS} souborů`))
    for (const file of chosen.slice(0, Math.max(0, free))) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        report(new Error(`${file.name} je větší než 20 MB`))
        continue
      }
      setUploading((u) => ({ ...u, [id]: (u[id] ?? 0) + 1 }))
      api
        .upload(id, file)
        .then((saved) => setFiles((f) => ({ ...f, [id]: [...(f[id] ?? []), saved] })), report)
        .finally(() => setUploading((u) => ({ ...u, [id]: (u[id] ?? 1) - 1 })))
    }
  }  // A comment from the code editor (Space+c): the code goes in as an attached snippet, the draft gets a
  // reference to it (a chip, like a pasted screenshot) and the comment after it, on a line of its own.
  // Subscribed on every render, so it always adds to the current drafts and attachments.
  useEffect(() => onChatNote(({ threadId, target, note, send: now }) => {
    const taken = new Set([...(files[threadId] ?? []).map((file) => file.name), ...referencedNames(drafts[threadId] ?? "")])
    const name = commentName(target, taken)
    addFiles(threadId, [new File([commentFile(target)], name, { type: "text/markdown" })])
    setDrafts((d) => {
      const before = d[threadId]?.trimEnd() ?? ""
      return { ...d, [threadId]: `${before ? `${before}\n` : ""}${attachmentRef(name)} ${note}` }
    })
    if (now) setSendWhenReady({ threadId, name })
  }))
  /** Ctrl+Enter on a code comment: the message goes out once its snippet is uploaded. */
  const [sendWhenReady, setSendWhenReady] = useState<{ readonly threadId: string; readonly name: string }>()
  useEffect(() => {
    if (!sendWhenReady || (uploading[sendWhenReady.threadId] ?? 0) > 0) return
    const { threadId, name } = sendWhenReady
    setSendWhenReady(undefined)
    const target = state.threads[threadId]
    // A failed upload was already reported; the comment stays in the draft to send by hand.
    if (target && (files[threadId] ?? []).some((file) => file.name === name)) send(target)
    // `send` reads the drafts and files of this render, which is what it should send.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [sendWhenReady, uploading, files])


  const stop = useCallback(
    (id: string, field: { readonly current: HTMLTextAreaElement | null } = input) => {
      unqueue(id)
      api.interrupt(id).catch(report)
      field.current?.focus()
    },
    [report, unqueue]
  )

  const send = (chat: Thread) => {
    const { running: busy, questionApproval, permissionRequests } = situation(chat)
    const text = (drafts[chat.id] ?? "").trim()
    const message: Outgoing = {
      text,
      attachments: files[chat.id] ?? [],
      issues: mentioned(text, picked[chat.id] ?? [])
    }
    if (!message.text && message.attachments.length === 0) return
    const clear = () => {
      setDrafts((d) => ({ ...d, [chat.id]: "" }))
      setFiles((f) => ({ ...f, [chat.id]: undefined }))
      setPicked((p) => ({ ...p, [chat.id]: undefined }))
    }
    // With one question open, typing is the own answer.
    const only = questionApproval?.questions?.length === 1 ? questionApproval.questions[0] : undefined
    if (questionApproval && only && message.text) {
      clear()
      api.decide(chat.id, questionApproval.id, { behavior: "allow", answers: { [only.id]: message.text } }).catch(report)
      return
    }
    clear()
    // A message while a command waits for permission refuses it and redirects the agent.
    for (const request of permissionRequests) api.decide(chat.id, request.id, { behavior: "deny" }).catch(report)
    if (busy) setQueued((q) => ({ ...q, [chat.id]: message }))
    else deliver(chat.id, message)
  }

  /**
   * A new chat from the command bar: created in the project, opened as a window next to the others (you stay
   * where you are) and the text sent right away. If sending fails, the chat opens full size with the text back.
   */
  const startChat = (projectId: string | undefined, text: string) => {
    const chosen = defaults()
    if (!chosen) { report(new Error("Nejdřív přiřaď workspace zapnutý worker v Nastavení → Workery.")); return }
    try {
      localStorage.setItem("ai-hub.lastProject", projectId ?? "")
    } catch {
      // Remembering the last project is a convenience only.
    }
    api.createThread(projectId, chosen.provider, chosen.model).then((created) => {
      openChatWindow(created.id)
      setError(undefined)
      api.send(created.id, text, [], []).then(
        // The window shows once the thread has its first message, which can take a moment.
        () => focusSoon(`.chat-window[data-thread="${created.id}"]`, 120),
        (cause: unknown) => {
          setDrafts((d) => ({ ...d, [created.id]: text }))
          closeChatWindow(created.id)
          select(created.id)
          report(cause)
        }
      )
    }, report)
  }

  /** Pin, settle and snooze, with a toast that puts everything back. */
  const organize = useCallback(
    (target: Thread, patch: UpdateThreadBody, label: string) => {
      const before = organizing(target)
      api.updateThread(target.id, patch).then(() => {
        setToast({
          id: Date.now(),
          label,
          undo: () => {
            api.updateThread(target.id, { restore: before }).catch(report)
            setToast(undefined)
          }
        })
      }, report)
    },
    [report]
  )

  // Send queued messages once their answer finishes, even for threads in the background.
  useEffect(() => {
    // Deferred so the effect never sets state synchronously; the cleanup
    // guarantees one send even if dependencies change in between.
    const timer = setTimeout(() => {
      for (const [id, message] of Object.entries(queued)) {
        const target = state.threads[id]
        if (!message || !target || isRunning(target)) continue
        if (target.messages.at(-1)?.status === "done") {
          setQueued((q) => ({ ...q, [id]: undefined }))
          deliver(id, message)
        } else {
          unqueue(id)
        }
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [state.threads, queued, deliver, unqueue])

  // Opening a thread is what clears "done", "failed" and "Woke".
  const unseen = thread ? ["done", "failed", "woke"].includes(badgeOf(thread, []) ?? "") : false
  const openedId = thread?.id
  useEffect(() => {
    if (openedId && unseen) api.updateThread(openedId, { visited: true }).catch(() => {})
  }, [openedId, unseen])
  // A chat open in a window is being looked at too.
  const unseenWindows = chatWindows
    .filter((w) => { const t = state.threads[w.id]; return t && ["done", "failed", "woke"].includes(badgeOf(t, []) ?? "") })
    .map((w) => w.id).join(",")
  useEffect(() => {
    for (const id of unseenWindows.split(",").filter(Boolean)) api.updateThread(id, { visited: true }).catch(() => {})
  }, [unseenWindows])

  // The floating composer covers the bottom of the timeline, so the timeline keeps that much room free.
  useEffect(() => {
    const node = composerBox.current
    if (!node) return
    const observer = new ResizeObserver(() => setComposerHeight(node.offsetHeight))
    observer.observe(node)
    return () => observer.disconnect()
  })

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(undefined), 5000)
    return () => clearTimeout(timer)
  }, [toast])

  /**
   * Ctrl + h/j/k/l (as in vim) or the arrows jump between chat windows; with Shift they resize the one you are in,
   * with Alt they move it a cell that way.
   * Inside a window they always work; elsewhere only outside a text field, and Ctrl+K stays the thread search.
   */
  const chatShortcut = (event: KeyboardEvent): boolean => {
    if (!event.ctrlKey || event.metaKey) return false
    const directions: Record<string, Direction | undefined> = { h: "left", j: "down", k: "up", l: "right", arrowleft: "left", arrowdown: "down", arrowup: "up", arrowright: "right" }
    const direction = directions[event.key.toLowerCase()]
    // Hidden behind a chat maximized with "m": nothing to jump to until it shrinks again.
    const open = awayFor !== undefined && thread?.id === awayFor ? [] : chatWindows.filter((w) => w.id !== thread?.id && state.threads[w.id])
    if (!direction || open.length === 0) return false
    const inside = event.target instanceof Element ? event.target.closest<HTMLElement>(".chat-window")?.dataset.thread : undefined
    const vim = !event.key.startsWith("Arrow")
    // Outside the windows the arrows keep moving by words in text, and Ctrl+K keeps opening the search.
    if (!inside && (typing(event.target) || (vim && event.key.toLowerCase() === "k" && !event.shiftKey && !event.altKey))) return false
    event.preventDefault()
    const current = open.find((w) => w.id === inside) ?? open.at(-1)!
    if (event.altKey) { stepChatWindow(current.id, direction); return true }
    if (event.shiftKey) { resizeChatWindow(current.id, direction); return true }
    const next = inside ? neighbour(current.cells, direction, open.filter((w) => w.id !== current.id)) : current
    if (!next) return true
    raiseChatWindow(next.id)
    // Jumping lands in normal mode, like moving between vim windows; `i` starts typing.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.chat-window[data-thread="${next.id}"]`)?.focus({ preventScroll: true }))
    return true
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return
      const mod = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (event.key === "Escape") {
        // An open dialog (settings, folder, preview) takes Esc for itself.
        if (document.querySelector("dialog[open]")) return
        // A sidebar that was opened on purpose, or holds focus, closes before Esc stops a running answer.
        if (panel.open && (panel.pinned || panel.containsFocus())) {
          event.preventDefault()
          panel.hide()
          panel.focusTrigger()
          return
        }
        // Esc in the code editor is vim's (leaving insert mode), never a stop for the agent.
        if (event.target instanceof Element && event.target.closest(".workbench")) return
        // In a chat window, Esc stops that window's answer.
        const windowed = event.target instanceof Element ? event.target.closest<HTMLElement>(".chat-window")?.dataset.thread : undefined
        const target = windowed ? state.threads[windowed] : thread
        if (target && isRunning(target)) {
          event.preventDefault()
          stop(target.id)
        }
        return
      }
      // "m" outside any text field shrinks the full-size chat back into its window; in a window, normal mode's "m" grows it.
      if (!mod && !event.altKey && !event.shiftKey && event.key === "m" && thread && !isDraftThread(thread) && !typing(event.target)
        && !(event.target instanceof Element && event.target.closest(".chat-window")) && !document.querySelector("dialog[open]")) {
        event.preventDefault()
        openChatWindow(thread.id)
        select(undefined)
        // Focus moves into the window, in normal mode, so another "m" takes it full size again.
        focusSoon(`.chat-window[data-thread="${thread.id}"]`)
        return
      }
      if (!mod) return
      if (chatShortcut(event)) return
      if (key === "t" && !event.shiftKey && !event.altKey) {
        event.preventDefault()
        panel.hide()
        setCommandQuery("")
        setCommandBar((open) => !open)
      } else if (key === "b") {
        event.preventDefault()
        panel.toggle()
      } else if (key === "k") {
        event.preventDefault()
        panel.show(() => search.current?.select())
      } else if (key === "n") {
        event.preventDefault()
        newThread(event.altKey ? undefined : defaultProject())
      } else if (key === "s" && event.shiftKey) {
        event.preventDefault()
        if (thread && sectionOf(thread, Date.now()) !== "settled") organize(thread, { settled: true }, "Thread settled")
      } else if (key === "z" && !event.shiftKey && toast && !typing(event.target)) {
        event.preventDefault()
        toast.undo()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  useEffect(() => {
    const root = document.documentElement
    root.dataset.palette = settings?.palette ?? "A"
    if (!settings || settings.theme === "system") root.dataset.theme = "system"
    else root.dataset.theme = settings.theme
  }, [settings])

  if (state.unauthorized) {
    return <p className="loading">Chybí přístup. Otevři odkaz s tokenem, který server vypsal v terminálu.</p>
  }

  if (!state.loaded || !settings) {
    return <p className="loading">Načítám data…</p>
  }

  /** The composer for any chat: the full-size one or a window, each with its own field. */
  const composerFor = (chat: Thread, field: ChatField, box: RefObject<HTMLDivElement | null>) => {
    const { running: busy, questionApproval, permissionRequests, project: chatProject } = situation(chat)
    const locked = chatProject?.missing ? "Adresář projektu nenalezen" : undefined
    const placeholder = questionApproval
      ? "Vyber možnost výše, nebo napiš vlastní odpověď…"
      : permissionRequests.length > 0
      ? "Napiš zprávu pro zamítnutí a přesměrování agenta…"
      : "Napiš zprávu…"
    const chips = (
      <>
        <ModelChip
          harnesses={harnesses}
          provider={chat.provider}
          model={chat.model}
          effort={chat.effort ?? ""}
          disabled={busy}
          onChange={(provider, model, effort) => api.updateThread(chat.id, { provider, model, effort }).catch(report)}
        />
        <ModeChip
          provider={chat.provider}
          mode={chat.mode}
          disabled={busy}
          onChange={(mode) => api.updateThread(chat.id, { mode }).catch(report)}
          onRisk={(accept) => setRisk(() => accept)}
        />
      </>
    )
    return (
      <div className="cwrap" ref={box}>
        <div className="dock-lane">
          {questionApproval && (
            <QuestionBanner
              key={questionApproval.id}
              approval={questionApproval}
              draft={drafts[chat.id] ?? ""}
              onDecide={(decision) => {
                setDrafts((d) => ({ ...d, [chat.id]: "" }))
                api.decide(chat.id, questionApproval.id, decision).catch(report)
              }}
            />
          )}
          {chatProject?.missing && (
            <div className="banner amber">
              <div className="q">Adresář projektu nenalezen</div>
              <div style={{ color: "var(--soft)", marginBottom: 8 }}>
                <code>{chatProject.path}</code> na disku už není. Konverzaci si můžeš číst, ale agent v ní nemůže pracovat.
              </div>
              <div className="qbar">
                <button type="button" className="btn pri" onClick={() => { select(chat.id); setFolder("find") }}>
                  Najít adresář…
                </button>
                <span className="hint">Nová cesta platí pro všechny thready projektu.</span>
              </div>
            </div>
          )}
        </div>
        <Composer
          key={`composer:${chat.id}`}
          threadId={chat.id}
          provider={chat.provider}
          cwd={chat.cwd}
          attachments={files[chat.id] ?? []}
          uploading={uploading[chat.id] ?? 0}
          onFiles={(chosen) => addFiles(chat.id, chosen)}
          onRemoveFile={(fileId) =>
            setFiles((f) => ({ ...f, [chat.id]: f[chat.id]?.filter((a) => a.id !== fileId) }))
          }
          onError={report}
          value={drafts[chat.id] ?? ""}
          issues={picked[chat.id] ?? []}
          onPickIssue={(issue) =>
            setPicked((p) => ({
              ...p,
              [chat.id]: [...(p[chat.id] ?? []).filter((i) => i.number !== issue.number), issue]
            }))
          }
          running={busy}
          hasQueued={queued[chat.id] !== undefined}
          sendKey={settings.sendKey}
          chips={chips}
          placeholder={placeholder}
          locked={locked}
          issuesEnabled={chat.projectId !== undefined && !chatProject?.missing}
          inputRef={field}
          onChange={(value) => setDrafts((d) => ({ ...d, [chat.id]: value }))}
          onSend={() => send(chat)}
          onStop={() => stop(chat.id, field)}
        />
      </div>
    )
  }

  /** The conversation of any chat: the timeline with its approvals. */
  const messagesFor = (chat: Thread, bottom: number) => {
    const { approvals, questionApproval, permissionRequests } = situation(chat)
    return (
      <Messages
        key={`messages:${chat.id}`}
        threadId={chat.id}
        cwd={chat.cwd}
        messages={chat.messages}
        activity={state.activity[chat.id]}
        blocked={permissionRequests.length > 0 || questionApproval !== undefined}
        queued={queued[chat.id]?.text}
        queuedFiles={queued[chat.id]?.attachments}
        onCancelQueued={() => unqueue(chat.id)}
        bottom={bottom}
        tail={<InlineApprovals approvals={approvals} onDecide={(id, decision) => api.decide(chat.id, id, decision).catch(report)} />}
      />
    )
  }

  // The refs are only handed on to the composer elements here, never read during render.
  // oxlint-disable-next-line react/refs
  const composer = thread && composerFor(thread, input, composerBox)

  /** Full size → a window, back where you were. */
  const minimize = (id: string) => {
    setAwayFor(undefined)
    openChatWindow(id)
    select(undefined)
    focusSoon(`.chat-window[data-thread="${id}"]`)
  }
  /** A window → full size. */
  const maximize = (id: string) => {
    // The other windows step aside while this chat is full size, and come back when it shrinks again.
    setAwayFor(id)
    closeChatWindow(id)
    select(id)
    // Focus stays on the chat, not in its composer, so "m" shrinks it back.
    focusSoon("main.thread-main")
  }
  /** Picking a thread in the AI-Hub menu opens it as a window and leaves you where you are. */
  const pick = (id: string) => {
    const target = state.threads[id]
    if (!target || isDraftThread(target) || id === thread?.id) select(id)
    else {
      openChatWindow(id)
      hidePanel()
    }
  }
  /** What the command bar (Ctrl+T) can do right now. */
  const commandsFor = (): ReadonlyArray<Command> => {
    const full = thread && !isDraft ? thread : undefined
    const list: Array<Command | false | undefined> = [
      { id: "new", label: "Nový thread", icon: "edit", keys: "Ctrl+N", words: "new vytvořit", run: () => newThread(defaultProject()) },
      full && { id: "code", label: workbench.open ? "Zavřít editor" : "Otevřít editor a soubory", icon: "code", keys: ":code", words: "soubory git files", run: () => showPanel(full.id, !workbench.open) },
      full && { id: "min", label: "Zmenšit chat do okna", icon: "shrink", keys: "m", words: "minimize okno", run: () => minimize(full.id) },
      (thread || automationOpen) && { id: "dashboard", label: "Dashboard", icon: "grid", words: "domů zpět home", run: () => select(undefined) },
      { id: "menu", label: "Menu AI-Hub", icon: "panel", keys: "Ctrl+B", words: "sidebar thready", run: () => panel.show() },
      { id: "settings", label: "Nastavení", icon: "settings", words: "settings workery", run: () => setSettingsOpen(true) },
      full && { id: "settle", label: "Settle thread", icon: "check", keys: "Ctrl+Shift+S", words: "hotovo archiv", run: () => organize(full, { settled: true }, "Thread settled") },
      chatWindows.length > 0 && { id: "close-windows", label: "Zavřít všechna chat okna", icon: "x", words: "windows", run: () => { for (const w of chatWindows) closeChatWindow(w.id) } },
      settings.theme !== "dark" && { id: "dark", label: "Tmavý motiv", icon: "moon", words: "theme dark", run: () => void api.saveSettings({ ...settings, theme: "dark" }).catch(report) },
      settings.theme !== "light" && { id: "light", label: "Světlý motiv", icon: "spark", words: "theme light", run: () => void api.saveSettings({ ...settings, theme: "light" }).catch(report) },
      settings.theme !== "system" && { id: "system", label: "Motiv podle systému", icon: "monitor", words: "theme system", run: () => void api.saveSettings({ ...settings, theme: "system" }).catch(report) }
    ]
    return list.filter((command): command is Command => !!command)
  }
  const windowed = awayFor !== undefined && thread?.id === awayFor
    ? []
    : chatWindows.filter((w) => w.id !== thread?.id && state.threads[w.id] && !isDraftThread(state.threads[w.id]!))

  const workspaceName = ui?.workspace?.name ?? "AI Hub"
  const threads = Object.values(state.threads)

  return (
    <div className="layout">
      <main className={!thread || isDraft ? "new-thread-main" : "thread-main"} tabIndex={-1} ref={mainRef}
        {...(thread && !isDraft ? { onKeyDown: fullVim.onKeyDown, onFocusCapture: fullVim.onFocusCapture, "data-mode": fullVim.mode } : {})}>
        {!automationOpen && <Topbar
          onHarness={thread ? () => setHarnessThreadId(thread.id) : undefined}
          onMinimize={thread && !isDraft ? () => minimize(thread.id) : undefined}
          onFiles={thread && !isDraft ? () => showPanel(thread.id, !(workbench.open && showing === "files")) : undefined}
          filesOpen={workbench.open && showing === "files"}
          thread={isDraft ? undefined : thread}
          heading={thread ? undefined : "Projekty"}
          onRename={(title) => thread && api.updateThread(thread.id, { title }).catch(report)}
          onOrganize={organize}
          onDelete={setDeleting}
        />}
        {thread && (
          <button type="button" className="icon-btn back-to-dashboard" aria-label="Zpět na dashboard" title="Zpět na dashboard" onClick={() => select(undefined)}>
            <Icon name="back" />
          </button>
        )}
        {!state.connected && <p className="banner-top">Obnovuji spojení…</p>}
        {error && (
          <p className="banner-top" role="alert">
            {error}{" "}
            <button type="button" className="lnk" onClick={() => setError(undefined)}>
              zavřít
            </button>
          </p>
        )}
        {automationOpen && <AutomationPage workspace={workspaceName} dirty={automationDirty} onDirtyChange={setAutomationDirty} onBack={() => select(undefined)} />}
        {!thread && !automationOpen && (
          <Dashboard
            workspace={workspaceName}
            threads={threads}
            projects={projects}
            approvals={state.approvals}
            onSelect={select}
            onNewThread={setNewMenu}
            onAddProject={() => setFolder("add")}
            onAutomation={openAutomation}
          />
        )}
        {thread && isDraft && <NewThread threads={threads} projects={projects} approvals={state.approvals} sendKey={settings.sendKey} onSelect={select} composer={composer} />}
        {thread && !isDraft && messagesFor(thread, composerHeight + 20)}
        {thread && !isDraft && composer}
        {thread && !isDraft && fullVim.modeLine}

      </main>
      {thread && browserShown === thread.id && browser.state && !(browserClosing && workbench.open) && <ThreadBrowser key={thread.id} threadId={thread.id} state={browser.state} error={browser.error} action={browser.action} switcher={switcher} closing={browserClosing} />}
      {thread && filesShown === thread.id && <Workbench key={thread.id} threadId={thread.id} root={thread.cwd} hidden={showing !== "files"} switcher={switcher} closing={filesClosing && showing === "files"} />}
      {windowed.length > 0 && (
        <div className="chat-windows">
          {/* A stable DOM order: bringing a window to the front only changes its z-index. Reordering the
              elements would re-insert them, which restarts their opening animation and resets the scroll. */}
          {windowed.toSorted((x, y) => x.id.localeCompare(y.id)).map((win) => {
            const index = windowed.indexOf(win)
            const target = state.threads[win.id]!
            return (
              <ChatWindow key={win.id} id={win.id} title={target.title} running={isRunning(target)} cells={win.cells}
                z={index + 1} front={index === windowed.length - 1}
                onMaximize={() => maximize(win.id)} onClose={() => closeWindow(win.id)}
                onCode={() => { maximize(win.id); showPanel(win.id, true) }}>
                {({ input: field, box, composerHeight: height }) => (
                  <>
                    {messagesFor(target, height)}
                    {composerFor(target, field, box)}
                  </>
                )}
              </ChatWindow>
            )
          })}
        </div>
      )}
      {browser.error && !browser.state?.open && <div className="toast" role="alert">{browser.error}</div>}
      <WorkspaceStatusBar workspace={workspaceName} threads={threads} approvals={state.approvals} thread={thread}
        panel={panel}
        onSettings={() => {
          panel.hide()
          setSettingsOpen(true)
        }}
      >
        <Sidebar
          workspaceFooter={workspaceFooter}
          threads={threads}
          projects={projects}
          activity={state.activity}
          approvals={state.approvals}
          selectedId={thread?.id}
          searchRef={search}
          onSelect={pick}
          onNewThread={setNewMenu}
          onOrganize={organize}
        />
      </WorkspaceStatusBar>
      {commandBar && (
        <CommandBar
          // The commands only touch refs when run, never while this renders.
          // oxlint-disable-next-line react/refs
          commands={commandsFor()}
          onClose={() => setCommandBar(false)}
          projects={projects}
          preferred={defaultProject()}
          onCreate={(text, projectId) => startChat(projectId, text)}
          onSettle={(id) => {
            const target = state.threads[id]
            if (!target) return
            if (sectionOf(target, Date.now()) === "settled") organize(target, { settled: false }, "Thread un-settled")
            else organize(target, { settled: true }, "Thread settled")
          }}
          onFull={(id) => { closeChatWindow(id); select(id) }}
          query={commandQuery}
          onQuery={setCommandQuery}
        >
            <Sidebar
              query={commandQuery}
              threads={threads}
              projects={projects}
              activity={state.activity}
              approvals={state.approvals}
              selectedId={thread?.id}
              searchRef={search}
              onSelect={(id) => { setCommandBar(false); pick(id) }}
              onNewThread={setNewMenu}
              onOrganize={organize}
            />
        </CommandBar>
      )}
      {newMenu && (
        <ProjectMenu
          anchor={newMenu}
          title="Nový thread v…"
          projects={projects}
          onPick={newThread}
          onAdd={() => setFolder("add")}
          onClose={() => setNewMenu(undefined)}
        />
      )}
      {folder && (
        <FolderDialog
          remote={remote}
          title={folder === "add" ? "Přidat projekt" : "Najít adresář"}
          choose={folder === "add" ? "Vybrat tento adresář" : "Použít tento adresář"}
          onClose={() => setFolder(undefined)}
          onChoose={(path) => {
            setFolder(undefined)
            if (folder === "find" && project) {
              api.updateProject(project.id, { path }).catch(report)
              return
            }
            api.createProject(path).then((created) => {
              // A draft that was waiting for a project gets the new one.
              if (thread && isDraft) api.updateThread(thread.id, { projectId: created.id }).catch(report)
            }, report)
          }}
        />
      )}
      {harnessThreadId && state.threads[harnessThreadId] && <HarnessDialog thread={state.threads[harnessThreadId]} onClose={() => setHarnessThreadId(undefined)} onSelect={select} onSettings={() => { setHarnessThreadId(undefined); setSettingsOpen(true) }} />}
      {(settingsOpen || workspaceSettingsRequested) && (
        <SettingsModal
          initial={workspaceSettingsRequested ? "workspace" : undefined}
          settings={settings}
          harnesses={harnesses}
          projects={projects}
          threads={Object.values(state.threads)}
          approvals={state.approvals}
          onSave={(next) => api.saveSettings(next).catch(report)}
          onClose={() => { setSettingsOpen(false); onWorkspaceSettingsClose?.() }}
          onError={report}
        />
      )}
      {leaveAutomation && (
        <ConfirmDialog
          title="Zahodit změny?"
          message="Rozpracované změny v automatizaci nejsou uložené."
          confirm="Zahodit změny"
          danger
          onConfirm={() => selectThread(leaveAutomation.threadId)}
          onClose={() => setLeaveAutomation(undefined)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Smazat thread?"
          message={`„${deleting.title}“ se smaže i s přílohami. Nejde to vrátit.`}
          confirm="Smazat"
          danger
          onConfirm={() => {
            unqueue(deleting.id)
            api.deleteThread(deleting.id).then(() => select(undefined), report)
          }}
          onClose={() => setDeleting(undefined)}
        />
      )}
      {risk && (
        <ConfirmDialog
          title="Zapnout plný přístup?"
          message={confirmFull}
          confirm="Zapnout"
          danger
          onConfirm={risk}
          onClose={() => setRisk(undefined)}
        />
      )}
      {toast && (
        <div className="toast" role="status" key={toast.id}>
          <span>{toast.label}</span>
          <button type="button" onClick={toast.undo}>
            Zpět
          </button>
          <i className="bar" />
        </div>
      )}
    </div>
  )
}
