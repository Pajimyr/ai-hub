import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react"
import type { WorkflowDefinition } from "../../shared/workflows.ts"
import { Icon, type IconName } from "../Icon.tsx"
import { Badge, Dot, type Tone } from "./shared.tsx"
import { draftFor, kindLabel, parseJson, plural, triggerLabel, type Draft, type Issues, type NodeDraft, type TriggerDraft } from "./workflowDraft.ts"
import "../workflow-canvas.css"

/** Run-level status only: the backend does not report per-step progress, so the canvas never shows any. */
export interface CanvasRun { label: string; tone: Tone; at: string; revision: number }
export type CanvasTarget = { kind: "step" | "trigger"; index: number }
type SelectTarget = (target: CanvasTarget | undefined) => void
type ReorderSteps = (from: number, to: number) => void
interface Props {
  viewSwitch: ReactNode; draft: Draft; issues: Issues; manager: boolean; lastRun: CanvasRun | undefined
  initial?: CanvasTarget | "add-step"
  onEdit: (target: CanvasTarget) => void
  renderSettings: (target: CanvasTarget, select: SelectTarget) => ReactNode
  renderPicker?: (select: SelectTarget) => ReactNode
  onAddTrigger?: () => CanvasTarget
  onReorder?: ReorderSteps
}

export const ZOOM_MIN = 0.25
export const ZOOM_MAX = 2
const ZOOM_STEP = 1.2
const clampZoom = (zoom: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom * 100) / 100))

const authLabel = { none: "veřejný", bearer: "Bearer token", "hmac-sha256": "HMAC SHA-256" } as const
const REF = /\{\{\s*((?:input|outputs|steps)(?:\.[^{}\s]*)?)\s*\}\}/g
/** Mapping expressions a step input reads, e.g. `input.message` or `outputs.step1.value`. */
export const mappingsOf = (text: string) => [...new Set([...text.matchAll(REF)].map(match => match[1]!))]
const sourcesOf = (mappings: string[]) => [...new Set(mappings.flatMap(item => /^(?:outputs|steps)\.([\w-]+)/.exec(item)?.[1] ?? []))]
const preview = (text: string) => {
  const lines = text.split("\n")
  const cut = lines.slice(0, 7).join("\n")
  return lines.length > 7 || cut.length > 420 ? `${cut.slice(0, 420)}…` : cut
}
const triggerSummary = (trigger: TriggerDraft) =>
  trigger.kind === "cron" ? `${trigger.cron?.trim() || "bez výrazu"} · ${trigger.timezone || "UTC"}`
    : trigger.kind === "webhook" ? `POST · ${authLabel[trigger.auth ?? "bearer"]}` : "Ruční tlačítko"

const nodeIcon = { manual: "play", cron: "clock", webhook: "webhook", tool: "tool", step: "code", workflow: "workflow", output: "output" } as const
type NodeKind = keyof typeof nodeIcon

function Tile({ kind }: { kind: NodeKind }) {
  return <span className="wfc-tile" data-kind={kind}><Icon name={nodeIcon[kind]} /></span>
}

function Control({ icon, label, title, disabled, onClick }: { icon: IconName; label: string; title?: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="wfc-control" aria-label={label} title={title ?? label} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
    </button>
  )
}

export function WorkflowCanvas(props: Props) {
  const [selected, setSelected] = useState<CanvasTarget | undefined>(() => props.initial === "add-step" ? undefined : props.initial)
  const [choosing, setChoosing] = useState(props.initial === "add-step")
  const [expanded, setExpanded] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const inline = useRef<HTMLElement>(null)
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (expanded) {
      const element = dialog.current
      if (!element || element.open) return
      if (typeof element.showModal === "function") element.showModal()
      else element.setAttribute("open", "")
      element.querySelector<HTMLElement>(".wfc-viewport")?.focus({ preventScroll: true })
      restoreFocus.current = true
    } else if (restoreFocus.current) {
      inline.current?.querySelector<HTMLButtonElement>(".wfc-expand")?.focus({ preventScroll: true })
      restoreFocus.current = false
    }
  }, [expanded])

  const select: SelectTarget = target => { setChoosing(false); setSelected(target) }
  const startChoosing = props.renderPicker ? () => { setSelected(undefined); setChoosing(true) } : undefined
  const body = <CanvasView {...props} selected={selected} select={select} choosing={choosing} startChoosing={startChoosing} expanded={expanded} toggle={() => setExpanded(!expanded)} />
  return expanded ? (
    <dialog ref={dialog} className="wfc-dialog" aria-label="Canvas workflow – velké zobrazení" onClose={() => setExpanded(false)}>
      {body}
    </dialog>
  ) : (
    <section ref={inline} className="wfc" aria-label="Canvas workflow – ovládání a detail">{body}</section>
  )
}

