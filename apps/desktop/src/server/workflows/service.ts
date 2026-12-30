import { randomUUID, createHmac, timingSafeEqual } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { WorkerInfo } from "../../shared/workspaces.ts"
import type { WorkflowCommand, WorkflowJob, WorkflowResult, WorkflowRun, WorkflowState, WorkflowTrigger } from "../../shared/workflows.ts"
import { terminalWorkflowStatuses, workflowDefinitionSchema } from "../../shared/workflows.ts"
import { Disk } from "../workspaces/disk.ts"
import { HubError, type WorkspaceHub } from "../workspaces/hub.ts"
import { WorkflowSigner } from "./signing.ts"
import type { WorkerCommand, WorkerPoll } from "../workspaces/protocol.ts"
import { inspectPlugin } from "./plugins.ts"
import { CORE_PLUGIN_ID, withCorePlugin } from "./builtins.ts"
import { nextCron, validateDefinition } from "./validation.ts"
import { WorkflowAuthority } from "./authority.ts"
import { WorkflowSecrets } from "./secrets.ts"

export class Workflows {
  readonly disk: Disk<{ runs: WorkflowRun[]; scheduleCursors: Record<string, string> }>
  private readonly signers = new Map<string, WorkflowSigner>()
  readonly authority: WorkflowAuthority
  readonly dispatcherId: string
  readonly secrets: WorkflowSecrets
  constructor(readonly hub: WorkspaceHub) {
    this.disk = new Disk(join(hub.dataDir, "workflows.json"), () => ({ runs: [], scheduleCursors: {} }))
    this.secrets = new WorkflowSecrets(hub.dataDir)
    this.authority = new WorkflowAuthority(hub.dataDir)
    const identity = join(hub.dataDir, "workflow-dispatcher-id")
    if (!existsSync(identity)) writeFileSync(identity, randomUUID(), { flag: "wx", mode: 0o600 })
    this.dispatcherId = readFileSync(identity, "utf8").trim()
    hub.broker.workflowDispatch = this
  }
  state(workspaceId: string, actorId: string): WorkflowState {
    const role = this.hub.role(workspaceId, actorId)
    const w = this.hub.workspace(workspaceId)
    let authorized = actorId === this.hub.disk.value.accounts[0]?.id
    try { this.authority.role(w, actorId); authorized = true } catch { /* Shared configuration remains readable; private history does not. */ }
    const signingKeys = Object.fromEntries(this.hub.broker.view().filter(worker => !worker.local && (worker.workspaces.includes(workspaceId) || worker.configuredWorkspaces?.includes(workspaceId)) && worker.approved.includes(workspaceId)).map(worker => { const signer = this.signingKey(worker.id); return [worker.id, { name: worker.name, publicKey: signer.publicKey, keyId: signer.keyId }] }))
    return { canSelectMainWorker: actorId === this.hub.disk.value.accounts[0]?.id && role === "owner", signingKeys, plugins: withCorePlugin(w.plugins), workflows: w.workflows ?? [], mainWorkerId: w.mainWorkerId,
      runs: authorized ? this.disk.value.runs.filter(run => run.workspaceId === workspaceId) : [] }
  }
  signingKey(workerId: string) {
    let signer = this.signers.get(workerId)
    if (!signer) { signer = new WorkflowSigner(this.hub.dataDir, workerId); this.signers.set(workerId, signer) }
    return signer
  }
  sign(command: WorkerCommand, recipient: WorkerInfo & { token: string }) {
    if (!command.workflows) return
    delete command.workflows.signature
    if (!recipient.workflowAudience) return
    const connection = this.connection(recipient.id, recipient)
    if (!this.authority.canSign(recipient.id, connection, false)) {
      if (!(command.cancel.length || command.workflows.cancel.length) || !this.authority.canSign(recipient.id, connection, true)) return
      // Revoked recipients receive only durable cancellation, never fresh work or settings.
      for (const offered of command.jobs) {
        const job = this.hub.broker.disk.value.jobs.find(candidate => candidate.id === offered.id)
        if (job?.status === "running") { job.status = "interrupted"; job.reason = "Podpisové oprávnění workeru bylo odebráno" }
      }
      this.hub.broker.disk.save()
      command.jobs = []; command.workspaces = []; command.providerSettings = {}; command.configureProviders = false
      command.decisions = []; command.acknowledgements = []; command.workflows.jobs = []
    }
    command.workflows.audience = recipient.workflowAudience
    this.signingKey(recipient.id).sign(command)
  }
  revokeActor(workspaceId: string, accountId: string) {
    this.authority.revoke(workspaceId, accountId)
    for (const run of this.disk.value.runs) if (run.workspaceId === workspaceId && run.actorId === accountId && !terminalWorkflowStatuses.includes(run.status)) {
      run.status = "cancelled"; run.error = "Oprávnění účtu bylo odebráno"; run.updatedAt = Date.now()
    }
    this.disk.save()
  }
  private connection(workerId: string, recipient?: WorkerInfo & { token: string }) {
    const worker = recipient ?? this.hub.broker.disk.value.workers.find(w => w.id === workerId)
    return worker && { id: worker.id, ownerId: worker.ownerId, endpoint: worker.endpoint, token: worker.token, workflowKeyId: worker.workflowKeyId, workflowKeyIds: worker.workflowKeyIds, workflowAudience: worker.workflowAudience }
  }
  downgradeActor(workspaceId: string, accountId: string, role: "admin" | "member") { this.authority.downgrade(workspaceId, accountId, role) }
  revokeWorker(workerId: string, workspaceId?: string) {
    this.authority.revokeWorker(workerId, workspaceId)
    for (const run of this.disk.value.runs) if (run.workerId === workerId && (!workspaceId || run.workspaceId === workspaceId) && !terminalWorkflowStatuses.includes(run.status)) {
      run.status = "cancelled"; run.error = "Oprávnění workeru bylo odebráno"; run.updatedAt = Date.now()
    }
    this.disk.save()
  }
  remove(workerId: string) {
    this.authority.revokeWorker(workerId)
    const ids: string[] = []
    for (const run of this.disk.value.runs) if (run.workerId === workerId) {
      if (!terminalWorkflowStatuses.includes(run.status)) {
        run.status = "cancelled"; run.error = "Worker byl odebrán"; run.updatedAt = Date.now()
      }
      // A prior revocation may still be waiting for transport when deletion removes polling.
      if (run.status === "cancelled") ids.push(run.id)
    }
    this.disk.save()
    return ids
  }
  private eligible(workspaceId: string, workerId: string, requireLocalMembership = true) {
    const w = this.hub.workspace(workspaceId)
    const worker = this.hub.broker.disk.value.workers.find(candidate => candidate.id === workerId && !candidate.local && candidate.endpoint && candidate.enabled !== false &&
      candidate.workflowCapability === 1 && !!candidate.workflowAudience && (candidate.workflowKeyId === this.signingKey(workerId).keyId || candidate.workflowKeyIds?.includes(this.signingKey(workerId).keyId)) && candidate.workspaces.includes(workspaceId) && candidate.approved.includes(workspaceId) && w.members[candidate.ownerId])
    if (worker && requireLocalMembership) { try { this.authority.role(w, worker.ownerId) } catch { return undefined } }
    return worker
  }
  async action(workspaceId: string, actorId: string, input: Record<string, unknown>) {
    if (input.op === "workflow-run") {
      this.hub.role(workspaceId, actorId)
      this.authority.role(this.hub.workspace(workspaceId), actorId)
      const definition = this.hub.workspace(workspaceId).workflows?.find(d => d.id === input.id)
      const trigger = definition?.triggers.find(t => t.kind === "manual" && t.enabled)
      if (!trigger) throw new HubError(409, "Workflow nemá zapnutý ruční trigger")
      return this.accept(workspaceId, String(input.id), trigger.id, String(input.eventId ?? ""), input.input ?? {}, actorId)
    }
    let w = this.hub.manage(workspaceId, actorId)
    if (input.op === "plugin-install" && actorId === this.hub.disk.value.accounts[0]?.id && !w.workflowDispatcherId) this.authority.bind(w, w.mainWorkerId ?? "")
    if (input.op !== "main-worker") {
      if (!["owner", "admin"].includes(this.authority.role(w, actorId))) throw new HubError(403, "Workflow spravuje schválený správce")
    }
    switch (input.op) {
      case "main-worker": {
        this.hub.manage(workspaceId, actorId, true)
        if (actorId !== this.hub.disk.value.accounts[0]?.id) throw new HubError(403, "Main worker a oprávnění schvaluje provozovatel tohoto serveru")
        if (typeof input.workerId !== "string" || !this.eligible(workspaceId, input.workerId, false))
          throw new HubError(409, "Vyberte přiřazený samostatný worker s podporou workflows")
        w.mainWorkerId = input.workerId
        w.workflowDispatcherId = this.dispatcherId
        this.authority.bind(w, input.workerId, this.connection(input.workerId))
        break
      }
      case "plugin-install": {
        if (input.trust !== true || typeof input.source !== "string") throw new HubError(400, "Instalace vyžaduje výslovnou důvěru Git pluginu")
        const plugin = await inspectPlugin(input.source, typeof input.revision === "string" ? input.revision : undefined, join(this.hub.dataDir, "plugin-cache"))
        if (plugin.id === CORE_PLUGIN_ID) throw new HubError(409, "Plugin ID 'core' je vyhrazené pro vestavěné bloky")
        w = this.hub.manage(workspaceId, actorId)
        if (!["owner", "admin"].includes(this.authority.role(w, actorId))) throw new HubError(403, "Oprávnění bylo odebráno")
        plugin.installedBy = actorId
        plugin.installedAt = Date.now()
        this.authority.approvePlugin(workspaceId, plugin)
        w.plugins = [...(w.plugins ?? []).filter(p => p.id !== plugin.id), plugin]
        break
      }
      case "plugin-remove":
        w.plugins = (w.plugins ?? []).filter(p => p.id !== input.id)
        break
      case "workflow-save": {
        const definition = validateDefinition(input.definition, withCorePlugin(w.plugins))
        const previous = w.workflows?.find(d => d.id === definition.id)
        if (previous && definition.revision !== previous.revision) throw new HubError(409, "Workflow se změnil. Načtěte aktuální verzi.")
        definition.revision = (previous?.revision ?? 0) + 1
        this.authority.approveDefinition(workspaceId, definition)
        w.workflows = [...(w.workflows ?? []).filter(d => d.id !== definition.id), definition]
        break
      }
      case "workflow-delete":
        w.workflows = (w.workflows ?? []).filter(d => d.id !== input.id)
        break
      case "workflow-cancel": {
        const run = this.disk.value.runs.find(r => r.id === input.id && r.workspaceId === workspaceId)
        if (!run) throw new HubError(404, "Běh neexistuje")
        if (!terminalWorkflowStatuses.includes(run.status)) { run.status = "cancelled"; run.updatedAt = Date.now(); this.disk.save() }
        return run
      }
      case "secret":
        if (typeof input.name !== "string" || typeof input.value !== "string") throw new HubError(400, "Chybí název a hodnota secretu")
        this.secrets.set(workspaceId, input.name, input.value)
        return { ok: true }
      default: throw new HubError(400, "Neznámá workflow akce")
    }
    this.hub.disk.save()
    return this.state(workspaceId, actorId)
  }
  accept(workspaceId: string, definitionId: string, triggerId: string, eventId: string, input: unknown, actorId: string, webhook?: WorkflowJob["webhook"]) {
    const w = this.hub.workspace(workspaceId)
    if (w.workflowDispatcherId !== this.dispatcherId) throw new HubError(409, "Workflow přijímá pouze server, na kterém byl vybrán main worker")
    const definition = w.workflows?.find(d => d.id === definitionId && d.enabled)
    const trigger = definition?.triggers.find(t => t.id === triggerId && t.enabled)
    if (!definition || !trigger) throw new HubError(404, "Workflow nebo trigger není zapnutý")
    if (!eventId || eventId.length > 200) throw new HubError(400, "Vyžadováno jednoznačné ID události do 200 znaků")
    this.hub.role(workspaceId, actorId)
    this.authority.role(w, actorId)
    const old = this.disk.value.runs.find(r => r.workspaceId === workspaceId && r.definition.id === definitionId && r.triggerId === triggerId && r.eventId === eventId)
    if (old) return old
    this.hub.role(workspaceId, actorId)
    this.authority.role(w, actorId)
    this.authority.validate(w, definition)
    const workerId = w.mainWorkerId
    if (!workerId || !this.eligible(workspaceId, workerId) || !this.authority.trustedConnection(workspaceId, workerId, this.connection(workerId))) throw new HubError(409, "Workspace nemá oprávněný main worker")
    validateDefinition(definition, withCorePlugin(w.plugins))
    const run: WorkflowRun = { id: randomUUID(), workspaceId, workerId, actorId, eventId, triggerId,
      definition: structuredClone(definition), plugins: structuredClone(withCorePlugin(w.plugins)), input: structuredClone(input),
      createdAt: Date.now(), updatedAt: Date.now(), status: "queued", ...(webhook ? { webhook } : {}) }
    this.disk.value.runs.push(run)
    this.disk.save()
    return run
  }
  command(workerId: string, poll: typeof WorkerPoll.Type): WorkflowCommand {
    const command: WorkflowCommand = { jobs: [], cancel: [] }
    let free = Math.max(0, poll.capacity - poll.active.length - (poll.workflowActive?.length ?? 0))
    for (const run of this.disk.value.runs.filter(r => r.workerId === workerId)) {
      const w = this.hub.disk.value.workspaces.find(workspace => workspace.id === run.workspaceId)
      let authorized = !!w?.members[run.actorId] && !!this.eligible(run.workspaceId, workerId) && this.authority.trustedConnection(run.workspaceId, workerId, this.connection(workerId))
      try { if (w) this.authority.role(w, run.actorId) } catch { authorized = false }
      if (!authorized && !terminalWorkflowStatuses.includes(run.status)) {
        run.status = "cancelled"; run.error = "Oprávnění workspace nebo workeru bylo odebráno"; run.updatedAt = Date.now()
      }
      if (run.status === "running" && !(poll.workflowReceived ?? poll.workflowActive)?.includes(run.id)) {
        run.status = "interrupted"; run.error = "Worker nemá trvalý záznam přijetí běhu. Efekty mohou být provedené; automatické opakování je vypnuté."; run.updatedAt = Date.now()
      }
      if (run.status === "cancelled") command.cancel.push(run.id)
      if (run.status !== "queued" || !authorized || free <= 0 || poll.workflowCapability !== 1 || poll.workflowActive?.includes(run.id)) continue
      run.status = "running"; run.updatedAt = Date.now(); free--
      const { status: _status, output: _output, error: _error, updatedAt: _updatedAt, ...job } = run
      command.jobs.push(structuredClone(job))
    }
    this.disk.save()
    return command
  }
  ingest(workerId: string, results: WorkflowResult[]) {
    for (const result of results) {
      const run = this.disk.value.runs.find(r => r.id === result.id && r.workerId === workerId)
      if (!run || terminalWorkflowStatuses.includes(run.status)) continue
      if (!["queued", "running", "success", "failed", "cancelled", "interrupted", "suspended"].includes(result.status)) throw new Error("Neplatný stav workflow")
      run.status = result.status === "queued" && run.status === "running" ? "running" : result.status; run.output = result.output; run.error = result.error; run.updatedAt = result.updatedAt
    }
    this.disk.save()
  }
  revalidate(workerId: string, command: WorkflowCommand) {
    command.jobs = command.jobs.filter(job => {
      const run = this.disk.value.runs.find(r => r.id === job.id && r.workerId === workerId)
      const workspace = this.hub.disk.value.workspaces.find(w => w.id === job.workspaceId)
      let authorized = !!workspace && !!this.eligible(job.workspaceId, workerId) && this.authority.trustedConnection(job.workspaceId, workerId, this.connection(workerId))
      try { if (workspace) this.authority.role(workspace, job.actorId) } catch { authorized = false }
      if (!run || run.status === "cancelled" || !authorized) {
        if (run) { run.status = "cancelled"; run.updatedAt = Date.now(); this.disk.save() }
        if (!command.cancel.includes(job.id)) command.cancel.push(job.id)
        return false
      }
      return true
    })
  }
  rejected(workerId: string, command: WorkflowCommand) {
    for (const offered of command.jobs) {
      const run = this.disk.value.runs.find(r => r.id === offered.id && r.workerId === workerId)
      if (run && !terminalWorkflowStatuses.includes(run.status)) {
        run.status = "interrupted"; run.error = "Worker odmítl příkaz. Běh se automaticky neopakuje."; run.updatedAt = Date.now()
      }
    }
    this.disk.save()
  }
  webhook(workspaceId: string, definitionId: string, triggerId: string, raw: string, headers: Record<string, string>) {
    const w = this.hub.workspace(workspaceId)
    if (w.kind !== "server") throw new HubError(409, "Webhook vyžaduje běžící serverový workspace")
    const definition = w.workflows?.find(d => d.id === definitionId)
    const trigger = definition?.triggers.find(t => t.id === triggerId && t.kind === "webhook" && t.enabled)
    if (!trigger) throw new HubError(404, "Webhook neexistuje")
    this.authenticateWebhook(workspaceId, trigger, raw, headers)
    const actor = w.members["owner"] === "owner" ? "owner" : Object.keys(w.members).find(id => w.members[id] === "owner")
    if (!actor) throw new HubError(403, "Workspace nemá vlastníka")
    const body: unknown = JSON.parse(raw)
    return this.accept(workspaceId, definitionId, triggerId, headers["x-event-id"] ?? headers["x-github-delivery"] ?? "", body, actor,
      trigger.handler ? { handler: trigger.handler, body, rawBody: raw, headers: Object.fromEntries(Object.entries(headers).filter(([key]) => !["authorization", "cookie", "x-webhook-secret", "x-hub-signature-256"].includes(key))) } : undefined)
  }
  private authenticateWebhook(workspaceId: string, trigger: WorkflowTrigger, raw: string, headers: Record<string, string>) {
    if (trigger.auth === "none") return
    const secret = trigger.secretRef && this.secrets.get(workspaceId, trigger.secretRef)
    if (!secret) throw new HubError(503, "Webhook secret není na tomto serveru nastaven")
    const expected = trigger.auth === "hmac-sha256" ? `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}` : `Bearer ${secret}`
    const received = trigger.auth === "hmac-sha256" ? headers["x-hub-signature-256"] ?? "" : headers.authorization ?? ""
    const a = Buffer.from(expected), b = Buffer.from(received)
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HubError(401, "Neplatná autentizace webhooku")
  }
  tick(now = new Date()) {
    // Schedules are installation services; no browser is needed, server must stay running.
    for (const w of this.hub.disk.value.workspaces) {
      if (w.kind !== "server" || w.workflowDispatcherId !== this.dispatcherId) continue
      for (const raw of w.workflows ?? []) {
        try {
          const definition = workflowDefinitionSchema.parse(raw)
          this.authority.validate(w, definition)
          for (const trigger of definition.triggers) {
            if (!definition.enabled || !trigger.enabled || trigger.kind !== "cron") continue
            const key = `${w.id}:${definition.id}:${definition.revision}:${trigger.id}`
            const previous = this.disk.value.scheduleCursors[key]
            const cursor = previous ? new Date(previous) : now
            if (!previous) { this.disk.value.scheduleCursors[key] = now.toISOString(); continue }
            const due = nextCron(trigger, cursor)
            if (due > now) continue
            const actor = Object.keys(w.members).find(id => w.members[id] === "owner")
            if (!actor) continue
            try {
              this.accept(w.id, definition.id, trigger.id, due.toISOString(), trigger.input ?? {}, actor)
              // Catch up at most one durable occurrence per trigger and tick.
              this.disk.value.scheduleCursors[key] = due.toISOString()
            } catch (error) { console.error(`Workflow schedule ${key}: ${String(error)}`) }
          }
        } catch { /* Invalid or unapproved synchronized data cannot execute or stop the server. */ }
      }
    }
    this.disk.save()
  }
}
