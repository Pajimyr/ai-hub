import { initializeDatabase, flushDatabase, closeDatabase } from "./database.ts"
import { NodeHttpPlatform, NodeServices } from "@effect/platform-node"
import { Layer, ManagedRuntime } from "effect"
import { Etag, HttpRouter } from "effect/http"
import { apiRoutes } from "./http.ts"
import { HarnessRuntime, HarnessRuntimeLive } from "./harness/index.ts"
import { Hub, WorkspaceHub } from "./workspaces/hub.ts"
import { databaseMiddleware, PipelineService, workspaceGuard, workspaceRoutes } from "./workspaces/http.ts"
import { Pipelines } from "./workspaces/pipelines.ts"
import { LocalFirst, ProjectionStore } from "./local-first.ts"

/** All Next.js handlers share the workspace-aware services in this process. */
export const createApplication = (dataDir: string, token: string, harnessLayer: Layer.Layer<HarnessRuntime> = HarnessRuntimeLive) => {
  const runtime = ManagedRuntime.make(harnessLayer)
  const initialized = (async () => {
    await initializeDatabase(dataDir)
    const hub = new WorkspaceHub(dataDir, token, await runtime.runPromise(HarnessRuntime))
    const projection = new ProjectionStore(dataDir)
    await hub.attachmentsReady
    const pipelines = new Pipelines(hub)
    await flushDatabase(dataDir)
    let ticking = false
    const timer = setInterval(() => {
      if (ticking) return
      ticking = true
      void Promise.all([hub.tickLocalWorkers(), pipelines.tick()]).catch(console.error).finally(() => { ticking = false })
    }, 1000)
    timer.unref()
    const routes = Layer.mergeAll(apiRoutes(), workspaceRoutes, databaseMiddleware).pipe(
      Layer.provideMerge(Layer.mergeAll(Layer.succeed(Hub, hub), Layer.succeed(PipelineService, pipelines), Layer.succeed(LocalFirst, projection))),
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeHttpPlatform.layer, Etag.layer))
    )
    const web = HttpRouter.toWebHandler(routes, { middleware: workspaceGuard, disableLogger: true })
    return { hub, pipelines, timer, web }
  })()
  return {
    ready: async () => (await initialized).hub.chat("local"),
    handle: async (request: Request) => (await initialized).web.handler(request),
    dispose: async () => {
      const { hub, pipelines, timer, web } = await initialized
      clearInterval(timer)
      pipelines.stopped = true
      await web.dispose()
      await hub.close()
      await runtime.dispose()
      await closeDatabase(dataDir)
    }
  }
}
