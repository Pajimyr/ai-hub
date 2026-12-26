import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type WheelEvent as ReactWheelEvent } from "react"
import { CORE_PLUGIN_ID, type WorkflowDefinition, type WorkflowState } from "../../shared/workflows.ts"
import { Icon, type IconName } from "../Icon.tsx"
import { pointAnchor, Popover } from "../Popover.tsx"
import { workspaceRequest } from "../workspace-api.ts"
import { Dot, useWorkspaceControls, type Tone } from "./shared.tsx"
import { WorkspaceAutomation, type AutomationAutoOpen } from "./Automation.tsx"
import { WorkspaceHistory } from "./Sections.tsx"
import { WorkspaceWorkflows, type WorkflowsAutoOpen } from "./Workflows.tsx"
import { WorkflowOverview } from "./WorkflowCanvas.tsx"
import { WorkspaceSurface } from "../WorkspaceSettings.tsx"
import "../automation-canvas.css"

type NodeKind = "workflow" | "plugin" | "pipeline"
type CanvasNode = { id: string; title: string; subtitle: string; tone: Tone; source?: string } & (
  | { kind: "workflow"; definition: WorkflowDefinition }
  | { kind: "plugin" | "pipeline" }
)
type OverlayState =
  | { kind: "workflow"; auto?: WorkflowsAutoOpen }
  | { kind: "pipeline"; auto?: AutomationAutoOpen }
  | { kind: "history" }
type Menu =
  | { kind: "canvas"; anchor: ReturnType<typeof pointAnchor> }
  | { kind: "node"; anchor: ReturnType<typeof pointAnchor>; node: CanvasNode }

function Overlay({ onCancel, children }: { onCancel: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => { panel.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A nested native dialog (the workflow editor's full-screen canvas) handles its own Escape first.
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) onCancel()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [onCancel])
  return (
    <div className="ac-overlay-scrim">
      <div ref={panel} className="ac-overlay" role="dialog" aria-modal="true" aria-label="Detail automatizace" tabIndex={-1}>
        {children}
      </div>
    </div>
  )
}

const emptyState: WorkflowState = { plugins: [], workflows: [], runs: [] }
const icons: Record<NodeKind, IconName> = { workflow: "workflow", plugin: "tool", pipeline: "server" }
const kindLabel: Record<NodeKind, string> = { workflow: "Workflow", plugin: "Plugin", pipeline: "Pipeline" }

function usePositions(storageKey: string) {
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>(() => {
    try { return JSON.parse(localStorage.getItem(storageKey) ?? "{}") } catch { return {} }
  })
  const place = (key: string, point: { x: number; y: number }) => setPositions(previous => {
    const next = { ...previous, [key]: point }
    try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* ignore quota/availability errors */ }
    return next
  })
  return [positions, place] as const
}

const onNode = (event: { target: EventTarget | null }) => (event.target as Element | null)?.closest(".ac-item")
// Matches the 76px blocks and 12px trigger gaps, with room for the workflow heading.
const laneHeight = (node: CanvasNode) => node.kind === "workflow" ? 64 + 88 * Math.max(1, node.definition.triggers.length) : 100

