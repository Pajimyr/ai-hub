import type { WorkerInfo } from "../../shared/workspaces.ts"
import * as E from "@evolu/common"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { defaultRelayUrls, ownerRelaySync, relayUrls } from "../../shared/evolu/relays.ts"
import { decodeInvitation, encodeInvitation } from "../workspaces/invitation.ts"
import { storageSchema } from "../../shared/evolu/storageSchema.ts"
import { installedPluginSchema, workflowDefinitionSchema } from "../../shared/workflows.ts"
import { createNodeEvoluRuntime } from "./runtime.ts"

type ObjectValue = Record<string, unknown>
type Table = keyof typeof storageSchema
type Owner = E.AppOwner | E.SharedOwner | E.ShardOwner
const object = (value: unknown): ObjectValue => value !== null && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : {}
const text = (value: unknown, fallback = "") => typeof value === "string" ? value : fallback
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const ownerSecret = (value: unknown) => { const result = E.OwnerSecret.fromUnknown(value); if (!result.ok) throw new Error("Neplatný přístupový klíč workspace."); return result.value }
const json = (value: unknown) => E.Json.orThrow(JSON.stringify(value))
const stableId = (table: Table, key: string) => storageSchema[table].id.orThrow(createHash("sha256").update(`${table}:${key}`).digest().subarray(0, 16).toString("base64url"))

// The compatibility boundary accepts old API IDs, while Evolu validates every write.
// There is no SQL connection or document cache behind it.
type Database = {
  upsert(table: Table, value: ObjectValue, options: { owner: Owner; onSuccess: () => void; onError: (error: unknown) => void }): unknown
  update(table: Table, value: ObjectValue, options: { owner: Owner; onSuccess: () => void; onError: (error: unknown) => void }): unknown
}

const columns = (table: Table, value: unknown, key: string): ObjectValue => {
  const v = object(value), name = text(v.name, "Unnamed").trim() || "Unnamed"
  switch (table) {
    case "user": return { firstName: text(v.firstName, name), lastName: text(v.lastName, "-"), nickname: text(v.nickname, name) }
    case "settings": return { theme: text(v.theme, "system"), sendKey: text(v.sendKey, "enter"), systemPrompt: text(v.systemPrompt) }
    case "project": return { name, path: text(v.path) }
    case "thread": return { title: text(v.title), projectId: v.projectId ?? null }
    case "message": return { threadId: text(v.threadId), position: Number(v.position ?? 0), role: text(v.role), text: text(v.text) }
    case "workspace": {
      const resources = object(v.resources)
      return { name, kind: text(v.kind, "local"), transferTo: v.transferTo ?? null, mainWorkerId: v.mainWorkerId ?? null, workflowDispatcherId: v.workflowDispatcherId ?? null, mcps: json(resources.mcps ?? []), skills: json(resources.skills ?? []), sources: json(resources.sources ?? []), maxMode: text(resources.maxMode, "full") }
    }
    case "workspaceMember": return { workspaceId: stableId("workspace", text(v.workspaceId)), accountId: text(v.accountId), role: text(v.role, "member") }
    case "workspaceInvitation": return { workspaceId: stableId("workspace", text(v.workspaceId)), accountId: text(v.accountId) }
    case "workspacePipeline": return { workspaceId: stableId("workspace", text(v.workspaceId)), name, enabled: v.enabled ? E.sqliteTrue : E.sqliteFalse, responsibleId: text(v.responsibleId), filterPath: text(v.filterPath), filterValue: text(v.filterValue), threadId: text(v.threadId), keyPath: text(v.keyPath), steps: json(v.steps ?? []) }
    case "workspacePlugin": return { workspaceId: stableId("workspace", text(v.workspaceId)), pluginId: text(v.id), name: text(object(v.manifest).name, name), source: text(v.source), revision: text(v.revision), manifest: json(v.manifest) }
    case "workspaceWorkflow": {
      const { workspaceId: _workspaceId, ...definition } = v
      return { workspaceId: stableId("workspace", text(v.workspaceId)), workflowId: text(v.id), name, revision: Number(v.revision), enabled: v.enabled ? E.sqliteTrue : E.sqliteFalse, definition: json(definition) }
    }
    case "workspaceWorkflowRevision": {
      const { workspaceId: _workspaceId, ...definition } = v
      return { workspaceId: stableId("workspace", text(v.workspaceId)), workflowId: text(v.id), revision: Number(v.revision), definition: json(definition) }
    }
    case "workspaceWorker": return { workspaceId: stableId("workspace", text(v.workspaceId)), workerId: stableId("worker", text(v.workerId)), workerOwnerId: E.OwnerId.orThrow(text(v.workerOwnerId)), userId: stableId("user", text(v.accountId, "owner")), name, roots: json(v.roots ?? []), connection: v.connection ? json(v.connection) : null }
    case "worker": return { userId: stableId("user", text(v.ownerId, "owner")), name, backendId: text(v.id, key), endpoint: v.endpoint ?? null, local: v.local ? E.sqliteTrue : E.sqliteFalse, enabled: v.enabled === false ? E.sqliteFalse : E.sqliteTrue, capacity: Number(v.capacity ?? 1), roots: json(v.roots ?? []), providers: json(v.providers ?? []), os: v.os ?? null }
    case "workRun": case "pipelineRun": return { workspaceId: text(v.workspaceId), threadId: text(v.threadId), status: text(v.status, "queued") }
    case "workflowRun": return { workspaceId: text(v.workspaceId), workflowId: text(object(v.definition).id), workerId: text(v.workerId), status: text(v.status, "queued") }
    default: throw new Error(`Unsupported domain table ${table}`)
  }
}

