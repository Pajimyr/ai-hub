import { codexProviderOptions, codexDiscoveryOptions } from "./settings.ts"
import { type ThreadOptions, type CodexOptions, type ThreadItem, type ThreadEvent } from "@openai/codex-sdk"
import { join } from "node:path"
import { CodexHarness } from "../../core/harness/providers/codex/index.ts"
import { homedir } from "node:os"
import type { CommandInfo, ModelInfo, PermissionMode, Question, ToolPart } from "../../shared/schema.ts"
import type { HarnessEvent, TurnRequest } from "./types.ts"
import { isRecord, str, truncate, withFiles, type JsonRecord } from "./util.ts"

export const codexModes: Record<PermissionMode, Pick<ThreadOptions, "approvalPolicy" | "sandboxMode">> = {
  plan: { approvalPolicy: "never", sandboxMode: "read-only" },
  ask: { approvalPolicy: "on-request", sandboxMode: "read-only" },
  "auto-edit": { approvalPolicy: "on-request", sandboxMode: "workspace-write" },
  full: { approvalPolicy: "never", sandboxMode: "danger-full-access" }
}

const toolStatus = (item: JsonRecord, finished: boolean): ToolPart["status"] => {
  if (item.status === "declined") return "denied"
  if (item.status === "failed" || (typeof item.exitCode === "number" && item.exitCode !== 0)) return "error"
  return finished ? "done" : "running"
}

const changesText = (changes: unknown) => {
  const list = Array.isArray(changes) ? changes.filter(isRecord) : []
  return {
    summary: list.map((c) => str(c.path)).join(", "),
    detail: truncate(list.map((c) => `${str(c.path)}\n${str(c.diff)}`).join("\n\n"))
  }
}

/** Turns an app-server thread item into a tool call, or nothing for text and bookkeeping. */
export const codexTool = (item: JsonRecord, finished: boolean): HarnessEvent | undefined => {
  const tool = (name: string, summary: string, rest: Partial<ToolPart> = {}): HarnessEvent => ({
    type: "tool",
    tool: { id: str(item.id), name, summary, status: toolStatus(item, finished), ...rest }
  })
  switch (item.type) {
    case "commandExecution":
      return tool("Příkaz", str(item.command).split("\n")[0] ?? "", {
        detail: truncate(str(item.command)),
        ...(typeof item.aggregatedOutput === "string" ? { output: truncate(item.aggregatedOutput) } : {})
      })
    case "fileChange": {
      const { detail, summary } = changesText(item.changes)
      return tool("Úprava souborů", summary, { detail })
    }
    case "mcpToolCall":
      return tool(`${str(item.server)}.${str(item.tool)}`, "", {
        detail: truncate(JSON.stringify(item.arguments, null, 2) ?? ""),
        ...(item.result || item.error
          ? { output: truncate(JSON.stringify(item.error ?? item.result, null, 2)) }
          : {})
      })
    case "webSearch":
      return tool("Hledání na webu", str(item.query))
    case "collabAgentToolCall":
      return tool("Podřízený agent", str(item.tool), { detail: truncate(str(item.prompt)) })
    default:
      return undefined
  }
}

const parseQuestions = (raw: unknown): ReadonlyArray<Question> =>
  (Array.isArray(raw) ? raw : []).filter(isRecord).map((q) => ({
    id: str(q.id),
    question: str(q.question),
    multiSelect: false,
    options: (Array.isArray(q.options) ? q.options : [])
      .filter(isRecord)
      .map((o) => ({ label: str(o.label), description: str(o.description) }))
  }))

