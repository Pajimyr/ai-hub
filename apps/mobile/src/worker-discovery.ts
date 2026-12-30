import { workerEndpoint } from "./worker-client"

export type RelevantWorker = { id: string; name: string; endpoint?: string }
type Row = Record<string, unknown>
const object = (value: unknown): Row => {
  try { const parsed = typeof value === "string" ? JSON.parse(value) : value; return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {} } catch { return {} }
}
const https = (value: unknown) => { try { return typeof value === "string" ? workerEndpoint(value) : undefined } catch { return undefined } }
const enabled = (value: unknown) => value === true || value === 1

/** Never project coordinator tokens or raw payloads into component state. */
export function relevantWorkers(workers: readonly Row[], assignments: readonly Row[], workspaceId: string, accountId: string, preferredId?: string, workspaceOwnerId?: string): RelevantWorker[] {
  const result = new Map<string, RelevantWorker>()
  const links = assignments.filter(row => {
    const payload = object(row.payload)
    return row.isDeleted !== 1 && (workspaceOwnerId === undefined || row.ownerId === workspaceOwnerId) && (payload.workspaceId === workspaceId || row.workspaceId === workspaceId)
  })
  for (const row of workers) {
    if (row.isDeleted === 1 || row.ownerId !== accountId || !enabled(row.enabled)) continue
    const payload = object(row.payload)
    const id = String(row.backendId || row.sourceId || row.id || "")
    const scopes = Array.isArray(payload.workspaces) ? payload.workspaces : []
    const matches = (link: Row) => link.workerId === row.id || object(link.payload).workerId === id
    const assigned = links.some(matches)
    if (links.some(link => matches(link) && [false, 0].includes(object(link.connection ?? object(link.payload).connection).enabled as boolean | number))) continue
    if (!assigned && ((scopes.length && !scopes.includes(workspaceId)) || assignments.some(link => link.isDeleted !== 1 && matches(link)))) continue
    result.set(id, { id, name: String(row.name || id), endpoint: https(row.endpoint) })
  }
  for (const row of links) {
    const payload = object(row.payload), connection = object(row.connection ?? payload.connection)
    const personal = workers.find(worker => worker.ownerId === accountId && (worker.id === row.workerId || worker.backendId === payload.workerId))
    if (personal && (!enabled(personal.enabled) || personal.isDeleted === 1)) continue
    if (connection.enabled === false || connection.enabled === 0 || (!personal && !enabled(connection.enabled))) continue
    const id = String(personal?.backendId || personal?.sourceId || payload.workerId || row.workerId || "")
    const existing = result.get(id)
    if (!existing) result.set(id, { id, name: String(row.name || payload.name || id), endpoint: https(connection.endpoint) })
    else if (!existing.endpoint) existing.endpoint = https(connection.endpoint)
  }
  const preferred = workers.find(row => row.id === preferredId)
  const preferredBackendId = preferred?.backendId ?? preferredId
  return [...result.values()].sort((a, b) => Number(b.id === preferredBackendId) - Number(a.id === preferredBackendId))
}

/** A stored device grant does not override an explicitly disabled or unrelated registration. */
export function registeredConnectionBlocked(endpoint: string, knownEndpoints: readonly string[], relevant: readonly RelevantWorker[]) {
  return knownEndpoints.includes(endpoint) && !relevant.some(worker => worker.endpoint === endpoint)
}

/** Include disabled registrations so a saved grant cannot bypass their status. */
export function registeredWorkerEndpoints(workers: readonly Row[], assignments: readonly Row[], accountId: string): string[] {
  const endpoints = [
    ...workers.filter(row => row.ownerId === accountId).map(row => row.endpoint),
    ...assignments.map(row => object(row.connection ?? object(row.payload).connection).endpoint),
  ]
  return endpoints.flatMap(value => { const endpoint = https(value); return endpoint ? [endpoint] : [] })
}
