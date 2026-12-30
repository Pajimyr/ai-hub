// @vitest-environment jsdom
import { act, StrictMode, useState } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import type { WorkspacesView } from "../src/shared/workspaces.ts"
import { AutomationPage } from "../src/web/AutomationPage.tsx"
import { SettingsModal } from "../src/web/SettingsModal.tsx"
import { WorkspaceContext } from "../src/web/workspace-context.ts"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const fill = async (element: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value)
    element.dispatchEvent(new Event("input", { bubbles: true }))
  })

it("protects pipeline drafts, keeps HTTP extensions and enabled state, and guides worker setup without another protocol", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true
    }
  })
  const pipeline = {
    id: "pipeline-one",
    name: "Triage",
    enabled: false,
    responsibleId: "owner",
    secret: "keep-secret",
    threadId: "",
    filterPath: "action",
    filterValue: "opened",
    keyPath: "issue.id",
    steps: [
      {
        kind: "http" as const,
        value: JSON.stringify({
          url: "https://example.test",
          method: "POST",
          headers: {},
          body: { keep: true },
          custom: "preserved"
        })
      }
    ]
  }
  const view: WorkspacesView = {
    account: { id: "owner", name: "Owner" },
    accounts: [{ id: "owner", name: "Owner" }],
    invitations: [],
    workers: [],
    runs: [],
    pipelines: [],
    workspaces: [
      {
        id: "team",
        name: "Team",
        kind: "server",
        members: { owner: "owner" },
        invitations: [],
        resources: { maxMode: "ask", mcps: [], skills: [], sources: [] },
        pipelines: [pipeline]
      }
    ]
  }
  const requests: Record<string, unknown>[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init?.body) return Response.json({ workflows: [], plugins: [], runs: [] })
      const request = JSON.parse(String(init?.body)) as Record<string, unknown>
      requests.push(request)
      return new Response(
        JSON.stringify(
          request.op === "worker"
            ? { id: "new-worker", token: "one-time-token" }
            : { ...(request.pipeline as object), id: pipeline.id }
        )
      )
    })
  )
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const onClose = vi.fn()
  const findButton = (text: string) => {
    const found = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.trim() === text)
    if (!found) throw new Error(`Missing button: ${text}`)
    return found
  }
  const click = async (text: string) => act(async () => findButton(text).click())

  function Automation() {
    const [dirty, setDirty] = useState(false)
    return <AutomationPage workspace="Team" dirty={dirty} onDirtyChange={setDirty} onBack={onClose} />
  }

  try {
    await act(async () =>
      root.render(
        <StrictMode>
          <WorkspaceContext
            value={{ view, workspace: view.workspaces[0], createRequested: false, now: 0, refresh: async () => {} }}
          >
            <Automation />
          </WorkspaceContext>
        </StrictMode>
      )
    )
    await click("Pipelines")
    await act(async () => host.querySelector<HTMLButtonElement>(".ws-item")!.click())
    await act(async () => host.querySelector<HTMLButtonElement>(".ws-step-open")!.click())
    await fill(host.querySelector<HTMLInputElement>(".ws-variable-field input")!, "https://example.test/changed")
    await click("Workflows")
    expect(host.querySelector("dialog h2")?.textContent).toBe("Zahodit změny?")
    await click("Zrušit")
    expect(onClose).not.toHaveBeenCalled()
    expect(host.querySelector(".ws-variable-field input")).not.toBeNull()
    await click("Použít krok")
    expect(requests).toEqual([])
    await click("Uložit pipeline")
    const saved = requests[0]?.pipeline as typeof pipeline
    expect(saved.enabled).toBe(false)
    expect(saved.secret).toBe("keep-secret")
    expect(JSON.parse(saved.steps[0]!.value)).toEqual({
      url: "https://example.test/changed",
      method: "POST",
      headers: {},
      body: { keep: true },
      custom: "preserved"
    })
    await act(async () => root.render(
      <WorkspaceContext value={{ view, workspace: view.workspaces[0], createRequested: false, now: 0, refresh: async () => {} }}>
        <SettingsModal
          settings={{
            defaultProvider: "claude",
            defaultModel: "demo-fast",
            defaultMode: "ask",
            systemPrompt: "",
            sendKey: "enter",
            theme: "system"
          }}
          harnesses={[]}
          projects={[]}
          threads={[]}
          approvals={{}}
          onSave={() => {}}
          onClose={onClose}
          onError={() => {}}
        />
      </WorkspaceContext>
    ))
    // Workers are device settings now, connected from the application group.
    await act(async () => host.querySelector<HTMLButtonElement>('.s-nav button[aria-label="Workery"]')!.click())
    await click("Vzdálené zařízení")
    const inputs = host.querySelectorAll<HTMLInputElement>("#worker-register input")
    await fill(inputs[0]!, "Laptop")
    await fill(inputs[1]!, "https://worker.example.test")
    await fill(inputs[2]!, "worker-generated-token")
    expect(inputs[2]!.type).toBe("password")
    expect(host.querySelector<HTMLTextAreaElement>(".ws-command")!.value).toContain("scripts/worker.sh | bash -s -- install")
    expect(host.querySelector<HTMLTextAreaElement>(".ws-command")!.value).not.toContain("AI_HUB_URL")
    await click("Skills")
    expect(host.querySelector("dialog dialog h2")?.textContent).toBe("Zahodit rozpracované změny?")
    await click("Zrušit")
    await act(async () => host.querySelector("#worker-register")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    expect(requests[1]).toEqual({ op: "worker", name: "Laptop", endpoint: "https://worker.example.test", token: "worker-generated-token" })
    expect(requests).toHaveLength(2)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal")
  }
})

