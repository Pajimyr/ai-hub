import { workflowDefinitionSchema, type InstalledPlugin, type WorkflowDefinition, type WorkflowNode, type WorkflowTrigger } from "../../shared/workflows.ts"
import { workflowMappingIssue } from "../../shared/workflow-mapping.ts"

/** Editable shape of a workflow: JSON inputs stay text and config aliases stay rows until they are saved. */
export interface ConfigRow { alias: string; ref: string }
export type NodeDraft = Omit<WorkflowNode, "input" | "configRefs"> & { inputText: string; config: ConfigRow[] }
export type TriggerDraft = Omit<WorkflowTrigger, "input"> & { inputText: string }
export type Draft = Omit<WorkflowDefinition, "nodes" | "triggers"> & { nodes: NodeDraft[]; triggers: TriggerDraft[] }

export function moveStep(nodes: NodeDraft[], from: number, to: number) {
  const moved = nodes[from]
  if (!moved || !nodes[to] || from === to) return nodes
  const next = [...nodes]
  next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}
export type ExportKind = WorkflowNode["kind"]
export interface ExportOption { key: string; pluginId: string; pluginName: string; kind: ExportKind; name: string }
export interface HandlerOption { key: string; pluginId: string; name: string }

export const kindLabel: Record<ExportKind, string> = { tool: "Nástroj", step: "Krok", workflow: "Workflow" }
export const triggerLabel: Record<WorkflowTrigger["kind"], string> = { manual: "Ruční spuštění", webhook: "Webhook", cron: "Plán (CRON)" }
export const runLabel: Record<string, string> = { queued: "Ve frontě", running: "Probíhá", success: "Dokončeno", failed: "Selhalo", cancelled: "Zrušeno", interrupted: "Přerušeno", suspended: "Pozastaveno" }
export const exportKey = (node: { pluginId: string; kind: string; export: string }) => `${node.pluginId}/${node.kind}/${node.export}`

export const draftFor = (definition: WorkflowDefinition): Draft => ({
  ...definition,
  nodes: definition.nodes.map(({ input, configRefs, ...node }) => ({
    ...node, inputText: JSON.stringify(input, null, 2),
    config: Object.entries(configRefs ?? {}).map(([alias, ref]) => ({ alias, ref }))
  })),
  triggers: definition.triggers.map(({ input, ...trigger }) => ({ ...trigger, inputText: JSON.stringify(input ?? {}, null, 2) }))
})
export const newDraft = (): Draft => draftFor({
  id: `workflow-${Date.now()}`, version: 1, revision: 1, name: "Nové workflow", enabled: true,
  nodes: [], triggers: [{ id: "manual", kind: "manual", enabled: true }]
})
const configRefs = (rows: ConfigRow[]) => {
  const filled = rows.filter(row => row.alias.trim() || row.ref.trim())
  return filled.length ? { configRefs: Object.fromEntries(filled.map(row => [row.alias.trim(), row.ref.trim()])) } : {}
}
/** Throws on invalid JSON or schema; call only after `validateDraft` found no issue. */
export const definitionFor = (draft: Draft) => workflowDefinitionSchema.parse({
  ...draft,
  nodes: draft.nodes.map(({ inputText, config, ...node }) => ({ ...node, input: JSON.parse(inputText) as unknown, ...configRefs(config) })),
  triggers: draft.triggers.map(({ inputText, ...trigger }) => ({ ...trigger, input: JSON.parse(inputText) as unknown }))
})

export const exportsOf = (plugins: InstalledPlugin[]): ExportOption[] => plugins.flatMap(plugin => (["tool", "step", "workflow"] as const).flatMap(kind => {
  const names = kind === "tool" ? plugin.manifest.exports.tools : kind === "step" ? plugin.manifest.exports.steps : plugin.manifest.exports.workflows
  return names.map(name => ({ key: `${plugin.id}/${kind}/${name}`, pluginId: plugin.id, pluginName: plugin.manifest.name, kind, name }))
}))
export const handlersOf = (plugins: InstalledPlugin[]): HandlerOption[] =>
  plugins.flatMap(plugin => plugin.manifest.exports.webhooks.map(name => ({ key: `${plugin.id}/${name}`, pluginId: plugin.id, name })))

export const plural = (count: number, forms: readonly [string, string, string]) => `${count} ${count === 1 ? forms[0] : count >= 2 && count <= 4 ? forms[1] : forms[2]}`
/** Readable workflow ID from a name: "Denní přehled" becomes "denni-prehled". */
export const slugFor = (text: string) => {
  const base = text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "")
  return !base ? "" : /^[a-z]/.test(base) ? base : `w-${base}`
}
/** True when `position` sits inside a JSON string, so a mapping can be inserted without extra quotes. */
export const insideString = (text: string, position: number) => {
  let open = false
  for (let at = 0; at < position; at += 1) {
    if (text[at] === "\\" && open) at += 1
    else if (text[at] === '"') open = !open
  }
  return open
}
export const parseJson = (text: string): { ok: true; value: unknown } | { ok: false } => {
  try { return { ok: true, value: JSON.parse(text) as unknown } } catch { return { ok: false } }
}

const put = (map: FieldErrors, index: number, key: string, message: string) => { (map[index] ??= {})[key] ??= message }
const idHint = "ID začíná písmenem a smí mít písmena, čísla, _ a - (nejvýše 80 znaků)."
export type FieldErrors = Record<number, Record<string, string>>
export interface Issues { name?: string; id?: string; general?: string; nodes: FieldErrors; triggers: FieldErrors; first: string }

