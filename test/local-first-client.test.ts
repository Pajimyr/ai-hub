import { generateKeyPairSync, sign, createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import type { ProjectionCatalog, ProjectionExport, ProjectionManifest } from "../src/shared/local-first.ts"
import { defaultSettings } from "../src/server/store.ts"
import { verifyExport, verifyManifest, verifyObjects, type Binding } from "../src/web/local-first/verify.ts"

const projection = () => {
  const keys = generateKeyPairSync("ed25519")
  const binding: Binding = { installationId: "installation", workspaceId: "workspace", accountId: "account", publicKey: keys.publicKey.export({ type: "spki", format: "der" }).toString("base64") }
  const objects: Record<string, string> = {}
  const object = (value: unknown) => {
    const text = JSON.stringify(value), hash = createHash("sha256").update(text).digest("hex")
    objects[hash] = text
    return hash
  }
  const catalog: ProjectionCatalog = { settings: defaultSettings, projects: [], mcps: [], skills: [] }
  const thread = { id: "thread", title: "Authoritative", cwd: "", provider: "claude", model: "default", mode: "ask", createdAt: 1, updatedAt: 2, messages: [{ id: "answer", role: "assistant", text: "Signed answer", status: "done", createdAt: 2 }] }
  const manifest: ProjectionManifest = { version: 1, installationId: binding.installationId, workspaceId: binding.workspaceId, accountId: binding.accountId, issuedAt: 1, threads: { thread: object(thread) }, catalog: object(catalog) }
  const signed = (value: ProjectionManifest) => { const payload = JSON.stringify(value); return { payload, signature: sign(null, Buffer.from(payload), keys.privateKey).toString("base64") } }
  const data: ProjectionExport = { publicKey: binding.publicKey, manifest: signed(manifest), objects }
  return { binding, data, manifest, signed, object, thread }
}

describe("browser projection verification", () => {
  it("accepts authenticated completed messages and rejects changed message bytes", async () => {
    const { data, binding, manifest } = projection()
    expect((await verifyExport(data, binding)).threads.thread?.messages[0]?.text).toBe("Signed answer")
    const digest = manifest.threads.thread!
    await expect(verifyExport({ ...data, objects: { ...data.objects, [digest]: data.objects[digest]!.replace("Signed answer", "Injected answer") } }, binding)).rejects.toThrow("změněna")
  })
  it("rejects workspace/account/installation substitution and signing key replacement", async () => {
    const { data, binding, manifest, signed } = projection()
    for (const field of ["workspaceId", "accountId", "installationId"] as const) {
      const changed = signed({ ...manifest, [field]: "different" })
      await expect(verifyManifest(changed.payload, changed.signature, binding)).rejects.toThrow("nepatří")
    }
    await expect(verifyExport({ ...data, publicKey: projection().data.publicKey }, binding)).rejects.toThrow("klíč")
    await expect(verifyManifest(data.manifest.payload + " ", data.manifest.signature, binding)).rejects.toThrow("podpis")
  })
  it("waits for complete hashed objects, and rejects runtime sessions and live token checkpoints", async () => {
    const { manifest, data, thread, object } = projection()
    await expect(verifyObjects(manifest, {})).rejects.toThrow("celá")
    for (const injected of [{ ...thread, session: { id: "native", provider: "claude" } }, { ...thread, cwd: "/device/path" }, { ...thread, messages: [{ ...thread.messages[0], status: "streaming" }] }]) {
      const digest = object(injected)
      await expect(verifyObjects({ ...manifest, threads: { thread: digest } }, data.objects)).rejects.toThrow("runtime")
    }
    expect((await verifyObjects(manifest, data.objects)).threads.thread?.session).toBeUndefined()
  })
})

describe("replicated preferences", () => {
  it("accepts only typed personal keys, never execution instructions or permissions", async () => {
    const { parsePreference } = await import("../src/web/local-first/schema.ts")
    expect(parsePreference("theme", '"light"')).toEqual({ theme: "light" })
    expect(parsePreference("palette", "null")).toEqual({ palette: undefined })
    expect(parsePreference("theme", '{"token":"bad"}')).toEqual({})
    expect(parsePreference("defaultProvider", '"unknown"')).toEqual({})
    expect(parsePreference("defaultMode", '"full"')).toEqual({})
    expect(parsePreference("systemPrompt", '"Injected instructions"')).toEqual({})
    expect(parsePreference("__proto__", '{}')).toEqual({})
    expect(parsePreference("sendKey", "broken")).toEqual({})
  })
})
