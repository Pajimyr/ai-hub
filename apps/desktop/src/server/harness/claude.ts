import { claudeProviderOptions } from "./settings.ts"
import { ClaudeHarness } from "../../core/harness/providers/claude/index.ts"
export { findExecutable } from "../../core/harness/providers/claude/executable.ts"
import { spawn, type ChildProcess } from "node:child_process"
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname } from "node:path"
import {
  type CanUseTool,
  type EffortLevel,
  type PermissionMode as SdkMode,
  type SDKUserMessage
} from "@anthropic-ai/claude-agent-sdk"
import type { ModelInfo, PermissionMode, Question, Usage } from "../../shared/schema.ts"
import type { HarnessEvent, TurnRequest } from "./types.ts"
import { isRecord, killTree, num, str, truncate, withFiles } from "./util.ts"

const sdkModes: Record<PermissionMode, SdkMode> = {
  plan: "plan",
  ask: "default",
  "auto-edit": "acceptEdits",
  full: "bypassPermissions"
}

export const toUsage = (raw: unknown): Usage => {
  const usage = isRecord(raw) ? raw : {}
  const cached = num(usage.cache_read_input_tokens)
  return {
    input: num(usage.input_tokens) + num(usage.cache_creation_input_tokens) + cached,
    cached,
    output: num(usage.output_tokens)
  }
}

/** One line that says what a tool call is about, plus the full input. */
export const describeTool = (name: string, input: unknown) => {
  const args = isRecord(input) ? input : {}
  const main = ["command", "file_path", "path", "pattern", "url", "query", "description", "prompt"]
    .map((key) => str(args[key]))
    .find((value) => value !== "")
  let detail: string
  if (name === "Bash") detail = str(args.command)
  else if (name === "Edit") detail = `${str(args.file_path)}\n\n- ${str(args.old_string)}\n+ ${str(args.new_string)}`
  else if (name === "Write") detail = `${str(args.file_path)}\n\n${str(args.content)}`
  else if (name === "ExitPlanMode") detail = str(args.plan)
  else detail = JSON.stringify(args, null, 2)
  return { summary: (main ?? "").split("\n")[0]?.slice(0, 200) ?? "", detail: truncate(detail) }
}

export const resultText = (content: unknown): string => {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content.map((block) => (isRecord(block) ? str(block.text) || `[${str(block.type)}]` : "")).join("\n")
}

/**
 * Maps SDK messages to provider events. Stateful: one API call per tool round
 * means usage has to be summed until the final result replaces it.
 */
export const claudeMapper = () => {
  let finished: Usage = { input: 0, cached: 0, output: 0 }
  let current: Usage = { input: 0, cached: 0, output: 0 }
  let messageId = ""
  const streamed = new Set<string>()
  let compacted = false

  const total = (): HarnessEvent => ({
    type: "usage",
    usage: {
      input: finished.input + current.input,
      cached: finished.cached + current.cached,
      output: finished.output + current.output
    }
  })

  return (message: unknown): ReadonlyArray<HarnessEvent> => {
    if (!isRecord(message)) return []
    const nested = typeof message.parent_tool_use_id === "string"

    if (message.type === "system" && message.subtype === "init") {
      return [{ type: "session", id: str(message.session_id) }]
    }

    if (message.type === "stream_event" && isRecord(message.event) && !nested) {
      const event = message.event
      if (event.type === "message_start" && isRecord(event.message)) {
        finished = {
          input: finished.input + current.input,
          cached: finished.cached + current.cached,
          output: finished.output + current.output
        }
        messageId = str(event.message.id)
        streamed.add(messageId)
        current = toUsage(event.message.usage)
        return [total()]
      }
      if (event.type === "message_delta" && isRecord(event.usage)) {
        current = { ...current, output: num(event.usage.output_tokens) }
        return [total()]
      }
      if (event.type === "content_block_start" && isRecord(event.content_block)) {
        const kind = event.content_block.type
        if (kind === "thinking") return [{ type: "activity", activity: "thinking" }]
        if (kind === "tool_use") return [{ type: "activity", activity: "working" }]
        return []
      }
      if (event.type === "content_block_delta" && isRecord(event.delta) && event.delta.type === "text_delta") {
        return [{ type: "delta", block: `${messageId}:${num(event.index)}`, text: str(event.delta.text) }]
      }
      return []
    }

    if (message.type === "system" && message.subtype === "compact_boundary") {
      compacted = true
      return [{ type: "delta", block: "compact", text: "_Konverzace byla zhutněna._" }]
    }

    // Streamed text already arrived as deltas. Output of local commands such as
    // /context is never streamed, so it only exists in the full message.
    if ((message.type === "assistant" || message.type === "user") && isRecord(message.message)) {
      const content = message.message.content
      if (!Array.isArray(content)) return []
      const id = str(message.message.id)
      // After compaction the CLI repeats kept messages; those are not new output.
      const unstreamed = message.type === "assistant" && !nested && !compacted && !streamed.has(id)
      return content.flatMap((block: unknown, index): ReadonlyArray<HarnessEvent> => {
        if (!isRecord(block)) return []
        if (unstreamed && block.type === "text") {
          return [{ type: "delta", block: `${id}:${index}`, text: str(block.text) }]
        }
        if (block.type === "tool_use") {
          const name = str(block.name)
          return [{
            type: "tool",
            tool: {
              id: str(block.id),
              name: nested ? `↳ ${name}` : name,
              status: "running",
              ...describeTool(name, block.input)
            }
          }]
        }
        if (block.type === "tool_result") {
          return [{
            type: "tool",
            tool: {
              id: str(block.tool_use_id),
              status: block.is_error === true ? "error" : "done",
              output: truncate(resultText(block.content))
            }
          }]
        }
        return []
      })
    }

    if (message.type === "result") {
      const events: Array<HarnessEvent> = [{ type: "usage", usage: toUsage(message.usage) }]
      if (message.is_error === true) {
        const errors = Array.isArray(message.errors) ? message.errors.join("\n") : ""
        events.push({
          type: "error",
          message: str(message.result) || errors || `Claude: ${str(message.subtype) || "neznámá chyba"}`
        })
      } else {
        events.push({ type: "completed" })
      }
      return events
    }

    return []
  }
}

