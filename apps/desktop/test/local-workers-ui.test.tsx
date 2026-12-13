// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { MASKED_ENV, emptyProviderSettings } from "../src/shared/provider-settings.ts"
import { WorkspaceContext } from "../src/web/workspace-context.ts"
import { WorkspaceSettings } from "../src/web/WorkspaceSettings.tsx"
import type { WorkspacesView } from "../src/shared/workspaces.ts"

it("creates a local worker from workspace settings with its selected providers", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const requests: unknown[] = []
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ ok: true }))
  }))
  const view: WorkspacesView = {
    account: { id: "owner", name: "Owner" }, accounts: [], invitations: [], workers: [], runs: [], pipelines: [],
    canManageLocalWorkers: true, localRoots: ["/home/user"],
    localProviders: [{ id: "claude", name: "Claude Code", available: true, models: [] }, { id: "codex", name: "Codex", available: true, models: [] }],
    workspaces: [{ id: "team", name: "Team", kind: "server", members: { owner: "owner" }, invitations: [], resources: { mcps: [], skills: [], sources: [], maxMode: "ask" }, pipelines: [] }]
  }
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(<WorkspaceContext value={{ view, workspace: view.workspaces[0], now: Date.now(), refresh: async () => {}, createRequested: false }}><WorkspaceSettings page="workers" onClose={() => {}} onDirtyChange={() => {}} /></WorkspaceContext>))
    await act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent === "Lokální worker")!.click())
    expect(host.textContent).toContain("Provideři workeru")
    await act(async () => host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[2]!.click())
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    expect(requests).toEqual([{ op: "local-worker", enabled: true, providers: ["claude"], roots: ["/home/user"], capacity: 1 }])
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

const setValue = async (element: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(async () => {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value)
    element.dispatchEvent(new Event("input", { bubbles: true }))
  })
const workspace: WorkspacesView["workspaces"][number] = { id: "team", name: "Team", kind: "server", members: { owner: "owner" }, invitations: [], resources: { mcps: [], skills: [], sources: [], maxMode: "ask" }, pipelines: [] }
const localWorker = (extra: Partial<WorkspacesView["workers"][number]> = {}): WorkspacesView["workers"][number] => ({
  id: "worker", name: "Local", ownerId: "owner", local: true, enabled: true, providerIds: ["codex"], capacity: 2, workspaces: ["team"], approved: ["team"], roots: ["/home/user"],
  providers: [{ id: "codex", name: "Codex", available: true, models: [{ id: "gpt", label: "GPT", efforts: ["low", "high"] }, { id: "mini", label: "Mini", efforts: [] }] }], lastSeen: Date.now(), ...extra
})
const mount = async (view: WorkspacesView, onDirtyChange: (dirty: boolean) => void = () => {}, page: "workers" | "assignments" = "workers") => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<WorkspaceContext value={{ view, workspace: view.workspaces[0], now: Date.now(), refresh: async () => {}, createRequested: false }}><WorkspaceSettings page={page} onClose={() => {}} onDirtyChange={onDirtyChange} /></WorkspaceContext>))
  const button = (text: string | RegExp) => {
    const found = Array.from(host.querySelectorAll("button")).find(item => typeof text === "string" ? item.textContent?.trim() === text : text.test(item.textContent ?? ""))
    if (!found) throw new Error(`Missing button: ${String(text)}`)
    return found
  }
  const click = async (text: string | RegExp) => act(async () => button(text).click())
  const close = async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() }
  return { host, button, click, close }
}
const baseView = (workers: WorkspacesView["workers"]): WorkspacesView => ({
  account: { id: "owner", name: "Owner" }, accounts: [{ id: "owner", name: "Owner" }], invitations: [], runs: [], pipelines: [], canManageLocalWorkers: true,
  localProviders: [{ id: "codex", name: "Codex", available: true, models: [{ id: "gpt", label: "GPT", efforts: ["low", "high"] }, { id: "mini", label: "Mini", efforts: [] }] }],
  workers, workspaces: [workspace]
})

