import { EventEmitter } from "node:events"
import { PassThrough } from "node:stream"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { codexHarness, codexProvider } from "../src/server/providers/codex.ts"
import type { HarnessContext, HarnessEvent, HarnessInput } from "../src/core/harness/harness.ts"
import type { ThreadEvent } from "@openai/codex-sdk"

const sdk = vi.hoisted(() => ({ constructor: vi.fn(), start: vi.fn(), resume: vi.fn(), stream: vi.fn(), spawn: vi.fn(), stop: vi.fn() }))
vi.mock("@openai/codex-sdk", () => ({ Codex: class {
  constructor(options: unknown) { sdk.constructor(options) }
  startThread = sdk.start
  resumeThread = sdk.resume
} }))
vi.mock("node:child_process", async (original) => ({ ...await original<object>(), spawn: sdk.spawn }))
vi.mock("../src/server/providers/util.ts", async (original) => ({ ...await original<object>(), killTree: sdk.stop }))
const input: HarnessInput = { model: "default", prompt: "hello", instructions: "", cwd: "/tmp", mode: "ask", files: [] }
const completed: ThreadEvent = { type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 3, output_tokens: 4, cache_write_input_tokens: 0, reasoning_output_tokens: 0 } }
function context(controller = new AbortController()) {
  const events: HarnessEvent[] = []
  const ctx: HarnessContext = { threadId: "app", replyId: "reply", signal: controller.signal, emit: (event) => events.push(event), ask: async () => ({ behavior: "deny" }) }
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
    expect(await codexHarness(true, []).run(input, ctx)).toEqual({ status: "completed" })
    expect(events).toContainEqual({ type: "session", id: "session" })
    expect(events.filter((event) => event.type === "delta")).toEqual([
      { type: "delta", block: "text", text: "hel" }, { type: "delta", block: "text", text: "lo" }
    ])
    expect(events).toContainEqual(expect.objectContaining({ type: "tool", tool: expect.objectContaining({ status: "error", output: "failed" }) }))
    expect(events).toContainEqual({ type: "usage", usage: { input: 10, cached: 3, output: 4 } })
  })
  it("resumes sessions with model, effort and sandbox without overriding native auth", async () => {
    await codexHarness(true, []).run({ ...input, resume: "prior", model: "chosen", effort: "high", instructions: "Project rules" }, context().ctx)
    expect(sdk.resume).toHaveBeenCalledWith("prior", expect.objectContaining({ model: "chosen", modelReasoningEffort: "high", approvalPolicy: "untrusted", sandboxMode: "workspace-write", workingDirectory: "/tmp" }))
    expect(sdk.constructor).toHaveBeenCalledWith({ config: { developer_instructions: "Project rules" } })
    expect(sdk.start).not.toHaveBeenCalled()
  })
  it("passes attachments and cancellation to the SDK", async () => {
    const { ctx } = context()
    await codexHarness(true, []).run({ ...input, files: [{ id: "image", name: "image.png", mime: "image/png", size: 2, path: "/tmp/image.png" }] }, ctx)
    expect(sdk.stream).toHaveBeenCalledWith(expect.arrayContaining([{ type: "local_image", path: "/tmp/image.png" }]), { signal: expect.any(AbortSignal) })
  })
  it.each<ThreadEvent[]>([[{ type: "turn.failed", error: { message: "failure" } }], [{ type: "error", message: "failure" }], []])("requires explicit completion", async (...events) => {
    stream(events)
    expect(await codexHarness(true, []).run(input, context().ctx)).toMatchObject({ status: "failed" })
  })
  it("waits for SDK stream cleanup when aborted", async () => {
    const controller = new AbortController()
    const cleanup = vi.fn()
    sdk.stream.mockResolvedValue({ events: (async function*() {
      try { controller.abort(); yield { type: "turn.started" } } finally { cleanup() }
    })() })
    expect(await codexHarness(true, []).run(input, context(controller).ctx)).toEqual({ status: "interrupted" })
    expect(cleanup).toHaveBeenCalledOnce()
  })
  it("does not start an already cancelled run", async () => {
    const controller = new AbortController(); controller.abort()
    expect(await codexHarness(true, []).run(input, context(controller).ctx)).toEqual({ status: "interrupted" })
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
    expect(await codexHarness(true, []).run({ ...input, resources, skillsRoot: "/tmp/skills" }, context().ctx)).toEqual({ status: "completed" })
    expect(sdk.constructor).toHaveBeenCalledWith({ config: {
      developer_instructions: expect.stringContaining('directory="/tmp/skills/review"'),
      mcp_servers: { inherited: { enabled: false }, workspace: { url: "https://example.com/mcp", enabled: true } }
    } })
    expect(sdk.stop).toHaveBeenCalledOnce()
    expect(sdk.stream).toHaveBeenCalledOnce()
  })
  it("reports SDK execution errors without claiming completion", async () => {
    sdk.stream.mockRejectedValue(new Error("SDK execution failed"))
    expect(await codexHarness(true, []).run(input, context().ctx)).toEqual({ status: "failed", message: "SDK execution failed" })
  })

  it("executes the prepared Harness prompt command through the SDK", async () => {
    const harness = codexHarness(true, [])
    expect(await harness.commands.prompt.run({ input, context: context().ctx })).toEqual({ status: "completed" })
    expect(sdk.stream).toHaveBeenCalledOnce()
  })

})