const parseQuestions = (input: Record<string, unknown>): ReadonlyArray<Question> =>
  (Array.isArray(input.questions) ? input.questions : []).filter(isRecord).map((q) => ({
    // Claude Code expects answers keyed by the question text.
    id: str(q.question),
    question: str(q.question),
    multiSelect: q.multiSelect === true,
    options: (Array.isArray(q.options) ? q.options : [])
      .filter(isRecord)
      .map((o) => ({ label: str(o.label), description: str(o.description) }))
  }))

const permissionHandler = (request: TurnRequest): CanUseTool => async (toolName, input, options) => {
  if (toolName === "AskUserQuestion") {
    const decision = await request.ask({
      title: "Claude se ptá",
      detail: "",
      canRemember: false,
      questions: parseQuestions(input)
    })
    return decision.behavior === "deny"
      ? { behavior: "deny", message: "The user declined to answer." }
      : { behavior: "allow", updatedInput: { ...input, answers: decision.answers ?? {} } }
  }

  const { detail } = describeTool(toolName, input)
  const decision = await request.ask({
    title: options.title ?? `Claude chce použít ${toolName}`,
    detail,
    canRemember: toolName !== "ExitPlanMode",
    // Commands are remembered exactly; other tools by name.
    rememberKey: toolName === "Bash" ? `Bash:${str(input.command)}` : toolName
  })
  if (decision.behavior === "deny") {
    request.emit({ type: "tool", tool: { id: options.toolUseID, status: "denied" } })
    return { behavior: "deny", message: "The user denied this action." }
  }
  return { behavior: "allow", updatedInput: input }
}

const INLINE_IMAGE_LIMIT = 3.5 * 1024 * 1024

/**
 * Images go inline so the model sees them right away. Larger attachments remain
 * available through their file paths.
 */
const contentFor = (request: TurnRequest): SDKUserMessage["message"]["content"] => {
  const text = withFiles(request.prompt, request.files)
  const images = request.files.filter((file) => file.mime.startsWith("image/") && file.size <= INLINE_IMAGE_LIMIT)
  if (!images.length) return text
  return [
    ...images.map((image) => ({ type: "image" as const, source: {
      type: "base64" as const, media_type: image.mime as "image/png", data: readFileSync(image.path).toString("base64")
    } })),
    { type: "text" as const, text }
  ]
}

export const listClaudeCommands = (cwd: string, settings?: import("../../shared/provider-settings.ts").ProviderSettings) => new ClaudeHarness().commands.listSkills.run({ cwd, options: claudeProviderOptions(settings) })

/** Used when the CLI cannot be asked. */
const fallbackModels: ReadonlyArray<ModelInfo> = [{ id: "default", label: "Podle nastavení CLI", efforts: [] }]

export const readClaudeModels = (settings?: import("../../shared/provider-settings.ts").ProviderSettings): Promise<ReadonlyArray<ModelInfo>> =>
  new ClaudeHarness().commands.listModels.run({ cwd: homedir(), options: claudeProviderOptions(settings) }).then((models) =>
    models.map((model) => {
      const extra = model as typeof model & { overflow?: boolean; resolvedModel?: string }
      // "Default" says nothing, so name the model it stands for.
      const resolved = model.value === "default" ? model.description.split(" · ")[0] : undefined
      return {
        id: model.value,
        label: resolved ? `Výchozí (${resolved})` : model.displayName,
        description: model.description,
        efforts: model.supportedEffortLevels ?? [],
        ...(extra.overflow ? { older: true } : {})
      }
    })).catch(() => fallbackModels)

