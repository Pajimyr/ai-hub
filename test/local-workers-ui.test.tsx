// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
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
    await act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent === "+ Lokální worker")!.click())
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
