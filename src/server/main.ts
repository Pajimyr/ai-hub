import { initializeDatabase, flushDatabase, closeDatabase } from "./database.ts"
import { readToken } from "./token.ts"
import { existsSync } from "node:fs"
import { createServer } from "node:http"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { NodeHttpServer, NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpStaticServer } from "effect/http"
import { Hub, WorkspaceHub } from "./workspaces/hub.ts"
import { databaseMiddleware, PipelineService, workspaceGuard, workspaceRoutes } from "./workspaces/http.ts"
import { Pipelines } from "./workspaces/pipelines.ts"
import { apiRoutes } from "./http.ts"
import { HarnessRuntime, HarnessRuntimeLive } from "./harness/index.ts"
import { LocalFirst, ProjectionStore } from "./local-first.ts"

const port = Number(process.env.PORT ?? 4317)
const dataDir = process.env.AI_HUB_DATA ?? join(homedir(), ".local", "share", "ai-hub")
const webRoot = fileURLToPath(new URL("../../dist/web", import.meta.url))

await initializeDatabase(dataDir)
const token = readToken(dataDir)
await flushDatabase(dataDir)

const built = existsSync(webRoot)
const Routes = built
  ? Layer.mergeAll(apiRoutes(), workspaceRoutes, databaseMiddleware, HttpStaticServer.layer({ root: webRoot, spa: true }))
  : Layer.mergeAll(apiRoutes(), workspaceRoutes, databaseMiddleware)

const Banner = Layer.effectDiscard(
  Effect.sync(() => {
    console.log(`\n  Otevři: http://127.0.0.1:${port}/api/login?token=${token}`)
    console.log(`  Vite dev: http://127.0.0.1:5173/api/login?token=${token}\n`)
  })
)

const HubLive = Layer.effect(Hub, Effect.gen(function*() {
  const providers = yield* HarnessRuntime
  const hub = new WorkspaceHub(dataDir, token, providers)
  yield* Effect.addFinalizer(() => Effect.promise(async () => { await hub.close(); await closeDatabase(dataDir) }))
  yield* Effect.promise(() => hub.attachmentsReady)
  for (const workspace of hub.disk.value.workspaces) if (workspace.kind === "server") yield* Effect.promise(() => hub.chat(workspace.id))
  return hub
})).pipe(Layer.provide(HarnessRuntimeLive))
const PipelineLive = Layer.effect(PipelineService, Effect.gen(function*() {
  const pipelines = new Pipelines(yield* Hub)
  yield* Effect.forkScoped(Effect.forever(Effect.andThen(Effect.promise(() => pipelines.tick()), Effect.sleep("1 second"))))
  yield* Effect.addFinalizer(() => Effect.sync(() => { pipelines.stopped = true }))
  return pipelines
})).pipe(Layer.provideMerge(HubLive))
const Services = Layer.mergeAll(PipelineLive, Layer.succeed(LocalFirst, new ProjectionStore(dataDir)))

const Server = Layer.mergeAll(
  HttpRouter.serve(Routes, { middleware: workspaceGuard, disableLogger: true, disableListenLog: true }),
  Banner
).pipe(
  Layer.provide(Services),
  // Remote access requires an explicitly configured public origin behind HTTPS.
  // Short shutdown timeout: open event streams must not keep answers running after Ctrl+C.
  Layer.provide(NodeHttpServer.layer(createServer, { port, host: process.env.AI_HUB_HOST ?? "127.0.0.1", gracefulShutdownTimeout: "500 millis" })),
  Layer.provide(NodeServices.layer)
)

NodeRuntime.runMain(Layer.launch(Server))
