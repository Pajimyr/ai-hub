import { storageRequest } from "../evolu/client.ts"
import { flushDatabase } from "../database.ts"
import { homedir } from "node:os"
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import { Context, Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { ProviderSettings } from "../../shared/provider-settings.ts"
import { HarnessId } from "../../shared/schema.ts"
import { CreateWorkspace, PipelineInput, ResourceConfig } from "../../shared/workspaces.ts"
import { Chat } from "../chat.ts"
import { COOKIE } from "../guard.ts"
import { Hub, HubError, newAccount, validateResources } from "./hub.ts"
import { Pipelines, validatePipeline } from "./pipelines.ts"
import { catalog, publicRepo } from "./resources.ts"
import { workerEndpoint } from "./remote-workers.ts"

export class Actor extends Context.Service<Actor, { workspaceId: string; accountId: string }>()(
  "ai-hub/Actor"
) {}
export class PipelineService extends Context.Service<PipelineService, Pipelines>()("ai-hub/Pipelines") {}
const Action = Schema.Struct({
  op: Schema.String,
  inviteCode: Schema.optionalKey(Schema.String),
  endpoint: Schema.optionalKey(Schema.String),
  token: Schema.optionalKey(Schema.String),
  providerId: Schema.optionalKey(HarnessId),
  providerConfig: Schema.optionalKey(ProviderSettings),
  enabled: Schema.optionalKey(Schema.Boolean),
  providers: Schema.optionalKey(Schema.Array(HarnessId)),
  roots: Schema.optionalKey(Schema.Array(Schema.String)),
  capacity: Schema.optionalKey(Schema.Number),
  id: Schema.optionalKey(Schema.String),
  accountId: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  role: Schema.optionalKey(Schema.Literals(["admin", "member", "remove"])),
  workerId: Schema.optionalKey(Schema.String),
  source: Schema.optionalKey(Schema.String),
  revision: Schema.optionalKey(Schema.String),
  skillName: Schema.optionalKey(Schema.String),
  fromWorkspaceId: Schema.optionalKey(Schema.String),
  acknowledgeDuplicate: Schema.optionalKey(Schema.Boolean),
  resources: Schema.optionalKey(ResourceConfig),
  pipeline: Schema.optionalKey(PipelineInput)
})
const attempt = (f: () => Promise<unknown>) =>
  Effect.tryPromise({ try: f, catch: (error) => error }).pipe(
    Effect.flatMap((data) => HttpServerResponse.json(data ?? { ok: true })),
    Effect.catch((error) =>
      HttpServerResponse.json(
        { error: error instanceof Error ? error.message : String(error) },
        { status: error instanceof HubError ? error.status : 400 }
      )
    )
  )
export const workspaceRoutes = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/api/workspaces/workers/:id/metrics",
    Effect.gen(function* () {
      const hub = yield* Hub,
        actor = yield* Actor,
        params = yield* HttpRouter.params
      return yield* attempt(async () => ({ metrics: hub.workerMetrics(actor.accountId, params.id ?? "") ?? null }))
    })
  ),
  HttpRouter.add(
    "GET",
    "/api/workspaces/runs/:id",
    Effect.gen(function* () {
      const hub = yield* Hub,
        actor = yield* Actor,
        params = yield* HttpRouter.params
      return yield* attempt(async () => {
        const run = hub.broker.disk.value.jobs.find((j) => j.id === params.id)
        if (!run) throw new HubError(404, "Běh neexistuje")
        hub.role(run.workspaceId, actor.accountId)
        return { id: run.id, status: run.status, events: run.events }
      })
    })
  ),
  HttpRouter.add(
    "GET",
    "/api/workspaces",
    Effect.gen(function* () {
      const hub = yield* Hub,
        actor = yield* Actor,
        pipelines = yield* PipelineService
      return yield* attempt(async () => ({
        ...hub.view(actor.accountId),
        canManageLocalWorkers: actor.accountId === hub.disk.value.accounts[0]?.id,
        localProviders: hub.providers.infos,
        localRoots: [...new Set([homedir(), hub.dataDir, process.env.AI_HUB_WORK_ROOT].filter((p): p is string => !!p))],
        pipelines: pipelines.disk.value.runs
          .filter((r) =>
            hub.disk.value.workspaces.some((w) => w.id === r.workspaceId && !!w.members[actor.accountId])
          )
          .map((r) => ({ ...r, pipeline: { ...r.pipeline, secret: "" } }))
      }))
    })
  ),
  HttpRouter.add(
    "POST",
    "/api/workspaces",
    Effect.gen(function* () {
      const hub = yield* Hub,
        actor = yield* Actor,
        input = yield* HttpServerRequest.schemaBodyJson(CreateWorkspace)
      return yield* attempt(async () => hub.create(actor.accountId, input.name, input.kind))
    })
  ),
  HttpRouter.add(
    "POST",
    "/api/workspaces/action",
    Effect.gen(function* () {
      const hub = yield* Hub,
        actor = yield* Actor,
        pipelines = yield* PipelineService,
        input = yield* HttpServerRequest.schemaBodyJson(Action)
      const id = input.id ?? actor.workspaceId,
        who = actor.accountId
      return yield* attempt(async () => {
        switch (input.op) {
          case "create-invitation": {
            const workspace = hub.manage(id, who)
            if (workspace.kind !== "server") throw new HubError(409, "Osobní workspace nelze sdílet.")
            return { code: storageRequest({ action: "exportInvitation", directory: hub.dataDir, workspaceId: id, name: workspace.name }) }
          }
          case "import-invitation": {
            const account = hub.disk.value.accounts.find(candidate => candidate.id === who)!
            const result = storageRequest({ action: "importInvitation", directory: hub.dataDir, code: input.inviteCode, accountId: who, name: account.name })
            hub.disk.refresh()
            return result
          }
          case "account": {
            // Provision a specific account; return its login token once to the owner.
            hub.manage(id, who, true)
            const account = newAccount(input.name ?? "")
            hub.disk.value.accounts.push(account)
            hub.disk.save()
            return account
          }
          case "invite":
            return hub.invite(id, who, input.accountId ?? "")
          case "accept":
            return hub.accept(id, who)
          case "member":
            return hub.member(id, who, input.accountId ?? "", input.role ?? "remove")
          case "transfer":
            return hub.transfer(id, who, input.accountId ?? "")
          case "rename":
            hub.manage(id, who).name = (input.name ?? "").trim() || hub.workspace(id).name
            hub.disk.save()
            return
          case "delete": {
            hub.manage(id, who, true)
            if (hub.disk.value.workspaces.length === 1)
              throw new HubError(409, "Poslední workspace nelze smazat")
            for (const job of hub.broker.disk.value.jobs)
              if (job.workspaceId === id) hub.broker.cancel(job.id)
            for (const worker of hub.broker.disk.value.workers) {
              hub.broker.revoke(worker.id, id)
              hub.localWorkers.detach(id, worker.id)
              worker.workspaces = worker.workspaces.filter(workspaceId => workspaceId !== id)
              worker.configuredWorkspaces = worker.configuredWorkspaces?.filter(workspaceId => workspaceId !== id)
            }
            hub.broker.disk.save()
            await hub.browsers.closeWorkspace(id)
            await hub.runtimes.get(id)?.dispose()
            hub.runtimes.delete(id)
            hub.disk.value.workspaces = hub.disk.value.workspaces.filter((w) => w.id !== id)
            hub.disk.save()
            return
          }
          case "resources": {
            const w = hub.manage(id, who)
            if (!input.resources) throw new HubError(400, "Chybí konfigurace")
            validateResources(input.resources)
            for (const source of input.resources.sources) publicRepo(source)
            w.resources = input.resources
            hub.disk.save()
            return
          }
          case "catalog": {
            const w = hub.manage(id, who),
              source = input.source ?? ""
            if (!w.resources.sources.includes(source))
              throw new HubError(400, "Repozitář není zdrojem tohoto workspace")
            return catalog(source)
          }
          case "install": {
            const w = hub.manage(id, who),
              source = input.source ?? ""
            if (!w.resources.sources.includes(source))
              throw new HubError(400, "Repozitář není zdrojem tohoto workspace")
            const skill = (await catalog(source, input.revision)).find((s) => s.name === input.skillName)
            if (!skill) throw new HubError(404, "Skill neexistuje")
            w.resources = {
              ...w.resources,
              skills: [...w.resources.skills.filter((s) => s.name !== skill.name), skill]
            }
            hub.disk.save()
            return
          }
          case "copy-skill": {
            const w = hub.manage(id, who),
              from = hub.workspace(input.fromWorkspaceId ?? "")
            hub.role(from.id, who)
            const skill = from.resources.skills.find((s) => s.name === input.skillName)
            if (!skill) throw new HubError(404, "Skill neexistuje")
            w.resources = {
              ...w.resources,
              skills: [...w.resources.skills.filter((s) => s.name !== skill.name), structuredClone(skill)]
            }
            hub.disk.save()
            return
          }
          case "configure-worker-provider":
          case "check-worker-provider": {
            if (!input.providerId || !input.providerConfig) throw new HubError(400, "Chybí konfigurace providera")
            const result = await hub.configureWorkerProvider(id, who, input.workerId ?? "", input.providerId, input.providerConfig, input.op === "check-worker-provider")
            await hub.runtime(id).runPromise((await hub.chat(id)).refreshHarnesses)
            return result
          }
          case "local-worker": {
            const worker = hub.configureLocalWorker(id, who, { enabled: input.enabled ?? true, providers: input.providers ?? [], roots: [...(input.roots ?? [])], capacity: input.capacity ?? 1 }, input.workerId)
            await hub.runtime(id).runPromise((await hub.chat(id)).refreshHarnesses)
            return worker
          }
          case "worker-providers": {
            hub.role(id, who)
            const worker = hub.broker.disk.value.workers.find(w => w.id === input.workerId && w.ownerId === who && !w.local)
            if (!worker) throw new HubError(403, "Providery spravuje provozovatel workeru")
            if (input.endpoint) worker.endpoint = workerEndpoint(input.endpoint)
            worker.providerIds = input.providers ?? []
            worker.providers = worker.providers.filter(p => worker.providerIds!.includes(p.id))
            hub.broker.disk.save()
            await hub.runtime(id).runPromise((await hub.chat(id)).refreshHarnesses)
            return
          }
          case "worker": {
            hub.role(id, who)
            if (!input.endpoint || !input.token?.trim()) throw new HubError(400, "Zadejte adresu a token workeru")
            const endpoint = workerEndpoint(input.endpoint)
            const worker = hub.broker.register(who, input.name ?? "Worker")
            worker.endpoint = endpoint
            worker.token = input.token
            hub.broker.disk.save()
            hub.remoteWorkers.tick()
            return hub.broker.view().find(item => item.id === worker.id)
          }
          case "delete-worker":
            return hub.deleteWorker(id, who, input.workerId ?? "")
          case "assign-worker":
            return hub.assignWorker(id, who, input.workerId ?? "", input.enabled !== false)
          case "approve-worker": {
            hub.manage(id, who, true)
            const worker = hub.broker.disk.value.workers.find((w) => w.id === input.workerId)
            if (!worker || !worker.workspaces.includes(id))
              throw new HubError(409, "Provozovatel workeru tento workspace nezpřístupnil")
            if (!worker.approved.includes(id)) worker.approved.push(id)
            hub.broker.disk.save()
            await hub.runtime(id).runPromise((await hub.chat(id)).refreshHarnesses)
            return
          }
          case "revoke-worker": {
            const worker = hub.broker.disk.value.workers.find((w) => w.id === input.workerId)
            if (worker?.ownerId !== who) hub.manage(id, who, true)
            hub.broker.revoke(input.workerId ?? "", id)
            await hub.runtime(id).runPromise((await hub.chat(id)).refreshHarnesses)
            return
          }
          case "abandon": {
            const job = hub.broker.disk.value.jobs.find((j) => j.id === input.id)
            if (!job) throw new HubError(404, "Běh neexistuje")
            const role = hub.role(job.workspaceId, who)
            if (job.actorId !== who && role === "member")
              throw new HubError(403, "Cizí běh smí opustit správce nebo vlastník")
            if (!input.acknowledgeDuplicate)
              throw new HubError(409, "Původní agent může stále pracovat. Potvrďte riziko dvojího provedení.")
            job.status = "abandoned"
            hub.broker.disk.save()
            return
          }
          case "pipeline": {
            const w = hub.manage(id, who)
            if (w.kind !== "server" || !input.pipeline)
              throw new HubError(400, "Pipeline vyžaduje serverový workspace a definici")
            const pipeline = { ...input.pipeline, id: input.name || randomUUID() }
            validatePipeline(pipeline, hub, id)
            w.pipelines = [...w.pipelines.filter((p) => p.id !== pipeline.id), pipeline]
            hub.disk.save()
            return pipeline
          }
          case "delete-pipeline": {
            const w = hub.manage(id, who)
            w.pipelines = w.pipelines.filter((p) => p.id !== input.name)
            hub.disk.save()
            return
          }
          case "approve":
          case "cancel":
          case "retry":
          case "complete":
            return pipelines.action(input.id ?? "", input.op, who, input.acknowledgeDuplicate === true)
          case "replay": {
            const run = pipelines.disk.value.runs.find((r) => r.id === input.id)
            if (!run) throw new HubError(404, "Spuštění neexistuje")
            hub.manage(run.workspaceId, who)
            return pipelines.accept(run.workspaceId, run.pipeline.id, randomUUID(), run.event)
          }
          default:
            throw new HubError(400, "Neznámá akce")
        }
      })
    })
  ),
  HttpRouter.add(
    "POST",
    "/api/webhooks/:workspaceId/:pipelineId",
    Effect.gen(function* () {
      const hub = yield* Hub,
        pipelines = yield* PipelineService,
        request = yield* HttpServerRequest.HttpServerRequest,
        params = yield* HttpRouter.params
      const raw = yield* request.text
      return yield* attempt(async () => {
        const pipeline = hub
          .workspace(params.workspaceId ?? "")
          .pipelines.find((p) => p.id === params.pipelineId)
        if (!pipeline) throw new HubError(404, "Pipeline neexistuje")
        if (pipeline.secret) {
          const signature = request.headers["x-hub-signature-256"]
          const actual = signature
            ? `sha256=${createHmac("sha256", pipeline.secret).update(raw).digest("hex")}`
            : pipeline.secret
          const supplied = signature ?? request.headers["x-webhook-secret"] ?? ""
          const a = Buffer.from(actual),
            b = Buffer.from(supplied)
          if (a.length !== b.length || !timingSafeEqual(a, b))
            throw new HubError(401, "Neplatný podpis webhooku")
        }
        const result = pipelines.accept(
          params.workspaceId ?? "",
          params.pipelineId ?? "",
          request.headers["x-github-delivery"] ?? request.headers["x-event-id"] ?? "",
          JSON.parse(raw)
        )
        return "id" in result ? { id: result.id, status: result.status } : result
      })
    })
  )
)

