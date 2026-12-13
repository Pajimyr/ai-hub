import { createTool } from "@mastra/core/tools"
import { createStep, createWorkflow } from "@mastra/core/workflows"
import { z } from "zod"

/** @type {import('../../src/shared/plugin-sdk.ts').PluginFactory} */
export const createPlugin = (_context) => {
  const text = z.object({ text: z.string() })
  return {
    tools: {
      greet: createTool({
        id: "example-greet", description: "Greet the supplied name",
        inputSchema: z.object({ name: z.string() }), outputSchema: text,
        execute: async ({ name }) => ({ text: `Hello ${name}` })
      })
    },
    steps: {
      uppercase: createStep({
        id: "example-uppercase", inputSchema: text, outputSchema: text,
        execute: async ({ inputData, abortSignal }) => {
          abortSignal.throwIfAborted()
          return { text: inputData.text.toUpperCase() }
        }
      })
    },
    workflows: {
      suffix: createWorkflow({ id: "example-suffix", inputSchema: text, outputSchema: text,
        options: { autoRestartActiveRuns: false } })
        .then(createStep({ id: "example-add-suffix", inputSchema: text, outputSchema: text,
          execute: async ({ inputData }) => ({ text: `${inputData.text}!` }) }))
        .commit()
    },
    webhooks: { message: ({ body }) => z.object({ name: z.string() }).parse(body) }
  }
}
