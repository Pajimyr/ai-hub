import type { HarnessRuntimeInfo, Settings } from "./schema.ts"

export function threadDefaults(settings: Settings | undefined, harnesses: readonly HarnessRuntimeInfo[]) {
  if (!settings) return undefined
  const preferred = harnesses.find(provider => provider.id === settings.defaultProvider && provider.available)
  const provider = preferred ?? harnesses.find(candidate => candidate.available)
  const model = preferred?.models.some(candidate => candidate.id === settings.defaultModel)
    ? settings.defaultModel
    : provider?.models[0]?.id
  return provider && model ? { provider: provider.id, model } : undefined
}
