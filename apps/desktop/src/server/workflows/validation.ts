import { CronExpressionParser } from "cron-parser"
import { validateWorkflowDefinition } from "../../shared/workflow-mapping.ts"
import { type InstalledPlugin, type WorkflowDefinition, type WorkflowTrigger } from "../../shared/workflows.ts"

export const nextCron = (trigger: WorkflowTrigger, after: Date) => {
  if (!trigger.cron || trigger.cron.trim().split(/\s+/).length !== 5) throw new Error("CRON vyžaduje pět polí")
  const timezone = trigger.timezone || "UTC"
  new Intl.DateTimeFormat("en", { timeZone: timezone }).format(after)
  return CronExpressionParser.parse(trigger.cron, { currentDate: after, tz: timezone }).next().toDate()
}
export function validateDefinition(value: unknown, plugins: InstalledPlugin[]): WorkflowDefinition {
  const definition = validateWorkflowDefinition(value, plugins)
  const ids = new Set<string>()
  for (const node of definition.nodes) {
    if (ids.has(node.id)) throw new Error(`Duplicitní krok ${node.id}`)
    ids.add(node.id)
    const kind = node.kind === "tool" ? "tools" : node.kind === "step" ? "steps" : "workflows"
    if (!plugins.find(plugin => plugin.id === node.pluginId)?.manifest.exports[kind].includes(node.export))
      throw new Error(`Neznámý export ${node.pluginId}/${node.export}`)
  }
  ids.clear()
  for (const trigger of definition.triggers) {
    if (ids.has(trigger.id)) throw new Error(`Duplicitní trigger ${trigger.id}`)
    ids.add(trigger.id)
    if (trigger.kind === "cron") nextCron(trigger, new Date())
    if (trigger.kind === "webhook" && trigger.auth !== "none" && !trigger.secretRef)
      throw new Error("Webhook vyžaduje secretRef nebo explicitní auth none")
    if (trigger.handler && !plugins.find(plugin => plugin.id === trigger.handler!.pluginId)?.manifest.exports.webhooks.includes(trigger.handler.export))
      throw new Error("Neznámý webhook handler")
  }
  return definition
}
