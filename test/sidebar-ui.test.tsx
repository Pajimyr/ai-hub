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
  const animation = new EventTarget()
  const animate = vi.fn(() => animation)
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate })
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return { top: this.closest(".shelf-working") ? 600 : 150, left: 10, width: 300, height: 58, x: 10, y: 0, bottom: 658, right: 310, toJSON: () => ({}) }
  })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const select = vi.fn()
  const render = (threads: Thread[]) => root.render(<Sidebar threads={threads} projects={[]} activity={{}} approvals={{}} selectedId="moving" searchRef={createRef()} onSelect={select} onNewThread={vi.fn()} onOrganize={vi.fn()} onSettings={vi.fn()} onDashboard={vi.fn()} />)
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
      expect(document.querySelector(".sidebar-motion-layer")).not.toBeNull()
      animation.dispatchEvent(new Event("finish"))
      expect(document.querySelector(".sidebar-motion-layer")).toBeNull()
    }
    await act(async () => host.querySelector<HTMLElement>("[data-thread-id=moving]")!.click())
    expect(select).toHaveBeenCalledWith("moving")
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
    await act(async () => root.render(<Sidebar threads={[thread, done]} projects={[]} activity={{}} approvals={{ moving: [approval] }} selectedId={undefined} searchRef={createRef()} onSelect={vi.fn()} onNewThread={vi.fn()} onOrganize={vi.fn()} onSettings={vi.fn()} onDashboard={vi.fn()} />))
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

it("offers a way back to the dashboard from an open thread", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("matchMedia", () => ({ matches: true }))
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const dashboard = vi.fn()
  const render = (selectedId: string | undefined) => root.render(<Sidebar threads={[thread]} projects={[]} activity={{}} approvals={{}} selectedId={selectedId} searchRef={createRef()} onSelect={vi.fn()} onNewThread={vi.fn()} onOrganize={vi.fn()} onSettings={vi.fn()} onDashboard={dashboard} />)
  try {
    await act(async () => render("moving"))
    const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Dashboard")!
    expect(button.getAttribute("aria-current")).toBeNull()
    await act(async () => button.click())
    expect(dashboard).toHaveBeenCalledOnce()
    await act(async () => render(undefined))
    expect(button.getAttribute("aria-current")).toBe("page")
  } finally { await act(async () => root.unmount()) }
})
