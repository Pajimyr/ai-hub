"use client"

import { HarnessDialog } from "./HarnessDialog.tsx"
import { Icon } from "./Icon.tsx"
import { ThreadBrowser, useThreadBrowser } from "./ThreadBrowser.tsx"
import { showPanel } from "./workbench/store.ts"
import { useWorkbench, Workbench } from "./workbench/Workbench.tsx"

import { NewThread } from "./NewThread.tsx"

import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "../shared/limits.ts"
import type { Attachment, IssueRef, Thread, UpdateThreadBody } from "../shared/schema.ts"
import { badgeOf, organizing, sectionOf, isDraft as isDraftThread } from "../shared/threads.ts"
import { api } from "./api.ts"
import { InlineApprovals, QuestionBanner } from "./Approvals.tsx"
import { Composer } from "./Composer.tsx"
import { ConfirmDialog } from "./ConfirmDialog.tsx"
import { Dashboard } from "./Dashboard.tsx"
import { FolderDialog } from "./FolderDialog.tsx"
import { Messages } from "./Messages.tsx"
import { ModeChip, ModelChips, confirmFull } from "./Pickers.tsx"
import type { Anchor } from "./Popover.tsx"
import { ProjectMenu } from "./ProjectMenu.tsx"
import { SettingsModal } from "./SettingsModal.tsx"
import { Sidebar } from "./Sidebar.tsx"
import { useSidebarPanel } from "./sidebarPanel.ts"
import { isRunning, useServerState } from "./state.ts"
import { WorkspaceStatusBar } from "./StatusBar.tsx"
import { Topbar } from "./Topbar.tsx"
import { mentioned } from "./triggers.ts"
import { WorkspaceContext } from "./workspace-context.ts"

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

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)