export async function openStorage(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const identity = join(directory, "identity")
  if (!existsSync(identity)) writeFileSync(identity, E.createOwnerSecret({ randomBytes: E.createRandomBytes() }), { flag: "wx", mode: 0o600 })
  chmodSync(identity, 0o600)
  const owner = E.createAppOwner(E.OwnerSecret.orThrow(readFileSync(identity)))
  const runtime = createNodeEvoluRuntime(directory)
  const db = await runtime.run.ok(E.createEvolu(storageSchema, { appName: E.AppName.orThrow("ai-hub-storage"), appOwner: owner, transports: [] }))
  const sync = ownerRelaySync(db)
  sync.add(owner)
  const mutations = db as unknown as Database
  const query = E.createQueryBuilder(storageSchema)
  const workspaceOwners = new Map<string, E.SharedOwner>()
  for (const row of await db.loadQuery(query(q => q.selectFrom("workspaceAccess").selectAll().where("isDeleted", "is not", E.sqliteTrue)))) {
    if (row.secret && row.workspaceId) { const shared = E.createSharedOwner(row.secret); workspaceOwners.set(row.workspaceId, shared); sync.add(shared) }
  }
  const rawRows = async (table: Table, scope?: string): Promise<ObjectValue[]> => {
    // Kysely's union table types share these columns, and selectAll keeps their payloads.
    const result = await db.loadQuery(query(q => q.selectFrom(table).selectAll().where("isDeleted", "is not", E.sqliteTrue)))
    return (result as unknown as ObjectValue[]).filter(row => scope === undefined || row.scope === scope)
  }
  const rows = async (table: Table, scope?: string): Promise<ObjectValue[]> => {
    const records = await rawRows(table, scope)
    if (table !== "workRun" || !records.some(row => row.payloadRevision)) return records
    const chunks = await rawRows("workRunChunk")
    return records.map(row => {
      if (!row.payloadRevision) return row
      const parts = chunks.filter(chunk => chunk.workRunId === row.id && chunk.revision === row.payloadRevision).toSorted((a, b) => Number(a.position) - Number(b.position))
      if (parts.length !== row.payloadChunks || parts.some((part, index) => part.position !== index)) throw new Error("Work run payload is incomplete; retry after synchronization")
      return { ...row, payload: Buffer.from(parts.map(part => String(part.data)).join(""), "base64").toString("utf8") }
    })
  }
  const put = (table: Table, value: ObjectValue, own: Owner = owner) => new Promise<void>((resolve, reject) => {
    sync.add(own)
    mutations.upsert(table, value, { owner: own, onSuccess: resolve, onError: reject })
  })
  const erase = (table: Table, row: ObjectValue, own: Owner = owner) => new Promise<void>((resolve, reject) => {
    mutations.update(table, { id: row.id, isDeleted: E.sqliteTrue }, { owner: own, onSuccess: resolve, onError: reject })
  })
  const putWorkRun = async (value: ObjectValue, own: Owner) => {
    const payload = String(value.payload)
    const oldChunks = (await rawRows("workRunChunk")).filter(chunk => chunk.workRunId === value.id)
    // Keep each mutation comfortably below Evolu's byte limit, including UTF-8 input.
    // Publish the revision only once every chunk is durable.
    let revision: string | null = null
    if (Buffer.byteLength(payload, "utf8") > 256_000) {
      revision = createHash("sha256").update(payload).digest("hex")
      const encoded = Buffer.from(payload, "utf8").toString("base64")
      const count = Math.ceil(encoded.length / 256_000)
      for (let position = 0; position < count; position++) {
        await put("workRunChunk", { id: stableId("workRunChunk", `${value.id}:${revision}:${position}`), workRunId: value.id, revision, position, data: encoded.slice(position * 256_000, (position + 1) * 256_000), isDeleted: E.sqliteFalse }, own)
      }
      await put("workRun", { ...value, payload: null, payloadRevision: revision, payloadChunks: count }, own)
    } else await put("workRun", { ...value, payloadRevision: null, payloadChunks: null }, own)
    for (const chunk of oldChunks) if (chunk.revision !== revision) await erase("workRunChunk", chunk, own)
  }
  const workspaceOwner = async (sourceId: string) => {
    const id = stableId("workspace", sourceId)
    let shared = workspaceOwners.get(id)
    if (!shared) {
      const secret = E.createOwnerSecret({ randomBytes: E.createRandomBytes() })
      shared = E.createSharedOwner(secret)
      await put("workspaceAccess", { id: stableId("workspaceAccess", sourceId), workspaceId: id, secret })
      workspaceOwners.set(id, shared)
    }
    return shared
  }
  const ownFor = async (scope: string, value?: ObjectValue): Promise<Owner> => {
    const workspace = scope.startsWith("workspaces/") ? scope.slice("workspaces/".length) : value?.workspaceId
    return workspace ? workspaceOwner(String(workspace)) : owner
  }
  const metadata = async (scope: string, name: string) => (await rows("runtimeState", scope)).find(row => row.name === name)
  const state = (scope: string, name: string, value: string) => put("runtimeState", { id: stableId("runtimeState", `${scope}:${name}`), scope, name, payload: value })

  const getRelays = async () => {
    const saved = await metadata("local", "evoluRelays")
    return saved ? relayUrls(JSON.parse(String(saved.payload))) : relayUrls(process.env.AI_HUB_DEFAULT_RELAYS === undefined ? defaultRelayUrls : JSON.parse(process.env.AI_HUB_DEFAULT_RELAYS))
  }
  const setRelays = async (value: unknown) => {
    const urls = relayUrls(value)
    await state("local", "evoluRelays", JSON.stringify(urls))
    sync.set(urls)
    return urls
  }
  for (const row of await rows("runtimeState")) if (row.name === "data.json") sync.add(E.deriveShardOwner(owner, ["settings", String(row.scope)]))
  sync.set(await getRelays())

  const importedWorkspaces = async (): Promise<{ id: string; name: string }[]> => {
    const saved = await metadata("local", "workspaceImports")
    return saved ? JSON.parse(String(saved.payload)) : []
  }
  const exportInvitation = async (id: string, name: string) => {
    const relays = await getRelays()
    if (!relays.length) throw new Error("Nejdřív přidej relay v Nastavení → Evolu relays.")
    const access = (await rows("workspaceAccess")).find(row => row.workspaceId === stableId("workspace", id))
    if (!access?.secret || id === "local") throw new Error("Tento workspace nelze sdílet.")
    return encodeInvitation({ workspaceId: id, name, secret: ownerSecret(access.secret), relays })
  }
  const importInvitation = async (code: unknown, accountId: string, name: string) => {
    const invitation = decodeInvitation(code), id = invitation.workspaceId
    const workspaceId = stableId("workspace", id), shared = E.createSharedOwner(E.OwnerSecret.orThrow(invitation.secret))
    const existing = workspaceOwners.get(workspaceId)
    if (existing && existing.id !== shared.id) throw new Error("Workspace s tímto ID má jiný přístupový klíč.")
    if (shared.id === owner.id) throw new Error("Pozvánka nesmí obsahovat osobní identitu.")
    await put("workspaceAccess", { id: stableId("workspaceAccess", id), workspaceId, secret: invitation.secret })
    workspaceOwners.set(workspaceId, shared)
    sync.add(shared)
    const imported = await importedWorkspaces()
    if (!imported.some(workspace => workspace.id === id)) await state("local", "workspaceImports", JSON.stringify([...imported, { id, name: invitation.name }]))
    await setRelays([...new Set([...(await getRelays()), ...invitation.relays])])
    const memberId = stableId("workspaceMember", `local:workspaces.json:members:${id}:${accountId}`)
    const member = (await rows("workspaceMember")).find(row => row.id === memberId)
    if (!member) {
      const value = { id: `${id}:${accountId}`, workspaceId: id, accountId, role: "member", name }
      await put("workspaceMember", { id: memberId, scope: "local:workspaces.json:members", sourceId: value.id, ordinal: 0, payload: json(value), ...columns("workspaceMember", value, value.id) }, shared)
    }
    return { id }
  }
  const baselines = new Map<string, Map<string, string>>()
  const collection = async (scope: string, name: string, table: Table, values: unknown[], own: (value: ObjectValue) => Promise<Owner>) => {
    const partition = `${scope}:${name}`
    const previous = (await rows(table, partition)).filter(row => table !== "workspaceWorker" || row.workerOwnerId === owner.id)
    const baseline = baselines.get(`${table}:${partition}`)
    const retained = new Set<string>()
    const writes: Promise<void>[] = []
    for (const [index, value] of values.entries()) {
      const v = object(value), sourceKey = text(v.id, String(index))
      const key = ["workspacePlugin", "workspaceWorkflow", "workspaceWorkflowRevision"].includes(table)
        ? `${text(v.workspaceId)}:${sourceKey}${table === "workspaceWorkflowRevision" ? `:${v.revision}` : ""}` : sourceKey
      const id = stableId(table, ["user", "workspace", "worker"].includes(table) ? key : `${partition}:${key}`)
      retained.add(id)
      if (v.pendingSync) continue
      const payload = json(value), fields = columns(table, value, key)
      const old = previous.find(row => row.id === id)
      if (table === "workspaceWorkflowRevision" && old && !isDeepStrictEqual(JSON.parse(String(old.payload)), value))
        throw new Error("Workflow revision is immutable; increment its revision before saving changes")
      if (baseline?.get(id) === payload || (old && old.payload === payload && old.ordinal === index)) continue
      const ownOwner = await own(v)
      const record = { id, scope: partition, sourceId: key, ordinal: index, payload, ...fields, isDeleted: E.sqliteFalse }
      writes.push(table === "workRun" ? putWorkRun(record, ownOwner) : put(table, record, ownOwner))
    }
    for (const row of previous) if (table !== "workspaceWorkflowRevision" && !retained.has(String(row.id)) && (!baseline || baseline.has(String(row.id)))) {
      const ownOwner = await own(object(JSON.parse(String(row.payload))))
      writes.push(erase(table, row, ownOwner))
      if (table === "workRun") for (const chunk of await rawRows("workRunChunk")) if (chunk.workRunId === row.id) writes.push(erase("workRunChunk", chunk, ownOwner))
    }
    await Promise.all(writes)
  }
  const values = async (scope: string, name: string, table: Table) => {
    const records = await rows(table, `${scope}:${name}`)
    baselines.set(`${table}:${scope}:${name}`, new Map(records.map(row => [String(row.id), String(row.payload)])))
    return records.toSorted((a, b) => Number(a.ordinal) - Number(b.ordinal) || String(a.id).localeCompare(String(b.id))).map(row => JSON.parse(String(row.payload)) as unknown)
  }

  const write = async (scope: string, name: string, value: string) => {
    if (name === "token") return state(scope, name, value)
    const doc = object(JSON.parse(value)), rest = { ...doc }
    const pipelineSecrets: ObjectValue = {}
    const set = async (field: string, table: Table, transform?: (values: unknown[]) => unknown[]) => {
      if (!(field in doc)) return
      await collection(scope, `${name}:${field}`, table, transform ? transform(list(doc[field])) : list(doc[field]), v => name === "data.json" ? workspaceOwner(scope === "local" ? "local" : scope.slice("workspaces/".length)) : ["workRun", "pipelineRun", "workflowRun", "worker", "user"].includes(table) ? Promise.resolve(owner) : ownFor(scope, v))
      delete rest[field]
    }
    if (name === "data.json") {
      await set("projects", "project")
      const threads = list(doc.threads)
      await collection(scope, `${name}:messages`, "message", threads.flatMap(thread => {
        const t = object(thread)
        return list(t.messages).map((message, position) => ({ ...object(message), threadId: t.id, position }))
      }), () => workspaceOwner(scope === "local" ? "local" : scope.slice("workspaces/".length)))
      await set("threads", "thread", ts => ts.map(thread => { const { messages: _messages, ...t } = object(thread); return t }))
      if (doc.settings) {
        await collection(scope, `${name}:settings`, "settings", [doc.settings], async () => E.deriveShardOwner(owner, ["settings", scope]))
        delete rest.settings
      }
    } else if (name === "workspaces.json") {
      const workspaces = list(doc.workspaces)
      // These schemas accept references and JSON data, never inline plugin/webhook credentials.
      for (const workspace of workspaces) {
        for (const plugin of list(object(workspace).plugins)) installedPluginSchema.parse(plugin)
        for (const workflow of list(object(workspace).workflows)) workflowDefinitionSchema.parse(workflow)
      }
      const workflowDefinitions: ObjectValue[] = workspaces.flatMap(w => list(object(w).workflows).map(definition => ({ ...object(definition), workspaceId: object(w).id })))
      const currentDefinitions = await rows("workspaceWorkflow", `${scope}:${name}:workflows`)
      for (const definition of workflowDefinitions) {
        const current = currentDefinitions.find(row => row.workspaceId === stableId("workspace", text(definition.workspaceId)) && row.workflowId === definition.id && row.isDeleted !== E.sqliteTrue)
        if (current && Number(current.revision) > Number(definition.revision))
          throw new Error("Workflow revision is stale; reload the current definition before saving")
      }
      // Archive first so conflicting writes cannot replace a previously published revision.
      await collection(scope, `${name}:workflowRevisions`, "workspaceWorkflowRevision", workflowDefinitions, v => workspaceOwner(text(v.workspaceId)))
      await set("accounts", "user")
      const sharedCollections: [Table, string, unknown[]][] = [
        ["workspaceMember", "members", workspaces.flatMap(w => Object.entries(object(object(w).members)).map(([accountId, role]) => ({ id: `${object(w).id}:${accountId}`, workspaceId: object(w).id, accountId, role, name: text(object(list(doc.accounts).find(account => object(account).id === accountId)).name, accountId) })))],
        ["workspaceInvitation", "invitations", workspaces.flatMap(w => list(object(w).invitations).map(accountId => ({ id: `${object(w).id}:${accountId}`, workspaceId: object(w).id, accountId })))],
        ["workspacePipeline", "pipelines", workspaces.flatMap(w => list(object(w).pipelines).map(p => {
          const { secret, ...pipeline } = object(p)
          if (secret !== undefined) pipelineSecrets[String(pipeline.id)] = secret
          return { ...pipeline, workspaceId: object(w).id }
        })) ],
        ["workspacePlugin", "plugins", workspaces.flatMap(w => list(object(w).plugins).map(plugin => ({ ...object(plugin), workspaceId: object(w).id })))],
        ["workspaceWorkflow", "workflows", workflowDefinitions]
      ]
      for (const [table, field, items] of sharedCollections) await collection(scope, `${name}:${field}`, table, items, v => workspaceOwner(text(v.workspaceId)))
      if (doc.workspaces) {
        await collection(scope, `${name}:workspaces`, "workspace", workspaces.map(w => {
          const { members: _m, invitations: _i, pipelines: _p, plugins: _plugins, workflows: _workflows, ...workspace } = object(w)
          return workspace
        }), v => workspaceOwner(text(v.id)))
        delete rest.workspaces
      }
    } else if (name === "workers.json") {
      // Received connections are projections of the shared assignments, never personal workers.
      if ("workers" in doc) doc.workers = list(doc.workers).filter(worker => !object(worker).shared)
      await set("workers", "worker")
      await set("jobs", "workRun")
      const links = list(doc.workers).flatMap(worker => {
        const w = object(worker)
        return list(w.workspaces).map(workspaceId => ({
          id: `${w.id}:${workspaceId}`, workspaceId, workerId: w.id, workerOwnerId: owner.id,
          accountId: w.ownerId, name: w.name,
          roots: object(w.workspaceRoots)[String(workspaceId)] ?? w.roots ?? [],
          connection: {
            endpoint: !w.local && list(w.approved).includes(workspaceId) ? w.endpoint : undefined,
            token: !w.local && list(w.approved).includes(workspaceId) ? w.token : undefined,
            capacity: w.capacity, enabled: w.enabled, providerIds: w.providerIds, providers: w.providers,
            os: w.os, approved: list(w.approved).includes(workspaceId), workflowCapability: w.workflowCapability, workflowKeyId: w.workflowKeyId, workflowKeyIds: w.workflowKeyIds, workflowAudience: w.workflowAudience
          }
        }))
      })
      if ("workers" in doc) await collection(scope, `${name}:assignments`, "workspaceWorker", links, v => workspaceOwner(text(v.workspaceId)))
    }
    else if (name === "pipelines.json") await set("runs", "pipelineRun")
    else if (name === "workflows.json") await set("runs", "workflowRun")
    // Record which collections were present, including empty ones, without storing their data twice.
    await state(scope, name, JSON.stringify({ rest, fields: Object.keys(doc).filter(key => !(key in rest)), pipelineSecrets }))
  }
  const read = async (scope: string, name: string): Promise<string | undefined> => {
    // A personal identity can receive new workspace keys from its own relay.
    for (const access of await rows("workspaceAccess")) if (access.secret && access.workspaceId && !workspaceOwners.has(String(access.workspaceId))) {
      const shared = E.createSharedOwner(ownerSecret(access.secret))
      workspaceOwners.set(String(access.workspaceId), shared); sync.add(shared)
    }
    const row = await metadata(scope, name)
    const sharedScope = scope.startsWith("workspaces/") && workspaceOwners.has(stableId("workspace", scope.slice("workspaces/".length)))
    if (!row && !(name === "data.json" && sharedScope)) return undefined
    if (name === "token") return String(row!.payload)
    const saved = (row ? JSON.parse(String(row.payload)) : { rest: { version: 2 }, fields: ["projects", "threads", "settings"] }) as { rest: ObjectValue; fields: string[]; pipelineSecrets?: ObjectValue }
    const doc = { ...saved.rest }
    const get = (field: string, table: Table) => values(scope, `${name}:${field}`, table)
    for (const field of saved.fields) {
      const table = ({ accounts: "user", workspaces: "workspace", projects: "project", threads: "thread", settings: "settings", workers: "worker", jobs: "workRun", runs: name === "workflows.json" ? "workflowRun" : "pipelineRun" } as Record<string, Table>)[field]
      if (!table) throw new Error(`Unknown Evolu projection ${name}:${field}`)
      doc[field] = field === "settings" ? (await get(field, table))[0] ?? { defaultProvider: "claude", defaultModel: "default", defaultMode: "ask", systemPrompt: "", sendKey: "enter", theme: "system" } : await get(field, table)
    }
    if (doc.threads) {
      const messages = await get("messages", "message")
      doc.threads = list(doc.threads).map(thread => ({ ...object(thread), messages: messages.filter(m => object(m).threadId === object(thread).id).map(m => { const { threadId: _t, position: _p, ...message } = object(m); return message }) }))
    }
    if (doc.workspaces) {
      const members = await get("members", "workspaceMember"), invitations = await get("invitations", "workspaceInvitation"), pipelines = await get("pipelines", "workspacePipeline")
      const plugins = await get("plugins", "workspacePlugin"), workflows = await get("workflows", "workspaceWorkflow")
      for (const imported of await importedWorkspaces()) if (!list(doc.workspaces).some(w => object(w).id === imported.id)) {
        list(doc.workspaces).push({ id: imported.id, name: imported.name, kind: "server", pendingSync: true, resources: { mcps: [], skills: [], sources: [], maxMode: "full" } })
      }
      const accounts = list(doc.accounts)
      for (const member of members) {
        const value = object(member)
        if (!accounts.some(account => object(account).id === value.accountId)) accounts.push({ id: value.accountId, name: text(value.name, String(value.accountId)) })
      }
      doc.workspaces = list(doc.workspaces).map(w => ({
        ...object(w),
        plugins: plugins.filter(p => object(p).workspaceId === object(w).id).map(p => { const { workspaceId: _w, ...plugin } = object(p); return plugin }),
        workflows: workflows.filter(p => object(p).workspaceId === object(w).id).map(p => { const { workspaceId: _w, ...workflow } = object(p); return workflow }),
        members: Object.fromEntries(members.filter(m => object(m).workspaceId === object(w).id).map(m => [object(m).accountId, object(m).role])),
        invitations: invitations.filter(i => object(i).workspaceId === object(w).id).map(i => object(i).accountId),
        pipelines: pipelines.filter(p => object(p).workspaceId === object(w).id).map(p => { const { workspaceId: _w, ...pipeline } = object(p); return { ...pipeline, ...(saved.pipelineSecrets?.[String(pipeline.id)] !== undefined ? { secret: saved.pipelineSecrets[String(pipeline.id)] } : {}) } })
      }))
    }
    if (name === "workers.json" && doc.workers) {
      const links = await rows("workspaceWorker", `${scope}:workers.json:assignments`)
      const sharedWorkers = new Map<string, WorkerInfo & { token: string }>()
      for (const link of links) {
        if (link.workerOwnerId === owner.id || !link.payload) continue
        const assignment = object(JSON.parse(String(link.payload)))
        const workspaceId = text(assignment.workspaceId), id = text(assignment.workerId)
        const sharedOwner = workspaceOwners.get(stableId("workspace", workspaceId))
        if (!sharedOwner || link.ownerId !== sharedOwner.id || list(doc.workers).some(worker => object(worker).id === id)) continue
        const connection = object(assignment.connection)
        let worker = sharedWorkers.get(id)
        if (!worker) {
          worker = {
            id, name: text(assignment.name), ownerId: text(assignment.accountId), shared: true,
            endpoint: text(connection.endpoint) || undefined, token: text(connection.token),
            capacity: Number(connection.capacity ?? 1), enabled: connection.enabled !== false,
            providers: list(connection.providers) as unknown as WorkerInfo["providers"],
            providerIds: connection.providerIds as WorkerInfo["providerIds"], os: text(connection.os) || undefined,
            ...(connection.workflowCapability === 1 ? { workflowCapability: 1 } : {}),
            ...(typeof connection.workflowAudience === "string" ? { workflowAudience: connection.workflowAudience } : {}),
            ...(typeof connection.workflowKeyId === "string" ? { workflowKeyId: connection.workflowKeyId } : {}),
            ...(Array.isArray(connection.workflowKeyIds) ? { workflowKeyIds: connection.workflowKeyIds.filter((key): key is string => typeof key === "string") } : {}),
            workspaces: [], configuredWorkspaces: [], approved: [], roots: [], workspaceRoots: {}, lastSeen: 0
          }
          sharedWorkers.set(id, worker)
        }
        worker.workspaces.push(workspaceId)
        worker.configuredWorkspaces!.push(workspaceId)
        if (connection.approved) {
          worker.approved.push(workspaceId)
          worker.endpoint = text(connection.endpoint) || undefined
          worker.token = text(connection.token)
        }
        worker.workspaceRoots![workspaceId] = list(assignment.roots) as string[]
      }
      doc.workers = [...list(doc.workers), ...sharedWorkers.values()]
    }
    return JSON.stringify(doc)
  }
  const saveAttachment = async (scope: string, thread: string, sourceId: string, name: string, bytes: Uint8Array) => {
    const id = stableId("attachment", `${scope}:${thread}:${sourceId}`), own = await workspaceOwner(scope === "local" ? "local" : scope.slice("workspaces/".length))
    const chunks: string[] = []
    for (let offset = 0; offset < bytes.length; offset += 12_288) chunks.push(Buffer.from(bytes.subarray(offset, offset + 12_288)).toString("base64"))
    for (const [position, data] of chunks.entries()) await put("attachmentChunk", { id: stableId("attachmentChunk", `${id}:${position}`), attachmentId: id, position, data }, own)
    await put("attachment", { id, scope, threadId: thread, sourceId, name, size: bytes.length, chunks: chunks.length, isDeleted: E.sqliteFalse }, own)
  }
  const readAttachment = async (scope: string, thread: string, sourceId: string) => {
    const row = (await rows("attachment", scope)).find(item => item.threadId === thread && item.sourceId === sourceId)
    if (!row) return undefined
    const chunks = (await rows("attachmentChunk")).filter(c => c.attachmentId === row.id && Number(c.position) < Number(row.chunks)).toSorted((a,b) => Number(a.position) - Number(b.position))
    const bytes = Buffer.concat(chunks.map(c => Buffer.from(String(c.data), "base64")))
    if (chunks.length !== row.chunks || bytes.length !== row.size) throw new Error("Incomplete Evolu attachment")
    return { name: String(row.name), bytes }
  }
  const deleteAttachments = async (scope: string, thread: string) => {
    const own = await workspaceOwner(scope === "local" ? "local" : scope.slice("workspaces/".length))
    for (const row of (await rows("attachment", scope)).filter(item => item.threadId === thread)) {
      for (const chunk of (await rows("attachmentChunk")).filter(c => c.attachmentId === row.id)) await erase("attachmentChunk", chunk, own)
      await erase("attachment", row, own)
    }
  }
  return { exportInvitation, importInvitation, getRelays, setRelays, read, write, saveAttachment, readAttachment, deleteAttachments, async close() { sync.dispose(); await db[Symbol.asyncDispose](); await runtime.dispose() } }
}
