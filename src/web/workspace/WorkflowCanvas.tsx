import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { Icon } from "../Icon.tsx"
import { Badge, Dot, type Tone } from "./shared.tsx"
import { kindLabel, parseJson, plural, triggerLabel, type Draft, type Issues, type NodeDraft, type TriggerDraft } from "./workflowDraft.ts"
import "../workflow-canvas.css"

/** Run-level status only: the backend does not report per-step progress, so the canvas never shows any. */
export interface CanvasRun { label: string; tone: Tone; at: string; revision: number }
export type CanvasTarget = { kind: "step" | "trigger"; index: number }
interface Props { draft: Draft; issues: Issues; manager: boolean; lastRun: CanvasRun | undefined; onEdit: (target: CanvasTarget) => void }

export const ZOOM_MIN = 0.25
export const ZOOM_MAX = 2
const ZOOM_STEP = 1.2
const clampZoom = (zoom: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom * 100) / 100))

/** Fixed geometry: the same draft always lays out the same way, nothing is stored. */
const G = { pad: 28, trigW: 208, trigH: 96, trigGap: 14, hub: 72, nodeW: 232, nodeH: 124, gap: 60, outW: 176 }
const authLabel = { none: "veřejný", bearer: "Bearer token", "hmac-sha256": "HMAC SHA-256" } as const

function layout(triggers: number, nodes: number) {
  const rows = Math.max(triggers, 1)
  const stack = rows * G.trigH + (rows - 1) * G.trigGap
  const height = Math.max(stack, G.nodeH) + G.pad * 2
  const cy = height / 2
  const nodeX = (index: number) => G.pad + G.trigW + G.hub + index * (G.nodeW + G.gap)
  const slots = Math.max(nodes, 1)
  const outX = nodeX(slots - 1) + G.nodeW + G.gap
  return { height, width: outX + G.outW + G.pad, cy, nodeX, outX, trigY: (index: number) => cy - stack / 2 + index * (G.trigH + G.trigGap) }
}

const edge = (x1: number, y1: number, x2: number, y2: number) => {
  const dx = Math.max((x2 - x1) / 2, 16)
  return `M${x1} ${y1}C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`
}
const arrow = (x: number, y: number) => `${x},${y} ${x - 8},${y - 4.5} ${x - 8},${y + 4.5}`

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

