// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Thread } from "../src/shared/schema.ts"
import { Dashboard } from "../src/web/Dashboard.tsx"
import { StatusBar } from "../src/web/StatusBar.tsx"
import { useSidebarPanel } from "../src/web/sidebarPanel.ts"

const now = Date.now()
const running: Thread = { id: "run", title: "Oprava paginace", provider: "claude", model: "", mode: "full", cwd: "/p", projectId: "p", createdAt: now - 60_000, updatedAt: now - 5_000, messages: [{ id: "a", role: "assistant", text: "", status: "streaming", createdAt: now - 20_000 }] }
const project = { id: "p", name: "ai-hub", path: "/dev/ai-hub", createdAt: 1, missing: false }

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true))
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); document.body.replaceChildren() })

// React derives enter/leave from over/out events.
const pointerEvent = (type: "pointerover" | "pointerout", pointerType: string) => new PointerEvent(type, { pointerType, bubbles: true, relatedTarget: document.body })

const mount = async (node: React.ReactNode) => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(node))
  return { host, unmount: () => act(async () => root.unmount()) }
}

function Bar({ tokens }: { tokens?: { session: number; context: number } }) {
  const panel = useSidebarPanel()
  return (
    <>
      <button type="button" id="outside">mimo</button>
      <StatusBar workspace="Lokální workspace" counts={{ working: 2, snoozed: 0, done: 4, waiting: 0 }} worker={{ id: "vps", name: "VPS", online: true, local: false }} tokens={tokens} panel={panel} account="Tomáš" onSettings={() => {}}>
        <button type="button" id="inner">Nastavení</button>
      </StatusBar>
    </>
  )
}

it("shows real counts and the worker, and only reports tokens that exist", async () => {
  const { host, unmount } = await mount(<Bar />)
  expect(host.querySelector("[data-stat=working]")?.textContent).toBe("2")
  expect(host.querySelector("[data-stat=snoozed]")?.textContent).toBe("0")
  expect(host.querySelector("[data-stat=done]")?.textContent).toBe("4")
  expect(host.querySelector(".sb-worker")?.textContent).toBe("VPS · online")
  expect(host.querySelector(".sb-tokens")).toBeNull()
  expect(host.textContent).not.toContain("%")
  await unmount()
  const withTokens = await mount(<Bar tokens={{ session: 1500, context: 800 }} />)
  expect([...withTokens.host.querySelectorAll(".sb-tokens")].map((el) => el.textContent)).toEqual(["Session 1,5k", "Context 800"])
  await withTokens.unmount()
})

it("opens the floating sidebar from the workspace chip only, by click, and closes it again", async () => {
  const { host, unmount } = await mount(<Bar />)
  const chip = host.querySelector<HTMLButtonElement>(".sb-workspace")!
  const panel = host.querySelector<HTMLElement>("#sidebar-panel")!
  expect(panel.dataset.open).toBe("false")
  expect(panel.hasAttribute("inert")).toBe(true)
  expect(chip.getAttribute("aria-expanded")).toBe("false")
  // Status chips are read-only: they are not buttons and never open the panel.
  expect(host.querySelectorAll(".sb-stat button").length).toBe(0)
  await act(async () => host.querySelector<HTMLElement>("[data-stat=working]")!.click())
  expect(panel.dataset.open).toBe("false")
  await act(async () => chip.click())
  expect(panel.dataset.open).toBe("true")
  expect(panel.hasAttribute("inert")).toBe(false)
  expect(chip.getAttribute("aria-expanded")).toBe("true")
  await act(async () => chip.click())
  expect(panel.dataset.open).toBe("false")
  await unmount()
})

it("opens after the pointer rests on the chip, stays while hovered and closes after it leaves", async () => {
  vi.useFakeTimers()
  const { host, unmount } = await mount(<Bar />)
  const root = host.querySelector<HTMLElement>(".sb-panel-root")!
  const panel = host.querySelector<HTMLElement>("#sidebar-panel")!
  await act(async () => { root.dispatchEvent(pointerEvent("pointerover", "mouse")) })
  expect(panel.dataset.open).toBe("false")
  await act(async () => { vi.advanceTimersByTime(120) })
  expect(panel.dataset.open).toBe("true")
  await act(async () => { vi.advanceTimersByTime(1000) })
  expect(panel.dataset.open).toBe("true")
  await act(async () => { root.dispatchEvent(pointerEvent("pointerout", "mouse")); vi.advanceTimersByTime(400) })
  expect(panel.dataset.open).toBe("false")
  await unmount()
})

it("does not open on touch hover and dismisses a pinned panel with an outside press", async () => {
  vi.useFakeTimers()
  const { host, unmount } = await mount(<Bar />)
  const root = host.querySelector<HTMLElement>(".sb-panel-root")!
  const panel = host.querySelector<HTMLElement>("#sidebar-panel")!
  await act(async () => { root.dispatchEvent(new PointerEvent("pointerover", { pointerType: "touch", bubbles: true, relatedTarget: document.body })); vi.advanceTimersByTime(300) })
  expect(panel.dataset.open).toBe("false")
  await act(async () => host.querySelector<HTMLButtonElement>(".sb-workspace")!.click())
  expect(panel.dataset.open).toBe("true")
  await act(async () => { host.querySelector("#outside")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })) })
  expect(panel.dataset.open).toBe("false")
  await unmount()
})

const dashboard = (over: Partial<Parameters<typeof Dashboard>[0]> = {}) => (
  <Dashboard workspace="Lokální workspace" threads={[]} projects={[]} approvals={{}} onSelect={vi.fn()} onNewThread={vi.fn()} onAddProject={vi.fn()} onAutomation={vi.fn()} {...over} />
)

it("shows honest empty states instead of sample data", async () => {
  const { host, unmount } = await mount(dashboard())
  expect(host.querySelector("h1")?.textContent).toMatch(/^Dobr/)
  expect(host.textContent).toContain("Právě nic neběží.")
  expect(host.textContent).toContain("Dnes zatím žádná aktivita.")
  expect(host.textContent).toContain("Zatím žádný projekt")
  expect([...host.querySelectorAll(".dash-value")].map((el) => el.textContent)).toEqual(["0", "0", "0", "0"])
  expect(host.querySelector("textarea")).toBeNull()
  await unmount()
})

it("lists running threads and projects from real state and opens them", async () => {
  const onSelect = vi.fn()
  const onNewThread = vi.fn()
  const { host, unmount } = await mount(dashboard({ threads: [running], projects: [project], onSelect, onNewThread }))
  expect(host.querySelector(".dash-run-title")?.textContent).toBe("Oprava paginace")
  expect(host.querySelector(".dash-run-meta")?.textContent).toContain("ai-hub")
  expect(host.querySelector(".dash-value")?.textContent).toBe("1")
  await act(async () => host.querySelector<HTMLButtonElement>(".dash-run")!.click())
  expect(onSelect).toHaveBeenCalledWith("run")
  await act(async () => host.querySelector<HTMLButtonElement>(".dash-project")!.click())
  expect(onSelect).toHaveBeenCalledTimes(2)
  await act(async () => host.querySelector<HTMLButtonElement>(".dash-new")!.click())
  expect(onNewThread).toHaveBeenCalledOnce()
  await unmount()
})
