import { createServer } from "node:http"
import { homedir } from "node:os"
import { join } from "node:path"
import { NodeHttpServer, NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { ChatLive } from "./chat.ts"
import { apiRoutes, guard } from "./http.ts"
import { HarnessRuntimeLive } from "./harness/index.ts"
import { StoreLive } from "./store.ts"
import { readToken } from "./token.ts"

const port = Number(process.env.PORT ?? 4317)
const dataDir = process.env.AI_HUB_DATA ?? join(homedir(), ".local", "share", "ai-hub")
const token = readToken(dataDir)

const Banner = Layer.effectDiscard(
  Effect.sync(() => {
    console.log(`\n  Samostatné API: http://127.0.0.1:${port}/api/login?token=${token}\n`)
  })
)

const Services = ChatLive.pipe(Layer.provide(Layer.mergeAll(StoreLive(dataDir), HarnessRuntimeLive)))

const Server = Layer.mergeAll(
  HttpRouter.serve(apiRoutes(token), { middleware: guard(token), disableLogger: true, disableListenLog: true }),
  Banner
).pipe(
  Layer.provide(Services),
  // Loopback only: this server can run AI agents on this machine.
  // Short shutdown timeout: open event streams must not keep answers running after Ctrl+C.
  Layer.provide(NodeHttpServer.layer(createServer, { port, host: "127.0.0.1", gracefulShutdownTimeout: "500 millis" })),
  Layer.provide(NodeServices.layer)
)

NodeRuntime.runMain(Layer.launch(Server))
