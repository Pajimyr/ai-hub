import { Effect, Layer, Stream } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { BrowserAction } from "../../shared/browser.ts"
import { Chat } from "../chat.ts"
import { Hub } from "../workspaces/hub.ts"
import { Actor } from "../workspaces/http.ts"

const browser = (method: "GET" | "POST") => HttpRouter.add(method, "/api/threads/:id/browser", Effect.gen(function* () {
  const hub = yield* Hub, actor = yield* Actor, chat = yield* Chat, params = yield* HttpRouter.params
  const request = yield* HttpServerRequest.HttpServerRequest
  const action = method === "POST" ? yield* HttpServerRequest.schemaBodyJson(BrowserAction) : undefined
  const snapshot = yield* chat.events.pipe(Stream.take(1), Stream.runCollect)
  const thread = snapshot[0]?.type === "snapshot" ? snapshot[0].threads.find(item => item.id === params.id) : undefined
  if (!thread) return yield* HttpServerResponse.json({ error: "Thread neexistuje" }, { status: 404 })
  if (method === "GET" && new URL(request.url, "http://localhost").searchParams.get("stream") === "1") {
    if (!hub.browsers.state(actor.workspaceId, thread.id).open) return HttpServerResponse.text("Browser není otevřený", { status: 409 })
    return HttpServerResponse.stream(Stream.fromReadableStream({
      evaluate: () => hub.browsers.frames(actor.workspaceId, thread.id, () => hub.disk.value.workspaces.some(workspace => workspace.id === actor.workspaceId && !!workspace.members[actor.accountId])),
      onError: error => error
    }), { contentType: "text/event-stream", headers: { "cache-control": "no-store", "x-accel-buffering": "no" } })
  }
  return yield* Effect.tryPromise({ try: async () => {
    if (action) return { state: await hub.browsers.action(actor.workspaceId, thread.id, action) }
    const state = hub.browsers.state(actor.workspaceId, thread.id)
    const frame = new URL(request.url, "http://localhost").searchParams.get("frame") === "1"
    const image = frame && state.open && !state.loading && !state.error ? await hub.browsers.action(actor.workspaceId, thread.id, { action: "screenshot" }) : undefined
    return { state: hub.browsers.state(actor.workspaceId, thread.id), ...(image ? { image } : {}) }
  }, catch: error => error }).pipe(
    Effect.flatMap(value => HttpServerResponse.json(value, { headers: { "cache-control": "no-store" } })),
    Effect.catch(error => HttpServerResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 }))
  )
}))
export const browserRoutes = Layer.mergeAll(browser("GET"), browser("POST"))
