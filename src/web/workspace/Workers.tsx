import { useState } from "react"
import type { HarnessId } from "../../shared/schema.ts"
import type { WorkerInfo } from "../../shared/workspaces.ts"
import { WorkerProviderSettings } from "./ProviderSettings.tsx"
import { workerCommand } from "./model.ts"
import { Empty, Heading, Item, Split, useWorkspaceControls } from "./shared.tsx"

function LocalWorkerEditor({ worker, done }: { worker?: WorkerInfo; done?: () => void }) {
  const { view, busy, action, run } = useWorkspaceControls()
  const [enabled, setEnabled] = useState(worker?.enabled ?? true)
  const [providers, setProviders] = useState<readonly HarnessId[]>(worker?.providerIds ?? (view.localProviders ?? []).filter(p => p.available).map(p => p.id))
  const [roots, setRoots] = useState((worker?.roots ?? view.localRoots ?? []).join("\n"))
  const [capacity, setCapacity] = useState(worker?.capacity ?? 1)
  return <form className="ws-fields" onSubmit={event => {
    event.preventDefault()
    void run(async () => {
      await action("local-worker", { enabled, providers, roots: roots.split("\n").map(p => p.trim()).filter(Boolean), capacity })
      done?.()
    }, "Lokální worker uložen")
  }}>
    <p>Worker běží na zařízení, kde je spuštěný AI Hub. V desktopové aplikaci je to tento počítač. Ve vzdáleném webovém klientovi je to server.</p>
    <label><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} /> Zapnutý</label>
    <h3>Provideři workeru</h3>
    {(view.localProviders ?? []).map(provider => <label key={provider.id}>
      <input type="checkbox" checked={providers.includes(provider.id)} onChange={event => setProviders(event.target.checked ? [...providers, provider.id] : providers.filter(id => id !== provider.id))} />
      {provider.name}{provider.available ? "" : " · CLI není dostupné"}
    </label>)}
    <label>Povolené adresáře, každý na samostatném řádku<textarea className="ta" aria-label="Povolené adresáře" rows={4} value={roots} onChange={event => setRoots(event.target.value)} /></label>
    <label>Kapacita<input type="number" min={1} max={64} value={capacity} onChange={event => setCapacity(Number(event.target.value))} /></label>
    <button className="btn pri" disabled={busy || !roots.trim() || (enabled && !providers.length)} type="submit">{worker ? "Uložit worker" : "Vytvořit a spustit lokální worker"}</button>
  </form>
}

function RemoteWorkerProviders({ worker }: { worker: WorkerInfo }) {
  const { view, action, run } = useWorkspaceControls()
  const [selected, setSelected] = useState<readonly HarnessId[]>(worker.providerIds ?? worker.providers.map(p => p.id))
  return <fieldset><legend>Provideři workeru</legend>
    {(view.localProviders ?? worker.providers).map(provider => <label key={provider.id}>
      <input type="checkbox" checked={selected.includes(provider.id)} onChange={event => setSelected(event.target.checked ? [...selected, provider.id] : selected.filter(id => id !== provider.id))} />{provider.name}
    </label>)}
    <button className="btn" onClick={() => void run(() => action("worker-providers", { workerId: worker.id, providers: selected }))}>Uložit providery</button>
    <p>Worker nabídne jen povolené providery, jejichž CLI má dostupné na svém zařízení.</p>
  </fieldset>
}

