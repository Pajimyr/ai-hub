import { backendUnavailable } from "../workspace-api.ts"
import { AppName, createIdFromString, FiniteNumber, Mnemonic } from "@evolu/common"
import { createEvoluApp, createOwnerSecret, createOwnerWebSocketTransport, RelayUrl, mnemonicToOwnerSecret, type AppOwnerEvolu, type EvoluApp, type OwnerId } from "@evolu/common/local-first"
import { createEvoluDeps, createRun } from "@evolu/web"
import type { ProjectionExport } from "../../shared/local-first.ts"
import { sanitizeRelayUrl } from "../../shared/local-first.ts"
import type { ProjectInfo, Settings, Thread, UpdateProjectBody, UpdateThreadBody } from "../../shared/schema.ts"
import { organize, organizing } from "../../shared/threads.ts"
import { ArtifactId, artifactsQuery, DraftId, draftsQuery, PreferenceId, preferencesQuery, parsePreference, ProjectMetaId, projectMetaQuery, replicaSchema, SnapshotId, snapshotsQuery, ThreadMetaId, threadMetaQuery } from "./schema.ts"
import { sha256, verifyExport, verifyManifest, verifyObjects, type Binding, type VerifiedHistory, sameScope } from "./verify.ts"

export interface ReplicaState {
  ready: boolean
  history?: VerifiedHistory
  error: string
  persistence: string
  relay: string
  relayConnected: boolean
  ownerId: string
  drafts: Readonly<Record<string, string>>
  preferences: Partial<Settings>
  owners: readonly { id: string; name: string }[]
}
const empty: ReplicaState = { ready: false, error: "", persistence: "Unknown", relay: "", relayConnected: false, ownerId: "", drafts: {}, preferences: {}, owners: [] }
const personalSettings = ["theme", "palette", "sendKey", "defaultProvider", "defaultModel", "defaultEffort"] as const
const organizationKeys = ["returnedAt", "pinnedAt", "pinnedOrder", "settledAt", "snoozedUntil", "snoozedAt", "lastSnoozeWakeAt"] as const
const projectionUrl = (workspaceId: string) => `/api/local-first?${new URLSearchParams({ workspace: workspaceId })}`
const chunkLength = 48_000
const importedOrganization = (raw: unknown, keys: readonly string[]): string | null => {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== "string") throw new Error("Neplatná organizace v exportu")
  const source = JSON.parse(raw)
  if (!source || typeof source !== "object") throw new Error("Neplatná organizace v exportu")
  return JSON.stringify(Object.fromEntries(keys.map(key => {
    const value = source[key] ?? null
    if (value !== null && (typeof value !== "number" || !Number.isFinite(value))) throw new Error("Neplatná hodnota v exportu")
    return [key, value]
  })))
}
const errorText = (error: unknown) => error instanceof Error ? error.message : "Lokální databáze není dostupná. Zavřete ostatní karty a aplikaci otevřete znovu."
const scopeKey = (binding: Binding) => JSON.stringify([binding.installationId, binding.workspaceId, binding.accountId])
const bindingKey = (accountId: string, workspaceId: string) => `ai-hub.replica.binding.${JSON.stringify([accountId, workspaceId])}`
export const readBinding = (accountId: string, workspaceId: string): Binding | undefined => {
  try { return JSON.parse(localStorage.getItem(bindingKey(accountId, workspaceId)) ?? "null") ?? undefined } catch { return undefined }
}

