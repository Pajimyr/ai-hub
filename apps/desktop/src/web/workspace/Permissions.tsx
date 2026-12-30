import { useState } from "react"
import type { PermissionMode, Settings } from "../../shared/schema.ts"
import { ConfirmDialog } from "../ConfirmDialog.tsx"
import { Icon } from "../Icon.tsx"
import { modeHelp, modeLabel, modeOrder } from "../Pickers.tsx"
import { useWorkspaceControls } from "./shared.tsx"

const capLabels: ReadonlyArray<readonly [PermissionMode, string]> = [
  ["plan", "Jen čtení"],
  ["ask", "Ptát se"],
  ["auto-edit", "Úpravy"],
  ["full", "Plný přístup"]
]

/** The workspace ceiling and the default mode for new threads, which can never exceed it. */
export function WorkspacePermissions({ settings, onSave }: { settings: Settings; onSave: (settings: Settings) => void }) {
  const { workspace, manager, resources, run, confirm } = useWorkspaceControls()
  const [risk, setRisk] = useState(false)
  const cap = workspace.resources.maxMode
  const above = (mode: PermissionMode) => modeOrder.indexOf(mode) > modeOrder.indexOf(cap)
  return (
    <>
      <div className="s-sec">
        <h3>Strop workspace</h3>
        <p className="s-description">Nejvyšší režim, který smí agenti v {workspace.name} použít. Mění jen správce.</p>
        <div className="s-card">
          <div className="srow">
            <div className="txt">
              <div className="t" id="workspace-mode-label">Nejvyšší povolený režim</div>
              <div className="d">Výchozí režim ani režim v threadu ho nepřekročí.</div>
            </div>
            <div className="seg cap" role="group" aria-labelledby="workspace-mode-label">
              {capLabels.map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className={mode === "full" ? "risk" : undefined}
                  aria-pressed={cap === mode}
                  disabled={!manager}
                  onClick={() => {
                    if (mode === cap) return
                    if (mode === "full")
                      confirm("Povolit plný přístup?", "Agenti budou moct měnit soubory a spouštět příkazy bez potvrzení, pokud si tento režim vyberou.", "Povolit", () => resources({ maxMode: mode }))
                    else void run(() => resources({ maxMode: mode }))
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="s-sec">
        <h3>Výchozí oprávnění</h3>
        <p className="s-description">Platí pro nové thready. V threadu jde změnit zvlášť, ale ne nad strop.</p>
        <div className="s-card">
          <div className="perms">
            {modeOrder.map((id) => (
              <button
                key={id}
                type="button"
                className={`perm${id === "full" ? " risk" : ""}`}
                aria-pressed={settings.defaultMode === id}
                disabled={above(id)}
                onClick={() => (id === "full" && settings.defaultMode !== "full" ? setRisk(true) : onSave({ ...settings, defaultMode: id }))}
              >
                <span className="perm-radio" aria-hidden="true" />
                <span>
                  <div className="pt">{modeLabel(settings.defaultProvider, id)}</div>
                  <div className="pd">{modeHelp[id]}</div>
                </span>
                {above(id) && (
                  <span className="perm-capped">
                    <Icon name="lock" size="x" />
                    nad stropem
                  </span>
                )}
                <kbd>{modeOrder.indexOf(id) + 1}</kbd>
              </button>
            ))}
          </div>
        </div>
        <div className="s-foot">
          <Icon name="check" size="s" />
          Změny se ukládají hned
        </div>
      </div>
      {risk && (
        <ConfirmDialog
          title="Plný přístup jako výchozí?"
          message="Nové thready budou moct spouštět cokoli a měnit libovolné soubory bez ptaní."
          confirm="Zapnout"
          danger
          onConfirm={() => onSave({ ...settings, defaultMode: "full" })}
          onClose={() => setRisk(false)}
        />
      )}
    </>
  )
}
