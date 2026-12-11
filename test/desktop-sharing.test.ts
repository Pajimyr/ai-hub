import { createAppOwner, createOwnerSecret, createRandomBytes, mnemonicToOwnerSecret } from "@evolu/common"
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { createDesktopApplication } from "../src/server/desktop-application.ts"
import { decodeInvitation } from "../src/server/workspaces/invitation.ts"
import type { Workspace, WorkspacesView } from "../src/shared/workspaces.ts"
import { readDocument, writeDocument } from "../src/server/database.ts"
import { createServer } from "node:http"
import { fixtureRuntime } from "./fixtures/harness.ts"
import type { WorkerCommand, WorkerState } from "../src/server/workspaces/protocol.ts"
import { testRelay } from "./fixtures/relay.ts"

const wait = async (check: () => Promise<boolean>) => {
  const deadline = Date.now() + 15_000
  while (!await check()) {
    if (Date.now() > deadline) throw new Error("Workspace data did not converge through the relay")
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}
const identity = () => createAppOwner(createOwnerSecret({ randomBytes: createRandomBytes() }))
type Desktop = Awaited<ReturnType<typeof createDesktopApplication>>
function client(getDesktop: () => Desktop) {
  const request = (path: string, method = "GET", body?: unknown) => getDesktop().handle(new Request(`ai-hub://app${path}`, {
    method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) })
  }))
  return {
    request,
    async login(owner: ReturnType<typeof identity>, nickname: string) {
      expect((await request("/api/identity/open", "POST", { mnemonic: owner.mnemonic, profile: { firstName: nickname, lastName: "Test", nickname } })).status).toBe(200)
    },
    async view() { return await (await request("/api/workspaces")).json() as WorkspacesView },
    action(id: string, op: string, fields: Record<string, unknown> = {}) { return request(`/api/workspaces/action?workspace=${id}`, "POST", { op, ...fields }) },
    async snapshot(id: string) {
      const controller = new AbortController()
      const response = await getDesktop().handle(new Request(`ai-hub://app/api/events?workspace=${id}`, { signal: controller.signal }))
      expect(response.status).toBe(200)
      const reader = response.body!.getReader()
      let buffer = ""
      try {
        while (!buffer.includes("\n\n")) buffer += new TextDecoder().decode((await reader.read()).value)
        return JSON.parse(buffer.split("\n\n")[0]!.replace(/^data: /, "")) as { projects: { id: string; name: string }[]; harnesses: typeof fixtureRuntime.infos }
      } finally { controller.abort(); await reader.cancel().catch(() => {}) }
    }
  }
}