it("changes the workspace permission limit and confirms full access while preserving resources", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true } })
  const workspace: WorkspacesView["workspaces"][number] = {
    id: "team", name: "Team", kind: "server", members: { owner: "owner" }, invitations: [], pipelines: [],
    resources: { maxMode: "ask", mcps: [{ name: "Tools", url: "https://example.test/mcp" }], skills: [], sources: [] }
  }
  const view: WorkspacesView = { account: { id: "owner", name: "Owner" }, accounts: [], invitations: [], workers: [], runs: [], pipelines: [], workspaces: [workspace] }
  const requests: Record<string, unknown>[] = []
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    return new Response("{}")
  }))
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const button = (text: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === text)!
  try {
    await act(async () => root.render(
      <WorkspaceContext value={{ view, workspace, createRequested: false, now: 0, refresh: async () => {} }}>
        <SettingsModal settings={{ defaultProvider: "claude", defaultModel: "default", defaultMode: "ask", systemPrompt: "", sendKey: "enter", theme: "dark" }} harnesses={[]} projects={[]} threads={[]} approvals={{}} initial="permissions" onSave={() => {}} onClose={() => {}} onError={() => {}} />
      </WorkspaceContext>
    ))
    // With the ceiling at "Ptát se", stronger default modes are locked and labelled.
    const locked = [...host.querySelectorAll<HTMLButtonElement>(".perm")].filter(item => item.disabled).map(item => item.querySelector(".pt")?.textContent)
    expect(locked).toEqual(["Úpravy bez ptaní", "Plný přístup"])
    expect(host.querySelectorAll(".perm-capped")).toHaveLength(2)
    await act(async () => button("Úpravy").click())
    expect(requests[0]).toEqual({ op: "resources", resources: { ...workspace.resources, maxMode: "auto-edit" } })
    await act(async () => button("Plný přístup").click())
    expect(requests).toHaveLength(1)
    expect(host.querySelector("dialog dialog h2")?.textContent).toBe("Povolit plný přístup?")
    await act(async () => button("Povolit").click())
    expect(requests[1]).toEqual({ op: "resources", resources: { ...workspace.resources, maxMode: "full" } })
  } finally {
    await act(async () => root.unmount())
    host.remove()
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal")
  }
})
