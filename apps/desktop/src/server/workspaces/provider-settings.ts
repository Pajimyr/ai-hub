import { isAbsolute } from "node:path"
import { MASKED_ENV, type ProviderSettings } from "../../shared/provider-settings.ts"
import { providerPath } from "../harness/settings.ts"

export const validateProviderSettings = (settings: ProviderSettings, previous?: ProviderSettings): ProviderSettings => {
  for (const path of [settings.binaryPath, settings.homePath])
    if (path.includes("\0") || (path.includes("/") && !isAbsolute(providerPath(path)))) throw new Error("Cesty musí být absolutní nebo začínat ~/; CLI může být také název v PATH")
  if (settings.displayName.length > 100) throw new Error("Název může mít nejvýš 100 znaků")
  if (settings.customModels.some(model => !model.id.trim() || !model.label.trim()) || new Set(settings.customModels.map(model => model.id)).size !== settings.customModels.length) throw new Error("Vlastní modely musí mít jedinečné ID a název")
  const environment: Record<string, string> = {}
  for (const [name, value] of Object.entries(settings.environment)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || value.includes("\0")) throw new Error("Neplatná proměnná prostředí")
    if (value === MASKED_ENV) {
      if (previous?.environment[name] !== undefined) environment[name] = previous.environment[name]
    } else environment[name] = value
  }
  const allowedArgs = new Set(["chrome", "no-chrome", "debug", "debug-file", "max-budget-usd", "max-turns", "fallback-model"])
  if (Object.keys(settings.extraArgs).some(key => !allowedArgs.has(key))) throw new Error("Nepodporovaný argument Claude. Povoleno: chrome, no-chrome, debug, debug-file, max-budget-usd, max-turns, fallback-model")
  if (settings.configOverrides.filter(value => value.trim()).some(value => !/^[\w.]+\s*=/.test(value) || /^(approval_policy|sandbox_mode|sandbox_workspace_write|mcp_servers|developer_instructions|system_prompt)(\.|\s*=)/.test(value.trim()))) throw new Error("Codex override nesmí měnit oprávnění, MCP ani instrukce workspace")
  return structuredClone({ ...settings, environment, configOverrides: settings.configOverrides.map(value => value.trim()).filter(Boolean), modelOrder: settings.modelOrder.filter(Boolean), customModels: settings.customModels.map(model => ({ ...model, efforts: model.efforts.filter(Boolean) })) })
}
