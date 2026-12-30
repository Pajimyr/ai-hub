import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react"
import type { PermissionMode, HarnessId } from "../../shared/schema.ts"
import type { Pipeline, PipelineInput, Step } from "../../shared/workspaces.ts"
import { ConfirmDialog } from "../ConfirmDialog.tsx"
import { CopyButton } from "../CopyButton.tsx"
import { Icon } from "../Icon.tsx"
import { httpFields, insertVariable, newStep, serializeHttp, validateVariablePath } from "./model.ts"
import { Empty, errorText, Heading, Item, ListAdd, Split, useWorkspaceControls } from "./shared.tsx"

const kinds = { agent: "Agent", http: "HTTP požadavek", approval: "Schválení" }
function VariableInput({
  label,
  value,
  onChange,
  index,
  multiline = false
}: {
  label: string
  value: string
  onChange: (value: string) => void
  index: number
  multiline?: boolean
}) {
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const [open, setOpen] = useState(false)
  const [path, setPath] = useState("event.issue.title")
  const [error, setError] = useState("")
  const selection = useRef({ start: value.length, end: value.length })
  const choose = (variable: string) => {
    try {
      validateVariablePath(variable, index)
      const next = insertVariable(value, selection.current.start, selection.current.end, variable)
      onChange(next.value)
      setOpen(false)
      setError("")
      requestAnimationFrame(() => {
        field.current?.focus()
        field.current?.setSelectionRange(next.cursor, next.cursor)
      })
    } catch (cause) {
      setError(errorText(cause))
    }
  }
  const props = {
    ref: field,
    value,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(event.target.value),
    onSelect: () => {
      if (field.current)
        selection.current = {
          start: field.current.selectionStart ?? value.length,
          end: field.current.selectionEnd ?? value.length
        }
    }
  }
  return (
    <div className="ws-variable-field">
      <label>
        {label}
        {multiline ? <textarea {...props} rows={6} /> : <input {...props} />}
      </label>
      <button className="ws-link" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        Vložit proměnnou
      </button>
      {open && (
        <div className="ws-variable-picker">
          <p>Původní webhook</p>
          {["event.issue.title", "event.issue.id", "event.action", "event"].map((variable) => (
            <button className="btn" type="button" key={variable} onClick={() => choose(variable)}>
              {variable}
            </button>
          ))}
          {index > 0 && (
            <>
              <p>Výstupy předchozích kroků</p>
              {Array.from({ length: index }, (_, position) => (
                <button className="btn" type="button" key={position} onClick={() => choose(`outputs.${position}`)}>
                  Krok {position + 1} · outputs.{position}
                </button>
              ))}
            </>
          )}
          <label>
            Vlastní cesta
            <input value={path} onChange={(event) => setPath(event.target.value)} placeholder="event.issue.body" />
          </label>
          <button className="btn" type="button" onClick={() => choose(path.trim())}>
            Vložit cestu
          </button>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </div>
  )
}
function StepEditor({
  step,
  index,
  apply,
  back,
  onDirty
}: {
  step: Step
  index: number
  apply: (next: Step) => void
  back: () => void
  onDirty: (dirty: boolean) => void
}) {
  const { workspace, view } = useWorkspaceControls()
  const providers = [...new Map(view.workers.filter(worker => worker.workspaces.includes(workspace.id) && worker.approved.includes(workspace.id) && (!worker.local || worker.enabled))
    .flatMap(worker => worker.providers.filter(provider => provider.available)).map(provider => [provider.id, provider])).values()]
  const [draft, setDraft] = useState<Step>(step)
  const parsed = (() => {
    try {
      return httpFields(step.value)
    } catch {
      return undefined
    }
  })()
  const [http, setHttp] = useState(parsed ?? { url: "", method: "POST", headers: "{}", body: "{}" })
  const [raw, setRaw] = useState(step.kind === "http" && !parsed)
  const [error, setError] = useState("")
  const update = (patch: Partial<Step>) => {
    setDraft({ ...draft, ...patch })
    onDirty(true)
  }
  const updateHttp = (patch: Partial<typeof http>) => {
    setHttp({ ...http, ...patch })
    onDirty(true)
  }
  return (
    <form
      className="ws-editor"
      onSubmit={(event) => {
        event.preventDefault()
        try {
          const next = draft.kind === "http" && !raw ? { ...draft, value: serializeHttp(draft.value, http) } : draft
          if (next.kind === "http") httpFields(next.value)
          if (!next.value.trim()) throw new Error("Vyplň vstup kroku.")
          apply(next)
        } catch (cause) {
          setError(errorText(cause))
        }
      }}
    >
      <Heading
        title={`Krok ${index + 1} · ${kinds[draft.kind]}`}
        hint="Použití kroku změní rozpracovanou pipeline. Potom ji ulož."
      />
      <div className="ws-fields ws-scroll">
        <label>
          Typ kroku
          <select
            value={draft.kind}
            onChange={(event) => {
              const kind = event.target.value as Step["kind"]
              const next = newStep(kind)
              setDraft(next)
              setRaw(false)
              if (kind === "http") setHttp(httpFields(next.value))
              onDirty(true)
            }}
          >
            <option value="agent">Agent</option>
            <option value="http">HTTP požadavek</option>
            <option value="approval">Schválení</option>
          </select>
        </label>
        {draft.kind === "agent" && (
          <>
            <div className="ws-two">
              <label>
                Agent
                <select
                  value={draft.provider ?? "claude"}
                  onChange={(event) => update({ provider: event.target.value as HarnessId })}
                >
                  {!providers.some(provider => provider.id === (draft.provider ?? "claude")) && <option value={draft.provider ?? "claude"} disabled>{draft.provider ?? "claude"} · worker není dostupný</option>}
                  {providers.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
                </select>
              </label>
              <label>
                Model
                <input value={draft.model ?? ""} onChange={(event) => update({ model: event.target.value })} />
              </label>
            </div>
            <label>
              Oprávnění
              <select
                value={draft.mode ?? "ask"}
                onChange={(event) => update({ mode: event.target.value as PermissionMode })}
              >
                <option value="plan">Jen čtení</option>
                <option value="ask">Ptát se před akcí</option>
                <option value="auto-edit">Úpravy bez ptaní</option>
                <option value="full">Plný přístup</option>
              </select>
            </label>
          </>
        )}
        {draft.kind !== "http" ? (
          <VariableInput
            label={draft.kind === "agent" ? "Instrukce pro agenta" : "Zpráva ke schválení"}
            value={draft.value}
            onChange={(value) => update({ value })}
            index={index}
            multiline
          />
        ) : (
          <>
            <button
              className="btn"
              type="button"
              onClick={() => {
                try {
                  if (raw) setHttp(httpFields(draft.value))
                  else setDraft({ ...draft, value: serializeHttp(draft.value, http) })
                  setRaw(!raw)
                  setError("")
                } catch (cause) {
                  setError(errorText(cause))
                }
              }}
            >
              {raw ? "Zobrazit pole požadavku" : "Upravit celý JSON"}
            </button>
            {raw ? (
              <VariableInput
                label="HTTP požadavek jako JSON"
                value={draft.value}
                onChange={(value) => update({ value })}
                index={index}
                multiline
              />
            ) : (
              <>
                <label>
                  Metoda
                  <select value={http.method} onChange={(event) => updateHttp({ method: event.target.value })}>
                    {[...new Set([http.method, "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])].map(
                      (method) => (
                        <option key={method}>{method}</option>
                      )
                    )}
                  </select>
                </label>
                <VariableInput label="URL" value={http.url} onChange={(url) => updateHttp({ url })} index={index} />
                <VariableInput
                  label="Hlavičky, JSON objekt"
                  value={http.headers}
                  onChange={(headers) => updateHttp({ headers })}
                  index={index}
                  multiline
                />
                <VariableInput
                  label="Tělo, JSON hodnota"
                  value={http.body}
                  onChange={(body) => updateHttp({ body })}
                  index={index}
                  multiline
                />
                <p>Textové hodnoty zapisuj v uvozovkách. Proměnná jako celá hodnota zachová svůj typ.</p>
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer className="ws-footer">
        <button className="btn pri">Použít krok</button>
        <button className="btn" type="button" onClick={back}>
          Zpět na pipeline
        </button>
      </footer>
    </form>
  )
}
function PipelineEditor({
  pipeline,
  onSaved,
  onDirty
}: {
  pipeline?: Pipeline
  onSaved: (id: string) => void
  onDirty: (dirty: boolean) => void
}) {
  const { workspace, view, action, run, confirm } = useWorkspaceControls()
  const [draft, setDraft] = useState<PipelineInput>(
    pipeline ?? {
      name: "",
      enabled: true,
      responsibleId: view.account.id,
      secret: "",
      filterPath: "",
      filterValue: "",
      threadId: "",
      keyPath: "",
      steps: [newStep("agent")]
    }
  )
  const [baseline, setBaseline] = useState(JSON.stringify(draft))
  const [page, setPage] = useState<"overview" | "settings" | number>("overview")
  const [stepDirty, setStepDirty] = useState(false)
  const [pendingPage, setPendingPage] = useState<{ page: typeof page }>()
  const [reordered, setReordered] = useState(false)
  const dirty = stepDirty || JSON.stringify(draft) !== baseline
  useEffect(() => onDirty(dirty), [dirty, onDirty])
  const navigate = (next: typeof page) => {
    if (stepDirty) setPendingPage({ page: next })
    else setPage(next)
  }
  const update = (patch: Partial<PipelineInput>) => setDraft({ ...draft, ...patch })
  const move = (index: number, direction: number) => {
    const steps = [...draft.steps]
    const target = index + direction
    if (!steps[index] || !steps[target]) return
    ;[steps[index], steps[target]] = [steps[target]!, steps[index]!]
    update({ steps })
    setReordered(true)
  }
  const step = typeof page === "number" ? draft.steps[page] : undefined
  return (
    <>
      {step && typeof page === "number" ? (
        <StepEditor
          key={`${page}:${step.kind}`}
          step={step}
          index={page}
          onDirty={setStepDirty}
          back={() => navigate("overview")}
          apply={(next) => {
            update({ steps: draft.steps.map((item, index) => (index === page ? next : item)) })
            setStepDirty(false)
            setPage("overview")
          }}
        />
      ) : (
        <form
          className="ws-editor"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              const saved = await action<Pipeline>("pipeline", { name: pipeline?.id ?? "", pipeline: draft })
              setBaseline(JSON.stringify(draft))
              setReordered(false)
              onDirty(false)
              onSaved(saved.id)
            }, "Pipeline uložena")
          }}
        >
          <Heading
            title={draft.name || "Nová pipeline"}
            hint={dirty ? "Neuložené změny" : draft.enabled ? "Zapnutá pipeline" : "Vypnutá pipeline"}
          />
          <div className="ws-detail-toolbar">
            <button
              className="btn"
              type="button"
              aria-pressed={page === "overview"}
              onClick={() => navigate("overview")}
            >
              Kroky
            </button>
            <button
              className="btn"
              type="button"
              aria-pressed={page === "settings"}
              onClick={() => navigate("settings")}
            >
              Nastavení pipeline
            </button>
          </div>
          <div className="ws-fields ws-scroll">
            {page === "settings" ? (
              <>
                <label className="ws-check">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={(event) => update({ enabled: event.target.checked })}
                  />
                  Zapnout pipeline
                </label>
                <label>
                  Odpovědný správce
                  <select
                    value={draft.responsibleId}
                    onChange={(event) => update({ responsibleId: event.target.value })}
                  >
                    {Object.entries(workspace.members)
                      .filter(([, role]) => role !== "member")
                      .map(([id]) => (
                        <option key={id} value={id}>
                          {view.accounts.find((account) => account.id === id)?.name ?? id}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Sdílený klíč nebo tajemství GitHub podpisu
                  <input
                    type="password"
                    autoComplete="off"
                    value={draft.secret}
                    onChange={(event) => update({ secret: event.target.value })}
                  />
                </label>
                <label>
                  ID existujícího threadu, volitelné
                  <input value={draft.threadId} onChange={(event) => update({ threadId: event.target.value })} />
                </label>
                <div className="ws-two">
                  <label>
                    Filtr, cesta
                    <input value={draft.filterPath} onChange={(event) => update({ filterPath: event.target.value })} />
                  </label>
                  <label>
                    Hodnota
                    <input
                      value={draft.filterValue}
                      onChange={(event) => update({ filterValue: event.target.value })}
                    />
                  </label>
                </div>
              </>
            ) : (
              <>
                <div className="ws-two">
                  <label>
                    Název
                    <input value={draft.name} onChange={(event) => update({ name: event.target.value })} required />
                  </label>
                  <label>
                    Klíč threadu z události
                    <input
                      className="mono"
                      placeholder="issue.id"
                      value={draft.keyPath}
                      onChange={(event) => update({ keyPath: event.target.value })}
                    />
                  </label>
                </div>
                {pipeline && (
                  <section className="ws-block">
                    <h3>URL webhooku</h3>
                    <div className="ws-box ws-url">
                      <input
                        readOnly
                        aria-label="URL webhooku"
                        className="mono"
                        value={`${location.origin}/api/webhooks/${workspace.id}/${pipeline.id}`}
                        onFocus={(event) => event.target.select()}
                      />
                      <CopyButton text={() => `${location.origin}/api/webhooks/${workspace.id}/${pipeline.id}`} />
                    </div>
                  </section>
                )}
                <section className="ws-block">
                  <h3>Kroky</h3>
                  <p className="ws-hint">
                    Kroky se provedou postupně. Každý může použít původní událost a výstupy předchozích kroků.
                  </p>
                <ol className="ws-step-list">
                  {draft.steps.map((item, index) => (
                    <li key={index}>
                      <button type="button" className="ws-step-open" onClick={() => navigate(index)}>
                        <span className="ws-step-number">{index + 1}</span>
                        <span>
                          <strong>{kinds[item.kind]}</strong>
                          <small>{item.value || "Vyplnit krok"}</small>
                        </span>
                        <Icon name="chev-r" size="s" />
                      </button>
                      <div className="ws-step-actions">
                        <button
                          className="icon-btn"
                          type="button"
                          aria-label={`Posunout krok ${index + 1} nahoru`}
                          disabled={index === 0}
                          onClick={() => move(index, -1)}
                        >
                          ↑
                        </button>
                        <button
                          className="icon-btn"
                          type="button"
                          aria-label={`Posunout krok ${index + 1} dolů`}
                          disabled={index === draft.steps.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          ↓
                        </button>
                        <button
                          className="icon-btn"
                          type="button"
                          disabled={draft.steps.length === 1}
                          aria-label={`Odebrat krok ${index + 1}`}
                          onClick={() => {
                            update({ steps: draft.steps.filter((_, position) => position !== index) })
                            setReordered(true)
                          }}
                        >
                          ×
                        </button>
                      </div>
                    </li>
                  ))}
                </ol>
                {reordered && (
                  <p role="status">
                    Pořadí kroků se změnilo. Zkontroluj číselné odkazy outputs.0, outputs.1 a další, jejich text zůstává
                    stejný.
                  </p>
                )}
                <div className="ws-line">
                  {Object.entries(kinds).map(([kind, label]) => (
                    <button
                      className="btn"
                      type="button"
                      key={kind}
                      disabled={draft.steps.length >= 50}
                      onClick={() => {
                        const index = draft.steps.length
                        update({ steps: [...draft.steps, newStep(kind as Step["kind"])] })
                        setPage(index)
                      }}
                    >
                      + {label}
                    </button>
                  ))}
                </div>
                </section>
              </>
            )}
          </div>
          <footer className="ws-footer">
            <button className="btn pri" disabled={!draft.name.trim() || !draft.steps.length}>
              Uložit pipeline
            </button>
            {pipeline && (
              <button
                className="btn danger"
                type="button"
                onClick={() =>
                  confirm(
                    "Smazat pipeline?",
                    "Definice se odstraní. Historie dosavadních běhů zůstane zachovaná.",
                    "Smazat pipeline",
                    async () => {
                      await action("delete-pipeline", { name: pipeline.id })
                      onDirty(false)
                      onSaved("")
                    }
                  )
                }
              >
                Smazat
              </button>
            )}
          </footer>
        </form>
      )}
      {pendingPage && (
        <ConfirmDialog
          title="Zahodit úpravy kroku?"
          message="Změny tohoto kroku ještě nejsou použité v rozpracované pipeline."
          confirm="Zahodit úpravy"
          onConfirm={() => {
            setStepDirty(false)
            setPage(pendingPage.page)
          }}
          onClose={() => setPendingPage(undefined)}
        />
      )}
    </>
  )
}
export type AutomationAutoOpen = { kind: "new" } | { kind: "pipeline"; id: string }

export function WorkspaceAutomation({ autoOpen }: { autoOpen?: AutomationAutoOpen } = {}) {
  const { workspace, onDirtyChange } = useWorkspaceControls()
  const [chosen, setSelected] = useState<string | undefined>(() => autoOpen?.kind === "new" ? "new" : autoOpen?.kind === "pipeline" ? autoOpen.id : undefined)
  const selected = chosen ?? workspace.pipelines[0]?.id
  const [dirty, setDirty] = useState(false)
  const [pending, setPending] = useState<{ id?: string }>()
  const reportDirty = useCallback(
    (value: boolean) => {
      setDirty(value)
      onDirtyChange(value)
    },
    [onDirtyChange]
  )
  const select = (id?: string) => {
    if (id === selected) return
    if (dirty) setPending({ id })
    else setSelected(id)
  }
  return (
    <>
      <Split
        detail={chosen !== undefined}
        onBack={() => select()}
        list={
          <>
            <div className="ws-list-head">Pipelines</div>
            {workspace.pipelines.map((pipeline) => (
              <Item
                key={pipeline.id}
                title={pipeline.name}
                subtitle={`${pipeline.enabled ? "Zapnuto" : "Vypnuto"} · ${pipeline.steps.length} ${pipeline.steps.length === 1 ? "krok" : pipeline.steps.length >= 2 && pipeline.steps.length <= 4 ? "kroky" : "kroků"}`}
                selected={selected === pipeline.id}
                onClick={() => select(pipeline.id)}
              />
            ))}
            <ListAdd current={selected === "new"} onClick={() => select("new")}>
              Nová pipeline
            </ListAdd>
          </>
        }
      >
        {selected ? (
          <PipelineEditor
            key={selected}
            pipeline={workspace.pipelines.find((pipeline) => pipeline.id === selected)}
            onDirty={reportDirty}
            onSaved={(id) => {
              reportDirty(false)
              setSelected(id || undefined)
            }}
          />
        ) : (
          <Empty>Vyber pipeline pro nastavení webhooku a jednotlivých kroků.</Empty>
        )}
      </Split>
      {pending && (
        <ConfirmDialog
          title="Zahodit změny pipeline?"
          message="Rozpracovaná pipeline ještě není uložená."
          confirm="Zahodit změny"
          onConfirm={() => {
            reportDirty(false)
            setSelected(pending.id)
          }}
          onClose={() => setPending(undefined)}
        />
      )}
    </>
  )
}
