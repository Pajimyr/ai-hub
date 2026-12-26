// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import type { WorkflowState } from "../src/shared/workflows.ts"
import type { WorkspacesView } from "../src/shared/workspaces.ts"
import { WorkspaceContext } from "../src/web/workspace-context.ts"
import { AutomationPage } from "../src/web/AutomationPage.tsx"

afterEach(() => vi.unstubAllGlobals())
const plugin: WorkflowState["plugins"][number] = {
  id: "sample", source: "https://example.test/plugin.git", revision: "a".repeat(40), installedAt: 1, installedBy: "owner",
  manifest: { apiVersion: 1, id: "sample", name: "Sample plugin", entry: "index.mjs", exports: { tools: ["echo"], steps: ["decorate"], workflows: ["nested"], webhooks: ["generic"] } }
}
const worker = (id: string, extra: Partial<WorkspacesView["workers"][number]> = {}): WorkspacesView["workers"][number] => ({
  id, ownerId: "owner", name: id, endpoint: "http://worker.test", workspaces: ["team"], approved: ["team"], capacity: 1, roots: [], providers: [], lastSeen: 0, workflowCapability: 1, ...extra
})
const view: WorkspacesView = {
  account: { id: "owner", name: "Owner" }, accounts: [], invitations: [], runs: [], pipelines: [],
  workers: [worker("capable"), worker("old", { workflowCapability: undefined }), worker("local", { local: true }), worker("revoked", { approved: [] }), worker("outsider", { ownerId: "outsider" })],
  workspaces: [{ id: "team", name: "Team", kind: "server", members: { owner: "owner" }, invitations: [], resources: { mcps: [], skills: [], sources: [], maxMode: "ask" }, pipelines: [] }]
}
const setValue = async (element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => act(async () => {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value)
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
})
const mount = async (state: WorkflowState, currentView = view) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const requests: Record<string, unknown>[] = []
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (!init?.body) return new Response(JSON.stringify(state))
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    requests.push(body)
    if (body.op === "workflow-save") state.workflows = [{ ...body.definition as WorkflowState["workflows"][number], revision: 1 }]
    return new Response("{}")
  }))
  if (!("showModal" in HTMLDialogElement.prototype))
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true } })
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<WorkspaceContext value={{ workspace: currentView.workspaces[0], view: currentView, refresh: async () => {}, createRequested: false, now: 0 }}><AutomationPage workspace="Team" dirty={false} onBack={() => {}} onDirtyChange={() => {}} /></WorkspaceContext>))
  await act(async () => Array.from(host.querySelectorAll("button")).find(item => item.textContent?.trim() === "Workflows")!.click())
  // Once the Workflows overlay is open, look inside it first: canvas nodes and overlay list items can share a label.
  const scope = () => host.querySelector(".ac-overlay") ?? host
  const button = (text: string) => {
    const result = Array.from(scope().querySelectorAll("button")).find(item => item.textContent?.trim() === text)
    if (!result) throw new Error(`Missing button ${text}`)
    return result
  }
  const click = async (text: string) => act(async () => button(text).click())
  const entry = (text: string) => {
    const result = Array.from(scope().querySelectorAll("button")).find(candidate => candidate.textContent?.trim().startsWith(text))
    if (!result) throw new Error(`Missing item ${text}`)
    return result
  }
  const open = async (text: string) => act(async () => entry(text).click())
  const field = (label: string) => {
    const id = Array.from(host.querySelectorAll("label")).find(item => item.textContent === label)?.htmlFor
    const result = id ? document.getElementById(id) : undefined
    if (!result) throw new Error(`Missing field ${label}`)
    return result as HTMLInputElement
  }
  const close = async () => { await act(async () => root.unmount()); host.remove() }
  return { host, requests, button, click, open, field, close }
}

