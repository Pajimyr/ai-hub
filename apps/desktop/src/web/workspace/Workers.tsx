import { useCallback, useEffect, useState, type ReactNode } from "react"
import { Icon, type IconName } from "../Icon.tsx"
import { ConfirmDialog } from "../ConfirmDialog.tsx"
import type { HarnessId } from "../../shared/schema.ts"
import type { WorkerInfo } from "../../shared/workspaces.ts"
import { ProviderProfileEditor, ProviderRoster, type Tab } from "./ProviderSettings.tsx"
import { Callout, Dot, Field, ListAdd, Panel, Split, Switch, useReportDirty, useWorkspaceControls, type Tone } from "./shared.tsx"

/* ---------- Shared helpers ---------- */

const isOnline = (worker: WorkerInfo, now: number) => (worker.local ? !!worker.enabled : now - worker.lastSeen < 10_000)
const rowText = (worker: WorkerInfo, now: number) =>
  `${worker.local ? "lokální" : "vzdálený"} · ${isOnline(worker, now) ? "online" : worker.local ? "vypnutý" : "offline"}`
const rowTone = (worker: WorkerInfo, now: number): Tone => (isOnline(worker, now) ? "ok" : "off")
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item) => b.includes(item))

function Hero({ icon, title, subtitle, actions }: { icon: IconName; title: string; subtitle: ReactNode; actions?: ReactNode }) {
  return (
    <header className="wk-hero">
      <span className="wk-tile big" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <div className="wk-hero-copy">
        <h2>{title}</h2>
        <p>{subtitle}</p>
      </div>
      {actions && <div className="wk-hero-actions">{actions}</div>}
    </header>
  )
}

/* ---------- Worker state: facts, connection steps, directories ---------- */

function Step({ state, title, summary, children }: { state: "ok" | "wait" | "bad"; title: string; summary: string; children?: ReactNode }) {
  return (
    <li className={`wk-step ${state}`}>
      <span className="wk-step-mark" aria-hidden="true">
        <Icon name={state === "ok" ? "check" : state === "bad" ? "warn" : "clock"} size="x" />
      </span>
      <div>
        <div className="wk-step-heading"><strong>{title}</strong><span>{summary}</span></div>
        {children && <div className="wk-step-body">{children}</div>}
      </div>
    </li>
  )
}

function ConnectionPanel({ worker }: { worker: WorkerInfo }) {
  const { now } = useWorkspaceControls()
  const online = isOnline(worker, now)
  // A local worker belongs to this device; a remote one is offered by its operator.
  const consent = !!worker.local || !!worker.endpoint
  return (
    <Panel title="Připojení">
      <ol className="wk-steps">
        <Step state={online ? "ok" : "wait"} title="Zařízení" summary={online ? "online" : worker.local ? "vypnuté" : "offline"} />
        <Step state={consent ? "ok" : "wait"} title="Souhlas provozovatele" summary={consent ? "udělen" : "neudělen"}>
          {!consent && <p>Provozovatel musí zadat adresu workeru. AI Hub se připojuje k tomuto zařízení.</p>}
        </Step>
      </ol>
    </Panel>
  )
}

/** Where the worker runs; assignments themselves change in each workspace's settings. */
function AssignedIn({ worker }: { worker: WorkerInfo }) {
  const { view } = useWorkspaceControls()
  const assigned = view.workspaces.filter((item) => worker.workspaces.includes(item.id) && worker.approved.includes(item.id))
  return (
    <section className="wk-assigned">
      <h3>Přiřazen ve workspace</h3>
      {assigned.length ? (
        <div className="wk-chips">
          {assigned.map((item) => (
            <span className="wk-ws-chip" key={item.id}>
              <i aria-hidden="true" />
              {item.name}
            </span>
          ))}
        </div>
      ) : (
        <p className="wk-empty-line">Zatím v žádném workspace.</p>
      )}
      <p className="wk-hint">Přiřazení měníš v nastavení konkrétního workspace.</p>
    </section>
  )
}

function Directories({ worker }: { worker: WorkerInfo }) {
  const roots = worker.roots
  return (
    <Panel title="Povolené adresáře" hint="Worker smí číst a měnit soubory jen v těchto adresářích." flush>
      {roots.length ? (
        <ul className="wk-paths">
          {roots.map((root) => (
            <li key={root}>
              <Icon name="folder" size="s" />
              <code>{root}</code>
            </li>
          ))}
        </ul>
      ) : (
        <p className="wk-empty-line">Worker zatím neohlásil povolené adresáře.</p>
      )}
    </Panel>
  )
}

