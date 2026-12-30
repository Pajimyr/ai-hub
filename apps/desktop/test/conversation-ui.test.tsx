// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import type { Message, ToolPart } from "../src/shared/schema.ts"
import { Messages } from "../src/web/Messages.tsx"
import { ThreadBrowser } from "../src/web/ThreadBrowser.tsx"

const tool: ToolPart = { type: "tool", id: "command-1", name: "Bash", summary: "Přečíst data.json", status: "running", detail: "cat data.json" }
const answer: Message = { id: "answer", role: "assistant", provider: "claude", model: "default", createdAt: 1, status: "streaming", text: "Ověřuji nastavení.", parts: [{ type: "text", text: "Ověřuji nastavení." }, tool] }
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren() })

it("opens variant C beside the transcript, follows live output, switches tabs, copies and restores focus on Escape", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
  const host = document.createElement("div"); document.body.append(host)
  const root = createRoot(host)
  const render = (message: Message) => root.render(<Messages threadId="thread" messages={[message]} activity="working" blocked={false} queued={undefined} queuedFiles={undefined} onCancelQueued={() => {}} bottom={120} />)
  try {
    await act(async () => render(answer))
    const trigger = host.querySelector<HTMLButtonElement>(".tool-call")!
    await act(async () => trigger.click())
    expect(host.querySelector(".assistant-split.inspecting")).not.toBeNull()
    expect(host.querySelector('[role="tabpanel"]')?.textContent).toContain("Čekám na výsledek")
    expect(host.querySelector(".assistant-stream")?.textContent).toContain("Ověřuji nastavení")
    await act(async () => render({ ...answer, status: "done", parts: [{ type: "text", text: "Hotovo." }, { ...tool, status: "done", output: '{"name":"Workspace"}' }] }))
    expect(host.querySelector('[role="tabpanel"]')?.textContent).toContain('"Workspace"')
    expect(host.querySelector(".inspector-status")?.textContent).toBe("Dokončeno")
    await act(async () => host.querySelector<HTMLButtonElement>(".inspector-copy")!.click())
    expect(writeText).toHaveBeenCalledWith('{"name":"Workspace"}')
    const tab = host.querySelector<HTMLButtonElement>('[role="tab"]')!
    await act(async () => tab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })))
    expect(document.activeElement?.textContent).toBe("Metadata")
    expect(host.querySelector('[role="tabpanel"]')?.textContent).toContain("command-1")
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })))
    expect(document.activeElement?.textContent).toBe("Výsledek")
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })))
    // It plays a short close animation before it goes away.
    expect(host.querySelector(".assistant-split.closing .tool-inspector")).not.toBeNull()
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)))
    expect(host.querySelector(".tool-inspector")).toBeNull()
    expect(document.activeElement).toBe(trigger)
  } finally { await act(async () => root.unmount()) }
})

it("shows the call detail as a modal on a narrow screen", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const showModal = vi.fn()
  HTMLDialogElement.prototype.showModal = showModal
  const host = document.createElement("main"); document.body.append(host)
  Object.defineProperty(host, "clientWidth", { value: 700 })
  const root = createRoot(host)
  try {
    await act(async () => root.render(<Messages threadId="thread" messages={[answer]} activity="working" blocked={false} queued={undefined} queuedFiles={undefined} onCancelQueued={() => {}} bottom={120} />))
    await act(async () => host.querySelector<HTMLButtonElement>(".tool-call")!.click())
    expect(host.querySelector("dialog.tool-inspector")).not.toBeNull()
    expect(showModal).toHaveBeenCalled()
    await act(async () => host.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true })))
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)))
    expect(host.querySelector(".tool-inspector")).toBeNull()
  } finally { await act(async () => root.unmount()) }
})

it("preserves Browser session while collapsing, cancels capture, and restores the page from its rail button", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const close = vi.fn()
  class Events { addEventListener() {} close = close }
  vi.stubGlobal("EventSource", Events)
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  const action = vi.fn().mockResolvedValue(undefined)
  const host = document.createElement("div"); document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(<ThreadBrowser threadId="thread" state={{ open: true, url: "http://localhost:3000", title: "AI Hub", loading: false, width: 640, height: 480 }} error="" action={action} />))
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Sbalit browser"]')!.click())
    expect(host.querySelector(".browser-hidden")).not.toBeNull()
    expect(host.querySelector(".browser-viewport")).toBeNull()
    expect(host.querySelector(".browser-resize")).toBeNull()
    expect(close).toHaveBeenCalledTimes(1)
    expect(action).not.toHaveBeenCalled()
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Zobrazit stránku: AI Hub"]')!.click())
    expect(host.querySelector(".browser-hidden")).toBeNull()
    expect(host.querySelector(".browser-viewport")).not.toBeNull()
    expect(action).not.toHaveBeenCalled()
  } finally { await act(async () => root.unmount()) }
})