export class Replica {
  private state: ReplicaState = empty
  private listeners = new Set<() => void>()
  private app?: EvoluApp<typeof replicaSchema>
  private evolu?: AppOwnerEvolu<typeof replicaSchema>
  private run?: ReturnType<typeof makeRun>
  private stopRelay?: () => void
  private querySubscriptions: (() => void)[] = []
  private subscriptions: (() => void)[] = []
  private refreshQueued = false
  private refreshPromise?: Promise<void>
  private disposed = false
  private fetching?: Promise<void>
  private pullAgain = false
  private floor = 0
  private seen = new Map<string, string>()
  readonly scope: string
  private metadata = new Map<string, { title?: string; organization?: string; visited?: number }>()
  visibleThreads: Readonly<Record<string, Thread>> = {}
  visibleProjects: readonly ProjectInfo[] = []
  visibleSettings?: Settings
  serverSettings?: Settings
  private projects = new Map<string, { name?: string; organization?: string }>()
  constructor(readonly binding: Binding) { this.scope = scopeKey(binding) }
  setVisibleView(threads: Readonly<Record<string, Thread>>, projects: readonly ProjectInfo[], settings: Settings | undefined, serverSettings: Settings | undefined) {
    this.visibleThreads = threads; this.visibleProjects = projects; this.visibleSettings = settings; this.serverSettings = serverSettings
  }
  getSnapshot = (): ReplicaState => this.state
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  private publish(patch: Partial<ReplicaState>) {
    if (this.disposed) return
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }
  private fail = (error: unknown) => this.publish({ error: errorText(error) })
  private key(id: string) { return `${this.scope}:${id}` }

  async open() {
    const run = this.run = makeRun()
    this.floor = Number(localStorage.getItem(`ai-hub.replica.floor.${this.scope}`) ?? 0)
    this.subscriptions.push(run.deps.evoluError.subscribe(() => {
      if (run.deps.evoluError.get()) this.fail(new Error("Evolu nemůže otevřít databázi. Zavřete ostatní karty a aplikaci otevřete znovu."))
    }))
    this.subscriptions.push(run.deps.syncState.subscribe(() => {
      this.publish({ relayConnected: (run.deps.syncState.get()?.transports ?? []).some(t => t.connection.type === "Open") })
    }))
    this.app = await run.orThrow(createEvoluApp(replicaSchema, {
      appName: AppName.orThrow(`AiHub-${(await sha256(this.scope)).slice(0, 32)}`),
      auth: { type: "InstantStart" },
      createFirstAppOwner: true,
      // Never use Evolu's public testing relay implicitly.
      transports: []
    }))
    if (this.disposed) { await this.app[Symbol.asyncDispose](); return }
    if (this.app.appOwners.get().length === 0) {
      const created = await this.app.add(createOwnerSecret(run.deps))
      if (!created.ok) throw new Error("Novou lokální identitu nelze vytvořit")
    }
    const followOwner = () => { void this.attachOwner().catch(this.fail) }
    this.subscriptions.push(this.app.current.subscribe(followOwner))
    await this.attachOwner()
  }

  private async attachOwner() {
    const current = this.app?.current.get()
    if (!current) return
    this.stopRelay?.()
    for (const stop of this.querySubscriptions.splice(0)) stop()
    this.evolu = undefined
    this.metadata.clear()
    this.projects.clear()
    this.seen.clear()
    this.publish({ history: undefined, ready: false, drafts: {}, preferences: {}, ownerId: current.appOwner.id })
    const evolu = await current.evolu
    if (this.disposed || current !== this.app?.current.get()) return
    this.evolu = evolu
    const persistence = await evolu.devicePersistence
    if (this.disposed || current !== this.app?.current.get()) return
    this.publish({ persistence, owners: this.app.appOwners.get().map(owner => ({ id: owner.id, name: owner.name ?? owner.id.slice(0, 12) })) })
    for (const query of [artifactsQuery, snapshotsQuery, threadMetaQuery, projectMetaQuery, preferencesQuery, draftsQuery]) {
      this.querySubscriptions.push(evolu.subscribeQuery(query)(() => this.scheduleRefresh()))
    }
    await Promise.all([evolu.loadQuery(artifactsQuery), evolu.loadQuery(snapshotsQuery), evolu.loadQuery(threadMetaQuery), evolu.loadQuery(projectMetaQuery), evolu.loadQuery(preferencesQuery), evolu.loadQuery(draftsQuery)])
    if (this.disposed || current !== this.app?.current.get()) return
    const savedRelay = localStorage.getItem(`ai-hub.replica.relay.${this.scope}`)
    if (savedRelay !== null) this.configureRelay(savedRelay)
    await this.refresh()
    if (this.disposed || current !== this.app?.current.get()) return
    this.publish({ ready: true })
    void this.pull().catch(error => { if (!(error instanceof TypeError)) this.fail(error) })
  }