export function AutomationCanvas({ dirty }: { dirty: boolean }) {
  const { workspace, view: ui, manager, confirm, action, onDirtyChange } = useWorkspaceControls()
  const pipelinesEnabled = manager && workspace.kind === "server"
  const path = `/api/workspaces/workflows?workspace=${encodeURIComponent(workspace.id)}`
  const [state, setState] = useState<WorkflowState>(emptyState)
  const [positions, place] = usePositions(`ac-graph-positions:${workspace.id}`)
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1 })
  const [menu, setMenu] = useState<Menu>()
  const [overlay, setOverlay] = useState<OverlayState>()
  const viewport = useRef<HTMLDivElement>(null)
  const pan = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | undefined>(undefined)
  const drag = useRef<{ pointerId: number; key: string; startX: number; startY: number; originX: number; originY: number } | undefined>(undefined)
  const dragged = useRef(false)
  const overlaySeq = useRef(0)

  const refresh = () => void workspaceRequest<WorkflowState>(path).then(setState)
  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, 4000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])

  const nodes: CanvasNode[] = useMemo(() => {
    const lastRun = (id: string) => state.runs.toSorted((a, b) => b.createdAt - a.createdAt).find(item => item.definition.id === id)
    const list: CanvasNode[] = [
      ...state.workflows.map((definition): CanvasNode => ({
        kind: "workflow", id: definition.id, title: definition.name, definition,
        subtitle: definition.enabled ? "Zapnuto" : "Vypnuto",
        tone: lastRun(definition.id)?.status === "failed" ? "bad" : definition.enabled ? "ok" : "off"
      })),
      // The built-in "core" plugin always exists and isn't a real install; it has no canvas card.
      ...state.plugins.filter(plugin => plugin.id !== CORE_PLUGIN_ID).map((plugin): CanvasNode => ({
        kind: "plugin", id: plugin.id, title: plugin.manifest.name, subtitle: plugin.source, tone: "ok", source: plugin.source
      }))
    ]
    if (pipelinesEnabled) list.push(...workspace.pipelines.map((pipeline): CanvasNode => ({
      kind: "pipeline", id: pipeline.id, title: pipeline.name,
      subtitle: `${pipeline.enabled ? "zapnuto" : "vypnuto"} · ${pipeline.steps.length} krok${pipeline.steps.length === 1 ? "" : "ů"}`,
      tone: pipeline.enabled ? "ok" : "off"
    })))
    return list
  }, [state, workspace.pipelines, pipelinesEnabled])
  let nextY = 100
  const items = nodes.map(node => {
    const key = `${node.kind}:${node.id}`
    const point = positions[key] ?? { x: 32, y: nextY }
    nextY += laneHeight(node)
    return { node, key, point }
  })

  /** A fresh key per request forces the overlay (and its one-shot autoOpen effect) to remount for a new target. */
  const requestOverlay = (next: OverlayState | undefined) => {
    setMenu(undefined)
    const apply = () => {
      overlaySeq.current += 1
      setOverlay(next)
      if (!next) refresh()
    }
    if (dirty) confirm("Zahodit změny?", "Rozpracované změny nejsou uložené.", "Zahodit změny", async () => apply())
    else apply()
  }
  const deleteWorkflow = (id: string) => confirm("Smazat workflow?", "Historie zůstane dostupná. Nové události toto workflow nespustí.", "Smazat workflow",
    async () => { await workspaceRequest(path, { op: "workflow-delete", id }); refresh() })
  const removePlugin = (id: string) => confirm("Odebrat plugin?", "Nové běhy používající tento plugin se nespustí. Historické běhy si zachovají připnutou revizi.", "Odebrat plugin",
    async () => { await workspaceRequest(path, { op: "plugin-remove", id }); refresh() })
  const deletePipeline = (id: string) => confirm("Smazat pipeline?", "Historie zůstane dostupná.", "Smazat pipeline",
    async () => { await action("delete-pipeline", { name: id }) })

  const toWorld = (clientX: number, clientY: number) => {
    const box = viewport.current?.getBoundingClientRect()
    return { x: ((clientX - (box?.left ?? 0)) - view.x) / view.zoom, y: ((clientY - (box?.top ?? 0)) - view.y) / view.zoom }
  }

  const onBackgroundContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (onNode(event) || !manager) return
    setMenu({ kind: "canvas", anchor: pointAnchor(event) })
  }
  const onNodeContextMenu = (event: ReactMouseEvent, node: CanvasNode) => {
    event.preventDefault()
    event.stopPropagation()
    setMenu({ kind: "node", anchor: pointAnchor(event), node })
  }

  const onBackgroundPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (onNode(event) || event.button !== 0) return
    pan.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, originX: view.x, originY: view.y }
    viewport.current?.setPointerCapture(event.pointerId)
  }
  const onBackgroundPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    // Snapshot now: setView's updater can run after a same-tick pointerup already clears the ref.
    const panning = pan.current
    if (panning && panning.pointerId === event.pointerId)
      setView(previous => ({ ...previous, x: panning.originX + (event.clientX - panning.startX), y: panning.originY + (event.clientY - panning.startY) }))
    else if (drag.current && drag.current.pointerId === event.pointerId) {
      if (!dragged.current && Math.hypot(event.clientX - drag.current.startX, event.clientY - drag.current.startY) <= 3) return
      dragged.current = true
      place(drag.current.key, { x: drag.current.originX + (event.clientX - drag.current.startX) / view.zoom, y: drag.current.originY + (event.clientY - drag.current.startY) / view.zoom })
    }
  }
  const onBackgroundPointerUp = () => {
    pan.current = undefined
    drag.current = undefined
  }
  const onNodePointerDown = (event: ReactPointerEvent<HTMLDivElement>, key: string, point: { x: number; y: number }) => {
    if (event.button !== 0) return
    event.stopPropagation()
    drag.current = { pointerId: event.pointerId, key, startX: event.clientX, startY: event.clientY, originX: point.x, originY: point.y }
    const target = (event.target as Element).closest("button") ?? event.currentTarget
    target.setPointerCapture(event.pointerId)
  }
  const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault()
    const point = toWorld(event.clientX, event.clientY)
    const zoom = Math.min(1.75, Math.max(0.4, Math.round((view.zoom * (event.deltaY > 0 ? 0.9 : 1.1)) * 100) / 100))
    setView({ zoom, x: event.clientX - (viewport.current?.getBoundingClientRect().left ?? 0) - point.x * zoom, y: event.clientY - (viewport.current?.getBoundingClientRect().top ?? 0) - point.y * zoom })
  }

  const openNode = (node: CanvasNode) => {
    if (node.kind === "workflow") requestOverlay({ kind: "workflow", auto: { kind: "workflow", id: node.id } })
    else if (node.kind === "plugin") requestOverlay({ kind: "workflow", auto: { kind: "plugins" } })
    else requestOverlay({ kind: "pipeline", auto: { kind: "pipeline", id: node.id } })
  }

  const fit = () => {
    const frame = viewport.current
    const cards = [...frame?.querySelectorAll<HTMLElement>(".ac-item") ?? []]
    if (!frame || !cards.length) { setView({ x: 0, y: 0, zoom: 1 }); return }
    const left = Math.min(...cards.map(card => card.offsetLeft))
    const top = Math.min(...cards.map(card => card.offsetTop))
    const width = Math.max(...cards.map(card => card.offsetLeft + card.offsetWidth)) - left
    const height = Math.max(...cards.map(card => card.offsetTop + card.offsetHeight)) - top
    const zoom = Math.max(0.4, Math.min(1, (frame.clientWidth - 48) / width, (frame.clientHeight - 164) / height))
    setView({ zoom, x: 24 - left * zoom, y: 100 - top * zoom })
  }

  const waiting = [...ui.runs, ...ui.pipelines].filter(item => item.workspaceId === workspace.id && item.status === "approval").length

  return (
    <div className="ac">
      <div
        ref={viewport}
        className="ac-viewport"
        onContextMenu={onBackgroundContextMenu}
        onPointerDown={onBackgroundPointerDown}
        onPointerMove={onBackgroundPointerMove}
        onPointerUp={onBackgroundPointerUp}
        onLostPointerCapture={onBackgroundPointerUp}
        onWheel={onWheel}
      >
        <div className="ac-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          {items.map(({ node, key, point }) => (
              <div
                key={key}
                className="ac-item"
                data-kind={node.kind}
                style={{ left: point.x, top: point.y }}
                onPointerDownCapture={event => { if (event.isPrimary && event.button === 0) dragged.current = false }}
                onPointerDown={event => onNodePointerDown(event, key, point)}
                onContextMenu={event => onNodeContextMenu(event, node)}
                onClickCapture={event => {
                  if (event.detail && dragged.current) event.stopPropagation()
                  dragged.current = false
                }}
              >
                {node.kind === "workflow" ? (
                  <section aria-label={node.title}>
                    <button type="button" className="ac-workflow-title" onClick={() => openNode(node)} title={node.title}>
                      <Dot tone={node.tone} /><strong>{node.title}</strong><small>{node.subtitle}</small>
                    </button>
                    <WorkflowOverview definition={node.definition} onOpen={target => {
                      if (!target) return
                      const block = (target.kind === "step" ? node.definition.nodes : node.definition.triggers)[target.index]
                      if (block) requestOverlay({ kind: "workflow", auto: { kind: "workflow", id: node.id, focus: { kind: target.kind, id: block.id } } })
                    }} onReorder={manager ? (from, to) => {
                      const sourceId = node.definition.nodes[from]!.id
                      const targetId = node.definition.nodes[to]!.id
                      requestOverlay({ kind: "workflow", auto: {
                        kind: "workflow", id: node.id, focus: { kind: "step", id: sourceId }, drop: { sourceId, targetId, after: from < to }
                      } })
                    } : undefined} onAddStep={manager && node.definition.nodes.length < 50 ? () =>
                      requestOverlay({ kind: "workflow", auto: { kind: "workflow", id: node.id, focus: "add-step" } }) : undefined} />
                  </section>
                ) : (
                  <button type="button" className="ac-node" onClick={() => openNode(node)}>
                    <span className="ac-tile"><Icon name={icons[node.kind]} /></span>
                    <span className="ac-copy">
                      <strong><Dot tone={node.tone} />{node.title}</strong>
                      <small>{kindLabel[node.kind]} · {node.subtitle}</small>
                    </span>
                  </button>
                )}
              </div>
          ))}
        </div>
      </div>

      <div className="ac-zoom">
        <button type="button" className="btn" aria-label="Oddálit" onClick={() => setView(previous => ({ ...previous, zoom: Math.max(0.4, Math.round((previous.zoom - 0.1) * 100) / 100) }))}><Icon name="minus" size="s" /></button>
        <button type="button" className="btn" aria-label="Přiblížit" onClick={() => setView(previous => ({ ...previous, zoom: Math.min(1.75, Math.round((previous.zoom + 0.1) * 100) / 100) }))}><Icon name="plus" size="s" /></button>
        <button type="button" className="btn" aria-label="Přizpůsobit" onClick={fit}><Icon name="fit" size="s" /></button>
      </div>

      <div className="ac-toolbar">
        <button type="button" className="btn" onClick={() => requestOverlay({ kind: "workflow" })}><Icon name="workflow" size="s" />Workflows</button>
        {pipelinesEnabled && <button type="button" className="btn" onClick={() => requestOverlay({ kind: "pipeline" })}><Icon name="server" size="s" />Pipelines</button>}
        <button type="button" className="btn" onClick={() => requestOverlay({ kind: "history" })}>
          <Icon name="clock" size="s" />Běhy
          {waiting > 0 && <span className="ws-tab-badge">{waiting} čeká</span>}
        </button>
      </div>

      {!nodes.length && <p className="ac-empty">Zatím žádná automatizace. Klikni pravým tlačítkem na plochu.</p>}

      {menu?.kind === "canvas" && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(undefined)} label="Nová automatizace">
          <button type="button" className="mi" role="menuitem" onClick={() => requestOverlay({ kind: "workflow", auto: { kind: "new", canvas: true } })}><Icon name="workflow" size="s" />Nové workflow</button>
          <button type="button" className="mi" role="menuitem" onClick={() => requestOverlay({ kind: "workflow", auto: { kind: "plugins" } })}><Icon name="tool" size="s" />Instalovat plugin</button>
          {pipelinesEnabled && <button type="button" className="mi" role="menuitem" onClick={() => requestOverlay({ kind: "pipeline", auto: { kind: "new" } })}><Icon name="server" size="s" />Nová pipeline</button>}
        </Popover>
      )}
      {menu?.kind === "node" && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(undefined)} label={menu.node.title}>
          <button type="button" className="mi" role="menuitem" onClick={() => { setMenu(undefined); openNode(menu.node) }}><Icon name="edit" size="s" />Otevřít</button>
          {manager && menu.node.kind === "workflow" && <button type="button" className="mi risk" role="menuitem" onClick={() => { setMenu(undefined); deleteWorkflow(menu.node.id) }}><Icon name="trash" size="s" />Smazat</button>}
          {manager && menu.node.kind === "plugin" && <button type="button" className="mi" role="menuitem" onClick={() => requestOverlay({ kind: "workflow", auto: { kind: "plugins", source: menu.node.source } })}><Icon name="refresh" size="s" />Aktualizovat</button>}
          {manager && menu.node.kind === "plugin" && <button type="button" className="mi risk" role="menuitem" onClick={() => { setMenu(undefined); removePlugin(menu.node.id) }}><Icon name="trash" size="s" />Odebrat</button>}
          {manager && menu.node.kind === "pipeline" && <button type="button" className="mi risk" role="menuitem" onClick={() => { setMenu(undefined); deletePipeline(menu.node.id) }}><Icon name="trash" size="s" />Smazat</button>}
        </Popover>
      )}

      {overlay && (
        <Overlay key={overlaySeq.current} onCancel={() => requestOverlay(undefined)}>
          <button type="button" className="btn ac-overlay-close" aria-label="Zavřít" onClick={() => requestOverlay(undefined)}><Icon name="x" size="s" /></button>
          {/* Its own surface so save/install feedback renders inside the overlay, not behind its fixed scrim. */}
          <WorkspaceSurface onClose={() => requestOverlay(undefined)} onDirtyChange={onDirtyChange}>
            {overlay.kind === "workflow" && <WorkspaceWorkflows autoOpen={overlay.auto} />}
            {overlay.kind === "pipeline" && <WorkspaceAutomation autoOpen={overlay.auto} />}
            {overlay.kind === "history" && <WorkspaceHistory />}
          </WorkspaceSurface>
        </Overlay>
      )}
    </div>
  )
}