export function WorkflowCanvas({ draft, issues, manager, lastRun, onEdit }: Props) {
  const [selected, setSelected] = useState<CanvasTarget>()
  const [zoom, setZoom] = useState(1)
  const [expanded, setExpanded] = useState(false)
  const viewport = useRef<HTMLDivElement | null>(null)
  const opened = useRef(false)
  const anchor = useRef<{ x: number; y: number } | "origin" | undefined>(undefined)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | undefined>(undefined)
  const geometry = layout(draft.triggers.length, draft.nodes.length)

  const fitZoom = (width = viewport.current?.clientWidth ?? 0) => width > 0 ? clampZoom(Math.min(1, (width - 8) / geometry.width)) : 1
  /** First attach: open readable, fitting the workflow unless that would shrink it below 60 % (then scroll instead). */
  const attach = (element: HTMLDivElement | null) => {
    viewport.current = element
    if (element && !opened.current) { opened.current = true; setZoom(Math.max(0.6, fitZoom(element.clientWidth))) }
  }
  const zoomTo = (next: number, origin = false) => {
    const element = viewport.current
    anchor.current = origin || !element ? "origin" : { x: (element.scrollLeft + element.clientWidth / 2) / zoom, y: (element.scrollTop + element.clientHeight / 2) / zoom }
    setZoom(clampZoom(next))
  }
  useLayoutEffect(() => {
    const element = viewport.current
    const at = anchor.current
    anchor.current = undefined
    if (!element || !at) return
    if (at === "origin") { element.scrollLeft = 0; element.scrollTop = 0; return }
    element.scrollLeft = at.x * zoom - element.clientWidth / 2
    element.scrollTop = at.y * zoom - element.clientHeight / 2
  }, [zoom])

  const selectedStep = selected?.kind === "step" ? draft.nodes[selected.index] : undefined
  const selectedTrigger = selected?.kind === "trigger" ? draft.triggers[selected.index] : undefined
  const isSelected = (kind: CanvasTarget["kind"], index: number) => selected?.kind === kind && selected.index === index

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    const stop = () => { event.preventDefault(); event.stopPropagation() }
    if (target.matches("[data-wfc-item]") && ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) {
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-wfc-item]")]
      const next = items[items.indexOf(target) + (event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1)]
      if (next) { stop(); next.focus() }
    } else if (event.key === "+" || event.key === "=") { stop(); zoomTo(zoom * ZOOM_STEP) }
    else if (event.key === "-") { stop(); zoomTo(zoom / ZOOM_STEP) }
    else if (event.key === "0") { stop(); zoomTo(1, true) }
  }
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const element = viewport.current
    if (!element || event.button !== 0 || event.pointerType !== "mouse" || (event.target as Element).closest("button")) return
    drag.current = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop }
    element.setPointerCapture?.(event.pointerId)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const element = viewport.current
    if (!element || !drag.current) return
    element.scrollLeft = drag.current.left - (event.clientX - drag.current.x)
    element.scrollTop = drag.current.top - (event.clientY - drag.current.y)
  }
  const stopDrag = () => { drag.current = undefined }

  const firstX = geometry.nodeX(0)
  const toggle = (next: boolean) => { opened.current = false; setExpanded(next) }
  const body = (
    <>
      <div className="wfc-toolbar">
        <span className="wfc-stats">{plural(draft.triggers.length, ["spouštěč", "spouštěče", "spouštěčů"])} → {plural(draft.nodes.length, ["krok", "kroky", "kroků"])}</span>
        {issues.first && <span className="wfc-problem"><Icon name="warn" size="x" />Definice není platná: {issues.first}</span>}
        <span className="wk-spacer" />
        <div className="wfc-zoom" role="group" aria-label="Přiblížení">
          <button type="button" className="btn sm" aria-label="Oddálit" title="Oddálit (−)" disabled={zoom <= ZOOM_MIN} onClick={() => zoomTo(zoom / ZOOM_STEP)}>−</button>
          <output className="wfc-level" aria-label="Úroveň přiblížení">{Math.round(zoom * 100)} %</output>
          <button type="button" className="btn sm" aria-label="Přiblížit" title="Přiblížit (+)" disabled={zoom >= ZOOM_MAX} onClick={() => zoomTo(zoom * ZOOM_STEP)}>+</button>
          <button type="button" className="btn sm" aria-label="Přizpůsobit oknu" title="Zobrazit celé workflow" onClick={() => zoomTo(fitZoom(), true)}>Přizpůsobit</button>
          <button type="button" className="btn sm" aria-label="Obnovit přiblížení na 100 %" title="Obnovit 100 % (0)" onClick={() => zoomTo(1, true)}>100 %</button>
          {!expanded && <button type="button" className="btn sm" aria-label="Zvětšit canvas na celé okno" title="Otevřít ve velkém okně" onClick={() => toggle(true)}>Zvětšit</button>}
        </div>
      </div>
      <div
        ref={attach} className="wfc-viewport" role="region" aria-label="Canvas workflow" tabIndex={0}
        onKeyDown={onKey} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={stopDrag} onPointerCancel={stopDrag}
      >
        <div className="wfc-stage" style={{ width: geometry.width * zoom, height: geometry.height * zoom, ["--z" as string]: zoom }}>
          <div className="wfc-world" style={{ width: geometry.width, height: geometry.height, transform: `scale(${zoom})` }}>
            <svg className="wfc-edges" width={geometry.width} height={geometry.height} aria-hidden="true">
              {Array.from({ length: Math.max(draft.triggers.length, 1) }, (_, index) => {
                const y = geometry.trigY(index) + G.trigH / 2
                const off = draft.triggers[index]?.enabled === false || !draft.triggers.length
                return <g key={`t${index}`} className="wfc-edge" data-off={off ? "" : undefined}><path d={edge(G.pad + G.trigW, y, firstX, geometry.cy)} /><polygon points={arrow(firstX, geometry.cy)} /></g>
              })}
              {Array.from({ length: Math.max(draft.nodes.length, 1) }, (_, index) => {
                const from = geometry.nodeX(index) + G.nodeW
                const to = index === Math.max(draft.nodes.length, 1) - 1 ? geometry.outX : geometry.nodeX(index + 1)
                return <g key={`n${index}`} className="wfc-edge" data-off={draft.nodes.length ? undefined : ""}><path d={edge(from, geometry.cy, to, geometry.cy)} /><polygon points={arrow(to, geometry.cy)} /></g>
              })}
            </svg>
            {draft.triggers.map((trigger, index) => <TriggerNode key={index} index={index} trigger={trigger} invalid={Boolean(issues.triggers[index])} selected={isSelected("trigger", index)}
              style={{ left: G.pad, top: geometry.trigY(index) }} onSelect={() => setSelected({ kind: "trigger", index })} />)}
            {!draft.triggers.length && <div className="wfc-ghost" style={{ left: G.pad, top: geometry.trigY(0), width: G.trigW, height: G.trigH }}><strong>Žádný spouštěč</strong><small>Workflow nepůjde spustit.</small></div>}
            {draft.nodes.map((node, index) => <StepNode key={index} index={index} node={node} invalid={Boolean(issues.nodes[index])} selected={isSelected("step", index)}
              style={{ left: geometry.nodeX(index), top: geometry.cy - G.nodeH / 2 }} onSelect={() => setSelected({ kind: "step", index })} />)}
            {!draft.nodes.length && <div className="wfc-ghost" style={{ left: firstX, top: geometry.cy - G.nodeH / 2, width: G.nodeW, height: G.nodeH }}><strong>Žádný krok</strong><small>Přidej krok ve formuláři.</small></div>}
            <div className="wfc-out" style={{ left: geometry.outX, top: geometry.cy - G.nodeH / 2, width: G.outW, height: G.nodeH }} role="group" aria-label="Výstup workflow">
              <span className="wfc-kind"><Icon name="check" size="x" />Výstup</span>
              <strong>Výsledek běhu</strong>
              {draft.nodes.length > 0 && <small>po kroku <code>{draft.nodes.at(-1)!.id}</code></small>}
              {lastRun ? <span className="wfc-run" title={`Stav posledního uloženého běhu, revize ${lastRun.revision}`}><Badge tone={lastRun.tone}>{lastRun.label}</Badge><small>poslední běh · {lastRun.at}</small></span> : <small className="wfc-muted">Zatím žádný běh</small>}
            </div>
          </div>
        </div>
      </div>
      <aside className="wfc-detail" aria-label="Detail vybrané položky" aria-live="polite">
        {selectedStep && selected ? <StepDetail index={selected.index} node={selectedStep} errors={issues.nodes[selected.index]} manager={manager} onEdit={() => onEdit(selected)} />
          : selectedTrigger && selected ? <TriggerDetail index={selected.index} trigger={selectedTrigger} errors={issues.triggers[selected.index]} manager={manager} onEdit={() => onEdit(selected)} />
          : <p className="wfc-hint">Vyber spouštěč nebo krok pro detail. Plátno posouváš tažením, rolováním nebo šipkami, přibližuješ tlačítky nebo klávesami <kbd>+</kbd> <kbd>−</kbd> <kbd>0</kbd>.</p>}
      </aside>
    </>
  )
  // The settings window is small, so "Zvětšit" moves the same canvas (same state) into a nested modal dialog.
  return expanded
    ? <>
      <section className="wfc wfc-away"><p className="wfc-hint">Canvas je otevřený ve velkém okně.</p><button type="button" className="btn" onClick={() => toggle(false)}>Zavřít velké okno</button></section>
      <ExpandedCanvas title={draft.name || "Bez názvu"} onClose={() => toggle(false)} onReady={() => zoomTo(fitZoom(), true)}>{body}</ExpandedCanvas>
    </>
    : <section className="wfc" aria-label="Canvas workflow – ovládání a detail">{body}</section>
}

