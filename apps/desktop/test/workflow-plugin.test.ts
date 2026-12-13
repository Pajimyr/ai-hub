import { afterEach, describe, expect, it } from "vitest"
import { execFileSync } from "node:child_process"
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { LibSQLStore } from "@mastra/libsql"
import { WorkerDisk } from "../src/server/worker-storage.ts"
import { inspectPlugin, instantiatePlugin, loadPlugins } from "../src/server/workflows/plugins.ts"
import { compileWorkflow, mapWorkflowInput, validateWorkflowDefinition } from "../src/server/workflows/compiler.ts"
import { WorkerWorkflowExecutor } from "../src/server/workflows/executor.ts"
import { workflowDefinitionSchema, type WorkflowJob } from "../src/shared/workflows.ts"

const directories: string[] = []
const executors: WorkerWorkflowExecutor[] = []
afterEach(async () => {
  for (const executor of executors.splice(0)) await executor.close()
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})
const git = (directory: string, ...args: string[]) => execFileSync("git", args, { cwd: directory, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
const fixture = async () => {
  const directory = await mkdtemp(join(tmpdir(), "ai-hub-plugin-"))
  directories.push(directory)
  const source = join(directory, "source"), cache = join(directory, "cache")
  await cp(new URL("../../../examples/workflow-plugin", import.meta.url), source, { recursive: true })
  git(source, "init", "-b", "main")
  git(source, "config", "user.name", "AI Hub fixture")
  git(source, "config", "user.email", "fixture@example.invalid")
  const commit = () => { git(source, "add", "."); git(source, "commit", "-m", "Fixture revision"); return git(source, "rev-parse", "HEAD") }
  const revision = commit()
  const plugin = await inspectPlugin(source, revision, cache, { allowLocal: true })
  const definition = workflowDefinitionSchema.parse(JSON.parse(await readFile(join(source, "workflow.json"), "utf8")))
  const context = { workspaceId: "workspace", runId: "run", config: {}, secret: () => undefined }
  return { directory, source, cache, commit, revision, plugin, definition, context }
}
const waitFor = async (predicate: () => boolean, timeout = 20_000) => {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error("Timed out waiting for workflow")
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}
const jobFor = (f: Awaited<ReturnType<typeof fixture>>, id = "run"): WorkflowJob => ({
  id, workspaceId: "workspace", workerId: "worker", actorId: "owner", eventId: id, triggerId: "manual",
  definition: f.definition, plugins: [f.plugin], input: { name: "Ada" }, createdAt: 1
})

describe("trusted Git plugins and native Mastra composition", () => {
  it("inspects manifests without evaluating code and pins updates to immutable commits", async () => {
    const f = await fixture()
    const marker = join(f.directory, "executed")
    await writeFile(join(f.source, "index.mjs"), `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'yes');\n` + await readFile(join(f.source, "index.mjs"), "utf8"))
    const updatedRevision = f.commit()
    const updated = await inspectPlugin(f.source, undefined, f.cache, { allowLocal: true })
    expect(updated.revision).toBe(updatedRevision)
    expect(updated.revision).not.toBe(f.revision)
    expect(existsSync(marker)).toBe(false)
    await loadPlugins([updated], f.cache, f.context, { sources: [f.source] })
    expect(existsSync(marker)).toBe(true)
    const old = await inspectPlugin(f.source, f.revision, f.cache, { allowLocal: true })
    expect(old.revision).toBe(f.revision)
  })

  it("requires independent worker operator trust and rejects credential-bearing sources", async () => {
    const f = await fixture()
    await expect(loadPlugins([f.plugin], f.cache, f.context, { sources: [] })).rejects.toThrow("has not trusted")
    for (const source of ["https://user:token@example.invalid/repo", "https://example.invalid/repo?token=secret", "https://example.invalid/repo#secret", "ssh://example.invalid/repo", f.source])
      await expect(inspectPlugin(source, undefined, f.cache, { allowLocal: false })).rejects.toThrow()
    await expect(inspectPlugin(f.source, "--upload-pack=bad", f.cache, { allowLocal: true })).rejects.toThrow("Invalid Git revision")
  })

  it("rejects entry traversal, entry symlinks and undeclared native exports", async () => {
    const f = await fixture()
    const manifestPath = join(f.source, "ai-hub-plugin.json")
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
    await writeFile(manifestPath, JSON.stringify({ ...manifest, entry: "../index.mjs" }))
    await expect(inspectPlugin(f.source, f.commit(), f.cache, { allowLocal: true })).rejects.toThrow("relative .mjs")
    await writeFile(manifestPath, JSON.stringify({ ...manifest, entry: "linked.mjs" }))
    await symlink("index.mjs", join(f.source, "linked.mjs"))
    await expect(inspectPlugin(f.source, f.commit(), f.cache, { allowLocal: true })).rejects.toThrow("symlinks")
    await writeFile(manifestPath, JSON.stringify({ ...manifest, exports: { ...manifest.exports, tools: [] } }))
    const invalid = await inspectPlugin(f.source, f.commit(), f.cache, { allowLocal: true })
    const registry = await loadPlugins([invalid], f.cache, f.context, { sources: [f.source] })
    await expect(instantiatePlugin(registry.plugins.get(invalid.id)!, f.context)).rejects.toThrow("do not match")
  })

  it("executes a real tool, custom step and nested Mastra workflow with typed mappings", async () => {
    const f = await fixture()
    const registry = await loadPlugins([f.plugin], f.cache, f.context, { sources: [f.source] })
    const { workflow } = await compileWorkflow(f.definition, registry)
    const run = await workflow.createRun()
    const result = await run.start({ inputData: { name: "Ada" } })
    expect(result.status).toBe("success")
    if (result.status === "success") expect(result.result).toEqual({ text: "HELLO ADA!" })
  })

  it("validates references, ordered mappings and duplicate node IDs before compilation", async () => {
    const f = await fixture()
    expect(() => validateWorkflowDefinition({ ...f.definition, nodes: [{ ...f.definition.nodes[0], export: "missing" }] }, [f.plugin])).toThrow("Unknown tool export")
    expect(() => validateWorkflowDefinition({ ...f.definition, nodes: [{ ...f.definition.nodes[0], input: "{{outputs.future.text}}" }] }, [f.plugin])).toThrow("previous node")
    expect(() => validateWorkflowDefinition({ ...f.definition, nodes: [f.definition.nodes[0], f.definition.nodes[0]] }, [f.plugin])).toThrow("Duplicate")
    expect(mapWorkflowInput({ data: "{{input.data}}", text: "value {{input.number}}" }, { input: { data: [1, false], number: 12 } })).toEqual({ data: [1, false], text: "value 12" })
    expect(() => mapWorkflowInput("{{input.toString}}", { input: {} })).toThrow("does not exist")
    expect(() => mapWorkflowInput("{{input.missing}}", { input: {} })).toThrow("does not exist")
  })

  it("persists worker receipt and Mastra snapshots; redelivery and restart do not replay", async () => {
    const f = await fixture(), dir = join(f.directory, "worker")
    const executor = new WorkerWorkflowExecutor(dir, { sources: [f.source] })
    executors.push(executor)
    const job = jobFor(f)
    job.webhook = { handler: { pluginId: "example", export: "message" }, headers: {}, body: { name: "webhook" } }
    await expect(executor.accept([job], [])).rejects.toThrow("unauthorized workspace")
    await executor.accept([job], ["workspace"])
    await waitFor(() => executor.results()[0]?.status === "success")
    expect(executor.results()[0]?.output).toEqual({ text: "HELLO WEBHOOK!" })
    await waitFor(() => executor.active.size === 0)
    const store = new LibSQLStore({ id: "test-read", url: `file:${join(dir, "mastra/workspace/run.db")}` })
    try {
      await store.init()
      const workflows = await store.getStore("workflows")
      const snapshot = await workflows!.loadWorkflowSnapshot({ runId: "run", workflowName: "workspace-greeting-r1-run" })
      expect(snapshot?.status).toBe("success")
    } finally { await store.close() }
    await executor.accept([job], ["workspace"])
    expect(executor.active.size).toBe(0)
    await expect(executor.accept([{ ...job, input: { name: "different" } }], ["workspace"])).rejects.toThrow("different immutable request")
    await executor.close()
    executors.splice(executors.indexOf(executor), 1)
    const restarted = new WorkerWorkflowExecutor(dir, { sources: [f.source] })
    executors.push(restarted)
    await restarted.accept([job], ["workspace"])
    expect(restarted.active.size).toBe(0)
    expect(restarted.results()[0]?.status).toBe("success")
  })

  it("marks uncertain execution interrupted after crash without re-running plugin code", async () => {
    const f = await fixture(), dir = join(f.directory, "worker")
    const disk = new WorkerDisk(join(dir, "workflow-receipts.json"), () => ({ receipts: [{ job: jobFor(f), result: { id: "run", status: "running", updatedAt: 1 } }] }))
    await disk.close()
    const executor = new WorkerWorkflowExecutor(dir, { sources: [f.source] })
    executors.push(executor)
    expect(executor.results()[0]?.status).toBe("interrupted")
    await executor.accept([jobFor(f)], ["workspace"])
    expect(executor.active.size).toBe(0)
  })

  it("resolves config references on the worker and cooperatively cancels plugin webhooks", async () => {
    const f = await fixture()
    const source = await readFile(join(f.source, "index.mjs"), "utf8")
    await writeFile(join(f.source, "index.mjs"), source.replace('message: ({ body }) => z.object({ name: z.string() }).parse(body)', `message: async (_event, context) => { await new Promise((_resolve, reject) => { context.signal.addEventListener('abort', () => reject(new Error('aborted')), {once:true}); }); return {name:'never'} }`))
    f.plugin = await inspectPlugin(f.source, f.commit(), f.cache, { allowLocal: true })
    const executor = new WorkerWorkflowExecutor(join(f.directory, "worker"), { sources: [f.source] })
    executors.push(executor)
    const job = jobFor(f)
    job.webhook = { handler: { pluginId: "example", export: "message" }, headers: {}, body: {} }
    await executor.accept([job], ["workspace"])
    await waitFor(() => existsSync(join(f.directory, "worker/workflow-plugins")))
    // Wait until the asynchronous Git load has entered the handler, then cancel its signal.
    await new Promise(resolve => setTimeout(resolve, 150))
    executor.cancel([job.id])
    await waitFor(() => executor.active.size === 0)
    expect(executor.results()[0]?.status).toBe("cancelled")
    const definition = structuredClone(f.definition)
    definition.nodes[0]!.configRefs = { prefix: "MISSING" }
    const registry = await loadPlugins([f.plugin], f.cache, f.context, { sources: [f.source] })
    await expect(compileWorkflow(definition, registry)).rejects.toThrow("configuration reference MISSING")
  })
  it("resolves mandatory factory configuration before constructing native exports", async () => {
    const f = await fixture()
    const entry = join(f.source, "index.mjs")
    const source = await readFile(entry, "utf8")
    await writeFile(entry, source.replace('(_context) => {', `(context) => { if (!context.config.prefix) throw new Error('Missing factory prefix');`).replace('`Hello ${name}`', '`${context.config.prefix} ${name}`'))
    f.plugin = await inspectPlugin(f.source, f.commit(), f.cache, { allowLocal: true })
    const job = jobFor(f)
    job.definition.nodes.forEach(node => { node.configRefs = { prefix: "GREETING_PREFIX" } })
    const executor = new WorkerWorkflowExecutor(join(f.directory, "worker"), { sources: [f.source], config: { GREETING_PREFIX: "Configured" } })
    executors.push(executor)
    await executor.accept([job], ["workspace"])
    await waitFor(() => executor.results()[0]?.status === "success" || executor.results()[0]?.status === "failed")
    expect(executor.results()[0]).toMatchObject({ status: "success", output: { text: "CONFIGURED ADA!" } })
  })

})
