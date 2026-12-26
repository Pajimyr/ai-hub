// @vitest-environment jsdom
import { act, createRef } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import type { Approval, Thread } from "../src/shared/schema.ts"
import { Sidebar } from "../src/web/Sidebar.tsx"

const started = Date.now() - 600_000
const thread: Thread = { id: "moving", title: "Oprava paginace", provider: "codex", model: "", mode: "full", cwd: "/tmp", createdAt: started, updatedAt: started, messages: [{ id: "answer", role: "assistant", text: "", status: "streaming", createdAt: started }] }
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); document.body.replaceChildren() })

for (const reduced of [false, true]) it(`moves a running chat from Working to Pinned and respects reduced motion (${reduced})`, async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("matchMedia", () => ({ matches: reduced }))
  const animate = vi.fn(() => ({}))
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate })
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return { top: this.closest(".shelf-working") ? 600 : 150, left: 10, width: 300, height: 58, x: 10, y: 0, bottom: 658, right: 310, toJSON: () => ({}) }
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const select = vi.fn()
  const render = (threads: Thread[]) => root.render(<Sidebar threads={threads} projects={[]} activity={{}} approvals={{}} selectedId="moving" searchRef={createRef()} onSelect={select} onNewThread={vi.fn()} onOrganize={vi.fn()} />)
  try {
    await act(async () => render([thread]))
    const working = host.querySelector<HTMLButtonElement>(".shelf-working .sec-h")!
    expect(working.getAttribute("aria-expanded")).toBe("true")
    expect(host.querySelector(".shelf-working .thread-state.working")).not.toBeNull()
    expect(host.querySelector(".shelf-working .thread-provider")?.textContent).toBe("Codex")
    await act(async () => working.click())
    expect(host.querySelector(".shelf-working .row")).toBeNull()
    await act(async () => working.click())
    await act(async () => render([{ ...thread, pinnedAt: Date.now(), pinnedOrder: 0 }]))
    expect(host.querySelector(".shelf-working")).toBeNull()
    expect(host.querySelector(".shelf-pinned .row.compact .thread-state.working")).not.toBeNull()
    if (reduced) expect(animate).not.toHaveBeenCalled()
    else {
      expect(animate).toHaveBeenCalledWith(expect.any(Array), { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" })
      // The row itself slides; nothing hides it or copies it over the page.
      expect(animate.mock.contexts.at(-1)).toBe(host.querySelector("[data-thread-id=moving]"))
      expect(host.querySelector<HTMLElement>("[data-thread-id=moving]")!.style.visibility).toBe("")
    }
    await act(async () => host.querySelector<HTMLElement>("[data-thread-id=moving]")!.click())
    expect(select).toHaveBeenCalledWith("moving")
  } finally { await act(async () => root.unmount()) }
})

/** The clock re-renders the sidebar every second; rows measured against the window jumped after every scroll. */
it("does not slide rows when only the list scrolled or the sidebar moved", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
  const animate = vi.fn(() => ({}))
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate })
  let shift = 0
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const list = this.closest(".scroll")!
    const top = this.matches(".scroll") ? 100 + shift : 100 + shift + 40 * [...list.querySelectorAll("[data-thread-id]")].indexOf(this) - list.scrollTop
    return { top, left: 10, width: 300, height: 40, x: 10, y: top, bottom: top + 40, right: 310, toJSON: () => ({}) }
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const threads = [thread, { ...thread, id: "second", title: "Druhý" }]
  const render = () => root.render(<Sidebar threads={threads} projects={[]} activity={{}} approvals={{}} selectedId={undefined} searchRef={createRef()} onSelect={vi.fn()} onNewThread={vi.fn()} onOrganize={vi.fn()} />)
  try {
    await act(async () => render())
    host.querySelector<HTMLElement>(".scroll")!.scrollTop = 30
    await act(async () => render())
    shift = 200
    await act(async () => render())
    expect(animate).not.toHaveBeenCalled()
  } finally { await act(async () => root.unmount()) }
})

it("keeps a running chat that waits for approval under Working and lists finished ones under Done", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("matchMedia", () => ({ matches: true }))
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const approval: Approval = { id: "a", title: "npm test", detail: "", canRemember: false }
  const done: Thread = { ...thread, id: "done", title: "Hotový thread", messages: [{ ...thread.messages[0]!, status: "done", durationMs: 1000 }] }
  try {
    await act(async () => root.render(<Sidebar threads={[thread, done]} projects={[]} activity={{}} approvals={{ moving: [approval] }} selectedId={undefined} searchRef={createRef()} onSelect={vi.fn()} onNewThread={vi.fn()} onOrganize={vi.fn()} />))
    expect(host.querySelector(".shelf-working [data-thread-id=moving] .thread-state.approval")).not.toBeNull()
    expect(host.querySelector(".shelf-done [data-thread-id=done] .thread-provider")?.textContent).toBe("Codex")
    const input = host.querySelector<HTMLInputElement>("input[type=search]")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "hotový")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(host.querySelector(".shelf-done [data-thread-id=done]")).not.toBeNull()
    expect(host.querySelector("[data-thread-id=moving]")).toBeNull()
  } finally { await act(async () => root.unmount()) }
})
