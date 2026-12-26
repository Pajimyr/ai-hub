import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { CORE_PLUGIN_ID, terminalWorkflowStatuses, type WorkflowDefinition, type WorkflowRun, type WorkflowState, type WorkflowTrigger } from "../../shared/workflows.ts"
import { CopyButton } from "../CopyButton.tsx"
import { Icon } from "../Icon.tsx"
import { workspaceRequest } from "../workspace-api.ts"
import { Badge, Callout, Dot, Field, ListAdd, Panel, Split, Switch, errorText, useReportDirty, useWorkspaceControls, webhookOrigin, type Tone } from "./shared.tsx"
import {
  draftFor, exportKey, exportsOf, handlersOf, insideString, kindLabel, moveStep, newDraft, parseJson, plural, runLabel, slugFor, validateDraft,
  type Draft, type ExportOption, type HandlerOption, type Issues, type NodeDraft, type TriggerDraft
} from "./workflowDraft.ts"
import { WorkflowCanvas, type CanvasTarget } from "./WorkflowCanvas.tsx"
import "../workflows.css"

type Pane = "setup" | "history" | "editor"
type EditorView = "canvas" | "form"
const emptyState: WorkflowState = { plugins: [], workflows: [], runs: [] }
const exportGroups = { tools: "nástroje", steps: "kroky", workflows: "workflows", webhooks: "webhooky" } as const
const runTone = (status: string): Tone => status === "success" ? "ok" : status === "failed" ? "bad" : status === "interrupted" || status === "suspended" ? "warn" : status === "running" || status === "queued" ? "info" : "off"
const when = (at: number) => new Date(at).toLocaleString("cs", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })
const isActive = (run: WorkflowRun) => !terminalWorkflowStatuses.includes(run.status)

/** Lets a caller (e.g. the canvas) land directly on a given pane without going through its own list. */
type BlockFocus = { kind: CanvasTarget["kind"]; id: string } | "add-step"
type StepDrop = { sourceId: string; targetId: string; after: boolean }
export type WorkflowsAutoOpen = { kind: "new"; canvas?: boolean } | { kind: "workflow"; id: string; focus?: BlockFocus; drop?: StepDrop } | { kind: "plugins"; source?: string }

