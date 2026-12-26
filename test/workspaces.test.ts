import { readDocument } from "../src/server/database.ts"
import { storageSettled } from "../src/server/evolu/client.ts"
import { mkdtempSync, rmSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { Stream } from "effect"
import { fixtureRuntime } from "./fixtures/harness.ts"
import type { HarnessRuntime } from "../src/server/harness/index.ts"
import { Broker, type Job } from "../src/server/workspaces/broker.ts"
import { emptyResources, newAccount, WorkspaceHub } from "../src/server/workspaces/hub.ts"
import { Pipelines } from "../src/server/workspaces/pipelines.ts"
import { publicRepo } from "../src/server/workspaces/resources.ts"
import { interpolate, mapValues, type Pipeline, type Workspace } from "../src/shared/workspaces.ts"

const dirs: string[] = [],
  hubs: WorkspaceHub[] = []
const dir = () => {
  const path = mkdtempSync(join(tmpdir(), "ai-hub-test-"))
  dirs.push(path)
  return path
}
const providers = fixtureRuntime
const hub = (path = dir()) => {
  const h = new WorkspaceHub(path, "test-token", providers)
  hubs.push(h)
  return h
}
afterEach(async () => {
  await Promise.all(hubs.splice(0).map((h) => h.close()))
  // Background saves must land before their directory goes away.
  await storageSettled().catch(() => {})
  for (const p of dirs.splice(0)) rmSync(p, { recursive: true, force: true })
})
const snapshot = async (h: WorkspaceHub, w: Workspace) =>
  h.runtime(w.id).runPromise((await h.chat(w.id)).events.pipe(Stream.take(1), Stream.runCollect))
const wait = async (predicate: () => boolean | Promise<boolean>) => {
  const deadline = Date.now() + 5000
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error("Timed out")
    await new Promise((done) => setTimeout(done, 20))
  }
}
const pollInput = (ids: string[], active: string[] = []) => ({
  capacity: 1,
  workspaces: ids,
  roots: ["/work"],
  providers: fixtureRuntime.infos,
  active
})
const job = (id: string, workspaceId: string, createdAt: number, patch: Partial<Job> = {}): Job => ({
  id,
  workspaceId,
  threadId: id,
  actorId: "owner",
  provider: "claude",
  status: "queued",
  createdAt,
  request: {
    model: "demo-fast",
    effort: undefined,
    prompt: "hello",
    instructions: "",
    resume: undefined,
    cwd: `/work/${id}`,
    mode: "ask",
    files: []
  },
  resources: emptyResources(),
  events: [],
  ...patch
})

