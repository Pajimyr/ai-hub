import { WorkspaceWorkerAssignments } from "./Assignments.tsx"
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { Icon, type IconName } from "../Icon.tsx"
import { ConfirmDialog } from "../ConfirmDialog.tsx"
import type { HarnessId } from "../../shared/schema.ts"
import type { WorkerInfo } from "../../shared/workspaces.ts"
import { ProviderProfileEditor, ProviderRoster, type Tab } from "./ProviderSettings.tsx"
import { workerCommand } from "./model.ts"
import { Callout, Dot, Field, Panel, Split, Switch, useReportDirty, useWorkspaceControls, type Tone } from "./shared.tsx"

/* ---------- Shared helpers ---------- */

const isOnline = (worker: WorkerInfo, now: number) => (worker.local ? !!worker.enabled : now - worker.lastSeen < 10_000)
const stateText = (worker: WorkerInfo, now: number) =>
  worker.local ? (worker.enabled ? "Zapnutý" : "Vypnutý") : isOnline(worker, now) ? "Online" : "Offline"
const approvalText = (worker: WorkerInfo, workspaceId: string) =>
  worker.approved.includes(workspaceId) ? "Schváleno" : worker.workspaces.includes(workspaceId) ? "Čeká na schválení" : "Nezpřístupněno"
const rowTone = (worker: WorkerInfo, workspaceId: string, now: number): Tone =>
  !isOnline(worker, now) ? "off" : worker.approved.includes(workspaceId) ? "ok" : "warn"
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

function Stat({ label, children, tone }: { label: string; children: ReactNode; tone?: Tone }) {
  return (
    <div className="wk-stat">
      <span>{label}</span>
      <strong>
        {tone && <Dot tone={tone} />}
        {children}
      </strong>
    </div>
  )
}

function WorkerStats({ worker }: { worker: WorkerInfo }) {
  const { workspace, view, now } = useWorkspaceControls()
  const online = isOnline(worker, now)
  return (
    <div className="wk-stats">
      <Stat label="Stav" tone={rowTone(worker, workspace.id, now)}>{online ? (worker.local ? "Zapnutý" : "Online") : worker.local ? "Vypnutý" : "Offline"}</Stat>
      <Stat label="Kapacita">
        {worker.capacity} <small>souběžných běhů</small>
      </Stat>
      <Stat label="Systém">{worker.os ?? "Zatím neznámý"}</Stat>
      <Stat label="Provozovatel">{view.accounts.find((account) => account.id === worker.ownerId)?.name ?? worker.ownerId}</Stat>
    </div>
  )
}

function Step({ state, title, children }: { state: "ok" | "wait" | "bad"; title: string; children: ReactNode }) {
  return (
    <li className={`wk-step ${state}`}>
      <span className="wk-step-mark" aria-hidden="true">
        <Icon name={state === "ok" ? "check" : state === "bad" ? "warn" : "clock"} size="x" />
      </span>
      <div>
        <strong>{title}</strong>
        <div className="wk-step-body">{children}</div>
      </div>
    </li>
  )
}

