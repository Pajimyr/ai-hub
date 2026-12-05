import { useContext, useState } from "react"
import type { PermissionMode } from "../shared/schema.ts"
import {
  canManage,
  type Pipeline,
  type ResourceConfig,
  type Step,
  type Workspace
} from "../shared/workspaces.ts"
import { ConfirmDialog } from "./ConfirmDialog.tsx"
import { Icon } from "./Icon.tsx"
import { WorkspaceContext, type WorkspaceUi } from "./workspace-context.ts"
import { apiUrl, switchWorkspace, workspaceAction, workspaceRequest } from "./workspace-api.ts"

const reportText = (error: unknown) => (error instanceof Error ? error.message : String(error))
const roleLabel = { owner: "Vlastník", admin: "Správce", member: "Člen" }
const stateLabel: Record<string, string> = {
  queued: "Ve frontě",
  running: "Probíhá",
  done: "Dokončeno",
  interrupted: "Přerušeno",
  abandoned: "Opuštěno",
  cancelled: "Zrušeno",
  approval: "Čeká na schválení",
  failed: "Selhalo",
  unknown: "Neznámý výsledek"
}
const EMPTY: Step = { kind: "agent", value: "", provider: "demo", model: "demo-fast" }
function PipelineEditor({
  workspace,
  accountId,
  save
}: {
  workspace: Workspace
  accountId: string
  save: (op: string, fields: Record<string, unknown>) => Promise<void>
}) {
  const [name, setName] = useState("")
  const [secret, setSecret] = useState("")
  const [responsibleId, setResponsible] = useState(accountId)
  const [threadId, setThread] = useState("")
  const [keyPath, setKey] = useState("")
  const [filterPath, setFilterPath] = useState("")
  const [filterValue, setFilterValue] = useState("")
  const [steps, setSteps] = useState<Step[]>([{ ...EMPTY }])
  const [editing, setEditing] = useState("")
  const edit = (p: Pipeline) => {
    setEditing(p.id)
    setName(p.name)
    setSecret(p.secret)
    setResponsible(p.responsibleId)
    setThread(p.threadId)
    setKey(p.keyPath)
    setFilterPath(p.filterPath)
    setFilterValue(p.filterValue)
    setSteps([...p.steps])
  }
  return (
    <section>
      <h3>Webhook pipelines</h3>
      {workspace.pipelines.map((p) => (
        <div className="ws-row" key={p.id}>
          <span>
            {p.name} · {p.enabled ? "Zapnuto" : "Vypnuto"}
          </span>
          <button onClick={() => edit(p)}>Upravit</button>
          <button
            onClick={() => void save("pipeline", { name: p.id, pipeline: { ...p, enabled: !p.enabled } })}
          >
            {p.enabled ? "Vypnout" : "Zapnout"}
          </button>
          <button onClick={() => void save("delete-pipeline", { name: p.id })}>Smazat</button>
          <code>{`${location.origin}/api/webhooks/${workspace.id}/${p.id}`}</code>
        </div>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save("pipeline", {
            name: editing,
            pipeline: {
              name,
              enabled: true,
              responsibleId,
              secret,
              threadId,
              keyPath,
              filterPath,
              filterValue,
              steps
            }
          })
        }}
      >
        <label>
          Název
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label>
          Odpovědný správce
          <select value={responsibleId} onChange={(e) => setResponsible(e.target.value)}>
            {Object.entries(workspace.members)
              .filter(([, role]) => canManage(role))
              .map(([id]) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
          </select>
        </label>
        <label>
          Sdílený klíč nebo tajemství GitHub podpisu, volitelné
          <input
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            autoComplete="off"
          />
        </label>
        <label>
          ID existujícího threadu, volitelné
          <input value={threadId} onChange={(e) => setThread(e.target.value)} />
        </label>
        <label>
          Klíč threadu z události, např. issue.id
          <input value={keyPath} onChange={(e) => setKey(e.target.value)} />
        </label>
        <div className="ws-row">
          <label>
            Filtr, cesta
            <input value={filterPath} onChange={(e) => setFilterPath(e.target.value)} />
          </label>
          <label>
            Hodnota
            <input value={filterValue} onChange={(e) => setFilterValue(e.target.value)} />
          </label>
        </div>
        <p>
          Hodnoty z události a předchozích kroků použij jako {"{{event.issue.title}}"} nebo {"{{outputs.0}}"}.
          HTTP krok přijímá objekt s url, method, headers a body.
        </p>
        {steps.map((step, index) => (
          <fieldset key={index}>
            <legend>Krok {index + 1}</legend>
            <select
              aria-label="Typ kroku"
              value={step.kind}
              onChange={(e) =>
                setSteps(
                  steps.map((s, i) => (i === index ? { ...s, kind: e.target.value as Step["kind"] } : s))
                )
              }
            >
              <option value="agent">Agent</option>
              <option value="http">HTTP požadavek</option>
              <option value="approval">Schválení</option>
            </select>
            {step.kind === "agent" && (
              <div className="ws-row">
                <select
                  aria-label="Agent"
                  value={step.provider ?? "demo"}
                  onChange={(e) =>
                    setSteps(
                      steps.map((s, i) =>
                        i === index ? { ...s, provider: e.target.value as Step["provider"] } : s
                      )
                    )
                  }
                >
                  <option>demo</option>
                  <option>claude</option>
                  <option>codex</option>
                </select>
                <input
                  aria-label="Model"
                  value={step.model ?? "demo-fast"}
                  onChange={(e) =>
                    setSteps(steps.map((s, i) => (i === index ? { ...s, model: e.target.value } : s)))
                  }
                />
              </div>
            )}
            <textarea
              aria-label="Vstup kroku"
              value={step.value}
              onChange={(e) =>
                setSteps(steps.map((s, i) => (i === index ? { ...s, value: e.target.value } : s)))
              }
            />
            <button type="button" onClick={() => setSteps(steps.filter((_, i) => i !== index))}>
              Odebrat krok
            </button>
          </fieldset>
        ))}
        <div className="ws-row">
          <button type="button" onClick={() => setSteps([...steps, { ...EMPTY }])}>
            Přidat krok
          </button>
          <button type="submit">Uložit pipeline</button>
        </div>
      </form>
    </section>
  )
}
function Resources({
  workspace,
  save
}: {
  workspace: Workspace
  save: (op: string, fields: Record<string, unknown>) => Promise<void>
}) {
  const [config, setConfig] = useState<ResourceConfig>(workspace.resources)
  const [catalog, setCatalog] = useState<ResourceConfig["skills"]>([])
  const [error, setError] = useState("")
  return (
    <section>
      <h3>MCPs a skills</h3>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save("resources", { resources: config })
        }}
      >
        <label>
          Nejvyšší povolený režim
          <select
            value={config.maxMode}
            onChange={(e) => setConfig({ ...config, maxMode: e.target.value as PermissionMode })}
          >
            <option value="plan">Jen čtení</option>
            <option value="ask">Ptát se před akcí</option>
            <option value="auto-edit">Úpravy bez ptaní</option>
            <option value="full">Plný přístup</option>
          </select>
        </label>
        {config.mcps.map((m, index) => (
          <div className="ws-row" key={index}>
            <input
              aria-label="Jméno MCP"
              placeholder="Jméno"
              value={m.name}
              onChange={(e) =>
                setConfig({
                  ...config,
                  mcps: config.mcps.map((x, i) => (i === index ? { ...x, name: e.target.value } : x))
                })
              }
            />
            <input
              type="url"
              aria-label="URL MCP"
              placeholder="https://…"
              value={m.url}
              onChange={(e) =>
                setConfig({
                  ...config,
                  mcps: config.mcps.map((x, i) => (i === index ? { ...x, url: e.target.value } : x))
                })
              }
            />
            <button
              type="button"
              onClick={() => setConfig({ ...config, mcps: config.mcps.filter((_, i) => i !== index) })}
            >
              Odebrat
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setConfig({ ...config, mcps: [...config.mcps, { name: "", url: "" }] })}
        >
          Přidat vzdálené MCP
        </button>
        <label>
          Veřejné GitHub repozitáře, každý na vlastním řádku
          <textarea
            value={config.sources.join("\n")}
            onChange={(e) => setConfig({ ...config, sources: e.target.value.split("\n").filter(Boolean) })}
          />
        </label>
        <button>Uložit konfiguraci</button>
      </form>
      {workspace.resources.sources.map((source) => (
        <div className="ws-row" key={source}>
          <span>{source}</span>
          <button
            onClick={() => {
              void workspaceAction<ResourceConfig["skills"]>("catalog", { source }).then(setCatalog, (e) =>
                setError(reportText(e))
              )
            }}
          >
            Procházet katalog
          </button>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      {catalog.map((skill) => (
        <div className="ws-row" key={skill.name}>
          <span>
            {skill.name} · {skill.revision.slice(0, 8)}
          </span>
          <button
            onClick={() =>
              void save("install", { source: skill.source, revision: skill.revision, skillName: skill.name })
            }
          >
            Potvrdit instalaci / aktualizaci
          </button>
        </div>
      ))}
      <h4>Nainstalované skills</h4>
      {workspace.resources.skills.map((skill) => (
        <div className="ws-row" key={skill.name}>
          <span>
            {skill.name} · {skill.revision.slice(0, 8)}
          </span>
          <button
            onClick={() => {
              const next = {
                ...workspace.resources,
                skills: workspace.resources.skills.filter((s) => s.name !== skill.name)
              }
              setConfig(next)
              void save("resources", { resources: next })
            }}
          >
            Odebrat
          </button>
        </div>
      ))}
    </section>
  )
}
export function WorkspaceSettings({ onClose }: { onClose: () => void }) {
  const ui = useContext(WorkspaceContext)
  return ui ? (
    <WorkspaceSettingsContent ui={ui} onClose={onClose} />
  ) : (
    <p className="empty">Načítám workspace…</p>
  )
}
function WorkspaceSettingsContent({ ui, onClose }: { ui: WorkspaceUi; onClose: () => void }) {
  const { view, workspace, now, refresh } = ui
  const [confirmation, setConfirmation] = useState<{
    title: string
    message: string
    label: string
    run: () => void
  }>()
  const [panel, setPanel] = useState("overview")
  const [creating, setCreating] = useState(ui.createRequested || !workspace)
  const [intent, setIntent] = useState<{ op: "account" | "worker" | "rename"; value: string }>()
  const [runDetails, setRunDetails] = useState<Record<string, unknown>>({})
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [name, setName] = useState("")
  const [kind, setKind] = useState<Workspace["kind"]>("local")
  const save = async (op: string, fields: Record<string, unknown> = {}) => {
    setError("")
    try {
      await workspaceAction(op, fields)
      await refresh()
    } catch (e) {
      setError(reportText(e))
    }
  }
  const submitName = async () => {
    if (!intent?.value.trim()) return
    try {
      const result = await workspaceAction<{ token?: string }>(intent.op, { name: intent.value })
      if (result.token)
        setNotice(
          intent.op === "account"
            ? `${location.origin}/api/login?token=${result.token}`
            : `AI_HUB_WORKER_TOKEN=${result.token}`
        )
      setIntent(undefined)
      await refresh()
    } catch (e) {
      setError(reportText(e))
    }
  }
  const duplicate = (op: string, id: string) =>
    setConfirmation({
      title: op === "abandon" ? "Opustit původní běh?" : "Zopakovat krok?",
      message:
        "Původní akce mohla proběhnout a agent může stále pracovat. Pokračování ji může provést podruhé.",
      label: op === "abandon" ? "Opustit běh" : "Zopakovat krok",
      run: () => {
        void save(op, { id, acknowledgeDuplicate: true })
      }
    })
  const owner = workspace?.members[view.account.id ?? ""] === "owner"
  const manager = canManage(workspace?.members[view.account.id ?? ""])
  const panels = [
    { id: "overview", title: "Přehled" },
    { id: "members", title: "Členové" },
    ...(manager ? [{ id: "tools", title: "Nástroje" }] : []),
    { id: "workers", title: "Workery" },
    ...(manager && workspace?.kind === "server" ? [{ id: "automation", title: "Automatizace" }] : []),
    { id: "activity", title: "Historie" }
  ]
  return (
    <>
      <div className="workspace-settings">
        {workspace && (
          <>
            <div className="ws-profile">
              <span className={`ws-avatar ${workspace.kind}`}>
                <Icon name={workspace.kind === "local" ? "panel" : "organization"} />
              </span>
              <div>
                <h2>{workspace.name}</h2>
                <p>
                  {workspace.kind === "local"
                    ? "Lokální prostředí na tomto počítači"
                    : "Sdílené prostředí se vzdálenými workery"}
                </p>
              </div>
              <span className="ws-type">{workspace.kind === "local" ? "Lokální" : "Serverový"}</span>
            </div>
            <nav className="ws-tabs" aria-label="Sekce workspace">
              {panels.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-current={panel === item.id ? "page" : undefined}
                  onClick={() => {
                    setPanel(item.id)
                    setIntent(undefined)
                    setNotice("")
                  }}
                >
                  {item.title}
                </button>
              ))}
            </nav>
            {panel === "overview" && (
              <div className="ws-summary">
                <div>
                  <span>Prostředí</span>
                  <strong>{workspace.kind === "local" ? "Tento počítač" : "Server"}</strong>
                </div>
                <div>
                  <span>Tvoje role</span>
                  <strong>{owner ? "Vlastník" : manager ? "Správce" : "Člen"}</strong>
                </div>
                <div>
                  <span>Členové</span>
                  <strong>{Object.keys(workspace.members).length}</strong>
                </div>
              </div>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {notice && (
          <label>
            Přístupový údaj, zobrazí se pouze nyní
            <textarea readOnly value={notice} />
            <button onClick={() => setNotice("")}>Skrýt</button>
          </label>
        )}
        {intent && (
          <form
            className="ws-row"
            onSubmit={(event) => {
              event.preventDefault()
              void submitName()
            }}
          >
            <label>
              {intent.op === "account"
                ? "Jméno účtu"
                : intent.op === "worker"
                  ? "Jméno workeru"
                  : "Nový název"}
              <input
                value={intent.value}
                onChange={(event) => setIntent({ ...intent, value: event.target.value })}
                required
              />
            </label>
            <button type="submit">Uložit</button>
            <button type="button" onClick={() => setIntent(undefined)}>
              Zrušit
            </button>
          </form>
        )}
        {panel === "overview" && (
          <div className="ws-create-section">
            <details open={creating} onToggle={(event) => setCreating(event.currentTarget.open)}>
              <summary>
                <Icon name="plus" size="s" />
                Nový workspace
              </summary>{" "}
              <form
                className="ws-row"
                onSubmit={(e) => {
                  e.preventDefault()
                  void workspaceRequest<Workspace>("/api/workspaces", { name, kind }).then(
                    (w) => switchWorkspace(w.id),
                    (cause) => setError(reportText(cause))
                  )
                }}
              >
                <input
                  aria-label="Název workspace"
                  placeholder="Nový workspace"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
                <select
                  aria-label="Typ workspace"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as Workspace["kind"])}
                >
                  <option value="local">Lokální</option>
                  <option value="server">Serverový</option>
                </select>
                <button>Vytvořit</button>
              </form>
            </details>
          </div>
        )}{" "}
        {view?.invitations.map((w) => (
          <div className="ws-row" key={w.id}>
            <span>Pozvánka do {w.name}</span>
            <button onClick={() => void save("accept", { id: w.id })}>Přijmout</button>
          </div>
        ))}
        {workspace && view && (
          <>
            {panel === "overview" && (
              <div className="ws-overview-actions">
                {manager && (
                  <button
                    onClick={() => {
                      setIntent({ op: "rename", value: workspace.name })
                    }}
                  >
                    Přejmenovat
                  </button>
                )}
                {owner && (
                  <button
                    onClick={() => {
                      setConfirmation({
                        title: `Smazat workspace „${workspace.name}“?`,
                        message: "Workspace přestane být dostupný členům a jeho běžící práce se zastaví.",
                        label: "Smazat workspace",
                        run: () => {
                          void workspaceAction("delete").then(
                            () => location.assign("/"),
                            (cause) => setError(reportText(cause))
                          )
                        }
                      })
                    }}
                  >
                    Smazat workspace
                  </button>
                )}
              </div>
            )}
            {panel === "members" && (
              <section>
                <h3>Členové</h3>
                {Object.entries(workspace.members).map(([id, role]) => (
                  <div className="ws-row" key={id}>
                    <span className="ws-person">
                      <span className="ws-person-avatar">
                        {(view.accounts.find((a) => a.id === id)?.name ?? id).charAt(0)}
                      </span>
                      <span className="ws-person-copy">
                        {view.accounts.find((a) => a.id === id)?.name ?? id}
                        <small>{roleLabel[role]}</small>
                      </span>
                    </span>
                    {owner && role !== "owner" && (
                      <>
                        <button
                          onClick={() =>
                            void save("member", {
                              accountId: id,
                              role: role === "admin" ? "member" : "admin"
                            })
                          }
                        >
                          {role === "admin" ? "Odebrat správce" : "Jmenovat správcem"}
                        </button>
                        <button onClick={() => void save("transfer", { accountId: id })}>
                          Předat vlastnictví
                        </button>
                      </>
                    )}
                    {(owner ||
                      (manager && role === "member") ||
                      (id === view.account.id && role !== "owner")) &&
                      role !== "owner" && (
                        <button onClick={() => void save("member", { accountId: id, role: "remove" })}>
                          Odebrat
                        </button>
                      )}
                  </div>
                ))}
                {workspace.transferTo === view.account.id && (
                  <button onClick={() => void save("transfer", { accountId: view.account.id })}>
                    Přijmout vlastnictví
                  </button>
                )}
                {manager && workspace.kind === "server" && (
                  <label>
                    Pozvat konkrétní účet
                    <select
                      value=""
                      onChange={(e) => {
                        if (e.target.value) void save("invite", { accountId: e.target.value })
                      }}
                    >
                      <option value="">Vyber účet</option>
                      {view.accounts
                        .filter((a) => !workspace.members[a.id])
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                {owner && (
                  <button onClick={() => setIntent({ op: "account", value: "" })}>Vytvořit účet</button>
                )}
              </section>
            )}
            {manager && panel === "tools" && (
              <Resources
                key={`${workspace.id}-${workspace.resources.skills.map((s) => s.revision).join()}`}
                workspace={workspace}
                save={save}
              />
            )}
            {manager && panel === "tools" && (
              <label>
                Kopírovat skill z jiného workspace
                <select
                  value=""
                  onChange={(e) => {
                    const [fromWorkspaceId, skillName] = e.target.value.split(":")
                    if (fromWorkspaceId && skillName) void save("copy-skill", { fromWorkspaceId, skillName })
                  }}
                >
                  <option value="">Vyber skill</option>
                  {view.workspaces
                    .filter((w) => w.id !== workspace.id)
                    .flatMap((w) =>
                      w.resources.skills.map((s) => (
                        <option key={`${w.id}:${s.name}`} value={`${w.id}:${s.name}`}>
                          {w.name} / {s.name}
                        </option>
                      ))
                    )}
                </select>
              </label>
            )}
            {panel === "workers" && (
              <section>
                <h3>Workery</h3>
                <p>
                  Provozovatel určuje dostupné workspaces a adresáře. Připojení schvaluje vlastník workspace.
                </p>
                <button onClick={() => setIntent({ op: "worker", value: "" })}>Registrovat worker</button>
                {view.workers.map((w) => (
                  <div className="ws-row" key={w.id}>
                    <span>
                      {w.name} · {now - w.lastSeen < 10_000 ? "Online" : "Offline"} · kapacita {w.capacity}
                    </span>
                    {owner && w.workspaces.includes(workspace.id) && !w.approved.includes(workspace.id) && (
                      <button onClick={() => void save("approve-worker", { workerId: w.id })}>
                        Schválit připojení
                      </button>
                    )}
                    {(owner || w.ownerId === view.account.id) && w.approved.includes(workspace.id) && (
                      <button onClick={() => void save("revoke-worker", { workerId: w.id })}>
                        Odebrat připojení
                      </button>
                    )}
                  </div>
                ))}
                <p>
                  ID tohoto workspace: <code>{workspace.id}</code>
                </p>
              </section>
            )}
            {panel === "activity" && (
              <section>
                <h3>Práce a obnova</h3>
                {!view.runs.some((run) => run.workspaceId === workspace.id) && (
                  <div className="ws-empty">
                    <Icon name="clock" />
                    <p>Zatím tu není žádný běh. Průběh práce a možnosti obnovy najdeš tady.</p>
                  </div>
                )}
                {view.runs
                  .filter((r) => r.workspaceId === workspace.id)
                  .toReversed()
                  .slice(0, 50)
                  .map((r) => (
                    <div className="ws-row" key={r.id}>
                      <a href={apiUrl("/") + `#${r.threadId}`} onClick={onClose}>
                        {r.provider} · {stateLabel[r.status] ?? r.status}
                      </a>
                      <span>{r.reason}</span>
                      <button
                        onClick={() => {
                          void workspaceRequest(`/api/workspaces/runs/${r.id}`).then(
                            (data) => setRunDetails((old) => ({ ...old, [r.id]: data })),
                            (cause) => setError(reportText(cause))
                          )
                        }}
                      >
                        Průběh běhu
                      </button>
                      {runDetails[r.id] !== undefined && (
                        <pre>{JSON.stringify(runDetails[r.id], null, 2)}</pre>
                      )}
                      {["running", "interrupted"].includes(r.status) && (
                        <button onClick={() => duplicate("abandon", r.id)}>Opustit původní běh</button>
                      )}
                    </div>
                  ))}
              </section>
            )}
            {manager && panel === "automation" && workspace.kind === "server" && (
              <PipelineEditor workspace={workspace} accountId={view.account.id} save={save} />
            )}
            {workspace.kind === "server" && panel === "activity" && (
              <section>
                <h3>Historie pipelines</h3>
                {!view.pipelines.some((run) => run.workspaceId === workspace.id) && (
                  <div className="ws-empty">
                    <Icon name="archive" />
                    <p>Až pipeline přijme první událost, zobrazí se tady její průběh.</p>
                  </div>
                )}
                {view.pipelines
                  .filter((r) => r.workspaceId === workspace.id)
                  .toReversed()
                  .slice(0, 50)
                  .map((r) => (
                    <details key={r.id}>
                      <summary>
                        {r.pipeline.name} · {stateLabel[r.status] ?? r.status} · krok {r.index + 1}
                      </summary>
                      <pre>
                        {JSON.stringify({ event: r.event, outputs: r.outputs, error: r.error }, null, 2)}
                      </pre>
                      {manager && (
                        <div className="ws-row">
                          {r.status === "approval" && (
                            <button onClick={() => void save("approve", { id: r.id })}>Schválit</button>
                          )}
                          {r.status === "failed" && (
                            <button onClick={() => void save("retry", { id: r.id })}>
                              Opakovat selhaný krok
                            </button>
                          )}
                          {r.status === "unknown" && (
                            <>
                              <button onClick={() => void save("complete", { id: r.id })}>
                                Potvrdit dokončení
                              </button>
                              <button onClick={() => duplicate("retry", r.id)}>Vědomě zopakovat</button>
                            </>
                          )}
                          <button onClick={() => void save("cancel", { id: r.id })}>Zrušit</button>
                          <button onClick={() => void save("replay", { id: r.id })}>Spustit znovu</button>
                        </div>
                      )}
                    </details>
                  ))}
              </section>
            )}
          </>
        )}
      </div>
      {confirmation && (
        <ConfirmDialog
          title={confirmation.title}
          message={confirmation.message}
          confirm={confirmation.label}
          danger
          onConfirm={confirmation.run}
          onClose={() => setConfirmation(undefined)}
        />
      )}
    </>
  )
}
