import { useSyncExternalStore } from "react"

/**
 * Minimized chats float over the app as windows laid out on a coarse grid of cells, like tiles:
 * they move and resize a whole cell at a time, and a window dropped on another swaps places with it.
 */
export const COLS = 12
export const ROWS = 8
export const GAP = 8
const KEY = "ai-hub.chatWindows.v2"
const STATUS_BAR = 28
const DEFAULT = { cols: 3, rows: 6 }
export const MIN = { cols: 1, rows: 1 }

/** A window's place, in cells. */
export interface Cells {
  readonly col: number
  readonly row: number
  readonly cols: number
  readonly rows: number
}

export interface Rect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export interface ChatWindow {
  readonly id: string
  readonly cells: Cells
}

/** Front-most last. */
let windows: ReadonlyArray<ChatWindow> = load()
const listeners = new Set<() => void>()

function load(): ReadonlyArray<ChatWindow> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]")
    return Array.isArray(saved) ? saved.filter((w): w is ChatWindow => typeof w?.id === "string" && typeof w?.cells?.col === "number").map((w) => ({ id: w.id, cells: clamp(w.cells) })) : []
  } catch {
    return []
  }
}

function set(next: ReadonlyArray<ChatWindow>) {
  windows = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Remembering windows across restarts is a convenience only.
  }
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useChatWindows = () => useSyncExternalStore(subscribe, () => windows)

/** The space the grid covers: the window above the status bar. */
export const area = () => ({ w: window.innerWidth, h: window.innerHeight - STATUS_BAR })

/** One cell's size for the current window. */
export function cell() {
  const { w, h } = area()
  return { w: (w - GAP * (COLS + 1)) / COLS, h: (h - GAP * (ROWS + 1)) / ROWS }
}

export function rectOf(cells: Cells): Rect {
  const size = cell()
  // Whole pixels keep the windows crisp.
  return {
    x: Math.round(GAP + cells.col * (size.w + GAP)),
    y: Math.round(GAP + cells.row * (size.h + GAP)),
    w: Math.round(cells.cols * size.w + (cells.cols - 1) * GAP),
    h: Math.round(cells.rows * size.h + (cells.rows - 1) * GAP)
  }
}

/** Whole cells that fit the grid. */
export function clamp(cells: Cells): Cells {
  const cols = Math.min(COLS, Math.max(MIN.cols, Math.round(cells.cols)))
  const rows = Math.min(ROWS, Math.max(MIN.rows, Math.round(cells.rows)))
  return {
    col: Math.min(COLS - cols, Math.max(0, Math.round(cells.col))),
    row: Math.min(ROWS - rows, Math.max(0, Math.round(cells.row))),
    cols,
    rows
  }
}

export const overlaps = (a: Cells, b: Cells) =>
  a.col < b.col + b.cols && b.col < a.col + a.cols && a.row < b.row + b.rows && b.row < a.row + a.rows

/** Whether two tiles touch along an edge (not just at a corner). */
const touches = (a: Cells, b: Cells) => {
  const across = a.row < b.row + b.rows && b.row < a.row + a.rows
  const along = a.col < b.col + b.cols && b.col < a.col + a.cols
  return (across && (a.col + a.cols === b.col || b.col + b.cols === a.col)) || (along && (a.row + a.rows === b.row || b.row + b.rows === a.row))
}

/**
 * Where a new window goes: right next to the windows already open, the same size as the latest one,
 * lined up with it, without covering anything. With no room it tries smaller sizes, and only when even
 * the smallest useful tile does not fit does it go on top, offset from the latest window.
 */
export function place(taken: ReadonlyArray<Cells>, model?: Cells): Cells {
  const latest = taken.at(-1)
  // The first window opens exactly like the one you arranged last.
  if (!latest) return model ? clamp(model) : { col: COLS - DEFAULT.cols, row: ROWS - DEFAULT.rows, ...DEFAULT }
  // Every new window looks like that one: the same size, never a smaller one squeezed into a gap.
  const shape = model ?? latest
  const size = { cols: shape.cols, rows: shape.rows }
  let best: { spot: Cells; score: number } | undefined
  for (let row = 0; row + size.rows <= ROWS; row++) {
    for (let col = 0; col + size.cols <= COLS; col++) {
      const spot = { col, row, ...size }
      if (taken.some((other) => overlaps(spot, other))) continue
      const neighbours = taken.filter((other) => touches(spot, other)).length
      const nextToLatest = touches(spot, latest)
      // Lined up with the latest window: same bottom edge for a row of chats, same left edge for a column.
      const aligned = (spot.row + spot.rows === latest.row + latest.rows ? 1 : 0) + (spot.col === latest.col ? 0.5 : 0)
      const distance = Math.abs(spot.col + spot.cols / 2 - (latest.col + latest.cols / 2)) + Math.abs(spot.row + spot.rows / 2 - (latest.row + latest.rows / 2))
      // Chats grow from the bottom right, so lower and further right wins a tie.
      const score = (nextToLatest ? 100 : 0) + neighbours * 20 + aligned * 30 - distance * 2 + (spot.row + spot.rows) * 0.2 + (spot.col + spot.cols) * 0.1
      if (!best || score > best.score) best = { spot, score }
    }
  }
  if (best) return best.spot
  // No room left: on top of the latest window, a cell up and left so both stay visible.
  return clamp({ col: latest.col - 1, row: latest.row - 1, cols: shape.cols, rows: shape.rows })
}

