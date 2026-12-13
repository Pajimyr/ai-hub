import { useId, useMemo, useState, type KeyboardEvent } from "react"
import { Icon, type IconName } from "../Icon.tsx"
import type { HarnessId, HarnessRuntimeInfo, ModelInfo } from "../../shared/schema.ts"
import type { WorkerInfo } from "../../shared/workspaces.ts"
import { emptyProviderSettings, MASKED_ENV, type ProviderSettings } from "../../shared/provider-settings.ts"
import { Badge, Callout, Dot, Field, Switch, useReportDirty, useWorkspaceControls, type Tone } from "./shared.tsx"

type Health = NonNullable<WorkerInfo["providerHealth"]>[string]

const providerIcon = (id: string): IconName => (id === "claude" ? "spark" : id === "codex" ? "term" : "sliders")
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const CLAUDE_ARGS = ["chrome", "no-chrome", "debug", "debug-file", "max-budget-usd", "max-turns", "fallback-model"]
const DEFAULT_MODEL: ModelInfo = { id: "default", label: "Podle nastavení CLI", efforts: [] }

/** Same wording as before, so state reads identically everywhere a provider is listed. */
export function healthSummary(health: Health): { tone: Tone; text: string } {
  if (!health.available) return { tone: "bad", text: "CLI není dostupné" }
  return {
    tone: health.authenticated ? "ok" : "warn",
    text: `CLI dostupné · ${health.version} · ${health.authenticated ? "Přihlášeno" : "Přihlášení nepotvrzeno"}`
  }
}

/* ---------- Provider roster: which providers a worker offers, and a door to each profile ---------- */

