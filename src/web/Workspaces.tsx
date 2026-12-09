import { useCallback, useEffect, useRef, useState } from "react"
import type { WorkspacesView } from "../shared/workspaces.ts"
import { DesktopUpdateNotice } from "./DesktopUpdates.tsx"
import { App } from "./App.tsx"
import { Icon } from "./Icon.tsx"
import { anchorOf, Popover, type Anchor } from "./Popover.tsx"
import { WorkspaceContext } from "./workspace-context.ts"
import { WorkspaceSettings } from "./WorkspaceSettings.tsx"
import { switchWorkspace, workspaceId, workspaceRequest, workspaceAction } from "./workspace-api.ts"

export function Workspaces() {
  const [view, setView] = useState<WorkspacesView>()
  const [now, setNow] = useState(0)
  const [error, setError] = useState("")
  const [menu, setMenu] = useState<Anchor>()
  const [workerMenu, setWorkerMenu] = useState<Anchor>()
  const [createRequested, setCreateRequested] = useState(false)
  const [settingsRequested, setSettingsRequested] = useState(false)
  const [selectedWorker, setSelectedWorker] = useState(
    () => localStorage.getItem(`ai-hub.worker.${workspaceId()}`) ?? ""
  )
  const trigger = useRef<HTMLButtonElement>(null)
  const refresh = useCallback(
    () =>
      workspaceRequest<WorkspacesView>("/api/workspaces").then(
        (next) => {
          setView(next)
          setNow(Date.now())
        },
        (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))
      ),
    []
  )
  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), 3000)
    return () => clearInterval(timer)
  }, [refresh])
  const workspace = view?.workspaces.find((w) => w.id === workspaceId()) ?? view?.workspaces[0]
  useEffect(() => {
    if (workspace && workspace.id !== workspaceId()) {
      const url = new URL(location.href)
      url.searchParams.set("workspace", workspace.id)
      history.replaceState(null, "", url.href)
    }
  }, [workspace])
  const closeMenu = () => {
    setMenu(undefined)
    trigger.current?.focus()
  }
  const manage = (create = false) => {
    setMenu(undefined)
    setCreateRequested(create)
    setSettingsRequested(true)
  }
  const workers = view?.workers.filter((w) => w.approved.includes(workspace?.id ?? "") && w.workspaces.includes(workspace?.id ?? "")) ?? []
  const worker = workers.find((w) => w.id === selectedWorker)
  const workspaceFooter = (
    <header className="workspace-bar">
      <button
        ref={trigger}
        type="button"
        className="workspace-trigger"
        aria-label={`Přepnout workspace${workspace ? `: ${workspace.name}` : ""}`}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(event) => setMenu(menu ? undefined : anchorOf(event.currentTarget))}
      >
        <span className={`ws-avatar ${workspace?.kind ?? "local"}`}>
          <Icon name={workspace?.kind === "server" ? "organization" : "panel"} size="s" />
        </span>
        <span className="workspace-trigger-name">{workspace?.name ?? "AI Hub"}</span>
        <span className="ws-type">{workspace?.kind === "server" ? "Serverový" : "Lokální"}</span>
        <Icon name="chev-d" size="x" />
      </button>
      {workspace && (
        <button
          type="button"
          className="workspace-worker"
          aria-haspopup="menu"
          aria-expanded={!!workerMenu}
          onClick={(event) => setWorkerMenu(workerMenu ? undefined : anchorOf(event.currentTarget))}
        >
          <Icon name="term" size="s" />
          <span>{worker?.name ?? (selectedWorker ? "Nepřiřazený worker" : workers.length ? `Automaticky · ${workers.length} přiřazených` : "Přiřaď worker")}</span>
          <Icon name="chev-d" size="x" />
        </button>
      )}
      <span className="workspace-account">
        <span className="workspace-account-dot">{view?.account.name.charAt(0)}</span>
        {view?.account.name}
      </span>
    </header>
  )
  return (
    <WorkspaceContext.Provider value={view ? { view, workspace, now, refresh, createRequested, onSwitchWorkspace: setMenu } : undefined}>
      <div className="workspace-shell">
        <DesktopUpdateNotice />
        {workspace && (
          <App
            workspaceFooter={workspaceFooter}
            key={workspace.id}
            remote={workspace.kind === "server" || workers.some(item => !item.local)}
            workspaceSettingsRequested={settingsRequested}
            onWorkspaceSettingsClose={() => {
              setSettingsRequested(false)
              setCreateRequested(false)
            }}
          />
        )}
        {view && !workspace && (
          <main className="workspace-onboarding">
            <WorkspaceSettings page="workspace" onClose={() => {}} onDirtyChange={() => {}} />
          </main>
        )}
        {error && (
          <div className="ws-error" role="alert">
            {error}
            <button type="button" className="icon-btn" aria-label="Zavřít chybu" onClick={() => setError("")}>
              <Icon name="x" size="s" />
            </button>
          </div>
        )}
        {menu && (
          <Popover
            menuNavigation
            anchor={menu}
            onClose={closeMenu}
            label="Přepnout workspace"
            className="workspace-menu"
          >
            <div className="workspace-options">
              {view?.workspaces.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="mi workspace-option"
                  role="menuitemradio"
                  aria-checked={item.id === workspace?.id}
                  onClick={() => {
                    closeMenu()
                    if (item.id !== workspace?.id) switchWorkspace(item.id)
                  }}
                >
                  <span className={`ws-avatar ${item.kind}`}>
                    <Icon name={item.kind === "local" ? "panel" : "organization"} size="s" />
                  </span>
                  <span className="workspace-option-copy">
                    <strong>{item.name}</strong>
                    <small>
                      {item.kind === "local"
                        ? "Na tomto počítači"
                        : `${Object.keys(item.members).length} členů · Serverový workspace`}
                    </small>
                  </span>
                  {item.id === workspace?.id && <Icon name="check" size="s" />}
                </button>
              ))}
            </div>
            <hr />
            <button type="button" role="menuitem" className="mi" onClick={() => manage()}>
              <Icon name="settings" size="s" />
              Nastavení workspace
              <span className="when">
                <Icon name="chev-r" size="x" />
              </span>
            </button>
            <button type="button" role="menuitem" className="mi" onClick={() => manage(true)}>
              <Icon name="plus" size="s" />
              Nový workspace
            </button>
            {view?.invitations.map(invitation => (
              <button key={invitation.id} type="button" role="menuitem" className="mi workspace-invitation" onClick={() => {
                closeMenu()
                void workspaceAction("accept", { id: invitation.id }).then(() => switchWorkspace(invitation.id), (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
              }}>Pozvánka do {invitation.name}</button>
            ))}
          </Popover>
        )}
        {workerMenu && (
          <Popover
            menuNavigation
            anchor={workerMenu}
            onClose={() => setWorkerMenu(undefined)}
            label="Výběr workeru"
          >
            <div className="ph">Přiřazené workery workspace</div>
            {[{ id: "", name: "Automatický výběr" }, ...workers].map((item) => (
              <button
                key={item.id}
                type="button"
                className="mi"
                role="menuitemradio"
                aria-checked={selectedWorker === item.id}
                onClick={() => {
                  setSelectedWorker(item.id)
                  localStorage.setItem(`ai-hub.worker.${workspace?.id}`, item.id)
                  setWorkerMenu(undefined)
                }}
              >
                <Icon name="term" size="s" />
                {item.name}
                {selectedWorker === item.id && (
                  <span className="when">
                    <Icon name="check" size="s" />
                  </span>
                )}
              </button>
            ))}
            <hr /><button type="button" className="mi" onClick={() => { setWorkerMenu(undefined); manage() }}>Přiřadit workery…</button>
          </Popover>
        )}
      </div>
    </WorkspaceContext.Provider>
  )
}
