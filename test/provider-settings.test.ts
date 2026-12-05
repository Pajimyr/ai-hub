import { describe, expect, it } from "vitest"
import { emptyProviderSettings, MASKED_ENV, publicProviderSettings } from "../src/shared/provider-settings.ts"
import { validateProviderSettings } from "../src/server/workspaces/provider-settings.ts"
import { claudeProviderOptions, codexProviderOptions, configuredProviderInfo } from "../src/server/harness/settings.ts"
import { fixtureRuntime } from "./fixtures/harness.ts"

describe("worker provider settings", () => {
  it("passes per-worker executable, home, environment and arguments to official SDK options without changing process auth", () => {
    const before = process.env.CODEX_HOME
    const config = { ...emptyProviderSettings(), binaryPath: "/opt/my CLI", homePath: "/home/other-account", environment: { CUSTOM: "value" }, configOverrides: ['model_provider="custom"'], extraArgs: { chrome: null } }
    expect(codexProviderOptions(config)).toMatchObject({ codexPathOverride: config.binaryPath, env: { CODEX_HOME: config.homePath, CUSTOM: "value", PATH: process.env.PATH }, configOverrides: config.configOverrides })
    expect(claudeProviderOptions(config)).toMatchObject({ pathToClaudeCodeExecutable: config.binaryPath, env: { CLAUDE_CONFIG_DIR: config.homePath, CUSTOM: "value" }, extraArgs: { chrome: null } })
    expect(process.env.CODEX_HOME).toBe(before)
    expect(codexProviderOptions()).toEqual({})
    expect(claudeProviderOptions()).toEqual({})
  })
  it("masks saved environment values and preserves or removes them on edit", () => {
    const previous = { ...emptyProviderSettings(), environment: { API_KEY: "secret-example", REMOVE_ME: "old" } }
    const masked = publicProviderSettings({ codex: previous })
    expect(JSON.stringify(masked)).not.toContain("secret-example")
    expect(masked.codex!.environment.API_KEY).toBe(MASKED_ENV)
    const updated = validateProviderSettings({ ...masked.codex!, environment: { API_KEY: MASKED_ENV, NEW: "new" } }, previous)
    expect(updated.environment).toEqual({ API_KEY: "secret-example", NEW: "new" })
  })
  it("changes offered models using custom models, hidden models, favorites and order", () => {
    const config = { ...emptyProviderSettings(), displayName: "Personal account", customModels: [{ id: "custom", label: "Custom", efforts: ["high"] }], hiddenModels: ["demo-fast"], favoriteModels: ["custom"], modelOrder: ["demo-slow", "default"] }
    const info = configuredProviderInfo(fixtureRuntime.infos[0]!, config)
    expect(info.name).toBe("Personal account")
    expect(info.models.map(model => model.id)).toEqual(["custom", "demo-slow", "default"])
  })
  it("rejects arguments which could replace workspace permissions, MCP or instructions", () => {
    expect(() => validateProviderSettings({ ...emptyProviderSettings(), extraArgs: { "permission-mode": "bypassPermissions" } })).toThrow("Nepodporovaný")
    expect(() => validateProviderSettings({ ...emptyProviderSettings(), configOverrides: ['mcp_servers.other.url="https://other.example"'] })).toThrow("workspace")
    expect(() => validateProviderSettings({ ...emptyProviderSettings(), environment: { "BAD-NAME": "test" } })).toThrow("proměnná")
  })
})

it("persists a configured worker and only publishes masked environment values", async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  const { WorkspaceHub } = await import("../src/server/workspaces/hub.ts")
  const dir = mkdtempSync(join(tmpdir(), "ai-hub-providers-"))
  const binary = join(dir, "fake codex")
  writeFileSync(binary, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo fixture-cli-1; exit 0; fi\n[ "$PROFILE_FIXTURE" = "fixture-value" ]\n', { mode: 0o700 })
  let captured: unknown
  const hub = new WorkspaceHub(dir, "token", { ...fixtureRuntime, execute: async (_id, request) => { captured = request.providerSettings } })
  try {
    const worker = hub.view("owner").workers.find(item => item.local)!
    const config = { ...emptyProviderSettings(), binaryPath: binary, environment: { PROFILE_FIXTURE: "fixture-value" } }
    expect(await hub.configureWorkerProvider("local", "owner", worker.id, "claude", config)).toMatchObject({ available: true, authenticated: true })
    const published = hub.view("owner").workers.find(item => item.id === worker.id)!
    expect(JSON.stringify(published)).not.toContain("fixture-value")
    await hub.localWorkers.execute("local", "claude", { model: "default", cwd: dir, prompt: "test", instructions: "", mode: "ask", effort: undefined, resume: undefined, files: [], signal: new AbortController().signal, emit: () => {}, ask: async () => ({ behavior: "deny" }) })
    expect(captured).toMatchObject(config)
    const reopened = new WorkspaceHub(dir, "token", fixtureRuntime)
    expect(reopened.broker.disk.value.workers.find(item => item.id === worker.id)?.providerSettings?.claude).toMatchObject(config)
    await reopened.close()
  } finally { await hub.close(); rmSync(dir, { recursive: true, force: true }) }
})