function WorkerStatus({ worker }: { worker: WorkerInfo }) {
  const { workspace, view, owner, now, action, confirm, run } = useWorkspaceControls()
  const consent = worker.workspaces.includes(workspace.id)
  const approved = worker.approved.includes(workspace.id)
  const online = worker.local ? worker.enabled : now - worker.lastSeen < 10_000
  return (
    <>
      <dl className="ws-facts">
        <dt>Stav</dt>
        <dd>{online ? "Online" : "Offline"}</dd>
        <dt>Provozovatel</dt>
        <dd>{view.accounts.find((account) => account.id === worker.ownerId)?.name ?? worker.ownerId}</dd>
        <dt>Souhlas provozovatele</dt>
        <dd>{consent ? "Workspace zpřístupněn" : "Workspace není zpřístupněn"}</dd>
        <dt>Schválení vlastníkem</dt>
        <dd>{approved ? "Schváleno" : "Neschváleno"}</dd>
        <dt>Kapacita</dt>
        <dd>{worker.capacity} souběžných běhů</dd>
        <dt>Systém</dt>
        <dd>{worker.os ?? "Zatím neznámý"}</dd>
      </dl>
      <h3>Povolené adresáře</h3>
      <ul className="ws-paths">
        {(worker.workspaceRoots?.[workspace.id] ?? worker.roots).map((root) => (
          <li key={root}>
            <code>{root}</code>
          </li>
        ))}
      </ul>
      {!worker.roots.length && <p>Worker zatím neohlásil povolené adresáře.</p>}
      {!worker.local && worker.ownerId === view.account.id && <RemoteWorkerProviders worker={worker} />}
      <h3>Agenti na zařízení</h3>
      <p>{worker.providers.map((provider) => provider.name).join(", ") || "Zatím žádní"}</p>
      <p>
        Adresáře a dostupné workspaces nastavuje provozovatel na zařízení. Soubory zůstávají na tomto workeru, přenos
        mezi zařízeními probíhá přes Git.
      </p>
      {!consent && (
        <p>
          Provozovatel musí do AI_HUB_WORKSPACES přidat <code>{workspace.id}</code> a znovu spustit worker.
        </p>
      )}
      {consent &&
        !approved &&
        (owner ? (
          <button
            className="btn pri"
            onClick={() => void run(() => action("approve-worker", { workerId: worker.id }), "Připojení schváleno")}
          >
            Schválit připojení
          </button>
        ) : (
          <p>Připojení musí schválit vlastník workspace.</p>
        ))}
      {approved && (owner || worker.ownerId === view.account.id) && (
        <button
          className="btn danger"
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
      )}
    </>
  )
}
function WorkerWizard({ done, onCredential }: { done: () => void; onCredential: (visible: boolean) => void }) {
  const { workspace, view, action, run } = useWorkspaceControls()
  const [step, setStep] = useState(0)
  const [name, setName] = useState("")
  const [registration, setRegistration] = useState<{ id: string; token: string }>()
  const [origin, setOrigin] = useState(location.origin)
  const [roots, setRoots] = useState("")
  const [capacity, setCapacity] = useState(1)
  const worker = view.workers.find((item) => item.id === registration?.id)
  const valid =
    roots.split(":").every((root) => root.trim().startsWith("/")) &&
    /^https?:\/\/[^\s]+$/.test(origin) &&
    Number.isInteger(capacity) &&
    capacity >= 1 &&
    capacity <= 64
  const command =
    valid && registration
      ? workerCommand({
          origin: origin.replace(/\/$/, ""),
          token: registration.token,
          workspaceId: workspace.id,
          roots,
          capacity
        })
      : "Vyplň adresu serveru, absolutní adresáře a kapacitu 1 až 64."
  return (
    <div className="ws-editor">
      <Heading title="Připojit zařízení" hint={`Worker pro ${workspace.name}`} />
      <ol className="ws-wizard-steps" aria-label="Postup připojení">
        {["Registrace", "Spuštění na zařízení", "Schválení"].map((label, index) => (
          <li key={label} aria-current={index === step ? "step" : undefined}>
            {index + 1}. {label}
          </li>
        ))}
      </ol>
      <div className="ws-fields ws-scroll">
        {step === 0 && (
          <form
            id="worker-register"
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
            <label>
              Název zařízení
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Např. pracovní počítač"
                required
              />
            </label>
            <p>Registrací získáš přístupový údaj. Samotné zařízení připojíš v dalším kroku.</p>
          </form>
        )}
        {step === 1 && (
          <>
            <p>
              V checkoutu ai-hub na cílovém zařízení nainstaluj závislosti a přihlas CLI agentů. Potom spusť tento
              příkaz v POSIX shellu. Přístupový údaj se zobrazí jen v tomto průvodci.
            </p>
            <label>
              Adresa serveru dostupná ze zařízení
              <input type="url" value={origin} onChange={(event) => setOrigin(event.target.value)} />
            </label>
            {/localhost|127\.0\.0\.1|\[::1\]/.test(origin) && (
              <p>Lokální adresa funguje jen na tomto počítači. Pro jiné zařízení použij síťovou adresu serveru.</p>
            )}
            <label>
              Povolené absolutní adresáře, oddělené dvojtečkou
              <input
                value={roots}
                onChange={(event) => setRoots(event.target.value)}
                placeholder="/home/user/projects"
              />
            </label>
            <label>
              Souběžné běhy
              <input
                type="number"
                min="1"
                max="64"
                value={capacity}
                onChange={(event) => setCapacity(Number(event.target.value))}
              />
            </label>
            <label>
              Příkaz pro zařízení
              <textarea
                className="ws-command"
                readOnly
                value={command}
                onFocus={(event) => event.target.select()}
                rows={12}
              />
            </label>
            <p>
              Provozovatel tím zpřístupní tento workspace a uvedené adresáře. Schválení vlastníkem následuje samostatně.
            </p>
          </>
        )}
        {step === 2 && (
          <>
            <p>Čekáme na ohlášení workeru a schválení připojení. Stav se obnovuje automaticky.</p>
            {worker ? <WorkerStatus worker={worker} /> : <p>Worker se zatím neohlásil.</p>}
            {worker?.approved.includes(workspace.id) && (
              <p role="status">Připojení je schválené. Worker může přijímat práci, když je online.</p>
            )}
          </>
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
export function WorkspaceWorkers() {
  const { workspace, view, now, owner, confirm, onDirtyChange } = useWorkspaceControls()
  const [selected, setSelected] = useState<string>()
  const [hasCredential, setHasCredential] = useState(false)
  const credential = (visible: boolean) => {
    setHasCredential(visible)
    onDirtyChange(visible)
  }
  const worker = view.workers.find((item) => item.id === selected)
  const leave = (next?: string) => {
    if (next === selected) return
    if (selected === "new" && hasCredential)
      confirm(
        "Zavřít průvodce?",
        "Neuložený přístupový údaj už nebude možné znovu zobrazit. Registrace workeru zůstane zachovaná.",
        "Zavřít průvodce",
        async () => {
          credential(false)
          setSelected(next)
        }
      )
    else setSelected(next)
  }
  return (
    <Split
      detail={!!selected}
      onBack={() => leave()}
      list={
        <>
          <div className="ws-list-head">Zařízení</div>
          {view.workers.filter(item => !item.local || item.workspaces.includes(workspace.id)).map((item) => (
            <Item
              key={item.id}
              title={item.name}
              subtitle={`${item.local ? item.enabled ? "Zapnutý" : "Vypnutý" : now - item.lastSeen < 10_000 ? "Online" : "Offline"} · ${item.approved.includes(workspace.id) ? "Schváleno" : item.workspaces.includes(workspace.id) ? "Čeká na schválení" : "Nezpřístupněno"}`}
              selected={item.id === selected}
              onClick={() => leave(item.id)}
            />
          ))}
          {owner && view.canManageLocalWorkers && !view.workers.some(w => w.local && w.workspaces.includes(workspace.id)) && <button className="btn ws-list-add" onClick={() => leave("local")}>+ Lokální worker</button>}
          <button className="btn ws-list-add" onClick={() => leave("new")}>
            + Připojit zařízení
          </button>
        </>
      }
    >
      {selected === "local" ? (
        <><Heading title="Lokální worker" /><LocalWorkerEditor done={() => setSelected(undefined)} /></>
      ) : selected === "new" ? (
        <WorkerWizard onCredential={credential} done={() => setSelected(undefined)} />
      ) : worker ? (
        <>
          <Heading title={worker.name} hint="Připojení k tomuto workspace" />
          <div className="ws-fields ws-scroll">
            {worker.local && owner && view.canManageLocalWorkers ? <LocalWorkerEditor key={worker.id + JSON.stringify(worker.providerIds) + worker.enabled} worker={worker} /> : <WorkerStatus worker={worker} />}
            <WorkerProviderSettings key={worker.id} worker={worker} />
          </div>
        </>
      ) : (
        <Empty>Vyber worker pro stav připojení a povolené adresáře.</Empty>
      )}
    </Split>
  )
}
