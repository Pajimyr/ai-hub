import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react"
import { area, cell, clamp, COLS, GAP, MIN, moveChatWindow, raiseChatWindow, rectOf, ROWS, type Cells, type Rect } from "./chatWindows.ts"
import { Icon } from "./Icon.tsx"
import { useVim } from "./useVim.tsx"
import { useWorkbench } from "./workbench/Workbench.tsx"

type Edge = "move" | "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se"
const EDGES = ["n", "s", "e", "w", "nw", "ne", "sw", "se"] as const

export interface ChatBody {
  readonly input: RefObject<HTMLTextAreaElement | null>
  readonly box: RefObject<HTMLDivElement | null>
  readonly composerHeight: number
}

interface Props {
  readonly id: string
  readonly title: string
  readonly running: boolean
  readonly cells: Cells
  readonly front: boolean
  readonly z: number
  readonly onMaximize: () => void
  readonly onClose: () => void
  /** `:code` — full size with the code editor beside it. */
  readonly onCode: () => void
  readonly children: (body: ChatBody) => ReactNode
}

/** Moving shifts the window a whole cell at a time. */
function moved(start: Cells, dx: number, dy: number): Cells {
  const size = cell()
  return clamp({ ...start, col: start.col + Math.round(dx / (size.w + GAP)), row: start.row + Math.round(dy / (size.h + GAP)) })
}

/** Resizing follows the pointer freely from the grabbed edge, never smaller than the minimum or off screen. */
function resized(start: Rect, edge: Edge, dx: number, dy: number): Rect {
  const size = cell()
  const { w: width, h: height } = area()
  const min = { w: MIN.cols * size.w + (MIN.cols - 1) * GAP, h: MIN.rows * size.h + (MIN.rows - 1) * GAP }
  let { x, y, w, h } = start
  if (edge.includes("e")) w = Math.min(width - GAP - x, Math.max(min.w, w + dx))
  if (edge.includes("s")) h = Math.min(height - GAP - y, Math.max(min.h, h + dy))
  if (edge.includes("w")) { const right = x + w; x = Math.min(right - min.w, Math.max(GAP, x + dx)); w = right - x }
  if (edge.includes("n")) { const bottom = y + h; y = Math.min(bottom - min.h, Math.max(GAP, y + dy)); h = bottom - y }
  return { x, y, w, h }
}

/** The grid line nearest to a position. */
const line = (value: number, step: number) => Math.round((value - GAP) / step)

/** The cells nearest to a free rectangle: each edge goes to the closest grid line. */
function snapped(rect: Rect, edge: Edge): Cells {
  const size = cell()
  let col = line(rect.x, size.w + GAP)
  let row = line(rect.y, size.h + GAP)
  let right = line(rect.x + rect.w + GAP, size.w + GAP)
  let bottom = line(rect.y + rect.h + GAP, size.h + GAP)
  // Keep the minimum by moving the edge being dragged, never the other one.
  if (right - col < MIN.cols) { if (edge.includes("w")) col = right - MIN.cols; else right = col + MIN.cols }
  if (bottom - row < MIN.rows) { if (edge.includes("n")) row = bottom - MIN.rows; else bottom = row + MIN.rows }
  col = Math.max(0, col); row = Math.max(0, row)
  return clamp({ col, row, cols: Math.min(COLS, right) - col, rows: Math.min(ROWS, bottom) - row })
}

/** A minimized chat: a tile on the grid you can drag and resize, a whole cell at a time. */
export function ChatWindow({ id, title, running, cells, front, z, onMaximize, onClose, onCode, children }: Props) {
  const section = useRef<HTMLElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const [composerHeight, setComposerHeight] = useState(120)
  const [drag, setDrag] = useState<{ edge: Edge; start: Cells; x: number; y: number; now: Cells; rect?: Rect }>()
  const [, setViewport] = useState(0)

  // Opening a file from this chat takes it full size, with the editor beside it.
  const focusAt = useWorkbench(id).focusAt
  const [seenFocus] = useState(focusAt)
  useEffect(() => {
    if (focusAt !== seenFocus) onMaximize()
  }, [focusAt, seenFocus, onMaximize])

  useEffect(() => {
    const node = box.current
    if (!node) return
    const observer = new ResizeObserver(() => setComposerHeight(node.offsetHeight))
    observer.observe(node)
    return () => observer.disconnect()
  })

  // A smaller app window pulls the chat back on screen.
  useEffect(() => {
    const onResize = () => setViewport((n) => n + 1)
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  const begin = (edge: Edge) => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (edge === "move" && (event.target as HTMLElement).closest("button"))) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const start = clamp(cells)
    setDrag({ edge, start, x: event.clientX, y: event.clientY, now: start })
  }
  const follow = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (drag.edge === "move") { setDrag({ ...drag, now: moved(drag.start, dx, dy) }); return }
    const rect = resized(rectOf(drag.start), drag.edge, dx, dy)
    setDrag({ ...drag, rect, now: snapped(rect, drag.edge) })
  }
  const end = () => {
    if (!drag) return
    moveChatWindow(id, drag.now, drag.edge === "move")
    setDrag(undefined)
  }
  const handlers = (edge: Edge) => ({ onPointerDown: begin(edge), onPointerMove: follow, onPointerUp: end, onPointerCancel: end })

  const vim = useVim({
    root: section,
    input,
    commands: { q: onClose, "q!": onClose, quit: onClose, close: onClose, code: onCode, max: onMaximize, full: onMaximize },
    toggle: onMaximize,
    toggleLabel: "zvětšit"
  })

  const now = drag ? drag.now : clamp(cells)
  // Resizing shows the free size under the pointer; letting go snaps it onto the grid, which itself stays invisible.
  const shown = drag?.rect ?? rectOf(now)
  return (
    <>
      <section
        className={`chat-window${front ? " front" : ""}${drag ? " dragging" : ""}${drag?.rect ? " resizing" : ""}`}
        aria-label={`Chat ${title}`}
        data-thread={id}
        style={{ transform: `translate(${shown.x}px, ${shown.y}px)`, width: shown.w, height: shown.h, zIndex: z }}
        ref={section}
        tabIndex={-1}
        data-mode={vim.mode}
        onPointerDownCapture={() => raiseChatWindow(id)}
        onFocusCapture={(event) => { raiseChatWindow(id); vim.onFocusCapture(event) }}
        onKeyDown={vim.onKeyDown}
      >
        <div className="chat-window-frame">
        <header className="chat-window-head" {...handlers("move")} onDoubleClick={(event) => { if (!(event.target as HTMLElement).closest("button")) onMaximize() }}>
          <span className={`chat-window-dot${running ? " running" : ""}`} aria-hidden="true" />
          <span className="chat-window-title" title={title}>{title}</span>
          <button type="button" className="icon-btn" aria-label="Zvětšit chat" title="Zvětšit" onClick={onMaximize}><Icon name="expand" size="s" /></button>
          <button type="button" className="icon-btn" aria-label="Zavřít okno chatu" title="Zavřít" onClick={onClose}><Icon name="x" size="s" /></button>
        </header>
        <div className="chat-window-body">{children({ input, box, composerHeight })}</div>
        {vim.modeLine}
        </div>
        {EDGES.map((edge) => <span key={edge} className={`chat-window-grip ${edge}`} aria-hidden="true" {...handlers(edge)} />)}
      </section>
    </>
  )
}

