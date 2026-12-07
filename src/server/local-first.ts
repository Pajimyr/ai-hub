import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign } from "node:crypto"
import { join } from "node:path"
import { Context, Effect, Semaphore } from "effect"
import {
  sanitizeMcp, sanitizeProject, sanitizeRelayUrl, sanitizeSettings, sanitizeSkill, sanitizeThread,
  type ProjectionCatalog, type ProjectionExport, type ProjectionManifest
} from "../shared/local-first.ts"
import type { ServerEvent } from "../shared/schema.ts"
import type { ResourceConfig } from "../shared/workspaces.ts"
import { Chat, ChatError } from "./chat.ts"
import { flushDatabase } from "./database.ts"
import { Store } from "./store.ts"
import { Disk } from "./workspaces/disk.ts"
import type { WorkspaceHub } from "./workspaces/hub.ts"

type Snapshot = Extract<ServerEvent, { type: "snapshot" }>
type Scope = { readonly workspaceId: string; readonly accountId: string }
interface ProjectionState {
  version: 1
  installationId: string
  privateKey: string
  sequence: number
  issuedAt: number
  scopes: Record<string, { content: string; issuedAt: number }>
}

const digest = (content: string) => createHash("sha256").update(content).digest("hex")

/** Derived bookkeeping only. Chat, its store, and the worker broker stay authoritative. */
export class ProjectionStore {
  readonly disk: Disk<ProjectionState>
  readonly lock = Semaphore.makeUnsafe(1)
  private readonly privateKey
  readonly publicKey: string

  constructor(readonly dataDir: string) {
    this.disk = new Disk(join(dataDir, "local-first.json"), () => {
      const { privateKey } = generateKeyPairSync("ed25519")
      return {
        version: 1, installationId: randomUUID(),
        privateKey: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
        sequence: 0, issuedAt: 0, scopes: {}
      }
    })
    this.privateKey = createPrivateKey({ key: Buffer.from(this.disk.value.privateKey, "base64"), type: "pkcs8", format: "der" })
    this.publicKey = createPublicKey(this.privateKey).export({ type: "spki", format: "der" }).toString("base64")
  }

  /** Caller holds the lock and has durably saved the captured snapshot first. */
  async export(snapshot: Snapshot, resources: ResourceConfig, scope: Scope): Promise<ProjectionExport> {
    const objects: Record<string, string> = Object.create(null)
    const object = (value: unknown) => {
      const content = JSON.stringify(value), hash = digest(content)
      objects[hash] = content
      return hash
    }
    const threads = Object.fromEntries(snapshot.threads.toSorted((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(thread => [thread.id, object(sanitizeThread(thread))]))
    const catalog: ProjectionCatalog = {
      settings: sanitizeSettings(snapshot.settings),
      projects: snapshot.projects.toSorted((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(sanitizeProject),
      mcps: resources.mcps.toSorted((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).map(sanitizeMcp),
      skills: resources.skills.toSorted((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).map(sanitizeSkill)
    }
    const content = { version: 1 as const, installationId: this.disk.value.installationId, workspaceId: scope.workspaceId, accountId: scope.accountId, threads, catalog: object(catalog) }
    const fingerprint = digest(JSON.stringify(content)), key = JSON.stringify([scope.workspaceId, scope.accountId])
    let revision = this.disk.value.scopes[key]
    if (revision?.content !== fingerprint) {
      // The durable counter never rewinds on a clock rollback or process restart.
      const previous = this.disk.value
      revision = { content: fingerprint, issuedAt: Math.max(Date.now(), previous.issuedAt + 1) }
      this.disk.value = { ...previous, sequence: previous.sequence + 1, issuedAt: revision.issuedAt, scopes: { ...previous.scopes, [key]: revision } }
      try {
        this.disk.save()
        await flushDatabase(this.dataDir)
      } catch (error) {
        // A failed SQLite write must not become an acknowledged in-memory
        // revision on the next read. MySQL's poisoned queue also keeps failing.
        this.disk.value = previous
        throw error
      }
    }
    // MySQL queues writes. Never release a signature before its identity/revision commit.
    await flushDatabase(this.dataDir)
    const manifest: ProjectionManifest = {
      version: content.version, installationId: content.installationId,
      workspaceId: content.workspaceId, accountId: content.accountId,
      issuedAt: revision.issuedAt, threads, catalog: content.catalog
    }
    const payload = JSON.stringify(manifest), defaultRelayUrl = sanitizeRelayUrl(process.env.AI_HUB_EVOLU_RELAY_URL)
    return {
      publicKey: this.publicKey,
      manifest: { payload, signature: sign(null, Buffer.from(payload), this.privateKey).toString("base64") },
      objects,
      ...(defaultRelayUrl ? { defaultRelayUrl } : {})
    }
  }

  read(hub: WorkspaceHub, _chat: Chat["Service"], scope: Scope): Effect.Effect<ProjectionExport, ChatError> {
    return this.lock.withPermit(Effect.gen({ self: this }, function*() {
      return yield* Effect.tryPromise({
        try: async () => {
          // Capture and commit under the same Store lock. Reading SSE and then
          // saving could sign content different from what that save committed.
          const source = await hub.runtime(scope.workspaceId).runPromise(Effect.flatMap(Store, store => store.checkpoint))
          const snapshot: Snapshot = { type: "snapshot", threads: source.threads, settings: source.settings, projects: source.projects.map(project => ({ ...project, missing: false })), harnesses: [], approvals: {} }
          hub.role(scope.workspaceId, scope.accountId)
          const result = await this.export(snapshot, hub.workspace(scope.workspaceId).resources, scope)
          // Membership can change while a MySQL commit is awaiting its acknowledgement.
          hub.role(scope.workspaceId, scope.accountId)
          return result
        },
        catch: error => new ChatError({ status: error instanceof Error && "status" in error && error.status === 403 ? 403 : 409, message: "Export není k dispozici" })
      })
    }))
  }
}

export class LocalFirst extends Context.Service<LocalFirst, ProjectionStore>()("ai-hub/LocalFirst") {}
