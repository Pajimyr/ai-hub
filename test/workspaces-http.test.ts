import { createHash, randomUUID } from "node:crypto"
import { createConnection } from "mysql2/promise"
import { readToken } from "../src/server/token.ts"
import { spawn, type ChildProcess } from "node:child_process"
import { createServer } from "node:http"
import { mkdtemp, rm, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { once } from "node:events"
import { expect, it } from "vitest"
import type { Thread } from "../src/shared/schema.ts"
import type { Pipeline, Workspace, WorkspacesView } from "../src/shared/workspaces.ts"

const stop = async (child: ChildProcess | undefined) => {
  if (!child || child.exitCode !== null) return
  const exited = once(child, "exit")
  child.kill("SIGTERM")
  await exited
}

const mysqlUrl = process.env.AI_HUB_TEST_MYSQL_URL
const exerciseRemote = async (mysql: boolean) => {
  const namespace = `test-remote-${randomUUID()}`
  const backend = mysql ? { AI_HUB_INSTALLATION: "self-hosted", AI_HUB_MYSQL_URL: mysqlUrl!, AI_HUB_DATABASE_NAMESPACE: namespace } : { AI_HUB_INSTALLATION: "local" }
  const connection = mysql ? await createConnection(mysqlUrl!) : undefined
  const dir = await mkdtemp(join(tmpdir(), "ai-hub-http-"))
  const probe = createServer()
  probe.listen(0, "127.0.0.1")
  await once(probe, "listening")
  const address = probe.address()
  if (!address || typeof address === "string") throw new Error("No port")
  const port = address.port
  await new Promise<void>((done) => probe.close(() => done()))
  const base = `http://127.0.0.1:${port}`
  const logs: string[] = []
  let server: ChildProcess | undefined, worker: ChildProcess | undefined
  const launch = () => {
    const child = spawn(process.execPath, ["--import", "tsx", "test/fixtures/workspace-server.ts"], {
      env: { ...process.env, ...backend, PORT: String(port), AI_HUB_DATA: dir, AI_HUB_WORK_ROOT: join(dir, "work") },
      stdio: ["ignore", "pipe", "pipe"]
    })
    child.stderr?.on("data", (data) => logs.push(String(data)))
    return child
  }
  const wait = async (check: () => Promise<boolean>, label: string) => {
    const deadline = Date.now() + 30_000
    while (!(await check().catch(() => false))) {
      if (Date.now() > deadline) throw new Error(`Timed out: ${label}\n${logs.join("")}`)
      await new Promise((done) => setTimeout(done, 100))
    }
  }
  let ownerToken = ""
  const request = async (path: string, method = "GET", body?: unknown, token = ownerToken) => {
    const response = await fetch(base + path, {
      method,
      headers: { cookie: `aihub_token=${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    })
    return { status: response.status, data: await response.json().catch(() => ({})) }
  }
  const snapshot = async (id: string, token = ownerToken) => {
    const controller = new AbortController()
    const response = await fetch(`${base}/api/events?workspace=${id}`, {
      headers: { cookie: `aihub_token=${token}` },
      signal: controller.signal
    })
    const reader = response.body!.getReader()
    let buffer = ""
    try {
      while (!buffer.includes("\n\n")) buffer += new TextDecoder().decode((await reader.read()).value)
      return JSON.parse(buffer.split("\n\n")[0]!.replace(/^data: /, "")) as {
        threads: Thread[]
        approvals: Record<string, { id: string }[]>
      }
    } finally {
      controller.abort()
    }
  }
  try {
    server = launch()
    await wait(async () => {
      if (connection) {
        const [rows] = await connection.execute("SELECT value FROM ai_hub_documents WHERE namespace=? AND scope='local' AND name='token'", [namespace])
        ownerToken = (rows as { value: string }[])[0]?.value ?? ""
      } else ownerToken = readToken(dir)
      return (await request("/api/workspaces")).status === 200
    }, "server startup")
    const login = await fetch(`${base}/api/login?token=${ownerToken}`, { redirect: "manual" })
    expect(login.status).toBe(303)
    expect(login.headers.get("set-cookie")).toContain("HttpOnly")
    const created = await request("/api/workspaces", "POST", { name: "Server", kind: "server" })
    expect(created.status).toBe(200)
    const workspace = created.data as Workspace
    const action = (op: string, fields: Record<string, unknown> = {}, token = ownerToken) =>
      request(`/api/workspaces/action?workspace=${workspace.id}`, "POST", { op, ...fields }, token)
    const account = (await action("account", { name: "Member" })).data as { id: string; token: string }
    expect(
      (await request(`/api/events?workspace=${workspace.id}`, "GET", undefined, account.token)).status
    ).toBe(403)
    await action("invite", { accountId: account.id })
    expect((await action("accept", { id: workspace.id }, account.token)).status).toBe(200)
    expect((await request(`/api/settings?workspace=${workspace.id}`, "PUT", {}, account.token)).status).toBe(
      403
    )
    const workerToken = randomUUID()
    let workerBase = ""
    worker = spawn(process.execPath, ["--import", "tsx", "test/fixtures/worker.ts"], {
      env: {
        ...process.env,
        ...backend,
        ...(mysql ? { AI_HUB_DATABASE_NAMESPACE: `${namespace}-worker` } : {}),
        AI_HUB_WORKER_HOST: "127.0.0.1",
        AI_HUB_WORKER_PORT: "0",
        AI_HUB_WORKER_TOKEN: workerToken,
        AI_HUB_WORKER_DATA: join(dir, "worker"),
        AI_HUB_WORKER_ROOTS: dir,
        AI_HUB_WORKSPACES: workspace.id
      },
      stdio: ["ignore", "pipe", "pipe"]
    })
    worker.stderr?.on("data", (data) => logs.push(String(data)))
    worker.stdout?.on("data", data => {
      const workerPort = /listening on 127\.0\.0\.1:(\d+)/.exec(String(data))?.[1]
      if (workerPort) workerBase = `http://127.0.0.1:${workerPort}`
    })
    await wait(async () => !!workerBase && (await fetch(`${workerBase}/api/worker/state`, { headers: { authorization: `Bearer ${workerToken}` } })).status === 200, "worker listener")
    expect((await fetch(`${workerBase}/api/worker/state`)).status).toBe(401)
    expect((await fetch(`${workerBase}/api/worker/state`, { headers: { authorization: `Bearer ${workerToken}`, origin: base } })).status).toBe(403)
    const registered = (await action("worker", { name: "Test worker", endpoint: workerBase, token: workerToken })).data as { id: string }
    expect((await request("/api/workspaces")).data.workers.find((item: { id: string }) => item.id === registered.id)).not.toHaveProperty("token")

    await wait(
      async () =>
        ((await request("/api/workspaces")).data as WorkspacesView).workers.some(
          (w) => w.id === registered.id && w.workspaces.includes(workspace.id)
        ),
      "worker heartbeat"
    )
    expect((await action("approve-worker", { workerId: registered.id })).status).toBe(200)
    const thread = (
      await request(`/api/threads?workspace=${workspace.id}`, "POST", {
        provider: "claude",
        model: "demo-fast"
      })
    ).data as Thread
    expect(
      (
        await request(
          `/api/threads/${thread.id}/messages?workspace=${workspace.id}`,
          "POST",
          { text: "/tool" },
          account.token
        )
      ).status
    ).toBe(200)
    let approvalId = ""
    await wait(async () => {
      const event = await snapshot(workspace.id)
      approvalId = event.approvals[thread.id]?.[0]?.id ?? ""
      return !!approvalId
    }, "agent approval")
    const before = (await request("/api/workspaces")).data as WorkspacesView
    expect(before.runs).toHaveLength(1)
    await stop(server)
    server = launch()
    await wait(async () => (await request("/api/workspaces")).status === 200, "server restart")
    await wait(async () => {
      const event = await snapshot(workspace.id)
      approvalId = event.approvals[thread.id]?.[0]?.id ?? ""
      return !!approvalId
    }, "approval recovery")
    expect(
      (
        await request(
          `/api/threads/${thread.id}/approvals/${approvalId}?workspace=${workspace.id}`,
          "POST",
          { behavior: "allow" },
          account.token
        )
      ).status
    ).toBe(200)
    await wait(
      async () =>
        (await snapshot(workspace.id)).threads.find((t) => t.id === thread.id)?.messages.at(-1)?.status ===
        "done",
      "remote result"
    )
    expect(((await request("/api/workspaces")).data as WorkspacesView).runs).toHaveLength(1)
    expect((await snapshot("local")).threads).toEqual([])
    const fileThread = (await request(`/api/threads?workspace=${workspace.id}`, "POST", { provider: "claude", model: "demo-fast" })).data as Thread
    const upload = (await request(`/api/threads/${fileThread.id}/attachments?workspace=${workspace.id}`, "POST", { name: "input.txt", data: Buffer.from("worker attachment").toString("base64") })).data as { id: string }
    expect((await request(`/api/threads/${fileThread.id}/messages?workspace=${workspace.id}`, "POST", { text: "Read attached input", attachments: [upload.id] })).status).toBe(200)
    await wait(async () => (await snapshot(workspace.id)).threads.find((t) => t.id === fileThread.id)?.messages.at(-1)?.status === "done", "remote attachment")
    expect(await readFile(join(dir, "worker", "files", workspace.id, fileThread.id, upload.id), "utf8")).toBe("worker attachment")
    const p = (
      await action("pipeline", {
        pipeline: {
          name: "Approval",
          enabled: true,
          responsibleId: "owner",
          secret: "shared",
          filterPath: "",
          filterValue: "",
          threadId: "",
          keyPath: "issue.id",
          steps: [
            { kind: "agent", value: "/tool", provider: "claude", model: "demo-fast" },
            { kind: "approval", value: "Review" }
          ]
        }
      })
    ).data as Pipeline
    const webhook = async (secret: string) =>
      fetch(`${base}/api/webhooks/${workspace.id}/${p.id}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-webhook-secret": secret, "x-event-id": "delivery" },
        body: JSON.stringify({ issue: { id: 1 } })
      })
    expect((await webhook("wrong")).status).toBe(401)
    expect((await webhook("shared")).status).toBe(200)
    expect((await webhook("shared")).status).toBe(200)
    const view = (await request("/api/workspaces")).data as WorkspacesView
    expect(view.pipelines).toHaveLength(1)
    expect(JSON.stringify(view.pipelines)).not.toContain('"secret":"shared"')
    let pipelineThread = "",
      pipelineApproval = ""
    await wait(async () => {
      const current = (await request("/api/workspaces")).data as WorkspacesView
      pipelineThread = current.pipelines[0]?.threadId ?? ""
      pipelineApproval = (await snapshot(workspace.id)).approvals[pipelineThread]?.[0]?.id ?? ""
      return !!pipelineApproval
    }, "pipeline agent approval")
    await stop(server)
    server = launch()
    await wait(async () => (await request("/api/workspaces")).status === 200, "pipeline restart")
    await wait(async () => {
      pipelineApproval = (await snapshot(workspace.id)).approvals[pipelineThread]?.[0]?.id ?? ""
      return !!pipelineApproval
    }, "pipeline approval recovery")
    expect(
      (
        await request(
          `/api/threads/${pipelineThread}/approvals/${pipelineApproval}?workspace=${workspace.id}`,
          "POST",
          { behavior: "allow" }
        )
      ).status
    ).toBe(200)
    await wait(
      async () =>
        ((await request("/api/workspaces")).data as WorkspacesView).pipelines[0]?.status === "approval",
      "pipeline resumed next step"
    )
    expect(((await request("/api/workspaces")).data as WorkspacesView).runs).toHaveLength(3)
    // A worker registered for the first workspace can be assigned from the client to a second one.
    const sharedWorkspace = (await request("/api/workspaces", "POST", { name: "Shared remote execution", kind: "local" })).data as Workspace
    expect((await request(`/api/workspaces/action?workspace=${sharedWorkspace.id}`, "POST", { op: "assign-worker", workerId: registered.id })).status).toBe(200)
    const sharedThread = (await request(`/api/threads?workspace=${sharedWorkspace.id}`, "POST", { provider: "claude", model: "demo-fast" })).data as Thread
    expect((await request(`/api/threads/${sharedThread.id}/messages?workspace=${sharedWorkspace.id}`, "POST", { text: "Run on the assigned worker", workerId: registered.id })).status).toBe(200)
    try {
      await wait(async () => (await snapshot(sharedWorkspace.id)).threads.find(item => item.id === sharedThread.id)?.messages.at(-1)?.status === "done", "shared worker reply in second workspace")
    } catch (error) {
      const diagnostics = (await request("/api/workspaces")).data as WorkspacesView
      throw new Error(`${String(error)}\n${JSON.stringify({ runs: diagnostics.runs, worker: diagnostics.workers.map(({ id, capacity, workspaces, approved, roots }) => ({ id, capacity, workspaces, approved, roots })), thread: (await snapshot(sharedWorkspace.id)).threads })}`, { cause: error })
    }
    const sharedRun = ((await request("/api/workspaces")).data as WorkspacesView).runs.find(run => run.workspaceId === sharedWorkspace.id)
    expect(sharedRun?.workerId).toBe(registered.id)
    await action("member", { accountId: account.id, role: "remove" })
    expect(
      (await request(`/api/events?workspace=${workspace.id}`, "GET", undefined, account.token)).status
    ).toBe(403)
    if (connection && worker) {
      const lock = `ai-hub:${createHash("sha256").update(`${new URL(mysqlUrl!).pathname}:${namespace}-worker`).digest("hex").slice(0, 48)}`
      const [rows] = await connection.query("SELECT IS_USED_LOCK(?) AS id", [lock])
      const id = Number((rows as { id: number }[])[0]!.id)
      expect(id).toBeGreaterThan(0)
      const exited = once(worker, "exit")
      await connection.query(`KILL CONNECTION ${id}`)
      await exited
      expect(worker.exitCode).not.toBeNull()
    }

  } finally {
    await stop(worker)
    await stop(server)
    if (connection) {
      try {
        await connection.execute("DELETE FROM ai_hub_documents WHERE namespace IN (?,?)", [namespace, `${namespace}-worker`])
        await connection.execute("DELETE FROM ai_hub_attachments WHERE namespace IN (?,?)", [namespace, `${namespace}-worker`])
      } finally { await connection.end() }
    }
    await rm(dir, { recursive: true, force: true })
  }
}
it("runs a remote agent, preserves approvals through server restart, and enforces HTTP membership", () => exerciseRemote(false), 90_000)
it.runIf(mysqlUrl)("runs a self-hosted MySQL server and MySQL worker through approvals, attachments, server restart and membership changes", () => exerciseRemote(true), 90_000)
