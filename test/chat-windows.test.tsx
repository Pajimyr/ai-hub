// @vitest-environment jsdom
import { act, useEffect } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ChatWindow } from "../src/web/ChatWindow.tsx"
import { clamp, closeChatWindow, forgetChatWindowModel, neighbour, openChatWindow, place, rectOf, resizeChatWindow, stepChatWindow, useChatWindows, type ChatWindow as Win } from "../src/web/chatWindows.ts"

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  // 1600 × 972 above the status bar: cells of about 125 × 112 px with 8 px gaps.
  Object.assign(window, { innerWidth: 1600, innerHeight: 1000 })
  HTMLElement.prototype.setPointerCapture = () => {}
})
afterEach(() => {
  for (const id of ["a", "b"]) closeChatWindow(id)
  forgetChatWindowModel()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

const pointer = (type: string, x: number, y: number) =>
  Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }), { pointerId: 1 })

let open: ReadonlyArray<Win> = []
function Windows({ onMaximize = () => {}, onCode = () => {} }: { onMaximize?: (id: string) => void; onCode?: (id: string) => void }) {
  const windows = useChatWindows()
  useEffect(() => { open = windows })
  return windows.map((win, index) => (
    <ChatWindow key={win.id} id={win.id} title={`Thread ${win.id}`} running={false} cells={win.cells} z={index + 1}
      front={index === windows.length - 1} onMaximize={() => onMaximize(win.id)} onClose={() => closeChatWindow(win.id)} onCode={() => onCode(win.id)}>
      {({ input }) => <><div className="tl" /><textarea ref={input} aria-label="Zpráva" /></>}
    </ChatWindow>
  ))
}
const cellsOf = (id: string) => open.find((w) => w.id === id)?.cells

it("keeps windows to whole cells inside the grid", () => {
  expect(clamp({ col: 11, row: -2, cols: 3.4, rows: 20 })).toEqual({ col: 9, row: 0, cols: 3, rows: 8 })
  expect(rectOf({ col: 0, row: 0, cols: 1, rows: 1 })).toEqual({ x: 8, y: 8, w: 125, h: 113 })
})

it("places a new window right next to the open ones, the same size as the latest, without covering any", () => {
  const row: Array<ReturnType<typeof place>> = []
  for (let n = 0; n < 4; n++) row.push(place(row))
  expect(row.map((spot) => spot.col)).toEqual([9, 6, 3, 0])
  expect(row.every((spot) => spot.row === 2 && spot.cols === 3 && spot.rows === 6)).toBe(true)
  // A window made tall and wide gets a twin beside it.
  expect(place([{ col: 8, row: 0, cols: 4, rows: 8 }])).toEqual({ col: 4, row: 0, cols: 4, rows: 8 })
  // Every window copies the one you arranged last: the first one exactly, the next ones its size, beside it.
  const arranged = { col: 2, row: 1, cols: 5, rows: 4 }
  expect(place([], arranged)).toEqual(arranged)
  expect(place([arranged], arranged)).toEqual({ col: 7, row: 1, cols: 5, rows: 4 })
  // With no room left at that size it goes on top, a cell up and left, rather than shrinking.
  const full = [{ col: 0, row: 0, cols: 12, rows: 5 }, { col: 0, row: 5, cols: 9, rows: 3 }]
  expect(place(full, { col: 9, row: 2, cols: 3, rows: 6 })).toEqual({ col: 0, row: 2, cols: 3, rows: 6 })
})

it("finds the window next to one in each direction and resizes by a cell from the keyboard", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<Windows />))
  await act(async () => { openChatWindow("a"); openChatWindow("b") })
  const a = cellsOf("a")!
  const others = open.filter((w) => w.id !== "a")
  expect(neighbour(a, "left", others)?.id).toBe("b")
  expect(neighbour(a, "right", others)).toBeUndefined()
  expect(neighbour(cellsOf("b")!, "right", open.filter((w) => w.id !== "b"))?.id).toBe("a")
  // "a" sits against the right and bottom edges: wider grows to the left, shorter shrinks from the top.
  await act(async () => resizeChatWindow("a", "right"))
  expect(cellsOf("a")).toEqual({ col: 8, row: 2, cols: 4, rows: 6 })
  await act(async () => resizeChatWindow("a", "down"))
  expect(cellsOf("a")).toEqual({ col: 8, row: 3, cols: 4, rows: 5 })
  await act(async () => resizeChatWindow("a", "up"))
  await act(async () => resizeChatWindow("a", "left"))
  expect(cellsOf("a")).toEqual({ col: 9, row: 2, cols: 3, rows: 6 })
  // Moving by a cell: free space just shifts it, a window in the way trades places with it.
  await act(async () => stepChatWindow("a", "up"))
  expect(cellsOf("a")).toEqual({ col: 9, row: 1, cols: 3, rows: 6 })
  await act(async () => stepChatWindow("a", "down"))
  await act(async () => stepChatWindow("a", "left"))
  expect(cellsOf("a")).toEqual({ col: 6, row: 2, cols: 3, rows: 6 })
  expect(cellsOf("b")).toEqual({ col: 9, row: 2, cols: 3, rows: 6 })
  await act(async () => root.unmount())
})

