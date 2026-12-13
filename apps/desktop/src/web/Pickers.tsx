import { useState } from "react"
import type { ModelInfo, PermissionMode, HarnessId, HarnessRuntimeInfo } from "../shared/schema.ts"
import { Icon, type IconName } from "./Icon.tsx"
import { anchorOf, Popover, type Anchor } from "./Popover.tsx"

export const effortNames: Record<string, string> = {
  low: "Nízký",
  medium: "Střední",
  high: "Vysoký",
  xhigh: "Extra vysoký",
  max: "Max",
  ultra: "Ultra"
}

export const modeNames: Record<PermissionMode, Record<"claude" | "codex", string>> = {
  plan: { claude: "Plánování", codex: "Jen čtení" },
  ask: { claude: "Ptát se", codex: "Ptát se" },
  "auto-edit": { claude: "Úpravy bez ptaní", codex: "Auto (sandbox)" },
  full: { claude: "Plný přístup", codex: "Plný přístup" }
}

export const modeHelp: Record<PermissionMode, string> = {
  plan: "Agent se dívá a plánuje, nic nemění.",
  ask: "Před příkazem nebo úpravou se zeptá.",
  "auto-edit": "Soubory upravuje sám, na zbytek se ptá.",
  full: "Dělá cokoli bez ptaní a bez sandboxu."
}

const modeIcons: Record<PermissionMode, IconName> = { plan: "eye", ask: "shield", "auto-edit": "edit", full: "warn" }

export const modeOrder: ReadonlyArray<PermissionMode> = ["plan", "ask", "auto-edit", "full"]

export const modeLabel = (provider: HarnessId, mode: PermissionMode) =>
  modeNames[mode][provider === "codex" ? "codex" : "claude"]

export const confirmFull = "Agent bude moct spouštět cokoli a měnit libovolné soubory bez ptaní."

export const modelLabel = (harnesses: ReadonlyArray<HarnessRuntimeInfo>, provider: HarnessId, model: string) =>
  harnesses.find((p) => p.id === provider)?.models.find((m) => m.id === model)?.label ?? model

interface MenuProps {
  readonly harnesses: ReadonlyArray<HarnessRuntimeInfo>
  readonly provider: HarnessId
  readonly model: string
  /** Empty string is the CLI default. */
  readonly effort: string
  readonly onChange: (provider: HarnessId, model: string) => void
  readonly onEffort: (effort: string) => void
  readonly onDone: () => void
}

const modelButton = (m: ModelInfo, model: string, pick: (id: string) => void) => (
  <button key={m.id} type="button" className="mi" role="menuitemradio" aria-pressed={m.id === model} title={m.description} onClick={() => pick(m.id)}>
    {m.label}
  </button>
)