export function ProviderRoster({
  providers,
  worker,
  selected,
  onToggle,
  onProfile
}: {
  providers: readonly HarnessRuntimeInfo[]
  worker?: WorkerInfo
  selected?: readonly HarnessId[]
  onToggle?: (id: HarnessId, enabled: boolean) => void
  onProfile?: (id: HarnessId) => void
}) {
  if (!providers.length)
    return <p className="wk-empty-line">Zařízení zatím nenabízí žádné providery. Zkontroluj, že má nainstalované CLI agentů.</p>
  return (
    <ul className="wk-providers">
      {providers.map((provider) => {
        const settings = worker?.providerSettings?.[provider.id]
        const health = worker?.providerHealth?.[provider.id]
        const state = health ? healthSummary(health) : provider.available ? { tone: "ok" as const, text: "CLI dostupné" } : { tone: "bad" as const, text: "CLI není dostupné" }
        const enabled = selected ? selected.includes(provider.id) : true
        const chips = settings
          ? [
              settings.binaryPath && { label: "CLI", value: settings.binaryPath },
              settings.homePath && { label: "Účet", value: settings.homePath },
              Object.keys(settings.environment).length > 0 && { label: "Prostředí", value: `${Object.keys(settings.environment).length}` },
              settings.customModels.length > 0 && { label: "Vlastní modely", value: `${settings.customModels.length}` }
            ].filter((chip): chip is { label: string; value: string } => !!chip)
          : []
        return (
          <li key={provider.id} className="wk-provider" data-off={enabled ? undefined : ""}>
            <span className="wk-tile" aria-hidden="true">
              <Icon name={providerIcon(provider.id)} />
            </span>
            <div className="wk-provider-copy">
              <strong>{settings?.displayName.trim() || provider.name}</strong>
              <div className="wk-meta">
                <Badge tone={state.tone}>{state.text}</Badge>
                {chips.map((chip) => (
                  <span className="wk-chip" key={chip.label} title={`${chip.label}: ${chip.value}`}>
                    <b>{chip.label}</b> {chip.value}
                  </span>
                ))}
              </div>
            </div>
            <div className="wk-provider-actions">
              {onProfile && (
                <button type="button" className="btn" onClick={() => onProfile(provider.id)}>
                  <Icon name="sliders" size="s" />
                  Profil
                </button>
              )}
              {onToggle && (
                <Switch
                  label={provider.name}
                  checked={enabled}
                  onChange={(checked) => onToggle(provider.id, checked)}
                  text={enabled ? "Povoleno" : "Nepovoleno"}
                />
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/* ---------- Profile editor: draft model ---------- */

interface EnvRow { key: number; name: string; value: string; stored: boolean; wasStored: boolean; reveal: boolean }
interface ModelRow { key: number; id: string; label: string; efforts: string }
interface Draft {
  displayName: string
  binaryPath: string
  homePath: string
  env: EnvRow[]
  models: ModelRow[]
  hidden: string[]
  favorite: string[]
  order: string[]
  overrides: string
  args: string
}
let rowKey = 0
const nextKey = () => ++rowKey

const toDraft = (settings: ProviderSettings): Draft => ({
  displayName: settings.displayName,
  binaryPath: settings.binaryPath,
  homePath: settings.homePath,
  // Stored values never come back from the server; a row only remembers that one exists.
  env: Object.keys(settings.environment).map((name) => ({ key: nextKey(), name, value: "", stored: true, wasStored: true, reveal: false })),
  models: settings.customModels.map((model) => ({ key: nextKey(), id: model.id, label: model.label, efforts: model.efforts.join(", ") })),
  hidden: [...settings.hiddenModels],
  favorite: [...settings.favoriteModels],
  order: [...settings.modelOrder],
  overrides: settings.configOverrides.join("\n"),
  args: Object.entries(settings.extraArgs).map(([key, value]) => (value === null ? key : `${key}=${value}`)).join("\n")
})
const splitList = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean)
const toSettings = (draft: Draft): ProviderSettings => {
  const environment: Record<string, string> = {}
  for (const row of draft.env) {
    const name = row.name.trim()
    if (!name && !row.value && !row.stored) continue
    environment[name] = row.stored ? MASKED_ENV : row.value
  }
  const extraArgs: Record<string, string | null> = {}
  for (const line of draft.args.split("\n")) {
    const text = line.trim()
    if (!text) continue
    const index = text.indexOf("=")
    if (index < 0) extraArgs[text.replace(/^--/, "")] = null
    else extraArgs[text.slice(0, index).trim().replace(/^--/, "")] = text.slice(index + 1).trim()
  }
  return {
    displayName: draft.displayName,
    binaryPath: draft.binaryPath.trim(),
    homePath: draft.homePath.trim(),
    environment,
    customModels: draft.models
      .filter((model) => model.id.trim() || model.label.trim() || model.efforts.trim())
      .map((model) => ({ id: model.id.trim(), label: model.label.trim(), efforts: splitList(model.efforts) })),
    hiddenModels: draft.hidden,
    favoriteModels: draft.favorite,
    modelOrder: draft.order,
    configOverrides: draft.overrides.split("\n").map((line) => line.trim()).filter(Boolean),
    extraArgs
  }
}
const snapshot = (draft: Draft) => {
  const settings = toSettings(draft)
  return JSON.stringify({ ...settings, hiddenModels: settings.hiddenModels.toSorted(), favoriteModels: settings.favoriteModels.toSorted() })
}
/** After a successful save every typed value is stored server-side, so it is dropped from the page. */
const markStored = (draft: Draft): Draft => ({
  ...draft,
  env: draft.env
    .filter((row) => row.name.trim() || row.value || row.stored)
    .map((row) => ({ ...row, name: row.name.trim(), value: "", stored: true, wasStored: true, reveal: false }))
})
const pathProblem = (value: string) => {
  const path = value.trim()
  return path.includes("/") && !path.startsWith("/") && !path.startsWith("~/") ? "Použij absolutní cestu nebo cestu začínající ~/ (případně název příkazu v PATH)." : ""
}

export type Tab = "general" | "env" | "models" | "advanced"

/* ---------- Profile editor ---------- */

export function ProviderProfileEditor({
  worker,
  provider,
  tab,
  onTab,
  onClose,
  onDirty
}: {
  worker: WorkerInfo
  provider: HarnessRuntimeInfo
  tab: Tab
  onTab: (tab: Tab) => void
  onClose: () => void
  onDirty: (dirty: boolean) => void
}) {
  const { view, action, run, busy, confirm } = useWorkspaceControls()
  const id = provider.id
  const name = provider.name
  const formId = useId()
  const [baseline, setBaseline] = useState(() => toDraft(worker.providerSettings?.[id] ?? emptyProviderSettings()))
  const [draft, setDraft] = useState(baseline)
  const [checked, setChecked] = useState<Health>()
  const health = checked ?? worker.providerHealth?.[id]
  const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }))
  const dirty = snapshot(draft) !== snapshot(baseline)
  useReportDirty(onDirty, dirty)

  const request = (op: string) =>
    action<Health | { pending: true }>(op, { workerId: worker.id, providerId: id, providerConfig: toSettings(draft) })

  /* Models offered by this provider on this worker, in the order the server will apply. */
  const models = useMemo(() => {
    const own = worker.providers.find((item) => item.id === id)?.models ?? []
    const local = worker.local ? (view.localProviders ?? []).find((item) => item.id === id)?.models ?? [] : []
    const base = [...local, ...own]
    const known = new Map<string, ModelInfo & { custom?: boolean }>()
    for (const model of base.length ? base : [DEFAULT_MODEL]) known.set(model.id, model)
    for (const model of draft.models)
      if (model.id.trim()) known.set(model.id.trim(), { id: model.id.trim(), label: model.label.trim() || model.id.trim(), efforts: splitList(model.efforts), custom: true })
    for (const hidden of draft.hidden) if (!known.has(hidden)) known.set(hidden, { id: hidden, label: hidden, efforts: [] })
    const index = (model: { id: string }) => (draft.order.includes(model.id) ? draft.order.indexOf(model.id) : draft.order.length)
    const favorite = (model: { id: string }) => Number(draft.favorite.includes(model.id))
    return [...known.values()].toSorted((a, b) => favorite(b) - favorite(a) || index(a) - index(b))
  }, [worker.providers, worker.local, view.localProviders, id, draft.models, draft.hidden, draft.favorite, draft.order])
  const toggle = (key: "hidden" | "favorite", model: string) =>
    update({ [key]: draft[key].includes(model) ? draft[key].filter((value) => value !== model) : [...draft[key], model] })
  const move = (model: string, direction: -1 | 1) => {
    const ids = models.map((item) => item.id)
    const from = ids.indexOf(model)
    const to = from + direction
    if (to < 0 || to >= ids.length || draft.favorite.includes(ids[to]!) !== draft.favorite.includes(model)) return
    ;[ids[from], ids[to]] = [ids[to]!, ids[from]!]
    update({ order: ids })
  }
  const canMove = (model: string, direction: -1 | 1) => {
    const ids = models.map((item) => item.id)
    const to = ids.indexOf(model) + direction
    return to >= 0 && to < ids.length && draft.favorite.includes(ids[to]!) === draft.favorite.includes(model)
  }

  /* Problems that the server would reject anyway, shown where they happen. */
  const duplicateEnv = (row: EnvRow) => !!row.name.trim() && draft.env.filter((other) => other.name.trim() === row.name.trim()).length > 1
  const envProblem = (row: EnvRow) =>
    row.stored || (!row.name.trim() && !row.value) ? "" : !row.name.trim() ? "Zadej název proměnné." : !ENV_NAME.test(row.name.trim()) ? "Písmena, číslice a podtržítko; nesmí začínat číslicí." : duplicateEnv(row) ? "Název je uvedený vícekrát." : ""
  const customIds = draft.models.map((model) => model.id.trim()).filter(Boolean)
  const modelProblem = (model: ModelRow) =>
    !model.id.trim() && !model.label.trim() && !model.efforts.trim() ? "" : !model.id.trim() || !model.label.trim() ? "Model potřebuje ID i název." : customIds.filter((value) => value === model.id.trim()).length > 1 ? "ID musí být jedinečné." : ""
  const problems = [
    pathProblem(draft.binaryPath) && "Cesta k CLI není platná.",
    pathProblem(draft.homePath) && "Domovský adresář účtu není platný.",
    draft.env.some((row) => envProblem(row)) && "Oprav proměnné prostředí.",
    draft.models.some((model) => modelProblem(model)) && "Oprav vlastní modely."
  ].filter((problem): problem is string => !!problem)

  const save = () =>
    void run(async () => {
      const result = await request("configure-worker-provider")
      if ("available" in result) setChecked(result)
      const next = markStored(draft)
      setDraft(next)
      setBaseline(next)
    }, "Konfigurace providera uložena")
  const tabs: ReadonlyArray<{ id: Tab; label: string; count?: number }> = [
    { id: "general", label: "Obecné" },
    { id: "env", label: "Prostředí", count: draft.env.length },
    { id: "models", label: "Modely", count: models.length },
    { id: "advanced", label: "Pokročilé", count: id === "codex" ? draft.overrides.split("\n").filter((line) => line.trim()).length : draft.args.split("\n").filter((line) => line.trim()).length }
  ]
  const onTabKey = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
    if (!step) return
    event.preventDefault()
    const next = tabs[(tabs.findIndex((item) => item.id === tab) + step + tabs.length) % tabs.length]!
    onTab(next.id)
    requestAnimationFrame(() => document.getElementById(`${formId}-tab-${next.id}`)?.focus())
  }
  const state = health ? healthSummary(health) : undefined
  const homeName = id === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"

  return (
    <div className="wk wk-profile">
      <header className="wk-hero">
        <span className="wk-tile big" aria-hidden="true">
          <Icon name={providerIcon(id)} />
        </span>
        <div className="wk-hero-copy">
          <button type="button" className="wk-crumb" onClick={() => dirty ? confirm("Zahodit neuložené změny?", "Změny profilu, které jsi neuložil, se ztratí.", "Zahodit změny", async () => onClose()) : onClose()}>
            ‹ {worker.name}
          </button>
          <h2>{draft.displayName.trim() || name}</h2>
          <p>Profil providera · nastavení platí jen pro toto zařízení</p>
        </div>
        {state && <Badge tone={state.tone}>{state.text}</Badge>}
      </header>
      <div className="wk-tabs" role="tablist" aria-label="Sekce profilu" onKeyDown={onTabKey}>
        {tabs.map((item) => (
          <button
            key={item.id}
            id={`${formId}-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            aria-controls={`${formId}-panel-${item.id}`}
            tabIndex={tab === item.id ? 0 : -1}
            onClick={() => onTab(item.id)}
          >
            {item.label}
            {item.count ? <small>{item.count}</small> : null}
          </button>
        ))}
      </div>
      <form
        id={formId}
        className="wk-scroll wk-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!problems.length) save()
        }}
      >
        {/* General */}
        <div role="tabpanel" id={`${formId}-panel-general`} aria-labelledby={`${formId}-tab-general`} hidden={tab !== "general"} className="wk-stack">
          <section className="wk-panel">
            <header><div><h3>Název a spuštění</h3><p>Jak se provider jmenuje v nabídce a jaké CLI worker spouští.</p></div></header>
            <div className="wk-panel-body wk-grid">
              <Field label="Název" hint="Prázdný název použije výchozí.">
                {(props) => <input {...props} value={draft.displayName} maxLength={100} placeholder={name} onChange={(event) => update({ displayName: event.target.value })} />}
              </Field>
              <Field label="Cesta k CLI" hint={`Prázdná použije příkaz „${id}“ z PATH zařízení.`} error={pathProblem(draft.binaryPath)}>
                {(props) => <input {...props} className="mono" value={draft.binaryPath} placeholder={id} onChange={(event) => update({ binaryPath: event.target.value })} />}
              </Field>
              <Field label={<>Konfigurační adresář účtu <code>{homeName}</code></>} hint="Jiný adresář umožní použít jiný účet nebo přihlášení." error={pathProblem(draft.homePath)}>
                {(props) => <input {...props} className="mono" value={draft.homePath} placeholder={id === "codex" ? "~/.codex" : "~/.claude"} onChange={(event) => update({ homePath: event.target.value })} />}
              </Field>
            </div>
          </section>
          <section className="wk-panel">
            <header>
              <div><h3>Stav CLI</h3><p>Zkontroluje CLI a přihlášení s hodnotami z formuláře, i když ještě nejsou uložené.</p></div>
              {worker.local && (
                <div className="wk-panel-actions">
                  <button type="button" className="btn" disabled={busy || problems.length > 0} onClick={() => void run(async () => setChecked((await request("check-worker-provider")) as Health), "Kontrola dokončena")}>
                    <Icon name="check" size="s" />
                    Ověřit CLI a přihlášení
                  </button>
                </div>
              )}
            </header>
            <div className="wk-panel-body">
              {health ? (
                <p role="status" className="wk-health">
                  <Dot tone={state!.tone} />
                  {state!.text}
                  <small>Zkontrolováno {new Date(health.checkedAt).toLocaleString("cs-CZ")}</small>
                </p>
              ) : (
                <p className="wk-empty-line">Zatím neověřeno.</p>
              )}
              {!worker.local && <p className="wk-hint">Vzdálený worker kontroluje CLI na svém zařízení při příštím spojení. Uložená změna se na něm projeví tehdy.</p>}
            </div>
          </section>
        </div>

        {/* Environment */}
        <div role="tabpanel" id={`${formId}-panel-env`} aria-labelledby={`${formId}-tab-env`} hidden={tab !== "env"} className="wk-stack">
          <section className="wk-panel">
            <header>
              <div><h3>Proměnné prostředí</h3><p>Přepíšou proměnné zařízení jen pro procesy tohoto providera.</p></div>
              <div className="wk-panel-actions">
                <button type="button" className="btn" onClick={() => update({ env: [...draft.env, { key: nextKey(), name: "", value: "", stored: false, wasStored: false, reveal: false }] })}>
                  <Icon name="plus" size="s" />
                  Přidat proměnnou
                </button>
              </div>
            </header>
            {draft.env.length === 0 ? (
              <div className="wk-panel-body"><p className="wk-empty-line">Žádné vlastní proměnné. Provider používá prostředí zařízení.</p></div>
            ) : (
              <div className="wk-table">
                <div className="wk-table-head wk-env-row" aria-hidden="true"><span>Název</span><span>Hodnota</span><span /></div>
                {draft.env.map((row, index) => {
                  const problem = envProblem(row)
                  const patch = (change: Partial<EnvRow>) => update({ env: draft.env.map((item) => (item.key === row.key ? { ...item, ...change } : item)) })
                  return (
                    <div className="wk-table-row" key={row.key}>
                      <div className="wk-env-row">
                        <input className="mono" aria-label={`Název proměnné ${index + 1}`} value={row.name} readOnly={row.wasStored} placeholder="NÁZEV" aria-invalid={problem ? true : undefined} onChange={(event) => patch({ name: event.target.value })} />
                        {row.stored ? (
                          <div className="wk-stored">
                            <Icon name="lock" size="s" />
                            <span>Uložená hodnota</span>
                            <button type="button" className="btn sm" aria-label={`Změnit hodnotu proměnné ${index + 1}`} onClick={() => patch({ stored: false, value: "" })}>Změnit</button>
                          </div>
                        ) : (
                          <div className="wk-secret">
                            <input
                              aria-label={`Hodnota proměnné ${index + 1}`}
                              type={row.reveal ? "text" : "password"}
                              autoComplete="new-password"
                              className="mono"
                              value={row.value}
                              placeholder={row.wasStored ? "Nová hodnota" : "Hodnota"}
                              onChange={(event) => patch({ value: event.target.value })}
                            />
                            <button type="button" className="icon-btn" aria-label={row.reveal ? "Skrýt hodnotu" : "Zobrazit hodnotu"} aria-pressed={row.reveal} onClick={() => patch({ reveal: !row.reveal })}>
                              <Icon name={row.reveal ? "eyeoff" : "eye"} size="s" />
                            </button>
                            {row.wasStored && <button type="button" className="btn sm" onClick={() => patch({ stored: true, value: "", reveal: false })}>Ponechat uloženou</button>}
                          </div>
                        )}
                        <button type="button" className="icon-btn" title="Odebrat proměnnou" aria-label={`Odebrat proměnnou ${index + 1}`} onClick={() => update({ env: draft.env.filter((item) => item.key !== row.key) })}>
                          <Icon name="trash" size="s" />
                        </button>
                      </div>
                      {problem && <small className="wk-error">{problem}</small>}
                    </div>
                  )
                })}
              </div>
            )}
          </section>
          <Callout icon="lock">Hodnoty se zpět do klienta neposílají. Nezměněná uložená hodnota zůstane zachovaná. Odstranění řádku obnoví prostředí zařízení.</Callout>
        </div>

        {/* Models */}
        <div role="tabpanel" id={`${formId}-panel-models`} aria-labelledby={`${formId}-tab-models`} hidden={tab !== "models"} className="wk-stack">
          <section className="wk-panel">
            <header>
              <div><h3>Vlastní modely</h3><p>Modely, které CLI samo nenabízí. Effort uveď od nejslabšího, oddělený čárkou.</p></div>
              <div className="wk-panel-actions">
                <button type="button" className="btn" onClick={() => update({ models: [...draft.models, { key: nextKey(), id: "", label: "", efforts: "" }] })}>
                  <Icon name="plus" size="s" />
                  Přidat vlastní model
                </button>
              </div>
            </header>
            {draft.models.length === 0 ? (
              <div className="wk-panel-body"><p className="wk-empty-line">Žádné vlastní modely.</p></div>
            ) : (
              <div className="wk-table">
                <div className="wk-table-head wk-model-edit" aria-hidden="true"><span>ID modelu</span><span>Název</span><span>Effort</span><span /></div>
                {draft.models.map((model, index) => {
                  const problem = modelProblem(model)
                  const patch = (change: Partial<ModelRow>) => update({ models: draft.models.map((item) => (item.key === model.key ? { ...item, ...change } : item)) })
                  return (
                    <div className="wk-table-row" key={model.key}>
                      <div className="wk-model-edit">
                        <input className="mono" aria-label={`ID modelu ${index + 1}`} placeholder="ID modelu" value={model.id} aria-invalid={problem ? true : undefined} onChange={(event) => patch({ id: event.target.value })} />
                        <input aria-label={`Název modelu ${index + 1}`} placeholder="Název modelu" value={model.label} onChange={(event) => patch({ label: event.target.value })} />
                        <input className="mono" aria-label={`Effort modelu ${index + 1}`} placeholder="low, medium, high" value={model.efforts} onChange={(event) => patch({ efforts: event.target.value })} />
                        <button type="button" className="icon-btn" title="Odebrat model" aria-label={`Odebrat model ${index + 1}`} onClick={() => update({ models: draft.models.filter((item) => item.key !== model.key) })}>
                          <Icon name="trash" size="s" />
                        </button>
                      </div>
                      {problem && <small className="wk-error">{problem}</small>}
                    </div>
                  )
                })}
              </div>
            )}
          </section>
          <section className="wk-panel">
            <header>
              <div><h3>Nabídka modelů</h3><p>Oblíbené se řadí nahoru, skryté se v nabídce neukážou. Pořadí měň šipkami.</p></div>
              {draft.order.length > 0 && (
                <div className="wk-panel-actions">
                  <button type="button" className="btn" onClick={() => update({ order: [] })}>Výchozí pořadí</button>
                </div>
              )}
            </header>
            <ul className="wk-models">
              {models.map((model) => {
                const hidden = draft.hidden.includes(model.id)
                const favorite = draft.favorite.includes(model.id)
                const custom = model.custom
                return (
                  <li key={model.id} className="wk-model" data-hidden={hidden ? "" : undefined}>
                    <span className="wk-reorder">
                      <button type="button" className="icon-btn" aria-label={`Posunout ${model.label} výš`} disabled={!canMove(model.id, -1)} onClick={() => move(model.id, -1)}><Icon name="up" size="x" /></button>
                      <button type="button" className="icon-btn" aria-label={`Posunout ${model.label} níž`} disabled={!canMove(model.id, 1)} onClick={() => move(model.id, 1)}><Icon name="up" size="x" className="flip" /></button>
                    </span>
                    <span className="wk-model-copy">
                      <strong>{model.label}</strong>
                      <code>{model.id}</code>
                      {custom && <Badge tone="info">Vlastní</Badge>}
                      {model.efforts.length > 0 && <span className="wk-efforts">{model.efforts.map((effort) => <span key={effort} className="wk-chip">{effort}</span>)}</span>}
                    </span>
                    <label className="wk-toggle" data-kind="favorite" data-on={favorite ? "" : undefined} title="Oblíbený model se řadí nahoru">
                      <input type="checkbox" aria-label={`Oblíbený ${model.label}`} checked={favorite} onChange={() => toggle("favorite", model.id)} />
                      <Icon name="star" size="s" />
                      <span>Oblíbený</span>
                    </label>
                    <label className="wk-toggle" data-on={hidden ? undefined : ""} title="Skrytý model se v nabídce neukáže">
                      <input type="checkbox" aria-label={`Zobrazit ${model.label}`} checked={!hidden} onChange={() => toggle("hidden", model.id)} />
                      <Icon name={hidden ? "eyeoff" : "eye"} size="s" />
                      <span>Zobrazit</span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </section>
        </div>

        {/* Advanced */}
        <div role="tabpanel" id={`${formId}-panel-advanced`} aria-labelledby={`${formId}-tab-advanced`} hidden={tab !== "advanced"} className="wk-stack">
          <section className="wk-panel">
            <header>
              <div>
                <h3>{id === "codex" ? "Codex config overrides" : "Argumenty Claude"}</h3>
                <p>{id === "codex" ? "Jeden override na řádek, ve tvaru klíč=hodnota." : "Jeden argument na řádek: název nebo název=hodnota."}</p>
              </div>
            </header>
            <div className="wk-panel-body wk-stack">
              {id === "codex" ? (
                <Field label="Overrides" hint="Například model_auto_compact_token_limit=150000.">
                  {(props) => <textarea {...props} className="ta mono" rows={6} placeholder="model_auto_compact_token_limit=150000" value={draft.overrides} onChange={(event) => update({ overrides: event.target.value })} />}
                </Field>
              ) : (
                <>
                  <Field label="Argumenty" hint="Úvodní -- se doplní samo.">
                    {(props) => <textarea {...props} className="ta mono" rows={6} placeholder={"chrome\nmax-budget-usd=5"} value={draft.args} onChange={(event) => update({ args: event.target.value })} />}
                  </Field>
                  <div className="wk-quick" aria-label="Podporované argumenty">
                    {CLAUDE_ARGS.map((arg) => {
                      const used = draft.args.split("\n").some((line) => line.trim().replace(/^--/, "").split("=")[0] === arg)
                      return (
                        <button key={arg} type="button" className="btn sm" disabled={used} onClick={() => update({ args: `${draft.args.trimEnd()}${draft.args.trim() ? "\n" : ""}${arg}${/^(debug-file|max-|fallback)/.test(arg) ? "=" : ""}` })}>
                          + {arg}
                        </button>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          </section>
          <Callout>Oprávnění, MCP a instrukce dál řídí workspace. Codex SDK podporuje config overrides; obecné argumenty app-serveru z T3 Code se zde nepoužívají.</Callout>
        </div>
      </form>
      <footer className="wk-bar">
        <span className="wk-bar-state" data-dirty={dirty ? "" : undefined}>
          <Dot tone={dirty ? "warn" : "off"} />
          {dirty ? "Neuložené změny" : "Beze změn"}
        </span>
        {problems[0] && <span className="wk-bar-problem">{problems[0]}</span>}
        <span className="wk-spacer" />
        <button type="button" className="btn ghost" onClick={() => setDraft(toDraft(emptyProviderSettings()))} title="Vyprázdní formulář. Uložením se vrátí výchozí chování.">
          Obnovit výchozí hodnoty
        </button>
        <button type="button" className="btn" disabled={!dirty} onClick={() => setDraft(baseline)}>Zahodit změny</button>
        <button className="btn pri" type="submit" form={formId} disabled={busy || !dirty || problems.length > 0}>Uložit konfiguraci providera</button>
      </footer>
    </div>
  )
}
