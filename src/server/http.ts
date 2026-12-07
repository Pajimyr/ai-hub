import { HarnessAction, HarnessSection } from "../shared/harness.ts"
import { Effect, Layer, Schema, Stream } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import {
  CreateProjectBody,
  CreateThreadBody,
  DecisionBody,
  HarnessId,
  SendMessageBody,
  Settings,
  UpdateProjectBody,
  UpdateThreadBody,
  UploadBody
} from "../shared/schema.ts"
import { modeRank } from "../shared/workspaces.ts"
import { Actor } from "./workspaces/http.ts"
import { Hub, capSettings } from "./workspaces/hub.ts"
import { Chat, ChatError } from "./chat.ts"
import { LocalFirst } from "./local-first.ts"

const body = HttpServerRequest.schemaBodyJson

const threadId = Effect.map(HttpRouter.params, (params) => params.id ?? "")

const respond = <A, E, R>(effect: Effect.Effect<A, E | ChatError, R>) =>
  effect.pipe(
    Effect.flatMap((value) => HttpServerResponse.json(value ?? { ok: true })),
    Effect.catch((error) => {
      const known = error instanceof ChatError ? error : undefined
      return HttpServerResponse.json(
        { error: known?.message ?? "Neplatný požadavek" },
        { status: known?.status ?? 400 }
      )
    })
  )

const encoder = new TextEncoder()

const events = Effect.gen(function*() {
  const chat = yield* Chat
  const hub = yield* Hub, actor = yield* Actor
  const messages = chat.events.pipe(Stream.filter(() => hub.disk.value.workspaces.some((w) => w.id === actor.workspaceId && !!w.members[actor.accountId])), Stream.map((event) => `data: ${JSON.stringify(event)}\n\n`))
  const keepAlive = Stream.tick("15 seconds").pipe(Stream.map(() => ": ping\n\n"))
  return HttpServerResponse.stream(
    Stream.merge(messages, keepAlive).pipe(Stream.map((chunk) => encoder.encode(chunk))),
    { contentType: "text/event-stream", headers: { "cache-control": "no-cache" } }
  )
})