/** Answers a request the app-server sends us. Returns undefined for unsupported methods. */
export const answerServerRequest = async (
  method: string,
  params: JsonRecord,
  request: Pick<TurnRequest, "ask">,
  items: ReadonlyMap<string, JsonRecord>
): Promise<unknown> => {
  if (method === "item/commandExecution/requestApproval") {
    const command = str(params.command)
    const decision = await request.ask({
      title: "Codex chce spustit příkaz",
      detail: [command, str(params.cwd) && `ve složce ${str(params.cwd)}`, str(params.reason)]
        .filter(Boolean)
        .join("\n\n"),
      canRemember: command !== "",
      ...(command ? { rememberKey: `cmd:${command}` } : {})
    })
    return { decision: decision.behavior === "deny" ? "decline" : "accept" }
  }
  if (method === "item/fileChange/requestApproval") {
    const item = items.get(str(params.itemId))
    const decision = await request.ask({
      title: "Codex chce upravit soubory",
      detail: [str(params.reason), item ? changesText(item.changes).detail : ""].filter(Boolean).join("\n\n"),
      canRemember: true,
      rememberKey: "fileChange"
    })
    return { decision: decision.behavior === "deny" ? "decline" : "accept" }
  }
  if (method === "item/permissions/requestApproval") {
    const permissions = isRecord(params.permissions) ? params.permissions : {}
    const decision = await request.ask({
      title: "Codex žádá o rozšířená oprávnění",
      detail: [str(params.reason), JSON.stringify(permissions, null, 2)].filter(Boolean).join("\n\n"),
      canRemember: false
    })
    const granted = Object.fromEntries(Object.entries(permissions).filter(([, value]) => value !== null))
    return { permissions: decision.behavior === "deny" ? {} : granted, scope: "turn" }
  }
  if (method === "mcpServer/elicitation/request") {
    const decision = await request.ask({
      title: `MCP server ${str(params.serverName)} žádá potvrzení`,
      detail: [str(params.message), str(params.url)].filter(Boolean).join("\n\n"),
      canRemember: false
    })
    const accepted = decision.behavior !== "deny"
    return { action: accepted ? "accept" : "decline", content: accepted ? {} : null, _meta: null }
  }
  if (method === "item/tool/requestUserInput") {
    const decision = await request.ask({
      title: "Codex se ptá",
      detail: "",
      canRemember: false,
      questions: parseQuestions(params.questions)
    })
    const answers = decision.behavior === "deny" ? {} : (decision.answers ?? {})
    return { answers: Object.fromEntries(Object.entries(answers).map(([id, a]) => [id, { answers: [a] }])) }
  }
  return undefined
}

export const listCodexCommands = async (cwd: string, settings?: import("../../shared/provider-settings.ts").ProviderSettings): Promise<ReadonlyArray<CommandInfo>> => {
  const skills = await new CodexHarness().commands.listSkills.run({ cwd, connection: codexDiscoveryOptions(settings) })
  return skills.map((skill) => ({ name: str(skill.name), description: str(skill.shortDescription) || str(skill.description), argumentHint: "" }))
}

/** Convert SDK items to the existing UI protocol. SDK text updates are cumulative. */
const sdkTool = (item: ThreadItem, finished: boolean): HarnessEvent | undefined => {
  if (item.type === "todo_list") return {
    type: "tool", tool: { id: item.id, name: "Plán", summary: "", status: finished ? "done" : "running",
      detail: item.items.map((todo) => `${todo.completed ? "[x]" : "[ ]"} ${todo.text}`).join("\n") }
  }
  const types: Record<string, string> = {
    command_execution: "commandExecution", file_change: "fileChange", mcp_tool_call: "mcpToolCall", web_search: "webSearch"
  }
  return codexTool({ ...item, type: types[item.type] ?? item.type,
    ...("aggregated_output" in item ? { aggregatedOutput: item.aggregated_output, exitCode: item.exit_code } : {})
  }, finished)
}

/** Execution belongs to the official SDK; app-server is only used for discovery. */
type CodexRunRequest = TurnRequest & {
  readonly resources?: {
    readonly mcps: ReadonlyArray<{ readonly name: string; readonly url: string }>
    readonly skills: ReadonlyArray<{ readonly name: string; readonly revision: string; readonly content: string }>
  }
  readonly skillsRoot?: string
}
type CodexRunResult = { status: "completed" } | { status: "interrupted" } | { status: "failed"; message: string }

