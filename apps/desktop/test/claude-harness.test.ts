import { emptyProviderSettings } from "../src/shared/provider-settings.ts"
import { inspectHarness, nativeHistory } from "../src/server/harness.ts"
import { PassThrough } from "node:stream"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ClaudeHarness } from "../src/core/harness/providers/claude/index.ts"
import { runClaude, readClaudeModels } from "../src/server/harness/claude.ts"
import type { TurnRequest, HarnessEvent } from "../src/server/harness/types.ts"

type QueryInput = Parameters<typeof query>[0]
const sdk = vi.hoisted(() => ({ query: vi.fn(), fork: vi.fn(), history: vi.fn(), sessions: vi.fn(), settings: vi.fn(), spawn: vi.fn(), stop: vi.fn() }))
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: sdk.query, forkSession: sdk.fork, getSessionMessages: sdk.history,
  listSessions: sdk.sessions, resolveSettings: sdk.settings
}))
vi.mock("../src/core/harness/providers/claude/executable.ts", () => ({ findExecutable: () => "/mock/claude" }))
vi.mock("node:child_process", async (original) => ({ ...await original<object>(), spawn: sdk.spawn }))
vi.mock("../src/core/harness/providers/runtime.ts", async (original) => ({ ...await original<object>(), killTree: sdk.stop }))
const result = { type: "result", subtype: "success", is_error: false, result: "answer", session_id: "session", usage: { input_tokens: 10, output_tokens: 4 } }
const init = { type: "system", subtype: "init", session_id: "session" }
const input: Omit<TurnRequest, "emit" | "signal" | "ask"> = {
  model: "default", effort: undefined, resume: undefined, prompt: "hello", instructions: "", cwd: "/tmp", mode: "ask", files: []
}
function stream(events: unknown[], beforeEvents?: (params: QueryInput) => Promise<void>) {
  const received: SDKUserMessage[] = []
  const closed = vi.fn()
  const cleaned = vi.fn()
  sdk.query.mockImplementation((params: QueryInput) => Object.assign((async function*() {
    try {
      if (typeof params.prompt !== "string") {
        const first = await params.prompt[Symbol.asyncIterator]().next()
        if (!first.done) received.push(first.value)
      }
      await beforeEvents?.(params)
      yield* events
    } finally { cleaned() }
  })(), {
    close: closed,
    supportedModels: async () => [{ value: "default", displayName: "Default", description: "Selected model · recommended", supportedEffortLevels: ["high"] }],
    supportedCommands: async () => [{ name: "review", description: "Review", argumentHint: "[target]" }],
    mcpServerStatus: async () => [{ name: "docs", status: "connected" }]
  }))
  return { received, closed, cleaned }
}
function started() {
  const harness = new ClaudeHarness()
  harness.run()
  harness.commands.startSession.run({ state: harness.state })
  return harness
}
beforeEach(() => {
  vi.clearAllMocks()
  sdk.stop.mockResolvedValue(undefined)
  stream([init, result])
})
describe("Claude Agent SDK harness", () => {
  it("retries a silent successful turn once instead of marking an empty reply done", async () => {
    stream([init, { ...result, result: "", usage: { input_tokens: 0, output_tokens: 0 } }])
    const events: HarnessEvent[] = []
    await expect(runClaude({ ...input, signal: new AbortController().signal, emit: (e) => events.push(e), ask: async () => ({ behavior: "deny" }) })).rejects.toThrow("bez odpovědi")
    expect(sdk.query).toHaveBeenCalledTimes(2)
    expect(events.some((e) => e.type === "completed")).toBe(false)
  })

  it("recovers after a silent SDK result and completes only after the second answer", async () => {
    stream([init, { ...result, result: "", usage: { input_tokens: 0, output_tokens: 0 } }])
    const silent = sdk.query.getMockImplementation()!
    stream([init, result])
    sdk.query.mockImplementationOnce(silent)
    const events: HarnessEvent[] = []
    await runClaude({ ...input, resume: "prior", signal: new AbortController().signal, emit: (e) => events.push(e), ask: async () => ({ behavior: "deny" }) })
    expect(sdk.query).toHaveBeenCalledTimes(2)
    expect(sdk.query.mock.calls[1]?.[0].options.resume).toBe("session")
    expect(events.filter((e) => e.type === "completed")).toHaveLength(1)
    expect(events).toContainEqual({ type: "delta", block: "result", text: "answer" })
  })

  it("never replays a silent result after tools have executed", async () => {
    stream([init, { type: "assistant", message: { content: [{ type: "tool_use", id: "write", name: "Write", input: { file_path: "/tmp/file", content: "x" } }] } }, { ...result, result: "" }])
    await runClaude({ ...input, signal: new AbortController().signal, emit: () => {}, ask: async () => ({ behavior: "deny" }) })
    expect(sdk.query).toHaveBeenCalledTimes(1)
  })

  it("preserves a result-only answer when the SDK sends no text deltas", async () => {
    const events: HarnessEvent[] = []
    await runClaude({ ...input, signal: new AbortController().signal, emit: (e) => events.push(e), ask: async () => ({ behavior: "deny" }) })
    expect(events).toContainEqual({ type: "delta", block: "result", text: "answer" })
  })

  it("uses worker executable, account home and extra args in the actual SDK query", async () => {
    await runClaude({ ...input, providerSettings: { ...emptyProviderSettings(), binaryPath: "/custom/claude", homePath: "/custom/account", environment: { PROXY_TEST: "test" }, extraArgs: { chrome: null } }, signal: new AbortController().signal, emit: () => {}, ask: async () => ({ behavior: "deny" }) })
    expect(sdk.query).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ pathToClaudeCodeExecutable: "/custom/claude", env: expect.objectContaining({ CLAUDE_CONFIG_DIR: "/custom/account", PROXY_TEST: "test" }), extraArgs: { chrome: null } }) }))
  })
  it("configures SDK options without replacing native credentials and controls sessions", () => {
    const harness = new ClaudeHarness()
    const state = harness.state
    expect(() => harness.commands.startSession.run({ state })).toThrow("configure")
    harness.commands.configure.run({ state, options: { cwd: "/project", permissionMode: "acceptEdits", mcpServers: { docs: { type: "http", url: "https://example.com/mcp" } } } })
    expect(state.options).toMatchObject({ cwd: "/project", permissionMode: "acceptEdits", settingSources: ["user", "project", "local"], pathToClaudeCodeExecutable: "/mock/claude" })
    expect(state.options?.env).toBeUndefined()
    harness.commands.resumeSession.run({ state, id: "prior" })
    expect(harness.commands.sessionInfo.run(state).id).toBe("prior")
    harness.commands.startSession.run({ state })
    expect(state.options?.resume).toBeUndefined()
    expect(state.sessionId).toBeUndefined()
    expect(sdk.query).not.toHaveBeenCalled()
  })

  it("streams events, records the session and waits until SDK cleanup finishes", async () => {
    const { closed, cleaned, received } = stream([init, result])
    const harness = started()
    const state = harness.state
    const listener = vi.fn()
    const unsubscribe = harness.commands.subscribeEvents.run({ state, listener })
    expect(harness.commands.prompt.run({ state, message: "hello" })).toBeUndefined()
    await harness.commands.wait.run(state)
    expect(listener).toHaveBeenCalledTimes(2)
    expect(received[0]?.message.content).toBe("hello")
    expect(closed).toHaveBeenCalledOnce()
    expect(cleaned).toHaveBeenCalledOnce()
    expect(harness.commands.sessionInfo.run(state)).toEqual({ id: "session", running: false, configured: true })
    unsubscribe()
    stream([result])
    harness.commands.prompt.run({ state, message: "second" })
    await harness.commands.wait.run(state)
    expect(sdk.query.mock.calls.at(-1)?.[0].options.resume).toBe("session")
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it("passes structured output options and returns the SDK result through runTurn", async () => {
    const harness = started()
    const outputFormat = { type: "json_schema" as const, schema: { type: "object" } }
    expect(await harness.commands.runTurn.run({ state: harness.state, message: "json", options: { outputFormat } })).toEqual(result)
    expect(sdk.query.mock.calls[0]?.[0].options.outputFormat).toEqual(outputFormat)
  })

  it("routes tool decisions through the approval command", async () => {
    const harness = started()
    const state = harness.state
    const handler = vi.fn().mockResolvedValue({ behavior: "allow", updatedInput: { command: "pwd" } })
    harness.commands.configure.run({ state, options: { canUseTool: handler } })
    stream([result], async (params) => {
      const permission = params.options!.canUseTool!("Bash", { command: "pwd" }, { toolUseID: "tool", requestId: "tool", signal: params.options!.abortController!.signal })
      expect(state.approvals.has("tool")).toBe(true)
      expect(await permission).toEqual({ behavior: "allow", updatedInput: { command: "pwd" } })
      expect(state.approvals.size).toBe(0)
    })
    harness.commands.prompt.run({ state, message: "hello" })
    await harness.commands.wait.run(state)
    expect(handler).toHaveBeenCalledOnce()
    expect(() => harness.commands.approve.run({ state, id: "tool", decision: { behavior: "deny", message: "late" } })).toThrow("aktivní")
  })

  it("denies pending approvals and cleans up on interrupt", async () => {
    const harness = started()
    const state = harness.state
    harness.commands.configure.run({ state, options: { canUseTool: () => new Promise(() => {}) } })
    const ready = Promise.withResolvers<void>()
    stream([result], async (params) => {
      const pending = params.options!.canUseTool!("Bash", {}, { toolUseID: "tool", requestId: "tool", signal: params.options!.abortController!.signal })
      ready.resolve()
      expect(await pending).toMatchObject({ behavior: "deny" })
    })
    const listener = vi.fn()
    harness.commands.subscribeEvents.run({ state, listener })
    harness.commands.prompt.run({ state, message: "hello" })
    await ready.promise
    harness.commands.interrupt.run(state)
    await harness.commands.wait.run(state)
    expect(state.approvals.size).toBe(0)
    expect(state.active).toBeUndefined()
    expect(listener).not.toHaveBeenCalled()
  })

  it.each([{ events: [] }, { events: [{ ...result, subtype: "error_max_turns", is_error: true, errors: ["limit"] }] }])("rejects unfinished or failed turns", async ({ events }) => {
    stream(events)
    const harness = started()
    harness.commands.prompt.run({ state: harness.state, message: "hello" })
    await expect(harness.commands.wait.run(harness.state)).rejects.toThrow()
    expect(harness.state.active).toBeUndefined()
  })

  it("blocks concurrent turns and session changes", async () => {
    const harness = started()
    const state = harness.state
    harness.commands.prompt.run({ state, message: "first" })
    expect(() => harness.commands.prompt.run({ state, message: "second" })).toThrow("zpracovává")
    expect(() => harness.commands.configure.run({ state })).toThrow("během tahu")
    expect(() => harness.commands.startSession.run({ state })).toThrow("během tahu")
    expect(() => harness.commands.resumeSession.run({ state, id: "other" })).toThrow("během tahu")
    await harness.commands.wait.run(state)
  })

  it("discovers models, slash commands and MCP without sending model prompts", async () => {
    const { received, closed } = stream([])
    const commands = new ClaudeHarness().commands
    expect(await commands.listModels.run({ cwd: "/tmp" })).toHaveLength(1)
    expect(await commands.listSkills.run({ cwd: "/tmp" })).toEqual([{ name: "review", description: "Review", argumentHint: "[target]" }])
    expect(await commands.listMcpServers.run({ cwd: "/tmp" })).toEqual([{ name: "docs", status: "connected" }])
    expect(received).toEqual([])
    expect(closed).toHaveBeenCalledTimes(3)
    expect(await readClaudeModels()).toMatchObject([{ id: "default", label: "Výchozí (Selected model)", efforts: ["high"] }])
  })

  it("uses native SDK session fork, history, listing and settings functions", async () => {
    const commands = new ClaudeHarness().commands
    sdk.fork.mockResolvedValue({ sessionId: "fork" })
    sdk.history.mockResolvedValue([{ type: "user" }])
    sdk.sessions.mockResolvedValue([{ sessionId: "session" }])
    sdk.settings.mockResolvedValue({ settings: {} })
    expect(await commands.forkSession.run({ id: "session", options: { title: "fork" } })).toEqual({ sessionId: "fork" })
    await commands.sessionHistory.run({ id: "session" })
    await commands.listSessions.run({ dir: "/tmp" })
    await commands.readConfiguration.run({ cwd: "/tmp" })
    expect(sdk.fork).toHaveBeenCalledWith("session", { title: "fork" })
    expect(sdk.history).toHaveBeenCalledWith("session", undefined)
    expect(sdk.sessions).toHaveBeenCalledWith({ dir: "/tmp" })
    expect(sdk.settings).toHaveBeenCalledWith({ cwd: "/tmp" })
  })

  it("compacts using the native slash command", async () => {
    const { received } = stream([result])
    const harness = started()
    await harness.commands.compact.run({ state: harness.state, instructions: "Keep decisions" })
    expect(received[0]?.message.content).toBe("/compact Keep decisions")
  })

  it("advertises concrete commands and disposes listeners", async () => {
    const harness = started()
    const supported = harness.commands.capabilities.run()
    for (const name of Object.keys(harness.commands)) {
      if (name !== "capabilities") expect(supported[name]).toBe(true)
    }
    harness.commands.subscribeEvents.run({ state: harness.state, listener: vi.fn() })
    await harness.commands.dispose.run(harness.state)
    expect(harness.state.listeners.size).toBe(0)
  })

  it("adds the internal browser alongside workspace MCPs with a scoped credential", async () => {
    stream([init, result])
    await runClaude({ ...input, signal: new AbortController().signal, ask: async () => ({ behavior: "deny" }), emit: () => {}, browserMcp: { url: "http://127.0.0.1:4317/api/browser/mcp", token: "scoped-token" }, resources: { maxMode: "ask", mcps: [{ name: "docs", url: "https://example.test/mcp" }], skills: [], sources: [] } })
    expect(sdk.query.mock.calls.at(-1)?.[0].options).toMatchObject({ strictMcpConfig: true, mcpServers: { docs: { type: "http", url: "https://example.test/mcp" }, ai_hub_browser: { type: "http", url: "http://127.0.0.1:4317/api/browser/mcp", headers: { Authorization: "Bearer scoped-token" } } } })
  })

  it("executes the chat provider through Harness commands, preserves UI approvals and resumes sessions", async () => {
    const controller = new AbortController()
    const ask = vi.fn().mockResolvedValue({ behavior: "allow" })
    const emit = vi.fn()
    const { cleaned } = stream([init,
      { type: "stream_event", event: { type: "message_start", message: { id: "msg", usage: { input_tokens: 10 } } } },
      { type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hello" } } }, result
    ], async (params) => {
      expect(await params.options!.canUseTool!("Bash", { command: "pwd" }, { toolUseID: "tool", requestId: "tool", signal: controller.signal })).toMatchObject({ behavior: "allow" })
    })
    await runClaude({ ...input, resume: "prior", model: "chosen", effort: "high", instructions: "rules", signal: controller.signal, ask, emit })
    expect(sdk.query.mock.calls[0]?.[0].options).toMatchObject({ resume: "prior", model: "chosen", effort: "high", permissionMode: "default", systemPrompt: { append: "rules" } })
    expect(ask).toHaveBeenCalledOnce()
    expect(emit).toHaveBeenCalledWith({ type: "delta", block: "msg:0", text: "hello" })
    expect(emit).toHaveBeenLastCalledWith({ type: "completed" })
    expect(cleaned).toHaveBeenCalledOnce()
  })

  it("exposes displayable configuration and history without returning credentials or tool payloads", async () => {
    sdk.settings.mockResolvedValue({ effective: { model: "chosen", env: { API_KEY: "secret" }, apiKey: "secret", language: "cs" } })
    const config = await inspectHarness("claude", "/tmp", "configuration")
    expect(config.configuration).toEqual([{ name: "Pracovní adresář", value: "/tmp" }, { name: "model", value: "chosen" }, { name: "language", value: "cs" }])
    expect(JSON.stringify(config)).not.toContain("secret")
    sdk.history.mockResolvedValue([
      { type: "user", uuid: "u", message: { content: "hello" } },
      { type: "assistant", uuid: "a", message: { content: [{ type: "text", text: "answer" }, { type: "tool_use", input: { token: "secret" } }] } },
      { type: "system", uuid: "s", message: { content: "internal" } }
    ])
    expect(await nativeHistory("claude", "/tmp", "native")).toEqual([{ id: "u", role: "user", text: "hello" }, { id: "a", role: "assistant", text: "answer" }])
    expect(sdk.history).toHaveBeenLastCalledWith("native", { dir: "/tmp" })
  })
  it("dispatches UI compact and structured runs through native commands", async () => {
    const emit = vi.fn()
    const context = { signal: new AbortController().signal, ask: async () => ({ behavior: "deny" as const }), emit }
    const compact = stream([result])
    await runClaude({ ...input, ...context, resume: "prior", prompt: "/compact Keep decisions", execution: { mode: "compact" } })
    expect(compact.received[0]?.message.content).toBe("/compact Keep decisions")
    stream([{ ...result, structured_output: { ok: true } }])
    const schema = { type: "object" }
    await runClaude({ ...input, ...context, execution: { mode: "runTurn", schema } })
    expect(sdk.query.mock.calls.at(-1)?.[0].options.outputFormat).toEqual({ type: "json_schema", schema })
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: "delta", block: "structured-output", text: expect.stringContaining('"ok": true') }))
  })
  it("preserves image attachments in the real provider path", async () => {
    const directory = await mkdtemp(join(tmpdir(), "claude-harness-"))
    try {
      const path = join(directory, "image.png")
      await writeFile(path, "image bytes")
      const { received } = stream([result])
      const events: HarnessEvent[] = []
      await runClaude({ ...input, files: [{ id: "image", name: "image.png", mime: "image/png", size: 11, path }],
        signal: new AbortController().signal, ask: async () => ({ behavior: "deny" }), emit: (event) => events.push(event)
      })
      expect(received[0]?.message.content).toEqual(expect.arrayContaining([expect.objectContaining({ type: "image", source: expect.objectContaining({ data: Buffer.from("image bytes").toString("base64") }) })]))
      expect(events.at(-1)).toEqual({ type: "completed" })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it("does not start a cancelled provider run", async () => {
    const controller = new AbortController(); controller.abort()
    await runClaude({ ...input, signal: controller.signal, ask: async () => ({ behavior: "deny" }), emit: vi.fn() })
    expect(sdk.query).not.toHaveBeenCalled()
  })
  it("preserves question answers in the chat approval path", async () => {
    const ask = vi.fn().mockResolvedValue({ behavior: "allow", answers: { "Which option?": "First" } })
    stream([result], async (params) => {
      const answer = await params.options!.canUseTool!("AskUserQuestion", { questions: [{ question: "Which option?", options: [{ label: "First", description: "" }] }] },
        { toolUseID: "question", requestId: "request", signal: params.options!.abortController!.signal })
      expect(answer).toMatchObject({ behavior: "allow", updatedInput: { answers: { "Which option?": "First" } } })
    })
    await runClaude({ ...input, signal: new AbortController().signal, ask, emit: vi.fn() })
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ title: "Claude se ptá", questions: [expect.objectContaining({ id: "Which option?" })] }))
  })

  it("keeps process group cleanup and strips nested-Claude markers on provider interruption", async () => {
    const controller = new AbortController()
    const child = { stderr: new PassThrough() }
    sdk.spawn.mockReturnValue(child)
    stream([result], async (params) => {
      params.options!.spawnClaudeCodeProcess!({ command: "claude", args: [], cwd: "/tmp", env: { CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "parent", KEEP: "yes" }, signal: controller.signal })
      controller.abort()
    })
    const emit = vi.fn()
    await runClaude({ ...input, signal: controller.signal, ask: async () => ({ behavior: "deny" }), emit })
    expect(sdk.spawn).toHaveBeenCalledWith("claude", [], expect.objectContaining({ detached: true, env: expect.objectContaining({ KEEP: "yes" }) }))
    expect(sdk.spawn.mock.calls[0]?.[2].env.CLAUDECODE).toBeUndefined()
    expect(sdk.spawn.mock.calls[0]?.[2].env.CLAUDE_CODE_ENTRYPOINT).toBeUndefined()
    expect(sdk.stop).toHaveBeenCalledWith(child)
    expect(emit).not.toHaveBeenCalledWith({ type: "completed" })
  })

  it("isolates cancellation across two Claude harnesses", async () => {
    const first = started()
    const second = started()
    stream([result])
    first.commands.prompt.run({ state: first.state, message: "first" })
    second.commands.prompt.run({ state: second.state, message: "second" })
    first.commands.interrupt.run(first.state)
    await Promise.all([first.commands.wait.run(first.state), second.commands.wait.run(second.state)])
    expect(first.state.result).toBeUndefined()
    expect(second.state.result).toEqual(result)
  })

})
