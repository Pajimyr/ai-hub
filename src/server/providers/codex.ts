import { Codex, type ThreadOptions, type CodexOptions, type ThreadItem } from "@openai/codex-sdk"
import { join } from "node:path"
import { CodexHarness } from "../../core/harness/providers/codex/index.ts"
import { spawn } from "node:child_process"
import { homedir } from "node:os"
import { createInterface } from "node:readline"
import type { CommandInfo, ModelInfo, PermissionMode, Question, ToolPart } from "../../shared/schema.ts"
import type { Harness, HarnessContext, HarnessEvent, HarnessInput, HarnessResult } from "../../core/harness/harness.ts"
import type { Provider } from "./types.ts"
import { isRecord, killTree, num, str, truncate, withFiles, type JsonRecord } from "./util.ts"

export const codexModes: Record<PermissionMode, Pick<ThreadOptions, "approvalPolicy" | "sandboxMode">> = {
  plan: { approvalPolicy: "never", sandboxMode: "read-only" },
  ask: { approvalPolicy: "untrusted", sandboxMode: "workspace-write" },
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
  request: Pick<HarnessContext, "ask">,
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

interface Handlers {
  readonly notification: (method: string, params: JsonRecord) => void
  /** Returns undefined for requests we do not support. */
  readonly serverRequest: (method: string, params: JsonRecord) => Promise<unknown>
  readonly failed: (error: Error) => void
}

/** A `codex app-server` process speaking JSON lines over stdio. */
const connect = (cwd: string, handlers: Handlers) => {
  const child = spawn("codex", ["app-server"], { cwd, detached: true, stdio: ["pipe", "pipe", "pipe"] })

  let stderr = ""
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-2000)
  })
  child.stdin.on("error", () => {})

  const send = (message: unknown) => {
    if (child.stdin.writable) child.stdin.write(`${JSON.stringify(message)}\n`)
  }
  let nextId = 0
  const pending = new Map<number, { resolve: (value: JsonRecord) => void; reject: (error: Error) => void }>()
  const call = (method: string, params: unknown) =>
    new Promise<JsonRecord>((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject })
      send({ id, method, params })
    })

  createInterface({ input: child.stdout }).on("line", (line) => {
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (!isRecord(message)) return
    const params = isRecord(message.params) ? message.params : {}
    if (typeof message.method === "string") {
      if (message.id === undefined) return handlers.notification(message.method, params)
      const id = message.id
      void handlers.serverRequest(message.method, params).then(
        (result) =>
          send(result === undefined ? { id, error: { code: -32601, message: "Unsupported" } } : { id, result }),
        () => send({ id, error: { code: -32603, message: "Failed" } })
      )
      return
    }
    const waiting = pending.get(num(message.id))
    if (!waiting) return
    pending.delete(num(message.id))
    if (isRecord(message.error)) waiting.reject(new Error(str(message.error.message)))
    else waiting.resolve(isRecord(message.result) ? message.result : {})
  })

  const fail = (reason: string) => {
    const error = new Error([reason, stderr.trim()].filter(Boolean).join("\n"))
    for (const waiting of pending.values()) waiting.reject(error)
    pending.clear()
    handlers.failed(error)
  }
  child.on("error", (error) => fail(error.message))
  child.on("exit", (code) => fail(`codex app-server skončil (kód ${code})`))

  let stopped: Promise<void> | undefined
  return {
    call,
    stop: () => (stopped ??= killTree(child)),
    initialize: async () => {
      await call("initialize", {
        clientInfo: { name: "ai-hub", title: "ai-hub", version: "0.1.0" },
        capabilities: null
      })
      send({ method: "initialized" })
    }
  }
}

type Connection = ReturnType<typeof connect>

const listSkills = async (connection: Connection, cwd: string): Promise<ReadonlyArray<JsonRecord>> => {
  const result = await connection.call("skills/list", { cwds: [cwd] })
  const entry = Array.isArray(result.data) ? result.data.find(isRecord) : undefined
  const skills = entry && Array.isArray(entry.skills) ? entry.skills : []
  return skills.filter(isRecord).filter((skill) => skill.enabled !== false)
}

/** Slash commands that exist in the Codex TUI and have an app-server equivalent. */