  private scheduleRefresh() {
    this.refreshQueued = true
    void this.refresh().catch(this.fail)
  }
  private refresh(): Promise<void> {
    this.refreshQueued = true
    if (this.refreshPromise) return this.refreshPromise
    this.refreshPromise = Promise.resolve().then(async () => {
      do {
        this.refreshQueued = false
        const evolu = this.evolu
        if (!evolu) return
        const artifacts = evolu.getQueryRows(artifactsQuery)
        const objects: Record<string, string> = {}
        const grouped = new Map<string, { part: number; content: string }[]>()
        for (const row of artifacts) if (typeof row.digest === "string" && /^[a-f0-9]{64}$/.test(row.digest) && typeof row.part === "number" && Number.isSafeInteger(row.part) && row.part >= 0 && typeof row.content === "string") {
          const parts = grouped.get(row.digest) ?? []
          parts.push({ part: row.part, content: row.content })
          grouped.set(row.digest, parts)
        }
        for (const [digest, parts] of grouped) objects[digest] = parts.toSorted((a, b) => a.part - b.part).map(p => p.content).join("")
        let history = this.state.history
        // Neither the row's timestamp nor a client-supplied digest grants trust.
        for (const row of evolu.getQueryRows(snapshotsQuery)) {
          if (typeof row.digest !== "string" || typeof row.signature !== "string") continue
          const payload = objects[row.digest]
          if (!payload) continue
          try {
            if (await sha256(payload) !== row.digest) continue
            const manifest = await verifyManifest(payload, row.signature, this.binding)
            if (manifest.issuedAt < this.floor || (history && manifest.issuedAt <= history.manifest.issuedAt)) continue
            const verified = await verifyObjects(manifest, objects)
            if (evolu !== this.evolu) return
            history = verified
          } catch { /* Partial sync and untrusted relay rows cannot replace a verified view. */ }
        }
        if (evolu !== this.evolu || this.disposed) return
        if (history) {
          this.floor = Math.max(this.floor, history.manifest.issuedAt)
          localStorage.setItem(`ai-hub.replica.floor.${this.scope}`, String(this.floor))
        }
        this.metadata.clear()
        for (const row of evolu.getQueryRows(threadMetaQuery)) if (typeof row.threadKey === "string" && row.threadKey.startsWith(`${this.scope}:`)) this.metadata.set(row.threadKey, { title: typeof row.title === "string" ? row.title : undefined, organization: typeof row.organization === "string" ? row.organization : undefined, visited: typeof row.visited === "number" && Number.isFinite(row.visited) ? row.visited : undefined })
        this.projects.clear()
        for (const row of evolu.getQueryRows(projectMetaQuery)) if (typeof row.projectKey === "string" && row.projectKey.startsWith(`${this.scope}:`)) this.projects.set(row.projectKey, { name: typeof row.name === "string" ? row.name : undefined, organization: typeof row.organization === "string" ? row.organization : undefined })
        const preferences: Partial<Settings> = {}
        for (const row of evolu.getQueryRows(preferencesQuery)) if (typeof row.key === "string" && typeof row.value === "string" && personalSettings.includes(row.key as typeof personalSettings[number])) {
          Object.assign(preferences, parsePreference(row.key, row.value))
        }
        const drafts = Object.fromEntries(evolu.getQueryRows(draftsQuery).filter(row => typeof row.threadKey === "string" && row.threadKey.startsWith(`${this.scope}:`)).map(row => [row.threadKey!.slice(this.scope.length + 1), typeof row.text === "string" ? row.text : ""]))
        this.seen = new Map(artifacts.map(row => [row.id, `${row.digest}:${row.part}:${row.content}`]))
        if (evolu === this.evolu) this.publish({ history, preferences, drafts })
      } while (this.refreshQueued && !this.disposed)
    }).finally(() => { this.refreshPromise = undefined })
    return this.refreshPromise
  }

