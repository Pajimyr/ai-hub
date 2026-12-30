// @vitest-environment jsdom
import { act, StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import type { ResourceConfig, Workspace } from "../src/shared/workspaces.ts"
import { WorkspaceSkills } from "../src/web/workspace/Skills.tsx"
import { WorkspaceControlsContext, type WorkspaceControls } from "../src/web/workspace/shared.tsx"

afterEach(() => {
  vi.unstubAllGlobals()
})

it("keeps preview independent of checkbox selection and retries only unfinished installations in StrictMode", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const source = "https://github.com/example/skills"
  const skills: ResourceConfig["skills"] = ["alpha", "beta", "existing"].map((name) => ({
    name,
    source,
    revision: "revision-one",
    content: `# ${name}`
  }))
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(skills)))
  )
  const workspace: Workspace = {
    id: "team",
    name: "Team",
    kind: "server",
    members: { owner: "owner" },
    invitations: [],
    pipelines: [],
    resources: { maxMode: "ask", mcps: [], sources: [source], skills: [skills[2]!] }
  }
  const installed: string[] = []
  const errors: string[] = []
  let fail = true
  const controls: WorkspaceControls = {
    workspace,
    now: 0,
    createRequested: false,
    navigate: () => {},
    owner: true,
    manager: true,
    busy: false,
    view: {
      account: { id: "owner", name: "Owner" },
      accounts: [],
      workspaces: [workspace],
      invitations: [],
      workers: [],
      runs: [],
      pipelines: []
    },
    refresh: async () => {},
    resources: async () => {},
    confirm: () => {},
    onClose: () => {},
    onDirtyChange: () => {},
    action: async <T,>(op: string, fields: Record<string, unknown> = {}): Promise<T> => {
      expect(op).toBe("install")
      expect(fields.revision).toBe("revision-one")
      if (fields.skillName === "beta" && fail) {
        fail = false
        throw new Error("Temporary failure")
      }
      installed.push(String(fields.skillName))
      return undefined as T
    },
    run: async (task) => {
      try {
        await task()
        return true
      } catch (cause) {
        errors.push(String(cause))
        return false
      }
    }
  }
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const button = (text: string) => {
    const found = Array.from(host.querySelectorAll("button")).find((element) => element.textContent?.trim() === text)
    if (!found) throw new Error(`Missing button: ${text}`)
    return found
  }
  const checkbox = (name: string) => {
    const found = host.querySelector<HTMLInputElement>(`input[aria-label="Vybrat ${name} k instalaci"]`)
    if (!found) throw new Error(`Missing checkbox: ${name}`)
    return found
  }
  try {
    await act(async () =>
      root.render(
        <StrictMode>
          <WorkspaceControlsContext value={controls}>
            <WorkspaceSkills />
          </WorkspaceControlsContext>
        </StrictMode>
      )
    )
    await act(async () => button("Katalogy 1").click())
    await act(async () => host.querySelector<HTMLButtonElement>(".ws-repo-row .ws-item")!.click())
    await act(async () => host.querySelector<HTMLButtonElement>(".ws-skill-row .ws-item")!.click())
    expect(button("Instalovat vybrané (0)").disabled).toBe(true)
    expect(host.querySelector("h2")?.textContent).toBe("alpha")
    expect(checkbox("existing").disabled).toBe(true)
    await act(async () => checkbox("alpha").click())
    await act(async () => checkbox("beta").click())
    expect(checkbox("alpha").checked).toBe(true)
    expect(checkbox("beta").checked).toBe(true)
    expect(host.querySelector("h2")?.textContent).toBe("alpha")
    await act(async () => button("Instalovat vybrané (2)").click())
    expect(installed).toEqual(["alpha"])
    expect(errors[0]).toContain("Nainstalováno 1 z 2")
    expect(checkbox("alpha").disabled).toBe(true)
    expect(checkbox("beta").checked).toBe(true)
    await act(async () => button("Instalovat vybrané (1)").click())
    expect(installed).toEqual(["alpha", "beta"])
    expect(button("Instalovat vybrané (0)").disabled).toBe(true)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