it("exchanges a portable workspace invite and bidirectional changes between isolated installations through a real relay", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ai-hub-invitation-"))
  const relay = await testRelay(directory)
  const a = identity(), b = identity()
  let first = await createDesktopApplication(join(directory, "pc-a"))
  let second = await createDesktopApplication(join(directory, "pc-b"))
  const alice = client(() => first), bob = client(() => second)
  try {
    await alice.login(a, "alice")
    const workspace = await (await alice.request("/api/workspaces", "POST", { name: "Společný", kind: "server" })).json() as Workspace
    expect((await alice.action(workspace.id, "create-invitation")).status).toBe(400)
    expect((await alice.request("/api/relays", "PUT", { urls: [relay.url] })).status).toBe(200)
    const projectResponse = await alice.request(`/api/projects?workspace=${workspace.id}`, "POST", { path: directory })
    expect(projectResponse.status).toBe(200)
    const project = await projectResponse.json() as { id: string }
    const personal = await alice.request("/api/projects?workspace=local", "POST", { path: directory })
    expect(personal.status).toBe(200)
    const exported = await alice.action(workspace.id, "create-invitation")
    expect(exported.status).toBe(200)
    const { code } = await exported.json() as { code: string }
    expect(code.includes(a.mnemonic)).toBe(false)
    expect(decodeInvitation(code).workspaceId).toBe(workspace.id)
    await bob.login(b, "bob")
    expect((await bob.view()).accounts).toEqual([{ id: b.id, name: "bob", firstName: "bob", lastName: "Test", nickname: "bob" }])
    expect((await bob.request(`/api/events?workspace=${workspace.id}`)).status).toBe(404)
    expect((await bob.action("local", "import-invitation", { inviteCode: "invalid" })).status).toBe(400)
    expect((await bob.action("local", "import-invitation", { inviteCode: code })).status).toBe(200)
    await wait(async () => !(await bob.view()).workspaces.find(w => w.id === workspace.id)?.pendingSync && (await bob.snapshot(workspace.id)).projects.some(p => p.id === project.id))
    expect((await bob.snapshot("local")).projects).toEqual([])
    expect((await bob.request("/api/relays").then(response => response.json()))).toEqual([relay.url])
    await wait(async () => (await alice.view()).workspaces.find(w => w.id === workspace.id)?.members[b.id] === "member")
    expect((await bob.action(workspace.id, "invite", { accountId: a.id })).status).toBe(400)
    expect((await alice.action(workspace.id, "member", { accountId: b.id, role: "admin" })).status).toBe(200)
    await wait(async () => (await bob.view()).workspaces.find(w => w.id === workspace.id)?.members[b.id] === "admin")
    expect((await bob.request(`/api/projects/${project.id}?workspace=${workspace.id}`, "PATCH", { name: "Edited on PC B" })).status).toBe(200)
    await wait(async () => (await alice.snapshot(workspace.id)).projects.some(p => p.id === project.id && p.name === "Edited on PC B"))
    // The creator is fully stopped; the recipient keeps its own data and relay connection.
    await first.dispose()
    first = await createDesktopApplication(join(directory, "pc-a"))
    await second.dispose()
    second = await createDesktopApplication(join(directory, "pc-b"))
    await bob.login(b, "bob")
    expect((await bob.snapshot(workspace.id)).projects).toEqual(expect.arrayContaining([expect.objectContaining({ id: project.id, name: "Edited on PC B" })]))
    expect((await bob.snapshot("local")).projects).toEqual([])
    expect((await bob.action("local", "import-invitation", { inviteCode: code })).status).toBe(200)
    expect((await bob.view()).workspaces.filter(w => w.id === workspace.id)).toHaveLength(1)
    expect((await bob.view()).workspaces.find(w => w.id === workspace.id)?.members[b.id]).toBe("admin")
    expect((await bob.request("/api/identity/close", "POST")).status).toBe(200)
    expect((await bob.request("/api/workspaces")).status).toBe(401)
  } finally {
    await first.dispose(); await second.dispose(); await relay.close()
    rmSync(directory, { recursive: true, force: true })
  }
}, 90_000)

it("does not enumerate or open other accounts on the same PC and rejects the former local invite API", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ai-hub-no-local-sharing-"))
  const desktop = await createDesktopApplication(directory), api = client(() => desktop)
  const a = identity(), b = identity()
  try {
    await api.login(a, "alice")
    const workspace = await (await api.request("/api/workspaces", "POST", { name: "Private to Alice", kind: "server" })).json() as Workspace
    await api.login(b, "bob")
    expect((await api.view()).accounts.map(account => account.id)).toEqual([b.id])
    expect((await api.view()).workspaces.map(w => w.id)).toEqual(["local"])
    expect((await api.request(`/api/events?workspace=${workspace.id}`)).status).toBe(404)
    expect((await api.action("local", "invite", { accountId: a.id })).status).toBe(400)
    expect((await api.action("local", "account", { name: "Legacy" })).status).toBe(400)
    await api.login(a, "alice")
    expect((await api.view()).accounts.map(account => account.id)).toEqual([a.id])
  } finally { await desktop.dispose(); rmSync(directory, { recursive: true, force: true }) }
}, 30_000)

it.each([false, true])("restores a profile and workspace from a relay using the same mnemonic with a preexisting device token: %s", async (preexistingToken) => {
  const directory = mkdtempSync(join(tmpdir(), "ai-hub-restore-"))
  const relay = await testRelay(directory)
  const owner = identity()
  const first = await createDesktopApplication(join(directory, "pc-a"))
  const secondDirectory = join(directory, "pc-b")
  const second = await createDesktopApplication(secondDirectory)
  const alice = client(() => first), restored = client(() => second)
  try {
    await alice.login(owner, "alice")
    await alice.request("/api/relays", "PUT", { urls: [relay.url] })
    const workspace = await (await alice.request("/api/workspaces", "POST", { name: "Restored workspace", kind: "server" })).json() as Workspace
    if (preexistingToken) {
      const accountDirectory = join(secondDirectory, "accounts", owner.id)
      mkdirSync(join(accountDirectory, "evolu"), { recursive: true })
      writeFileSync(join(accountDirectory, "evolu", "identity"), mnemonicToOwnerSecret(owner.mnemonic))
      writeDocument(accountDirectory, "token", "different-device-token")
    }
    const response = await restored.request("/api/identity/open", "POST", { mnemonic: owner.mnemonic, relays: [relay.url] })
    expect(await response.json()).toMatchObject({ opened: true, profile: { firstName: "alice", lastName: "Test", nickname: "alice" } })
    await wait(async () => (await restored.view()).workspaces.some(w => w.id === workspace.id && w.name === "Restored workspace"))
  } finally {
    await first.dispose(); await second.dispose(); await relay.close()
    rmSync(directory, { recursive: true, force: true })
  }
}, 60_000)