export function App({ remote = false, workspaceSettingsRequested = false, onWorkspaceSettingsClose, workspaceFooter }: { remote?: boolean; workspaceSettingsRequested?: boolean; onWorkspaceSettingsClose?: () => void; workspaceFooter?: ReactNode }) {
  const state = useServerState()
  const [wanted, setSelectedId] = useState(() => location.hash.slice(1) || undefined)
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
  const isDraft = thread !== undefined && isDraftThread(thread)
  const project = thread?.projectId ? projects.find((p) => p.id === thread.projectId) : undefined
  const running = thread ? isRunning(thread) : false
  const approvals = (thread && state.approvals[thread.id]) || []
  const questionApproval = approvals.find((a) => a.questions !== undefined)
  const permissionRequests = approvals.filter((a) => a.questions === undefined)

  const report = useCallback((cause: unknown) => {
    setError(cause instanceof Error ? cause.message : String(cause))
  }, [])

  const select = useCallback((id: string | undefined) => {
    setSelectedId(id)
    setError(undefined)
    history.replaceState(null, "", id ? `#${id}` : location.pathname + location.search)
    // Choosing a thread is what the floating sidebar was opened for.
    hidePanel()
  }, [hidePanel])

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
  }

  const stop = useCallback(
    (id: string) => {
      unqueue(id)
      api.interrupt(id).catch(report)
      input.current?.focus()
    },
    [report, unqueue]
  )

  const send = () => {
    if (!thread) return
    const text = (drafts[thread.id] ?? "").trim()
    const message: Outgoing = {
      text,
      attachments: files[thread.id] ?? [],
      issues: mentioned(text, picked[thread.id] ?? [])
    }
    if (!message.text && message.attachments.length === 0) return
    const clear = () => {
      setDrafts((d) => ({ ...d, [thread.id]: "" }))
      setFiles((f) => ({ ...f, [thread.id]: undefined }))
      setPicked((p) => ({ ...p, [thread.id]: undefined }))
    }
    // With one question open, typing is the own answer.
    const only = questionApproval?.questions?.length === 1 ? questionApproval.questions[0] : undefined
    if (questionApproval && only && message.text) {
      clear()
      api.decide(thread.id, questionApproval.id, { behavior: "allow", answers: { [only.id]: message.text } }).catch(report)
      return
    }
    clear()
    // A message while a command waits for permission refuses it and redirects the agent.
    for (const request of permissionRequests) api.decide(thread.id, request.id, { behavior: "deny" }).catch(report)
    if (running) setQueued((q) => ({ ...q, [thread.id]: message }))
    else deliver(thread.id, message)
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
        if (thread && running) {
          event.preventDefault()
          stop(thread.id)
        }
        return
      }
      if (!mod) return
      if (key === "b") {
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

  const locked = project?.missing ? "Adresář projektu nenalezen" : undefined
  const placeholder = questionApproval
    ? "Vyber možnost výše, nebo napiš vlastní odpověď…"
    : permissionRequests.length > 0
    ? "Napiš zprávu pro zamítnutí a přesměrování agenta…"
    : "Napiš zprávu…"

  const chips = thread && (
    <>
      <ModelChips
        harnesses={harnesses}
        provider={thread.provider}
        model={thread.model}
        effort={thread.effort ?? ""}
        disabled={running}
        onChange={(provider, model) => api.updateThread(thread.id, { provider, model }).catch(report)}
        onEffort={(effort) => api.updateThread(thread.id, { effort }).catch(report)}
      />
      <ModeChip
        provider={thread.provider}
        mode={thread.mode}
        disabled={running}
        onChange={(mode) => api.updateThread(thread.id, { mode }).catch(report)}
        onRisk={(accept) => setRisk(() => accept)}
      />
    </>
  )

  const composer = thread && (
    <div className="cwrap" ref={composerBox}>
      <div className="dock-lane">
        {questionApproval && (
          <QuestionBanner
            key={questionApproval.id}
            approval={questionApproval}
            draft={drafts[thread.id] ?? ""}
            onDecide={(decision) => {
              setDrafts((d) => ({ ...d, [thread.id]: "" }))
              api.decide(thread.id, questionApproval.id, decision).catch(report)
            }}
          />
        )}
        {project?.missing && (
          <div className="banner amber">
            <div className="q">Adresář projektu nenalezen</div>
            <div style={{ color: "var(--soft)", marginBottom: 8 }}>
              <code>{project.path}</code> na disku už není. Konverzaci si můžeš číst, ale agent v ní nemůže pracovat.
            </div>
            <div className="qbar">
              <button type="button" className="btn pri" onClick={() => setFolder("find")}>
                Najít adresář…
              </button>
              <span className="hint">Nová cesta platí pro všechny thready projektu.</span>
            </div>
          </div>
        )}
      </div>
      <Composer
        key={`composer:${thread.id}`}
        threadId={thread.id}
        provider={thread.provider}
        cwd={thread.cwd}
        attachments={files[thread.id] ?? []}
        uploading={uploading[thread.id] ?? 0}
        onFiles={(chosen) => addFiles(thread.id, chosen)}
        onRemoveFile={(fileId) =>
          setFiles((f) => ({ ...f, [thread.id]: f[thread.id]?.filter((a) => a.id !== fileId) }))
        }
        onError={report}
        value={drafts[thread.id] ?? ""}
        issues={picked[thread.id] ?? []}
        onPickIssue={(issue) =>
          setPicked((p) => ({
            ...p,
            [thread.id]: [...(p[thread.id] ?? []).filter((i) => i.number !== issue.number), issue]
          }))
        }
        running={running}
        hasQueued={queued[thread.id] !== undefined}
        sendKey={settings.sendKey}
        chips={chips}
        placeholder={placeholder}
        locked={locked}
        issuesEnabled={thread.projectId !== undefined && !project?.missing}
        inputRef={input}
        onChange={(value) => setDrafts((d) => ({ ...d, [thread.id]: value }))}
        onSend={send}
        onStop={() => stop(thread.id)}
      />
    </div>
  )

  const workspaceName = ui?.workspace?.name ?? "AI Hub"
  const threads = Object.values(state.threads)

  return (
    <div className="layout">
      <main className={!thread || isDraft ? "new-thread-main" : "thread-main"}>
        <Topbar
          onHarness={thread ? () => setHarnessThreadId(thread.id) : undefined}
          onFiles={thread && !isDraft ? () => showPanel(thread.id, !(workbench.open && showing === "files")) : undefined}
          filesOpen={workbench.open && showing === "files"}
          thread={isDraft ? undefined : thread}
          heading={thread ? undefined : "Projekty"}
          onRename={(title) => thread && api.updateThread(thread.id, { title }).catch(report)}
          onOrganize={organize}
          onDelete={setDeleting}
        />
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
        {!thread && (
          <Dashboard
            workspace={workspaceName}
            threads={threads}
            projects={projects}
            approvals={state.approvals}
            onSelect={select}
            onNewThread={setNewMenu}
            onAddProject={() => setFolder("add")}
          />
        )}
        {thread && isDraft && <NewThread threads={threads} projects={projects} approvals={state.approvals} sendKey={settings.sendKey} onSelect={select} composer={composer} />}
        {thread && !isDraft && (
          <Messages
            key={`messages:${thread.id}`}
            threadId={thread.id}
            cwd={thread.cwd}
            messages={thread.messages}
            activity={state.activity[thread.id]}
            blocked={permissionRequests.length > 0 || questionApproval !== undefined}
            queued={queued[thread.id]?.text}
            queuedFiles={queued[thread.id]?.attachments}
            onCancelQueued={() => unqueue(thread.id)}
            bottom={composerHeight}
            tail={<InlineApprovals approvals={approvals} onDecide={(id, decision) => api.decide(thread.id, id, decision).catch(report)} />}
          />
        )}
        {thread && !isDraft && composer}

      </main>
      {thread && browserOpen && showing === "browser" && <ThreadBrowser key={thread.id} threadId={thread.id} state={browser.state!} error={browser.error} action={browser.action} switcher={switcher} />}
      {thread && workbench.open && <Workbench key={thread.id} threadId={thread.id} root={thread.cwd} hidden={showing !== "files"} switcher={switcher} />}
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
          onSelect={select}
          onNewThread={setNewMenu}
          onOrganize={organize}
        />
      </WorkspaceStatusBar>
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
