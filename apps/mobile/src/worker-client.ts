import { Schema } from "effect"
import { WorkerOutput } from "../../desktop/src/shared/worker-output"
import type { DeviceCommand, DeviceWorkerState } from "../../desktop/src/shared/device-worker"
export type WorkerConnection = { endpoint: string; token: string; receipt?: { runId: string; threadId: string; createdAt: number } }
export function workerEndpoint(input: string) {
  const url = new URL(input.trim())
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("Worker potřebuje HTTPS adresu bez cesty a přihlašovacích údajů.")
  return url.origin
}
export class WorkerAuthorizationError extends Error {}
export async function workerRequest(connection: WorkerConnection, accountId: string, workspaceId: string, command?: DeviceCommand): Promise<DeviceWorkerState> {
  const response = await fetch(`${connection.endpoint}/api/worker/device/${command ? "command" : "state"}`, {
    method: command ? "POST" : "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: { authorization: `Bearer ${connection.token}`, ...(command ? { "content-type": "application/json" } : {}) },
    ...(command ? { body: JSON.stringify(command) } : {})
  })
  if (response.status === 401 || response.status === 403) throw new WorkerAuthorizationError("Worker byl nalezen, ale povolení tohoto zařízení chybí nebo už neplatí.")
  if (response.status === 404) throw new Error("Worker nemá zapnutou podporu zařízení (HTTP 404).")
  if (!response.ok) throw new Error(`Worker odmítl požadavek (HTTP ${response.status}). Ověř verzi a oprávnění zařízení.`)
  const state = await response.json() as DeviceWorkerState
  if (state.version !== 1 || state.grant?.accountId !== accountId || state.grant.workspaceId !== workspaceId ||
    !Array.isArray(state.grant.roots) || !state.grant.roots.every(value => typeof value === "string") || !state.grant.roots.length ||
    !Array.isArray(state.grant.providers) || !state.grant.providers.every(value => value === "claude" || value === "codex") || !state.grant.providers.length ||
    !["plan", "ask", "auto-edit", "full"].includes(state.grant.maxMode) || !Array.isArray(state.runs)) throw new WorkerAuthorizationError("Povolení workeru nepatří tomuto účtu a workspace.")
  for (const run of state.runs) {
    if (!/^[\w-]{1,120}$/.test(run.runId) || !/^[\w-]{1,120}$/.test(run.threadId) || !["running", "done", "interrupted"].includes(run.status) ||
      typeof run.prompt !== "string" || typeof run.cwd !== "string" || typeof run.model !== "string" || !Number.isFinite(run.createdAt) ||
      !["claude", "codex"].includes(run.provider) || !["plan", "ask", "auto-edit", "full"].includes(run.mode)) throw new Error("Neplatný stav workeru.")
    const output = Schema.decodeUnknownSync(WorkerOutput)({ offset: 0, events: run.events, ...(run.approval ? { approval: run.approval } : {}) })
    run.events = [...output.events]
    if (output.approval) run.approval = output.approval
  }
  return state
}