interface ViewProps extends Props {
  expanded: boolean
  toggle: () => void
  selected: CanvasTarget | undefined
  select: SelectTarget
  choosing: boolean
  startChoosing?: () => void
}

function CanvasView({ draft, issues, manager, lastRun, viewSwitch, onEdit, renderSettings, renderPicker, onAddTrigger, onReorder, expanded, toggle, selected, select, choosing, startChoosing }: ViewProps) {
  const viewport = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0, availableWidth: 0, availableHeight: 0 })
  const [scale, setScale] = useState<number | "fit" | "auto">("auto")
  const anchor = useRef<{ x: number; y: number } | null>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)

  // Measure the unscaled flex layout, including changes in direction, fonts and the inspector.
  useLayoutEffect(() => {
    const frame = viewport.current!
    const graph = world.current!
    const measure = () => setSize({
      width: graph.offsetWidth, height: graph.offsetHeight,
      availableWidth: frame.clientWidth, availableHeight: frame.clientHeight
    })
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    observer.observe(graph)
    return () => observer.disconnect()
  }, [])

  const widthRatio = size.width ? size.availableWidth / size.width : 1
  const heightRatio = size.height ? size.availableHeight / size.height : 1
  const fit = Math.floor(Math.min(1, widthRatio, heightRatio) * 100) / 100
  // Keep long flows readable on open. An explicit fit can zoom out further.
  const auto = Math.max(0.8, expanded && !selected ? fit : Math.min(1, widthRatio))
  const zoom = clampZoom(scale === "auto" ? auto : scale === "fit" ? fit : scale)
  const zoomTo = (next: number | "fit") => {
    const frame = viewport.current!
    anchor.current = next === "fit" ? null : {
      x: (frame.scrollLeft + Math.min(frame.clientWidth, size.width * zoom) / 2) / zoom,
      y: (frame.scrollTop + Math.min(frame.clientHeight, size.height * zoom) / 2) / zoom
    }
    setScale(next === "fit" ? next : clampZoom(next))
  }
  useLayoutEffect(() => {
    const frame = viewport.current!
    const point = anchor.current
    if (point) {
      frame.scrollLeft = point.x * zoom - frame.clientWidth / 2
      frame.scrollTop = point.y * zoom - frame.clientHeight / 2
      anchor.current = null
    } else if (scale === "fit") {
      frame.scrollLeft = 0
      frame.scrollTop = 0
    }
  }, [zoom, scale])

  const step = selected?.kind === "step" ? draft.nodes[selected.index] : undefined
  const trigger = selected?.kind === "trigger" ? draft.triggers[selected.index] : undefined
  const active = step ?? trigger
  const detail = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (!selected) return
    detail.current!.scrollTop = 0
    world.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
  }, [selected])
  useLayoutEffect(() => {
    if (choosing) detail.current?.querySelector("input")?.focus({ preventScroll: true })
  }, [choosing])
  const dismiss = () => {
    world.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
    select(undefined)
  }
  // Keep selection visible inside the graph without scrolling the surrounding settings page.
  useLayoutEffect(() => {
    if (!selected || !size.availableWidth) return
    const node = world.current?.querySelector('[aria-pressed="true"]')?.getBoundingClientRect()
    if (!node) return
    const frame = viewport.current!
    const bounds = frame.getBoundingClientRect()
    if (node.left < bounds.left || node.right > bounds.right) frame.scrollLeft += node.left - bounds.left + (node.width - size.availableWidth) / 2
    if (node.top < bounds.top || node.bottom > bounds.bottom) frame.scrollTop += node.top - bounds.top + (node.height - size.availableHeight) / 2
  }, [selected, size])

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const target = event.target as HTMLElement
    if (target.matches("[data-wfc-item]") && ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].includes(event.key)) {
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-wfc-item]")]
      const offset = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1
      const next = event.key === "Home" ? items[0] : event.key === "End" ? items.at(-1) : items[items.indexOf(target) + offset]
      if (next) {
        next.focus()
        if (active && next.getAttribute("aria-pressed") !== "true") next.click()
      }
    } else if (event.key === "+" || event.key === "=") zoomTo(zoom * ZOOM_STEP)
    else if (event.key === "-") zoomTo(zoom / ZOOM_STEP)
    else if (event.key === "0") zoomTo(1)
    else if (event.key === "Escape" && active && !expanded) dismiss()
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.pointerType !== "mouse" || (event.target as Element).closest("button")) return
    const frame = event.currentTarget
    drag.current = { x: event.clientX, y: event.clientY, left: frame.scrollLeft, top: frame.scrollTop }
    frame.setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    event.currentTarget.scrollLeft = drag.current.left - (event.clientX - drag.current.x)
    event.currentTarget.scrollTop = drag.current.top - (event.clientY - drag.current.y)
  }

  return (
    <>
      <div className="wfc-toolbar">
        {expanded ? (
          <div className="wfc-title">
            <Tile kind="workflow" />
            <div>
              <h2>{draft.name || "Bez názvu"}</h2>
              <small>{plural(draft.triggers.length, ["spouštěč", "spouštěče", "spouštěčů"])} · {plural(draft.nodes.length, ["krok", "kroky", "kroků"])}</small>
            </div>
          </div>
        ) : viewSwitch}
        {onAddTrigger && <Control icon="webhook" label="Přidat spouštěč" onClick={() => select(onAddTrigger())} />}
        <div className="wfc-zoom" role="group" aria-label="Přiblížení">
          <Control icon="minus" label="Oddálit" title="Oddálit (−)" disabled={zoom <= ZOOM_MIN} onClick={() => zoomTo(zoom / ZOOM_STEP)} />
          <button type="button" className="wfc-level" aria-label="Obnovit přiblížení na 100 %" title="Obnovit 100 % (0)" onClick={() => zoomTo(1)}>
            <output aria-label="Úroveň přiblížení">{Math.round(zoom * 100)} %</output>
          </button>
          <Control icon="plus" label="Přiblížit" title="Přiblížit (+)" disabled={zoom >= ZOOM_MAX} onClick={() => zoomTo(zoom * ZOOM_STEP)} />
          <Control icon="fit" label="Přizpůsobit oknu" title="Zobrazit celé workflow" onClick={() => zoomTo("fit")} />
        </div>
        {expanded ? <Control icon="x" label="Zavřít velké zobrazení" title="Zavřít (Esc)" onClick={toggle} /> :
          <button type="button" className="wfc-control wfc-expand" aria-label="Zvětšit canvas na celé okno" title="Zvětšit canvas na celé okno" onClick={toggle}><Icon name="expand" /></button>}
      </div>
      {issues.first && <div className="wfc-problem"><Icon name="warn" size="s" />Definice není platná: {issues.first}</div>}
      <div className="wfc-board" data-selected={active || choosing ? "" : undefined}>
        <div
          ref={viewport} className="wfc-viewport" role="region" aria-label="Canvas workflow" tabIndex={0}
          onKeyDown={onKey} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onLostPointerCapture={() => { drag.current = null }}
        >
          <div className="wfc-stage" style={{ width: size.width * zoom, height: size.height * zoom }}>
            <div className="wfc-world" ref={world} style={{ transform: `scale(${zoom})` }}>
              <Graph draft={draft} issues={issues} lastRun={lastRun} selected={selected} select={select} onAddStep={startChoosing}
                onReorder={onReorder && ((from, to) => { onReorder(from, to); select({ kind: "step", index: to }) })} />
            </div>
          </div>
        </div>
        <aside ref={detail} className="wfc-detail" aria-label="Detail vybrané položky" aria-live="polite">
          {choosing && renderPicker ? (
            <div className="wfc-picker">
              <header><h4>Přidat blok</h4><Control icon="x" label="Zavřít výběr bloku" onClick={() => select(undefined)} /></header>
              {renderPicker(select)}
            </div>
          ) : selected && active ? (
            <div className="wfc-card" key={`${selected.kind}-${selected.index}`}>
              <header>
                <Tile kind={active.kind} />
                <div className="wfc-name">
                  <small>{step ? `Krok ${selected.index + 1} z ${draft.nodes.length}` : `Spouštěč ${selected.index + 1} z ${draft.triggers.length}`}</small>
                  <h4>{active.id || "Bez ID"}</h4>
                </div>
                <Control icon="x" label="Zavřít detail" onClick={dismiss} />
              </header>
              <button type="button" className="btn wfc-edit" onClick={() => onEdit(selected)}>
                <Icon name={manager ? "edit" : "eye"} size="s" />
                {manager ? "Celý formulář" : step ? "Zobrazit krok" : "Zobrazit spouštěč"}
              </button>
              <div className="wfc-fields">
                {manager && renderSettings(selected, select)}
                <details open={manager ? undefined : true}>
                  <summary>Mapování a detaily</summary>
                  {step && <StepDetail index={selected.index} nodes={draft.nodes} errors={issues.nodes[selected.index]} onSelect={index => select({ kind: "step", index })} />}
                  {trigger && <TriggerDetail trigger={trigger} errors={issues.triggers[selected.index]} />}
                </details>
              </div>
            </div>
          ) : <div className="wfc-hint">Vyber spouštěč nebo krok pro detail.<span>Posun tažením · Přiblížení <kbd>+</kbd> <kbd>−</kbd> <kbd>0</kbd></span></div>}
        </aside>
      </div>
    </>
  )
}