/** Runs one turn through the user's own Claude Code: same tools, settings, MCP servers and CLAUDE.md. */
export const runClaude = async (request: TurnRequest, harness = new ClaudeHarness()): Promise<void> => {
  if (request.signal.aborted) return
  const state = harness.state
  let child: ChildProcess | undefined
  let stopped: Promise<void> | undefined
  let stderr = ""
  const onAbort = () => {
    harness.commands.interrupt.run(state)
    stopped = child ? killTree(child) : Promise.resolve()
  }
  const map = claudeMapper()
  let hasText = false
  let hasTool = false
  const unsubscribe = harness.commands.subscribeEvents.run({ state, listener: (message) => {
    for (const event of map(message)) {
      if (event.type === "delta" && event.text.trim()) hasText = true
      if (event.type === "tool") hasTool = true
      // Termination is reported only after SDK and process cleanup finish.
      if (event.type !== "completed" && event.type !== "error") request.emit(event)
    }
  } })
  request.signal.addEventListener("abort", onAbort, { once: true })
  try {
    const instructions = request.instructions + (request.resources?.skills.map((skill) => `\n<workspace-skill name="${skill.name}" revision="${skill.revision}">\n${skill.content}\n</workspace-skill>`).join("\n") ?? "")
    harness.commands.configure.run({ state, options: {
      ...claudeProviderOptions(request.providerSettings),
      ...(request.resources || request.browserMcp || request.workflowsMcp ? {
        mcpServers: {
          ...Object.fromEntries((request.resources?.mcps ?? []).map((m) => [m.name, { type: "http" as const, url: m.url }])),
          ...(request.browserMcp ? { ai_hub_browser: { type: "http" as const, url: request.browserMcp.url, headers: { Authorization: `Bearer ${request.browserMcp.token}` } } } : {}),
          ...(request.workflowsMcp ? { ai_hub_workflows: { type: "http" as const, url: request.workflowsMcp.url, headers: { Authorization: `Bearer ${request.workflowsMcp.token}` } } } : {})
        },
        ...(request.resources ? { strictMcpConfig: true } : {})
      } : {}),
      // Attachments live outside the project; reading them needs no extra approval.
      ...(request.files[0] ? { additionalDirectories: [dirname(dirname(request.files[0].path))] } : {}),
      cwd: request.cwd,
      ...(request.model === "default" ? {} : { model: request.model }),
      ...(request.effort ? { effort: request.effort as EffortLevel } : {}),
      permissionMode: sdkModes[request.mode],
      allowDangerouslySkipPermissions: request.mode === "full",
      canUseTool: permissionHandler(request),
      includePartialMessages: true,
      settingSources: ["user", "project", "local"],
      tools: { type: "preset", preset: "claude_code" },
      systemPrompt: {
        type: "preset",
        preset: "claude_code",
        ...(instructions ? { append: instructions } : {})
      },
      // Own process group, so an interrupt also takes down running commands.
      spawnClaudeCodeProcess: ({ command, args, cwd, env }) => {
        // Without this the CLI thinks it runs nested when the server is started from Claude Code.
        const { CLAUDECODE: _a, CLAUDE_CODE_ENTRYPOINT: _b, ...clean } = env
        const spawned = spawn(command, args, { cwd, env: { ...clean, NODE_ENV: process.env.NODE_ENV }, detached: true, stdio: ["pipe", "pipe", "pipe"] })
        spawned.stderr.on("data", (chunk) => {
          stderr = (stderr + chunk).slice(-2000)
        })
        child = spawned
        return spawned
      }
    } })
    if (request.resume) harness.commands.resumeSession.run({ state, id: request.resume })
    else harness.commands.startSession.run({ state })
    for (let attempt = 0; attempt < 2; attempt++) {
      if (request.execution?.mode === "compact") {
        await harness.commands.compact.run({ state, instructions: request.prompt.replace(/^\/compact\s*/, "") })
      } else if (request.execution?.mode === "runTurn") {
        const result = await harness.commands.runTurn.run({ state, message: withFiles(request.prompt, request.files), content: contentFor(request),
          options: request.execution.schema ? { outputFormat: { type: "json_schema", schema: request.execution.schema } } : undefined
        })
        if (!request.signal.aborted && result.subtype === "success" && result.structured_output !== undefined) {
          request.emit({ type: "delta", block: "structured-output", text: `\n\n\`\`\`json\n${JSON.stringify(result.structured_output, null, 2)}\n\`\`\`` })
        }
      } else harness.commands.prompt.run({ state, message: withFiles(request.prompt, request.files), content: contentFor(request) })
      await harness.commands.wait.run(state)
      if (request.signal.aborted) break
      const result = state.result
      if (!hasText && result?.subtype === "success" && result.result.trim()) {
        request.emit({ type: "delta", block: "result", text: result.result })
        hasText = true
      }
      if (hasText || hasTool || request.execution) break
      // Retry only a completely silent turn. Never repeat a turn that ran tools.
      if (attempt === 1) throw new Error("Claude dokončil tah bez odpovědi i po opakování. Zprávu odešlete znovu.")
    }
    if (!request.signal.aborted) request.emit({ type: "completed" })
  } catch (error) {
    if (!request.signal.aborted) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error([reason, stderr.trim()].filter(Boolean).join("\n"), { cause: error })
    }
  } finally {
    unsubscribe()
    request.signal.removeEventListener("abort", onAbort)
    await harness.commands.dispose.run(state)
    await stopped
  }
}
