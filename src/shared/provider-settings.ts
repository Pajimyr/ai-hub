import { Schema } from "effect"

export const ProviderSettings = Schema.Struct({
  displayName: Schema.String,
  binaryPath: Schema.String,
  homePath: Schema.String,
  environment: Schema.Record(Schema.String, Schema.String),
  customModels: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String, efforts: Schema.Array(Schema.String) })),
  hiddenModels: Schema.Array(Schema.String),
  favoriteModels: Schema.Array(Schema.String),
  modelOrder: Schema.Array(Schema.String),
  configOverrides: Schema.Array(Schema.String),
  extraArgs: Schema.Record(Schema.String, Schema.NullOr(Schema.String))
})
export type ProviderSettings = typeof ProviderSettings.Type
export const emptyProviderSettings = (): ProviderSettings => ({ displayName: "", binaryPath: "", homePath: "", environment: {}, customModels: [], hiddenModels: [], favoriteModels: [], modelOrder: [], configOverrides: [], extraArgs: {} })
export const MASKED_ENV = "••••••••"
export const publicProviderSettings = (settings: Record<string, ProviderSettings> = {}) =>
  Object.fromEntries(Object.entries(settings).map(([id, config]) => [id, { ...config, environment: Object.fromEntries(Object.keys(config.environment).map(name => [name, MASKED_ENV])) }]))
