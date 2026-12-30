import { createHash } from "node:crypto"
import { readFileSync, statSync } from "node:fs"
import { isAbsolute } from "node:path"
import { Schema } from "effect"
import { DecisionBody, HarnessId, PermissionMode } from "../shared/schema.ts"
import type { DeviceCommand, DeviceTurn, DeviceWorkerState } from "../shared/device-worker.ts"
import type { Job } from "./workspaces/broker.ts"
import { workerDirectory } from "./workspaces/files.ts"
import { sameToken } from "./guard.ts"

export interface DeviceGrant {
  id: string
  tokenHash: string
  accountId: string
  workspaceId: string
  roots: string[]
  providers: ("claude" | "codex")[]
  maxMode: "plan" | "ask" | "auto-edit" | "full"
}
export interface DeviceJob extends Job { device: { id: string; runId: string; requestHash: string; grantHash: string } }
const modes = ["plan", "ask", "auto-edit", "full"]
const id = (value: unknown): value is string => typeof value === "string" && /^[\w-]{1,120}$/.test(value)
export const deviceHash = (value: string) => createHash("sha256").update(value).digest("hex")
const grantHash = (grant: DeviceGrant) => deviceHash(JSON.stringify(grant))

/** Operator-controlled, hot-reloaded grants. Missing or invalid file fails closed. */
export function readDeviceGrants(file: string | undefined): DeviceGrant[] {
  if (!file) return []
  const stat = statSync(file)
  if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 1024 * 1024) throw new Error("Device grants must be a private regular file")
  const grants: unknown = JSON.parse(readFileSync(file, "utf8"))
  if (!Array.isArray(grants) || grants.length > 100) throw new Error("Invalid device grants")
  const seen = new Set<string>()
  for (const grant of grants) {
    if (!grant || !id(grant.id) || seen.has(grant.id) || typeof grant.tokenHash !== "string" || !/^[a-f0-9]{64}$/.test(grant.tokenHash) ||
      typeof grant.accountId !== "string" || !grant.accountId || !id(grant.workspaceId) || !Array.isArray(grant.roots) || !grant.roots.length ||
      !grant.roots.every((root: unknown) => typeof root === "string" && isAbsolute(root)) || !Array.isArray(grant.providers) || !grant.providers.length ||
      !grant.providers.every((provider: unknown) => provider === "claude" || provider === "codex") || !modes.includes(grant.maxMode)) throw new Error("Invalid device grant")
    seen.add(grant.id)
  }
  return grants as DeviceGrant[]
}
export const isDeviceJob = (job: Job): job is DeviceJob => "device" in job
export function authorizeDevice(file: string | undefined, authorization: string): DeviceGrant | undefined {
  if (!authorization.startsWith("Bearer ") || authorization.length > 200) return undefined
  const hash = deviceHash(authorization.slice(7))
  return readDeviceGrants(file).find(grant => sameToken(grant.tokenHash, hash))
}
export function deviceGrantStillValid(file: string | undefined, job: DeviceJob): boolean {
  try { return readDeviceGrants(file).some(grant => grant.id === job.device.id && grantHash(grant) === job.device.grantHash) }
  catch { return false }
}

/** Construct an immutable, minimal job. No provider reconfiguration, browser MCP, files or resources input. */
export function deviceJob(grant: DeviceGrant, raw: DeviceTurn, operatorRoots: string[]): DeviceJob {
  if (!raw || raw.version !== 1 || raw.accountId !== grant.accountId || raw.workspaceId !== grant.workspaceId || !id(raw.runId) || !id(raw.threadId) ||
    typeof raw.prompt !== "string" || !raw.prompt.trim() || raw.prompt.length > 100_000 || typeof raw.cwd !== "string" ||
    typeof raw.model !== "string" || !raw.model || raw.model.length > 200 ||
    (raw.effort !== undefined && (typeof raw.effort !== "string" || raw.effort.length > 100)) ||
    (raw.instructions !== undefined && (typeof raw.instructions !== "string" || raw.instructions.length > 100_000)) ||
    (raw.resume !== undefined && (typeof raw.resume !== "string" || raw.resume.length > 300))) throw new Error("Invalid device turn")
  const provider = Schema.decodeUnknownSync(HarnessId)(raw.provider), mode = Schema.decodeUnknownSync(PermissionMode)(raw.mode)
  if (!grant.providers.includes(provider) || modes.indexOf(mode) > modes.indexOf(grant.maxMode)) throw new Error("Device turn exceeds grant")
  const cwd = workerDirectory(workerDirectory(raw.cwd, grant.roots), operatorRoots)
  const request = { prompt: raw.prompt, cwd, model: raw.model, effort: raw.effort, mode, instructions: raw.instructions ?? "", resume: raw.resume, files: [], threadId: raw.threadId }
  const immutable = { accountId: raw.accountId, workspaceId: raw.workspaceId, threadId: raw.threadId, provider, request }
  return { id: `device_${deviceHash(`${grant.id}:${raw.runId}`).slice(0, 40)}`, workspaceId: grant.workspaceId, threadId: raw.threadId,
    actorId: grant.accountId, provider, createdAt: Date.now(), status: "running", request,
    resources: { mcps: [], skills: [], sources: [], maxMode: grant.maxMode }, events: [],
    device: { id: grant.id, runId: raw.runId, requestHash: deviceHash(JSON.stringify(immutable)), grantHash: grantHash(grant) }
  }
}
export const deviceState = (grant: DeviceGrant, jobs: Job[]): DeviceWorkerState => ({ version: 1,
  grant: { id: grant.id, accountId: grant.accountId, workspaceId: grant.workspaceId, roots: grant.roots, providers: grant.providers, maxMode: grant.maxMode },
  runs: jobs.filter(isDeviceJob).filter(job => job.device.id === grant.id && job.device.grantHash === grantHash(grant)).map(job => ({ runId: job.device.runId, threadId: job.threadId,
    prompt: job.request.prompt, provider: job.provider as "claude" | "codex", model: job.request.model, cwd: job.request.cwd, mode: job.request.mode, createdAt: job.createdAt,
    status: job.status === "running" ? "running" : job.status === "done" ? "done" : "interrupted", events: job.events,
    ...(job.approval ? { approval: { id: job.approval.id, request: job.approval.request } } : {}) }))
})
export function deviceAction(command: DeviceCommand) {
  if (!command || !["submit", "cancel", "decision"].includes(command.action)) throw new Error("Invalid device action")
  if (command.action !== "submit" && !id(command.runId)) throw new Error("Invalid device run")
  if (command.action === "decision") {
    if (!id(command.approvalId)) throw new Error("Invalid approval")
    return { ...command, decision: Schema.decodeUnknownSync(DecisionBody)(command.decision) }
  }
  return command
}