/* ---------- Local worker form: directories, capacity, providers ---------- */

let pathKey = 0
function LocalWorkerForm({
  worker,
  lead,
  tail,
  onProfile,
  onDirty,
  done
}: {
  worker?: WorkerInfo
  lead?: ReactNode
  tail?: ReactNode
  onProfile?: (id: HarnessId) => void
  onDirty: (dirty: boolean) => void
  done?: (id?: string) => void
}) {
  const { view, busy, action, run } = useWorkspaceControls()
  const initialProviders = worker?.providerIds ?? (view.localProviders ?? []).filter((provider) => provider.available).map((provider) => provider.id)
  const initialRoots = worker?.roots ?? view.localRoots ?? []
  const initialCapacity = worker?.capacity ?? 1
  const [startNow, setStartNow] = useState(true)
  const [providers, setProviders] = useState<readonly HarnessId[]>(initialProviders)
  const [roots, setRoots] = useState(() => (initialRoots.length ? initialRoots : [""]).map((value) => ({ key: ++pathKey, value })))
  const [capacity, setCapacity] = useState(initialCapacity)
  const enabled = worker ? !!worker.enabled : startNow
  const cleanRoots = roots.map((root) => root.value.trim()).filter(Boolean)
  const dirty = !sameSet(providers, initialProviders) || capacity !== initialCapacity || JSON.stringify(cleanRoots) !== JSON.stringify(initialRoots) || (!worker && !startNow)
  useReportDirty(onDirty, dirty)
  const capacityValid = Number.isInteger(capacity) && capacity >= 1 && capacity <= 64
  const problem = !cleanRoots.length
    ? "Přidej alespoň jeden adresář."
    : cleanRoots.some((root) => !root.startsWith("/"))
      ? "Adresáře musí být absolutní cesty."
      : !capacityValid
        ? "Kapacita musí být celé číslo 1 až 64."
        : enabled && !providers.length
          ? "Zapnutý worker potřebuje aspoň jednoho providera."
          : ""
  const suggestions = (view.localRoots ?? []).filter((root) => !cleanRoots.includes(root))
  const setRoot = (key: number, value: string) => setRoots((current) => current.map((root) => (root.key === key ? { ...root, value } : root)))
  const discard = () => {
    setProviders(initialProviders)
    setCapacity(initialCapacity)
    setRoots((initialRoots.length ? initialRoots : [""]).map((value) => ({ key: ++pathKey, value })))
    setStartNow(true)
  }
  return (
    <form
      className="wk-formwrap"
      onSubmit={(event) => {
        event.preventDefault()
        if (problem) return
        void run(async () => {
          const saved = await action<WorkerInfo | undefined>("local-worker", { ...(worker ? { workerId: worker.id } : {}), enabled, providers, roots: cleanRoots, capacity })
          done?.(saved?.id)
        }, "Lokální worker uložen")
      }}
    >
      <div className="wk-scroll">
        {lead}
        {!worker && (
          <>
            <Callout>
              Worker běží na zařízení, kde je spuštěný AI Hub. V desktopové aplikaci je to tento počítač. Ve vzdáleném webovém klientovi je to server.
            </Callout>
            <section className="wk-panel">
              <div className="wk-panel-body wk-line-switch">
                <div>
                  <strong>Spustit po vytvoření</strong>
                  <p>Zapnutý worker začne hned přijímat práci z workspace.</p>
                </div>
                <Switch label="Zapnutý" checked={startNow} onChange={setStartNow} text={startNow ? "Zapnutý" : "Vypnutý"} />
              </div>
            </section>
          </>
        )}
        <Panel
          title="Povolené adresáře"
          actions={
            <button type="button" className="btn" onClick={() => setRoots((current) => [...current, { key: ++pathKey, value: "" }])}>
              <Icon name="plus" size="s" />
              Přidat adresář
            </button>
          }
          flush
        >
          <ul className="wk-paths editable">
            {roots.map((root, index) => (
              <li key={root.key}>
                <Icon name="folder" size="s" />
                <input
                  className="mono"
                  aria-label={`Povolený adresář ${index + 1}`}
                  placeholder="/home/uzivatel/projekty"
                  value={root.value}
                  aria-invalid={root.value.trim() && !root.value.trim().startsWith("/") ? true : undefined}
                  onChange={(event) => setRoot(root.key, event.target.value)}
                />
                <button type="button" className="icon-btn" title="Odebrat adresář" aria-label={`Odebrat adresář ${index + 1}`} disabled={roots.length === 1 && !root.value} onClick={() => setRoots((current) => (current.length > 1 ? current.filter((item) => item.key !== root.key) : [{ key: ++pathKey, value: "" }]))}>
                  <Icon name="trash" size="s" />
                </button>
              </li>
            ))}
          </ul>
          {suggestions.length > 0 && (
            <div className="wk-quick">
              <span>Navrhované:</span>
              {suggestions.map((root) => (
                <button
                  key={root}
                  type="button"
                  className="btn sm mono"
                  onClick={() => setRoots((current) => [...current.filter((item) => item.value.trim()), { key: ++pathKey, value: root }])}
                >
                  + {root}
                </button>
              ))}
            </div>
          )}
        </Panel>
        <Panel title="Kapacita">
          <div className="wk-capacity">
            <button type="button" className="icon-btn" aria-label="Snížit kapacitu" disabled={capacity <= 1} onClick={() => setCapacity(Math.max(1, capacity - 1))}>
              <span aria-hidden="true">−</span>
            </button>
            <input type="number" aria-label="Kapacita" min={1} max={64} value={Number.isNaN(capacity) ? "" : capacity} onChange={(event) => setCapacity(event.target.value === "" ? Number.NaN : Number(event.target.value))} />
            <button type="button" className="icon-btn" aria-label="Zvýšit kapacitu" disabled={capacity >= 64} onClick={() => setCapacity(Math.min(64, (Number.isInteger(capacity) ? capacity : 0) + 1))}>
              <Icon name="plus" size="s" />
            </button>
            <span>souběžných běhů</span>
          </div>
        </Panel>
        <Panel
          title="Provideři workeru"
          flush
        >
          <ProviderRoster
            providers={view.localProviders ?? []}
            worker={worker}
            selected={providers}
            onToggle={(id, on) => setProviders((current) => (on ? (current.includes(id) ? current : [...current, id]) : current.filter((item) => item !== id)))}
            {...(worker && onProfile ? { onProfile } : {})}
          />
          {!worker && <p className="wk-hint wk-pad">Profil providera (cesty, účet, prostředí, modely) půjde nastavit po vytvoření workeru.</p>}
          {worker && dirty && onProfile && <p className="wk-hint wk-pad">Profil se ukládá zvlášť. Změny výše zůstanou, dokud je neuložíš nebo nezahodíš.</p>}
        </Panel>
        {tail}
      </div>
      <footer className="wk-bar">
        <span className="wk-bar-state">
          <Dot tone={dirty ? "warn" : "off"} />
          {dirty ? "Neuložené změny" : worker ? "Beze změn" : "Nový worker"}
        </span>
        {problem && <span className="wk-bar-problem">{problem}</span>}
        <span className="wk-spacer" />
        {worker && (
          <button type="button" className="btn" disabled={!dirty} onClick={discard}>
            Zahodit změny
          </button>
        )}
        <button className="btn pri" disabled={busy || !!problem || (!!worker && !dirty)} type="submit">
          {worker ? "Uložit worker" : "Vytvořit a spustit lokální worker"}
        </button>
      </footer>
    </form>
  )
}

