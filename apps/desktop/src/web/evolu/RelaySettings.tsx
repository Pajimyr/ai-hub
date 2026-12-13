import { useActionState, useEffect, useState, useSyncExternalStore } from "react"
import { useEvolu } from "./app.ts"
import { getRelays, saveRelays, subscribeRelays } from "./services/relayService.ts"

export function RelaySettings() {
  return location.pathname === "/mobile/app" ? <MobileRelaySettings /> : <LocalRelaySettings />
}

function MobileRelaySettings() {
  const [urls, setUrls] = useState<readonly string[]>()
  const [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    void fetch("/api/relays", { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Nastavení relayů se nepodařilo načíst.")
      setUrls(await response.json() as string[])
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(String(cause))
    })
    return () => controller.abort()
  }, [])
  if (!urls) return <p role="status">{error || "Načítám relays…"}</p>
  return <RelayForm urls={urls} save={async input => {
    const response = await fetch("/api/relays", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ urls: input })
    })
    if (!response.ok) throw new Error("Nastavení se nepodařilo uložit.")
    setUrls(await response.json() as string[])
  }} />
}

function LocalRelaySettings() {
  const db = useEvolu()
  const urls = useSyncExternalStore(subscribeRelays, () => getRelays(db.appOwner.id))
  return <RelayForm urls={urls} save={input => saveRelays(db, input)} />
}

function RelayForm({ urls, save }: { urls: readonly string[]; save: (input: unknown[]) => Promise<void> }) {
  const [message, submit, pending] = useActionState(async (_previous: string, form: FormData) => {
    try {
      const remove = form.get("remove")
      await save(typeof remove === "string" ? urls.filter(url => url !== remove) : [...urls, form.get("url")])
      return "Uloženo. Synchronizace používá aktuální seznam relayů."
    } catch (error) { return error instanceof Error ? error.message : "Nastavení se nepodařilo uložit." }
  }, "")
  return <div className="s-sec">
    <h3>Evolu relays</h3>
    <p>Relays pro tento účet. Změny se použijí ihned a seznam zůstane uložený po restartu. Více relayů synchronizuje data současně.</p>
    <div className="s-card">
      {urls.length === 0 && <p>Žádný relay není nastavený. Data se ukládají jen lokálně.</p>}
      {urls.map(url => <form action={submit} key={url} className="ws-line">
        <code>{url}</code><button className="btn danger" name="remove" value={url} disabled={pending}>Odebrat</button>
      </form>)}
      <form action={submit} className="ws-name-row">
        <label htmlFor="evolu-relay-url">Adresa relay serveru</label>
        <input id="evolu-relay-url" name="url" type="url" placeholder="wss://relay.example.com/" required disabled={pending} />
        <button className="btn pri" disabled={pending}>Přidat relay</button>
      </form>
    </div>
    {message && <p role="status">{message}</p>}
  </div>
}
