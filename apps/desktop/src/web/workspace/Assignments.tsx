import { Icon } from "../Icon.tsx"
import { Badge, Callout, Heading, useWorkspaceControls } from "./shared.tsx"

/** Which of the account's workers run this workspace's threads and pipelines. */
export function WorkspaceWorkerAssignments() {
  const { workspace, view, owner, busy, action, run, confirm, navigate } = useWorkspaceControls()
  const assigned = view.workers.filter(worker => worker.workspaces.includes(workspace.id) && worker.approved.includes(workspace.id))
  const candidates = view.workers.filter(worker => worker.ownerId === view.account.id || worker.workspaces.includes(workspace.id))
  return (
    <div className="ws-general ws-assignments">
      <Heading
        title={`Workery v ${workspace.name}`}
        hint="Thready a pipelines poběží jen na přiřazených workerech. Přiřazení schvaluje vlastník workspace."
      />
      <div className="ws-fields">
        {!assigned.length && candidates.length > 0 && <Callout tone="warn">Workspace nemá přiřazený worker. Než zadáš práci agentovi, přiřaď zařízení níže.</Callout>}
        {candidates.length > 0 && (
          <div className="ws-assign-list">
            {candidates.map(worker => {
              const attached = assigned.some(item => item.id === worker.id)
              return (
                <div className="wk-provider" key={worker.id}>
                  <div className="wk-provider-copy">
                    <strong>{worker.name}</strong>
                    <p>{worker.local ? "Lokální zařízení" : "Vzdálené zařízení"} · {worker.capacity} {worker.capacity === 1 ? "běh" : worker.capacity < 5 ? "běhy" : "běhů"} současně</p>
                  </div>
                  <div className="wk-provider-actions">
                    <Badge tone={attached ? "ok" : "off"}>{attached ? "Přiřazený" : "Nepřiřazený"}</Badge>
                    {owner && (attached ? (
                      <button className="btn" type="button" disabled={busy} onClick={() => confirm("Odebrat worker z workspace?", "Práce tohoto workspace na workeru se zastaví. Přiřazení k ostatním workspace a konfigurace workeru zůstanou zachované.", "Odebrat", () => action("assign-worker", { workerId: worker.id, enabled: false }))}>
                        Odebrat
                      </button>
                    ) : (
                      <button className="btn pri" type="button" disabled={busy} onClick={() => void run(() => action("assign-worker", { workerId: worker.id }), "Worker přiřazen")}>
                        Přiřadit
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {!owner && <p className="wk-hint">Přiřazení workerů spravuje vlastník workspace.</p>}
        <div className="ws-assign-hint">
          <Icon name="plus" size="s" />
          <span>{candidates.length ? "Nový worker se připojuje v Aplikace → Workery." : "Zatím nemáš žádný worker. Připojuje se v Aplikace → Workery."}</span>
          <button type="button" className="lnk" onClick={() => navigate("workers")}>
            Otevřít Workery →
          </button>
        </div>
      </div>
    </div>
  )
}