/* ---------- Providers of a remote worker owned by this account ---------- */

function RemoteProviders({ worker, onProfile, onDirty }: { worker: WorkerInfo; onProfile: (id: HarnessId) => void; onDirty: (dirty: boolean) => void }) {
  const { view, action, run } = useWorkspaceControls()
  const initial = worker.providerIds ?? worker.providers.map((provider) => provider.id)
  const [selected, setSelected] = useState<readonly HarnessId[]>(initial)
  const [endpoint, setEndpoint] = useState(worker.endpoint ?? "")
  const dirty = !sameSet(selected, initial) || endpoint !== (worker.endpoint ?? "")
  useReportDirty(onDirty, dirty)
  return (
    <Panel
      title="Provideři workeru"
      hint="Worker nabídne jen povolené providery, jejichž CLI má dostupné na svém zařízení."
      actions={
        <button className="btn pri" type="button" disabled={!dirty} onClick={() => void run(() => action("worker-providers", { workerId: worker.id, providers: selected, endpoint }))}>
          Uložit providery
        </button>
      }
      flush
    >
      <Field label="Adresa workeru dostupná z AI Hubu">
        {props => <input {...props} type="url" className="mono" value={endpoint} onChange={event => setEndpoint(event.target.value)} placeholder="https://worker.example.com" />}
      </Field>
      <ProviderRoster
        providers={view.localProviders ?? worker.providers}
        worker={worker}
        selected={selected}
        onToggle={(id, on) => setSelected((current) => (on ? (current.includes(id) ? current : [...current, id]) : current.filter((item) => item !== id)))}
        onProfile={onProfile}
      />
    </Panel>
  )
}