it("requires explicit executable-code trust and only offers approved capable main workers", async () => {
  const ui = await mount({ plugins: [], workflows: [], runs: [] })
  try {
    expect(Array.from(ui.host.querySelector<HTMLSelectElement>('[aria-label="Worker pro workflow"]')!.options).map(option => option.value)).toEqual(["", "capable"])
    await setValue(ui.field("Git repozitář pluginu"), "https://example.test/plugin.git")
    expect(ui.button("Nainstalovat plugin").disabled).toBe(true)
    await act(async () => Array.from(ui.host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find(item => item.parentElement?.textContent?.includes("Důvěřuji"))!.click())
    await act(async () => ui.host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    expect(ui.requests).toEqual([{ op: "plugin-install", source: "https://example.test/plugin.git", trust: true }])
    await setValue(ui.host.querySelector<HTMLSelectElement>('[aria-label="Worker pro workflow"]')!, "capable")
    expect(ui.requests[1]).toEqual({ op: "main-worker", workerId: "capable" })
  } finally { await ui.close() }
})

it("composes native plugin exports with JSON mapping, blocks invalid JSON and submits revisioned definitions", async () => {
  const state: WorkflowState = { plugins: [plugin], mainWorkerId: "capable", workflows: [], runs: [] }
  const ui = await mount(state)
  try {
    await ui.click("Nové workflow")
    await setValue(ui.field("ID workflow"), "triage")
    await setValue(ui.field("Název workflow"), "Triage")
    await ui.click("Přidat krok")
    await setValue(ui.field("Vstup kroku 1 JSON"), "{")
    expect(ui.button("Uložit workflow").disabled).toBe(true)
    expect(ui.host.textContent).toContain("Definice není platná")
    await setValue(ui.field("Vstup kroku 1 JSON"), '{"value":"{{input.message}}"}')
    await ui.click("Přidat krok")
    await setValue(ui.field("Export kroku 2"), "sample/workflow/nested")
    await setValue(ui.field("Vstup kroku 2 JSON"), '{"value":"{{outputs.step1.value}}"}')
    await ui.click("Uložit workflow")
    expect(ui.requests[0]).toMatchObject({ op: "workflow-save", definition: {
      id: "triage", version: 1, revision: 1, name: "Triage", nodes: [
        { id: "step1", kind: "tool", pluginId: "sample", export: "echo", input: { value: "{{input.message}}" } },
        { id: "step2", kind: "workflow", pluginId: "sample", export: "nested", input: { value: "{{outputs.step1.value}}" } }
      ], triggers: [{ id: "manual", kind: "manual", enabled: true }]
    } })
    // The save confirmation must render inside the open overlay, not behind its fixed scrim.
    expect(ui.host.querySelector(".ac-overlay")?.textContent).toContain("Workflow uloženo")
    await setValue(ui.field("Vstup ručního běhu JSON"), '{"message":"hello"}')
    await ui.click("Spustit workflow")
    expect(ui.requests[1]).toMatchObject({ op: "workflow-run", id: "triage", input: { message: "hello" } })
    expect(typeof ui.requests[1]?.eventId).toBe("string")
  } finally { await ui.close() }
})

it("shows original worker, pinned plugin revision and run error in durable history", async () => {
  const definition: WorkflowState["workflows"][number] = { id: "test", version: 1, revision: 2, name: "Broken workflow", enabled: true, nodes: [{ id: "echo", pluginId: "sample", kind: "tool", export: "echo", input: {} }], triggers: [] }
  const ui = await mount({ plugins: [plugin], workflows: [definition], runs: [{ id: "run-1", workspaceId: "team", workerId: "original-worker", actorId: "owner", eventId: "event", triggerId: "manual", definition, plugins: [plugin], input: { value: 1 }, createdAt: 1, updatedAt: 2, status: "interrupted", error: "Worker restart: effect outcome uncertain" }] })
  try {
    await ui.open("Běhy workflow")
    expect(ui.host.textContent).toContain("Přerušeno")
    expect(ui.host.textContent).toContain("original-worker")
    expect(ui.host.textContent).toContain("Worker restart: effect outcome uncertain")
    expect(ui.host.textContent).toContain(`sample@${"a".repeat(40)}`)
  } finally { await ui.close() }
})

it("configures CRON timezone and plugin webhook handler while storing only secret references in the definition", async () => {
  const ui = await mount({ plugins: [plugin], workflows: [], runs: [] })
  try {
    await ui.click("Nové workflow")
    await ui.click("Přidat krok")
    await ui.click("Přidat spouštěč")
    await setValue(ui.field("Typ spouštěče 2"), "cron")
    await setValue(ui.field("CRON výraz 2"), "0 9 * * 1-5")
    await setValue(ui.field("Časová zóna 2"), "Europe/Prague")
    await setValue(ui.field("Vstup spouštěče 2 JSON"), '{"scheduled":true}')
    await ui.click("Přidat spouštěč")
    await setValue(ui.field("Reference secretu 3"), "webhook-key")
    await setValue(ui.field("Handler webhooku 3"), "sample/generic")
    await ui.click("Uložit workflow")
    expect(ui.requests[0]).toMatchObject({ op: "workflow-save", definition: { triggers: [
      { id: "manual", kind: "manual", enabled: true },
      { id: "trigger2", kind: "cron", cron: "0 9 * * 1-5", timezone: "Europe/Prague", input: { scheduled: true } },
      { id: "trigger3", kind: "webhook", auth: "bearer", secretRef: "webhook-key", handler: { pluginId: "sample", export: "generic" } }
    ] } })
    await ui.open("Worker a pluginy")
    await setValue(ui.field("Název secretu"), "webhook-key")
    await setValue(ui.field("Hodnota secretu"), "private-value")
    const form = ui.field("Hodnota secretu").closest("form")!
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    expect(ui.requests[1]).toEqual({ op: "secret", name: "webhook-key", value: "private-value" })
    expect(ui.field("Hodnota secretu").value).toBe("")
    expect(JSON.stringify(ui.requests[0])).not.toContain("private-value")
  } finally { await ui.close() }
})

it("lets workspace members run saved workflows while keeping plugin and configuration editing disabled", async () => {
  const definition: WorkflowState["workflows"][number] = { id: "test", version: 1, revision: 1, name: "Shared workflow", enabled: true, nodes: [{ id: "echo", pluginId: "sample", kind: "tool", export: "echo", input: {} }], triggers: [{ id: "manual", kind: "manual", enabled: true }] }
  const memberView: WorkspacesView = { ...view, account: { id: "member", name: "Member" }, workspaces: [{ ...view.workspaces[0]!, members: { owner: "owner", member: "member" } }] }
  const ui = await mount({ plugins: [plugin], mainWorkerId: "capable", workflows: [definition], runs: [] }, memberView)
  try {
    await ui.open("Worker a pluginy")
    expect(ui.host.textContent).not.toContain("Nainstalovat")
    expect(ui.host.textContent).not.toContain("Secrets pro webhooky")
    await ui.open("Shared workflow")
    await ui.click("Formulář")
    expect(ui.field("Název workflow").closest("fieldset")!.disabled).toBe(true)
    expect(ui.button("Spustit workflow").disabled).toBe(false)
    await ui.click("Spustit workflow")
    expect(ui.requests[0]).toMatchObject({ op: "workflow-run", id: "test", input: {} })
  } finally { await ui.close() }
})

it("reorders steps, inserts mappings, stores config aliases and explains why a run is unavailable", async () => {
  const state: WorkflowState = { plugins: [plugin], mainWorkerId: "capable", workflows: [], runs: [] }
  const ui = await mount(state)
  try {
    await ui.click("Nové workflow")
    await setValue(ui.field("Název workflow"), "Denní přehled")
    expect(ui.field("ID workflow").value).toBe("denni-prehled")
    await ui.click("Přidat krok")
    await ui.click("Přidat krok")
    expect(ui.field("Vstup kroku 2 JSON").value).toBe('{"value":"{{outputs.step1.value}}"}')
    await act(async () => ui.host.querySelector<HTMLButtonElement>('[aria-label="Posunout krok 2 výš"]')!.click())
    expect(ui.field("ID kroku 1").value).toBe("step2")
    await setValue(ui.field("ID kroku 1"), "first")
    await setValue(ui.field("Vstup kroku 1 JSON"), '{"a": ')
    await act(async () => Array.from(ui.host.querySelectorAll("button")).find(item => item.textContent === "{{input}}")!.click())
    expect(ui.field("Vstup kroku 1 JSON").value).toBe('{"a": "{{input.}}"')
    await setValue(ui.field("Vstup kroku 1 JSON"), '{"a":"{{input.x}}"}')
    await act(async () => Array.from(ui.host.querySelectorAll("button")).find(item => item.textContent === "Přidat alias")!.click())
    await setValue(ui.field("ID kroku 2"), "first")
    expect(ui.host.textContent).toContain("Toto ID už používá jiný krok.")
    expect(ui.button("Uložit workflow").disabled).toBe(true)
    await setValue(ui.field("ID kroku 2"), "second")
    await setValue(ui.host.querySelector<HTMLInputElement>('[aria-label="Alias konfigurace 1.1"]')!, "region")
    expect(ui.host.textContent).toContain("Vyplň alias i referenci")
    await setValue(ui.host.querySelector<HTMLInputElement>('[aria-label="Reference konfigurace 1.1"]')!, "SERVICE_REGION")
    await ui.click("Uložit workflow")
    expect(ui.requests[0]).toMatchObject({ op: "workflow-save", definition: { id: "denni-prehled", nodes: [
      { id: "first", input: { a: "{{input.x}}" }, configRefs: { region: "SERVICE_REGION" } },
      { id: "second" }
    ] } })
    expect(ui.button("Spustit workflow").disabled).toBe(false)
    await setValue(ui.field("Název workflow"), "Přehled")
    expect(ui.button("Spustit workflow").disabled).toBe(true)
    expect(ui.host.textContent).toContain("Nejdřív ulož změny.")
  } finally { await ui.close() }
})

const canvasDefinition: WorkflowState["workflows"][number] = {
  id: "canvas", version: 1, revision: 3, name: "Canvas workflow", enabled: true,
  nodes: [
    { id: "first", pluginId: "sample", kind: "tool", export: "echo", input: { value: "{{input.message}}" } },
    { id: "second", pluginId: "sample", kind: "workflow", export: "nested", input: { value: "{{outputs.first.value}}", extra: "{{input.a}}", more: "{{input.b}}" }, configRefs: { region: "SERVICE_REGION" } }
  ],
  triggers: [{ id: "manual", kind: "manual", enabled: true }, { id: "nightly", kind: "cron", enabled: false, cron: "0 9 * * 1-5", timezone: "Europe/Prague" }]
}
const canvasState = (): WorkflowState => ({
  plugins: [plugin], mainWorkerId: "capable", workflows: [canvasDefinition],
  runs: [{ id: "run-1", workspaceId: "team", workerId: "capable", actorId: "owner", eventId: "event", triggerId: "manual", definition: canvasDefinition, plugins: [plugin], input: {}, createdAt: 1, updatedAt: 2, status: "interrupted" }]
})
// The open Workflows overlay can repeat a label the top-level automation canvas also uses (e.g. "Přiblížit"); look there first.
const scopeOf = (host: HTMLElement) => host.querySelector(".ac-overlay") ?? host
const pressed = (host: HTMLElement, label: string) => Array.from(scopeOf(host).querySelectorAll("button")).find(item => item.textContent === label)?.getAttribute("aria-pressed")
const byLabel = (host: HTMLElement, label: string) => {
  const result = scopeOf(host).querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)
  if (!result) throw new Error(`Missing ${label}`)
  return result
}
const press = async (host: HTMLElement, label: string) => act(async () => byLabel(host, label).click())

it("opens saved workflows on the canvas and new ones in the form, showing the actual draft", async () => {
  const ui = await mount(canvasState())
  try {
    const overview = ui.host.querySelector('section[aria-label="Canvas workflow"]')!
    expect([...overview.querySelectorAll(".wfc-node")].map(node => node.getAttribute("aria-label"))).toEqual([
      "Spouštěč 1: manual", "Spouštěč 2: nightly", "Krok 1: first", "Krok 2: second"
    ])
    await act(async () => overview.querySelector<HTMLButtonElement>('[aria-label="Krok 2: second"]')!.click())
    expect(pressed(ui.host, "Canvas")).toBe("true")
    expect(ui.host.querySelector('[role="region"][aria-label="Canvas workflow"]')).not.toBeNull()
    expect(() => ui.field("Název workflow")).toThrow()
    const first = byLabel(ui.host, "Krok 1: first")
    expect(first.textContent).toContain("sample/echo")
    expect(first.textContent).toContain("input.message")
    const second = byLabel(ui.host, "Krok 2: second")
    expect(second.textContent).toContain("outputs.first.value")
    expect(second.textContent).toContain("+1")
    expect(byLabel(ui.host, "Spouštěč 2: nightly").textContent).toContain("0 9 * * 1-5 · Europe/Prague")
    expect(byLabel(ui.host, "Spouštěč 2: nightly").textContent).toContain("Vypnuto")
    // Only run-level status exists: the output node reports the latest run, steps carry no execution state.
    expect(scopeOf(ui.host).querySelector('[role="group"][aria-label="Výstup workflow"]')!.textContent).toContain("Přerušeno")
    expect(first.textContent).not.toMatch(/Přerušeno|Probíhá|Dokončeno/)
    await ui.click("Formulář")
    expect(ui.field("Název workflow").value).toBe("Canvas workflow")
    await ui.click("Nové workflow")
    expect(pressed(ui.host, "Formulář")).toBe("true")
    expect(ui.field("Název workflow").value).toBe("Nové workflow")
  } finally { await ui.close() }
})

it("selects a canvas node, jumps to its form card and keeps one draft as the source of truth", async () => {
  const ui = await mount(canvasState())
  try {
    await ui.open("Canvas workflow")
    expect(ui.host.querySelector(".wfc-detail")!.textContent).toContain("Vyber spouštěč nebo krok")
    await press(ui.host, "Krok 2: second")
    expect(byLabel(ui.host, "Krok 2: second").getAttribute("aria-pressed")).toBe("true")
    const detail = ui.host.querySelector(".wfc-detail")!.textContent!
    expect(detail).toContain("sample/nested")
    expect(detail).toContain("region → SERVICE_REGION")
    expect(detail).toContain("Navazuje na")
    await setValue(ui.field("ID kroku 2"), "renamed")
    expect(byLabel(ui.host, "Krok 2: renamed")).toBeTruthy()
    await ui.click("Celý formulář")
    expect(pressed(ui.host, "Formulář")).toBe("true")
    expect(document.activeElement).toBe(ui.field("ID kroku 2"))
    await setValue(ui.field("Vstup kroku 2 JSON"), '{"value":"{{steps.first.value}}"}')
    await ui.click("Canvas")
    expect(byLabel(ui.host, "Krok 2: renamed")).toBeTruthy()
    expect(byLabel(ui.host, "Krok 2: renamed").textContent).toContain("steps.first.value")
    expect(ui.host.textContent).toContain("Neuložené změny")
    await press(ui.host, "Spouštěč 2: nightly")
    await ui.click("Celý formulář")
    expect(document.activeElement).toBe(ui.field("Typ spouštěče 2"))
    expect(ui.requests).toEqual([])
  } finally { await ui.close() }
})

it("lets read-only members browse the canvas while only editing stays disabled", async () => {
  const memberView: WorkspacesView = { ...view, account: { id: "member", name: "Member" }, workspaces: [{ ...view.workspaces[0]!, members: { owner: "owner", member: "member" } }] }
  const ui = await mount(canvasState(), memberView)
  try {
    await ui.open("Canvas workflow")
    expect(pressed(ui.host, "Canvas")).toBe("true")
    await press(ui.host, "Krok 1: first")
    expect(ui.host.querySelector(".wfc-detail")!.textContent).toContain("sample/echo")
    await press(ui.host, "Přiblížit")
    await ui.click("Zobrazit krok")
    expect(ui.field("ID kroku 1").closest("fieldset")!.disabled).toBe(true)
    expect(ui.button("Spustit workflow").disabled).toBe(false)
    expect(ui.requests).toEqual([])
  } finally { await ui.close() }
})

it("keeps canvas zoom inside its bounds and resets to 100 %", async () => {
  const ui = await mount(canvasState())
  try {
    await ui.open("Canvas workflow")
    const level = () => ui.host.querySelector("output")!.textContent
    expect(level()).toBe("100 %")
    for (let at = 0; at < 12; at += 1) await press(ui.host, "Přiblížit")
    expect(level()).toBe("200 %")
    expect(byLabel(ui.host, "Přiblížit").disabled).toBe(true)
    for (let at = 0; at < 20; at += 1) await press(ui.host, "Oddálit")
    expect(level()).toBe("25 %")
    expect(byLabel(ui.host, "Oddálit").disabled).toBe(true)
    await press(ui.host, "Přizpůsobit oknu")
    expect(Number.parseInt(level()!, 10)).toBeGreaterThanOrEqual(25)
    await press(ui.host, "Přiblížit")
    await press(ui.host, "Obnovit přiblížení na 100 %")
    expect(level()).toBe("100 %")
    const viewport = ui.host.querySelector<HTMLElement>('[role="region"][aria-label="Canvas workflow"]')!
    await act(async () => viewport.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true })))
    expect(level()).toBe("120 %")
    await act(async () => viewport.dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true })))
    expect(level()).toBe("100 %")
  } finally { await ui.close() }
})

