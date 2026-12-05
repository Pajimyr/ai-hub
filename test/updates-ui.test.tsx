// @vitest-environment jsdom
import { act, StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import type { DesktopUpdates, UpdateState } from "../src/shared/desktop.ts"
import { DesktopUpdateNotice, DesktopUpdateSettings } from "../src/web/DesktopUpdates.tsx"

afterEach(() => {
  Reflect.deleteProperty(window, "aiHubDesktop")
  vi.unstubAllGlobals()
})
it("shows download, progress and ready states without installing until the restart action", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const listeners = new Set<(state: UpdateState) => void>()
  let state: UpdateState = { currentVersion: "0.1.0", supported: true, phase: "idle" }
  const publish = (next: UpdateState) => {
    state = next
    for (const listener of listeners) listener(next)
  }
  const download = Promise.withResolvers<UpdateState>()
  const api: DesktopUpdates = {
    getState: async () => state,
    check: vi.fn(async () => {
      publish({ ...state, phase: "available", version: "0.2.0" })
      return state
    }),
    download: vi.fn(() => {
      publish({ ...state, phase: "downloading", percent: 42 })
      return download.promise
    }),
    install: vi.fn(async () => state),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
  Object.defineProperty(window, "aiHubDesktop", { configurable: true, value: { updates: api } })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const click = async (label: string) =>
    act(async () => {
      const button = Array.from(host.querySelectorAll("button")).find((item) => item.textContent === label)
      if (!button) throw new Error(`Missing update action ${label}`)
      button.click()
    })
  try {
    await act(async () =>
      root.render(
        <StrictMode>
          <DesktopUpdateNotice />
          <DesktopUpdateSettings />
        </StrictMode>
      )
    )
    expect(host.querySelector(".desktop-update")).toBeNull()
    await click("Zkontrolovat aktualizace")
    expect(host.querySelector(".desktop-update")?.textContent).toContain("0.2.0")
    expect(api.download).not.toHaveBeenCalled()
    await click("Stáhnout aktualizaci")
    expect(host.querySelector("progress")?.value).toBe(42)
    await act(async () => {
      publish({ ...state, phase: "ready" })
      download.resolve(state)
    })
    expect(api.install).not.toHaveBeenCalled()
    await click("Restartovat a aktualizovat")
    expect(api.install).toHaveBeenCalledOnce()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
  expect(listeners.size).toBe(0)
})
it("hides desktop updating in the ordinary web client", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <>
          <DesktopUpdateNotice />
          <DesktopUpdateSettings />
        </>
      )
    )
    expect(host.innerHTML).toBe("")
  } finally {
    await act(async () => root.unmount())
  }
})