/** The size and place you last gave a window (by dragging, resizing or the keyboard); new windows copy it. */
const MODEL_KEY = "ai-hub.chatWindows.model"
let model: Cells | undefined = (() => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(MODEL_KEY) ?? "null")
    return saved && typeof (saved as Cells).col === "number" ? clamp(saved as Cells) : undefined
  } catch {
    return undefined
  }
})()
function remember(cells: Cells) {
  model = cells
  try {
    localStorage.setItem(MODEL_KEY, JSON.stringify(cells))
  } catch {
    // A convenience only.
  }
}

/** Forgets the remembered window shape, so the next window opens in the default place. */
export function forgetChatWindowModel() {
  model = undefined
  try {
    localStorage.removeItem(MODEL_KEY)
  } catch {
    // Nothing to forget.
  }
}

/** Opens a chat as a window, or brings it to the front. */
export function openChatWindow(id: string) {
  if (windows.some((w) => w.id === id)) return raiseChatWindow(id)
  set([...windows, { id, cells: place(windows.map((w) => w.cells), model) }])
}

export const closeChatWindow = (id: string) => {
  const closing = windows.find((w) => w.id === id)
  if (!closing) return
  // A window you close or take full size still sets how the next one looks.
  if (!model) remember(closing.cells)
  set(windows.filter((w) => w.id !== id))
}

/** Puts a window on new cells. When moved (not resized), a window it lands on takes its old place. */
export function moveChatWindow(id: string, to: Cells, swap = true) {
  const moving = windows.find((w) => w.id === id)
  if (!moving) return
  const cells = clamp(to)
  remember(cells)
  const hit = swap ? windows.find((w) => w.id !== id && overlaps(w.cells, cells)) : undefined
  set(windows.map((w) => {
    if (w.id === id) return { id, cells }
    if (w.id === hit?.id) return { id: w.id, cells: clamp({ ...w.cells, col: moving.cells.col, row: moving.cells.row }) }
    return w
  }))
}

export function raiseChatWindow(id: string) {
  const open = windows.find((w) => w.id === id)
  if (open && windows.at(-1)?.id !== id) set([...windows.filter((w) => w.id !== id), open])
}

export type Direction = "left" | "right" | "up" | "down"

/** The window next to `from` in a direction: the nearest one whose middle lies that way, favouring those in line. */
export function neighbour(from: Cells, direction: Direction, others: ReadonlyArray<ChatWindow>): ChatWindow | undefined {
  const middle = (c: Cells) => ({ x: c.col + c.cols / 2, y: c.row + c.rows / 2 })
  const start = middle(from)
  let best: { window: ChatWindow; score: number } | undefined
  for (const other of others) {
    const end = middle(other.cells)
    const along = direction === "left" ? start.x - end.x : direction === "right" ? end.x - start.x : direction === "up" ? start.y - end.y : end.y - start.y
    if (along <= 0) continue
    const across = direction === "left" || direction === "right" ? Math.abs(end.y - start.y) : Math.abs(end.x - start.x)
    const score = along + across * 2
    if (!best || score < best.score) best = { window: other, score }
  }
  return best?.window
}

/**
 * Keyboard resizing by one cell: right makes it wider, left narrower, up taller, down shorter.
 * A window against the screen edge grows and shrinks from its other side, so it stays where it is anchored.
 */
export function resizeChatWindow(id: string, direction: Direction) {
  const open = windows.find((w) => w.id === id)
  if (!open) return
  const { col, row, cols, rows } = open.cells
  const atRight = col + cols === COLS
  const atBottom = row + rows === ROWS
  const next =
    direction === "right" ? (atRight ? { col: col - 1, cols: cols + 1 } : { cols: cols + 1 })
    : direction === "left" ? (cols <= MIN.cols ? {} : atRight ? { col: col + 1, cols: cols - 1 } : { cols: cols - 1 })
    : direction === "up" ? (row > 0 ? { row: row - 1, rows: rows + 1 } : { rows: rows + 1 })
    : rows <= MIN.rows ? {} : atBottom ? { row: row + 1, rows: rows - 1 } : { rows: rows - 1 }
  moveChatWindow(id, clamp({ ...open.cells, ...next }), false)
}

/**
 * Keyboard moving by one cell. A window in the way swaps places with it instead of being half covered,
 * so side by side chats trade places in one step.
 */
export function stepChatWindow(id: string, direction: Direction) {
  const open = windows.find((w) => w.id === id)
  if (!open) return
  const { col, row } = open.cells
  const to = clamp({ ...open.cells, col: col + (direction === "left" ? -1 : direction === "right" ? 1 : 0), row: row + (direction === "up" ? -1 : direction === "down" ? 1 : 0) })
  const hit = windows.find((w) => w.id !== id && overlaps(w.cells, to))
  if (!hit) return moveChatWindow(id, to, false)
  // Trade places along the direction: the moved window takes the other's edge, the other fills the space left behind.
  const horizontal = direction === "left" || direction === "right"
  const mine = horizontal
    ? { ...open.cells, col: direction === "left" ? hit.cells.col : hit.cells.col + hit.cells.cols - open.cells.cols }
    : { ...open.cells, row: direction === "up" ? hit.cells.row : hit.cells.row + hit.cells.rows - open.cells.rows }
  const theirs = horizontal
    ? { ...hit.cells, col: direction === "left" ? mine.col + open.cells.cols : open.cells.col }
    : { ...hit.cells, row: direction === "up" ? mine.row + open.cells.rows : open.cells.row }
  remember(clamp(mine))
  set(windows.map((w) => (w.id === id ? { id, cells: clamp(mine) } : w.id === hit.id ? { id: w.id, cells: clamp(theirs) } : w)))
}
