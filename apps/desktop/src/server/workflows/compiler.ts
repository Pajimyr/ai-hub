import { createWorkflow, createStep, cloneStep, cloneWorkflow, type AnyWorkflow } from "@mastra/core/workflows"
import { z } from "zod"
import type { WorkflowDefinition } from "../../shared/workflows.ts"
import { validateWorkflowDefinition, mapWorkflowInput } from "../../shared/workflow-mapping.ts"
export { validateWorkflowDefinition, mapWorkflowInput } from "../../shared/workflow-mapping.ts"
import { instantiatePlugin, type PluginRegistry } from "./plugins.ts"

/** This adapter builds native Mastra steps. Mastra owns execution, validation and snapshots. */
export async function compileWorkflow(definition: WorkflowDefinition, registry: PluginRegistry, workflowId = definition.id): Promise<{ workflow: AnyWorkflow }> {
  validateWorkflowDefinition(definition, [...registry.plugins.values()].map(plugin => plugin.installation))
  let workflow: AnyWorkflow = createWorkflow({
    id: workflowId, inputSchema: z.unknown(), outputSchema: z.unknown(),
    options: { validateInputs: true, autoRestartActiveRuns: false, shouldPersistSnapshot: () => true }
  })
  const previous: string[] = []
  for (const node of definition.nodes) {
    const plugin = registry.plugins.get(node.pluginId)!
    const config = Object.fromEntries(Object.entries(node.configRefs ?? {}).map(([alias, reference]) => {
      if (!Object.hasOwn(registry.context.config, reference)) throw new Error(`Worker configuration reference ${reference} is unavailable`)
      return [alias, registry.context.config[reference]]
    }))
    const exports = await instantiatePlugin(plugin, { ...registry.context, config })
    const earlier = [...previous]
    workflow = workflow.map(async ({ getInitData, getStepResultAsync }: { getInitData: () => unknown; getStepResultAsync: (id: string) => Promise<unknown> }) => {
      const outputs = Object.fromEntries(await Promise.all(earlier.map(async id => [id, await getStepResultAsync(id)])))
      return mapWorkflowInput(node.input, { input: getInitData(), outputs, steps: outputs })
    }, { id: `__map_${node.id}` })
    if (node.kind === "tool") workflow = workflow.then(cloneStep(createStep(exports.tools![node.export]!), { id: node.id }))
    else if (node.kind === "step") workflow = workflow.then(cloneStep(exports.steps![node.export]!, { id: node.id }))
    else workflow = workflow.then(cloneWorkflow(exports.workflows![node.export]!, { id: node.id }))
    previous.push(node.id)
  }
  return { workflow: workflow.commit() }
}