export const listCodexCommands = async (cwd: string): Promise<ReadonlyArray<CommandInfo>> => {
  const connection = connect(cwd, { notification: () => {}, serverRequest: async () => undefined, failed: () => {} })
  try {
    await connection.initialize()
    const skills = await listSkills(connection, cwd)
    return skills.map((s) => ({ name: str(s.name), description: str(s.shortDescription) || str(s.description), argumentHint: "" }))
  } finally {
    await connection.stop()
  }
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
export const runCodex = async (input: HarnessInput, context: HarnessContext): Promise<HarnessResult> => {
  if (context.signal.aborted) return { status: "interrupted" }
  try {
    const config: NonNullable<CodexOptions["config"]> = {}
    const instructions = input.instructions + (input.resources?.skills.map((skill) =>
      `\n<workspace-skill name="${skill.name}" revision="${skill.revision}"${input.skillsRoot ? ` directory="${join(input.skillsRoot, skill.name)}"` : ""}>\n${skill.content}\n</workspace-skill>`
    ).join("\n") ?? "")
    if (instructions) config.developer_instructions = instructions
    if (input.resources) {
      // Workspace resources replace inherited MCPs rather than adding to them.
      const discovery = connect(input.cwd, { notification: () => {}, serverRequest: async () => undefined, failed: () => {} })
      const stopDiscovery = () => { void discovery.stop() }
      const timeout = setTimeout(stopDiscovery, 15_000)
      context.signal.addEventListener("abort", stopDiscovery, { once: true })
      try {
        if (context.signal.aborted) return { status: "interrupted" }
        await discovery.initialize()
        const effective = await discovery.call("config/read", { cwd: input.cwd, includeLayers: false })
        const inherited = isRecord(effective.config) && isRecord(effective.config.mcp_servers) ? effective.config.mcp_servers : {}
        config.mcp_servers = {
          ...Object.fromEntries(Object.keys(inherited).map((name) => [name, { enabled: false }])),
          ...Object.fromEntries(input.resources.mcps.map((mcp) => [mcp.name, { url: mcp.url, enabled: true }]))
        }
      } finally {
        clearTimeout(timeout)
        context.signal.removeEventListener("abort", stopDiscovery)
        await discovery.stop()
      }
    }
    if (context.signal.aborted) return { status: "interrupted" }
    const efforts: ReadonlyArray<string> = ["minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"]
    if (input.effort && !efforts.includes(input.effort)) return { status: "failed", message: `Codex: nepodporované úsilí ${input.effort}` }
    // Do not set apiKey, env or CODEX_HOME: preserve native subscription auth and config.
    const codex = new Codex({ config })
    const options: ThreadOptions = {
      workingDirectory: input.cwd, skipGitRepoCheck: true, ...codexModes[input.mode],
      ...(input.model === "default" ? {} : { model: input.model }),
      ...(input.effort ? { modelReasoningEffort: input.effort as ThreadOptions["modelReasoningEffort"] } : {})
    }
    const thread = input.resume ? codex.resumeThread(input.resume, options) : codex.startThread(options)
    const { events } = await thread.runStreamed([
      { type: "text", text: withFiles(input.prompt, input.files) },
      ...input.files.filter((file) => file.mime.startsWith("image/")).map((file) => ({ type: "local_image" as const, path: file.path }))
    ], { signal: context.signal })
    const text = new Map<string, string>()
    let completed = false
    for await (const event of events) {
      if (context.signal.aborted) return { status: "interrupted" }
      if (event.type === "thread.started") context.emit({ type: "session", id: event.thread_id })
      else if (event.type === "turn.completed") {
        context.emit({ type: "usage", usage: { input: event.usage.input_tokens, cached: event.usage.cached_input_tokens, output: event.usage.output_tokens } })
        completed = true
      } else if (event.type === "turn.failed" || event.type === "error") {
        return { status: "failed", message: event.type === "error" ? event.message : event.error.message }
      } else if (event.type === "item.started" || event.type === "item.updated" || event.type === "item.completed") {
        const item = event.item
        if (item.type === "agent_message" || item.type === "reasoning") {
          context.emit({ type: "activity", activity: item.type === "reasoning" ? "thinking" : "writing" })
          if (item.type === "agent_message") {
            const previous = text.get(item.id) ?? ""
            if (!item.text.startsWith(previous)) return { status: "failed", message: "Codex: neočekávaná změna streamovaného textu" }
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
    return context.signal.aborted ? { status: "interrupted" } : completed
      ? { status: "completed" } : { status: "failed", message: "Codex skončil bez potvrzení dokončení tahu" }
  } catch (error) {
    return context.signal.aborted ? { status: "interrupted" } : {
      status: "failed", message: error instanceof Error ? error.message : String(error)
    }
  }
}

const parseModel = (model: JsonRecord): ModelInfo => ({
  id: str(model.model),
  label: str(model.displayName) || str(model.model),
  description: str(model.description),
  efforts: (Array.isArray(model.supportedReasoningEfforts) ? model.supportedReasoningEfforts : [])
    .filter(isRecord)
    .map((e) => str(e.reasoningEffort))
})

export const readCodexModels = async (): Promise<ReadonlyArray<ModelInfo>> => {
  // "default" leaves model and effort to the user's config.toml.
  const configured: ModelInfo = { id: "default", label: "Podle nastavení CLI", efforts: [] }
  const connection = connect(homedir(), {
    notification: () => {},
    serverRequest: async () => undefined,
    failed: () => {}
  })
  const timeout = setTimeout(() => void connection.stop(), 15_000)
  try {
    await connection.initialize()
    const result = await connection.call("model/list", {})
    const models = (Array.isArray(result.data) ? result.data : [])
      .filter(isRecord)
      .filter((m) => m.hidden !== true)
      .map(parseModel)
    return [configured, ...models]
  } catch {
    return [configured]
  } finally {
    clearTimeout(timeout)
    await connection.stop()
  }
}

export const codexHarness = (available: boolean, models: ReadonlyArray<ModelInfo>): Harness =>
  new CodexHarness(available, models)

/** Compatibility seam while Claude, chat and the worker protocol still use Provider. */
export const codexProvider = (available: boolean, models: ReadonlyArray<ModelInfo>): Provider => {
  const harness = codexHarness(available, models)
  return {
    info: harness.info,
    commands: harness.listCommands,
    run: async (request) => {
      const result = await harness.run(request, {
        threadId: "",
        replyId: "",
        signal: request.signal,
        emit: request.emit,
        ask: request.ask
      })
      if (result.status === "completed") request.emit({ type: "completed" })
      else if (result.status === "failed") request.emit({ type: "error", message: result.message })
      else if (!request.signal.aborted) throw new Error("Codex: tah byl přerušen")
    }
  }
}