function ConnectionPanel({ worker, actions }: { worker: WorkerInfo; actions: boolean }) {
  const { workspace, view, owner, now, action, confirm, run } = useWorkspaceControls()
  const consent = worker.workspaces.includes(workspace.id)
  const approved = worker.approved.includes(workspace.id)
  const online = isOnline(worker, now)
  const mine = worker.ownerId === view.account.id
  return (
    <Panel title="Připojení k workspace" hint="Worker pracuje pro workspace, až když ho provozovatel zpřístupní a vlastník schválí.">
      <ol className="wk-steps">
        <Step state={online ? "ok" : "wait"} title="Zařízení">
          {worker.local ? (worker.enabled ? "Lokální worker běží." : "Lokální worker je vypnutý.") : online ? "Online. Worker se právě hlásí." : "Offline. Worker se nehlásí."}
        </Step>
        <Step state={consent ? "ok" : "wait"} title="Souhlas provozovatele">
          {consent ? "Workspace zpřístupněn" : "Workspace není zpřístupněn"}
          {!consent && (
            <p>
              Vlastní zařízení přiřadíš přes „Přiřadit existující worker“. U cizího zařízení musí provozovatel nejdřív zpřístupnit workspace <code>{workspace.id}</code>.
            </p>
          )}
        </Step>
        <Step state={approved ? "ok" : "wait"} title="Schválení vlastníkem">
          {approved ? "Schváleno" : "Neschváleno"}
          {actions && consent && !approved && (
            <div className="wk-step-actions">
              {owner ? (
                <button className="btn pri" type="button" onClick={() => void run(() => action("approve-worker", { workerId: worker.id }), "Připojení schváleno")}>
                  Schválit připojení
                </button>
              ) : (
                <p>Připojení musí schválit vlastník workspace.</p>
              )}
            </div>
          )}
          {actions && approved && (owner || mine) && (
            <div className="wk-step-actions">
              <button
                className="btn danger"
                type="button"
                onClick={() =>
                  confirm(
                    "Odebrat připojení?",
                    "Worker přestane přijímat práci z tohoto workspace a jeho běžící práce se zruší. Provozovatel může workspace dál nabízet, nové připojení vyžaduje opětovné schválení.",
                    "Odebrat připojení",
                    () => action("revoke-worker", { workerId: worker.id })
                  )
                }
              >
                Odebrat připojení
              </button>
            </div>
          )}
        </Step>
      </ol>
    </Panel>
  )
}