function ExpandedCanvas({ title, onClose, onReady, children }: { title: string; onClose: () => void; onReady: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element || element.open) return
    if (typeof element.showModal === "function") element.showModal()
    else element.setAttribute("open", "")
    // A closed dialog measures zero width. Fit only after it enters the top layer.
    onReady()
  }, [onReady])
  return (
    <dialog ref={dialog} className="wfc-dialog" aria-label="Canvas workflow – velké zobrazení" onClose={onClose}>
      <header className="wfc-dialog-head">
        <h2>{title}</h2>
        <button type="button" className="btn" aria-label="Zavřít velké zobrazení" onClick={() => { if (dialog.current?.close) dialog.current.close(); else onClose() }}><Icon name="x" size="s" />Zavřít</button>
      </header>
      {children}
    </dialog>
  )
}

function StepNode({ index, node, invalid, selected, style, onSelect }: { index: number; node: NodeDraft; invalid: boolean; selected: boolean; style: { left: number; top: number }; onSelect: () => void }) {
  const mappings = parseJson(node.inputText).ok ? mappingsOf(node.inputText) : undefined
  return (
    <button type="button" className="wfc-node" data-kind={node.kind} data-wfc-item="" data-invalid={invalid ? "" : undefined} aria-pressed={selected} aria-label={`Krok ${index + 1}: ${node.id}`}
      style={{ ...style, width: G.nodeW, height: G.nodeH }} onClick={onSelect}>
      <span className="wfc-kind"><b>{index + 1}</b>{kindLabel[node.kind]}{invalid && <span className="wfc-flag"><Icon name="warn" size="x" />Oprav</span>}</span>
      <strong title={node.id}>{node.id}</strong>
      <code title={`${node.pluginId}/${node.export}`}>{node.pluginId}/{node.export}</code>
      <span className="wfc-maps">
        {mappings === undefined ? <em>Neplatný JSON</em> : mappings.length ? <>{mappings.slice(0, 2).map(item => <i key={item} title={item}>{item}</i>)}{mappings.length > 2 && <em>+{mappings.length - 2}</em>}</> : <em>Bez mapování</em>}
      </span>
    </button>
  )
}

