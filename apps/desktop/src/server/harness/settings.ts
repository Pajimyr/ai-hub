import { homedir } from "node:os"
import { findExecutable } from "../../core/harness/providers/claude/executable.ts"
import type { CodexOptions } from "@openai/codex-sdk"
import type { Options } from "@anthropic-ai/claude-agent-sdk"
import type { ProviderSettings } from "../../shared/provider-settings.ts"
import type { HarnessRuntimeInfo, ModelInfo } from "../../shared/schema.ts"

export const providerPath = (path: string) => path.replace(/^~(?=$|\/)/, homedir())
/** Binary for status probes. An outdated CLI is still probed so its version shows up. */
export const probeBinary = (id: "codex" | "claude") => {
  if (id !== "claude") return id
  try {
    return findExecutable(id) ?? id
  } catch {
    return id
  }
}
export const providerEnvironment = (settings?: ProviderSettings) => {
  const overrides = settings?.environment ?? {}
  return Object.fromEntries(Object.entries({ ...process.env, ...overrides }).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
}
export const codexProviderOptions = (settings?: ProviderSettings): CodexOptions => settings ? {
  codexPathOverride: providerPath(settings.binaryPath || "codex"),
  env: { ...providerEnvironment(settings), ...(settings.homePath ? { CODEX_HOME: providerPath(settings.homePath) } : {}) },
  configOverrides: [...settings.configOverrides]
} : { codexPathOverride: "codex" }
export const claudeProviderOptions = (settings?: ProviderSettings): Options => settings ? {
  ...(settings.binaryPath ? { pathToClaudeCodeExecutable: providerPath(settings.binaryPath) } : {}),
  env: { ...providerEnvironment(settings), ...(settings.homePath ? { CLAUDE_CONFIG_DIR: providerPath(settings.homePath) } : {}) },
  extraArgs: { ...settings.extraArgs }
} : {}
export const configuredProviderInfo = (info: HarnessRuntimeInfo, settings?: ProviderSettings, discoveredModels?: ReadonlyArray<ModelInfo>): HarnessRuntimeInfo => {
  if (discoveredModels) info = { ...info, models: discoveredModels }
  if (!settings) return info
  const models = new Map([...(info.models.length ? info.models : [{ id: "default", label: "Podle nastavení CLI", efforts: [] }]), ...settings.customModels].map(model => [model.id, model]))
  const order = settings.modelOrder
  return { ...info, name: settings.displayName.trim() || info.name,
    models: [...models.values()].filter(model => !settings.hiddenModels.includes(model.id)).toSorted((a, b) => {
      const favorite = Number(settings.favoriteModels.includes(b.id)) - Number(settings.favoriteModels.includes(a.id))
      return favorite || (order.includes(a.id) ? order.indexOf(a.id) : order.length) - (order.includes(b.id) ? order.indexOf(b.id) : order.length)
    }) }
}

export const checkProvider = async (id: "codex" | "claude", settings: ProviderSettings) => {
  const { execFile } = await import("node:child_process")
  const { promisify } = await import("node:util")
  const exec = promisify(execFile)
  const binary = providerPath(settings.binaryPath || probeBinary(id))
  const env = id === "codex" ? codexProviderOptions(settings).env : claudeProviderOptions(settings).env
  const options = { env: { ...env, NODE_ENV: process.env.NODE_ENV }, timeout: 10_000, maxBuffer: 1024 * 1024 }
  const version = await exec(binary, ["--version"], options).then(result => result.stdout.trim().split("\n")[0]!.slice(0, 100), () => "")
  const authenticated = version ? await exec(binary, id === "codex" ? ["login", "status"] : ["auth", "status"], options).then(() => true, () => false) : false
  const models = version ? await (id === "codex"
    ? (await import("./codex.ts")).readCodexModels(settings)
    : (await import("./claude.ts")).readClaudeModels(settings)) : []
  return { available: !!version, version, authenticated, models, checkedAt: Date.now() }
}

export const codexDiscoveryOptions = (settings?: ProviderSettings) => {
  const options = codexProviderOptions(settings)
  // Without a profile `options.env` is undefined; spawning with only NODE_ENV would drop PATH and fail with ENOENT.
  return { binaryPath: options.codexPathOverride, env: { ...(options.env ?? process.env), NODE_ENV: process.env.NODE_ENV }, configOverrides: options.configOverrides }
}