/* ---------- Detail of one worker ---------- */

function WorkerDetail({ worker, onFormDirty, onProfileDirty, onDeleted }: { worker: WorkerInfo; onFormDirty: (dirty: boolean) => void; onProfileDirty: (dirty: boolean) => void; onDeleted: () => void }) {
  const { view, owner, action, run, busy } = useWorkspaceControls()
  const [profile, setProfile] = useState<HarnessId>()
  const [tab, setTab] = useState<Tab>("general")
  const [stopping, setStopping] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const mine = worker.ownerId === view.account.id
  const editableLocal = !!worker.local && owner && !!view.canManageLocalWorkers && mine
  const ownsRemote = !worker.local && mine
  const canDelete = editableLocal || ownsRemote
  const remove = () =>
    run(async () => {
      await action("delete-worker", { workerId: worker.id })
      onFormDirty(false)
      onProfileDirty(false)
      onDeleted()
    }, "Worker smazán")
  const providerIds = worker.providerIds ?? worker.providers.map((provider) => provider.id)
  const apply = (enabled: boolean) =>
    run(() => action("local-worker", { workerId: worker.id, enabled, providers: providerIds, roots: worker.roots, capacity: worker.capacity }), enabled ? "Lokální worker spuštěn" : "Lokální worker zastaven")
  const profileProvider = profile ? (view.localProviders ?? worker.providers).find((provider) => provider.id === profile) : undefined
  const stats = (
    <>
      <ConnectionPanel worker={worker} />
      <AssignedIn worker={worker} />
    </>
  )
  return (
    <>
      <div className="wk" hidden={!!profileProvider}>
        <Hero
          icon={worker.local ? "term" : "panel"}
          title={worker.name}
          subtitle={worker.local ? "Lokální worker · běží na zařízení s AI Hubem" : "Vzdálený worker · běží na jiném zařízení"}
          actions={
            canDelete && (
              <>
                {editableLocal &&
                  (worker.enabled ? (
                    <button type="button" className="btn danger" disabled={busy} onClick={() => setStopping(true)}>
                      <Icon name="stop" size="s" />
                      Zastavit
                    </button>
                  ) : (
                    <button type="button" className="btn pri" disabled={busy || !providerIds.length} title={providerIds.length ? undefined : "Nejdřív povol aspoň jednoho providera."} onClick={() => void apply(true)}>
                      <Icon name="play" size="s" />
                      Spustit
                    </button>
                  ))}
                <button type="button" className="btn" disabled={busy} onClick={() => setDeleting(true)}>
                  <Icon name="trash" size="s" />
                  Smazat
                </button>
              </>
            )
          }
        />
        {editableLocal ? (
          <LocalWorkerForm key={`${worker.id}|${providerIds.join()}|${worker.roots.join()}|${worker.capacity}`} worker={worker} lead={stats} onProfile={mine ? setProfile : undefined} onDirty={onFormDirty} />
        ) : (
          <div className="wk-scroll">
            {stats}
            <Directories worker={worker} />
            {ownsRemote ? (
              <RemoteProviders worker={worker} onProfile={setProfile} onDirty={onFormDirty} />
            ) : (
              <Panel title="Agenti na zařízení" flush>
                {worker.providers.length ? <ProviderRoster providers={worker.providers} worker={worker} {...(mine ? { onProfile: setProfile } : {})} /> : <p className="wk-empty-line">Zatím žádní</p>}
              </Panel>
            )}
          </div>
        )}
      </div>
      {profileProvider && (
        <ProviderProfileEditor key={`${worker.id}:${profileProvider.id}`} worker={worker} provider={profileProvider} tab={tab} onTab={setTab} onDirty={onProfileDirty} onClose={() => setProfile(undefined)} />
      )}
      {stopping && (
        <ConfirmDialog
          title="Zastavit lokální worker?"
          message="Worker přestane přijímat práci a jeho běžící práce se zruší. Znovu ho spustíš tlačítkem Spustit."
          confirm="Zastavit worker"
          danger
          onConfirm={() => void apply(false)}
          onClose={() => setStopping(false)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={`Smazat worker ${worker.name}?`}
          message={
            worker.local
              ? "Worker zmizí ze všech workspace a jeho běžící práce se zruší. Lokální worker můžeš později vytvořit znovu."
              : "AI Hub se k zařízení přestane připojovat, worker zmizí ze všech workspace a jeho běžící práce se zruší. Služba na zařízení zůstane nainstalovaná; odinstaluješ ji na zařízení příkazem ai-hub-worker uninstall."
          }
          confirm="Smazat worker"
          danger
          onConfirm={() => void remove()}
          onClose={() => setDeleting(false)}
        />
      )}
    </>
  )
}

/* ---------- Onboarding of an external device ---------- */

function WorkerWizard({ done, onCredential }: { done: () => void; onCredential: (visible: boolean) => void }) {
  const { action, run } = useWorkspaceControls()
  const [name, setName] = useState("")
  const [endpoint, setEndpoint] = useState("")
  const [token, setToken] = useState("")
  const [copied, setCopied] = useState(false)
  const command = "curl -fsSL https://raw.githubusercontent.com/Pajimyr/ai-hub/main/scripts/worker.sh | bash -s -- install"
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <div className="wk ws-editor">
      <Hero icon="panel" title="Vzdálené zařízení" subtitle="AI Hub se připojí k workeru na jeho síťové adrese" />
      <div className="ws-fields ws-scroll wk-scroll">
        <Panel title="1. Nainstaluj worker na zařízení" hint="Spusť pod účtem s přihlášenými CLI agentů. Instalátor vypíše port a přístupový token.">
          <textarea aria-label="Příkaz pro zařízení" className="ws-command" readOnly value={command} onFocus={event => event.target.select()} rows={3} />
          <button type="button" className="btn" onClick={() => { void navigator.clipboard?.writeText(command).then(() => setCopied(true), () => {}) }}>
            <Icon name={copied ? "check" : "copy"} size="s" />{copied ? "Zkopírováno" : "Kopírovat příkaz"}
          </button>
        </Panel>
        <form id="worker-register" className="wk-stack" onSubmit={event => {
          event.preventDefault()
          void run(async () => {
            await action("worker", { name, endpoint, token })
            setToken("")
            onCredential(false)
            done()
          }, "Worker přidán. Po spojení ho přiřaď k workspace.")
        }}>
          <Panel title="2. Připoj AI Hub k workeru">
            <div className="wk-grid">
              <Field label="Název zařízení">
                {props => <input {...props} value={name} onChange={event => setName(event.target.value)} placeholder="Např. pracovní počítač" required />}
              </Field>
              <Field label="Adresa workeru dostupná z AI Hubu">
                {props => <input {...props} type="url" className="mono" value={endpoint} onChange={event => setEndpoint(event.target.value)} placeholder="https://worker.example.com" required />}
              </Field>
              <Field label="Přístupový token z instalátoru">
                {props => <input {...props} type="password" autoComplete="off" value={token} onChange={event => { setToken(event.target.value); onCredential(!!event.target.value) }} required />}
              </Field>
            </div>
          </Panel>
          <Callout>Worker musí být síťově dostupný ze serveru AI Hubu. Pro přístup přes internet použij HTTPS proxy. Po připojení ho přiřaď do workspace v Přiřazení workerů.</Callout>
        </form>
      </div>
      <footer className="ws-footer">
        <button className="btn pri" type="submit" form="worker-register" disabled={!name.trim() || !endpoint || !token.trim()}>Připojit worker</button>
      </footer>
    </div>
  )
}