describe("workspace boundaries and membership", () => {
  it("keeps independent projects, settings, threads and data files", async () => {
    const h = hub(),
      a = h.create("owner", "A", "local"),
      b = h.create("owner", "B", "local")
    await h.assignWorker(a.id, "owner", h.view("owner").workers.find(worker => worker.local)!.id)
    const chat = await h.chat(a.id)
    const thread = await h.runtime(a.id).runPromise(chat.createThread(undefined, "claude", "demo-fast"))
    await h.runtime(a.id).runPromise(chat.createProject(dir()))
    const events = await snapshot(h, b)
    expect(events[0]).toMatchObject({ type: "snapshot", threads: [], projects: [] })
    expect((await snapshot(h, a))[0]).toMatchObject({ threads: [expect.objectContaining({ id: thread.id })] })
    expect(readDocument(join(h.dataDir, "workspaces", a.id), "data.json")).toContain(thread.id)
    await expect(
      h.runtime(b.id).runPromise((await h.chat(b.id)).updateThread(thread.id, { title: "leak" }))
    ).rejects.toThrow()
  })
  it("requires a specific invitation and acceptance; local workspace stays single-owner", () => {
    const h = hub(),
      w = h.create("owner", "Team", "server"),
      member = newAccount("Člen")
    h.disk.value.accounts.push(member)
    expect(() => h.role(w.id, member.id)).toThrow("Nemáte přístup")
    expect(() => h.accept(w.id, member.id)).toThrow("Pozvánka")
    h.invite(w.id, "owner", member.id)
    expect(() => h.role(w.id, member.id)).toThrow()
    h.accept(w.id, member.id)
    expect(h.role(w.id, member.id)).toBe("member")
    expect(() => h.invite("local", "owner", member.id)).toThrow("jediného vlastníka")
    expect(h.view(member.id).workspaces.map((workspace) => workspace.id)).toEqual([w.id])
    expect(h.view(member.id)).not.toHaveProperty("token")
    expect(JSON.stringify(h.view(member.id))).not.toContain(member.token)
  })
  it("reserves admin promotion, deletion and ownership transfer to the owner", async () => {
    const h = hub(),
      w = h.create("owner", "Team", "server")
    w.members.alice = "admin"
    w.members.bob = "member"
    await expect(h.member(w.id, "alice", "bob", "admin")).rejects.toThrow("oprávnění")
    await expect(h.member(w.id, "owner", "owner", "remove")).rejects.toThrow("vlastnictví")
    h.transfer(w.id, "owner", "alice")
    expect(w.members.owner).toBe("owner")
    h.transfer(w.id, "alice", "alice")
    expect(w.members.alice).toBe("owner")
    expect(w.members.owner).toBe("admin")
    expect(Object.values(w.members).filter((r) => r === "owner")).toHaveLength(1)
  })
  it("members can stop their own runs, admins can stop any, removal revokes access", async () => {
    const h = hub(),
      w = h.create("owner", "Team", "server")
    w.members.alice = "member"
    w.members.bob = "member"
    h.noteActor(w.id, "thread", "alice")
    await expect(h.authorize(w.id, "bob", "POST", "/api/threads/thread/interrupt")).rejects.toThrow(
      "Cizí běh"
    )
    await expect(h.authorize(w.id, "alice", "POST", "/api/threads/thread/interrupt")).resolves.toBeUndefined()
    await expect(h.authorize(w.id, "owner", "POST", "/api/threads/thread/interrupt")).resolves.toBeUndefined()
    await h.member(w.id, "owner", "alice", "remove")
    expect(() => h.role(w.id, "alice")).toThrow()
    await expect(h.authorize(w.id, "bob", "PUT", "/api/settings")).rejects.toThrow("oprávnění")
  })
  it("enforces maximum permission mode", () => {
    const h = hub(),
      w = h.create("owner", "Team", "server")
    w.resources = { ...w.resources, maxMode: "ask" }
    expect(() => h.assertMode(w.id, "plan")).not.toThrow()
    expect(() => h.assertMode(w.id, "full")).toThrow("pravidla")
  })
})
describe("worker scheduling and durable recovery", () => {
  it("runs a thread from another PC inside the selected worker root", () => {
    const broker = new Broker(dir()), worker = broker.register("owner", "W")
    worker.approved = ["a"]
    const queued = job("portable", "a", 1, { requestedWorker: worker.id })
    queued.request = { ...queued.request, cwd: "/Users/bob/threads/portable" }
    broker.disk.value.jobs.push(queued)
    expect(broker.poll(worker, pollInput(["a"])).jobs).toHaveLength(1)
    expect(queued.request.cwd).toBe("/work/ai-hub-workspaces/a/threads/portable")
  })
  it("reports an inaccessible project on a selected worker instead of waiting forever", () => {
    const broker = new Broker(dir()), worker = broker.register("owner", "W")
    worker.approved = ["a"]
    const queued = job("project", "a", 1, { requestedWorker: worker.id })
    queued.request = { ...queued.request, project: true, cwd: "/Users/bob/project" }
    broker.disk.value.jobs.push(queued)
    expect(broker.poll(worker, pollInput(["a"])).jobs).toHaveLength(0)
    expect(queued.status).toBe("interrupted")
    expect(queued.reason).toContain("adresáři projektu")
  })
  it("selects oldest eligible work across workspaces with one shared capacity", () => {
    const broker = new Broker(dir()),
      worker = broker.register("owner", "W")
    worker.approved = ["a", "b"]
    broker.disk.value.jobs.push(job("new", "a", 20), job("old", "b", 10))
    expect(broker.poll(worker, pollInput(["a", "b"])).jobs.map((j) => j.id)).toEqual(["old"])
    expect(broker.poll(worker, pollInput(["a", "b"], ["old"])).jobs).toEqual([])
  })
  it("requires operator consent, owner approval, matching provider and requested worker", () => {
    const broker = new Broker(dir()),
      worker = broker.register("owner", "W")
    broker.disk.value.jobs.push(job("x", "a", 1))
    expect(broker.poll(worker, pollInput(["a"])).jobs).toEqual([])
    worker.approved = ["a"]
    expect(broker.poll(worker, pollInput([])).jobs).toEqual([])
    expect(broker.poll(worker, { ...pollInput(["a"]), providers: [] }).jobs).toEqual([])
    broker.disk.value.jobs[0]!.requestedWorker = "different"
    expect(broker.poll(worker, pollInput(["a"])).jobs).toEqual([])
    delete broker.disk.value.jobs[0]!.requestedWorker
    worker.providerIds = []
    expect(broker.poll(worker, pollInput(["a"])).jobs).toEqual([])
    worker.providerIds = ["claude"]
    expect(broker.poll(worker, pollInput(["a"])).jobs).toHaveLength(1)
  })
  it("forgets a removed worker and cancels its unfinished jobs", () => {
    const path = dir(),
      broker = new Broker(path),
      worker = broker.register("owner", "W"),
      other = broker.register("owner", "Other")
    worker.approved = ["a"]
    broker.disk.value.jobs.push(job("running", "a", 1), { ...job("pinned", "a", 2), requestedWorker: worker.id }, job("free", "a", 3))
    broker.poll(worker, { ...pollInput(["a"]), capacity: 1 })
    expect(broker.remove(worker.id)?.cancelled).toEqual(["running", "pinned"])
    expect(broker.disk.value.jobs.map(j => j.status)).toEqual(["cancelled", "cancelled", "queued"])
    const restored = new Broker(path)
    expect(restored.authenticate(worker.token)).toBeUndefined()
    expect(restored.view().map(w => w.id)).toEqual([other.id])
    expect(broker.remove("missing")).toBeUndefined()
  })
  it("never reassigns running work after coordinator restart or missing worker", () => {
    const path = dir(),
      broker = new Broker(path),
      worker = broker.register("owner", "W")
    worker.approved = ["a"]
    broker.disk.value.jobs.push(job("x", "a", 1))
    broker.poll(worker, pollInput(["a"]))
    const restored = new Broker(path),
      same = restored.authenticate(worker.token)!,
      other = restored.register("owner", "Other")
    other.approved = ["a"]
    expect(restored.poll(other, pollInput(["a"])).jobs).toEqual([])
    restored.poll(same, pollInput(["a"]))
    expect(restored.disk.value.jobs[0]?.status).toBe("interrupted")
    expect(restored.poll(other, pollInput(["a"])).jobs).toEqual([])
  })
  it("deduplicates replayed output and keeps late abandoned output on its original job", () => {
    const broker = new Broker(dir()),
      worker = broker.register("owner", "W")
    worker.approved = ["a"]
    broker.disk.value.jobs.push(job("x", "a", 1))
    broker.poll(worker, pollInput(["a"]))
    const events: Job["events"] = [{ type: "delta", block: "x", text: "hello" }]
    broker.ingest(worker, "x", 0, events)
    broker.ingest(worker, "x", 0, events)
    expect(broker.disk.value.jobs[0]?.events).toEqual(events)
    broker.disk.value.jobs[0]!.status = "abandoned"
    let delivered = false
    broker.listeners.set("x", {
      offset: 0,
      emit: () => {
        delivered = true
      },
      ask: async () => ({ behavior: "deny" })
    })
    broker.ingest(worker, "x", 1, [{ type: "completed" }], undefined, true)
    expect(delivered).toBe(false)
    expect(broker.disk.value.jobs[0]?.status).toBe("abandoned")
    expect(broker.disk.value.jobs[0]?.events).toHaveLength(2)
  })
  it("revoking a worker queues a stop without silently moving its job", () => {
    const broker = new Broker(dir()),
      worker = broker.register("owner", "W")
    worker.approved = ["a"]
    broker.disk.value.jobs.push(job("x", "a", 1))
    broker.poll(worker, pollInput(["a"]))
    broker.revoke(worker.id, "a")
    expect(broker.poll(worker, pollInput(["a"], ["x"])).cancel).toContain("x")
    expect(broker.disk.value.jobs[0]?.status).toBe("cancelled")
  })
  it("does not execute another client's synchronized reply and can stop an orphaned reply", async () => {
    const path = dir(), first = hub(path), w = first.create("owner", "Remote", "server")
    const worker = first.broker.register("owner", "Remote")
    worker.approved = [w.id]
    first.broker.poll(worker, pollInput([w.id]))
    const chat = await first.chat(w.id), runtime = first.runtime(w.id)
    const thread = await runtime.runPromise(chat.createThread(undefined, "claude", "demo-fast"))
    await runtime.runPromise(chat.send(thread.id, "accepted", [], [], () => first.noteActor(w.id, thread.id, "owner")))
    await wait(() => first.broker.disk.value.jobs.length === 1)
    await first.close()
    hubs.splice(hubs.indexOf(first), 1)
    // The second client receives messages, but does not own the original queue.
    const second = hub(path)
    second.broker.disk.value.jobs = []
    second.broker.disk.save()
    const received = await second.chat(w.id)
    expect(second.broker.disk.value.jobs).toHaveLength(0)
    await second.runtime(w.id).runPromise(received.interrupt(thread.id))
    const events = await snapshot(second, w)
    expect([...events][0]).toMatchObject({ threads: [expect.objectContaining({ messages: expect.arrayContaining([expect.objectContaining({ role: "assistant", status: "interrupted" })]) })] })
  })
  it.each(["local", "server"] as const)("recovers queued and running %s workspace jobs without creating a duplicate", async (kind) => {
    const path = dir(),
      first = hub(path),
      w = first.create("owner", "Recovery", kind)
    if (kind === "local") await first.assignWorker(w.id, "owner", first.view("owner").workers.find(item => item.local)!.id)
    else {
      const worker = first.broker.register("owner", "Remote")
      worker.approved = [w.id]
      first.broker.poll(worker, pollInput([w.id]))
    }
    const chat = await first.chat(w.id),
      runtime = first.runtime(w.id)
    const thread = await runtime.runPromise(chat.createThread(undefined, "claude", "demo-fast"))
    await runtime.runPromise(
      chat.send(thread.id, "accepted", [], [], () => first.noteActor(w.id, thread.id, "owner"))
    )
    await wait(() => first.broker.disk.value.jobs.length === 1)
    const jobId = first.broker.disk.value.jobs[0]!.id
    await first.close()
    hubs.splice(hubs.indexOf(first), 1)
    expect(first.broker.disk.value.jobs[0]?.status).toBe("queued")
    const second = hub(path)
    await second.chat(w.id)
    await wait(() => second.broker.listeners.has(jobId))
    expect(second.broker.disk.value.jobs).toHaveLength(1)
    expect(second.broker.disk.value.jobs[0]?.id).toBe(jobId)
  })
})
const setupPipeline = () => {
  const h = hub(),
    w = h.create("owner", "Server", "server")
  const worker = h.broker.register("owner", "Remote")
  worker.approved = [w.id]
  h.broker.poll(worker, pollInput([w.id]))
  const pipeline: Pipeline = {
    id: "p",
    name: "Test",
    enabled: true,
    responsibleId: "owner",
    secret: "",
    threadId: "",
    keyPath: "issue.id",
    filterPath: "action",
    filterValue: "opened",
    steps: [{ kind: "approval", value: "Review" }]
  }
  w.pipelines.push(pipeline)
  h.disk.save()
  return { h, w, pipeline, pipelines: new Pipelines(h) }
}
describe("pipelines and resources", () => {
  it("deduplicates event IDs, snapshots definitions and persists original inputs", () => {
    const { h, w, pipeline, pipelines } = setupPipeline()
    const event = { issue: { id: 1 }, action: "opened" }
    const run = pipelines.accept(w.id, pipeline.id, "delivery", event)
    w.pipelines = [{ ...pipeline, steps: [{ kind: "http", value: "new" }] }]
    expect(pipelines.accept(w.id, pipeline.id, "delivery", event)).toBe(run)
    const restored = new Pipelines(h)
    expect(restored.disk.value.runs).toHaveLength(1)
    expect(restored.disk.value.runs[0]?.pipeline.steps[0]?.kind).toBe("approval")
    expect(restored.disk.value.runs[0]?.event).toEqual(event)
    expect(pipelines.accept(w.id, pipeline.id, "skip", { action: "closed" })).toEqual({ ignored: true })
  })
  it("preserves approvals after restart and never automatically repeats an unknown HTTP effect", () => {
    const { h, w, pipelines } = setupPipeline()
    pipelines.accept(w.id, "p", "one", { issue: { id: 1 }, action: "opened" })
    const run = pipelines.disk.value.runs[0]!
    run.status = "approval"
    pipelines.disk.save()
    expect(new Pipelines(h).disk.value.runs[0]?.status).toBe("approval")
    run.status = "running"
    pipelines.disk.save()
    const restored = new Pipelines(h),
      recovered = restored.disk.value.runs[0]!
    expect(recovered.status).toBe("unknown")
    expect(() => restored.action(run.id, "retry", "owner", false)).toThrow("podruhé")
    restored.action(run.id, "complete", "owner", false)
    expect(recovered.index).toBe(1)
    expect(recovered.status).toBe("queued")
  })
  it("keeps events to the same key ordered and does not repeat completed steps", async () => {
    const { h, w, pipelines } = setupPipeline()
    pipelines.accept(w.id, "p", "one", { issue: { id: 1 }, action: "opened" })
    pipelines.accept(w.id, "p", "two", { issue: { id: 1 }, action: "opened" })
    await pipelines.tick()
    await wait(() => pipelines.disk.value.runs[0]?.status === "approval")
    expect(pipelines.disk.value.runs[1]?.status).toBe("queued")
    pipelines.action(pipelines.disk.value.runs[0]!.id, "approve", "owner", false)
    await pipelines.tick()
    await wait(() => pipelines.disk.value.runs[0]?.status === "done")
    await pipelines.tick()
    await wait(() => pipelines.disk.value.runs[1]?.status === "approval")
    expect(pipelines.disk.value.runs[1]?.threadId).toBe(pipelines.disk.value.runs[0]?.threadId)
    expect(h.disk.value.workspaces).toContain(w)
  })
  it("substitutes input values without executing expressions", () => {
    expect(
      interpolate("{{event.issue.title}} {{outputs.0}} {{event.missing}}", {
        event: { issue: { title: "Hello" } },
        outputs: ["World"]
      })
    ).toBe("Hello World ")
    expect(interpolate("{{event.constructor}}", { event: {} })).toBe("")
  })
  it("accepts only public HTTPS GitHub repository URLs", () => {
    expect(publicRepo("https://github.com/Pajimyr/ai-hub")).toBe("https://github.com/Pajimyr/ai-hub")
    for (const url of [
      "file:///tmp/x",
      "https://user:pass@github.com/a/b",
      "ssh://github.com/a/b",
      "https://localhost/a/b",
      "https://github.com/a/b/tree/main"
    ])
      expect(() => publicRepo(url)).toThrow()
  })
  it("captures resources at the start of a local run", async () => {
    const path = dir()
    let seen: unknown
    const capture: HarnessRuntime["Service"] = {
      ...fixtureRuntime,
      execute: async (_id, request) => {
        seen = structuredClone(request.resources)
        request.emit({ type: "completed" })
      }
    }
    const h = new WorkspaceHub(path, "test", capture)
    hubs.push(h)
    const w = h.create("owner", "Local", "local")
    await h.assignWorker(w.id, "owner", h.view("owner").workers.find(worker => worker.local)!.id)
    const chat = await h.chat(w.id)
    w.resources = {
      ...w.resources,
      skills: [{ name: "one", content: "original", revision: "1", source: "repo" }]
    }
    const thread = await h.runtime(w.id).runPromise(chat.createThread(undefined, "claude", "demo-fast"))
    await h.runtime(w.id).runPromise(chat.send(thread.id, "hi", [], []))
    w.resources = emptyResources()
    await wait(async () => { await h.tickLocalWorkers(); return !!seen })
    expect(seen).toMatchObject({ skills: [{ name: "one", revision: "1" }] })
  })
})

