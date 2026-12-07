import { useState } from "react"
import { useReplica, useReplicaState } from "./context.tsx"

export function SyncSettings() {
  const replica = useReplica(), state = useReplicaState()
  const [relay, setRelay] = useState<string>()
  const [backup, setBackup] = useState("")
  const [restore, setRestore] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [forget, setForget] = useState(false)
  const run = async (action: () => void | Promise<void>) => {
    setError(""); setBusy(true)
    try { await action() } catch (cause) { setError(cause instanceof Error ? cause.message : "Operace se nezdařila") } finally { setBusy(false) }
  }
  if (!replica) return <div className="s-in"><h3>Synchronizace</h3><p>Lokální databáze se otevírá. Pokud je vypnutá, zapněte ji tímto tlačítkem.</p><button className="btn" onClick={() => { localStorage.removeItem("ai-hub.local-first.disabled"); location.reload() }}>Zapnout lokální historii</button></div>
  return <div className="s-in sync-settings">
    <h3>Lokální historie a synchronizace</h3>
    <p>Dokončené konverzace můžete číst a organizovat offline. Spuštění agentů a schvalování vyžaduje spojení s jejich serverem.</p>
    <dl className="ws-facts">
      <dt>Uložení v zařízení</dt><dd>{state.persistence === "Persisted" ? "SQLite na tomto zařízení" : state.persistence === "NotPersisted" ? "Pouze paměť. Zavření okna ztratí nesynchronizované změny." : "Prohlížeč negarantuje zachování dat. Zálohujte identitu a používejte relay."}</dd>
      <dt>Šifrovaná synchronizace</dt><dd>{!state.relay ? "Vypnutá, data zůstávají lokálně" : state.relayConnected ? "Relay připojen" : "Čekám na relay, změny se ukládají lokálně"}</dd>
      <dt>Účet synchronizace</dt><dd><code>{state.ownerId}</code></dd>
      <dt>Ověřená historie</dt><dd>{state.history ? `${Object.keys(state.history.threads).length} threadů · revize ${state.history.manifest.issuedAt}` : "Zatím žádná"}</dd>
    </dl>
    {(error || state.error) && <p role="alert">{error || state.error}</p>}
    <form onSubmit={event => { event.preventDefault(); void run(() => replica.configureRelay(relay ?? state.relay)) }}>
      <label>Vlastní Evolu relay<input aria-label="Evolu relay URL" placeholder="wss://relay.example.cz/" value={relay ?? state.relay} onChange={event => setRelay(event.target.value)} autoComplete="off" /></label>
      <p>Adresa je lokální nastavení tohoto zařízení. Prázdná adresa vypne synchronizaci. Veřejný testovací relay se nepoužívá.</p>
      <button className="btn" disabled={busy}>Uložit relay</button>
      <button type="button" className="btn" disabled={busy} onClick={() => void run(() => replica.pull())}>Obnovit historii ze serveru</button>
    </form>
    <hr />
    <h3>Párování a obnova</h3>
    <p>Na druhém zařízení se nejprve přihlaste ke stejnému AI Hub účtu a workspace. Pak soukromě přeneste tuto zálohu. Obsahuje klíč k celé synchronizované historii. Neukládejte ji do threadu, e-mailu nebo logů.</p>
    <p>Lokální klíče chrání uživatelský účet operačního systému a profil prohlížeče. Přístup k profilu umožní obnovit historii i identitu.</p>
    <button className="btn" type="button" disabled={!state.ready || !state.history || busy} onClick={() => backup ? setBackup("") : void run(() => { setBackup(replica.backup()) })}>{backup ? "Skrýt obnovovací zálohu" : "Zobrazit obnovovací zálohu"}</button>
    {backup && <label>Soukromá obnovovací záloha<textarea className="ta" aria-label="Soukromá obnovovací záloha" readOnly rows={12} value={backup} autoComplete="off" spellCheck={false} onFocus={event => event.currentTarget.select()} /></label>}
    <form onSubmit={event => { event.preventDefault(); void run(async () => { await replica.restore(restore); setRestore(""); setBackup("") }) }}>
      <label>Záloha z druhého zařízení<textarea className="ta" aria-label="Záloha z druhého zařízení" value={restore} onChange={event => setRestore(event.target.value)} rows={4} autoComplete="off" spellCheck={false} /></label>
      <p>Obnova zachová původní lokální identitu. Její nesynchronizovaná data zůstanou dostupná ve výběru identit.</p>
      <button className="btn" disabled={busy || !state.ready || !state.history || !restore.trim()}>Obnovit nebo spárovat</button>
    </form>
    {state.owners.length > 1 && <label>Identita na tomto zařízení<select disabled={!state.ready || busy} aria-label="Identita na tomto zařízení" value={state.ownerId} onChange={event => { setBackup(""); replica.selectOwner(event.target.value) }}>{state.owners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}</option>)}</select></label>}
    <hr />
    <h3>Konfigurace dostupná offline</h3>
    <p>Cesty k projektům, přílohy, přihlašovací údaje, SDK sessions a běžící procesy zůstávají na exekučním serveru nebo workeru. MCP a skills níže jsou ověřený katalog. Instalaci a změny oprávnění spravuje server.</p>
    <ul>{state.history?.catalog.mcps.map(mcp => <li key={mcp.name}>MCP {mcp.name} · {mcp.url ?? "URL nebo přihlašovací údaje nastavte na exekučním serveru"}</li>)}{state.history?.catalog.skills.map(skill => <li key={skill.name}>Skill {skill.name} · {skill.source || "Soukromý zdroj"} · {skill.revision}</li>)}</ul>
    <hr />
    <h3>Záloha osobních metadat a rollback</h3>
    <p>Export obsahuje osobní názvy, organizaci projektů a threadů a preference. Neobsahuje obnovovací klíč, zprávy ani lokální koncepty. Při návratu k serverové historii osobní změny zůstávají v Evolu; export je můžete později obnovit.</p>
    <button className="btn" onClick={() => void run(() => {
      const url = URL.createObjectURL(new Blob([replica.exportPersonal()], { type: "application/json" }))
      const link = document.createElement("a"); link.href = url; link.download = "ai-hub-personal-metadata.json"; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    })}>Exportovat osobní metadata</button>
    <label>Obnovit osobní metadata<input type="file" aria-label="Obnovit osobní metadata" accept="application/json,.json" onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ""
      if (file) void run(async () => { if (file.size > 10_000_000) throw new Error("Soubor je příliš velký"); await replica.importPersonal(await file.text()) })
    }} /></label>
    <button className="btn" onClick={() => { localStorage.setItem("ai-hub.local-first.disabled", "true"); location.reload() }}>Používat pouze serverovou historii</button>
    <button className="btn danger" onClick={() => setForget(!forget)}>Vymazat lokální kopii…</button>
    {forget && <div role="alert"><p>Nesynchronizované osobní změny a koncepty této identity se ztratí. Serverová historie i kopie na jiných zařízeních zůstanou.</p><button className="btn danger" disabled={busy} onClick={() => void run(() => replica.forget())}>Vymazat toto zařízení</button></div>}
  </div>
}