it("edits a worker provider profile, keeps stored secrets masked and submits the actual settings", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const requests: Record<string, unknown>[] = []
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ available: true, authenticated: true, version: "1.2.3", checkedAt: Date.now() }))
  }))
  const view = baseView([localWorker({ providerSettings: { codex: { ...emptyProviderSettings(), environment: { OPENAI_API_KEY: MASKED_ENV }, hiddenModels: ["retired"], customModels: [{ id: "custom", label: "Custom", efforts: ["medium"] }] } } })])
  const { host, click, close } = await mount(view)
  try {
    await click(/^Local/)
    await click("Profil")
    expect(host.textContent).toContain("Profil providera")
    // A stored value is never shown, only its presence.
    await click(/^Prostředí/)
    expect(host.textContent).toContain("Uložená hodnota")
    expect(host.querySelector<HTMLInputElement>('[aria-label="Název proměnné 1"]')!.readOnly).toBe(true)
    expect(host.querySelector('[aria-label="Hodnota proměnné 1"]')).toBeNull()
    await click("Přidat proměnnou")
    await setValue(host.querySelector<HTMLInputElement>('[aria-label="Název proměnné 2"]')!, "HTTPS_PROXY")
    await setValue(host.querySelector<HTMLInputElement>('[aria-label="Hodnota proměnné 2"]')!, "http://proxy")
    // Models: hidden ones stay reachable so they can be shown again, custom ones are listed with built-in ones.
    await click(/^Modely/)
    expect(host.querySelector<HTMLInputElement>('[aria-label="Zobrazit retired"]')!.checked).toBe(false)
    expect(host.querySelector<HTMLInputElement>('[aria-label="Zobrazit Custom"]')!.checked).toBe(true)
    await act(async () => host.querySelector<HTMLInputElement>('[aria-label="Oblíbený Mini"]')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Posunout GPT níž"]')!.click())
    await click(/^Obecné/)
    await setValue(host.querySelector<HTMLInputElement>('input[placeholder="codex"]')!, "/custom/codex")
    expect(host.textContent).toContain("Neuložené změny")
    await act(async () => host.querySelector(".wk-profile form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    expect(requests[0]).toMatchObject({
      op: "configure-worker-provider", workerId: "worker", providerId: "codex",
      providerConfig: { binaryPath: "/custom/codex", environment: { OPENAI_API_KEY: MASKED_ENV, HTTPS_PROXY: "http://proxy" }, hiddenModels: ["retired"], favoriteModels: ["mini"], customModels: [{ id: "custom", label: "Custom", efforts: ["medium"] }] }
    })
    // Saved values leave the page and the editor is clean again.
    expect(host.textContent).not.toContain("http://proxy")
    expect(host.textContent).toContain("Beze změn")
  } finally { await close() }
})

it("checks the CLI of a local worker with the draft values and blocks invalid input before sending", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const requests: Record<string, unknown>[] = []
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ available: true, authenticated: false, version: "2.0.0", checkedAt: Date.now() }))
  }))
  const { host, click, button, close } = await mount(baseView([localWorker()]))
  try {
    await click(/^Local/)
    await click("Profil")
    await setValue(host.querySelector<HTMLInputElement>('input[placeholder="codex"]')!, "relative/codex")
    expect(host.textContent).toContain("Cesta k CLI není platná")
    expect(button("Uložit konfiguraci providera").disabled).toBe(true)
    await act(async () => host.querySelector(".wk-profile form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    expect(requests).toEqual([])
    await setValue(host.querySelector<HTMLInputElement>('input[placeholder="codex"]')!, "~/bin/codex")
    await click("Ověřit CLI a přihlášení")
    expect(requests[0]).toMatchObject({ op: "check-worker-provider", providerConfig: { binaryPath: "~/bin/codex" } })
    expect(host.querySelector('.wk-health')?.textContent).toContain("CLI dostupné · 2.0.0 · Přihlášení nepotvrzeno")
  } finally { await close() }
})

it("stops and starts a local worker from its header and reports unsaved edits", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value(this: HTMLDialogElement) { this.open = true } })
  const requests: Record<string, unknown>[] = []
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ ok: true }))
  }))
  const dirty = vi.fn()
  const { host, click, button, close } = await mount(baseView([localWorker()]), dirty)
  try {
    await click(/^Local/)
    await click("Zastavit")
    await click("Zastavit worker")
    expect(requests).toEqual([{ op: "local-worker", workerId: "worker", enabled: false, providers: ["codex"], roots: ["/home/user"], capacity: 2 }])
    // Editing marks the page dirty so the settings dialog can protect it; discarding clears it again.
    expect(dirty).toHaveBeenLastCalledWith(false)
    await setValue(host.querySelector<HTMLInputElement>('[aria-label="Kapacita"]')!, "4")
    expect(dirty).toHaveBeenLastCalledWith(true)
    await click("Zahodit změny")
    expect(dirty).toHaveBeenLastCalledWith(false)
    expect(host.querySelector<HTMLInputElement>('[aria-label="Kapacita"]')!.value).toBe("2")
    // Saving keeps the worker's run state and sends the edited directories.
    await click("Přidat adresář")
    await setValue(host.querySelector<HTMLInputElement>('[aria-label="Povolený adresář 2"]')!, "/srv/work")
    await act(async () => button("Uložit worker").click())
    expect(requests[1]).toEqual({ op: "local-worker", workerId: "worker", enabled: true, providers: ["codex"], roots: ["/home/user", "/srv/work"], capacity: 2 })
  } finally { Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal"); await close() }
})