describe("worker files and skill snapshots", () => {
  it("rejects symlink escapes before creating a worker directory", async () => {
    const { symlinkSync, mkdirSync } = await import("node:fs")
    const { workerDirectory } = await import("../src/server/workspaces/files.ts")
    const root = dir(),
      outside = dir()
    mkdirSync(join(root, "project"))
    symlinkSync(outside, join(root, "escape"))
    expect(workerDirectory(join(root, "project", "new"), [root])).toBe(join(root, "project", "new"))
    expect(() => workerDirectory(join(root, "escape", "new"), [root])).toThrow("přístup")
    expect(() => workerDirectory(outside, [root])).toThrow("přístup")
  })
  it("copies supporting skill files, isolates versions and rejects traversal", async () => {
    const { materializeSkills } = await import("../src/server/workspaces/resources.ts")
    const root = dir()
    const resources = {
      ...emptyResources(),
      skills: [
        {
          name: "example",
          source: "repo",
          revision: "1",
          content: "Version one",
          files: { "scripts/run.py": Buffer.from("print('one')").toString("base64") }
        }
      ]
    }
    const first = materializeSkills(resources, root)
    expect(readFileSync(join(first, "example", "scripts", "run.py"), "utf8")).toBe("print('one')")
    const second = materializeSkills(
      { ...resources, skills: [{ ...resources.skills[0]!, content: "Version two", revision: "2" }] },
      root
    )
    expect(second).not.toBe(first)
    expect(readFileSync(join(first, "example", "SKILL.md"), "utf8")).toBe("Version one")
    expect(() =>
      materializeSkills(
        { ...resources, skills: [{ ...resources.skills[0]!, files: { "../../escape": "eA==" } }] },
        root
      )
    ).toThrow("adresáři")
  })
})

