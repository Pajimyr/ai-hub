import { useEffect, useRef, useState } from "react"
import type { Thread } from "../shared/schema.ts"
import type { HarnessAction, HarnessSection, HarnessView } from "../shared/harness.ts"
import { api } from "./api.ts"
import { isRunning } from "./state.ts"
import { Icon } from "./Icon.tsx"

type Tab = HarnessSection | "execute"
const tabs: ReadonlyArray<{ id: Tab; label: string; feature?: string }> = [
  { id: "summary", label: "Přehled" }, { id: "sessions", label: "Sessions", feature: "listSessions" },
  { id: "history", label: "Historie", feature: "sessionHistory" }, { id: "execute", label: "Jednorázový běh", feature: "runTurn" },
  { id: "models", label: "Modely", feature: "listModels" }, { id: "skills", label: "Skills", feature: "listSkills" },
  { id: "mcp", label: "MCP", feature: "listMcpServers" }, { id: "configuration", label: "Konfigurace", feature: "readConfiguration" }
]
const labels: Readonly<Record<string, string>> = { resumeSession: "Navázání session", forkSession: "Větvení", compact: "Zhutnění kontextu", sessionHistory: "Historie", structuredOutput: "Strukturovaný výstup", approve: "Schvalování v UI" }
const reason = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)