it("tiles new windows from the bottom right, moves them cell by cell, swaps and resizes whole cells", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const maximized = vi.fn()
  await act(async () => root.render(<Windows onMaximize={maximized} />))
  await act(async () => { openChatWindow("a"); openChatWindow("b") })
  // Side by side, not on top of each other.
  expect(cellsOf("a")).toEqual({ col: 9, row: 2, cols: 3, rows: 6 })
  expect(cellsOf("b")).toEqual({ col: 6, row: 2, cols: 3, rows: 6 })

  const head = host.querySelector<HTMLElement>('[data-thread="a"] .chat-window-head')!
  await act(async () => head.dispatchEvent(pointer("pointerdown", 1300, 270)))
  // A small move stays in the same cell; the grid itself is never drawn.
  await act(async () => head.dispatchEvent(pointer("pointermove", 1250, 240)))
  expect(host.querySelector('[data-thread="a"]')!.getAttribute("style")).toContain(`translate(${rectOf(cellsOf("a")!).x}px`)
  expect(host.querySelector(".chat-grid")).toBeNull()
  // Two cells left and one up lands on "b", which takes a's old place.
  await act(async () => head.dispatchEvent(pointer("pointermove", 1300 - 265, 270 - 120)))
  await act(async () => head.dispatchEvent(pointer("pointerup", 1300 - 265, 270 - 120)))
  expect(host.querySelector(".chat-grid")).toBeNull()
  expect(cellsOf("a")).toEqual({ col: 7, row: 1, cols: 3, rows: 6 })
  expect(cellsOf("b")).toEqual({ col: 9, row: 2, cols: 3, rows: 6 })
  expect(open.at(-1)?.id).toBe("a")

  // Resizing follows the pointer, snaps to whole cells on release and never swaps.
  const corner = host.querySelector<HTMLElement>('[data-thread="a"] .chat-window-grip.nw')!
  const before = rectOf(cellsOf("a")!)
  await act(async () => corner.dispatchEvent(pointer("pointerdown", 900, 130)))
  await act(async () => corner.dispatchEvent(pointer("pointermove", 900 - 100, 130 - 30)))
  const live = host.querySelector<HTMLElement>('[data-thread="a"]')!
  expect(live.classList.contains("resizing")).toBe(true)
  expect(live.style.width).toBe(`${before.w + 100}px`)
  await act(async () => corner.dispatchEvent(pointer("pointerup", 900 - 100, 130 - 30)))
  expect(cellsOf("a")).toEqual({ col: 6, row: 1, cols: 4, rows: 6 })
  expect(cellsOf("b")).toEqual({ col: 9, row: 2, cols: 3, rows: 6 })

  const a = host.querySelector<HTMLElement>('[data-thread="a"]')!
  await act(async () => a.querySelector<HTMLButtonElement>('[aria-label="Zvětšit chat"]')!.click())
  expect(maximized).toHaveBeenCalledWith("a")
  await act(async () => a.querySelector<HTMLButtonElement>('[aria-label="Zavřít okno chatu"]')!.click())
  expect(host.querySelectorAll(".chat-window")).toHaveLength(1)
  await act(async () => root.unmount())
})

const key = (target: Element, value: string, init: KeyboardEventInit = {}) =>
  act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...init })) })

it("has vim modes: normal moves and runs : commands, i types, Esc goes back", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const code = vi.fn()
  const maximized = vi.fn()
  await act(async () => root.render(<Windows onCode={code} onMaximize={maximized} />))
  await act(async () => { openChatWindow("a") })
  const win = host.querySelector<HTMLElement>(".chat-window")!
  const tl = win.querySelector<HTMLElement>(".tl")!
  const scrolled: Array<unknown> = []
  tl.scrollBy = ((options: ScrollToOptions) => scrolled.push(["by", options.top])) as typeof tl.scrollBy
  tl.scrollTo = ((options: ScrollToOptions) => scrolled.push(["to", options.top])) as typeof tl.scrollTo
  Object.defineProperty(tl, "scrollHeight", { value: 900 })
  await act(async () => win.focus())
  expect(win.querySelector(".vim-mode")?.textContent).toBe("NORMAL")
  await key(win, "j")
  await key(win, "g")
  await key(win, "g")
  await key(win, "G")
  expect(scrolled).toEqual([["by", 60], ["to", 0], ["to", 900]])
  // Ctrl+} and Ctrl+{ page a whole screen (less a little overlap), here 0 high in jsdom.
  await key(win, "}", { ctrlKey: true, shiftKey: true })
  await key(win, "{", { ctrlKey: true, shiftKey: true })
  expect(scrolled.slice(3)).toEqual([["by", -40], ["by", 40]])
  scrolled.splice(3)

  await key(win, "i")
  const field = win.querySelector("textarea")!
  expect(document.activeElement).toBe(field)
  expect(win.querySelector(".vim-mode")?.textContent).toBe("-- INSERT --")
  // Typed letters stay in the composer.
  await key(field, "j")
  expect(scrolled).toHaveLength(3)
  await key(field, "Escape")
  expect(document.activeElement).toBe(win)
  expect(win.querySelector(".vim-mode")?.textContent).toBe("NORMAL")

  const command = async (text: string) => {
    await key(win, ":")
    const line = win.querySelector<HTMLInputElement>(".vim-cmd input")!
    expect(document.activeElement).toBe(line)
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(line, text)
      line.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await key(line, "Enter")
  }
  await key(win, "m")
  expect(maximized).toHaveBeenCalledWith("a")
  await command("nope")
  expect(win.querySelector(".vim-notice")?.textContent).toContain("Neznámý příkaz :nope")
  await command("code")
  expect(code).toHaveBeenCalledWith("a")
  await command("q")
  expect(host.querySelector(".chat-window")).toBeNull()
  await act(async () => root.unmount())
})