it("syncs assigned worker connections between users without copying private devices or overwriting another operator", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ai-hub-shared-workers-"))
  const relay = await testRelay(directory)
  const commands: WorkerCommand[] = []
  let outputs: WorkerState["outputs"] = [{ id: "another-client-job", offset: 0, events: [], done: true }]
  const workerServer = createServer(async (request, response) => {
    if (request.headers.authorization !== "Bearer fixture-worker-token" && request.headers.authorization !== "Bearer fixture-bob-token") {
      response.writeHead(401).end(); return
    }
    if (request.method === "POST") {
      let body = ""
      for await (const chunk of request) body += chunk
      const command = JSON.parse(body) as WorkerCommand
      commands.push(command)
      if (command.jobs.some(job => job.request.prompt.includes("Reject this job"))) {
        response.writeHead(400).end(JSON.stringify({ error: "Invalid worker job" })); return
      }
      outputs = outputs.filter(output => !command.acknowledgements.some(ack => ack.id === output.id))
      for (const job of command.jobs) outputs.push({ id: job.id, offset: 0, events: [{ type: "delta", block: "text", text: "Shared worker reply" }, { type: "completed" }], done: true })
    }
    response.setHeader("content-type", "application/json")
    response.end(JSON.stringify({ poll: { capacity: 2, workspaces: [], roots: [directory], providers: fixtureRuntime.infos, active: [] }, outputs }))
  })
  await new Promise<void>(resolve => workerServer.listen(0, resolve))
  const address = workerServer.address()
  if (!address || typeof address === "string") throw new Error("Missing worker port")
  const endpoint = `http://127.0.0.1:${address.port}`
  const updatedEndpoint = `http://localhost:${address.port}`
  const a = identity(), b = identity()
  const first = await createDesktopApplication(join(directory, "pc-a"))
  let second = await createDesktopApplication(join(directory, "pc-b"))
  const alice = client(() => first), bob = client(() => second)
  try {
    await alice.login(a, "alice")
    await alice.request("/api/relays", "PUT", { urls: [relay.url] })
    const workspace = await (await alice.request("/api/workspaces", "POST", { name: "Team", kind: "server" })).json() as Workspace
    await alice.action(workspace.id, "worker", { name: "Private device", endpoint, token: "fixture-worker-token" })
    const worker = await (await alice.action(workspace.id, "worker", { name: "Shared device", endpoint, token: "fixture-worker-token" })).json() as { id: string }
    expect((await alice.action(workspace.id, "assign-worker", { workerId: worker.id })).status).toBe(200)
    const privateWorkspace = await (await alice.request("/api/workspaces", "POST", { name: "Private team", kind: "server" })).json() as Workspace
    expect((await alice.action(privateWorkspace.id, "assign-worker", { workerId: worker.id })).status).toBe(200)
    const projectResponse = await alice.request(`/api/projects?workspace=${workspace.id}`, "POST", { path: directory })
    expect(projectResponse.status).toBe(200)
    const project = await projectResponse.json() as { id: string }
    const { code } = await (await alice.action(workspace.id, "create-invitation")).json() as { code: string }
    await bob.login(b, "bob")
    await bob.action("local", "import-invitation", { inviteCode: code })
    await wait(async () => (await bob.view()).workers.some(w => w.id === worker.id))
    const received = (await bob.view()).workers.find(w => w.id === worker.id)!
    expect(received).toMatchObject({ name: "Shared device", endpoint, ownerId: a.id, workspaces: [workspace.id], approved: [workspace.id] })
    expect(JSON.stringify(received)).not.toContain("fixture-worker-token")
    await wait(async () => commands.some(command => command.configureProviders === false))
    await wait(async () => (await bob.snapshot(workspace.id)).projects.some(item => item.id === project.id))
    expect((await bob.snapshot(workspace.id)).harnesses).toEqual((await alice.snapshot(workspace.id)).harnesses)
    const portableResponse = await bob.request(`/api/threads?workspace=${workspace.id}`, "POST", { provider: "claude", model: "demo-fast" })
    expect(portableResponse.status).toBe(200)
    const portable = await portableResponse.json() as { id: string }
    expect((await bob.request(`/api/threads/${portable.id}/messages?workspace=${workspace.id}`, "POST", { text: "Run without a project", workerId: worker.id })).status).toBe(200)
    await wait(async () => (await bob.view()).runs.some(run => run.threadId === portable.id && run.status === "done"))
    const portableJob = commands.flatMap(command => command.jobs).find(job => job.threadId === portable.id)!
    expect(portableJob.request.cwd.startsWith(directory + "/")).toBe(true)
    const rejectedResponse = await bob.request(`/api/threads?workspace=${workspace.id}`, "POST", { provider: "claude", model: "demo-fast" })
    const rejected = await rejectedResponse.json() as { id: string }
    expect((await bob.request(`/api/threads/${rejected.id}/messages?workspace=${workspace.id}`, "POST", { text: "Reject this job", workerId: worker.id })).status).toBe(200)
    await wait(async () => (await bob.view()).runs.some(run => run.threadId === rejected.id && run.status === "interrupted" && run.reason?.includes("HTTP 400")))
    const threadResponse = await bob.request(`/api/threads?workspace=${workspace.id}`, "POST", { projectId: project.id, provider: "claude", model: "demo-fast" })
    expect(threadResponse.status).toBe(200)
    const thread = await threadResponse.json() as { id: string }
    expect((await bob.request(`/api/threads/${thread.id}/messages?workspace=${workspace.id}`, "POST", { text: "Use the shared worker", workerId: worker.id })).status).toBe(200)
    await wait(async () => (await bob.view()).runs.some(run => run.threadId === thread.id && run.workerId === worker.id && run.status === "done"))
    expect(commands.some(command => command.configureProviders === false && command.jobs.some(job => job.actorId === b.id))).toBe(true)
    expect((await bob.view()).workers.some(w => w.ownerId === a.id && w.id !== worker.id)).toBe(false)
    // An unrelated save on the recipient must not delete the operator's shared assignment.
    expect((await bob.action("local", "worker", { name: "Bob device", endpoint, token: "fixture-bob-token" })).status).toBe(200)
    expect((await alice.action(workspace.id, "worker-providers", { workerId: worker.id, providers: ["claude"], endpoint: updatedEndpoint })).status).toBe(200)
    await wait(async () => (await bob.view()).workers.some(w => w.id === worker.id && w.endpoint === updatedEndpoint))
    const bobDirectory = join(directory, "pc-b", "accounts", b.id)
    expect(JSON.parse(readDocument(bobDirectory, "workers.json")!).workers.find((w: { id: string }) => w.id === worker.id).token).toBe("fixture-worker-token")
    await second.dispose()
    second = await createDesktopApplication(join(directory, "pc-b"))
    await bob.login(b, "bob")
    expect((await bob.view()).workers.find(w => w.id === worker.id)?.endpoint).toBe(updatedEndpoint)
    expect((await alice.action(workspace.id, "assign-worker", { workerId: worker.id, enabled: false })).status).toBe(200)
    await wait(async () => !(await bob.view()).workers.find(w => w.id === worker.id)?.endpoint)
    expect(JSON.parse(readDocument(bobDirectory, "workers.json")!).workers.find((w: { id: string }) => w.id === worker.id)?.token ?? "").toBe("")
    expect((await alice.action(workspace.id, "assign-worker", { workerId: worker.id })).status).toBe(200)
    await wait(async () => (await bob.view()).workers.find(w => w.id === worker.id)?.endpoint === updatedEndpoint)
    expect((await alice.action(workspace.id, "delete-worker", { workerId: worker.id })).status).toBe(200)
    await wait(async () => !(await bob.view()).workers.some(w => w.id === worker.id))
    expect(commands.some(command => command.configureProviders === false)).toBe(true)
    expect(commands.every(command => !command.acknowledgements.some(ack => ack.id === "another-client-job"))).toBe(true)
  } finally {
    await first.dispose(); await second.dispose(); await relay.close()
    await new Promise<void>((resolve, reject) => workerServer.close(error => error ? reject(error) : resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
}, 90_000)
