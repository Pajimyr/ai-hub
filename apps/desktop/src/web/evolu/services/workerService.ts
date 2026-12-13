import { Int, Json, NonEmptyTrimmedString100, sqliteFalse, sqliteTrue, SqliteBoolean, type SharedOwner } from "@evolu/common"
import type { HarnessId } from "../../../shared/schema.ts"
import { query, type useEvolu } from "../app.ts"
import type { UserId } from "../schema.ts"
import type { WorkerId } from "../workerSchema.ts"
import type { WorkspaceId } from "../workspaceSchema.ts"

type Database = ReturnType<typeof useEvolu>
export interface WorkerInput {
  name: string
  backendId?: string | null
  endpoint?: string | null
  local: boolean
  enabled: boolean
  capacity: number
  roots: string[]
  providers: HarnessId[]
  os?: string | null
}

const workerValues = (input: WorkerInput) => {
  if (!Number.isSafeInteger(input.capacity) || input.capacity < 1) throw new Error("Kapacita workeru musí být kladné celé číslo.")
  if (!input.local) {
    const endpoint = new URL(input.endpoint ?? "")
    if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw new Error("Zadej HTTP(S) adresu workeru bez přihlašovacích údajů.")
  }
  if (input.roots.some(root => !root.trim())) throw new Error("Kořenové adresáře nesmí být prázdné.")
  return {
    name: NonEmptyTrimmedString100.orThrow(input.name.trim()),
    backendId: input.backendId ?? null,
    endpoint: input.local ? null : input.endpoint ?? null,
    local: SqliteBoolean.orThrow(input.local ? sqliteTrue : sqliteFalse),
    enabled: SqliteBoolean.orThrow(input.enabled ? sqliteTrue : sqliteFalse),
    capacity: Int.orThrow(input.capacity),
    roots: Json.orThrow(JSON.stringify(input.roots)),
    providers: Json.orThrow(JSON.stringify(input.providers)),
    os: input.os ?? null
  }
}

export const workersQuery = (db: Database) => query(q => q.selectFrom("worker")
  .select(["id", "userId", "name", "backendId", "endpoint", "local", "enabled", "capacity", "roots", "providers", "os"])
  .where("ownerId", "=", db.appOwner.id).where("isDeleted", "is not", sqliteTrue))

export async function createWorker(db: Database, userId: UserId, input: WorkerInput) {
  const values = workerValues(input)
  const profiles = await db.loadQuery(query(q => q.selectFrom("user").select("id")
    .where("id", "=", userId).where("ownerId", "=", db.appOwner.id).where("isDeleted", "is not", sqliteTrue)))
  if (!profiles.length) throw new Error("Worker musí patřit profilu aktuálního uživatele.")
  return db.insert("worker", { userId, ...values }, { owner: db.appOwner })
}

async function requireOwnWorker(db: Database, id: WorkerId) {
  const worker = (await db.loadQuery(workersQuery(db))).find(row => row.id === id)
  if (!worker) throw new Error("Worker aktuálnímu uživateli nepatří nebo byl odstraněn.")
  return worker
}

export async function updateWorker(db: Database, id: WorkerId, input: WorkerInput) {
  const values = workerValues(input)
  await requireOwnWorker(db, id)
  db.update("worker", { id, ...values }, { owner: db.appOwner })
}

/** Adds a reference and display name, never the private worker connection configuration. */
export async function assignWorkspaceWorker(db: Database, owner: SharedOwner, workspaceId: WorkspaceId, workerId: WorkerId, roots?: string[]) {
  const worker = await requireOwnWorker(db, workerId)
  if (!worker.enabled || !worker.userId || !worker.name || !worker.roots) throw new Error("Worker není připravený k přiřazení.")
  const workspaces = await db.loadQuery(query(q => q.selectFrom("workspace").select("id")
    .where("id", "=", workspaceId).where("ownerId", "=", owner.id).where("isDeleted", "is not", sqliteTrue)))
  if (!workspaces.length) throw new Error("Workspace nepatří zadanému SharedOwner.")
  const availableRoots: unknown = JSON.parse(worker.roots)
  if (!Array.isArray(availableRoots) || availableRoots.some(root => typeof root !== "string")) throw new Error("Worker má neplatnou konfiguraci adresářů.")
  const selectedRoots = roots ?? availableRoots
  if (selectedRoots.some(root => !availableRoots.includes(root))) throw new Error("Workspace může použít pouze povolené adresáře workeru.")
  const values = { workspaceId, workerId, workerOwnerId: db.appOwner.id, userId: worker.userId, name: worker.name, roots: Json.orThrow(JSON.stringify(selectedRoots)) }
  const existing = (await db.loadQuery(query(q => q.selectFrom("workspaceWorker").select("id")
    .where("workspaceId", "=", workspaceId).where("workerId", "=", workerId)
    .where("ownerId", "=", owner.id).where("isDeleted", "is not", sqliteTrue))))[0]
  return existing
    ? db.update("workspaceWorker", { id: existing.id, ...values }, { owner })
    : db.insert("workspaceWorker", values, { owner })
}

export async function removeWorkspaceWorker(db: Database, owner: SharedOwner, workspaceId: WorkspaceId, workerId: WorkerId) {
  await requireOwnWorker(db, workerId)
  const links = await db.loadQuery(query(q => q.selectFrom("workspaceWorker").select("id")
    .where("workspaceId", "=", workspaceId).where("workerId", "=", workerId)
    .where("ownerId", "=", owner.id).where("workerOwnerId", "=", db.appOwner.id).where("isDeleted", "is not", sqliteTrue)))
  for (const link of links) db.update("workspaceWorker", { id: link.id, isDeleted: sqliteTrue }, { owner })
}