function TriggerNode({ index, trigger, invalid, selected, style, onSelect }: { index: number; trigger: TriggerDraft; invalid: boolean; selected: boolean; style: { left: number; top: number }; onSelect: () => void }) {
  return (
    <button type="button" className="wfc-node wfc-trigger" data-kind={trigger.kind} data-wfc-item="" data-invalid={invalid ? "" : undefined} aria-pressed={selected} aria-label={`Spouštěč ${index + 1}: ${trigger.id}`}
      style={{ ...style, width: G.trigW, height: G.trigH }} onClick={onSelect}>
      <span className="wfc-kind"><Icon name={trigger.kind === "manual" ? "play" : trigger.kind === "cron" ? "clock" : "spark"} size="x" />{triggerLabel[trigger.kind]}{invalid && <span className="wfc-flag"><Icon name="warn" size="x" />Oprav</span>}</span>
      <strong title={trigger.id}>{trigger.id}</strong>
      <code title={triggerSummary(trigger)}>{triggerSummary(trigger)}</code>
      <span className="wfc-maps"><Dot tone={trigger.enabled ? "ok" : "off"} /><em>{trigger.enabled ? "Zapnuto" : "Vypnuto"}</em></span>
    </button>
  )
}

function Problems({ errors }: { errors: Record<string, string> | undefined }) {
  const messages = Object.values(errors ?? {})
  return messages.length ? <ul className="wfc-errors">{messages.map(message => <li key={message}>{message}</li>)}</ul> : null
}

function StepDetail({ index, node, errors, manager, onEdit }: { index: number; node: NodeDraft; errors: Record<string, string> | undefined; manager: boolean; onEdit: () => void }) {
  const valid = parseJson(node.inputText).ok
  const mappings = valid ? mappingsOf(node.inputText) : []
  const sources = sourcesOf(mappings)
  return (
    <div className="wfc-card">
      <header><h4>Krok {index + 1}: <span className="mono">{node.id}</span></h4><Badge tone="info">{kindLabel[node.kind]}</Badge></header>
      <dl>
        <dt>Export</dt><dd className="mono">{node.pluginId}/{node.export}</dd>
        <dt>Čte</dt><dd>{mappings.length ? mappings.map(item => <code key={item}>{item}</code>) : <span className="wfc-muted">{valid ? "Žádné mapování, vstup je statický." : "Vstup není platný JSON."}</span>}</dd>
        {sources.length > 0 && <><dt>Navazuje na</dt><dd>{sources.map(item => <code key={item}>{item}</code>)}</dd></>}
        {node.config.length > 0 && <><dt>Konfigurace</dt><dd>{node.config.map((row, at) => <code key={at}>{row.alias || "?"} → {row.ref || "?"}</code>)}</dd></>}
      </dl>
      <pre className="mono" aria-label={`Vstup kroku ${index + 1}`}>{preview(node.inputText)}</pre>
      <Problems errors={errors} />
      <button type="button" className="btn" onClick={onEdit}>{manager ? "Upravit krok" : "Zobrazit krok"}</button>
    </div>
  )
}

function TriggerDetail({ index, trigger, errors, manager, onEdit }: { index: number; trigger: TriggerDraft; errors: Record<string, string> | undefined; manager: boolean; onEdit: () => void }) {
  return (
    <div className="wfc-card">
      <header><h4>Spouštěč {index + 1}: <span className="mono">{trigger.id}</span></h4><Badge tone={trigger.enabled ? "ok" : "off"}>{trigger.enabled ? "Zapnuto" : "Vypnuto"}</Badge></header>
      <dl>
        <dt>Typ</dt><dd>{triggerLabel[trigger.kind]}</dd>
        <dt>Podmínka</dt><dd>{triggerSummary(trigger)}</dd>
        {trigger.kind === "webhook" && <><dt>Handler</dt><dd className="mono">{trigger.handler ? `${trigger.handler.pluginId}/${trigger.handler.export}` : "vestavěný generic JSON"}</dd>
          {trigger.auth !== "none" && <><dt>Secret</dt><dd className="mono">{trigger.secretRef || <span className="wfc-muted">nezadáno</span>}</dd></>}</>}
        {trigger.kind !== "webhook" && trigger.inputText.trim() !== "{}" && <><dt>Vstup</dt><dd><pre className="mono">{preview(trigger.inputText)}</pre></dd></>}
      </dl>
      <Problems errors={errors} />
      <button type="button" className="btn" onClick={onEdit}>{manager ? "Upravit spouštěč" : "Zobrazit spouštěč"}</button>
    </div>
  )
}
