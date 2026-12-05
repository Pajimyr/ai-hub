import { NodeHttpPlatform, NodeServices } from "@effect/platform-node"
import { Layer } from "effect"
import { Etag, HttpRouter } from "effect/http"
import { ChatLive } from "./chat.ts"
import { apiRoutes, guard } from "./http.ts"
import { HarnessRuntime, HarnessRuntimeLive } from "./harness/index.ts"
import { StoreLive } from "./store.ts"

/** Run the restored Effect routes directly inside Next.js, without an API proxy. */
export const createApplication = (dataDir: string, token: string, harnessRuntime: Layer.Layer<HarnessRuntime> = HarnessRuntimeLive) => {
  const services = ChatLive.pipe(Layer.provide(Layer.mergeAll(StoreLive(dataDir), harnessRuntime)))
  const routes = apiRoutes(token).pipe(
    Layer.provideMerge(services),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeHttpPlatform.layer, Etag.layer))
  )
  return HttpRouter.toWebHandler(routes, { middleware: guard(token), disableLogger: true })
}
