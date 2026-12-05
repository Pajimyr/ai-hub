import { EventEmitter } from "node:events"
import { PassThrough } from "node:stream"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { runCodex, codexProvider } from "../src/server/providers/codex.ts"
import type { Harness } from "../src/core/harness/harness.ts"
import { CodexHarness } from "../src/core/harness/providers/codex/index.ts"
import type { CodexPromptPayload, CodexCommandState } from "../src/core/harness/providers/codex/commands/CodexPromptHarnessCommand.ts"
import type { ProviderEvent, TurnRequest } from "../src/server/providers/types.ts"
import type { ThreadEvent } from "@openai/codex-sdk"

const sdk = vi.hoisted(() => ({ constructor: vi.fn(), start: vi.fn(), resume: vi.fn(), stream: vi.fn(), spawn: vi.fn(), stop: vi.fn() }))
vi.mock("@openai/codex-sdk", () => ({ Codex: class {
  constructor(options: unknown) { sdk.constructor(options) }
  startThread = sdk.start
  resumeThread = sdk.resume
} }))
vi.mock("node:child_process", async (original) => ({ ...await original<object>(), spawn: sdk.spawn }))
vi.mock("../src/server/providers/util.ts", async (original) => ({ ...await original<object>(), killTree: sdk.stop }))
type RunInput = Omit<Parameters<typeof runCodex>[0], "signal" | "emit" | "ask">
type Context = Pick<TurnRequest, "signal" | "emit" | "ask">
const run = (input: RunInput, ctx: Context) => runCodex({ ...input, ...ctx })
const input: RunInput = { model: "default", prompt: "hello", instructions: "", cwd: "/tmp", mode: "ask", files: [], effort: undefined, resume: undefined }
const completed: ThreadEvent = { type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 3, output_tokens: 4, cache_write_input_tokens: 0, reasoning_output_tokens: 0 } }
function context(controller = new AbortController()) {
  const events: ProviderEvent[] = []
  const ctx: Context = { signal: controller.signal, emit: (event) => events.push(event), ask: async () => ({ behavior: "deny" }) }
  return { ctx, events }
}
function stream(events: ThreadEvent[]) {
  sdk.stream.mockResolvedValue({ events: (async function*() { yield* events })() })
}
beforeEach(() => {
  vi.clearAllMocks()
  sdk.stop.mockResolvedValue(undefined)
  sdk.start.mockReturnValue({ runStreamed: sdk.stream })
  sdk.resume.mockReturnValue({ runStreamed: sdk.stream })
  stream([completed])
})
describe("Codex SDK harness", () => {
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
  it("resumes sessions with model, effort and sandbox without overriding native auth", async () => {
    await run({ ...input, resume: "prior", model: "chosen", effort: "high", instructions: "Project rules" }, context().ctx)
    expect(sdk.resume).toHaveBeenCalledWith("prior", expect.objectContaining({ model: "chosen", modelReasoningEffort: "high", approvalPolicy: "untrusted", sandboxMode: "workspace-write", workingDirectory: "/tmp" }))
    expect(sdk.constructor).toHaveBeenCalledWith({ config: { developer_instructions: "Project rules" } })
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
    await codexProvider(true, []).run({ ...input, effort: undefined, resume: undefined, ...context().ctx, emit })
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
    expect(sdk.constructor).toHaveBeenCalledWith({ config: {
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
    const concrete = new CodexHarness()
    const harness: Harness<CodexPromptPayload, CodexCommandState> = concrete
    expect(harness.info).toEqual({ id: "codex163841", name: "Codex", company: "OpenAI" })
    expect(harness.run()).toBeUndefined()
    expect(harness.commands.prompt.run({ message: "hello", ...concrete.promptContext })).toBeUndefined()
    await concrete.completion
    expect(sdk.stream).toHaveBeenCalledWith([{ type: "text", text: "hello" }], { signal: expect.any(AbortSignal) })
    expect(sdk.constructor).toHaveBeenCalledOnce()
  })

  it("reuses one SDK thread across successive prompt commands", async () => {
    const harness = new CodexHarness()
    harness.commands.prompt.run({ message: "first", ...harness.promptContext })
    await harness.completion
    stream([completed])
    harness.commands.prompt.run({ message: "second", ...harness.promptContext })
    await harness.completion
    expect(sdk.start).toHaveBeenCalledOnce()
    expect(sdk.stream).toHaveBeenCalledTimes(2)
  })

  it("interrupts and cleans up through the original void command", async () => {
    const harness = new CodexHarness()
    const cleaned = vi.fn()
    sdk.stream.mockImplementation(async (_input, options) => ({ events: (async function*() {
      try {
        expect(options.signal.aborted).toBe(true)
        yield { type: "turn.started" }
      } finally { cleaned() }
    })() }))
    harness.commands.prompt.run({ message: "hello", ...harness.promptContext })
    expect(harness.commands.interrupt.run(harness.state)).toBeUndefined()
    await harness.completion
    expect(cleaned).toHaveBeenCalledOnce()
  })

  it("keeps independent runs isolated when one command is interrupted", async () => {
    const first = new CodexHarness()
    const second = new CodexHarness()
    const signals: AbortSignal[] = []
    sdk.stream.mockImplementation(async (_input, options) => {
      signals.push(options.signal)
      return { events: (async function*() { yield completed })() }
    })
    first.commands.prompt.run({ message: "first", ...first.promptContext })
    second.commands.prompt.run({ message: "second", ...second.promptContext })
    first.commands.interrupt.run(first.state)
    await Promise.all([first.completion, second.completion])
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false])
  })
})