function Directories({ worker }: { worker: WorkerInfo }) {
  const { workspace } = useWorkspaceControls()
  const roots = worker.workspaceRoots?.[workspace.id] ?? worker.roots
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

function DeviceNote() {
  return (
    <p className="wk-note">
      <Icon name="shield" size="s" />
      <span>Adresáře a dostupné workspaces nastavuje provozovatel na zařízení. Soubory zůstávají na tomto workeru, přenos mezi zařízeními probíhá přes Git.</span>
    </p>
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
          hint="Worker smí pracovat jen v těchto absolutních adresářích."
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
        <Panel title="Kapacita" hint="Kolik běhů smí worker vést současně. Dva běhy nikdy nesdílejí jeden adresář.">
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
          hint="Worker nabídne jen povolené providery, jejichž CLI má dostupné."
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
  const dirty = !sameSet(selected, initial)
  useReportDirty(onDirty, dirty)
  return (
    <Panel
      title="Provideři workeru"
      hint="Worker nabídne jen povolené providery, jejichž CLI má dostupné na svém zařízení."
      actions={
        <button className="btn pri" type="button" disabled={!dirty} onClick={() => void run(() => action("worker-providers", { workerId: worker.id, providers: selected }))}>
          Uložit providery
        </button>
      }
      flush
    >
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

function WorkerDetail({ worker, onFormDirty, onProfileDirty }: { worker: WorkerInfo; onFormDirty: (dirty: boolean) => void; onProfileDirty: (dirty: boolean) => void }) {
  const { workspace, view, owner, action, run, busy } = useWorkspaceControls()
  const [profile, setProfile] = useState<HarnessId>()
  const [tab, setTab] = useState<Tab>("general")
  const [stopping, setStopping] = useState(false)
  const mine = worker.ownerId === view.account.id
  const editableLocal = !!worker.local && owner && !!view.canManageLocalWorkers && worker.workspaces.includes(workspace.id) && worker.approved.includes(workspace.id)
  const ownsRemote = !worker.local && mine
  const providerIds = worker.providerIds ?? worker.providers.map((provider) => provider.id)
  const apply = (enabled: boolean) =>
    run(() => action("local-worker", { workerId: worker.id, enabled, providers: providerIds, roots: worker.roots, capacity: worker.capacity }), enabled ? "Lokální worker spuštěn" : "Lokální worker zastaven")
  const profileProvider = profile ? (view.localProviders ?? worker.providers).find((provider) => provider.id === profile) : undefined
  const stats = (
    <>
      <WorkerStats worker={worker} />
      <ConnectionPanel worker={worker} actions={!editableLocal} />
    </>
  )
  const note = <DeviceNote />
  return (
    <>
      <div className="wk" hidden={!!profileProvider}>
        <Hero
          icon={worker.local ? "term" : "panel"}
          title={worker.name}
          subtitle={worker.local ? "Lokální worker · běží na zařízení s AI Hubem" : "Vzdálené zařízení · připojení k tomuto workspace"}
          actions={
            editableLocal &&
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
            ))
          }
        />
        {editableLocal ? (
          <LocalWorkerForm key={`${worker.id}|${providerIds.join()}|${worker.roots.join()}|${worker.capacity}`} worker={worker} lead={stats} tail={note} onProfile={mine ? setProfile : undefined} onDirty={onFormDirty} />
        ) : (
          <div className="wk-scroll">
            <WorkspaceWorkerAssignments />
            {stats}
            <Directories worker={worker} />
            {ownsRemote ? (
              <RemoteProviders worker={worker} onProfile={setProfile} onDirty={onFormDirty} />
            ) : (
              <Panel title="Agenti na zařízení" flush>
                {worker.providers.length ? <ProviderRoster providers={worker.providers} worker={worker} {...(mine ? { onProfile: setProfile } : {})} /> : <p className="wk-empty-line">Zatím žádní</p>}
              </Panel>
            )}
            {note}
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
    </>
  )
}

/* ---------- Onboarding of an external device ---------- */

function WorkerWizard({ done, onCredential }: { done: () => void; onCredential: (visible: boolean) => void }) {
  const { workspace, view, action, run } = useWorkspaceControls()
  const [step, setStep] = useState(0)
  const [name, setName] = useState("")
  const [registration, setRegistration] = useState<{ id: string; token: string }>()
  const [origin, setOrigin] = useState(location.origin)
  const [roots, setRoots] = useState("")
  const [capacity, setCapacity] = useState(1)
  const [copied, setCopied] = useState(false)
  const worker = view.workers.find((item) => item.id === registration?.id)
  const originValid = /^https?:\/\/[^\s]+$/.test(origin)
  const rootsValid = roots.split(":").every((root) => root.trim().startsWith("/"))
  const capacityValid = Number.isInteger(capacity) && capacity >= 1 && capacity <= 64
  const valid = rootsValid && originValid && capacityValid
  const command =
    valid && registration
      ? workerCommand({ origin: origin.replace(/\/$/, ""), token: registration.token, workspaceId: workspace.id, roots, capacity })
      : "Vyplň adresu serveru, absolutní adresáře a kapacitu 1 až 64."
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = () => {
    void navigator.clipboard?.writeText(command).then(() => setCopied(true), () => {})
  }
  const labels = ["Registrace", "Spuštění na zařízení", "Schválení"]
  return (
    <div className="wk ws-editor">
      <Hero icon="panel" title="Připojit zařízení" subtitle={`Worker pro ${workspace.name}`} />
      <ol className="ws-wizard-steps" aria-label="Postup připojení">
        {labels.map((label, index) => (
          <li key={label} aria-current={index === step ? "step" : undefined} data-done={index < step ? "" : undefined}>
            <span className="wk-step-num" aria-hidden="true">{index < step ? <Icon name="check" size="x" /> : index + 1}</span>
            <span className="wk-sr">{index + 1}. </span>
            {label}
          </li>
        ))}
      </ol>
      <div className="ws-fields ws-scroll wk-scroll">
        {step === 0 && (
          <form
            id="worker-register"
            className="wk-stack"
            onSubmit={(event) => {
              event.preventDefault()
              void run(async () => {
                const result = await action<{ id: string; token: string }>("worker", { name })
                setRegistration(result)
                setStep(1)
                onCredential(true)
              }, "Worker registrován. Přístupový údaj si ulož.")
            }}
          >
            <Panel title="Pojmenuj zařízení" hint="Podle názvu worker poznáš v seznamu zařízení a v historii běhů.">
              <Field label="Název zařízení">
                {(props) => <input {...props} value={name} onChange={(event) => setName(event.target.value)} placeholder="Např. pracovní počítač" required />}
              </Field>
            </Panel>
            <ol className="wk-howto">
              <li><b>1</b><div><strong>Registrace</strong><p>Získáš přístupový údaj, který se ukáže jen jednou.</p></div></li>
              <li><b>2</b><div><strong>Spuštění</strong><p>Na cílovém zařízení spustíš připravený příkaz.</p></div></li>
              <li><b>3</b><div><strong>Schválení</strong><p>Vlastník workspace připojení potvrdí.</p></div></li>
            </ol>
            <p className="wk-hint">Registrací získáš přístupový údaj. Samotné zařízení připojíš v dalším kroku.</p>
          </form>
        )}
        {step === 1 && (
          <div className="wk-stack">
            <Callout>
              V checkoutu ai-hub na cílovém zařízení nainstaluj závislosti a přihlas CLI agentů. Potom spusť tento příkaz v POSIX shellu. Přístupový údaj se zobrazí jen v tomto průvodci.
            </Callout>
            <Panel title="Nastavení zařízení">
              <div className="wk-grid">
                <Field label="Adresa serveru dostupná ze zařízení" error={origin && !originValid ? "Zadej adresu ve tvaru https://server:port." : undefined}>
                  {(props) => <input {...props} type="url" className="mono" value={origin} onChange={(event) => setOrigin(event.target.value)} />}
                </Field>
                {/localhost|127\.0\.0\.1|\[::1\]/.test(origin) && (
                  <Callout tone="warn">Lokální adresa funguje jen na tomto počítači. Pro jiné zařízení použij síťovou adresu serveru.</Callout>
                )}
                <Field label="Povolené absolutní adresáře, oddělené dvojtečkou" error={roots && !rootsValid ? "Každý adresář musí začínat lomítkem." : undefined}>
                  {(props) => <input {...props} className="mono" value={roots} onChange={(event) => setRoots(event.target.value)} placeholder="/home/user/projects" />}
                </Field>
                <Field label="Souběžné běhy" error={!capacityValid ? "Kapacita musí být celé číslo 1 až 64." : undefined}>
                  {(props) => <input {...props} type="number" min="1" max="64" value={Number.isNaN(capacity) ? "" : capacity} onChange={(event) => setCapacity(event.target.value === "" ? Number.NaN : Number(event.target.value))} />}
                </Field>
              </div>
            </Panel>
            <Panel
              title="Příkaz pro zařízení"
              hint="Obsahuje tajný přístupový údaj. Nesdílej ho a nevkládej do repozitáře."
              actions={
                <button type="button" className="btn" disabled={!valid} onClick={copy}>
                  <Icon name={copied ? "check" : "copy"} size="s" />
                  {copied ? "Zkopírováno" : "Kopírovat příkaz"}
                </button>
              }
            >
              <textarea aria-label="Příkaz pro zařízení" className="ws-command" readOnly value={command} onFocus={(event) => event.target.select()} rows={8} />
            </Panel>
            <p className="wk-hint">Provozovatel tím zpřístupní tento workspace a uvedené adresáře. Schválení vlastníkem následuje samostatně.</p>
          </div>
        )}
        {step === 2 && (
          <div className="wk-stack">
            <p className="wk-waiting">
              <span className="wk-pulse" aria-hidden="true" />
              Čekáme na ohlášení workeru a schválení připojení. Stav se obnovuje automaticky.
            </p>
            {worker ? (
              <>
                <WorkerStats worker={worker} />
                <ConnectionPanel worker={worker} actions />
                <Directories worker={worker} />
              </>
            ) : (
              <p className="wk-empty-line">Worker se zatím neohlásil.</p>
            )}
            {worker?.approved.includes(workspace.id) && <p role="status" className="wk-ok-line"><Icon name="check" size="s" />Připojení je schválené. Worker může přijímat práci, když je online.</p>}
          </div>
        )}
      </div>
      <footer className="ws-footer">
        {step === 0 ? (
          <button className="btn pri" type="submit" form="worker-register">
            Registrovat worker
          </button>
        ) : (
          <>
            {step === 1 && (
              <button className="btn pri" disabled={!valid} onClick={() => setStep(2)}>
                Příkaz mám uložený a spuštěný
              </button>
            )}
            {step === 2 && (
              <>
                <button className="btn" onClick={() => setStep(1)}>
                  Zpět k příkazu
                </button>
                <button
                  className="btn pri"
                  onClick={() => {
                    onCredential(false)
                    done()
                  }}
                >
                  Zavřít průvodce
                </button>
              </>
            )}
          </>
        )}
      </footer>
    </div>
  )
}

/* ---------- Page: list of devices + detail ---------- */

function WorkersOverview({ onLocal, onConnect, canLocal }: { onLocal: () => void; onConnect: () => void; canLocal: boolean }) {
  return (
    <div className="wk wk-empty">
      <div className="wk-empty-card">
        <span className="wk-tile huge" aria-hidden="true">
          <Icon name="term" />
        </span>
        <h2>Vyber zařízení</h2>
        <p>Vyber worker v seznamu pro stav připojení a povolené adresáře. Worker je zařízení, které pro workspace spouští AI agenty nad tvými soubory.</p>
        <div className="wk-cta">
          {canLocal && (
            <button type="button" className="btn pri" onClick={onLocal}>
              <Icon name="term" size="s" />
              Nastavit lokální worker
            </button>
          )}
          <button type="button" className="btn" onClick={onConnect}>
            <Icon name="plus" size="s" />
            Připojit další zařízení
          </button>
        </div>
      </div>
    </div>
  )
}

type Dirty = { form: boolean; profile: boolean; credential: boolean }
export function WorkspaceWorkers() {
  const { workspace, view, now, owner, onDirtyChange } = useWorkspaceControls()
  const [selected, setSelected] = useState<string>()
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
  const worker = view.workers.find((item) => item.id === selected)
  const leave = (next?: string) => {
    if (next === selected) return
    if (anyDirty) setPending({ next })
    else setSelected(next)
  }
  const visible = view.workers
  const canLocal = owner && !!view.canManageLocalWorkers && !view.workers.some((w) => w.local && w.workspaces.includes(workspace.id))
  return (
    <>
      <Split
        className="ws-workers"
        detail={!!selected}
        onBack={() => leave()}
        list={
          <>
            <div className="ws-list-head">
              Zařízení <small>{visible.length}</small>
            </div>
            {visible.map((item) => (
              <button key={item.id} type="button" className="ws-item wk-row" aria-current={item.id === selected ? "true" : undefined} onClick={() => leave(item.id)}>
                <span className="wk-row-icon" aria-hidden="true">
                  <Icon name={item.local ? "term" : "panel"} size="s" />
                  <Dot tone={rowTone(item, workspace.id, now)} />
                </span>
                <span className="wk-row-copy">
                  <strong>{item.name}</strong>
                  <small>{`${stateText(item, now)} · ${approvalText(item, workspace.id)}`}</small>
                </span>
              </button>
            ))}
            {!visible.length && <p className="wk-list-empty">Zatím žádné zařízení. Připoj první worker.</p>}
            <button className="btn ws-list-add" onClick={() => leave("assign")}>+ Přiřadit existující worker</button>
            {canLocal && (
              <button className="btn ws-list-add" onClick={() => leave("local")}>
                + Lokální worker
              </button>
            )}
            <button className="btn ws-list-add" onClick={() => leave("new")}>
              + Připojit zařízení
            </button>
          </>
        }
      >
        {selected === "assign" ? (<div className="wk wk-scroll"><WorkspaceWorkerAssignments /></div>) : selected === "local" ? (
          <div className="wk">
            <Hero icon="term" title="Lokální worker" subtitle="Spustí agenty přímo na tomto zařízení" />
            <LocalWorkerForm onDirty={reportForm} done={(id) => setSelected(id)} />
          </div>
        ) : selected === "new" ? (
          <WorkerWizard onCredential={reportCredential} done={() => setSelected(undefined)} />
        ) : worker ? (
          <WorkerDetail key={worker.id} worker={worker} onFormDirty={reportForm} onProfileDirty={reportProfile} />
        ) : (
          <WorkersOverview canLocal={canLocal} onLocal={() => leave("local")} onConnect={() => leave("new")} />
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