/** Only raster images render inline; everything else downloads, so nothing uploaded can run as a page. */
const download = Effect.gen(function*() {
  const chat = yield* Chat
  const params = yield* HttpRouter.params
  const file = yield* chat.attachment(params.id ?? "", params.attachmentId ?? "")
  const inline = file.mime.startsWith("image/")
  return yield* HttpServerResponse.file(file.path, {
    contentType: inline ? file.mime : "application/octet-stream",
    headers: {
      "x-content-type-options": "nosniff",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`
    }
  })
}).pipe(Effect.catch(() => Effect.succeed(HttpServerResponse.text("Nenalezeno", { status: 404 }))))

const listCommands = respond(Effect.gen(function*() {
  const chat = yield* Chat
  const request = yield* HttpServerRequest.HttpServerRequest
  const query = new URL(request.url, "http://localhost").searchParams
  const provider = yield* Schema.decodeUnknownEffect(HarnessId)(query.get("provider"))
  return yield* chat.commands(provider, query.get("cwd") ?? "")
}))

const queryParams = Effect.map(
  HttpServerRequest.HttpServerRequest,
  (request) => new URL(request.url, "http://localhost").searchParams
)

const folders = respond(Effect.gen(function*() {
  const chat = yield* Chat
  const query = yield* queryParams
  return yield* chat.folders(query.get("path") ?? "", query.get("hidden") === "1")
}))

const listIssues = respond(Effect.gen(function*() {
  const chat = yield* Chat
  return yield* chat.issues((yield* queryParams).get("cwd") ?? "")
}))

/** PDF rendition of an office document, for the preview. */
const preview = Effect.gen(function*() {
  const chat = yield* Chat
  const params = yield* HttpRouter.params
  const path = yield* chat.preview(params.id ?? "", params.attachmentId ?? "")
  return yield* HttpServerResponse.file(path, {
    contentType: "application/pdf",
    headers: { "x-content-type-options": "nosniff" }
  })
}).pipe(Effect.catch(() => Effect.succeed(HttpServerResponse.text("Náhled není k dispozici", { status: 404 }))))

export const apiRoutes = () => Layer.mergeAll(
  HttpRouter.add("GET", "/api/local-first", Effect.gen(function*() {
    const chat = yield* Chat, hub = yield* Hub, actor = yield* Actor, projection = yield* LocalFirst
    return yield* respond(projection.read(hub, chat, actor)).pipe(
      Effect.map(response => HttpServerResponse.setHeader(response, "cache-control", "no-store"))
    )
  })),
  HttpRouter.add("GET", "/api/threads/:id/harness", respond(Effect.gen(function*() {
    const chat = yield* Chat, query = yield* queryParams
    const section = yield* Schema.decodeUnknownEffect(HarnessSection)(query.get("section") ?? "summary")
    return yield* chat.harnessView(yield* threadId, section, query.get("sessionId") ?? undefined)
  }))),
  HttpRouter.add("POST", "/api/threads/:id/harness", respond(Effect.gen(function*() {
    const chat = yield* Chat, hub = yield* Hub, actor = yield* Actor, id = yield* threadId
    const action = yield* body(HarnessAction)
    const snapshot = yield* chat.events.pipe(Stream.take(1), Stream.runCollect)
    const event = snapshot[0]
    const thread = event?.type === "snapshot" ? event.threads.find((t) => t.id === id) : undefined
    if (thread) yield* Effect.try({ try: () => hub.assertMode(actor.workspaceId, thread.mode), catch: () => new ChatError({ status: 403, message: "Režim překračuje pravidla workspace" }) })
    hub.noteActor(actor.workspaceId, id, actor.accountId)
    return yield* chat.harnessAction(id, action)
  }))),
  HttpRouter.add("GET", "/api/ping", HttpServerResponse.text("ok")),
  HttpRouter.add("GET", "/api/commands", listCommands),
  HttpRouter.add("GET", "/api/folders", folders),
  HttpRouter.add("GET", "/api/issues", listIssues),
  HttpRouter.add("GET", "/api/threads/:id/attachments/:attachmentId/preview", preview),
  HttpRouter.add(
    "POST",
    "/api/projects",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      return yield* chat.createProject((yield* body(CreateProjectBody)).path)
    }))
  ),
  HttpRouter.add(
    "PATCH",
    "/api/projects/:id",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      yield* chat.updateProject(yield* threadId, yield* body(UpdateProjectBody))
    }))
  ),
  HttpRouter.add(
    "DELETE",
    "/api/projects/:id",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      yield* chat.removeProject(yield* threadId)
    }))
  ),
  HttpRouter.add("GET", "/api/threads/:id/attachments/:attachmentId", download),
  HttpRouter.add(
    "POST",
    "/api/threads/:id/attachments",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      const { data, name } = yield* body(UploadBody)
      return yield* chat.upload(yield* threadId, name, data)
    }))
  ),
  HttpRouter.add(
    "POST",
    "/api/threads/:id/approvals/:approvalId",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      const params = yield* HttpRouter.params
      yield* chat.decide(params.id ?? "", params.approvalId ?? "", yield* body(DecisionBody))
    }))
  ),
  HttpRouter.add("GET", "/api/events", events),
  HttpRouter.add(
    "POST",
    "/api/threads",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      const { model, projectId, provider } = yield* body(CreateThreadBody)
      const thread = yield* chat.createThread(projectId || undefined, provider, model)
      const hub = yield* Hub, actor = yield* Actor
      const max = hub.workspace(actor.workspaceId).resources.maxMode
      if (modeRank[thread.mode] > modeRank[max]) {
        yield* chat.updateThread(thread.id, { mode: max })
        return { ...thread, mode: max }
      }
      return thread
    }))
  ),
  HttpRouter.add(
    "PATCH",
    "/api/threads/:id",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      const patch = yield* body(UpdateThreadBody), hub = yield* Hub, actor = yield* Actor
      if (patch.mode) yield* Effect.try({ try: () => hub.assertMode(actor.workspaceId, patch.mode!), catch: () => new ChatError({ status: 403, message: "Režim překračuje pravidla workspace" }) })
      yield* chat.updateThread(yield* threadId, patch)
    }))
  ),
  HttpRouter.add(
    "DELETE",
    "/api/threads/:id",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      yield* chat.deleteThread(yield* threadId)
    }))
  ),
  HttpRouter.add(
    "POST",
    "/api/threads/:id/messages",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      const { attachments, issues, text, workerId, requestId } = yield* body(SendMessageBody)
      const id = yield* threadId, hub = yield* Hub, actor = yield* Actor
      if (requestId !== undefined && !/^[a-zA-Z0-9_-]{1,128}$/.test(requestId)) return yield* new ChatError({ status: 400, message: "Neplatný identifikátor zprávy" })
      const snapshot = yield* chat.events.pipe(Stream.take(1), Stream.runCollect)
      const event = snapshot[0]
      const thread = event?.type === "snapshot" ? event.threads.find((t) => t.id === id) : undefined
      if (thread) yield* Effect.try({ try: () => hub.assertMode(actor.workspaceId, thread.mode), catch: () => new ChatError({ status: 403, message: "Režim překračuje pravidla workspace, změňte režim threadu" }) })
      yield* Effect.try({ try: () => hub.assertWorker(actor.workspaceId, workerId), catch: (error) => new ChatError({ status: error instanceof Error && "status" in error ? error.status as 403 | 409 : 409, message: error instanceof Error ? error.message : "Worker není přiřazený" }) })
      const prior = hub.broker.disk.value.jobs.findLast((j) => j.workspaceId === actor.workspaceId && j.threadId === id)
      const fresh = !!workerId && !!prior?.workerId && workerId !== prior.workerId
      if (fresh && !["done", "abandoned"].includes(prior!.status)) return yield* new ChatError({ status: 409, message: "Před přesunem na jiný worker nejprve opusťte původní běh" })
      yield* chat.send(id, text, attachments ?? [], issues ?? [], () => hub.noteActor(actor.workspaceId, id, actor.accountId, workerId), fresh, requestId ? `${actor.accountId}:${requestId}` : undefined)
    }))
  ),
  HttpRouter.add(
    "POST",
    "/api/threads/:id/interrupt",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      yield* chat.interrupt(yield* threadId)
    }))
  ),
  HttpRouter.add(
    "PUT",
    "/api/settings",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      const hub = yield* Hub, actor = yield* Actor
      yield* chat.updateSettings(capSettings(yield* body(Settings), hub.workspace(actor.workspaceId).resources))
    }))
  )
)
