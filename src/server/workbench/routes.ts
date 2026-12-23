import { Effect, Stream } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { WorkbenchRequest } from "../../shared/workbench.ts"
import { Chat } from "../chat.ts"
import { Hub, HubError } from "../workspaces/hub.ts"
import { Actor } from "../workspaces/http.ts"

/** The editor beside a chat reads and writes files where the thread's agent works. */
export const workbenchRoutes = HttpRouter.add("POST", "/api/threads/:id/workbench", Effect.gen(function* () {
  const hub = yield* Hub, actor = yield* Actor, chat = yield* Chat, params = yield* HttpRouter.params
  const input = yield* HttpServerRequest.schemaBodyJson(WorkbenchRequest)
  const snapshot = yield* chat.events.pipe(Stream.take(1), Stream.runCollect)
  const thread = snapshot[0]?.type === "snapshot" ? snapshot[0].threads.find((item) => item.id === params.id) : undefined
  if (!thread) return yield* HttpServerResponse.json({ error: "Thread neexistuje" }, { status: 404 })
  return yield* Effect.tryPromise({
    try: () => hub.workbench(actor.workspaceId, actor.accountId, thread.id, thread.cwd, input),
    catch: (error) => error
  }).pipe(
    Effect.flatMap(({ status, body }) => HttpServerResponse.json(body, { status, headers: { "cache-control": "no-store" } })),
    Effect.catch((error) =>
      HttpServerResponse.json(
        { error: error instanceof Error ? error.message : String(error) },
        { status: error instanceof HubError ? error.status : 400 }
      )
    )
  )
}))
