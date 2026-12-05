import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { NodeHttpServer, NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpStaticServer } from "effect/http"
import { Hub, WorkspaceHub } from "./workspaces/hub.ts"
import { PipelineService, workspaceGuard, workspaceRoutes } from "./workspaces/http.ts"
import { Pipelines } from "./workspaces/pipelines.ts"
import { apiRoutes } from "./http.ts"
import { HarnessRuntime, HarnessRuntimeLive } from "./harness/index.ts"

const port = Number(process.env.PORT ?? 4317)
const dataDir = process.env.AI_HUB_DATA ?? join(homedir(), ".local", "share", "ai-hub")
const webRoot = fileURLToPath(new URL("../../dist/web", import.meta.url))

/** Stays the same across restarts, so the link can be bookmarked. */
const readToken = (): string => {
  const file = join(dataDir, "token")
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  if (!existsSync(file)) writeFileSync(file, randomBytes(24).toString("hex"), { mode: 0o600 })
  return readFileSync(file, "utf8").trim()
}
const token = readToken()

const built = existsSync(webRoot)
const Routes = built
  ? Layer.mergeAll(apiRoutes(), workspaceRoutes, HttpStaticServer.layer({ root: webRoot, spa: true }))
  : Layer.mergeAll(apiRoutes(), workspaceRoutes)

const Banner = Layer.effectDiscard(
  Effect.sync(() => {
    console.log(`\n  Otevři: http://127.0.0.1:${port}/api/login?token=${token}`)
    console.log(`  Vite dev: http://127.0.0.1:5173/api/login?token=${token}\n`)
  })
)

const HubLive = Layer.effect(Hub, Effect.gen(function*() {
  const providers = yield* HarnessRuntime
  const hub = new WorkspaceHub(dataDir, token, providers)
  yield* Effect.addFinalizer(() => Effect.promise(() => hub.close()))
  for (const workspace of hub.disk.value.workspaces) if (workspace.kind === "server") yield* Effect.promise(() => hub.chat(workspace.id))
  return hub
})).pipe(Layer.provide(HarnessRuntimeLive))
const PipelineLive = Layer.effect(PipelineService, Effect.gen(function*() {
  const pipelines = new Pipelines(yield* Hub)
  yield* Effect.forkScoped(Effect.forever(Effect.andThen(Effect.promise(() => pipelines.tick()), Effect.sleep("1 second"))))
  yield* Effect.addFinalizer(() => Effect.sync(() => { pipelines.stopped = true }))
  return pipelines
})).pipe(Layer.provideMerge(HubLive))
const Services = PipelineLive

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
