// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { SystemMetrics } from "../src/shared/metrics.ts"
import { MetricsBody } from "../src/web/WorkerMetrics.tsx"

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true))
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren() })

const metrics: SystemMetrics = {
  at: 1000,
  cpu: { load: 42, cores: 8, loadavg: 2, temp: 88 },
  memory: { used: 8e9, total: 16e9 },
  disk: { read: 1.5e6, write: 250e3, util: 75, wait: 3, swapUsed: 0, swapTotal: 0 },
  net: { rx: 2e6, tx: 900 },
  gpu: { load: 10, vramUsed: 1e9, vramTotal: 8e9, temp: 50 }
}

const render = async (now: number) => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<MetricsBody metrics={metrics} now={now} />))
  return { host, unmount: () => act(async () => root.unmount()) }
}
const row = (host: HTMLElement, section: string, label: string) =>
  [...host.querySelectorAll<HTMLElement>(`section[aria-label="${section}"] .wm-row`)].find((r) => r.querySelector(".wm-label")?.textContent === label)

it("shows every part with its temperature, or a dash when the machine has no sensor", async () => {
  const { host, unmount } = await render(2000)
  const temps = Object.fromEntries([...host.querySelectorAll("section")].map((s) => [s.getAttribute("aria-label"), s.querySelector(".wm-temp")?.textContent]))
  expect(temps).toEqual({ CPU: "88 °C", RAM: "— °C", Disk: "— °C", "Síť": "— °C", GPU: "50 °C" })
  expect(host.querySelector('section[aria-label="CPU"] .wm-temp')?.className).toContain("hot")
  expect(row(host, "Disk", "wai")?.querySelector(".wm-value")?.textContent).toBe("3 %")
  expect(row(host, "Disk", "Čtení")?.querySelector(".wm-value")?.textContent).toBe("1,5 MB/s")
  expect(row(host, "Disk", "Vytížení")?.querySelector(".wm-meter i")?.className).toBe("warm")
  expect(row(host, "Disk", "Swap")?.querySelector(".wm-value")?.textContent).toBe("vypnutý")
  expect(row(host, "RAM", "Obsazeno")?.querySelector(".wm-value")?.textContent).toBe("8 GB / 16 GB")
  expect(row(host, "Síť", "Odesílání")?.querySelector(".wm-value")?.textContent).toBe("900 B/s")
  expect(host.querySelector(".wm-note")).toBeNull()
  await unmount()
})

it("warns when the worker stopped reporting", async () => {
  const { host, unmount } = await render(31_000)
  expect(host.querySelector(".wm-note.warn")?.textContent).toContain("30 s")
  await unmount()
})
