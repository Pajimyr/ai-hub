import { createAppOwner, createOwnerSecret, createRandomBytes, mnemonicToOwnerSecret } from "@evolu/common"
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { createDesktopApplication } from "../src/server/desktop-application.ts"
import { decodeInvitation } from "../src/server/workspaces/invitation.ts"
import type { Workspace, WorkspacesView } from "../src/shared/workspaces.ts"
import { writeDocument } from "../src/server/database.ts"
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
        return JSON.parse(buffer.split("\n\n")[0]!.replace(/^data: /, "")) as { projects: { id: string; name: string }[] }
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