it("maps untrusted webhook text as HTTP data without changing URL or headers", () => {
  const payload = JSON.stringify({ injected: true, url: "https://attacker.example", body: "untrusted" })
  const input = { url: "https://example.com", body: { title: "{{event.title}}", issue: "{{event.issue}}" } }
  expect(mapValues(input, { event: { title: payload, issue: { id: 1 } } })).toEqual({
    url: "https://example.com",
    body: { title: payload, issue: { id: 1 } }
  })
})


describe("managed local workers", () => {
  it("creates a worker from the client, gates providers and stops execution when disabled", async () => {
    const h = hub(), w = h.create("owner", "Team", "server")
    const worker = h.configureLocalWorker(w.id, "owner", { enabled: true, providers: ["claude"], roots: ["/"], capacity: 1 })
    expect(worker).not.toHaveProperty("token")
    expect(h.broker.runtime(w.id, providers.infos, () => ({ threadId: "t", actorId: "owner", resources: emptyResources() })).infos.map(p => p.id)).toEqual(["claude"])
    const chat = await h.chat(w.id), runtime = h.runtime(w.id)
    const thread = await runtime.runPromise(chat.createThread(undefined, "claude", "demo-fast"))
    await runtime.runPromise(chat.send(thread.id, "local worker", [], [], () => h.noteActor(w.id, thread.id, "owner")))
    await wait(async () => { await h.tickLocalWorkers(); return h.broker.disk.value.jobs[0]?.status === "done" })
    expect(h.broker.disk.value.jobs[0]?.workerId).toBe(worker.id)
    h.configureLocalWorker(w.id, "owner", { enabled: false, providers: ["claude"], roots: ["/"], capacity: 1 })
    expect(h.view("owner").workers.find(item => item.id === worker.id)?.enabled).toBe(false)
    expect(h.broker.runtime(w.id, providers.infos, () => ({ threadId: "t", actorId: "owner", resources: emptyResources() })).infos).toEqual([])
  })
})