export function validateDraft(draft: Draft, plugins: InstalledPlugin[], workflows: WorkflowDefinition[], editing: boolean): { issues: Issues; definition?: WorkflowDefinition } {
  const issues: Issues = { nodes: {}, triggers: {}, first: "" }
  const exportsNow = new Set(exportsOf(plugins).map(item => item.key))
  const handlers = new Set(handlersOf(plugins).map(item => item.key))
  if (!editing && workflows.some(definition => definition.id === draft.id)) issues.id = "Workflow s tímto ID už existuje."
  if (!draft.nodes.length) issues.general = "Přidej alespoň jeden krok."
  const nodeIds = new Set<string>()
  draft.nodes.forEach((node, index) => {
    const input = parseJson(node.inputText)
    if (!input.ok) put(issues.nodes, index, "input", "Vstup není platný JSON.")
    else {
      const mapping = workflowMappingIssue(input.value, nodeIds)
      if (mapping?.kind === "reference") put(issues.nodes, index, "input", `Mapování ${mapping.path} musí odkazovat na vstup nebo výstup předchozího kroku.`)
      if (mapping?.kind === "syntax") put(issues.nodes, index, "input", "Mapování vstupu není platné.")
    }
    if (nodeIds.has(node.id)) put(issues.nodes, index, "id", "Toto ID už používá jiný krok.")
    nodeIds.add(node.id)
    if (!exportsNow.has(exportKey(node))) put(issues.nodes, index, "export", "Export už není dostupný. Vyber jiný nebo znovu nainstaluj plugin.")
    const aliases = new Set<string>()
    node.config.forEach(row => {
      if (!row.alias.trim() || !row.ref.trim()) { if (row.alias.trim() || row.ref.trim()) put(issues.nodes, index, "config", "Vyplň alias i referenci, nebo řádek odeber.") }
      else if (aliases.has(row.alias.trim())) put(issues.nodes, index, "config", "Alias konfigurace se opakuje.")
      aliases.add(row.alias.trim())
    })
  })
  const triggerIds = new Set<string>()
  draft.triggers.forEach((trigger, index) => {
    if (!parseJson(trigger.inputText).ok) put(issues.triggers, index, "input", "Vstup není platný JSON.")
    if (triggerIds.has(trigger.id)) put(issues.triggers, index, "id", "Toto ID už používá jiný spouštěč.")
    triggerIds.add(trigger.id)
    if (trigger.kind === "cron") {
      if ((trigger.cron ?? "").trim().split(/\s+/).filter(Boolean).length !== 5) put(issues.triggers, index, "cron", "CRON vyžaduje pět polí: minuta hodina den měsíc den-v-týdnu.")
      try { void new Intl.DateTimeFormat("en", { timeZone: trigger.timezone || "UTC" }).format(0) } catch { put(issues.triggers, index, "timezone", "Neznámá časová zóna, např. Europe/Prague.") }
      if (!parseJson(trigger.inputText).ok) put(issues.triggers, index, "input", "Vstup není platný JSON.")
    }
    if (trigger.kind === "webhook") {
      if (trigger.auth !== "none" && !trigger.secretRef) put(issues.triggers, index, "secretRef", "Zadej název secretu, nebo zvol veřejný webhook bez ověření.")
      if (trigger.handler && !handlers.has(`${trigger.handler.pluginId}/${trigger.handler.export}`)) put(issues.triggers, index, "handler", "Handler už není dostupný.")
    }
  })
  const own = Object.keys(issues.nodes).length + Object.keys(issues.triggers).length + Number(Boolean(issues.id || issues.general))
  let definition: WorkflowDefinition | undefined
  const inputIssue = draft.nodes.some((_, index) => issues.nodes[index]?.input) || draft.triggers.some((_, index) => issues.triggers[index]?.input)
  if (!inputIssue) {
    const parsed = workflowDefinitionSchema.safeParse({
      ...draft,
      nodes: draft.nodes.map(({ inputText, config, ...node }) => ({ ...node, input: JSON.parse(inputText) as unknown, ...configRefs(config) })),
      triggers: draft.triggers.map(({ inputText, ...trigger }) => ({ ...trigger, input: JSON.parse(inputText) as unknown }))
    })
    if (parsed.success) { if (!own) definition = parsed.data }
    else for (const issue of parsed.error.issues) {
      const [scope, index, key] = issue.path
      if (scope === "name") issues.name ??= "Název je povinný (nejvýše 100 znaků)."
      else if (scope === "id") issues.id ??= idHint
      else if (scope === "nodes" && typeof index === "number") put(issues.nodes, index, key === "id" ? "id" : String(key ?? "node"), key === "id" ? idHint : issue.message)
      else if (scope === "triggers" && typeof index === "number") put(issues.triggers, index, String(key ?? "trigger"), key === "id" || key === "secretRef" ? idHint : issue.message)
      else if (scope === "nodes") issues.general ??= "Přidej alespoň jeden krok (nejvýše 50)."
      else issues.general ??= issue.message
    }
  }
  const lines: string[] = []
  if (issues.name) lines.push(issues.name)
  if (issues.id) lines.push(issues.id)
  if (issues.general) lines.push(issues.general)
  draft.nodes.forEach((_, index) => { for (const message of Object.values(issues.nodes[index] ?? {})) lines.push(`Krok ${index + 1}: ${message}`) })
  draft.triggers.forEach((_, index) => { for (const message of Object.values(issues.triggers[index] ?? {})) lines.push(`Spouštěč ${index + 1}: ${message}`) })
  issues.first = lines[0] ?? ""
  return definition ? { issues, definition } : { issues }
}