  async pull() {
    if (this.disposed || !this.evolu) return
    if (this.fetching) { this.pullAgain = true; return this.fetching }
    this.fetching = (async () => {
      do { this.pullAgain = false; await this.fetchProjection() } while (this.pullAgain && !this.disposed)
    })().finally(() => { this.fetching = undefined })
    return this.fetching
  }
  private async fetchProjection() {
    const response = await fetch(projectionUrl(this.binding.workspaceId), { cache: "no-store" })
    if (!response.ok) {
      if (response.status === 401 || response.status === 403 || response.status === 404) this.publish({ history: undefined, error: "Přístup k serverové historii byl odebrán. Lokální archiv lze vymazat v Synchronizaci." })
      throw new Error(`Historii nelze načíst (${response.status})`)
    }
    const data: ProjectionExport = await response.json()
    await this.importProjection(data)
    if (data.defaultRelayUrl && localStorage.getItem(`ai-hub.replica.relay.${this.scope}`) === null) this.configureRelay(data.defaultRelayUrl)
  }
  async importProjection(data: ProjectionExport) {
    const history = await verifyExport(data, this.binding)
    if (data.defaultRelayUrl && localStorage.getItem(`ai-hub.replica.relay.${this.scope}`) === null) this.configureRelay(data.defaultRelayUrl)
    if (history.manifest.issuedAt < this.floor) throw new Error("Server nabídl starší historii. Ověřte obnovu ze zálohy u správce.")
    const evolu = this.requireEvolu()
    const payload = data.manifest.payload
    const digest = await sha256(payload)
    if (evolu.getQueryRows(snapshotsQuery).some(row => row.digest === digest) && (this.state.history?.manifest.issuedAt ?? 0) >= history.manifest.issuedAt) return
    const objects = { ...data.objects, [digest]: payload }
    // Persist immutable content before advertising its manifest. Readers also
    // check completeness because Evolu transports each mutation separately.
    for (const [hash, content] of Object.entries(objects)) {
      for (let at = 0, part = 0; at < content.length; at += chunkLength, part++) {
        const id = ArtifactId.orThrow(createIdFromString(`${hash}:${part}`))
        const chunk = content.slice(at, at + chunkLength), stored = `${hash}:${part}:${chunk}`
        if (this.seen.get(id) === stored) continue
        await new Promise<void>((resolve, reject) => evolu.upsert("artifact", { id, digest: hash, part: FiniteNumber.orThrow(part), content: chunk }, { onSuccess: resolve, onError: reject }))
        this.seen.set(id, stored)
      }
    }
    await new Promise<void>((resolve, reject) => evolu.upsert("snapshot", { id: SnapshotId.orThrow(createIdFromString(digest)), digest, signature: data.manifest.signature, issued: FiniteNumber.orThrow(history.manifest.issuedAt) }, { onSuccess: resolve, onError: reject }))
    await this.refresh()
    this.publish({ error: "" })
  }