it("stops a managed local worker and never starts its waiting execution", async () => {
  let starts = 0
  const controlled = new WorkspaceHub(dir(), "token", { ...providers, execute: async (_id, request) => {
    starts++
    await new Promise<void>(resolve => request.signal.addEventListener("abort", () => resolve(), { once: true }))
  } })
  hubs.push(controlled)
  const workspace = controlled.workspace("local")
  const request = { cwd: controlled.dataDir, model: "demo-fast", effort: undefined, prompt: "test", instructions: "", mode: "ask" as const, resume: undefined, files: [], signal: new AbortController().signal, emit: () => {}, ask: async () => ({ behavior: "deny" as const }) }
  const first = controlled.localWorkers.execute(workspace.id, "claude", { ...request, replyId: "first" }).catch(error => error)
  await wait(() => starts === 1)
  const waiting = controlled.localWorkers.execute(workspace.id, "claude", { ...request, replyId: "waiting" }).catch(error => error)
  controlled.configureLocalWorker(workspace.id, "owner", { enabled: false, providers: ["claude"], roots: [controlled.dataDir], capacity: 1 })
  expect(await first).toBeInstanceOf(Error)
  expect(await waiting).toBeInstanceOf(Error)
  expect(starts).toBe(1)
})

it("assigns one worker to multiple workspaces and routes both through that worker", async () => {
  const h = hub(), a = h.create("owner", "A", "local"), b = h.create("owner", "B", "server")
  const shared = h.view("owner").workers.find(worker => worker.local)!
  await h.assignWorker(a.id, "owner", shared.id)
  await h.assignWorker(b.id, "owner", shared.id)
  h.configureLocalWorker(a.id, "owner", { enabled: true, providers: ["claude"], roots: ["/"], capacity: 1 }, shared.id)
  expect(h.broker.view().find(worker => worker.id === shared.id)?.approved).toEqual(expect.arrayContaining([a.id, b.id]))
  for (const workspace of [a, b]) {
    const chat = await h.chat(workspace.id), runtime = h.runtime(workspace.id)
    const thread = await runtime.runPromise(chat.createThread(undefined, "claude", "demo-fast"))
    await runtime.runPromise(chat.send(thread.id, "shared worker", [], [], () => h.noteActor(workspace.id, thread.id, "owner")))
  }
  await wait(async () => { await h.tickLocalWorkers(); return h.broker.disk.value.jobs.filter(run => [a.id, b.id].includes(run.workspaceId) && run.status === "done").length === 2 })
  expect(h.broker.disk.value.jobs.filter(run => [a.id, b.id].includes(run.workspaceId)).every(run => run.workerId === shared.id)).toBe(true)
  await h.assignWorker(a.id, "owner", shared.id, false)
  expect(h.broker.view().find(worker => worker.id === shared.id)?.approved).toContain(b.id)
  expect(h.broker.view().find(worker => worker.id === shared.id)?.approved).not.toContain(a.id)
}, 15_000)

