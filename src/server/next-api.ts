import { createReadStream } from "node:fs"
import { stat } from "node:fs/promises"
import { Readable } from "node:stream"
import { NodeServices } from "@effect/platform-node"
import { Effect, Layer, ManagedRuntime, Schema, Stream } from "effect"
import { Chat, ChatError, ChatLive } from "./chat.ts"
import { COOKIE, reject, sameToken } from "./guard.ts"
import { HarnessRuntimeLive } from "./harness/index.ts"
import { StoreLive } from "./store.ts"

export const createNextApi = (dataDir: string, token: string, harnessRuntime = HarnessRuntimeLive) => {
  const runtime = ManagedRuntime.make(ChatLive.pipe(Layer.provide(Layer.mergeAll(StoreLive(dataDir), harnessRuntime)), Layer.provide(NodeServices.layer)))
  return {
    ready: () => runtime.runPromise(Chat),
    dispose: () => runtime.dispose(),
    async handle(request: Request, action: (chat: Chat["Service"], request: Request) => Effect.Effect<unknown, unknown>) {
      const rejection = reject({ method: request.method, url: request.url, headers: Object.fromEntries(request.headers) }, token)
      if (rejection) return new Response(rejection.reason, { status: rejection.status })
      return runtime.runPromise(Effect.gen(function*() {
        const result = yield* action(yield* Chat, request)
        return result instanceof Response ? result : Response.json(result ?? { ok: true })
      }).pipe(Effect.catch((error) => Effect.succeed(Response.json(
        { error: error instanceof ChatError ? error.message : "Neplatný požadavek" },
        { status: error instanceof ChatError ? error.status : 400 }
      )))), { signal: request.signal })
    },
    login(request: Request) {
      const given = new URL(request.url).searchParams.get("token") ?? ""
      return sameToken(given, token)
        ? new Response(null, { status: 303, headers: { location: "/", "set-cookie": `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000` } })
        : new Response("Neplatný token", { status: 401 })
    }
  }
}

export const jsonBody = <A>(request: Request, schema: Schema.Codec<A, unknown>) =>
  Effect.tryPromise(() => request.json()).pipe(Effect.flatMap(Schema.decodeUnknownEffect(schema)))

export const eventStream = (chat: Chat["Service"]) => {
  const encoder = new TextEncoder()
  return new Response(Stream.toReadableStream(Stream.merge(
    chat.events.pipe(Stream.map((event) => `data: ${JSON.stringify(event)}\n\n`)),
    Stream.tick("15 seconds").pipe(Stream.map(() => ": ping\n\n"))
  ).pipe(Stream.map((chunk) => encoder.encode(chunk)))), {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }
  })
}

export const fileResponse = (path: string, headers: Record<string, string>, missing: string) =>
  Effect.tryPromise(async () => {
    const info = await stat(path)
    if (!info.isFile()) throw new Error("Not a file")
    return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>, {
      headers: { ...headers, "content-length": String(info.size), "x-content-type-options": "nosniff" }
    })
  }).pipe(Effect.catch(() => Effect.succeed(new Response(missing, { status: 404 }))))