export function HarnessDialog({ thread, onClose, onSelect, onSettings }: {
  readonly thread: Thread
  readonly onClose: () => void
  readonly onSelect: (id: string) => void
  readonly onSettings: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [overview, setOverview] = useState<{ key: string; view: HarnessView }>()
  const [resource, setResource] = useState<{ key: string; view?: HarnessView; error?: string }>()
  const [tab, setTab] = useState<Tab>("summary")
  const [session, setSession] = useState("")
  const [historySession, setHistorySession] = useState<string>()
  const [instructions, setInstructions] = useState("")
  const [message, setMessage] = useState("")
  const [schema, setSchema] = useState("")
  const [busy, setBusy] = useState(false)
  const [revision, refresh] = useState(0)
  const [error, setError] = useState<string>()
  const key = `${thread.id}:${thread.provider}:${thread.session?.id ?? ""}:${revision}`
  const summary = overview?.key === key ? overview.view : undefined
  const detailKey = `${key}:${tab}:${historySession ?? ""}`
  const detail = resource?.key === detailKey ? resource.view : undefined
  const readError = resource?.key === detailKey ? resource.error : undefined
  const running = isRunning(thread)
  const supported = (feature: string) => summary?.available === true && summary.capabilities[feature] === true
  const blocked = busy || running
  const selectedTab = tabs.find((entry) => entry.id === tab)!
  const canRead = !selectedTab.feature || supported(selectedTab.feature)
  const sessionId = summary?.sessionId
  const loading = Boolean(summary && canRead && tab !== "summary" && tab !== "execute" && resource?.key !== detailKey)

  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let current = true
    api.harnessView(thread.id).then((view) => { if (current) { setOverview({ key, view }); setError(undefined) } }, (cause) => { if (current) setError(reason(cause)) })
    return () => { current = false }
  }, [thread.id, key])
  useEffect(() => {
    if (!summary || tab === "summary" || tab === "execute" || !canRead) return
    let current = true
    api.harnessView(thread.id, tab, historySession).then((view) => { if (current) setResource({ key: detailKey, view }) }, (cause) => { if (current) setResource({ key: detailKey, error: reason(cause) }) })
    return () => { current = false }
  }, [thread.id, summary, tab, canRead, historySession, detailKey])

  const act = async (action: HarnessAction) => {
    setBusy(true)
    setError(undefined)
    try {
      const result = await api.harnessAction(thread.id, action)
      if (result.thread) onSelect(result.thread.id)
      onClose()
    } catch (cause) { setError(reason(cause)) }
    finally { setBusy(false) }
  }
  const execute = () => {
    if (!message.trim()) { setError("Zadej zprávu pro agenta."); return }
    try {
      const parsed: unknown = schema.trim() ? JSON.parse(schema) : undefined
      if (parsed !== undefined && (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))) throw new Error("JSON schéma musí být objekt.")
      void act({ action: "runTurn", message, ...(parsed ? { schema: parsed as Record<string, unknown> } : {}) })
    } catch (cause) { setError(`Neplatné JSON schéma: ${reason(cause)}`) }
  }

  return <dialog ref={dialog} className="harness-dialog" onClose={onClose} aria-labelledby="agent-title">
    <div className="agent-heading"><div><h2 id="agent-title">Správa agenta</h2><p>{thread.provider === "claude" ? "Claude Code" : thread.provider === "codex" ? "Codex" : "Demo"} · {thread.title}</p></div><button type="button" className="icon-btn" aria-label="Zavřít správu agenta" onClick={onClose}><Icon name="x" /></button></div>
    <div role="tablist" aria-label="Správa agenta" className="agent-tabs">{tabs.map((entry) => <button key={entry.id} id={`agent-tab-${entry.id}`} type="button" role="tab" aria-selected={tab === entry.id} aria-controls="agent-content" onClick={() => { setTab(entry.id); setError(undefined) }}>{entry.label}</button>)}</div>
    {(error || readError) && <p role="alert" className="agent-error">{error || readError}</p>}
    <section id="agent-content" role="tabpanel" aria-labelledby={`agent-tab-${tab}`} className="agent-content" aria-busy={loading || busy}>
      {!summary ? <p>Načítám agenta…</p> : !canRead ? <p className="agent-empty">{summary.available ? "Tuto funkci zvolený provider nepodporuje." : "CLI zvoleného providera není dostupné."}</p> : <>
        {tab === "summary" && <>
          <dl className="agent-facts"><dt>Stav</dt><dd>{running ? "Pracuje" : "Připraven"}</dd><dt>Model</dt><dd>{thread.model}{thread.effort ? ` · ${thread.effort}` : ""}</dd><dt>Pracovní adresář</dt><dd><code>{thread.cwd}</code></dd><dt>Session</dt><dd>{sessionId ? <code>{sessionId}</code> : "Zatím nebyla spuštěná"}</dd></dl>
          <div className="agent-actions"><button type="button" className="btn" disabled={blocked || !supported("startSession")} onClick={() => void act({ action: "newSession" })}>Nová konverzace</button><button type="button" className="btn" disabled={blocked || !sessionId || !supported("forkSession")} onClick={() => sessionId && void act({ action: "forkSession", sessionId })}>Vytvořit větev</button><button type="button" className="btn" onClick={onSettings}>Nastavení</button></div>
          <h3>Navázat na session</h3><p className="agent-hint">Otevře nový thread. Současná konverzace zůstane zachovaná.</p>
          <form onSubmit={(event) => { event.preventDefault(); if (session.trim()) void act({ action: "resumeSession", sessionId: session.trim() }) }} className="agent-inline"><input aria-label="ID session" value={session} maxLength={200} onChange={(event) => setSession(event.target.value)} placeholder="ID session" /><button type="submit" className="btn" disabled={blocked || !session.trim() || !supported("resumeSession")}>Navázat</button></form>
          <h3>Zhutnit kontext</h3><p className="agent-hint">Agent zkrátí historii své session a ponechá důležité informace. Spustí nový tah.</p><textarea aria-label="Instrukce pro zhutnění" rows={2} value={instructions} onChange={(event) => setInstructions(event.target.value)} placeholder="Co má agent zachovat? (nepovinné)" /><button type="button" className="btn" disabled={blocked || !sessionId || !supported("compact")} onClick={() => void act({ action: "compact", instructions })}>Zhutnit kontext</button>
          <h3>Dostupné funkce</h3><ul className="agent-features">{Object.entries(labels).map(([feature, label]) => <li key={feature}><span>{label}</span><span>{supported(feature) ? "Dostupné" : "Nedostupné"}</span></li>)}</ul>
        </>}
        {tab === "execute" && <form onSubmit={(event) => { event.preventDefault(); execute() }}>
          <h3>Jednorázový běh</h3><p className="agent-hint">Výsledek se uloží do této konverzace. U Codexu se zobrazí po dokončení běhu.</p>
          <label>Zpráva<textarea aria-label="Zpráva pro jednorázový běh" rows={5} value={message} onChange={(event) => setMessage(event.target.value)} required /></label>
          <label>JSON schéma (nepovinné)<textarea aria-label="JSON schéma" className="agent-code" rows={5} value={schema} onChange={(event) => setSchema(event.target.value)} placeholder={'{"type":"object","properties":{"summary":{"type":"string"}},"required":["summary"]}'} /></label>
          {running && <p className="agent-hint">Před dalším během počkej na dokončení nebo použij Stop.</p>}<button type="submit" className="btn pri" disabled={blocked}>Spustit</button>
        </form>}
        {tab !== "summary" && tab !== "execute" && <>
          <div className="agent-section-heading"><h3>{selectedTab.label}</h3><button type="button" className="btn" disabled={loading || busy} onClick={() => refresh((value) => value + 1)}>Obnovit</button></div>
          {loading && <p role="status">Načítám…</p>}
          {tab === "sessions" && detail?.sessions && <>{detail.sessions.length === 0 && <p>V tomto adresáři nejsou uložené sessions.</p>}{detail.sessions.map((entry) => <article className="agent-session" key={entry.id}><strong>{entry.title}</strong><code>{entry.id}</code><small>{new Date(entry.updatedAt).toLocaleString("cs-CZ")}</small><div className="agent-actions"><button type="button" className="btn" onClick={() => { setHistorySession(entry.id); setTab("history") }}>Historie</button><button type="button" className="btn" disabled={blocked} onClick={() => void act({ action: "resumeSession", sessionId: entry.id })}>Navázat</button><button type="button" className="btn" disabled={blocked || !supported("forkSession")} onClick={() => void act({ action: "forkSession", sessionId: entry.id })}>Vytvořit větev</button></div></article>)}</>}
          {tab === "history" && <>{historySession && <p className="agent-hint">Session <code>{historySession}</code> <button type="button" className="lnk" onClick={() => setHistorySession(undefined)}>Aktuální session</button></p>}{detail?.history?.length === 0 && <p>Session nemá dostupnou historii.</p>}{detail?.history?.map((entry) => <article className="agent-history" key={entry.id}><strong>{entry.role === "user" ? "Ty" : "Agent"}</strong><pre>{entry.text}</pre></article>)}</>}
          {tab === "models" && detail?.models && <ul className="agent-list">{detail.models.map((model) => <li key={model.id}><strong>{model.label}</strong><code>{model.id}</code>{model.description && <p>{model.description}</p>}{model.efforts.length > 0 && <small>{model.efforts.join(" · ")}</small>}</li>)}</ul>}
          {tab === "skills" && detail?.skills && <>{detail.skills.length === 0 && <p>Žádné dostupné skills ani příkazy.</p>}<ul className="agent-list">{detail.skills.map((skill) => <li key={skill.name}><strong>/{skill.name}</strong><p>{skill.description}</p></li>)}</ul></>}
          {tab === "mcp" && detail?.mcps && <>{detail.mcps.length === 0 && <p>Žádné MCP servery.</p>}<ul className="agent-features">{detail.mcps.map((mcp) => <li key={mcp.name}><strong>{mcp.name}</strong><span>{mcp.status}</span></li>)}</ul>{thread.provider === "codex" && <p className="agent-hint">Přehled konfigurace MCP; stav připojení Codex SDK neposkytuje.</p>}</>}
          {tab === "configuration" && detail?.configuration && <><dl className="agent-facts">{detail.configuration.map((entry) => <div key={entry.name}><dt>{entry.name}</dt><dd>{entry.value}</dd></div>)}</dl><p className="agent-hint">Model a oprávnění měníš přepínači pod zprávou. Systémové instrukce najdeš v Nastavení.</p><button type="button" className="btn" onClick={onSettings}>Otevřít nastavení</button></>}
        </>}
      </>}
    </section>
  </dialog>
}
