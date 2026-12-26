import { ProviderIcon } from "./ProviderIcon.tsx"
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

interface MenuProps {
  readonly harnesses: ReadonlyArray<HarnessRuntimeInfo>
  readonly provider: HarnessId
  readonly model: string
  readonly effort: string
  readonly onChange: (provider: HarnessId, model: string, effort?: string) => void
  readonly onDone: () => void
}

/** The mark at the end of the chosen item. */
const tick = (on: boolean) => on && <Icon name="check" size="x" className="tick" />

/** Provider rail, searchable model list, and details of the model under the pointer. */
export function ModelMenu({ harnesses, provider, model, effort, onChange, onDone }: MenuProps) {
  const [shown, setShown] = useState(harnesses.some(p => p.id === provider) ? provider : harnesses[0]?.id ?? provider)
  const [query, setQuery] = useState("")
  const [hovered, setHovered] = useState<string>()
  const harness = harnesses.find((p) => p.id === shown)
  const chosen = shown === provider ? model : undefined
  const q = query.trim().toLowerCase()
  const models = (harness?.models ?? []).filter((m) => !q || m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
  const current = models.filter((m) => !m.older)
  const older = models.filter((m) => m.older)
  const unknown = shown === provider && !q && !harness?.models.some((m) => m.id === model)
  const detail = models.find((m) => m.id === hovered) ?? models.find((m) => m.id === chosen) ?? models[0]
  const selected = harness?.models.find((m) => m.id === chosen)
  const selectedEffort = selected?.efforts.includes(effort) ? effort : ""
  const pick = (id: string, nextEffort?: string) => {
    onChange(shown, id, nextEffort)
    if (nextEffort !== undefined || !harness?.models.find((m) => m.id === id)?.efforts.length) onDone()
  }
  const row = (m: ModelInfo) => (
    <button
      key={m.id}
      type="button"
      className="mi"
      role="menuitemradio"
      aria-pressed={m.id === chosen}
      disabled={!harness?.available}
      title={m.description || m.id}
      onMouseEnter={() => setHovered(m.id)}
      onFocus={() => setHovered(m.id)}
      onClick={() => pick(m.id)}
    >
      <span className="lbl">{m.label}</span>
      {tick(m.id === chosen)}
    </button>
  )
  return (
    <div className="mm">
      <nav className="mm-rail" aria-label="Provider">
        {harnesses.map((p) => (
          <button
            key={p.id}
            type="button"
            className="mm-prov"
            aria-pressed={p.id === shown}
            aria-label={p.name}
            title={p.available ? p.name : `${p.name} – nenainstalováno`}
            data-off={p.available ? undefined : ""}
            onClick={() => {
              setShown(p.id)
              setHovered(undefined)
            }}
          >
            <ProviderIcon id={p.id} />
            {p.id === provider && <i aria-hidden="true" />}
          </button>
        ))}
      </nav>
      <div className="mm-list">
        <label className="mm-search">
          <Icon name="search" size="s" />
          <input
            // oxlint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            placeholder={`Hledat v ${harness?.name ?? "modelech"}…`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              const first = models[0]
              if (event.key === "Enter" && first && harness?.available) {
                event.preventDefault()
                pick(first.id)
              }
            }}
          />
        </label>
        <div className="mm-items">
          {!harnesses.length && <p className="empty">Zapni worker a povol providery v Nastavení → Workery.</p>}
          {unknown && (
            <button type="button" className="mi" aria-pressed="true">
              <span className="lbl">{model}</span>
              {tick(true)}
            </button>
          )}
          {current.map(row)}
          {older.length > 0 && <div className="ph">Starší</div>}
          {older.map(row)}
          {harness && models.length === 0 && <p className="empty">Nic nenalezeno.</p>}
        </div>
        {harness && !harness.available && <p className="mm-note">{harness.name} není na workeru nainstalovaný. Nastavení → Workery.</p>}
      </div>
      <aside className="mm-detail">
        {selected && selected.efforts.length > 0 ? (
          <>
            <div className="mm-detail-head">
              <strong>Reasoning</strong>
              <span title={selected.label}>{selected.label}</span>
            </div>
            <div className="mm-levels" role="group" aria-label={`Reasoning pro ${selected.label}`}>
              {["", ...selected.efforts].map((level) => (
                <button
                  key={level}
                  type="button"
                  className="mi"
                  aria-pressed={selectedEffort === level}
                  disabled={!harness?.available}
                  onClick={() => pick(selected.id, level)}
                >
                  <span className="lbl">{level ? (effortNames[level] ?? level) : "Výchozí"}</span>
                  {tick(selectedEffort === level)}
                </button>
              ))}
            </div>
          </>
        ) : detail ? (
          <div className="mm-summary">
            <strong>{detail.label}</strong>
            <code>{detail.id}</code>
            {detail.description && <p>{detail.description}</p>}
          </div>
        ) : (
          <p className="empty">Žádný model.</p>
        )}
      </aside>
    </div>
  )
}

interface ChipProps {
  readonly harnesses: ReadonlyArray<HarnessRuntimeInfo>
  readonly provider: HarnessId
  readonly model: string
  readonly effort: string
  readonly disabled?: boolean
  readonly onChange: (provider: HarnessId, model: string, effort?: string) => void
}

const signalArcs = ["M8.5 15a5 5 0 0 1 7 0", "M5.5 11.5a9.5 9.5 0 0 1 13 0", "M2 8a15 15 0 0 1 20 0"]

function ReasoningSignal({ efforts, effort }: { efforts: ReadonlyArray<string>; effort: string }) {
  const strength = (efforts.indexOf(effort) + 1) / efforts.length * signalArcs.length
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="18.5" r="1.5" fill="currentColor" stroke="none" opacity={strength > 0 ? 1 : 0.3} />
      {signalArcs.map((d, index) => (
        <path key={d} d={d} opacity={0.2 + 0.8 * Math.min(1, Math.max(0, strength - index))} />
      ))}
    </svg>
  )
}

/** Model and effort picker in the composer footer. */
export function ModelChip({ harnesses, provider, model, effort, disabled, onChange }: ChipProps) {
  const [menu, setMenu] = useState<{ anchor: Anchor }>()
  const selected = harnesses.find((p) => p.id === provider)?.models.find((m) => m.id === model)
  const label = selected?.label ?? model
  const efforts = selected?.efforts ?? []
  const effortLabel = efforts.includes(effort) ? (effortNames[effort] ?? effort) : "Výchozí"
  const description = efforts.length ? `Model: ${label}, Reasoning: ${effortLabel}` : `Model: ${label}`
  return (
    <>
      <button
        type="button"
        className="chip model-chip"
        disabled={disabled}
        aria-expanded={menu !== undefined}
        aria-haspopup="menu"
        aria-label={description}
        data-tip={`${description} – změnit provider, model a effort`}
        onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget) })}
      >
        <Icon name="spark" />
        <span>{label}</span>
        {efforts.length > 0 && <ReasoningSignal efforts={efforts} effort={effort} />}
      </button>
      {menu && (
        <Popover anchor={menu.anchor} up className="chip-pop" onClose={() => setMenu(undefined)} label="Model">
          <ModelMenu
            harnesses={harnesses}
            provider={provider}
            model={model}
            effort={effort}
            onChange={onChange}
            onDone={() => setMenu(undefined)}
          />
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
        <Popover anchor={menu.anchor} up className="chip-pop" onClose={() => setMenu(undefined)} label="Oprávnění">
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
              <span className="lbl">{modeLabel(provider, id)}</span>
              {tick(id === mode)}
            </button>
          ))}
        </Popover>
      )}
    </>
  )
}