it("shows empty and invalid drafts on the canvas without inventing nodes", async () => {
  const ui = await mount({ plugins: [plugin], mainWorkerId: "capable", workflows: [], runs: [] })
  try {
    await ui.click("Nové workflow")
    await act(async () => byLabel(ui.host, "Odebrat spouštěč 1").click())
    await ui.click("Canvas")
    expect(ui.host.textContent).toContain("Žádný spouštěč")
    expect(ui.host.textContent).toContain("Žádný krok")
    expect(ui.host.querySelectorAll("[data-wfc-item]").length).toBe(0)
    await ui.click("Formulář")
    await ui.click("Přidat krok")
    await setValue(ui.field("Vstup kroku 1 JSON"), "{")
    await ui.click("Canvas")
    expect(byLabel(ui.host, "Krok 1: step1").textContent).toContain("Neplatný JSON")
    await press(ui.host, "Krok 1: step1")
    expect(ui.host.querySelector(".wfc-detail")!.textContent).toContain("Vstup není platný JSON.")
    expect(ui.host.querySelector(".wfc-problem")!.textContent).toContain("Definice není platná")
  } finally { await ui.close() }
})

it("moves focus between canvas nodes with arrow keys", async () => {
  const ui = await mount(canvasState())
  try {
    await ui.open("Canvas workflow")
    const items = Array.from(ui.host.querySelectorAll<HTMLElement>("[data-wfc-item]"))
    expect(items.map(item => item.getAttribute("aria-label"))).toEqual(["Spouštěč 1: manual", "Spouštěč 2: nightly", "Krok 1: first", "Krok 2: second"])
    items[1]!.focus()
    await act(async () => items[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })))
    expect(document.activeElement).toBe(items[2])
    await press(ui.host, "Krok 1: first")
    await act(async () => items[2]!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })))
    expect(items[3]!.getAttribute("aria-pressed")).toBe("true")
    await press(ui.host, "Přejít na krok first")
    expect(items[2]!.getAttribute("aria-pressed")).toBe("true")
    expect(ui.host.querySelector(".wfc-detail")!.textContent).toContain("sample/echo")
    await press(ui.host, "Zavřít detail")
    expect(document.activeElement).toBe(items[2])
    expect(items[2]!.getAttribute("aria-pressed")).toBe("false")
  } finally { await ui.close() }
})

it("expands the same canvas into a large dialog and returns to the inline view", async () => {
  const ui = await mount(canvasState())
  try {
    await ui.open("Canvas workflow")
    await press(ui.host, "Krok 2: second")
    await press(ui.host, "Zvětšit canvas na celé okno")
    const dialog = ui.host.querySelector<HTMLDialogElement>("dialog.wfc-dialog")!
    expect(dialog.open).toBe(true)
    expect(ui.host.querySelectorAll('[role="region"][aria-label="Canvas workflow"]').length).toBe(1)
    expect(dialog.querySelector('[role="region"][aria-label="Canvas workflow"]')).not.toBeNull()
    expect(dialog.querySelector('[aria-label="Krok 2: second"]')!.getAttribute("aria-pressed")).toBe("true")
    await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Zavřít velké zobrazení"]')!.click())
    expect(ui.host.querySelector("dialog.wfc-dialog")).toBeNull()
    expect(byLabel(ui.host, "Krok 2: second").getAttribute("aria-pressed")).toBe("true")
  } finally { await ui.close() }
})