const savedIssues: Issues = { nodes: {}, triggers: {}, first: "" }

export function WorkflowOverview({ definition, onOpen, onAddStep, onReorder }: { definition: WorkflowDefinition; onOpen: SelectTarget; onAddStep?: () => void; onReorder?: ReorderSteps }) {
  const draft = useMemo(() => draftFor(definition), [definition])
  return <div className="ac-graph">
    <Graph draft={draft} issues={savedIssues} lastRun={undefined} selected={undefined} select={onOpen} compact onAddStep={onAddStep} onReorder={onReorder} />
  </div>
}

function targetStep(event: PointerEvent<HTMLButtonElement>) {
  const graph = event.currentTarget.closest(".ac-graph, .wfc-world")
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-wfc-step]")
  return target && graph && target.parentElement === graph ? Number(target.dataset.wfcStep) : undefined
}

function Graph({ draft, issues, lastRun, selected, select, compact, onAddStep, onReorder }: Pick<ViewProps, "draft" | "issues" | "lastRun" | "selected" | "select" | "onReorder"> & { compact?: boolean; onAddStep?: () => void }) {
  const reorderable = Boolean(onReorder && draft.nodes.length > 1)
  const dragging = useRef<{ from: number; pointer: number; x: number; y: number; started: boolean } | undefined>(undefined)
  const skipClick = useRef(false)
  const [drop, setDrop] = useState<{ from: number; to?: number }>()
  const finish = (event: PointerEvent<HTMLButtonElement>, commit: boolean) => {
    const current = dragging.current
    if (current?.pointer !== event.pointerId) return
    dragging.current = undefined
    setDrop(undefined)
    if (!current.started || !commit) return
    const to = targetStep(event)
    if (to !== undefined && to !== current.from) onReorder?.(current.from, to)
  }
  const dragProps = (index: number) => reorderable ? {
    "data-reorderable": "",
    "data-dragging": drop?.from === index ? "" : undefined,
    "data-drop-target": drop?.to === index && drop.from !== index ? "" : undefined,
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 || !event.isPrimary) return
      event.stopPropagation()
      skipClick.current = false
      dragging.current = { from: index, pointer: event.pointerId, x: event.clientX, y: event.clientY, started: false }
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
      const current = dragging.current
      if (current?.pointer !== event.pointerId) return
      if (!current.started && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 6) return
      current.started = true
      skipClick.current = true
      const to = targetStep(event)
      setDrop(previous => previous?.from === current.from && previous.to === to ? previous : { from: current.from, to })
    },
    onPointerUp: (event: PointerEvent<HTMLButtonElement>) => finish(event, true),
    onLostPointerCapture: (event: PointerEvent<HTMLButtonElement>) => finish(event, false),
    onClickCapture: (event: MouseEvent<HTMLButtonElement>) => {
      if (event.detail && skipClick.current) event.stopPropagation()
      skipClick.current = false
    }
  } : undefined
  const active = (kind: CanvasTarget["kind"], index: number) => selected?.kind === kind && selected.index === index
  const itemProps = (kind: CanvasTarget["kind"], index: number) => ({
    "data-wfc-item": compact ? undefined : "",
    "aria-pressed": compact ? undefined : active(kind, index),
    "data-invalid": (kind === "step" ? issues.nodes : issues.triggers)[index] ? "" : undefined,
    onClick: () => select(active(kind, index) ? undefined : { kind, index })
  })
  const count = draft.triggers.length
  const last = draft.nodes.at(-1)
  return (
    <>
      <div className="wfc-triggers">
        {draft.triggers.map((trigger, index) => (
          <button type="button" className="wfc-node wfc-trigger" key={index} data-off={trigger.enabled ? undefined : ""}
            aria-label={`Spouštěč ${index + 1}: ${trigger.id}`} {...itemProps("trigger", index)}>
            <Tile kind={trigger.kind} />
            <span className="wfc-name">
              <small>{triggerLabel[trigger.kind]}</small>
              <strong title={trigger.id}>{trigger.id || "Bez ID"}</strong>
            </span>
            <span className="wfc-status"><Dot tone={trigger.enabled ? "ok" : "off"} />{trigger.enabled ? "Zapnuto" : "Vypnuto"}</span>
            {!compact && <span className="wfc-meta" title={triggerSummary(trigger)}>{triggerSummary(trigger)}</span>}
            {issues.triggers[index] && <span className="wfc-flag"><Icon name="warn" size="s" />Opravit</span>}
          </button>
        ))}
        {!count && <div className="wfc-ghost"><strong>Žádný spouštěč</strong>Workflow nepůjde spustit.</div>}
      </div>
      <div className="wfc-link wfc-join" data-active={selected?.kind === "trigger" || active("step", 0) ? "" : undefined}
        data-off={draft.triggers.some(trigger => trigger.enabled) ? undefined : ""} aria-hidden="true">
        {count > 1 && <svg viewBox={`0 0 100 ${count * 100}`} preserveAspectRatio="none">
          {draft.triggers.map((trigger, index) => {
            const y = index * 100 + 50
            const middle = count * 50
            return <path key={index} d={`M0 ${y} C50 ${y} 50 ${middle} 100 ${middle}`}
              data-off={trigger.enabled ? undefined : ""} data-active={active("trigger", index) || active("step", 0) ? "" : undefined} />
          })}
        </svg>}
      </div>
      {draft.nodes.map((node, index) => (
        <div className="wfc-step" key={index} data-wfc-step={index}>
          <button type="button" className="wfc-node" aria-label={`Krok ${index + 1}: ${node.id}`} {...itemProps("step", index)} {...dragProps(index)}>
            <Tile kind={node.kind} />
            <span className="wfc-name">
              <small>{compact ? node.id : kindLabel[node.kind]}</small>
              <strong title={compact ? `${node.pluginId}/${node.export}` : node.id}>{compact ? node.export : node.id || "Bez ID"}</strong>
            </span>
            {issues.nodes[index] ? <span className="wfc-flag"><Icon name="warn" size="s" />Opravit</span> : <span className="wfc-number">{index + 1}</span>}
            <span className="wfc-meta mono" title={`${node.pluginId}/${node.export}`}>{node.pluginId}/{node.export}</span>
            {!compact && <MappingPreview node={node} />}
          </button>
          {(!compact || index < draft.nodes.length - 1) &&
            <div className="wfc-link" data-active={active("step", index) || active("step", index + 1) ? "" : undefined} aria-hidden="true" />}
        </div>
      ))}
      {!last && <>
        <div className="wfc-ghost"><strong>Žádný krok</strong>Přidej krok ve formuláři.</div>
        {!compact && <div className="wfc-link" data-off="" aria-hidden="true" />}
      </>}
      {onAddStep && <div className="wfc-add-block">
        <Control icon="plus" label={compact ? `Přidat krok do ${draft.name}` : "Přidat krok"} onClick={onAddStep} />
      </div>}
      {!compact && <div className="wfc-out" role="group" aria-label="Výstup workflow">
        <Tile kind="output" />
        <span className="wfc-name">
          <small>Výstup</small>
          <strong>Výsledek běhu</strong>
        </span>
        {lastRun ? <span className="wfc-run" title={`Poslední běh · revize ${lastRun.revision}`}>
          <Badge tone={lastRun.tone}>{lastRun.label}</Badge>{lastRun.at}
        </span> : <span className="wfc-meta">Zatím žádný běh</span>}
      </div>}
    </>
  )
}