it("does not create implicit workers for new workspaces or grant access to another operator's worker", async () => {
  const h = hub(), w = h.create("owner", "Unassigned", "local")
  expect(h.view("owner").workers).toHaveLength(1)
  await expect(h.runtime(w.id).runPromise((await h.chat(w.id)).createThread(undefined, "claude", "demo-fast"))).rejects.toThrow("worker")
  const other = newAccount("Other")
  h.disk.value.accounts.push(other)
  const foreign = h.broker.register(other.id, "Private device")
  await expect(h.assignWorker(w.id, "owner", foreign.id)).rejects.toThrow("nezpřístupnil")
  expect(() => h.noteActor(w.id, "thread", "owner", foreign.id)).toThrow("není přiřazený")
  const path = h.dataDir
  await h.close()
  const reopened = hub(path)
  expect(reopened.broker.view().some(worker => worker.approved.includes(w.id))).toBe(false)
})

it("retains worker-side consent granted in the UI across remote heartbeats", async () => {
  const h = hub(), w = h.create("owner", "Server", "server")
  const worker = h.broker.register("owner", "Remote")
  await h.assignWorker(w.id, "owner", worker.id)
  expect(h.broker.poll(worker, pollInput([])).workspaces).toContain(w.id)
  expect(worker.approved).toContain(w.id)
  await h.assignWorker(w.id, "owner", worker.id, false)
  expect(h.broker.poll(worker, pollInput([])).workspaces).not.toContain(w.id)
  expect(worker.approved).not.toContain(w.id)
})

