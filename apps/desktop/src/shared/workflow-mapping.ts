import { workflowDefinitionSchema, type WorkflowDefinition, type InstalledPlugin } from "./workflows.ts"

const tokens = /\{\{\s*([\w.-]+)\s*\}\}/g
const visitStrings = (value: unknown, visit: (text: string) => void): void => {
  if (typeof value === "string") visit(value)
  else if (Array.isArray(value)) for (const item of value) visitStrings(item, visit)
  else if (value !== null && typeof value === "object") for (const item of Object.values(value)) visitStrings(item, visit)
}
export function workflowMappingIssue(input: unknown, previous: ReadonlySet<string>) {
  let issue: { kind: "reference"; path: string } | { kind: "syntax" } | undefined
  visitStrings(input, text => {
    if (issue) return
    for (const match of text.matchAll(tokens)) {
      const path = match[1]!
      const [scope, id] = path.split(".")
      if (scope === "input" || (["outputs", "steps"].includes(scope!) && id && previous.has(id))) continue
      issue = { kind: "reference", path }
      return
    }
    if (text.replace(tokens, "").includes("{{")) issue = { kind: "syntax" }
  })
  return issue
}

export function validateWorkflowDefinition(raw: unknown, plugins: InstalledPlugin[]): WorkflowDefinition {
  const definition = workflowDefinitionSchema.parse(raw)
  const previous = new Set<string>()
  for (const node of definition.nodes) {
    if (previous.has(node.id)) throw new Error(`Duplicate workflow node ID ${node.id}`)
    const plugin = plugins.find(candidate => candidate.id === node.pluginId)
    const kind = node.kind === "tool" ? "tools" : node.kind === "step" ? "steps" : "workflows"
    if (!plugin?.manifest.exports[kind].includes(node.export)) throw new Error(`Unknown ${node.kind} export ${node.pluginId}/${node.export}`)
    const issue = workflowMappingIssue(node.input, previous)
    if (issue?.kind === "reference") throw new Error(`Mapping ${issue.path} must reference input or a previous node output`)
    if (issue?.kind === "syntax") throw new Error("Invalid workflow mapping")
    previous.add(node.id)
  }
  const triggerIds = definition.triggers.map(trigger => trigger.id)
  if (new Set(triggerIds).size !== triggerIds.length) throw new Error("Duplicate trigger ID")
  for (const trigger of definition.triggers) if (trigger.handler && !plugins.find(plugin => plugin.id === trigger.handler!.pluginId)?.manifest.exports.webhooks.includes(trigger.handler.export))
    throw new Error("Unknown webhook handler export")
  return definition
}
const lookup = (context: unknown, path: string): unknown => {
  let value = context
  for (const key of path.split(".")) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) throw new Error(`Mapping path ${path} does not exist`)
    value = (value as Record<string, unknown>)[key]
  }
  return value
}
/** Mapping is data lookup only. No eval, expressions or executable code from JSON. */
export const mapWorkflowInput = (value: unknown, context: unknown): unknown => {
  if (typeof value === "string") {
    const exact = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(value)
    if (exact) return lookup(context, exact[1]!)
    return value.replace(tokens, (_, path: string) => {
      const mapped = lookup(context, path)
      return typeof mapped === "string" ? mapped : JSON.stringify(mapped)
    })
  }
  if (Array.isArray(value)) return value.map(item => mapWorkflowInput(item, context))
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapWorkflowInput(item, context)]))
  return value
}
