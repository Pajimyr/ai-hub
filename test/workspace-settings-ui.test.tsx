// @vitest-environment jsdom
import { act, StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import type { WorkspacesView } from "../src/shared/workspaces.ts"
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

  try {
    await act(async () =>
      root.render(
        <StrictMode>
          <WorkspaceContext
            value={{ view, workspace: view.workspaces[0], createRequested: false, now: 0, refresh: async () => {} }}
          >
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
              initial="automation"
              onSave={() => {}}
              onClose={onClose}
              onError={() => {}}
            />
          </WorkspaceContext>
        </StrictMode>
      )
    )
    await act(async () => host.querySelector<HTMLButtonElement>(".ws-item")!.click())
    await act(async () => host.querySelector<HTMLButtonElement>(".ws-step-open")!.click())
    await fill(host.querySelector<HTMLInputElement>(".ws-variable-field input")!, "https://example.test/changed")
    await click("Skills")
    expect(host.querySelector("dialog dialog h2")?.textContent).toBe("Zahodit rozpracované změny?")
    await act(async () => host.querySelector("dialog dialog")!.dispatchEvent(new Event("close")))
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
    await click("Workery")
    await click("+ Připojit zařízení")
    await fill(host.querySelector<HTMLInputElement>("#worker-register input")!, "Laptop")
    await act(async () =>
      host.querySelector("#worker-register")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    )
    expect(requests[1]).toEqual({ op: "worker", name: "Laptop" })
    const inputs = host.querySelectorAll<HTMLInputElement>(".ws-fields input")
    await fill(inputs[0]!, "https://hub.example.test")
    await fill(inputs[1]!, "/home/operator/my projects")
    expect(host.querySelector<HTMLTextAreaElement>(".ws-command")!.value).toContain(
      "AI_HUB_WORKER_TOKEN='one-time-token'"
    )
    expect(host.querySelector<HTMLTextAreaElement>(".ws-command")!.value).toContain("AI_HUB_WORKSPACES='team'")
    await click("Skills")
    expect(host.querySelector("dialog dialog h2")?.textContent).toBe("Zahodit rozpracované změny?")
    await click("Zrušit")
    await click("Příkaz mám uložený a spuštěný")
    expect(host.querySelector(".ws-wizard-steps [aria-current='step']")?.textContent).toContain("Schválení")
    expect(requests).toHaveLength(2)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal")
  }
})
