import { useState } from "react"
import type { HarnessId } from "../../shared/schema.ts"
import type { WorkerInfo } from "../../shared/workspaces.ts"
import { emptyProviderSettings, MASKED_ENV, type ProviderSettings } from "../../shared/provider-settings.ts"
import { useWorkspaceControls } from "./shared.tsx"

function ProviderEditor({ worker, id, name }: { worker: WorkerInfo; id: HarnessId; name: string }) {
  const { action, run, busy } = useWorkspaceControls()
  const [config, setConfig] = useState<ProviderSettings>(worker.providerSettings?.[id] ?? emptyProviderSettings())
  const [args, setArgs] = useState(Object.entries(config.extraArgs).map(([key, value]) => value === null ? key : `${key}=${value}`).join("\n"))
  const [health, setHealth] = useState(worker.providerHealth?.[id])
  const update = (patch: Partial<ProviderSettings>) => setConfig(current => ({ ...current, ...patch }))
  const request = (op: string, value = config) => action<NonNullable<WorkerInfo["providerHealth"]>[string]>(op, { workerId: worker.id, providerId: id, providerConfig: value })
  const models = [...new Map([...(worker.providers.find(p => p.id === id)?.models ?? []), ...config.customModels].map(model => [model.id, model])).values()]
  const environment = Object.entries(config.environment)
  const toggleModel = (key: "hiddenModels" | "favoriteModels", model: string) => update({ [key]: config[key].includes(model) ? config[key].filter(value => value !== model) : [...config[key], model] })
  return <details className="s-card">
    <summary>{config.displayName || name} · Konfigurace providera</summary>
    <form className="ws-fields" onSubmit={event => {
      event.preventDefault()
      void run(async () => { const result = await request("configure-worker-provider"); if ("available" in result) setHealth(result) }, "Konfigurace providera uložena")
    }}>
      <label>Název<input value={config.displayName} placeholder={name} onChange={event => update({ displayName: event.target.value })} /></label>
      <label>Cesta k CLI<input value={config.binaryPath} placeholder={id} onChange={event => update({ binaryPath: event.target.value })} /></label>
      <label>{id === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"}<input value={config.homePath} placeholder={id === "codex" ? "~/.codex" : "~/.claude"} onChange={event => update({ homePath: event.target.value })} /></label>
      <p>Prázdné cesty používají dosavadní nastavení a přihlášení. Vlastní konfigurační adresář umožní použít jiný účet. Cesty patří zařízení tohoto workeru.</p>
      <h3>Proměnné prostředí</h3>
      {environment.map(([key, value], index) => <div className="ws-two" key={index}>
        <input aria-label={`Název proměnné ${index + 1}`} value={key} placeholder="NÁZEV" onChange={event => update({ environment: Object.fromEntries(environment.map((entry, row) => row === index ? [event.target.value, entry[1]] : entry)) })} />
        <input aria-label={`Hodnota proměnné ${index + 1}`} type="password" autoComplete="new-password" value={value === MASKED_ENV ? "" : value} placeholder={value === MASKED_ENV ? "Uložená hodnota" : "Hodnota"} onChange={event => update({ environment: { ...config.environment, [key]: event.target.value } })} />
        <button className="btn" type="button" onClick={() => update({ environment: Object.fromEntries(environment.filter((_, row) => row !== index)) })}>Odebrat proměnnou</button>
      </div>)}
      <button className="btn" type="button" onClick={() => update({ environment: { ...config.environment, "": "" } })}>Přidat proměnnou</button>
      <p>Hodnoty se zpět do klienta neposílají. Nezměněná uložená hodnota zůstane zachovaná. Odstranění řádku obnoví prostředí zařízení.</p>
      <h3>Vlastní modely</h3>
      {config.customModels.map((model, index) => <div className="ws-two" key={index}>
        <input aria-label={`ID modelu ${index + 1}`} placeholder="ID modelu" value={model.id} onChange={event => update({ customModels: config.customModels.map((value, row) => row === index ? { ...value, id: event.target.value } : value) })} />
        <input aria-label={`Název modelu ${index + 1}`} placeholder="Název modelu" value={model.label} onChange={event => update({ customModels: config.customModels.map((value, row) => row === index ? { ...value, label: event.target.value } : value) })} />
        <input aria-label={`Effort modelu ${index + 1}`} placeholder="Effort oddělené čárkou" value={model.efforts.join(", ")} onChange={event => update({ customModels: config.customModels.map((value, row) => row === index ? { ...value, efforts: event.target.value.split(",").map(item => item.trim()) } : value) })} />
        <button className="btn" type="button" onClick={() => update({ customModels: config.customModels.filter((_, row) => row !== index) })}>Odebrat model</button>
      </div>)}
      <button className="btn" type="button" onClick={() => update({ customModels: [...config.customModels, { id: "", label: "", efforts: [] }] })}>Přidat vlastní model</button>
      {models.length > 0 && <><h3>Nabídka modelů</h3>{models.map(model => <div key={model.id}>
        <span>{model.label}</span>
        <label><input type="checkbox" checked={!config.hiddenModels.includes(model.id)} onChange={() => toggleModel("hiddenModels", model.id)} /> Zobrazit</label>
        <label><input type="checkbox" checked={config.favoriteModels.includes(model.id)} onChange={() => toggleModel("favoriteModels", model.id)} /> Oblíbený</label>
      </div>)}</>}
      <label>Pořadí modelů, ID po řádcích<textarea className="ta" value={config.modelOrder.join("\n")} onChange={event => update({ modelOrder: event.target.value.split("\n").map(value => value.trim()) })} /></label>
      {id === "codex" ? <label>Codex config overrides, jeden na řádku<textarea className="ta" placeholder={'model_auto_compact_token_limit=150000'} value={config.configOverrides.join("\n")} onChange={event => update({ configOverrides: event.target.value.split("\n") })} /></label> : <label>Argumenty Claude, název nebo název=hodnota na řádku<textarea className="ta" placeholder={'chrome\nmax-budget-usd=5'} value={args} onChange={event => { setArgs(event.target.value); update({ extraArgs: Object.fromEntries(event.target.value.split("\n").map(line => { const index = line.indexOf("="); return index < 0 ? [line.trim().replace(/^--/, ""), null] : [line.slice(0, index).trim().replace(/^--/, ""), line.slice(index + 1)] })) }); }} /></label>}
      <p>Oprávnění, MCP a instrukce dál řídí workspace. Codex SDK podporuje config overrides; obecné argumenty app-serveru z T3 Code se zde nepoužívají.</p>
      {health && <p role="status">{health.available ? `CLI dostupné · ${health.version} · ${health.authenticated ? "Přihlášeno" : "Přihlášení nepotvrzeno"}` : "CLI není dostupné"}</p>}
      <div className="ws-two">
        <button className="btn pri" type="submit" disabled={busy}>Uložit konfiguraci providera</button>
        {worker.local && <button className="btn" type="button" disabled={busy} onClick={() => void run(async () => setHealth(await request("check-worker-provider")), "Kontrola dokončena")}>Ověřit CLI a přihlášení</button>}
        <button className="btn" type="button" onClick={() => { setConfig(emptyProviderSettings()); setArgs("") }}>Obnovit výchozí hodnoty</button>
      </div>
    </form>
  </details>
}

export function WorkerProviderSettings({ worker }: { worker: WorkerInfo }) {
  const { view } = useWorkspaceControls()
  if (worker.ownerId !== view.account.id) return null
  const providers = view.localProviders ?? worker.providers
  return <section><h3>Nastavení providerů</h3>{providers.map(provider => <ProviderEditor key={provider.id} worker={worker} id={provider.id} name={provider.name} />)}</section>
}