function MappingPreview({ node }: { node: NodeDraft }) {
  const mappings = parseJson(node.inputText).ok ? mappingsOf(node.inputText) : undefined
  return (
    <span className="wfc-maps">
      {!mappings ? "Neplatný JSON" : mappings.length ? <>
        {mappings.slice(0, 2).map(item => <code key={item} title={item}>{item}</code>)}
        {mappings.length > 2 && <span>+{mappings.length - 2}</span>}
      </> : "Statický vstup"}
    </span>
  )
}

function Problems({ errors }: { errors: Record<string, string> | undefined }) {
  const messages = Object.values(errors ?? {})
  return messages.length ? <ul className="wfc-errors">{messages.map(message => <li key={message}>{message}</li>)}</ul> : null
}

function StepDetail({ index, nodes, errors, onSelect }: { index: number; nodes: NodeDraft[]; errors: Record<string, string> | undefined; onSelect: (index: number) => void }) {
  const node = nodes[index]!
  const valid = parseJson(node.inputText).ok
  const mappings = valid ? mappingsOf(node.inputText) : []
  const sources = sourcesOf(mappings)
  return (
    <>
      <Problems errors={errors} />
      <dl>
        <dt>Export</dt><dd className="mono">{node.pluginId}/{node.export}</dd>
        <dt>Mapování</dt><dd>{mappings.length ? mappings.map(item => <code key={item}>{item}</code>) : <span className="wfc-muted">{valid ? "Žádné mapování, vstup je statický." : "Vstup není platný JSON."}</span>}</dd>
        {sources.length > 0 && <><dt>Navazuje na</dt><dd>{sources.map(item => {
          const source = nodes.findIndex(candidate => candidate.id === item)
          return source >= 0 && source < index
            ? <button type="button" className="wfc-source" key={item} aria-label={`Přejít na krok ${item}`} onClick={() => onSelect(source)}>{item}<Icon name="chev-r" size="x" /></button>
            : <code key={item}>{item}</code>
        })}</dd></>}
        {node.config.length > 0 && <><dt>Konfigurace</dt><dd>{node.config.map((row, at) => <code key={at}>{row.alias || "?"} → {row.ref || "?"}</code>)}</dd></>}
      </dl>
      <span className="wfc-label">Vstup JSON</span>
      <pre className="mono" aria-label={`Vstup kroku ${index + 1}`}>{preview(node.inputText)}</pre>
    </>
  )
}

function TriggerDetail({ trigger, errors }: { trigger: TriggerDraft; errors: Record<string, string> | undefined }) {
  return (
    <>
      <Problems errors={errors} />
      <dl>
        <dt>Stav</dt><dd><Badge tone={trigger.enabled ? "ok" : "off"}>{trigger.enabled ? "Zapnuto" : "Vypnuto"}</Badge></dd>
        <dt>Typ</dt><dd>{triggerLabel[trigger.kind]}</dd>
        <dt>Podmínka</dt><dd>{triggerSummary(trigger)}</dd>
        {trigger.kind === "webhook" && <><dt>Handler</dt><dd className="mono">{trigger.handler ? `${trigger.handler.pluginId}/${trigger.handler.export}` : "vestavěný generic JSON"}</dd>
          {trigger.auth !== "none" && <><dt>Secret</dt><dd className="mono">{trigger.secretRef || <span className="wfc-muted">nezadáno</span>}</dd></>}</>}
        {trigger.kind !== "webhook" && trigger.inputText.trim() !== "{}" && <><dt>Vstup</dt><dd><pre className="mono">{preview(trigger.inputText)}</pre></dd></>}
      </dl>
    </>
  )
}
