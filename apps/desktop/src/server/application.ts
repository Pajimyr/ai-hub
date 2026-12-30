import { fileURLToPath } from "node:url"
import { browserRoutes } from "./browser/routes.ts"
import { initializeDatabase, flushDatabase, closeDatabase } from "./database.ts"
import { NodeHttpPlatform, NodeServices } from "@effect/platform-node"
import { Layer, ManagedRuntime } from "effect"
import { Etag, HttpRouter, HttpStaticServer } from "effect/http"
import { apiRoutes } from "./http.ts"
import { HarnessRuntime, HarnessRuntimeLive } from "./harness/index.ts"
import { Hub, WorkspaceHub } from "./workspaces/hub.ts"
import { databaseMiddleware, PipelineService, workspaceGuard, workspaceRoutes } from "./workspaces/http.ts"
import { Workflows } from "./workflows/service.ts"
import { WorkflowsMcp } from "./workflows/mcp.ts"
import { workflowRoutes, WorkflowService } from "./workflows/routes.ts"
import { Pipelines } from "./workspaces/pipelines.ts"
import { workbenchRoutes } from "./workbench/routes.ts"

/** HTTP requests share workspace services and agent lifecycles in this process. */
export const createApplication = (dataDir: string, token: string, harnessLayer: Layer.Layer<HarnessRuntime> = HarnessRuntimeLive) => {
  const runtime = ManagedRuntime.make(harnessLayer)
  const initialized = (async () => {
    await initializeDatabase(dataDir)
    const hub = new WorkspaceHub(dataDir, token, await runtime.runPromise(HarnessRuntime))
    await hub.attachmentsReady
    const pipelines = new Pipelines(hub)
    const workflows = new Workflows(hub)
    hub.workflowsMcp = new WorkflowsMcp(workflows)
    await flushDatabase(dataDir)
    let ticking = false
    // Picks up changes from other processes and devices. Reading blocks the process, so reads (the UI
    // polls several endpoints a second) take state at most 2 s old; anything that changes state
    // always starts from the stored one.
    let refreshedAt = 0
    const refresh = (always = false) => {
      if (!always && Date.now() - refreshedAt < 2000) return
      refreshedAt = Date.now()
      hub.disk.refresh()
    }
    const timer = setInterval(() => {
      refresh()
      workflows.tick()
      hub.remoteWorkers.tick()
      if (ticking) return
      ticking = true
      void Promise.all([hub.tickLocalWorkers(), pipelines.tick()]).catch(console.error).finally(() => { ticking = false })
    }, 1000)
    timer.unref()
    const routes = Layer.mergeAll(apiRoutes(), workspaceRoutes, workflowRoutes, browserRoutes, workbenchRoutes, databaseMiddleware, ...(process.env.NODE_ENV === "production" ? [HttpStaticServer.layer({ root: process.env.AI_HUB_WEB_ROOT ?? fileURLToPath(new URL("./public/", import.meta.url)), spa: true })] : [])).pipe(
      Layer.provideMerge(Layer.mergeAll(Layer.succeed(Hub, hub), Layer.succeed(PipelineService, pipelines), Layer.succeed(WorkflowService, workflows))),
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeHttpPlatform.layer, Etag.layer))
    )
    const web = HttpRouter.toWebHandler(routes, { middleware: workspaceGuard, disableLogger: true })
    return { hub, pipelines, workflows, timer, web, refresh }
  })()
  return {
    ready: async () => (await initialized).hub.chat("local"),
    hub: async () => (await initialized).hub,
    workflows: async () => (await initialized).workflows,
    handle: async (request: Request) => {
      const { hub, web, refresh } = await initialized
      refresh(request.method !== "GET" && request.method !== "HEAD")
      const selected = new URL(request.url).searchParams.get("workspace") ?? "local"
      if (hub.runtimes.has(selected)) await hub.runtime(selected).runPromise((await hub.chat(selected)).refreshData)
      const pathname = new URL(request.url).pathname
      if (pathname === "/api/browser/mcp") return hub.browserMcp.handle(request)
      if (pathname === "/api/workflows/mcp") return hub.workflowsMcp!.handle(request)
      return web.handler(request)
    },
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