it("cancels a waiting execution when detached without stopping another workspace on the shared worker", async () => {
  let starts = 0
  let finish: (() => void) | undefined
  const h = new WorkspaceHub(dir(), "token", { ...providers, execute: async () => { starts++; await new Promise<void>(resolve => { finish = resolve }) } })
  hubs.push(h)
  const a = h.create("owner", "A", "local"), b = h.create("owner", "B", "local")
  const worker = h.view("owner").workers.find(item => item.local)!
  await h.assignWorker(a.id, "owner", worker.id)
  await h.assignWorker(b.id, "owner", worker.id)
  const request = { cwd: h.dataDir, model: "demo-fast", effort: undefined, prompt: "test", instructions: "", mode: "ask" as const, resume: undefined, files: [], signal: new AbortController().signal, emit: () => {}, ask: async () => ({ behavior: "deny" as const }) }
  const first = h.localWorkers.execute(a.id, "claude", { ...request, replyId: "first" }, worker.id)
  await wait(() => starts === 1)
  const waiting = h.localWorkers.execute(b.id, "claude", { ...request, replyId: "waiting" }, worker.id).catch(error => error)
  await h.assignWorker(b.id, "owner", worker.id, false)
  expect(await waiting).toBeInstanceOf(Error)
  expect(starts).toBe(1)
  finish!()
  await first
})
