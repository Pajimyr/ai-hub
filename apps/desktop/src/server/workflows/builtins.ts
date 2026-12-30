import { createStep } from "@mastra/core/workflows"
import { z } from "zod"
import { CORE_PLUGIN_ID, CORE_PLUGIN_SOURCE, type InstalledPlugin, type PluginManifest } from "../../shared/workflows.ts"
import type { PluginExports, PluginFactory } from "../../shared/plugin-sdk.ts"

export { CORE_PLUGIN_ID, CORE_PLUGIN_SOURCE }

const json: z.ZodType<unknown> = z.json()

const steps: NonNullable<PluginExports["steps"]> = {
  echo: createStep({
    id: "core-echo", inputSchema: json, outputSchema: json,
    execute: async ({ inputData }) => inputData
  }),
  text: createStep({
    id: "core-text",
    inputSchema: z.object({ value: z.string(), case: z.enum(["upper", "lower", "trim"]).optional() }),
    outputSchema: z.object({ value: z.string() }),
    execute: async ({ inputData }) => ({
      value: inputData.case === "upper" ? inputData.value.toUpperCase()
        : inputData.case === "lower" ? inputData.value.toLowerCase()
        : inputData.case === "trim" ? inputData.value.trim()
        : inputData.value
    })
  }),
  math: createStep({
    id: "core-math",
    inputSchema: z.object({ a: z.number(), b: z.number(), op: z.enum(["+", "-", "*", "/"]) }),
    outputSchema: z.object({ result: z.number() }),
    execute: async ({ inputData }) => {
      const { a, b, op } = inputData
      if (op === "/" && b === 0) throw new Error("Dělení nulou")
      return { result: op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : a / b }
    }
  }),
  condition: createStep({
    id: "core-condition",
    inputSchema: z.object({ value: json, equals: json, whenTrue: json, whenFalse: json }),
    outputSchema: json,
    execute: async ({ inputData }) =>
      JSON.stringify(inputData.value) === JSON.stringify(inputData.equals) ? inputData.whenTrue : inputData.whenFalse
  })
}

const manifest: PluginManifest = {
  apiVersion: 1, id: CORE_PLUGIN_ID, name: "Vestavěné bloky", entry: "builtin.mjs",
  exports: { tools: [], steps: Object.keys(steps), workflows: [], webhooks: [] }
}

/** Satisfies installedPluginSchema without ever touching Git; loadPlugins special-cases this id/source. */
export const CORE_PLUGIN: InstalledPlugin = {
  id: CORE_PLUGIN_ID, source: CORE_PLUGIN_SOURCE, revision: "0".repeat(40),
  manifest, installedAt: 0, installedBy: ""
}

export const createCorePlugin: PluginFactory = () => ({ tools: {}, steps, workflows: {}, webhooks: {} })

/** Always exposes the built-in plugin alongside a workspace's real installs, without persisting it to disk. */
export const withCorePlugin = (plugins: InstalledPlugin[] | undefined): InstalledPlugin[] => [CORE_PLUGIN, ...(plugins ?? []).filter(p => p.id !== CORE_PLUGIN_ID)]