  private requireEvolu() {
    if (!this.evolu || this.disposed) throw new Error("Lokální databáze se ještě otevírá")
    return this.evolu
  }
  overlayThread(thread: Thread): Thread {
    const meta = this.metadata.get(this.key(thread.id))
    let next = thread
    if (meta?.organization) {
      try {
        const values = JSON.parse(meta.organization)
        next = { ...thread }
        for (const key of organizationKeys) {
          if (typeof values[key] === "number" && Number.isFinite(values[key])) next = { ...next, [key]: values[key] }
          else { const copy = { ...next }; delete copy[key]; next = copy }
        }
      } catch { /* Keep signed defaults for incomplete metadata. */ }
    }
    if (meta?.title !== undefined) next = { ...next, title: meta.title }
    if (meta?.visited !== undefined) next = { ...next, lastVisitedAt: meta.visited }
    // Wakes caused by new runtime activity override an older personal snooze.
    if (next.snoozedAt && (thread.returnedAt ?? 0) > next.snoozedAt) {
      const { snoozedAt: _at, snoozedUntil: _until, ...rest } = next
      next = { ...rest, lastSnoozeWakeAt: thread.returnedAt }
    }
    return next
  }
  async updateThread(thread: Thread, patch: UpdateThreadBody, others: readonly Thread[]) {
    const evolu = this.requireEvolu(), key = this.key(thread.id)
    const changed = organize(this.overlayThread(thread), patch, Date.now(), others.map(t => this.overlayThread(t)).filter(t => t.pinnedAt !== undefined))
    const values = {
      id: ThreadMetaId.orThrow(createIdFromString(key)), threadKey: key,
      ...(patch.title === undefined ? {} : { title: patch.title.trim().slice(0, 200) }),
      ...(patch.visited ? { visited: FiniteNumber.orThrow(Date.now()) } : {}),
      ...(Object.keys(patch).some(k => !["title", "visited"].includes(k)) ? { organization: JSON.stringify(organizing(changed)) } : {})
    }
    await new Promise<void>((resolve, reject) => evolu.upsert("threadMeta", values, { onSuccess: resolve, onError: reject }))
  }
  overlayProject(project: ProjectInfo): ProjectInfo {
    const meta = this.projects.get(this.key(project.id))
    if (!meta) return project
    const next = { ...project, ...(meta.name === undefined ? {} : { name: meta.name }) }
    if (meta.organization) try {
      const organization = JSON.parse(meta.organization)
      for (const key of ["pinnedAt", "archivedAt"] as const) {
        if (typeof organization[key] === "number" && Number.isFinite(organization[key])) next[key] = organization[key]
        else delete next[key]
      }
    } catch { /* Keep signed defaults. */ }
    return next
  }
  async updateProject(project: ProjectInfo, patch: UpdateProjectBody) {
    const evolu = this.requireEvolu(), key = this.key(project.id), current = this.overlayProject(project)
    const values = { id: ProjectMetaId.orThrow(createIdFromString(key)), projectKey: key,
      ...(patch.name === undefined ? {} : { name: patch.name.trim().slice(0, 100) }),
      ...(patch.pinned === undefined && patch.archived === undefined ? {} : { organization: JSON.stringify({ pinnedAt: patch.pinned === undefined ? current.pinnedAt ?? null : patch.pinned ? Date.now() : null, archivedAt: patch.archived === undefined ? current.archivedAt ?? null : patch.archived ? Date.now() : null }) }) }
    await new Promise<void>((resolve, reject) => evolu.upsert("projectMeta", values, { onSuccess: resolve, onError: reject }))
  }
  async savePreferences(settings: Settings) {
    const evolu = this.requireEvolu()
    const operations: Promise<void>[] = []
    for (const key of personalSettings) {
      if (settings[key] === this.visibleSettings?.[key]) continue
      operations.push(new Promise<void>((resolve, reject) => evolu.upsert("preference", { id: PreferenceId.orThrow(createIdFromString(key)), key, value: JSON.stringify(settings[key] ?? null) }, { onSuccess: resolve, onError: reject })))
    }
    await Promise.all(operations)
  }
  async saveDraft(id: string, text: string) {
    const evolu = this.requireEvolu(), key = this.key(id)
    await new Promise<void>((resolve, reject) => evolu.upsert("_draft", { id: DraftId.orThrow(createIdFromString(key)), threadKey: key, text }, { onSuccess: resolve, onError: reject }))
  }
  configureRelay(value: string) {
    const url = value.trim()
    if (url && !sanitizeRelayUrl(url)) throw new Error("Relay vyžaduje wss:// adresu bez přihlašovacích údajů, query a fragmentu. Lokálně lze ws://localhost.")
    this.stopRelay?.()
    this.stopRelay = undefined
    if (url && this.evolu) this.stopRelay = this.evolu.useOwner(this.evolu.appOwner, { transports: [createOwnerWebSocketTransport({ url: RelayUrl.orThrow(url), ownerId: this.evolu.appOwner.id })] })
    localStorage.setItem(`ai-hub.replica.relay.${this.scope}`, url)
    this.publish({ relay: url, relayConnected: false })
  }
  exportPersonal(): string {
    const evolu = this.requireEvolu()
    return JSON.stringify({ version: 1, binding: this.binding,
      preferences: this.state.preferences,
      threads: evolu.getQueryRows(threadMetaQuery).filter(row => typeof row.threadKey === "string" && row.threadKey.startsWith(`${this.scope}:`)).map(row => ({ threadId: row.threadKey!.slice(this.scope.length + 1), title: row.title, organization: row.organization, visited: row.visited })),
      projects: evolu.getQueryRows(projectMetaQuery).filter(row => typeof row.projectKey === "string" && row.projectKey.startsWith(`${this.scope}:`)).map(row => ({ projectId: row.projectKey!.slice(this.scope.length + 1), name: row.name, organization: row.organization }))
    }, null, 2)
  }
  async importPersonal(text: string) {
    if (text.length > 10_000_000) throw new Error("Soubor osobních metadat je příliš velký")
    const data = JSON.parse(text)
    if (data.version !== 1 || !data.binding || !sameScope(this.binding, data.binding) || data.binding.publicKey !== this.binding.publicKey || !Array.isArray(data.threads) || !Array.isArray(data.projects)) throw new Error("Metadata patří jinému serveru, účtu nebo workspace")
    const threads = data.threads.map((row: Record<string, unknown>) => {
      if (typeof row.threadId !== "string" || row.threadId.length > 200 || (row.title !== null && typeof row.title !== "string") || (typeof row.title === "string" && row.title.length > 200) || (row.visited !== null && (typeof row.visited !== "number" || !Number.isFinite(row.visited)))) throw new Error("Neplatný thread v exportu")
      const key = this.key(row.threadId)
      return { id: ThreadMetaId.orThrow(createIdFromString(key)), threadKey: key, title: row.title, organization: importedOrganization(row.organization, organizationKeys), visited: row.visited === null ? null : FiniteNumber.orThrow(row.visited as number) }
    })
    const projects = data.projects.map((row: Record<string, unknown>) => {
      if (typeof row.projectId !== "string" || row.projectId.length > 200 || (row.name !== null && typeof row.name !== "string") || (typeof row.name === "string" && row.name.length > 100)) throw new Error("Neplatný projekt v exportu")
      const key = this.key(row.projectId)
      return { id: ProjectMetaId.orThrow(createIdFromString(key)), projectKey: key, name: row.name, organization: importedOrganization(row.organization, ["pinnedAt", "archivedAt"]) }
    })
    const evolu = this.requireEvolu(), stored: Promise<void>[] = []
    // All input is validated before the first local write. These rows grant no
    // backend authority; imported preferences use the same narrow allowlist.
    for (const row of threads) stored.push(new Promise<void>((resolve, reject) => evolu.upsert("threadMeta", row, { onSuccess: resolve, onError: reject })))
    for (const row of projects) stored.push(new Promise<void>((resolve, reject) => evolu.upsert("projectMeta", row, { onSuccess: resolve, onError: reject })))
    if (data.preferences && typeof data.preferences === "object") for (const key of personalSettings) {
      const value = parsePreference(key, JSON.stringify(data.preferences[key] ?? null))
      if (!Object.hasOwn(value, key)) continue
      stored.push(new Promise<void>((resolve, reject) => evolu.upsert("preference", { id: PreferenceId.orThrow(createIdFromString(key)), key, value: JSON.stringify(value[key] ?? null) }, { onSuccess: resolve, onError: reject })))
    }
    await Promise.all(stored)
  }
  backup(): string {
    const owner = this.app?.current.get()?.appOwner
    if (!owner) throw new Error("Identita není otevřená")
    return JSON.stringify({ version: 1, binding: this.binding, mnemonic: owner.mnemonic, relay: this.state.relay }, null, 2)
  }
  async restore(text: string) {
    const data = JSON.parse(text)
    if (data.version !== 1 || !data.binding || !sameScope(this.binding, data.binding) || data.binding.publicKey !== this.binding.publicKey) throw new Error("Záloha patří jinému serveru, účtu nebo workspace")
    const mnemonic = Mnemonic.orThrow(data.mnemonic.trim().replace(/\s+/g, " "))
    const result = await this.app!.add(mnemonicToOwnerSecret(mnemonic))
    if (!result.ok) throw new Error("Identitu se nepodařilo obnovit. Původní lokální účet zůstává zachovaný.")
    if (data.relay) this.configureRelay(data.relay)
  }
  selectOwner(id: string) { this.app?.open(id as OwnerId) }
  async forget() {
    const id = this.app?.current.get()?.appOwner.id
    if (id) {
      const result = await this.app!.remove(id)
      if (!result.ok) throw new Error("Lokální kopii nelze vymazat. Zavřete ostatní karty a zkuste znovu.")
    }
    localStorage.removeItem(bindingKey(this.binding.accountId, this.binding.workspaceId))
    location.reload()
  }
  async dispose() {
    if (this.disposed) return
    this.disposed = true
    this.stopRelay?.()
    for (const stop of [...this.querySubscriptions, ...this.subscriptions]) stop()
    await this.app?.[Symbol.asyncDispose]()
    this.run?.deps[Symbol.dispose]()
    await this.run?.[Symbol.asyncDispose]()
  }
}
const makeRun = () => createRun(createEvoluDeps())
let active: Replica | undefined
export const activeReplica = () => active
export const setActiveReplica = (value: Replica | undefined) => { active = value }