export const runCodex = async (input: CodexRunRequest, harness = new CodexHarness()): Promise<CodexRunResult> => {
  const context = input
  if (context.signal.aborted) return { status: "interrupted" }
  try {
    const config: NonNullable<CodexOptions["config"]> = {}
    const instructions = input.instructions + (input.resources?.skills.map((skill) =>
      `\n<workspace-skill name="${skill.name}" revision="${skill.revision}"${input.skillsRoot ? ` directory="${join(input.skillsRoot, skill.name)}"` : ""}>\n${skill.content}\n</workspace-skill>`
    ).join("\n") ?? "")
    if (instructions) config.developer_instructions = instructions
    if (input.resources) {
      // Workspace resources replace inherited MCPs rather than adding to them.
      const inherited = await new CodexHarness().commands.listMcpServers.run({ cwd: input.cwd, signal: context.signal, connection: codexDiscoveryOptions(input.providerSettings) })
      config.mcp_servers = {
        ...Object.fromEntries(Object.keys(inherited).map((name) => [name, { enabled: false }])),
        ...Object.fromEntries(input.resources.mcps.map((mcp) => [mcp.name, { url: mcp.url, enabled: true }]))
      }
    }
    if (input.browserMcp) config.mcp_servers = {
      ...(config.mcp_servers as Record<string, unknown>),
      ai_hub_browser: { url: input.browserMcp.url, http_headers: { Authorization: `Bearer ${input.browserMcp.token}` }, enabled: true }
    }
    if (input.workflowsMcp) config.mcp_servers = {
      ...(config.mcp_servers as Record<string, unknown>),
      ai_hub_workflows: { url: input.workflowsMcp.url, http_headers: { Authorization: `Bearer ${input.workflowsMcp.token}` }, enabled: true }
    }
    if (context.signal.aborted) return { status: "interrupted" }
    const efforts: ReadonlyArray<string> = ["minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"]
    if (input.effort && !efforts.includes(input.effort)) return { status: "failed", message: `Codex: nepodporované úsilí ${input.effort}` }
    // Empty worker settings inherit native subscription authentication.
    const options: ThreadOptions = {
      workingDirectory: input.cwd, skipGitRepoCheck: true, ...codexModes[input.mode],
      ...(input.model === "default" ? {} : { model: input.model }),
      ...(input.effort ? { modelReasoningEffort: input.effort as ThreadOptions["modelReasoningEffort"] } : {})
    }
    const text = new Map<string, string>()
    const state = harness.state
    harness.commands.configure.run({ state, options: { ...codexProviderOptions(input.providerSettings), config } })
    if (input.resume) harness.commands.resumeSession.run({ state, id: input.resume, options })
    else harness.commands.startSession.run({ state, options })
    const consume = (event: ThreadEvent) => {
        if (event.type === "thread.started") context.emit({ type: "session", id: event.thread_id })
        else if (event.type === "turn.completed") {
          context.emit({ type: "usage", usage: { input: event.usage.input_tokens, cached: event.usage.cached_input_tokens, output: event.usage.output_tokens } })
        } else if (event.type === "item.started" || event.type === "item.updated" || event.type === "item.completed") {
          const item = event.item
          if (item.type === "agent_message" || item.type === "reasoning") {
            context.emit({ type: "activity", activity: item.type === "reasoning" ? "thinking" : "writing" })
            if (item.type === "agent_message") {
              const previous = text.get(item.id) ?? ""
              if (!item.text.startsWith(previous)) throw new Error("Codex: neočekávaná změna streamovaného textu")
              const delta = item.text.slice(previous.length)
              if (delta) context.emit({ type: "delta", block: item.id, text: delta })
              text.set(item.id, item.text)
            }
          } else {
            const tool = sdkTool(item, event.type === "item.completed")
            if (tool) { context.emit({ type: "activity", activity: "working" }); context.emit(tool) }
          }
        }
      }
    const unsubscribe = harness.commands.subscribeEvents.run({ state, listener: consume })
    const interrupt = () => harness.commands.interrupt.run(harness.state)
    context.signal.addEventListener("abort", interrupt, { once: true })
    try {
      if (context.signal.aborted) return { status: "interrupted" }
      harness.run()
      if (input.execution?.mode === "runTurn") {
        const result = await harness.commands.runTurn.run({ state,
          input: [{ type: "text", text: withFiles(input.prompt, input.files) }, ...input.files.filter((file) => file.mime.startsWith("image/")).map((file) => ({ type: "local_image" as const, path: file.path }))],
          options: input.execution.schema ? { outputSchema: input.execution.schema } : undefined
        })
        if (!context.signal.aborted) {
          const session = state.thread?.id
          if (session) consume({ type: "thread.started", thread_id: session })
          for (const item of result.items) consume({ type: "item.completed", item })
          if (!result.items.some((item) => item.type === "agent_message") && result.finalResponse) context.emit({ type: "delta", block: "result", text: result.finalResponse })
          if (result.usage) consume({ type: "turn.completed", usage: result.usage })
        }
      } else {
        harness.commands.prompt.run({ state, message: withFiles(input.prompt, input.files),
          images: input.files.filter((file) => file.mime.startsWith("image/")).map((file) => file.path)
        })
      }
      await harness.commands.wait.run(state)
      return context.signal.aborted ? { status: "interrupted" } : { status: "completed" }
    } finally { context.signal.removeEventListener("abort", interrupt); unsubscribe() }
  } catch (error) {
    return context.signal.aborted ? { status: "interrupted" } : {
      status: "failed", message: error instanceof Error ? error.message : String(error)
    }
  }
}

export const readCodexModels = (settings?: import("../../shared/provider-settings.ts").ProviderSettings): Promise<ReadonlyArray<ModelInfo>> =>
  new CodexHarness().commands.listModels.run({ cwd: homedir(), connection: codexDiscoveryOptions(settings) })

export const executeCodex = async (request: TurnRequest, harness = new CodexHarness()): Promise<void> => {
  const result = await runCodex(request, harness)
  if (result.status === "completed") request.emit({ type: "completed" })
  else if (result.status === "failed") request.emit({ type: "error", message: result.message })
  else if (!request.signal.aborted) throw new Error("Codex: tah byl přerušen")
}