export function WorkspaceWorkflows({ autoOpen }: { autoOpen?: WorkflowsAutoOpen } = {}) {
  const { workspace, view, manager, owner, busy, run, confirm, onDirtyChange, now } = useWorkspaceControls()
  const path = `/api/workspaces/workflows?workspace=${encodeURIComponent(workspace.id)}`
  const [state, setState] = useState<WorkflowState>(emptyState)
  const [loadError, setLoadError] = useState("")
  const [picked, setPicked] = useState<Pane>()
  const [draft, setDraft] = useState<Draft>()
  const [editingId, setEditingId] = useState<string>()
  const [baseline, setBaseline] = useState("")
  const [idTouched, setIdTouched] = useState(false)
  const [editorView, setEditorView] = useState<EditorView>("form")
  const [canvasInitial, setCanvasInitial] = useState<CanvasTarget | "add-step">()
  const dirty = Boolean(draft && JSON.stringify(draft) !== baseline)
  useReportDirty(onDirtyChange, dirty)
  const load = useCallback(async () => {
    const next = await workspaceRequest<WorkflowState>(path)
    setState(next)
    setLoadError("")
    return next
  }, [path])
  useEffect(() => {
    let mounted = true
    const refresh = async () => {
      try {
        const next = await workspaceRequest<WorkflowState>(path)
        if (mounted) { setState(next); setLoadError("") }
      } catch (error) { if (mounted) setLoadError(errorText(error)) }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 2500)
    return () => { mounted = false; clearInterval(timer) }
  }, [path])
  const mutate = async (body: Record<string, unknown>, notice: string) => run(async () => {
    await workspaceRequest(path, body)
    return load()
  }, notice)
  const open = (definition?: WorkflowDefinition, canvas = Boolean(definition?.nodes.length), focus?: BlockFocus, drop?: StepDrop) => {
    const original = definition ? draftFor(definition) : newDraft()
    let next = original
    if (drop && manager) {
      const from = original.nodes.findIndex(node => node.id === drop.sourceId)
      const target = original.nodes.findIndex(node => node.id === drop.targetId)
      if (from >= 0 && target >= 0 && from !== target) {
        const to = target - Number(from < target) + Number(drop.after)
        next = { ...original, nodes: moveStep(original.nodes, from, to) }
      }
    }
    setDraft(next)
    setEditingId(definition?.id)
    setBaseline(JSON.stringify(original))
    setIdTouched(Boolean(definition))
    setEditorView(canvas ? "canvas" : "form")
    const index = focus && focus !== "add-step" ? (focus.kind === "step" ? next.nodes : next.triggers).findIndex(item => item.id === focus.id) : -1
    setCanvasInitial(focus === "add-step" ? focus : focus && index >= 0 ? { kind: focus.kind, index } : undefined)
    setPicked("editor")
  }
  /** Opens a workflow (or a new one); only replacing a different unsaved draft asks first. */
  const select = (definition?: WorkflowDefinition) => {
    if (draft && editingId === definition?.id) { setPicked("editor"); return }
    if (dirty) confirm("Zahodit změny workflow?", "Rozpracované workflow není uložené.", "Zahodit změny", async () => open(definition))
    else open(definition)
  }
  const reset = () => {
    const base = JSON.parse(baseline) as Draft
    setDraft(base)
    setIdTouched(Boolean(editingId))
  }
  useEffect(() => {
    if (!autoOpen) return
    let cancelled = false
    void load().then(next => {
      if (cancelled) return
      if (autoOpen.kind === "new") open(undefined, autoOpen.canvas)
      else if (autoOpen.kind === "workflow") { const found = next.workflows.find(item => item.id === autoOpen.id); if (found) open(found, true, autoOpen.focus, autoOpen.drop) }
      else setPicked("setup")
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const workers = view.workers.filter(worker => worker.enabled !== false && !worker.local && worker.endpoint && worker.workflowCapability === 1 && (!state.signingKeys?.[worker.id] || worker.workflowKeyId === state.signingKeys[worker.id]!.keyId || worker.workflowKeyIds?.includes(state.signingKeys[worker.id]!.keyId)) && worker.workspaces.includes(workspace.id) && worker.approved.includes(workspace.id) && workspace.members[worker.ownerId])
  const selectedWorker = view.workers.find(worker => worker.id === state.mainWorkerId)
  const exports = useMemo(() => exportsOf(state.plugins), [state.plugins])
  const handlers = useMemo(() => handlersOf(state.plugins), [state.plugins])
  const gitPlugins = useMemo(() => state.plugins.filter(plugin => plugin.id !== CORE_PLUGIN_ID), [state.plugins])
  const ready = Boolean(state.mainWorkerId)
  const pane: Pane = picked === "editor" && !draft ? (ready ? "history" : "setup") : picked ?? (ready ? "history" : "setup")
  const runs = useMemo(() => state.runs.toSorted((a, b) => b.createdAt - a.createdAt), [state.runs])
  const active = runs.filter(isActive).length
  const checked = useMemo(() => draft ? validateDraft(draft, state.plugins, state.workflows, Boolean(editingId)) : undefined, [draft, state.plugins, state.workflows, editingId])
  const workerName = selectedWorker?.name ?? state.mainWorkerId
  const lastRun = (id: string) => runs.find(item => item.definition.id === id)
  const save = () => void run(async () => {
    if (!checked?.definition) throw new Error(checked?.issues.first || "Definice není platná.")
    await workspaceRequest(path, { op: "workflow-save", definition: checked.definition })
    const next = await load()
    const saved = next.workflows.find(item => item.id === checked.definition?.id)
    if (saved) { const nextDraft = draftFor(saved); setDraft(nextDraft); setEditingId(saved.id); setBaseline(JSON.stringify(nextDraft)); setIdTouched(true) }
  }, "Workflow uloženo")
  const selectedDefinition = state.workflows.find(definition => definition.id === editingId)
  return (
    <Split
      className="ws-workflows"
      detail={picked !== undefined}
      onBack={() => setPicked(undefined)}
      list={<>
        <div className="ws-list-head">Workflows<small>{state.workflows.length}</small></div>
        {state.workflows.map(definition => {
          const last = lastRun(definition.id)
          const editing = draft && editingId === definition.id
          return <button key={definition.id} type="button" className="ws-item" aria-current={pane === "editor" && editing ? "true" : undefined} onClick={() => select(definition)}>
            <strong className="wf-name"><Dot tone={last?.status === "failed" ? "bad" : definition.enabled ? "ok" : "off"} /><span>{editing && dirty ? `${draft.name} •` : definition.name}</span></strong>
            <small>{definition.enabled ? "zapnuto" : "vypnuto"} · {plural(definition.nodes.length, ["krok", "kroky", "kroků"])}{last ? ` · ${runLabel[last.status]?.toLowerCase() ?? last.status}` : ""}</small>
          </button>
        })}
        {!state.workflows.length && <p className="wk-list-empty">Zatím žádné workflow.</p>}
        {manager && <ListAdd current={pane === "editor" && Boolean(draft) && !editingId} onClick={() => select()}>Nové workflow</ListAdd>}
        <div className="ws-list-head wf-list-gap">Prostředí</div>
        <button type="button" className="ws-item" aria-current={pane === "setup" ? "true" : undefined} onClick={() => setPicked("setup")}>
          <strong className="wf-name"><Dot tone={ready ? "ok" : "warn"} /><span>Worker a pluginy</span></strong>
          <small>{state.mainWorkerId ? workerName : "bez workeru"} · {plural(gitPlugins.length, ["plugin", "pluginy", "pluginů"])}</small>
        </button>
        <button type="button" className="ws-item" aria-current={pane === "history" ? "true" : undefined} onClick={() => setPicked("history")}>
          <strong className="wf-name"><Dot tone={active ? "warn" : "off"} /><span>Běhy workflow</span></strong>
          <small>{state.runs.length ? `${plural(state.runs.length, ["běh", "běhy", "běhů"])}${active ? ` · ${active} aktivní` : ""}` : "zatím žádné"}</small>
        </button>
      </>}
    >
      <div className="wk wf">
        {loadError && <div className="wf-alert" role="alert">{loadError}</div>}
        {pane === "setup" && <SetupPane now={now} state={state} workers={workers} selectedWorker={selectedWorker} owner={owner} manager={manager} busy={busy} path={path} run={run} load={load} mutate={mutate} confirm={confirm} installOpen={autoOpen?.kind === "plugins"} installSource={autoOpen?.kind === "plugins" ? autoOpen.source : undefined} />}
        {pane === "history" && <HistoryPane runs={runs} workflows={state.workflows} manager={manager} workerName={id => view.workers.find(worker => worker.id === id)?.name ?? id} mutate={mutate} onCreate={manager ? () => select() : undefined} ready={ready} onSetup={() => setPicked("setup")} />}
        {pane === "editor" && draft && checked && <EditorPane
          view={editorView} setView={next => { setCanvasInitial(undefined); setEditorView(next) }} canvasInitial={canvasInitial} draft={draft} setDraft={setDraft} issues={checked.issues} valid={Boolean(checked.definition)} dirty={dirty} idTouched={idTouched} setIdTouched={setIdTouched}
          definition={selectedDefinition} exports={exports} handlers={handlers} state={state} runs={runs} manager={manager} busy={busy} path={path}
          workspaceId={workspace.id} workerName={id => view.workers.find(worker => worker.id === id)?.name ?? id}
          save={save} reset={reset} run={run} load={load} mutate={mutate} onSetup={() => setPicked("setup")} onHistory={() => setPicked("history")}
          onDelete={definition => confirm("Smazat workflow?", "Historie zůstane dostupná. Nové události toto workflow nespustí.", "Smazat workflow", async () => {
            await mutate({ op: "workflow-delete", id: definition.id }, "Workflow smazáno")
            setDraft(undefined); setEditingId(undefined); setBaseline(""); setPicked(undefined)
          })}
        />}
      </div>
    </Split>
  )
}

type Run = ReturnType<typeof useWorkspaceControls>["run"]
type Mutate = (body: Record<string, unknown>, notice: string) => Promise<boolean>
type Confirm = ReturnType<typeof useWorkspaceControls>["confirm"]

function Hero({ title, subtitle, badges, actions }: { title: string; subtitle?: ReactNode; badges?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="wk-hero">
      <div className="wk-hero-copy">
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {badges && <div className="wf-badges">{badges}</div>}
      {actions && <div className="wk-hero-actions">{actions}</div>}
    </header>
  )
}

/* ---------- Worker, plugins and secrets ---------- */

function SetupPane({ now, state, workers, selectedWorker, owner, manager, busy, path, run, load, mutate, confirm, installOpen, installSource }: {
  now: number; state: WorkflowState; workers: ReturnType<typeof useWorkspaceControls>["view"]["workers"]; selectedWorker: ReturnType<typeof useWorkspaceControls>["view"]["workers"][number] | undefined
  owner: boolean; manager: boolean; busy: boolean; path: string; run: Run; load: () => Promise<WorkflowState>; mutate: Mutate; confirm: Confirm; installOpen?: boolean; installSource?: string
}) {
  const [source, setSource] = useState(installSource ?? "")
  const [revision, setRevision] = useState("")
  const [trust, setTrust] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [keyWorkerId, setKeyWorkerId] = useState("")
  const keyId = keyWorkerId || state.mainWorkerId || Object.keys(state.signingKeys ?? {})[0] || ""
  const signingKey = state.signingKeys?.[keyId]
  const [secretName, setSecretName] = useState("")
  const [secretValue, setSecretValue] = useState("")
  const sourceField = useRef<HTMLDivElement>(null)
  const gitPlugins = state.plugins.filter(plugin => plugin.id !== CORE_PLUGIN_ID)
  const formShown = formOpen || Boolean(installOpen) || !gitPlugins.length
  const updating = gitPlugins.some(plugin => plugin.source === source.trim())
  const online = selectedWorker ? now - selectedWorker.lastSeen <= 15_000 : false
  const prepare = (plugin: WorkflowState["plugins"][number]) => {
    setSource(plugin.source); setRevision(""); setTrust(false); setFormOpen(true)
    requestAnimationFrame(() => sourceField.current?.querySelector("input")?.focus())
  }
  return (
    <>
      <Hero title="Worker a pluginy" subtitle="Workflow běží jen na hlavním workeru a používá kód z důvěryhodných Git pluginů." />
      <div className="wk-scroll">
        <Panel title="Hlavní worker" hint="Změna nepřesune ani neopakuje existující běhy.">
          {signingKey && <>
            <Field label="Připojení pro podpisový klíč" hint="Nejdřív worker připoj a přiřaď. Každé připojení má vlastní veřejný klíč.">{props => <select {...props} value={keyId} onChange={event => setKeyWorkerId(event.target.value)}>{Object.entries(state.signingKeys ?? {}).map(([id, key]) => <option key={id} value={id}>{key.name}</option>)}</select>}</Field>
            <Field label="Veřejný klíč připojení" hint="Na tomto workeru nastav AI_HUB_WORKFLOW_PUBLIC_KEY na tuto hodnotu. Klíč nepoužívej pro jiné zařízení.">{props => <span className="wf-url"><input {...props} className="mono" readOnly value={signingKey.publicKey} /><CopyButton text={() => signingKey.publicKey} /></span>}</Field>
          </>}
          <Field label="Worker pro workflow" hint="Offline worker ponechá požadavky ve frontě. Výběrem potvrdíš i aktuální členy a jejich maximální role pro tento server.">
            {props => <select {...props} aria-label="Worker pro workflow" value={state.mainWorkerId ?? ""} disabled={!owner || state.canSelectMainWorker === false || busy} onChange={event => void mutate({ op: "main-worker", workerId: event.target.value }, "Hlavní worker uložen")}>
              <option value="">Vyber hlavní worker</option>
              {state.mainWorkerId && !workers.some(worker => worker.id === state.mainWorkerId) && <option value={state.mainWorkerId}>{selectedWorker?.name ?? state.mainWorkerId} · nyní nedostupný</option>}
              {workers.map(worker => <option key={worker.id} value={worker.id}>{worker.name}{now - worker.lastSeen > 15_000 ? " · offline" : ""}</option>)}
            </select>}
          </Field>
          {selectedWorker && <p className="wf-status"><Dot tone={online ? "ok" : "off"} />{selectedWorker.name} je {online ? "online" : "offline"}</p>}
          {owner && state.canSelectMainWorker !== false && state.mainWorkerId && workers.some(worker => worker.id === state.mainWorkerId) && <div className="wf-actions"><button className="btn" type="button" disabled={busy} onClick={() => void mutate({ op: "main-worker", workerId: state.mainWorkerId }, "Připojení a oprávnění potvrzena")}>Potvrdit připojení a oprávnění</button><small className="wk-hint">Po změně připojení, členů nebo rolí.</small></div>}
          {(!owner || state.canSelectMainWorker === false) && <p className="wk-hint">Hlavní worker přiděluje provozovatel tohoto serveru s rolí vlastníka workspace.</p>}
          {!workers.length && <Callout tone="warn">Nejdřív připoj a přiřaď vzdálený worker s podporou workflows v nastavení workerů.</Callout>}
        </Panel>
        <Panel title="Git pluginy" hint="Každý běh si připne konkrétní commit pluginu. Vestavěné bloky (echo, text, math, podmínka) jsou dostupné vždy, bez instalace." flush actions={manager && gitPlugins.length > 0 && !formShown ? <button className="btn" type="button" onClick={() => { setSource(""); setRevision(""); setTrust(false); setFormOpen(true) }}>Přidat plugin</button> : undefined}>
          {gitPlugins.map(plugin => <div key={plugin.id} className="wk-provider">
            <div className="wk-provider-copy">
              <strong>{plugin.manifest.name}</strong>
              <p className="wf-source">{plugin.source} · <code title={plugin.revision}>{plugin.revision.slice(0, 8)}</code></p>
              <div className="wk-meta">{(Object.keys(exportGroups) as (keyof typeof exportGroups)[]).map(group => plugin.manifest.exports[group].length > 0 && <span key={group} className="wk-chip"><b>{exportGroups[group]}</b> {plugin.manifest.exports[group].join(", ")}</span>)}</div>
            </div>
            {manager && <div className="wk-provider-actions">
              <button className="btn" type="button" aria-label={`Aktualizovat plugin ${plugin.id}`} onClick={() => prepare(plugin)}>Aktualizovat</button>
              <button className="btn" type="button" aria-label={`Odebrat plugin ${plugin.id}`} onClick={() => confirm("Odebrat plugin?", "Nové běhy používající tento plugin se nespustí. Historické běhy si zachovají připnutou revizi.", "Odebrat plugin", () => mutate({ op: "plugin-remove", id: plugin.id }, "Plugin odebrán"))}>Odebrat</button>
            </div>}
          </div>)}
          {!gitPlugins.length && <p className="wk-empty-line">Zatím není nainstalovaný žádný Git plugin.{manager ? " Přidej Git repozitář s workflow pluginem." : " Plugin přidá správce workspace."}</p>}
          {manager && formShown && <form className="wf-install" onSubmit={event => { event.preventDefault(); if (!trust) return; void run(async () => { await workspaceRequest(path, { op: "plugin-install", source, ...(revision.trim() ? { revision: revision.trim() } : {}), trust: true }); setSource(""); setRevision(""); setTrust(false); setFormOpen(false); await load() }, updating ? "Plugin aktualizován" : "Plugin nainstalován") }}>
            <div className="wf-two" ref={sourceField}>
              <Field label="Git repozitář pluginu">{props => <input {...props} required value={source} placeholder="https://github.com/team/plugin.git" onChange={event => setSource(event.target.value)} />}</Field>
              <Field label="Git revize" hint="Prázdné = výchozí větev, server ji převede na commit.">{props => <input {...props} value={revision} placeholder="main" onChange={event => setRevision(event.target.value)} />}</Field>
            </div>
            <Callout tone="warn" icon="shield">Instalace spustí kód z repozitáře na workeru s jeho oprávněními.</Callout>
            <label className="ws-check"><input type="checkbox" checked={trust} onChange={event => setTrust(event.target.checked)} /> Důvěřuji tomuto repozitáři a povoluji spuštění jeho kódu na workeru.</label>
            <div className="wf-actions">
              <button type="submit" className="btn pri" disabled={busy || !trust || !source.trim()}>{updating ? "Aktualizovat plugin" : "Nainstalovat plugin"}</button>
              {gitPlugins.length > 0 && <button type="button" className="btn ghost" onClick={() => { setFormOpen(false); setSource(""); setRevision(""); setTrust(false) }}>Zavřít</button>}
            </div>
          </form>}
        </Panel>
        {manager && <Panel title="Secrets pro webhooky" hint="Hodnota zůstane v soukromém úložišti hubu, workflow ukládá jen název. Secrets pro kód pluginu nastavuje provozovatel přímo na workeru.">
          <form className="wf-secret" onSubmit={event => { event.preventDefault(); void run(async () => { await workspaceRequest(path, { op: "secret", name: secretName, value: secretValue }); setSecretValue("") }, "Secret uložen") }}>
            <div className="wf-two">
              <Field label="Název secretu">{props => <input {...props} required pattern="[a-zA-Z][\w-]{0,79}" value={secretName} onChange={event => setSecretName(event.target.value)} autoComplete="off" />}</Field>
              <Field label="Hodnota secretu">{props => <input {...props} required type="password" value={secretValue} onChange={event => setSecretValue(event.target.value)} autoComplete="new-password" />}</Field>
            </div>
            <div className="wf-actions"><button className="btn" disabled={busy || !secretName || !secretValue}>Uložit secret</button></div>
          </form>
        </Panel>}
      </div>
    </>
  )
}

/* ---------- History ---------- */

function RunRow({ item, manager, workerName, mutate, collapsed }: { collapsed?: boolean; item: WorkflowRun; manager: boolean; workerName: (id: string) => string; mutate: Mutate }) {
  const [open, setOpen] = useState(!collapsed && isActive(item))
  return (
    <details className="wf-run" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>
        <span className="wf-run-title"><strong>{item.definition.name}</strong><Badge tone={runTone(item.status)}>{runLabel[item.status] ?? item.status}</Badge><time dateTime={new Date(item.createdAt).toISOString()}>{when(item.createdAt)}</time></span>
        <span className="wf-run-sub">{item.error ? <span className="wf-run-error">{item.error}</span> : <>worker {workerName(item.workerId)} · {item.triggerId}</>}</span>
      </summary>
      <div className="wf-run-body">
        <dl className="ws-facts">
          <dt>Běh</dt><dd><code>{item.id}</code></dd>
          <dt>Worker</dt><dd>{workerName(item.workerId)}</dd>
          <dt>Definice</dt><dd>revize {item.definition.revision} · spouštěč {item.triggerId}</dd>
          <dt>Pluginy</dt><dd>{item.plugins.length ? item.plugins.map(plugin => `${plugin.id}@${plugin.revision}`).join(" · ") : "žádné"}</dd>
        </dl>
        {item.error && <p role="alert" className="wf-run-error">{item.error}</p>}
        <div className="wf-io">
          <div><h4>Vstup</h4><pre>{JSON.stringify(item.input, null, 2) ?? "Bez vstupu"}</pre></div>
          <div><h4>Výstup</h4><pre>{JSON.stringify(item.output, null, 2) ?? "Bez výsledku"}</pre></div>
        </div>
        {isActive(item) && manager && <button className="btn" type="button" onClick={() => void mutate({ op: "workflow-cancel", id: item.id }, "Zrušení požadováno")}>Zrušit běh</button>}
      </div>
    </details>
  )
}

function HistoryPane({ runs, workflows, manager, workerName, mutate, onCreate, ready, onSetup }: {
  runs: WorkflowRun[]; workflows: WorkflowDefinition[]; manager: boolean; workerName: (id: string) => string; mutate: Mutate; onCreate: (() => void) | undefined; ready: boolean; onSetup: () => void
}) {
  const [limit, setLimit] = useState(30)
  return (
    <>
      <Hero title="Běhy workflow" subtitle="Každý běh zachová vstup, definici, revize pluginů i původní worker. Přerušené vedlejší účinky se samy neopakují." />
      <div className="wk-scroll">
        {!ready && <Callout tone="warn">Workflow se nespustí, dokud není vybraný worker a nainstalovaný plugin. <button type="button" className="ws-link" onClick={onSetup}>Otevřít nastavení</button></Callout>}
        {!runs.length ? <div className="wf-empty">
          <strong>Zatím žádné běhy</strong>
          <p>{workflows.length ? "Spusť workflow ručně, nebo počkej na webhook či plán." : "Vytvoř workflow z exportů nainstalovaných pluginů."}</p>
          {!workflows.length && onCreate && <button type="button" className="btn pri" onClick={onCreate}>Vytvořit první workflow</button>}
        </div> : <Panel title="Poslední běhy" flush>
          {runs.slice(0, limit).map(item => <RunRow key={item.id} item={item} manager={manager} workerName={workerName} mutate={mutate} />)}
          {runs.length > limit && <div className="wf-more"><button type="button" className="btn" onClick={() => setLimit(limit + 30)}>Zobrazit starší ({runs.length - limit})</button></div>}
        </Panel>}
      </div>
    </>
  )
}

/* ---------- Editor ---------- */

interface EditorProps {
  view: EditorView; setView: (view: EditorView) => void
  canvasInitial?: CanvasTarget | "add-step"
  draft: Draft; setDraft: (draft: Draft) => void; issues: Issues; valid: boolean; dirty: boolean; idTouched: boolean; setIdTouched: (touched: boolean) => void
  definition: WorkflowDefinition | undefined; exports: ExportOption[]; handlers: HandlerOption[]; state: WorkflowState; runs: WorkflowRun[]
  manager: boolean; busy: boolean; path: string; workspaceId: string; workerName: (id: string) => string
  save: () => void; reset: () => void; run: Run; load: () => Promise<WorkflowState>; mutate: Mutate; onSetup: () => void; onHistory: () => void; onDelete: (definition: WorkflowDefinition) => void
}

function EditorPane(props: EditorProps) {
  const { view, setView, canvasInitial, draft, setDraft, issues, valid, dirty, idTouched, setIdTouched, definition, exports, handlers, state, runs, manager, busy, path, workspaceId, workerName, save, reset, run, load, mutate, onSetup, onHistory, onDelete } = props
  const updateNode = (index: number, patch: Partial<NodeDraft>) => setDraft({ ...draft, nodes: draft.nodes.map((node, at) => at === index ? { ...node, ...patch } : node) })
  const updateTrigger = (index: number, patch: Partial<TriggerDraft>) => setDraft({ ...draft, triggers: draft.triggers.map((trigger, at) => at === index ? { ...trigger, ...patch } : trigger) })
  const reorder = (from: number, to: number) => setDraft({ ...draft, nodes: moveStep(draft.nodes, from, to) })
  const addStep = (chosen = exports[0]): CanvasTarget | undefined => {
    if (!chosen || draft.nodes.length >= 50) return
    const previous = draft.nodes.at(-1)
    const value = previous ? `{{outputs.${previous.id}.value}}` : "{{input.value}}"
    setDraft({ ...draft, nodes: [...draft.nodes, { id: uniqueId("step", draft.nodes.map(node => node.id), draft.nodes.length + 1), kind: chosen.kind, pluginId: chosen.pluginId, export: chosen.name, inputText: `{"value":"${value}"}`, config: [] }] })
    return { kind: "step", index: draft.nodes.length }
  }
  const addTrigger = (): CanvasTarget => {
    setDraft({ ...draft, triggers: [...draft.triggers, { id: uniqueId("trigger", draft.triggers.map(trigger => trigger.id), draft.triggers.length + 1), kind: "webhook", enabled: false, auth: "bearer", inputText: "{}" }] })
    return { kind: "trigger", index: draft.triggers.length }
  }
  const stepCard = (index: number, select?: (target: CanvasTarget | undefined) => void) => <StepCard key={index} index={index} node={draft.nodes[index]!} previous={draft.nodes.slice(0, index).map(item => item.id)} exports={exports} errors={issues.nodes[index]} last={index === draft.nodes.length - 1}
    onChange={patch => updateNode(index, patch)} onMove={by => { reorder(index, index + by); select?.({ kind: "step", index: index + by }) }} onRemove={() => { setDraft({ ...draft, nodes: draft.nodes.filter((_, at) => at !== index) }); select?.(undefined) }} />
  const triggerCard = (index: number, select?: (target: CanvasTarget | undefined) => void) => {
    const trigger = draft.triggers[index]!
    return <TriggerCard key={index} index={index} trigger={trigger} errors={issues.triggers[index]} handlers={handlers} url={`${webhookOrigin()}/api/webhooks/workflows/${workspaceId}/${draft.id}/${trigger.id}`} saved={Boolean(definition)} onSetup={onSetup}
      onChange={patch => updateTrigger(index, patch)} onRemove={() => { setDraft({ ...draft, triggers: draft.triggers.filter((_, at) => at !== index) }); select?.(undefined) }} />
  }
  const changeName = (name: string) => setDraft({ ...draft, name, ...(!definition && !idTouched ? { id: slugFor(name) || draft.id } : {}) })
  const mine = runs.filter(item => item.definition.id === definition?.id).slice(0, 3)
  const latest = mine[0]
  const formRef = useRef<HTMLFieldSetElement>(null)
  const arrive = useRef<CanvasTarget | undefined>(undefined)
  const edit = (target: CanvasTarget) => { arrive.current = target; setView("form") }
  /** Canvas → form: land on the card of the selected node, so the canvas never becomes a second editor. */
  useEffect(() => {
    const target = arrive.current
    arrive.current = undefined
    if (view !== "form" || !target) return
    const card = formRef.current?.querySelector<HTMLElement>(`[data-wf-card="${target.kind}-${target.index}"]`)
    if (!card) return
    const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches
    card.scrollIntoView?.({ block: "center", behavior: calm ? "auto" : "smooth" })
    ;(card.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled)") ?? card).focus({ preventScroll: true })
    card.classList.add("wf-arrived")
    setTimeout(() => card.classList.remove("wf-arrived"), 1800)
  }, [view])
  const viewSwitch = (
    <div className="wfc-switch" role="group" aria-label="Zobrazení workflow">
      <button type="button" aria-pressed={view === "canvas"} onClick={() => setView("canvas")}><Icon name="workflow" size="s" />Canvas</button>
      <button type="button" aria-pressed={view === "form"} onClick={() => setView("form")}><Icon name="sliders" size="s" />Formulář</button>
    </div>
  )
  return (
    <>
      <Hero
        title={draft.name || "Bez názvu"}
        subtitle={definition ? <>revize {definition.revision} · {plural(draft.nodes.length, ["krok", "kroky", "kroků"])}</> : "Nové workflow · zatím neuložené"}
        badges={<><Badge tone={draft.enabled ? "ok" : "off"}>{draft.enabled ? "Zapnuto" : "Vypnuto"}</Badge>{dirty && <Badge tone="warn">Neuložené změny</Badge>}</>}
      />
      <div className="wk-scroll">
        {view === "canvas" && !definition && manager && <Field label="Název workflow" error={issues.name}>{p => <input {...p} value={draft.name} onChange={event => changeName(event.target.value)} />}</Field>}
        {view === "form" ? viewSwitch : <WorkflowCanvas key={definition?.id} viewSwitch={viewSwitch} draft={draft} issues={issues} manager={manager} onEdit={edit} initial={canvasInitial}
          onReorder={manager && !busy ? reorder : undefined}
          onAddTrigger={manager && !busy && draft.triggers.length < 20 ? addTrigger : undefined}
          renderPicker={manager && !busy && draft.nodes.length < 50 ? select => <BlockPicker exports={exports} onSetup={onSetup} onPick={chosen => select(addStep(chosen))} /> : undefined}
          renderSettings={(target, select) => <fieldset className="wf-fields wfc-block-fields" disabled={busy}><ol className="wf-steps">
            {target.kind === "step" ? stepCard(target.index, select) : triggerCard(target.index, select)}
          </ol></fieldset>}
          lastRun={latest ? { label: runLabel[latest.status] ?? latest.status, tone: runTone(latest.status), at: when(latest.createdAt), revision: latest.definition.revision } : undefined} />}
        {definition && <RunPanel definition={definition} dirty={dirty} ready={Boolean(state.mainWorkerId)} busy={busy} path={path} run={run} load={load} onSetup={onSetup} />}
        {!manager && <Callout>Úpravy workflow provádí správce workspace. Uložené workflow můžeš spustit.</Callout>}
        {view === "form" && <fieldset ref={formRef} className="wf-fields" disabled={!manager || busy}>
          <Panel title="Základ">
            <div className="wf-two">
              <Field label="Název workflow" error={issues.name}>{p => <input {...p} value={draft.name} onChange={event => changeName(event.target.value)} />}</Field>
              <Field label="ID workflow" error={issues.id} hint={definition ? "ID se po uložení nemění." : "Je součástí URL webhooků."}>{p => <input {...p} className="mono" value={draft.id} disabled={Boolean(definition)} onChange={event => { setIdTouched(true); setDraft({ ...draft, id: event.target.value }) }} />}</Field>
            </div>
            <Switch label="Zapnout workflow" checked={draft.enabled} onChange={enabled => setDraft({ ...draft, enabled })} text={draft.enabled ? "Zapnuto" : "Vypnuto"} />
          </Panel>
          <Panel title="Kroky" hint="Provádějí se shora dolů. Výstup kroku je dostupný dalším krokům." flush>
            {draft.nodes.length > 0 && <ol className="wf-steps">
              {draft.nodes.map((_, index) => stepCard(index))}
            </ol>}
            {!draft.nodes.length && <div className="wf-empty">
              <strong>Workflow zatím nemá žádný krok</strong>
              <p>{exports.length ? "Krok volá nástroj, krok nebo workflow z nainstalovaného pluginu." : "Nejdřív nainstaluj plugin, ze kterého půjde krok vybrat."}</p>
            </div>}
            <div className="wf-add">
              <button type="button" className="btn" disabled={!exports.length || draft.nodes.length >= 50} onClick={() => addStep()}><Icon name="plus" size="s" />Přidat krok</button>
              {!exports.length && <button type="button" className="ws-link" onClick={onSetup}>Přidat plugin</button>}
              {issues.general && <small className="wk-error">{issues.general}</small>}
            </div>
          </Panel>
          <Panel title="Spouštěče" hint="Kdy se workflow spustí. Bez zapnutého spouštěče ho nikdo nezavolá." flush>
            {draft.triggers.length > 0 && <ol className="wf-steps wf-triggers">
              {draft.triggers.map((_, index) => triggerCard(index))}
            </ol>}
            {!draft.triggers.length && <div className="wf-empty"><strong>Žádný spouštěč</strong><p>Workflow nepůjde spustit ručně ani automaticky.</p></div>}
            <div className="wf-add"><button type="button" className="btn" disabled={draft.triggers.length >= 20} onClick={addTrigger}><Icon name="plus" size="s" />Přidat spouštěč</button></div>
          </Panel>
        </fieldset>}
        {mine.length > 0 && <Panel title="Poslední běhy" flush actions={<button type="button" className="btn ghost sm" onClick={onHistory}>Všechny běhy</button>}>
          {mine.map(item => <RunRow collapsed key={item.id} item={item} manager={manager} workerName={workerName} mutate={mutate} />)}
        </Panel>}
      </div>
      {manager && <footer className="wk-bar">
        <span className="wk-bar-state" data-dirty={dirty ? "" : undefined}><Dot tone={dirty ? "warn" : "off"} />{dirty ? "Neuložené změny" : definition ? "Beze změn" : "Nové workflow"}</span>
        {issues.first && <span className="wk-bar-problem" role="alert">Definice není platná: {issues.first}</span>}
        <span className="wk-spacer" />
        {definition && <button className="btn danger" type="button" disabled={busy} onClick={() => onDelete(definition)}>Smazat workflow</button>}
        {dirty && <button className="btn" type="button" disabled={busy} onClick={reset}>Zahodit změny</button>}
        <button type="button" className="btn pri" disabled={busy || !valid || (Boolean(definition) && !dirty)} onClick={save}>Uložit workflow</button>
      </footer>}
    </>
  )
}

function BlockPicker({ exports, onSetup, onPick }: { exports: ExportOption[]; onSetup: () => void; onPick: (option: ExportOption) => void }) {
  const [search, setSearch] = useState("")
  const query = search.trim().toLowerCase()
  const choices = exports.filter(option => `${option.name} ${option.pluginName} ${kindLabel[option.kind]}`.toLowerCase().includes(query))
  if (!exports.length) return <button type="button" className="btn" onClick={onSetup}>Přidat plugin</button>
  return <>
    <input type="search" aria-label="Najít blok" placeholder="Najít blok…" value={search} onChange={event => setSearch(event.target.value)} />
    <ul className="wfc-block-options">
      {choices.map(option => <li key={option.key}><button type="button" onClick={() => onPick(option)}>
        <Icon name={option.kind === "step" ? "code" : option.kind} size="s" />
        <strong>{option.name}</strong><small>{option.pluginName}</small>
      </button></li>)}
    </ul>
    {!choices.length && <small>Žádný odpovídající blok</small>}
  </>
}

const uniqueId = (prefix: string, taken: string[], start: number) => {
  let number = start
  while (taken.includes(`${prefix}${number}`)) number += 1
  return `${prefix}${number}`
}

function RunPanel({ definition, dirty, ready, busy, path, run, load, onSetup }: { definition: WorkflowDefinition; dirty: boolean; ready: boolean; busy: boolean; path: string; run: Run; load: () => Promise<WorkflowState>; onSetup: () => void }) {
  const [input, setInput] = useState("{}")
  const parsed = parseJson(input)
  const manual = definition.triggers.some(trigger => trigger.kind === "manual" && trigger.enabled)
  const reason = dirty ? "Nejdřív ulož změny." : !definition.enabled ? "Workflow je vypnuté." : !manual ? "Zapni ruční spouštěč a ulož workflow." : !ready ? "Vyber hlavní worker." : ""
  return (
    <Panel title="Ruční spuštění" hint="Vstup se předá krokům jako {{input}}.">
      <Field label="Vstup ručního běhu JSON" error={parsed.ok ? undefined : "Vstup není platný JSON."}>{props => <textarea {...props} className="mono" rows={2} spellCheck={false} value={input} onChange={event => setInput(event.target.value)} />}</Field>
      <div className="wf-actions">
        <button className="btn pri" type="button" disabled={busy || Boolean(reason) || !parsed.ok} onClick={() => void run(async () => {
          if (!parsed.ok) return
          await workspaceRequest(path, { op: "workflow-run", id: definition.id, eventId: crypto.randomUUID(), input: parsed.value })
          await load()
        }, "Běh zařazen do fronty")}><Icon name="play" size="x" />Spustit workflow</button>
        {reason && <small className="wk-hint">{reason}{!ready && !reason.startsWith("Nejdřív") && <> <button type="button" className="ws-link" onClick={onSetup}>Otevřít nastavení</button></>}</small>}
      </div>
    </Panel>
  )
}

function StepCard({ index, node, previous, exports, errors, last, onChange, onMove, onRemove }: {
  index: number; node: NodeDraft; previous: string[]; exports: ExportOption[]; errors: Record<string, string> | undefined; last: boolean
  onChange: (patch: Partial<NodeDraft>) => void; onMove: (by: -1 | 1) => void; onRemove: () => void
}) {
  const number = index + 1
  const field = useRef<HTMLTextAreaElement>(null)
  const current = exportKey(node)
  const known = exports.some(item => item.key === current)
  const plugins = [...new Map(exports.map(item => [item.pluginId, item.pluginName])).entries()]
  const insert = (token: string, caret: number) => {
    const element = field.current
    const start = element?.selectionStart ?? node.inputText.length
    const end = element?.selectionEnd ?? start
    const wrapped = insideString(node.inputText, start) ? token : `"${token}"`
    const offset = insideString(node.inputText, start) ? caret : caret + 1
    onChange({ inputText: node.inputText.slice(0, start) + wrapped + node.inputText.slice(end) })
    requestAnimationFrame(() => { element?.focus(); element?.setSelectionRange(start + offset, start + offset) })
  }
  const updateRow = (at: number, patch: Partial<NodeDraft["config"][number]>) => onChange({ config: node.config.map((row, position) => position === at ? { ...row, ...patch } : row) })
  return (
    <li className="wf-step" data-wf-card={`step-${index}`} tabIndex={-1}>
      <span className="wf-index" aria-hidden="true">{number}</span>
      <div className="wf-step-main">
        <div className="wf-step-head">
          <Field label={`ID kroku ${number}`} error={errors?.id}>{props => <input {...props} className="mono" value={node.id} onChange={event => onChange({ id: event.target.value })} />}</Field>
          <Field label={`Export kroku ${number}`} error={errors?.export}>{props => <select {...props} value={current} onChange={event => { const chosen = exports.find(item => item.key === event.target.value); if (chosen) onChange({ pluginId: chosen.pluginId, kind: chosen.kind, export: chosen.name }) }}>
            {!known && <option value={current}>{node.pluginId}/{node.export} · nedostupný</option>}
            {plugins.map(([id, name]) => <optgroup key={id} label={name}>
              {exports.filter(item => item.pluginId === id).map(item => <option key={item.key} value={item.key}>{kindLabel[item.kind]} · {item.name}</option>)}
            </optgroup>)}
          </select>}</Field>
          <div className="wf-tools" role="group" aria-label={`Akce kroku ${number}`}>
            <button type="button" className="icon-btn" aria-label={`Posunout krok ${number} výš`} title="Posunout výš" disabled={index === 0} onClick={() => onMove(-1)}><Icon name="up" size="s" /></button>
            <button type="button" className="icon-btn wf-down" aria-label={`Posunout krok ${number} níž`} title="Posunout níž" disabled={last} onClick={() => onMove(1)}><Icon name="up" size="s" /></button>
            <button type="button" className="icon-btn" aria-label={`Odebrat krok ${number}`} title="Odebrat krok" onClick={onRemove}><Icon name="trash" size="s" /></button>
          </div>
        </div>
        <Field label={`Vstup kroku ${number} JSON`} error={errors?.input}>{props => <textarea {...props} ref={field} className="mono" rows={3} value={node.inputText} spellCheck={false} onChange={event => onChange({ inputText: event.target.value })} />}</Field>
        <div className="wf-chips">
          <span>Vložit mapování</span>
          <button type="button" className="btn sm mono" onClick={() => insert("{{input.}}", 8)} title="Data, která workflow dostalo při spuštění">{"{{input}}"}</button>
          {previous.map(id => <button key={id} type="button" className="btn sm mono" onClick={() => insert(`{{outputs.${id}.}}`, 11 + id.length)} title={`Výstup kroku ${id}`}>{`{{outputs.${id}}}`}</button>)}
        </div>
        <details className="wf-config" open={node.config.length > 0 || undefined}>
          <summary>Konfigurace workeru{node.config.length > 0 && ` (${node.config.length})`}</summary>
          <p className="wk-hint">Alias, který plugin dostane v <code>context.config</code>, a název hodnoty v konfiguraci workeru. Hodnoty se neukládají do workflow.</p>
          {node.config.map((row, at) => <div key={at} className="wf-config-row">
            <input aria-label={`Alias konfigurace ${number}.${at + 1}`} className="mono" placeholder="alias" value={row.alias} onChange={event => updateRow(at, { alias: event.target.value })} />
            <span aria-hidden="true">→</span>
            <input aria-label={`Reference konfigurace ${number}.${at + 1}`} className="mono" placeholder="REFERENCE" value={row.ref} onChange={event => updateRow(at, { ref: event.target.value })} />
            <button type="button" className="icon-btn" aria-label={`Odebrat konfiguraci ${number}.${at + 1}`} onClick={() => onChange({ config: node.config.filter((_, position) => position !== at) })}><Icon name="x" size="s" /></button>
          </div>)}
          {errors?.config && <small className="wk-error">{errors.config}</small>}
          <button type="button" className="btn sm" onClick={() => onChange({ config: [...node.config, { alias: "", ref: "" }] })}>Přidat alias</button>
        </details>
      </div>
    </li>
  )
}

const cronPresets = [["Každou hodinu", "0 * * * *"], ["Denně v 9:00", "0 9 * * *"], ["Po–pá v 9:00", "0 9 * * 1-5"]] as const
const zones = (() => { try { return Intl.supportedValuesOf("timeZone") } catch { return [] as string[] } })()

function TriggerCard({ index, trigger, errors, handlers, url, saved, onSetup, onChange, onRemove }: {
  index: number; trigger: TriggerDraft; errors: Record<string, string> | undefined; handlers: HandlerOption[]; url: string; saved: boolean; onSetup: () => void
  onChange: (patch: Partial<TriggerDraft>) => void; onRemove: () => void
}) {
  const number = index + 1
  return (
    <li className="wf-step wf-trigger" data-wf-card={`trigger-${index}`} tabIndex={-1}>
      <span className="wf-index" aria-hidden="true">{number}</span>
      <div className="wf-step-main">
        <div className="wf-step-head wf-trigger-head">
          <Field label={`Typ spouštěče ${number}`}>{props => <select {...props} value={trigger.kind} onChange={event => onChange({ kind: event.target.value as WorkflowTrigger["kind"], ...(event.target.value === "webhook" && !trigger.auth ? { auth: "bearer" } : {}) })}><option value="manual">Ruční tlačítko</option><option value="webhook">Webhook</option><option value="cron">CRON</option></select>}</Field>
          <Field label={`ID spouštěče ${number}`} error={errors?.id}>{props => <input {...props} className="mono" value={trigger.id} onChange={event => onChange({ id: event.target.value })} />}</Field>
          <div className="wf-tools">
            <Switch label={`Zapnout spouštěč ${number}`} checked={trigger.enabled} onChange={enabled => onChange({ enabled })} text={trigger.enabled ? "Zapnuto" : "Vypnuto"} />
            <button type="button" className="icon-btn" aria-label={`Odebrat spouštěč ${number}`} title="Odebrat spouštěč" onClick={onRemove}><Icon name="trash" size="s" /></button>
          </div>
        </div>
        {trigger.kind === "manual" && <p className="wk-hint">Workflow jde spustit tlačítkem v nastavení. Vstup zadáš při spuštění.</p>}
        {trigger.kind === "cron" && <>
          <div className="wf-two">
            <Field label={`CRON výraz ${number}`} error={errors?.cron} hint="Minuta hodina den měsíc den-v-týdnu.">{props => <input {...props} className="mono" value={trigger.cron ?? ""} placeholder="0 9 * * 1-5" onChange={event => onChange({ cron: event.target.value })} />}</Field>
            <Field label={`Časová zóna ${number}`} error={errors?.timezone}>{props => <><input {...props} list={zones.length ? `zones-${index}` : undefined} value={trigger.timezone ?? "UTC"} placeholder="Europe/Prague" onChange={event => onChange({ timezone: event.target.value })} />{zones.length > 0 && <datalist id={`zones-${index}`}>{zones.map(zone => <option key={zone} value={zone} />)}</datalist>}</>}</Field>
          </div>
          <div className="wf-chips"><span>Rychle</span>{cronPresets.map(([label, cron]) => <button key={cron} type="button" className="btn sm" onClick={() => onChange({ cron })}>{label}</button>)}</div>
          <Field label={`Vstup spouštěče ${number} JSON`} error={errors?.input}>{props => <textarea {...props} className="mono" rows={2} spellCheck={false} value={trigger.inputText} onChange={event => onChange({ inputText: event.target.value })} />}</Field>
        </>}
        {trigger.kind === "webhook" && <>
          <Field label={`URL webhooku ${number}`} hint={saved ? "Pošli POST s unikátní hlavičkou X-Event-Id. Hub přijímá požadavky i bez otevřeného prohlížeče." : "URL začne fungovat po uložení workflow. Odesílatel musí posílat unikátní X-Event-Id."}>{props => <span className="wf-url"><input {...props} className="mono" readOnly value={url} /><CopyButton text={() => url} /></span>}</Field>
          <div className="wf-two">
            <Field label={`Ověření webhooku ${number}`}>{props => <select {...props} value={trigger.auth ?? "bearer"} onChange={event => onChange({ auth: event.target.value as WorkflowTrigger["auth"] })}><option value="none">Veřejný bez ověření</option><option value="bearer">Bearer token</option><option value="hmac-sha256">HMAC SHA-256</option></select>}</Field>
            {trigger.auth !== "none" && <Field label={`Reference secretu ${number}`} error={errors?.secretRef} hint={<>Název uloženého secretu. <button type="button" className="ws-link" onClick={onSetup}>Nastavit hodnotu</button></>}>{props => <input {...props} className="mono" value={trigger.secretRef ?? ""} onChange={event => onChange({ secretRef: event.target.value || undefined })} />}</Field>}
          </div>
          <Field label={`Handler webhooku ${number}`} error={errors?.handler} hint="Handler z pluginu převede příchozí požadavek na vstup workflow.">{props => <select {...props} value={trigger.handler ? `${trigger.handler.pluginId}/${trigger.handler.export}` : ""} onChange={event => { const chosen = handlers.find(item => item.key === event.target.value); onChange({ handler: chosen ? { pluginId: chosen.pluginId, export: chosen.name } : undefined }) }}><option value="">Vestavěný generic JSON</option>{handlers.map(handler => <option key={handler.key} value={handler.key}>{handler.pluginId} / {handler.name}</option>)}</select>}</Field>
        </>}
      </div>
    </li>
  )
}
