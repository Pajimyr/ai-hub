import { Context, Effect, Layer } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { Actor } from "../workspaces/http.ts"
import { HubError } from "../workspaces/hub.ts"
import type { Workflows } from "./service.ts"

export class WorkflowService extends Context.Service<WorkflowService, Workflows>()("ai-hub/Workflows") {}
const attempt = (f: () => unknown | Promise<unknown>) => Effect.tryPromise({ try: async () => f(), catch: error => error }).pipe(
  Effect.flatMap(data => HttpServerResponse.json(data)),
  Effect.catch(error => HttpServerResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: error instanceof HubError ? error.status : 400 }))
)
export const workflowRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/api/workspaces/workflows", Effect.gen(function* () {
    const service = yield* WorkflowService, actor = yield* Actor
    return yield* attempt(() => service.state(actor.workspaceId, actor.accountId))
  })),
  HttpRouter.add("POST", "/api/workspaces/workflows", Effect.gen(function* () {
    const service = yield* WorkflowService, actor = yield* Actor, request = yield* HttpServerRequest.HttpServerRequest
    const raw = yield* request.text
    return yield* attempt(() => {
      if (raw.length > 1_000_000) throw new HubError(413, "Workflow požadavek je příliš velký")
      const input: unknown = JSON.parse(raw)
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new HubError(400, "Vyžadován JSON objekt")
      return service.action(actor.workspaceId, actor.accountId, input as Record<string, unknown>)
    })
  })),
  HttpRouter.add("POST", "/api/webhooks/workflows/:workspaceId/:workflowId/:triggerId", Effect.gen(function* () {
    const service = yield* WorkflowService, request = yield* HttpServerRequest.HttpServerRequest, params = yield* HttpRouter.params
    const raw = yield* request.text
    return yield* attempt(() => {
      if (raw.length > 1_000_000) throw new HubError(413, "Webhook je příliš velký")
      const result = service.webhook(params.workspaceId ?? "", params.workflowId ?? "", params.triggerId ?? "", raw,
        Object.fromEntries(Object.entries(request.headers).filter((entry): entry is [string, string] => typeof entry[1] === "string")))
      return { id: result.id, status: result.status }
    })
  }))
)
