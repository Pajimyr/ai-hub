import { emptyProviderSettings } from "../src/shared/provider-settings.ts"
import { EventEmitter } from "node:events"
import { PassThrough } from "node:stream"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { runCodex, executeCodex } from "../src/server/harness/codex.ts"
import type { Harness } from "../src/core/harness/harness.ts"
import { CodexHarness } from "../src/core/harness/providers/codex/index.ts"
import type { CodexPromptPayload } from "../src/core/harness/providers/codex/commands/CodexPromptHarnessCommand.ts"
import type { CodexState } from "../src/core/harness/providers/codex/state.ts"
import type { HarnessEvent, TurnRequest } from "../src/server/harness/types.ts"
import type { ThreadEvent } from "@openai/codex-sdk"

const sdk = vi.hoisted(() => ({ constructor: vi.fn(), start: vi.fn(), resume: vi.fn(), stream: vi.fn(), nativeRun: vi.fn(), spawn: vi.fn(), stop: vi.fn() }))
vi.mock("@openai/codex-sdk", () => ({ Codex: class {
  constructor(options: unknown) { sdk.constructor(options) }
  startThread = sdk.start
  resumeThread = sdk.resume
} }))
vi.mock("node:child_process", async (original) => ({ ...await original<object>(), spawn: sdk.spawn }))
vi.mock("../src/core/harness/providers/runtime.ts", async (original) => ({ ...await original<object>(), killTree: sdk.stop }))
type RunInput = Omit<Parameters<typeof runCodex>[0], "signal" | "emit" | "ask">
type Context = Pick<TurnRequest, "signal" | "emit" | "ask">
const run = (input: RunInput, ctx: Context) => runCodex({ ...input, ...ctx })
const input: RunInput = { model: "default", prompt: "hello", instructions: "", cwd: "/tmp", mode: "ask", files: [], effort: undefined, resume: undefined }
const completed: ThreadEvent = { type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 3, output_tokens: 4, cache_write_input_tokens: 0, reasoning_output_tokens: 0 } }
function context(controller = new AbortController()) {
  const events: HarnessEvent[] = []
  const ctx: Context = { signal: controller.signal, emit: (event) => events.push(event), ask: async () => ({ behavior: "deny" }) }
  return { ctx, events }
}
function stream(events: ThreadEvent[]) {
  sdk.stream.mockResolvedValue({ events: (async function*() { yield* events })() })
}
function started() {
  const harness = new CodexHarness()
  harness.run()
  harness.commands.startSession.run({ state: harness.state })
  return harness
}
beforeEach(() => {
  vi.clearAllMocks()
  sdk.stop.mockResolvedValue(undefined)
  sdk.start.mockReturnValue({ runStreamed: sdk.stream, run: sdk.nativeRun })
  sdk.resume.mockReturnValue({ runStreamed: sdk.stream, run: sdk.nativeRun })
  stream([completed])
})
describe("Codex SDK harness", () => {
  it("registers the internal browser MCP with its scoped bearer credential", async () => {
    const { ctx } = context()
    await run({ ...input, browserMcp: { url: "http://127.0.0.1:4317/api/browser/mcp", token: "scoped-token" } }, ctx)
    expect(sdk.constructor).toHaveBeenCalledWith(expect.objectContaining({ config: expect.objectContaining({ mcp_servers: { ai_hub_browser: { url: "http://127.0.0.1:4317/api/browser/mcp", http_headers: { Authorization: "Bearer scoped-token" }, enabled: true } } }) }))
  })

  it("uses the worker provider configuration in the actual SDK execution path", async () => {
    const { ctx } = context()
    await run({ ...input, providerSettings: { ...emptyProviderSettings(), binaryPath: "/custom/codex", homePath: "/custom/account", environment: { PROXY_TEST: "test" }, configOverrides: ["model_auto_compact_token_limit=150000"] } }, ctx)
    expect(sdk.constructor).toHaveBeenCalledWith(expect.objectContaining({ codexPathOverride: "/custom/codex", env: expect.objectContaining({ CODEX_HOME: "/custom/account", PROXY_TEST: "test" }), configOverrides: ["model_auto_compact_token_limit=150000"] }))
  })
  it("streams cumulative text once, sessions, tools and usage through the existing protocol", async () => {
    stream([
      { type: "thread.started", thread_id: "session" },
      { type: "item.updated", item: { id: "text", type: "agent_message", text: "hel" } },
      { type: "item.completed", item: { id: "text", type: "agent_message", text: "hello" } },
      { type: "item.completed", item: { id: "cmd", type: "command_execution", command: "false", aggregated_output: "failed", exit_code: 1, status: "failed" } },
      completed
    ])
    const { ctx, events } = context()
    expect(await run(input, ctx)).toEqual({ status: "completed" })
    expect(events).toContainEqual({ type: "session", id: "session" })
    expect(events.filter((event) => event.type === "delta")).toEqual([
      { type: "delta", block: "text", text: "hel" }, { type: "delta", block: "text", text: "lo" }
    ])
    expect(events).toContainEqual(expect.objectContaining({ type: "tool", tool: expect.objectContaining({ status: "error", output: "failed" }) }))
    expect(events).toContainEqual({ type: "usage", usage: { input: 10, cached: 3, output: 4 } })
  })
  it("executes the UI runTurn path with structured output and maps the result to chat events", async () => {
    sdk.nativeRun.mockResolvedValue({ items: [{ id: "json", type: "agent_message", text: '{"ok":true}' }], finalResponse: '{"ok":true}', usage: completed.usage })
    const { ctx, events } = context()
    const schema = { type: "object" }
    expect(await run({ ...input, execution: { mode: "runTurn", schema } }, ctx)).toEqual({ status: "completed" })
    expect(sdk.nativeRun).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ outputSchema: schema }))
    expect(sdk.stream).not.toHaveBeenCalled()
    expect(events).toContainEqual({ type: "delta", block: "json", text: '{"ok":true}' })
    expect(events).toContainEqual({ type: "usage", usage: { input: 10, cached: 3, output: 4 } })
  })
  it("resumes sessions with model, effort and sandbox without overriding native auth", async () => {
    await run({ ...input, resume: "prior", model: "chosen", effort: "high", instructions: "Project rules" }, context().ctx)
    expect(sdk.resume).toHaveBeenCalledWith("prior", expect.objectContaining({ model: "chosen", modelReasoningEffort: "high", approvalPolicy: "on-request", sandboxMode: "read-only", workingDirectory: "/tmp" }))
    expect(sdk.constructor).toHaveBeenCalledWith({ codexPathOverride: "codex", config: { developer_instructions: "Project rules" } })
    expect(sdk.start).not.toHaveBeenCalled()
  })
  it("passes attachments and cancellation to the SDK", async () => {
    const { ctx } = context()
    await run({ ...input, files: [{ id: "image", name: "image.png", mime: "image/png", size: 2, path: "/tmp/image.png" }] }, ctx)
    expect(sdk.stream).toHaveBeenCalledWith(expect.arrayContaining([{ type: "local_image", path: "/tmp/image.png" }]), { signal: expect.any(AbortSignal) })
  })
  it.each<ThreadEvent[]>([[{ type: "turn.failed", error: { message: "failure" } }], [{ type: "error", message: "failure" }], []])("requires explicit completion", async (...events) => {
    stream(events)
    expect(await run(input, context().ctx)).toMatchObject({ status: "failed" })
  })
  it("waits for SDK stream cleanup when aborted", async () => {
    const controller = new AbortController()
    const cleanup = vi.fn()
    sdk.stream.mockResolvedValue({ events: (async function*() {
      try { controller.abort(); yield { type: "turn.started" } } finally { cleanup() }
    })() })
    expect(await run(input, context(controller).ctx)).toEqual({ status: "interrupted" })
    expect(cleanup).toHaveBeenCalledOnce()
  })
  it("does not start an already cancelled run", async () => {
    const controller = new AbortController(); controller.abort()
    expect(await run(input, context(controller).ctx)).toEqual({ status: "interrupted" })
    expect(sdk.constructor).not.toHaveBeenCalled()
  })
  it("bridges SDK results into the provider actually used by chat and workers", async () => {
    const emit = vi.fn()
    await executeCodex({ ...input, effort: undefined, resume: undefined, ...context().ctx, emit })
    expect(sdk.stream).toHaveBeenCalledOnce()
    expect(emit).toHaveBeenLastCalledWith({ type: "completed" })
  })
  it("replaces inherited workspace MCPs and forwards materialized skill instructions", async () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
    child.stdin.on("data", (chunk) => {
      const message = JSON.parse(String(chunk))
      if (message.id !== undefined) child.stdout.write(JSON.stringify({ id: message.id, result: message.method === "config/read" ? { config: { mcp_servers: { inherited: { command: "old" } } } } : {} }) + "\n")
    })
    sdk.spawn.mockReturnValue(child)
    const resources = { mcps: [{ name: "workspace", url: "https://example.com/mcp" }], skills: [{ name: "review", content: "Review instructions", source: "test", revision: "1" }], sources: [], maxMode: "ask" as const }
    expect(await run({ ...input, resources, skillsRoot: "/tmp/skills" }, context().ctx)).toEqual({ status: "completed" })
    expect(sdk.constructor).toHaveBeenCalledWith({ codexPathOverride: "codex", config: {
      developer_instructions: expect.stringContaining('directory="/tmp/skills/review"'),
      mcp_servers: { inherited: { enabled: false }, workspace: { url: "https://example.com/mcp", enabled: true } }
    } })
    expect(sdk.stop).toHaveBeenCalledOnce()
    expect(sdk.stream).toHaveBeenCalledOnce()
  })
  it("reports SDK execution errors without claiming completion", async () => {
    sdk.stream.mockRejectedValue(new Error("SDK execution failed"))
    expect(await run(input, context().ctx)).toEqual({ status: "failed", message: "SDK execution failed" })
  })

  it("uses the Harness lifecycle, generic prompt payload and metadata", async () => {
    const concrete = started()
    const harness: Harness<CodexPromptPayload, CodexState> = concrete
    expect(harness.info).toEqual({ id: "codex", name: "Codex", company: "OpenAI" })
    expect(harness.run()).toBeUndefined()
    expect(harness.commands.prompt.run({ message: "hello", state: concrete.state })).toBeUndefined()
    await concrete.commands.wait.run(concrete.state)
    expect(sdk.stream).toHaveBeenCalledWith([{ type: "text", text: "hello" }], { signal: expect.any(AbortSignal) })
    expect(sdk.constructor).toHaveBeenCalledOnce()
  })

  it("reuses one SDK thread across successive prompt commands", async () => {
    const harness = started()
    harness.commands.prompt.run({ message: "first", state: harness.state })
    await harness.commands.wait.run(harness.state)
    stream([completed])
    harness.commands.prompt.run({ message: "second", state: harness.state })
    await harness.commands.wait.run(harness.state)
    expect(sdk.start).toHaveBeenCalledOnce()
    expect(sdk.stream).toHaveBeenCalledTimes(2)
  })

  it("interrupts and cleans up through the original void command", async () => {
    const harness = started()
    const cleaned = vi.fn()
    sdk.stream.mockImplementation(async (_input, options) => ({ events: (async function*() {
      try {
        expect(options.signal.aborted).toBe(true)
        yield { type: "turn.started" }
      } finally { cleaned() }
    })() }))
    harness.commands.prompt.run({ message: "hello", state: harness.state })
    expect(harness.commands.interrupt.run(harness.state)).toBeUndefined()
    await harness.commands.wait.run(harness.state)
    expect(cleaned).toHaveBeenCalledOnce()
  })

  it("keeps independent runs isolated when one command is interrupted", async () => {
    const first = started()
    const second = started()
    const signals: AbortSignal[] = []
    sdk.stream.mockImplementation(async (_input, options) => {
      signals.push(options.signal)
      return { events: (async function*() { yield completed })() }
    })
    first.commands.prompt.run({ message: "first", state: first.state })
    second.commands.prompt.run({ message: "second", state: second.state })
    first.commands.interrupt.run(first.state)
    await Promise.all([first.commands.wait.run(first.state), second.commands.wait.run(second.state)])
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false])
  })
  it("configures SDK options and manages sessions through separate commands", () => {
    const harness = new CodexHarness()
    const state = harness.state
    expect(harness.commands.sessionInfo.run(state)).toEqual({ id: null, running: false, configured: false })
    expect(() => harness.commands.startSession.run({ state })).toThrow("configure")
    harness.commands.configure.run({ state, options: { env: { CODEX_HOME: "/tmp/configured" } } })
    expect(sdk.constructor).toHaveBeenLastCalledWith({ env: { CODEX_HOME: "/tmp/configured" } })
    harness.commands.startSession.run({ state, options: { workingDirectory: "/tmp", model: "selected" } })
    expect(sdk.start).toHaveBeenLastCalledWith({ workingDirectory: "/tmp", model: "selected" })
    harness.commands.resumeSession.run({ state, id: "existing", options: { sandboxMode: "read-only" } })
    expect(sdk.resume).toHaveBeenLastCalledWith("existing", { sandboxMode: "read-only" })
    expect(harness.commands.sessionInfo.run(state)).toEqual({ id: "existing", running: false, configured: true })
  })

  it("subscribes and unsubscribes events without carrying callbacks through the prompt", async () => {
    const harness = started()
    const state = harness.state
    const listener = vi.fn()
    const unsubscribe = harness.commands.subscribeEvents.run({ state, listener })
    stream([{ type: "thread.started", thread_id: "new-id" }, completed])
    harness.commands.prompt.run({ state, message: "first" })
    expect(harness.commands.sessionInfo.run(state).running).toBe(true)
    await harness.commands.wait.run(state)
    expect(listener).toHaveBeenCalledTimes(2)
    expect(harness.commands.sessionInfo.run(state).id).toBe("new-id")
    unsubscribe()
    stream([completed])
    harness.commands.prompt.run({ state, message: "second" })
    await harness.commands.wait.run(state)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it("passes structured output and SDK turn options through both execution commands", async () => {
    const harness = started()
    const state = harness.state
    const outputSchema = { type: "object", properties: { ready: { type: "boolean" } } }
    const options = { outputSchema, cyberAccessProgram: "standard" as const }
    harness.commands.prompt.run({ state, message: "json", options })
    await harness.commands.wait.run(state)
    expect(sdk.stream).toHaveBeenLastCalledWith([{ type: "text", text: "json" }], expect.objectContaining(options))
    const result = { items: [], finalResponse: '{"ready":true}', usage: completed.usage }
    sdk.nativeRun.mockResolvedValue(result)
    expect(await harness.commands.runTurn.run({ state, input: "json", options })).toEqual(result)
    await harness.commands.wait.run(state)
    expect(sdk.nativeRun).toHaveBeenCalledWith("json", expect.objectContaining(options))
  })

  it("guards the active session against concurrent prompts and reconfiguration", async () => {
    const harness = started()
    const state = harness.state
    harness.commands.prompt.run({ state, message: "first" })
    expect(() => harness.commands.prompt.run({ state, message: "second" })).toThrow("zpracovává")
    expect(() => harness.commands.runTurn.run({ state, input: "second" })).toThrow("zpracovává")
    expect(() => harness.commands.configure.run({ state })).toThrow("během tahu")
    expect(() => harness.commands.startSession.run({ state })).toThrow("během tahu")
    expect(() => harness.commands.resumeSession.run({ state, id: "other" })).toThrow("během tahu")
    await harness.commands.wait.run(state)
  })

  it("propagates nonstreaming SDK failures through runTurn and wait with cleanup", async () => {
    const harness = started()
    const state = harness.state
    sdk.nativeRun.mockRejectedValue(new Error("SDK error"))
    await expect(harness.commands.runTurn.run({ state, input: "test" })).rejects.toThrow("SDK error")
    await expect(harness.commands.wait.run(state)).rejects.toThrow("SDK error")
    expect(harness.commands.sessionInfo.run(state).running).toBe(false)
  })

  it("discovers models, enabled skills and MCP configuration through commands", async () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
    child.stdin.on("data", (chunk) => {
      const message = JSON.parse(String(chunk))
      if (message.id === undefined) return
      const result = message.method === "model/list" ? { data: [
        { model: "chosen", displayName: "Chosen", supportedReasoningEfforts: [{ reasoningEffort: "high" }] },
        { model: "hidden", hidden: true }
      ] } : message.method === "skills/list" ? { data: [{ skills: [{ name: "review" }, { name: "disabled", enabled: false }] }] }
        : message.method === "config/read" ? { config: { mcp_servers: { configured: { url: "https://example.com/mcp" } } } } : {}
      child.stdout.write(JSON.stringify({ id: message.id, result }) + "\n")
    })
    sdk.spawn.mockReturnValue(child)
    const commands = new CodexHarness().commands
    expect(await commands.listModels.run({ cwd: "/tmp" })).toEqual([
      { id: "default", label: "Podle nastavení CLI", efforts: [] },
      { id: "chosen", label: "Chosen", description: "", efforts: ["high"] }
    ])
    expect(await commands.listSkills.run({ cwd: "/tmp" })).toEqual([{ name: "review" }])
    expect(await commands.listMcpServers.run({ cwd: "/tmp" })).toEqual({ configured: { url: "https://example.com/mcp" } })
    expect(sdk.stop).toHaveBeenCalledTimes(3)
    expect(sdk.stream).not.toHaveBeenCalled()
  })

  it("advertises supported commands and explicit SDK limitations", () => {
    const harness = new CodexHarness()
    const features = harness.commands.capabilities.run()
    for (const name of Object.keys(harness.commands)) {
      if (name !== "capabilities") expect(features[name]).toBe(true)
    }
    expect(features).toMatchObject({ images: true, mcp: true, skills: true, structuredOutput: true, approve: false, compact: false, review: false })
    expect(() => harness.commands.prompt.run({ state: harness.state, message: "no session" })).toThrow("startSession")
  })

  it("interrupts the nonstreaming SDK call and waits for its cleanup", async () => {
    const harness = started()
    const state = harness.state
    sdk.nativeRun.mockImplementation((_input, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new Error("SDK interrupted")), { once: true })
    }))
    const result = harness.commands.runTurn.run({ state, input: "long operation" })
    harness.commands.interrupt.run(state)
    await expect(result).rejects.toThrow("SDK interrupted")
    await expect(harness.commands.wait.run(state)).rejects.toThrow("SDK interrupted")
    expect(state.active).toBeUndefined()
  })

})
