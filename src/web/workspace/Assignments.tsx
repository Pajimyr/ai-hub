import { Badge, Callout, Panel, useWorkspaceControls } from "./shared.tsx"

export function WorkspaceWorkerAssignments() {
  const { workspace, view, owner, busy, action, run, confirm } = useWorkspaceControls()
  const assigned = view.workers.filter(worker => worker.workspaces.includes(workspace.id) && worker.approved.includes(workspace.id))
  const candidates = view.workers.filter(worker => worker.ownerId === view.account.id || worker.workspaces.includes(workspace.id))
  return <Panel title="Workery workspace" hint="Práce se spouští pouze na přiřazených workerech. Jeden worker může obsluhovat více workspace se společnou kapacitou.">
    {!assigned.length && <Callout tone="warn">Workspace nemá přiřazený worker. Než zadáš práci agentovi, přiřaď zařízení níže nebo vytvoř worker v sekci Workery.</Callout>}
    {!candidates.length && <p className="wk-empty-line">Zatím není dostupný žádný worker.</p>}
    <div className="wk-stack">{candidates.map(worker => {
      const attached = assigned.some(item => item.id === worker.id)
      return <div className="wk-provider" key={worker.id}>
        <div className="wk-provider-copy"><strong>{worker.name}</strong><p>{worker.local ? "Lokální zařízení" : "Vzdálené zařízení"} · {worker.capacity} běhů současně</p></div>
        <div className="wk-provider-actions">
          <Badge tone={attached ? "ok" : "off"}>{attached ? "Přiřazený" : "Nepřiřazený"}</Badge>
          {owner && (attached ? <button className="btn" type="button" disabled={busy} onClick={() => confirm("Odebrat worker z workspace?", "Práce tohoto workspace na workeru se zastaví. Přiřazení k ostatním workspace a konfigurace workeru zůstanou zachované.", "Odebrat přiřazení", () => action("assign-worker", { workerId: worker.id, enabled: false }))}>Odebrat přiřazení</button>
            : <button className="btn pri" type="button" disabled={busy} onClick={() => void run(() => action("assign-worker", { workerId: worker.id }), "Worker přiřazen")}>Přiřadit k workspace</button>)}
        </div>
      </div>
    })}</div>
    {!owner && <p className="wk-hint">Přiřazení workerů spravuje vlastník workspace.</p>}
  </Panel>
}