/** Provider and model side by side, effort underneath, like the T3 picker. */
export function ModelMenu({ harnesses, provider, model, effort, onChange, onEffort, onDone }: MenuProps) {
  const [shown, setShown] = useState(harnesses.some(p => p.id === provider) ? provider : harnesses[0]?.id ?? provider)
  const models = harnesses.find((p) => p.id === shown)?.models ?? []
  const current = harnesses.find((p) => p.id === provider)?.models.find((m) => m.id === model)
  const older = models.filter((m) => m.older)
  return (
    <div className="mm">
      <div className="col">
        <div className="ph">Provider workeru</div>
        {!harnesses.length && <p className="empty">Zapni worker a povol providery v Nastavení → Workery.</p>}
        {harnesses.map((p) => (
          <button
            key={p.id}
            type="button"
            className="mi"
            role="menuitemradio"
            aria-pressed={p.id === shown}
            disabled={!p.available}
            onClick={() => setShown(p.id)}
          >
            {p.name}
            {!p.available && <span className="d">nenainstalováno</span>}
          </button>
        ))}
      </div>
      <div className="col">
        <div className="ph">Model</div>
        {shown === provider && !current && (
          <button type="button" className="mi" aria-pressed="true">
            {model}
          </button>
        )}
        {models.filter((m) => !m.older).map((m) =>
          modelButton(m, shown === provider ? model : "", (id) => {
            onChange(shown, id)
            onDone()
          })
        )}
        {older.length > 0 && <div className="ph">Starší</div>}
        {older.map((m) =>
          modelButton(m, shown === provider ? model : "", (id) => {
            onChange(shown, id)
            onDone()
          })
        )}
        {current && current.efforts.length > 0 && shown === provider && (
          <>
            <div className="ph">Effort</div>
            <div className="seg">
              <button type="button" aria-pressed={effort === ""} onClick={() => onEffort("")}>
                Výchozí
              </button>
              {current.efforts.map((e) => (
                <button key={e} type="button" aria-pressed={effort === e} onClick={() => onEffort(e)}>
                  {effortNames[e] ?? e}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

interface ChipProps {
  readonly harnesses: ReadonlyArray<HarnessRuntimeInfo>
  readonly provider: HarnessId
  readonly model: string
  readonly effort: string
  readonly disabled?: boolean
  readonly onChange: (provider: HarnessId, model: string) => void
  readonly onEffort: (effort: string) => void
}

/** Model chip and effort chip in the composer footer. */
export function ModelChips({ harnesses, provider, model, effort, disabled, onChange, onEffort }: ChipProps) {
  const [menu, setMenu] = useState<{ anchor: Anchor }>()
  const [effortMenu, setEffortMenu] = useState<{ anchor: Anchor }>()
  const current = harnesses.find((p) => p.id === provider)?.models.find((m) => m.id === model)
  return (
    <>
      <button
        type="button"
        className="chip"
        disabled={disabled}
        aria-expanded={menu !== undefined}
        aria-haspopup="menu"
        aria-label={`Model: ${modelLabel(harnesses, provider, model)}`}
        data-tip={`Model: ${modelLabel(harnesses, provider, model)} – změnit provider a model`}
        onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget) })}
      >
        <Icon name="spark" />
      </button>
      {current && current.efforts.length > 0 && (
        <button
          type="button"
          className="chip"
          disabled={disabled}
          aria-expanded={effortMenu !== undefined}
          aria-haspopup="menu"
          aria-label={`Effort: ${effort ? (effortNames[effort] ?? effort) : "Výchozí"}`}
          data-tip={`Effort: ${effort ? (effortNames[effort] ?? effort) : "Výchozí"} – jak důkladně model přemýšlí`}
          onClick={(event) => setEffortMenu({ anchor: anchorOf(event.currentTarget) })}
        >
          <Icon name="gauge" />
        </button>
      )}
      {menu && (
        <Popover anchor={menu.anchor} up onClose={() => setMenu(undefined)} label="Model">
          <ModelMenu
            harnesses={harnesses}
            provider={provider}
            model={model}
            effort={effort}
            onChange={onChange}
            onEffort={onEffort}
            onDone={() => setMenu(undefined)}
          />
        </Popover>
      )}
      {effortMenu && current && (
        <Popover anchor={effortMenu.anchor} up onClose={() => setEffortMenu(undefined)} label="Effort">
          <div className="ph">Effort</div>
          {["", ...current.efforts].map((e) => (
            <button
              key={e}
              type="button"
              className="mi"
              role="menuitemradio"
              aria-pressed={effort === e}
              onClick={() => {
                onEffort(e)
                setEffortMenu(undefined)
              }}
            >
              {e ? (effortNames[e] ?? e) : "Výchozí"}
            </button>
          ))}
        </Popover>
      )}
    </>
  )
}

interface ModeProps {
  readonly provider: HarnessId
  readonly mode: PermissionMode
  readonly disabled?: boolean
  readonly onChange: (mode: PermissionMode) => void
  readonly onRisk: (accept: () => void) => void
}

export function ModeChip({ provider, mode, disabled, onChange, onRisk }: ModeProps) {
  const [menu, setMenu] = useState<{ anchor: Anchor }>()
  return (
    <>
      <button
        type="button"
        className={`chip${mode === "full" ? " warn" : ""}`}
        disabled={disabled}
        aria-expanded={menu !== undefined}
        aria-haspopup="menu"
        aria-label={`Oprávnění: ${modeLabel(provider, mode)}`}
        data-tip={`Oprávnění: ${modeLabel(provider, mode)} – ${modeHelp[mode]}`}
        onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget) })}
      >
        <Icon name={modeIcons[mode]} />
      </button>
      {menu && (
        <Popover anchor={menu.anchor} up onClose={() => setMenu(undefined)} label="Oprávnění">
          <div className="ph">Oprávnění</div>
          {modeOrder.map((id) => (
            <button
              key={id}
              type="button"
              className={`mi${id === "full" ? " risk" : ""}`}
              role="menuitemradio"
              aria-pressed={id === mode}
              title={modeHelp[id]}
              onClick={() => {
                setMenu(undefined)
                if (id === "full") onRisk(() => onChange(id))
                else onChange(id)
              }}
            >
              {modeLabel(provider, id)}
            </button>
          ))}
        </Popover>
      )}
    </>
  )
}
