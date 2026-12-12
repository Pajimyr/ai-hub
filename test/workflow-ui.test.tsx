// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import type { WorkflowState } from "../src/shared/workflows.ts"
import type { WorkspacesView } from "../src/shared/workspaces.ts"
import { WorkspaceContext } from "../src/web/workspace-context.ts"
import { WorkspaceSettings } from "../src/web/WorkspaceSettings.tsx"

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
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<WorkspaceContext value={{ workspace: currentView.workspaces[0], view: currentView, refresh: async () => {}, createRequested: false, now: 0 }}><WorkspaceSettings page="automation" onClose={() => {}} onDirtyChange={() => {}} /></WorkspaceContext>))
  const button = (text: string) => {
    const result = Array.from(host.querySelectorAll("button")).find(item => item.textContent?.trim() === text)
    if (!result) throw new Error(`Missing button ${text}`)
    return result
  }
  const click = async (text: string) => act(async () => button(text).click())
  const entry = (text: string) => {
    const result = Array.from(host.querySelectorAll("button")).find(candidate => candidate.textContent?.trim().startsWith(text))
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
