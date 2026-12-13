import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { interpolate, mapValues, type WorkspacesView } from "../src/shared/workspaces.ts"
import { WorkspaceContext } from "../src/web/workspace-context.ts"
import { WorkspaceSettings } from "../src/web/WorkspaceSettings.tsx"
import {
  httpFields,
  insertVariable,
  newStep,
  serializeHttp,
  validateVariablePath
} from "../src/web/workspace/model.ts"

const view: WorkspacesView = {
  account: { id: "owner", name: "Owner" },
  accounts: [{ id: "owner", name: "Owner" }],
  workspaces: [
    {
      id: "server",
      name: "Team",
      kind: "server",
      members: { owner: "owner" },
      invitations: [],
      resources: { maxMode: "ask", mcps: [], skills: [], sources: [] },
      pipelines: []
    }
  ],
  invitations: [],
  workers: [],
  runs: [],
  pipelines: []
}

describe("workspace settings", () => {
  it("renders each section inside the existing settings content without another dialog or section navigation", () => {
    for (const page of ["workspace", "members", "permissions", "mcps", "skills", "workers", "assignments", "automation"] as const) {
      const markup = renderToStaticMarkup(
        <WorkspaceContext
          value={{ view, workspace: view.workspaces[0], now: 0, refresh: async () => {}, createRequested: false }}
        >
          <WorkspaceSettings page={page} onClose={() => {}} onDirtyChange={() => {}} />
        </WorkspaceContext>
      )
      expect(markup).not.toContain("<dialog")
      // Only Automatizace splits into its Pipelines and Běhy tabs.
      if (page !== "automation") expect(markup).not.toContain("ws-tabs")
      expect(markup).toContain("workspace-settings")
    }
  })
  it("offers portable invitation entry on onboarding and does not render the former local invitation list", () => {
    const markup = renderToStaticMarkup(
      <WorkspaceContext
        value={{
          view: { ...view, workspaces: [], invitations: [{ id: "team", name: "Team" }] },
          workspace: undefined,
          now: 0,
          refresh: async () => {},
          createRequested: false
        }}
      >
        <WorkspaceSettings page="workspace" onClose={() => {}} onDirtyChange={() => {}} />
      </WorkspaceContext>
    )
    expect(markup).not.toContain("Pozvánka do Team")
    expect(markup).toContain('name="inviteCode"')
    expect(markup).toContain("Přijmout pozvánku")
    expect(markup).toContain("Vytvořit workspace")
  })
})

describe("pipeline editor", () => {
  it("inserts into the selected field range and keeps surrounding instructions", () => {
    const result = insertVariable("Before selected after", 7, 15, "event.issue.title")
    expect(result).toEqual({ value: "Before {{event.issue.title}} after", cursor: 28 })
    expect(interpolate(result.value, { event: { issue: { title: "A title" } } })).toBe("Before A title after")
  })
  it("rejects current and future outputs while allowing nested paths to earlier outputs", () => {
    expect(() => validateVariablePath("outputs.0.answer", 1)).not.toThrow()
    expect(() => validateVariablePath("outputs.1", 1)).toThrow("předchozího")
    expect(() => validateVariablePath("outputs.0", 0)).toThrow("předchozího")
    expect(() => insertVariable("", 0, 0, "event.issue.title}}evil")).toThrow()
  })
  it("round-trips an HTTP request with custom fields, a string body and templated headers", () => {
    const original = JSON.stringify({
      url: "https://example.test",
      method: "PATCH",
      headers: { authorization: "Bearer token" },
      body: "a string",
      custom: { keep: true }
    })
    const fields = httpFields(original)
    const serialized = serializeHttp(original, { ...fields, url: "https://example.test/{{event.issue.id}}" })
    expect(JSON.parse(serialized)).toEqual({ ...JSON.parse(original), url: "https://example.test/{{event.issue.id}}" })
  })
  it("preserves object bodies and typed output variables used by the existing runtime", () => {
    const serialized = serializeHttp(newStep("http").value, {
      url: "https://example.test",
      method: "POST",
      headers: "{}",
      body: '{"answer":"{{outputs.0}}"}'
    })
    expect(mapValues(JSON.parse(serialized), { outputs: [{ ok: true }] })).toEqual({
      url: "https://example.test",
      method: "POST",
      headers: {},
      body: { answer: { ok: true } }
    })
    expect(() => serializeHttp(serialized, { url: "x", method: "POST", headers: "[]", body: "{}" })).toThrow("Hlavičky")
    expect(() =>
      serializeHttp(serialized, { url: "x", method: "POST", headers: "{}", body: "unquoted text" })
    ).toThrow()
  })
})
