import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import { openReplica, Replica, setActiveReplica, type ReplicaState } from "./replica.ts"

export const ReplicaContext = createContext<Replica | undefined>(undefined)
export const useReplica = () => useContext(ReplicaContext)
const subscribeNone = () => () => {}
const noReplica: ReplicaState = { ready: false, error: "", persistence: "Unknown", relay: "", relayConnected: false, ownerId: "", drafts: {}, preferences: {}, owners: [] }
const getNone = () => noReplica
export const useReplicaState = () => {
  const replica = useReplica()
  return useSyncExternalStore(replica?.subscribe ?? subscribeNone, replica?.getSnapshot ?? getNone, getNone)
}

export function ReplicaProvider({ accountId, workspaceId, children }: { accountId: string; workspaceId: string; children: ReactNode }) {
  const [replica, setReplica] = useState<Replica>()
  const [error, setError] = useState("")
  useEffect(() => {
    if (localStorage.getItem("ai-hub.local-first.disabled") === "true") return
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/offline-worker.js", { scope: "/" }).catch(() => setError("Offline otevření aplikace není dostupné. Zkontrolujte HTTPS a nastavení prohlížeče."))
    }
    let alive = true
    let opened: Replica | undefined
    let refresh: ReturnType<typeof setInterval> | undefined
    void openReplica(accountId, workspaceId, value => {
      if (!alive) return false
      opened = value
      setReplica(value)
      return true
    }).then(value => {
      if (!alive) { void value.dispose(); return }
      setActiveReplica(value)
      setReplica(value)
      refresh = setInterval(() => { void value.pull().catch(() => {}) }, 30_000)
    }, cause => { if (alive) { setReplica(undefined); setError(cause instanceof Error ? cause.message : "Lokální databázi nelze otevřít") } })
    return () => { alive = false; clearInterval(refresh); setActiveReplica(undefined); void opened?.dispose() }
  }, [accountId, workspaceId])
  return <ReplicaContext.Provider value={replica}>
    {children}
    <ReplicaNotice />
    {error && <div role="alert" className="ws-error">Lokální historie není dostupná: {error}<button type="button" className="btn" onClick={() => location.reload()}>Zkusit znovu</button></div>}
  </ReplicaContext.Provider>
}

function ReplicaNotice() {
  const state = useReplicaState()
  if (state.error) return <div role="alert" className="ws-error">{state.error}</div>
  if (state.persistence === "NotPersisted") return <div role="alert" className="ws-error">Prohlížeč odmítl ukládání. Nesynchronizované změny a koncepty se zavřením okna ztratí.</div>
  return null
}
