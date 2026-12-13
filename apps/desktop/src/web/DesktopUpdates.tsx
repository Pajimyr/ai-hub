import { useEffect, useState } from "react"
import type { UpdateState } from "../shared/desktop.ts"

function useUpdates() {
  const api = window.aiHubDesktop?.updates
  const [state, setState] = useState<UpdateState>()
  const [pending, setPending] = useState(false)
  useEffect(() => {
    if (!api) return
    let active = true
    let received = false
    const unsubscribe = api.subscribe((next) => {
      received = true
      if (active) setState(next)
    })
    void api.getState().then(
      (next) => {
        if (active && !received) setState(next)
      },
      () => {}
    )
    return () => {
      active = false
      unsubscribe()
    }
  }, [api])
  const invoke = async (action: "check" | "download" | "install") => {
    if (!api || pending) return
    setPending(true)
    try {
      setState(await api[action]())
    } catch (cause) {
      setState((previous) => ({
        supported: true,
        currentVersion: previous?.currentVersion ?? "",
        version: previous?.version,
        phase: "error",
        failedAction: action,
        message: cause instanceof Error ? cause.message : String(cause)
      }))
    } finally {
      setPending(false)
    }
  }
  return { state, pending, invoke }
}
const statusText = (state: UpdateState) => {
  switch (state.phase) {
    case "checking":
      return "Kontroluji novou verzi…"
    case "available":
      return `K dispozici je ai-hub ${state.version}.`
    case "downloading":
      return `Stahuji ai-hub ${state.version} · ${Math.round(state.percent ?? 0)} %`
    case "ready":
      return `ai-hub ${state.version} je připravený k instalaci.`
    case "installing":
      return "Instaluji aktualizaci a restartuji aplikaci…"
    case "error":
      return `Aktualizace se nezdařila. ${state.message ?? "Zkus to znovu."}`
    default:
      return state.message ?? "Nová verze se kontroluje automaticky."
  }
}
function UpdateAction({
  state,
  pending,
  invoke
}: {
  state: UpdateState
  pending: boolean
  invoke: (action: "check" | "download" | "install") => Promise<void>
}) {
  if (!state.supported || ["checking", "downloading", "installing"].includes(state.phase)) return null
  const action =
    state.phase === "ready"
      ? "install"
      : state.phase === "available"
        ? "download"
        : state.phase === "error"
          ? (state.failedAction ?? "check")
          : "check"
  return (
    <button type="button" className="btn" disabled={pending} onClick={() => void invoke(action)}>
      {state.phase === "error"
        ? "Zkusit znovu"
        : action === "install"
          ? "Restartovat a aktualizovat"
          : action === "download"
            ? "Stáhnout aktualizaci"
            : "Zkontrolovat aktualizace"}
    </button>
  )
}
export function DesktopUpdateNotice() {
  const updates = useUpdates()
  if (!updates.state?.supported || ["idle", "checking"].includes(updates.state.phase)) return null
  return (
    <div className="desktop-update" role="status" aria-live="polite">
      <span>{statusText(updates.state)}</span>
      {updates.state.phase === "downloading" && (
        <progress aria-label="Průběh stahování aktualizace" max={100} value={updates.state.percent ?? 0} />
      )}
      <UpdateAction {...updates} state={updates.state} />
    </div>
  )
}
export function DesktopUpdateSettings() {
  const updates = useUpdates()
  if (!window.aiHubDesktop) return null
  return (
    <div className="s-sec">
      <h3>Aktualizace aplikace</h3>
      <div className="s-card">
        <div className="srow col">
          <div className="txt">
            <div className="t">ai-hub {updates.state?.currentVersion}</div>
            <div className="d">{updates.state ? statusText(updates.state) : "Načítám stav aktualizací…"}</div>
          </div>
          {updates.state && <UpdateAction {...updates} state={updates.state} />}
        </div>
      </div>
    </div>
  )
}
