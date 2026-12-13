import { claudeProviderOptions, codexDiscoveryOptions } from "./harness/settings.ts"
import type { ProviderSettings } from "../shared/provider-settings.ts"
import { createHarness } from "../core/harness/index.ts"
import { ClaudeHarness } from "../core/harness/providers/claude/index.ts"
import { CodexHarness } from "../core/harness/providers/codex/index.ts"
import { isRecord, str } from "../core/harness/providers/runtime.ts"
import type { HarnessId, ModelInfo } from "../shared/schema.ts"
import type { HarnessSection, HarnessView, NativeMessage } from "../shared/harness.ts"

export const harnessCapabilities = (provider: HarnessId): Readonly<Record<string, boolean>> =>
  createHarness(provider).commands.capabilities.run()

const text = (value: unknown): string => typeof value === "string" ? value : Array.isArray(value)
  ? value.filter(isRecord).map((part) => str(part.text) || (part.type === "image" ? "[Obrázek]" : "")).filter(Boolean).join("\n") : ""

export const nativeHistory = async (provider: HarnessId, cwd: string, id: string): Promise<ReadonlyArray<NativeMessage>> => {
  if (provider !== "claude") throw new Error("Provider nepodporuje historii sessions")
  const messages = await new ClaudeHarness().commands.sessionHistory.run({ id, options: { dir: cwd } })
  return messages.filter((message) => message.type !== "system" && !message.parent_tool_use_id).flatMap((message) => {
    const content = isRecord(message.message) ? text(message.message.content) : ""
    return content ? [{ id: message.uuid, role: message.type as "user" | "assistant", text: content }] : []
  })
}

/** Only displayable configuration is returned; credentials, env and raw SDK objects stay server-side. */
export const inspectHarness = async (provider: HarnessId, cwd: string, section: HarnessSection, sessionId?: string, settings?: ProviderSettings): Promise<Partial<HarnessView>> => {
  const claude = new ClaudeHarness().commands
  const codex = new CodexHarness().commands
  if (section === "sessions") {
    const sessions = await claude.listSessions.run({ dir: cwd })
    return { sessions: sessions.map((session) => ({ id: session.sessionId, title: session.customTitle || session.summary || session.firstPrompt || session.sessionId, updatedAt: session.lastModified })) }
  }
  if (section === "history") {
    if (!sessionId) return { history: [] }
    return { history: await nativeHistory(provider, cwd, sessionId) }
  }
  if (section === "models") {
    const models: ReadonlyArray<ModelInfo> = provider === "claude"
      ? (await claude.listModels.run({ cwd, options: claudeProviderOptions(settings) })).map((model) => ({ id: model.value, label: model.displayName, description: model.description, efforts: model.supportedEffortLevels ?? [] }))
      : await codex.listModels.run({ cwd, connection: codexDiscoveryOptions(settings) })
    return { models }
  }
  if (section === "skills") {
    const skills = provider === "claude" ? await claude.listSkills.run({ cwd, options: claudeProviderOptions(settings) }) : await codex.listSkills.run({ cwd, connection: codexDiscoveryOptions(settings) })
    return { skills: skills.map((skill) => ({ name: str(skill.name), description: str(skill.description) })) }
  }
  if (section === "mcp") {
    if (provider === "claude") return { mcps: (await claude.listMcpServers.run({ cwd, options: claudeProviderOptions(settings) })).map((mcp) => ({ name: mcp.name, status: mcp.status })) }
    const servers = await codex.listMcpServers.run({ cwd, connection: codexDiscoveryOptions(settings) })
    return { mcps: Object.entries(servers).map(([name, config]) => ({ name, status: isRecord(config) && config.enabled === false ? "vypnuto" : "nakonfigurováno" })) }
  }
  if (section === "configuration") {
    const raw = provider === "claude" ? (await claude.readConfiguration.run({ cwd })).effective : await codex.readConfiguration.run({ cwd, connection: codexDiscoveryOptions(settings) })
    const safe = isRecord(raw) ? raw : {}
    const keys = ["model", "model_reasoning_effort", "approval_policy", "sandbox_mode", "web_search", "effortLevel", "language", "outputStyle"]
    return { configuration: [{ name: "Pracovní adresář", value: cwd }, ...keys.flatMap((name) => {
      const value = safe[name]
      return typeof value === "string" || typeof value === "boolean" || typeof value === "number" ? [{ name, value: String(value) }] : []
    })] }
  }
  return {}
}

export const forkNativeSession = async (provider: HarnessId, cwd: string, sessionId: string): Promise<string> => {
  if (provider !== "claude") throw new Error("Provider nepodporuje větvení sessions")
  return (await new ClaudeHarness().commands.forkSession.run({ id: sessionId, options: { dir: cwd } })).sessionId
}
