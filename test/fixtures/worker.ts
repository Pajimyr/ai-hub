import { Layer } from "effect"
import { HarnessRuntime } from "../../src/server/harness/index.ts"
import { runWorker } from "../../src/server/worker.ts"
import { fixtureRuntime } from "./harness.ts"
process.env.AI_HUB_INSTALLATION ??= "local"
await runWorker(Layer.succeed(HarnessRuntime, fixtureRuntime))