export async function openReplica(accountId: string, workspaceId: string, onOpening?: (replica: Replica) => boolean): Promise<Replica> {
  let binding = readBinding(accountId, workspaceId)
  let data: ProjectionExport | undefined
  try {
    const response = await fetch(projectionUrl(workspaceId), { cache: "no-store" })
    if (!response.ok) throw Object.assign(new Error(`Historii nelze načíst (${response.status})`), { status: response.status })
    data = await response.json()
    const verified = await verifyExport(data!, binding)
    if (verified.manifest.accountId !== accountId || verified.manifest.workspaceId !== workspaceId) throw new Error("Server vrátil jiný účet nebo workspace")
    binding ??= { installationId: verified.manifest.installationId, workspaceId, accountId, publicKey: data!.publicKey }
    localStorage.setItem(bindingKey(accountId, workspaceId), JSON.stringify(binding))
  } catch (error) {
    // A server rejection or key mismatch is never treated as an offline outage.
    if (!backendUnavailable(error) || !binding) throw error
  }
  if (!binding) throw new Error("První otevření vyžaduje přihlášení k serveru")
  const replica = new Replica(binding)
  if (onOpening?.(replica) === false) throw new Error("Otevírání bylo zrušeno")
  try {
    await replica.open()
    if (data) await replica.importProjection(data)
    return replica
  } catch (error) { await replica.dispose(); throw error }
}