/* ---------- Page: list of devices + detail ---------- */

function ConnectWorker({ onLocal, onConnect, canLocal }: { onLocal: () => void; onConnect: () => void; canLocal: boolean }) {
  return (
    <div className="wk wk-empty">
      <div className="wk-empty-card">
        <span className="wk-tile huge" aria-hidden="true">
          <Icon name="term" />
        </span>
        <h2>Připojit worker</h2>
        <p>Worker je zařízení, které spouští AI agenty nad tvými soubory. Po připojení ho přiřadíš do workspace v Přiřazení workerů.</p>
        <div className="wk-cta">
          {canLocal && (
            <button type="button" className="btn pri" onClick={onLocal}>
              <Icon name="term" size="s" />
              Lokální worker
            </button>
          )}
          <button type="button" className="btn" onClick={onConnect}>
            <Icon name="panel" size="s" />
            Vzdálené zařízení
          </button>
        </div>
      </div>
    </div>
  )
}

type Dirty = { form: boolean; profile: boolean; credential: boolean }
export function WorkspaceWorkers() {
  const { view, now, owner, onDirtyChange } = useWorkspaceControls()
  const [chosen, setSelected] = useState<string>()
  const [dirty, setDirty] = useState<Dirty>({ form: false, profile: false, credential: false })
  const [pending, setPending] = useState<{ next?: string }>()
  const report = useCallback((source: keyof Dirty, value: boolean) => setDirty((current) => (current[source] === value ? current : { ...current, [source]: value })), [])
  const reportForm = useCallback((value: boolean) => report("form", value), [report])
  const reportProfile = useCallback((value: boolean) => report("profile", value), [report])
  const reportCredential = useCallback((value: boolean) => report("credential", value), [report])
  const anyDirty = dirty.form || dirty.profile || dirty.credential
  useEffect(() => {
    onDirtyChange(anyDirty)
  }, [anyDirty, onDirtyChange])
  // The page opens on the first device, so its settings are visible right away.
  const selected = chosen ?? view.workers[0]?.id ?? "connect"
  const worker = view.workers.find((item) => item.id === selected)
  const leave = (next: string) => {
    if (next === selected) return
    if (anyDirty) setPending({ next })
    else setSelected(next)
  }
  const canLocal = owner && !!view.canManageLocalWorkers && !view.workers.some((w) => w.local && w.ownerId === view.account.id)
  return (
    <>
      <Split
        className="ws-workers"
        detail={chosen !== undefined}
        onBack={() => setSelected(undefined)}
        list={
          <>
            <div className="ws-list-head">Zařízení</div>
            {view.workers.map((item) => (
              <button key={item.id} type="button" className="ws-item wk-row" aria-current={item.id === selected ? "true" : undefined} onClick={() => leave(item.id)}>
                <span className="wk-row-icon" aria-hidden="true">
                  <Icon name={item.local ? "term" : "panel"} size="s" />
                  <Dot tone={rowTone(item, now)} />
                </span>
                <span className="wk-row-copy">
                  <strong>{item.name}</strong>
                  <small>{rowText(item, now)}</small>
                </span>
              </button>
            ))}
            {!view.workers.length && <p className="wk-list-empty">Zatím žádné zařízení.</p>}
            <ListAdd current={selected === "connect" || selected === "local" || selected === "new"} onClick={() => leave("connect")}>
              Připojit worker
            </ListAdd>
          </>
        }
      >
        {selected === "local" ? (
          <div className="wk">
            <Hero icon="term" title="Lokální worker" subtitle="Spustí agenty přímo na tomto zařízení" />
            <LocalWorkerForm onDirty={reportForm} done={(id) => setSelected(id)} />
          </div>
        ) : selected === "new" ? (
          <WorkerWizard onCredential={reportCredential} done={() => setSelected(undefined)} />
        ) : worker ? (
          <WorkerDetail key={worker.id} worker={worker} onFormDirty={reportForm} onProfileDirty={reportProfile} onDeleted={() => setSelected(undefined)} />
        ) : (
          <ConnectWorker canLocal={canLocal} onLocal={() => leave("local")} onConnect={() => leave("new")} />
        )}
      </Split>
      {pending && (
        <ConfirmDialog
          title={dirty.credential ? "Zavřít průvodce?" : "Zahodit neuložené změny?"}
          message={
            dirty.credential
              ? "Neuložený přístupový údaj už nebude možné znovu zobrazit. Registrace workeru zůstane zachovaná."
              : "Změny, které jsi neuložil, se ztratí."
          }
          confirm={dirty.credential ? "Zavřít průvodce" : "Zahodit změny"}
          danger
          onConfirm={() => {
            setDirty({ form: false, profile: false, credential: false })
            setSelected(pending.next)
          }}
          onClose={() => setPending(undefined)}
        />
      )}
    </>
  )
}
