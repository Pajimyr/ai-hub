import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Layer } from "effect"
import { expect, it } from "vitest"
import { createApplication } from "../src/server/application.ts"
import { HarnessRuntime } from "../src/server/harness/index.ts"
import { fixtureRuntime } from "./fixtures/harness.ts"

it("exposes local worker controls through the authenticated client API and reserves host execution for its operator", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ai-hub-local-http-"))
  const app = createApplication(dir, "owner-token", Layer.succeed(HarnessRuntime, fixtureRuntime))
  const request = async (path: string, body?: unknown, token = "owner-token") => {
    const response = await app.handle(new Request(`http://127.0.0.1${path}`, {
      method: body ? "POST" : "GET", headers: { host: "127.0.0.1", cookie: `aihub_token=${token}`, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {})
    }))
    return { status: response.status, data: await response.json() }
  }
  try {
    const workspace = (await request("/api/workspaces", { name: "Team", kind: "server" })).data
    const action = (body: unknown, token?: string) => request(`/api/workspaces/action?workspace=${workspace.id}`, body, token)
    const created = await action({ op: "local-worker", enabled: true, providers: ["claude"], roots: [dir], capacity: 2 })
    expect(created.status).toBe(200)
    expect(created.data).toMatchObject({ local: true, enabled: true, providerIds: ["claude"], capacity: 2 })
    expect(created.data).not.toHaveProperty("token")
    const configured = await action({ op: "configure-worker-provider", workerId: created.data.id, providerId: "claude", providerConfig: { displayName: "Custom account", binaryPath: "/missing/fixture/claude", homePath: "", environment: { PROFILE_KEY: "fixture-hidden" }, customModels: [], hiddenModels: [], favoriteModels: [], modelOrder: [], configOverrides: [], extraArgs: {} } })
    expect(configured.status).toBe(200)
    expect(configured.data.available).toBe(false)
    const view = await request("/api/workspaces")
    expect(JSON.stringify(view.data)).not.toContain("fixture-hidden")
    expect(view.data.workers.find((item: { id: string }) => item.id === created.data.id).providerSettings.claude.environment.PROFILE_KEY).toBe("••••••••")
    const invalid = await action({ op: "local-worker", enabled: true, roots: ["relative"], providers: ["claude"] })
    expect(invalid.status).toBe(400)
    const member = (await action({ op: "account", name: "Other owner" })).data
    expect((await request("/api/workspaces", { name: "Host access", kind: "local" }, member.token)).status).toBe(403)
    const otherWorkspace = (await request("/api/workspaces", { name: "Other", kind: "server" }, member.token)).data
    expect((await request(`/api/workspaces/action?workspace=${otherWorkspace.id}`, { op: "local-worker", enabled: true, roots: [dir], providers: ["claude"] }, member.token)).status).toBe(403)
    const stopped = await action({ op: "local-worker", enabled: false, providers: ["claude"], roots: [dir], capacity: 2 })
    expect(stopped.data.enabled).toBe(false)
    // Only the operator deletes a worker; afterwards it disappears from every view.
    expect((await request(`/api/workspaces/action?workspace=${otherWorkspace.id}`, { op: "delete-worker", workerId: created.data.id }, member.token)).status).toBe(403)
    expect((await action({ op: "delete-worker", workerId: created.data.id })).status).toBe(200)
    expect((await request("/api/workspaces")).data.workers.some((item: { id: string }) => item.id === created.data.id)).toBe(false)
    expect((await action({ op: "delete-worker", workerId: created.data.id })).status).toBe(404)
  } finally {
    await app.dispose()
    rmSync(dir, { recursive: true, force: true })
  }
}, 30_000)