it("deletes a worker owned by the operator after confirmation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value(this: HTMLDialogElement) { this.open = true } })
  const requests: Record<string, unknown>[] = []
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ ok: true }))
  }))
  const remote = localWorker({ id: "remote", name: "Laptop", local: false, enabled: undefined, endpoint: "https://worker.example.com" })
  const mine = await mount(baseView([remote]))
  try {
    await mine.click(/^Laptop/)
    await mine.click("Smazat")
    expect(mine.host.textContent).toContain("ai-hub-worker uninstall")
    await mine.click("Smazat worker")
    expect(requests).toEqual([{ op: "delete-worker", workerId: "remote" }])
  } finally { Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal"); await mine.close() }
  const other = await mount(baseView([{ ...remote, ownerId: "somebody" }]))
  try {
    await other.click(/^Laptop/)
    expect(() => other.button("Smazat")).toThrow()
  } finally { await other.close() }
})

it("lets only the operator of a remote worker choose providers and open profiles", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const requests: Record<string, unknown>[] = []
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ ok: true }))
  }))
  const remote = localWorker({ id: "remote", name: "Laptop", local: false, enabled: undefined, providerIds: ["codex"], lastSeen: Date.now(), approved: [], workspaces: ["team"] })
  const mine = await mount(baseView([remote]))
  try {
    await mine.click(/^Laptop/)
    // The device page shows the device itself; it is not assigned until the workspace owner approves it.
    expect(mine.host.textContent).toContain("Souhlas provozovatele")
    expect(mine.host.textContent).toContain("Zatím v žádném workspace.")
    expect(mine.button("Uložit providery").disabled).toBe(true)
    await act(async () => mine.host.querySelector<HTMLInputElement>('[aria-label="Codex"]')!.click())
    await mine.click("Uložit providery")
    expect(requests).toEqual([{ op: "worker-providers", workerId: "remote", providers: [], endpoint: "" }])
    expect(() => mine.button("Profil")).not.toThrow()
  } finally { await mine.close() }
  const other = await mount({ ...baseView([{ ...remote, ownerId: "somebody" }]), account: { id: "owner", name: "Owner" } })
  try {
    await other.click(/^Laptop/)
    expect(other.host.textContent).toContain("Agenti na zařízení")
    expect(() => other.button("Profil")).toThrow()
    expect(() => other.button("Uložit providery")).toThrow()
    expect(() => other.button("Schválit připojení")).toThrow()
  } finally { await other.close() }
  // Approval stays with the workspace owner, independent of who operates the device.
  // Closing a mount unstubs globals, so the request recorder is installed again.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ ok: true }))
  }))
  const assignment = await mount({ ...baseView([{ ...remote, ownerId: "somebody" }]), account: { id: "owner", name: "Owner" } }, () => {}, "assignments")
  try {
    expect(assignment.host.textContent).toContain("Nepřiřazený")
    await assignment.click("Přiřadit")
    expect(requests.at(-1)).toEqual({ op: "assign-worker", workerId: "remote" })
  } finally { await assignment.close() }
})


it("protects unsaved provider edits when returning to its worker", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value(this: HTMLDialogElement) { this.open = true } })
  const { host, click, close } = await mount(baseView([localWorker()]))
  try {
    await click(/^Local/)
    await click("Profil")
    await setValue(host.querySelector<HTMLInputElement>('input[placeholder="codex"]')!, "/custom/codex")
    await act(async () => host.querySelector<HTMLButtonElement>(".wk-crumb")!.click())
    expect(host.querySelector("dialog h2")?.textContent).toBe("Zahodit neuložené změny?")
    await click("Zrušit")
    expect(host.querySelector<HTMLInputElement>('input[placeholder="codex"]')!.value).toBe("/custom/codex")
  } finally { Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal"); await close() }
})

it("assigns an existing worker from another workspace instead of creating a duplicate", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const requests: Record<string, unknown>[] = []
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ ok: true }))
  }))
  const { host, click, close } = await mount(baseView([localWorker({ workspaces: ["another"], approved: ["another"] })]), () => {}, "assignments")
  try {
    expect(host.textContent).toContain("Workspace nemá přiřazený worker")
    await click("Přiřadit")
    expect(requests).toEqual([{ op: "assign-worker", workerId: "worker" }])
  } finally { await close() }
})