export const workspaceGuard = <E, R>(app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest,
      hub = yield* Hub
    const url = new URL(request.url, "http://localhost"),
      path = url.pathname
    const origin = process.env.AI_HUB_PUBLIC_ORIGIN
    const host = request.headers.host ?? ""
    const allowed =
      ["127.0.0.1", "localhost", "[::1]"].includes(host.replace(/:\d+$/, "")) ||
      (!!origin && host === new URL(origin).host)
    if (!allowed || (request.headers.origin && request.headers.origin !== (origin ?? `http://${host}`)))
      return HttpServerResponse.text("Nepovolený Host nebo Origin", { status: 403 })
    if (!path.startsWith("/api/"))
      return yield* app.pipe(
        Effect.provideService(Actor, { workspaceId: "local", accountId: "" }),
        Effect.provideServiceEffect(
          Chat,
          Effect.promise(() => hub.chat(hub.disk.value.workspaces[0]!.id))
        )
      )
    if (path.startsWith("/api/webhooks/"))
      return yield* app.pipe(
        Effect.provideService(Actor, { workspaceId: "local", accountId: "" }),
        Effect.provideServiceEffect(
          Chat,
          Effect.promise(() => hub.chat(hub.disk.value.workspaces[0]!.id))
        )
      )
    const cookie =
      request.headers.cookie
        ?.split(/;\s*/)
        .find((c) => c.startsWith(`${COOKIE}=`))
        ?.slice(COOKIE.length + 1) ?? ""
    const token = path === "/api/login" ? (url.searchParams.get("token") ?? "") : cookie
    const account = hub.account(token)
    if (!account) return HttpServerResponse.text("Chybí přístupový token", { status: 401 })
    if (path === "/api/login")
      return HttpServerResponse.empty({
        status: 303,
        headers: {
          location: "/",
          "set-cookie": `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${origin?.startsWith("https:") ? "; Secure" : ""}`
        }
      })
    if (
      !["GET", "HEAD"].includes(request.method) &&
      !request.headers["content-type"]?.startsWith("application/json")
    )
      return HttpServerResponse.text("Vyžadován Content-Type: application/json", { status: 403 })
    const selected =
      url.searchParams.get("workspace") ??
      request.headers["x-workspace-id"] ??
      hub.disk.value.workspaces.find((w) => w.members[account.id])?.id ??
      ""
    const workspaceId = path.startsWith("/api/workspaces")
      ? (hub.disk.value.workspaces.find((w) => w.id === selected && !!w.members[account.id])?.id ??
        hub.disk.value.workspaces.find((w) => w.members[account.id])?.id ??
        hub.disk.value.workspaces[0]!.id)
      : selected
    return yield* attempt(async () => {
      if (!path.startsWith("/api/workspaces"))
        await hub.authorize(workspaceId, account.id, request.method, path)
      return null
    }).pipe(
      Effect.flatMap((validation) =>
        validation.status >= 400
          ? Effect.succeed(validation)
          : app.pipe(
              Effect.provideService(Actor, { workspaceId, accountId: account.id }),
              Effect.provideServiceEffect(
                Chat,
                Effect.tryPromise({
                  try: () => hub.chat(workspaceId || "local"),
                  catch: (error) => error
                }).pipe(Effect.orDie)
              )
            )
      )
    )
  })

/** Route middleware runs before the HTTP server sends the response. */
export const databaseMiddleware = HttpRouter.middleware(Effect.gen(function*() {
  const hub = yield* Hub
  return (app) => app.pipe(Effect.tap(() => Effect.promise(() => flushDatabase(hub.dataDir))))
}), { global: true })
